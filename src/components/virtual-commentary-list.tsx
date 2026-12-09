'use client';

import { useRef, useEffect, useLayoutEffect, useState, useMemo } from 'react';
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual';
import type { Commentary } from '@/app/actions';
import { LoaderCircle } from 'lucide-react';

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

// Threshold in pixels from bottom to trigger load more
const LOAD_MORE_THRESHOLD = 200;

export function VirtualCommentaryList(props: VirtualCommentaryListProps) {
    return props.windowScroll ? <WindowCommentaryList {...props} /> : <BoxCommentaryList {...props} />;
}

function BoxCommentaryList({
    commentary,
    renderItem,
    containerClassName = 'max-h-[32rem]',
    onLoadMore,
    loadingMore,
    hasMore,
    newCommentaryStartIndex,
    onNewCommentaryVisible,
}: VirtualCommentaryListProps) {
    const parentRef = useRef<HTMLDivElement>(null);
    const loadMoreTriggeredRef = useRef(false);

    const virtualizer = useVirtualizer({
        count: commentary.length,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 80, // Estimated average item height
        overscan: 5, // Render 5 items above/below viewport for smooth scrolling
    });

    // Scroll to new commentary when it's loaded
    useEffect(() => {
        if (newCommentaryStartIndex !== null && newCommentaryStartIndex !== undefined && newCommentaryStartIndex < commentary.length) {
            // Small delay to allow virtualizer to update
            const timeout = setTimeout(() => {
                // 'auto' (instant): 'smooth' isn't supported with dynamic item sizes and
                // fails after repeated retries ("Failed to scroll to index N").
                virtualizer.scrollToIndex(newCommentaryStartIndex, {
                    align: 'start',
                    behavior: 'auto',
                });
                onNewCommentaryVisible?.();
            }, 100);
            return () => clearTimeout(timeout);
        }
    }, [newCommentaryStartIndex, commentary.length, virtualizer, onNewCommentaryVisible]);

    // Reset load more trigger when loadingMore changes to false
    useEffect(() => {
        if (!loadingMore) {
            loadMoreTriggeredRef.current = false;
        }
    }, [loadingMore]);

    // Infinite scroll - detect when scrolled near bottom (only on user scroll)
    useEffect(() => {
        const scrollElement = parentRef.current;
        if (!scrollElement) return;

        const handleScroll = () => {
            if (!hasMore || loadingMore || loadMoreTriggeredRef.current || !onLoadMore) return;

            const { scrollTop, scrollHeight, clientHeight } = scrollElement;
            const distanceFromBottom = scrollHeight - scrollTop - clientHeight;

            if (distanceFromBottom < LOAD_MORE_THRESHOLD) {
                loadMoreTriggeredRef.current = true;
                onLoadMore();
            }
        };

        scrollElement.addEventListener('scroll', handleScroll, { passive: true });

        return () => {
            scrollElement.removeEventListener('scroll', handleScroll);
        };
    }, [hasMore, loadingMore, onLoadMore]);

    const items = virtualizer.getVirtualItems();

    return (
        <div
            ref={parentRef}
            className={`overflow-y-auto commentary-scroll ${containerClassName}`}
        >
            <div
                style={{
                    height: `${virtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative',
                }}
            >
                {items.map((virtualItem) => (
                    <div
                        key={virtualItem.key}
                        data-index={virtualItem.index}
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

// Page-scrolling variant: no nested scroll box fighting the page on phones.
function commentaryKey(c: Commentary | undefined, i: number): string {
    if (!c) return 'i' + i;
    return c.type + ':' + c.text.slice(0, 120);
}

function WindowCommentaryList({
    commentary,
    renderItem,
    onLoadMore,
    loadingMore,
    hasMore,
    newCommentaryStartIndex,
    onNewCommentaryVisible,
}: VirtualCommentaryListProps) {
    const listRef = useRef<HTMLDivElement>(null);
    const loadMoreTriggeredRef = useRef(false);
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

    // Same text can repeat ("X to Y, no run"), so count repeats from the
    // oldest ball: keys then stay put when newer balls arrive on top.
    const keys = useMemo(() => {
        const seen = new Map<string, number>();
        const out: string[] = new Array(commentary.length);
        for (let i = commentary.length - 1; i >= 0; i--) {
            const base = commentaryKey(commentary[i], i);
            const n = seen.get(base) ?? 0;
            seen.set(base, n + 1);
            out[i] = n ? base + '#' + n : base;
        }
        return out;
    }, [commentary]);

    const virtualizer = useWindowVirtualizer({
        count: commentary.length,
        enabled: visible,
        estimateSize: () => 80,
        overscan: 6,
        scrollMargin: margin,
        initialOffset: () => (typeof window === 'undefined' ? 0 : window.scrollY),
        // Keyed by the ball, not the row number: a new ball arriving at the
        // top must not hand every row below it someone else's height.
        getItemKey: (i) => keys[i] ?? 'i' + i,
    });

    // Older pages are appended below the reader, so the page never needs to
    // move for them. Just clear the marker.
    useEffect(() => {
        if (newCommentaryStartIndex === null || newCommentaryStartIndex === undefined) return;
        onNewCommentaryVisible?.();
    }, [newCommentaryStartIndex, onNewCommentaryVisible]);

    useEffect(() => {
        if (!loadingMore) loadMoreTriggeredRef.current = false;
    }, [loadingMore]);

    useEffect(() => {
        const onScroll = () => {
            if (!hasMore || loadingMore || loadMoreTriggeredRef.current || !onLoadMore || !listRef.current) return;
            const bottom = listRef.current.getBoundingClientRect().bottom;
            if (bottom - window.innerHeight < LOAD_MORE_THRESHOLD * 2) {
                loadMoreTriggeredRef.current = true;
                onLoadMore();
            }
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, [hasMore, loadingMore, onLoadMore]);

    const items = virtualizer.getVirtualItems();
    return (
        <div ref={listRef}>
            <div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
                {items.map((item) => (
                    <div
                        key={item.key}
                        data-index={item.index}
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
