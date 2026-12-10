'use client';

import { useRef, useEffect, useLayoutEffect, useState, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual';
import type { Commentary } from '@/app/actions';
import { ArrowUp, LoaderCircle } from 'lucide-react';
import { ballKey } from '@/lib/score-merge';

interface VirtualCommentaryListProps {
    commentary: Commentary[];
    renderItem: (comment: Commentary, index: number) => React.ReactNode;
    containerClassName?: string;
    onLoadMore?: () => void;
    loadingMore?: boolean;
    hasMore?: boolean;
    newCommentaryStartIndex?: number | null;
    onNewCommentaryVisible?: () => void;
    /** Scroll with the page instead of an inner box (mobile). */
    windowScroll?: boolean;
}

// What the two scrolling variants get from the wrapper.
interface ListProps {
    commentary: Commentary[];
    keys: string[];
    renderItem: (comment: Commentary, index: number) => React.ReactNode;
    containerClassName?: string;
    onLoadMore?: () => void;
    loadingMore?: boolean;
    hasMore?: boolean;
    onReadingChange: (reading: boolean) => void;
    pill: React.ReactNode;
    /** Bumped when the reader asks for the latest balls: go to the top. */
    jumpSignal: number;
}

// Threshold in pixels from bottom to trigger load more
const LOAD_MORE_THRESHOLD = 200;
// How far into the list the reader must be before live balls are held back.
const READ_SLACK = 24;

// Same text can repeat ("X to Y, no run"), so count repeats from the oldest
// ball: keys then stay put when newer balls arrive on top. Live balls are
// keyed by their over number, so a corrected ball keeps its key.
function useStableKeys(commentary: Commentary[]): string[] {
    return useMemo(() => {
        const seen = new Map<string, number>();
        const out: string[] = new Array(commentary.length);
        for (let i = commentary.length - 1; i >= 0; i--) {
            const c = commentary[i];
            const base = c ? ballKey(c) : 'i' + i;
            const n = seen.get(base) ?? 0;
            seen.set(base, n + 1);
            out[i] = n ? base + '#' + n : base;
        }
        return out;
    }, [commentary]);
}

/**
 * Live commentary that never moves under the reader.
 *
 * At the top of the list new balls slide in as they happen. Once the reader
 * scrolls into the list, new balls are held back and a pill offers them
 * ("3 new balls"); tapping it jumps to the top and shows them. Anything that
 * still changes above the reader (an over break attached to a ball, a
 * corrected ball, a row measuring taller than estimated) is offset so the
 * ball being read stays exactly where it was.
 */
export function VirtualCommentaryList(props: VirtualCommentaryListProps) {
    const { commentary, renderItem, newCommentaryStartIndex, onNewCommentaryVisible } = props;
    const keys = useStableKeys(commentary);
    const [reading, setReading] = useState(false);
    const [heldTop, setHeldTop] = useState<string | null>(null);
    const [jumpSignal, setJumpSignal] = useState(0);

    // Start holding from the ball at the top when the reader leaves the top;
    // let go once they are back.
    const keysRef = useRef(keys);
    keysRef.current = keys;
    useEffect(() => {
        setHeldTop(reading ? (keysRef.current[0] ?? null) : null);
    }, [reading]);

    // Older pages are appended below the reader, so nothing needs to move for
    // them. Just clear the marker.
    useEffect(() => {
        if (newCommentaryStartIndex === null || newCommentaryStartIndex === undefined) return;
        onNewCommentaryVisible?.();
    }, [newCommentaryStartIndex, onNewCommentaryVisible]);

    // A held ball that disappeared (filter switch, new match) means there is
    // nothing sensible to hold: show everything and let the anchor keep place.
    const found = heldTop ? keys.indexOf(heldTop) : 0;
    const start = found > 0 ? found : 0;
    const shown = useMemo(() => (start ? commentary.slice(start) : commentary), [commentary, start]);
    const shownKeys = useMemo(() => (start ? keys.slice(start) : keys), [keys, start]);
    const render = useCallback((c: Commentary, i: number) => renderItem(c, i + start), [renderItem, start]);

    const showLatest = useCallback(() => {
        setHeldTop(null);
        setJumpSignal((n) => n + 1);
    }, []);

    let pill: React.ReactNode = null;
    if (start > 0) {
        const balls = commentary.slice(0, start).filter((c) => c.type === 'live').length;
        const label = balls ? `${balls} new ${balls === 1 ? 'ball' : 'balls'}` : 'New update';
        pill = (
            <button
                type="button"
                onClick={showLatest}
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground shadow-lg shadow-black/30 transition-transform active:scale-95"
            >
                <ArrowUp className="h-3.5 w-3.5" />
                {label}
            </button>
        );
    }

    const listProps: ListProps = {
        commentary: shown,
        keys: shownKeys,
        renderItem: render,
        containerClassName: props.containerClassName,
        onLoadMore: props.onLoadMore,
        loadingMore: props.loadingMore,
        hasMore: props.hasMore,
        onReadingChange: setReading,
        pill,
        jumpSignal,
    };
    return props.windowScroll ? <WindowCommentaryList {...listProps} /> : <BoxCommentaryList {...listProps} />;
}

type Anchor = { key: string; top: number; scroll: number };

/**
 * Keeps the first ball the reader can see at the same spot on screen across
 * renders. The anchor is recorded together with the scroll position, so a
 * scroll the reader made themselves is never undone: only movement that the
 * content caused is offset.
 */
function useReadingAnchor(opts: {
    listRef: React.RefObject<HTMLElement | null>;
    readingRef: React.MutableRefObject<boolean>;
    getScroll: () => number;
    scrollBy: (dy: number) => void;
    viewTop: () => number;
}) {
    const anchorRef = useRef<Anchor | null>(null);
    const optsRef = useRef(opts);
    optsRef.current = opts;

    const capture = useCallback(() => {
        const { listRef, getScroll, viewTop } = optsRef.current;
        const list = listRef.current;
        if (!list) return;
        const top = viewTop();
        // Prefer the first row that starts inside the view: a tall row cut
        // off at the top (an over break) can change inside, which would move
        // its neighbours even though its own top edge stays put.
        const rows = list.querySelectorAll<HTMLElement>('[data-key]');
        let partial: HTMLElement | null = null;
        for (const row of rows) {
            const box = row.getBoundingClientRect();
            if (box.bottom <= top + 1) continue;
            if (box.top >= top - 1 || box.top > window.innerHeight) {
                partial = box.top > window.innerHeight ? partial ?? row : row;
                break;
            }
            partial ??= row;
        }
        anchorRef.current = partial
            ? { key: partial.dataset.key!, top: partial.getBoundingClientRect().top, scroll: getScroll() }
            : null;
    }, []);

    const restore = useCallback(() => {
        const { listRef, readingRef, getScroll, scrollBy } = optsRef.current;
        const a = anchorRef.current;
        const list = listRef.current;
        if (a && list && readingRef.current) {
            const row = list.querySelector<HTMLElement>(`[data-key="${CSS.escape(a.key)}"]`);
            if (row) {
                // Where the row should be given how far the reader scrolled.
                const expected = a.top - (getScroll() - a.scroll);
                const drift = row.getBoundingClientRect().top - expected;
                if (Math.abs(drift) >= 1) scrollBy(drift);
            }
        }
        capture();
    }, [capture]);

    return { capture, restore };
}

function BoxCommentaryList({
    commentary,
    keys,
    renderItem,
    containerClassName = 'max-h-[32rem]',
    onLoadMore,
    loadingMore,
    hasMore,
    onReadingChange,
    pill,
    jumpSignal,
}: ListProps) {
    const parentRef = useRef<HTMLDivElement>(null);
    const loadMoreTriggeredRef = useRef(false);
    const readingRef = useRef(false);

    const virtualizer = useVirtualizer({
        count: commentary.length,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 80,
        overscan: 6,
        // Keyed by the ball, not the row number: a new ball arriving at the
        // top must not hand every row below it someone else's height.
        getItemKey: (i) => keys[i] ?? 'i' + i,
    });

    // The reading anchor does this for every change, including inserts,
    // which the built-in adjustment does not cover; two would fight.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;

    const { capture, restore } = useReadingAnchor({
        listRef: parentRef,
        readingRef,
        getScroll: () => parentRef.current?.scrollTop ?? 0,
        scrollBy: (dy) => { if (parentRef.current) parentRef.current.scrollTop += dy; },
        viewTop: () => (parentRef.current?.getBoundingClientRect().top ?? 0),
    });

    const lastJump = useRef(jumpSignal);
    // Runs after every render (new balls, rows measured, over breaks).
    useLayoutEffect(() => {
        if (lastJump.current !== jumpSignal) {
            lastJump.current = jumpSignal;
            if (parentRef.current) parentRef.current.scrollTop = 0;
            capture();
            return;
        }
        restore();
    });

    useEffect(() => {
        if (!loadingMore) loadMoreTriggeredRef.current = false;
    }, [loadingMore]);

    useEffect(() => {
        const el = parentRef.current;
        if (!el) return;
        const onScroll = () => {
            const reading = el.scrollTop > READ_SLACK;
            if (reading !== readingRef.current) {
                readingRef.current = reading;
                onReadingChange(reading);
            }
            capture();
            if (!hasMore || loadingMore || loadMoreTriggeredRef.current || !onLoadMore) return;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_THRESHOLD) {
                loadMoreTriggeredRef.current = true;
                onLoadMore();
            }
        };
        el.addEventListener('scroll', onScroll, { passive: true });
        return () => el.removeEventListener('scroll', onScroll);
    }, [hasMore, loadingMore, onLoadMore, onReadingChange, capture]);

    const items = virtualizer.getVirtualItems();

    return (
        <div ref={parentRef} className={`overflow-y-auto commentary-scroll ${containerClassName}`}>
            <div data-commentary-pill className="pointer-events-none sticky top-2 z-20 flex h-0 items-start justify-center">{pill}</div>
            <div style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                {items.map((virtualItem) => (
                    <div
                        key={virtualItem.key}
                        data-index={virtualItem.index}
                        data-key={String(virtualItem.key)}
                        ref={virtualizer.measureElement}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: `translateY(${virtualItem.start}px)`,
                        }}
                    >
                        {renderItem(commentary[virtualItem.index], virtualItem.index)}
                    </div>
                ))}
            </div>

            {loadingMore && (
                <div className="flex items-center justify-center py-4 text-muted-foreground">
                    <LoaderCircle className="w-4 h-4 animate-spin mr-2" />
                    <span className="text-sm">Loading more...</span>
                </div>
            )}
        </div>
    );
}

// Bottom edge of whatever is pinned to the top of the window (site header,
// score bar, tabs), so "the top of what the reader can see" is below it.
function pinnedTop(): number {
    if (typeof document === 'undefined') return 0;
    // Bars can stack (score bar, then tabs), so keep probing just below each
    // pinned bar until the point lands on ordinary content.
    const limit = window.innerHeight / 2;
    let bottom = 0;
    for (let guard = 0; guard < 6 && bottom < limit; guard++) {
        let next = bottom;
        for (const hit of document.elementsFromPoint(window.innerWidth / 2, bottom + 1)) {
            if (hit.closest("[data-commentary-pill]")) continue;
            for (let n: Element | null = hit; n && n !== document.body; n = n.parentElement) {
                const pos = getComputedStyle(n).position;
                if (pos === 'sticky' || pos === 'fixed') {
                    next = Math.max(next, n.getBoundingClientRect().bottom);
                    break;
                }
            }
        }
        if (next <= bottom + 1) break;
        bottom = next;
    }
    return Math.min(bottom, limit);
}

// Page-scrolling variant: no nested scroll box fighting the page on phones.
function WindowCommentaryList({
    commentary,
    keys,
    renderItem,
    onLoadMore,
    loadingMore,
    hasMore,
    onReadingChange,
    pill,
    jumpSignal,
}: ListProps) {
    const listRef = useRef<HTMLDivElement>(null);
    const loadMoreTriggeredRef = useRef(false);
    const readingRef = useRef(false);
    const pinnedRef = useRef(0);
    const [pinned, setPinned] = useState(0);
    const [margin, setMargin] = useState(0);
    // A list inside a hidden breakpoint (display: none) must not drive the
    // window: it would measure every row as 0px and shift the page.
    const [visible, setVisible] = useState(false);

    useLayoutEffect(() => {
        const measure = () => {
            const el = listRef.current;
            if (!el) return;
            const shown = el.offsetParent !== null;
            setVisible(shown);
            if (shown) setMargin(el.getBoundingClientRect().top + window.scrollY);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(document.body);
        return () => ro.disconnect();
    }, []);

    const virtualizer = useWindowVirtualizer({
        count: commentary.length,
        enabled: visible,
        estimateSize: () => 80,
        overscan: 6,
        scrollMargin: margin,
        initialOffset: () => (typeof window === 'undefined' ? 0 : window.scrollY),
        getItemKey: (i) => keys[i] ?? 'i' + i,
    });

    // The reading anchor does this for every change, including inserts,
    // which the built-in adjustment does not cover; two would fight.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;

    const { capture, restore } = useReadingAnchor({
        listRef,
        readingRef,
        getScroll: () => window.scrollY,
        scrollBy: (dy) => window.scrollBy(0, dy),
        viewTop: () => pinnedRef.current,
    });

    const lastJump = useRef(jumpSignal);
    useLayoutEffect(() => {
        if (!visible) return;
        if (lastJump.current !== jumpSignal) {
            lastJump.current = jumpSignal;
            const el = listRef.current;
            if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - pinnedRef.current - 8);
            capture();
            return;
        }
        restore();
    });

    useEffect(() => {
        if (!loadingMore) loadMoreTriggeredRef.current = false;
    }, [loadingMore]);

    useEffect(() => {
        if (!visible) return;
        let frame = 0;
        const onScroll = () => {
            const el = listRef.current;
            if (!el) return;
            const top = pinnedRef.current;
            const reading = el.getBoundingClientRect().top < top - READ_SLACK;
            if (reading !== readingRef.current) {
                readingRef.current = reading;
                onReadingChange(reading);
            }
            capture();
            // The pinned header can change height (score bar appears on
            // scroll); re-measure it at most once a frame.
            if (!frame) {
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    const p = pinnedTop();
                    if (p !== pinnedRef.current) {
                        pinnedRef.current = p;
                        setPinned(p);
                    }
                });
            }
            if (!hasMore || loadingMore || loadMoreTriggeredRef.current || !onLoadMore) return;
            if (el.getBoundingClientRect().bottom - window.innerHeight < LOAD_MORE_THRESHOLD * 2) {
                loadMoreTriggeredRef.current = true;
                onLoadMore();
            }
        };
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            window.removeEventListener('scroll', onScroll);
            if (frame) cancelAnimationFrame(frame);
        };
    }, [visible, hasMore, loadingMore, onLoadMore, onReadingChange, capture]);

    const items = virtualizer.getVirtualItems();
    return (
        <div ref={listRef}>
            {/* A card around the list clips sticky children, so the pill is pinned
                to the window instead, just under the header bars. */}
            {pill && visible && typeof document !== "undefined" && createPortal(
                <div data-commentary-pill className="pointer-events-none fixed inset-x-0 z-40 flex justify-center" style={{ top: pinned + 8 }}>{pill}</div>,
                document.body,
            )}
            <div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
                {items.map((item) => (
                    <div
                        key={item.key}
                        data-index={item.index}
                        data-key={String(item.key)}
                        ref={virtualizer.measureElement}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: "translateY(" + (item.start - virtualizer.options.scrollMargin) + "px)",
                        }}
                    >
                        {renderItem(commentary[item.index], item.index)}
                    </div>
                ))}
            </div>
            {loadingMore && (
                <div className="flex items-center justify-center py-4 text-muted-foreground">
                    <LoaderCircle className="w-4 h-4 animate-spin mr-2" />
                    <span className="text-sm">Loading more...</span>
                </div>
            )}
        </div>
    );
}
