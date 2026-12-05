import {
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Box } from "../components.js";
import type { StageKeyEvent } from "../events.js";
import type { BoxProps, Style } from "../props.js";
import { useFocusable } from "./focus.js";
import { ScrollView, type ScrollViewHandle } from "./ScrollView.js";

export interface VirtualWindow {
  startIndex: number;
  endIndex: number;
  totalHeight: number;
  offsets: number[];
  heights: number[];
}

export interface VirtualListHandle {
  scrollToOffset(offset: number, options?: { animated?: boolean }): void;
  scrollToIndex(
    index: number,
    options?: { align?: "auto" | "start" | "center" | "end"; animated?: boolean },
  ): void;
}

export interface VirtualListProps<T> extends Omit<BoxProps, "children" | "onWheel" | "ref"> {
  items: readonly T[];
  /** Fixed pixel row height (O(1) windowing) or per-row height callback (prefix-sum binary search). */
  itemHeight: number | ((item: T, index: number) => number);
  /** Vertical gap between rows in logical pixels. Defaults to 0. */
  gap?: number;
  /** Top/bottom padding inside the scrollable content area. Defaults to 0. */
  paddingY?: number;
  /** Horizontal padding inside the scrollable content area. Defaults to 0. */
  paddingX?: number;
  /** Extra rows kept mounted above and below the viewport to eliminate blank frames on fast flings. Defaults to 4. */
  overscan?: number;
  /** Render a single visible row. */
  renderItem: (item: T, index: number) => ReactNode;
  /** Optional stable React key extractor. Defaults to index. */
  getKey?: (item: T, index: number) => string | number;
  /** Rendered centered when `items.length === 0`. */
  empty?: ReactNode;
  showsIndicator?: boolean;
  bounces?: boolean;
  focusable?: boolean;
  /** Controlled active/highlighted row index for keyboard navigation. */
  selectedIndex?: number;
  onSelectedIndexChange?: (index: number) => void;
  onActivateItem?: (item: T, index: number) => void;
  /** Optional key hook called before default list navigation; return true to consume. */
  onKeyDown?: (event: StageKeyEvent) => boolean | void;
  onScroll?: (offset: number) => void;
  style?: Style<BoxProps>;
  ref?: Ref<VirtualListHandle>;
}

/**
 * Pure windowing calculation for both fixed-height and variable-height virtual lists.
 * Returns inclusive `[startIndex, endIndex]` (or `endIndex = -1` when empty) and total scroll height.
 */
export function computeVirtualWindow(opts: {
  count: number;
  itemHeight: number | ((index: number) => number);
  scrollOffset: number;
  viewportHeight: number;
  gap?: number;
  paddingY?: number;
  overscan?: number;
}): VirtualWindow {
  const { count, itemHeight, scrollOffset, viewportHeight } = opts;
  const gap = Math.max(0, opts.gap ?? 0);
  const padY = Math.max(0, opts.paddingY ?? 0);
  const overscan = Math.max(0, opts.overscan ?? 4);

  if (count <= 0) {
    return { startIndex: 0, endIndex: -1, totalHeight: padY * 2, offsets: [], heights: [] };
  }

  const viewTop = Math.max(0, scrollOffset);
  const viewBottom = viewTop + Math.max(1, viewportHeight);

  if (typeof itemHeight === "number") {
    const h = Math.max(1, itemHeight);
    const stride = h + gap;
    const totalHeight = padY * 2 + count * h + Math.max(0, count - 1) * gap;
    const rawStart = Math.floor(Math.max(0, viewTop - padY) / stride);
    const rawEnd = Math.ceil(Math.max(0, viewBottom - padY) / stride);
    const startIndex = Math.max(0, Math.min(count - 1, rawStart - overscan));
    const endIndex = Math.max(startIndex, Math.min(count - 1, rawEnd + overscan));
    const offsets: number[] = [];
    const heights: number[] = [];
    for (let i = startIndex; i <= endIndex; i++) {
      offsets.push(padY + i * stride);
      heights.push(h);
    }
    return { startIndex, endIndex, totalHeight, offsets, heights };
  }

  // Variable-height prefix sums + binary search
  const allOffsets = new Array<number>(count);
  const allHeights = new Array<number>(count);
  let y = padY;
  for (let i = 0; i < count; i++) {
    allOffsets[i] = y;
    const h = Math.max(1, itemHeight(i));
    allHeights[i] = h;
    y += h + (i + 1 < count ? gap : 0);
  }
  const totalHeight = y + padY;

  // Binary search first index whose bottom >= viewTop
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (allOffsets[mid]! + allHeights[mid]! < viewTop) lo = mid + 1;
    else hi = mid;
  }
  const startIndex = Math.max(0, lo - overscan);

  // Advance until offset > viewBottom
  let end = lo;
  while (end + 1 < count && allOffsets[end]! <= viewBottom) end++;
  const endIndex = Math.min(count - 1, end + overscan);

  return {
    startIndex,
    endIndex,
    totalHeight,
    offsets: allOffsets.slice(startIndex, endIndex + 1),
    heights: allHeights.slice(startIndex, endIndex + 1),
  };
}

/**
 * GPUI-style windowed list (`uniform_list` + variable-height mode): mounts only the rows
 * intersecting the visible viewport plus overscan, scaling smoothly to 100k+ items.
 */
export function VirtualList<T>({
  items,
  itemHeight,
  gap = 0,
  paddingY = 0,
  paddingX = 0,
  overscan = 4,
  renderItem,
  getKey,
  empty,
  showsIndicator = true,
  bounces = true,
  focusable = false,
  selectedIndex,
  onSelectedIndexChange,
  onActivateItem,
  onScroll,
  style,
  ref,
  onKeyDown,
  ...box
}: VirtualListProps<T>) {
  const scrollRef = useRef<ScrollViewHandle>(null);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [viewportH, setViewportH] = useState(320);
  const [viewportW, setViewportW] = useState(0);

  const heightAt = useMemo(() => {
    if (typeof itemHeight === "number") return itemHeight;
    return (index: number) => itemHeight(items[index]!, index);
  }, [itemHeight, items]);

  const win = useMemo(
    () =>
      computeVirtualWindow({
        count: items.length,
        itemHeight: heightAt,
        scrollOffset,
        viewportHeight: viewportH,
        gap,
        paddingY,
        overscan,
      }),
    [items.length, heightAt, scrollOffset, viewportH, gap, paddingY, overscan],
  );

  const metricsOf = (index: number): { top: number; height: number } => {
    if (typeof itemHeight === "number") {
      return { top: paddingY + index * (itemHeight + gap), height: itemHeight };
    }
    let y = paddingY;
    for (let i = 0; i < index; i++) {
      y += Math.max(1, itemHeight(items[i]!, i)) + gap;
    }
    return { top: y, height: Math.max(1, itemHeight(items[index]!, index)) };
  };

  useImperativeHandle(ref, () => ({
    scrollToOffset(offset, options) {
      scrollRef.current?.scrollTo(offset, options);
    },
    scrollToIndex(index, options) {
      if (items.length === 0) return;
      const bounded = Math.max(0, Math.min(index, items.length - 1));
      const { top, height } = metricsOf(bounded);
      const align = options?.align ?? "auto";
      let target = scrollOffset;
      if (align === "start") target = top - paddingY;
      else if (align === "center") target = top - (viewportH - height) / 2;
      else if (align === "end") target = top + height - viewportH + paddingY;
      else {
        if (top < scrollOffset + paddingY) target = top - paddingY;
        else if (top + height > scrollOffset + viewportH - paddingY) {
          target = top + height - viewportH + paddingY;
        }
      }
      scrollRef.current?.scrollTo(Math.max(0, target), { animated: options?.animated });
    },
  }), [items, itemHeight, gap, paddingY, scrollOffset, viewportH]);

  const handleKeyDown = (event: StageKeyEvent): boolean | void => {
    if (!event.pressed) return false;
    if (onKeyDown?.(event) === true) return true;
    if (items.length === 0 || selectedIndex === undefined) return false;
    const avgH =
      typeof itemHeight === "number" ? itemHeight + gap : Math.max(24, (win.heights[0] ?? 32) + gap);
    const pageStep = Math.max(1, Math.floor(viewportH / Math.max(1, avgH)));

    let next = selectedIndex;
    if (event.key === "Down" || event.key === "j") next = Math.min(items.length - 1, selectedIndex + 1);
    else if (event.key === "Up" || event.key === "k") next = Math.max(0, selectedIndex - 1);
    else if (event.key === "Page_Down") next = Math.min(items.length - 1, selectedIndex + pageStep);
    else if (event.key === "Page_Up") next = Math.max(0, selectedIndex - pageStep);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Return" || event.key === "KP_Enter") {
      const cur = items[selectedIndex];
      if (cur !== undefined) onActivateItem?.(cur, selectedIndex);
      return true;
    } else {
      return false;
    }

    if (next !== selectedIndex) {
      onSelectedIndexChange?.(next);
      const { top, height } = metricsOf(next);
      if (top < scrollOffset + paddingY) {
        scrollRef.current?.scrollTo(Math.max(0, top - paddingY), { animated: false });
      } else if (top + height > scrollOffset + viewportH - paddingY) {
        scrollRef.current?.scrollTo(Math.max(0, top + height - viewportH + paddingY), {
          animated: false,
        });
      }
    }
    return true;
  };

  const focus = useFocusable({ disabled: !focusable, onKeyDown: handleKeyDown });

  if (items.length === 0 && empty !== undefined) {
    return (
      <Box
        {...box}
        style={style}
        alignItems="center"
        justifyContent="center"
        onLayout={(l) => {
          setViewportH(l.height);
          setViewportW(l.width);
          box.onLayout?.(l);
        }}
      >
        {empty}
      </Box>
    );
  }

  const visibleRows: ReactNode[] = [];
  if (win.endIndex >= win.startIndex) {
    for (let i = win.startIndex; i <= win.endIndex; i++) {
      const item = items[i]!;
      const rel = i - win.startIndex;
      const top = win.offsets[rel]!;
      const rowH = win.heights[rel]!;
      const key = getKey ? getKey(item, i) : i;
      visibleRows.push(
        <Box
          key={key}
          position="absolute"
          x={paddingX}
          y={top}
          width={paddingX > 0 ? Math.max(0, (viewportW || 0) - paddingX * 2) || "100%" : "100%"}
          height={rowH}
          flexDirection="column"
        >
          {renderItem(item, i)}
        </Box>,
      );
    }
  }

  return (
    <ScrollView
      {...box}
      ref={scrollRef}
      style={style}
      showsIndicator={showsIndicator}
      bounces={bounces}
      focusable={false}
      onLayout={(l) => {
        setViewportH(l.height);
        setViewportW(l.width);
        box.onLayout?.(l);
      }}
      onPointerDown={
        focusable || box.onPointerDown
          ? (e) => {
              if (focusable) {
                focus.markPressed();
                focus.focus("pointer");
              }
              box.onPointerDown?.(e);
            }
          : undefined
      }
      onScroll={(offset) => {
        setScrollOffset(offset);
        onScroll?.(offset);
      }}
      contentStyle={{ width: "100%", height: Math.max(win.totalHeight, 1) }}
    >
      {visibleRows}
    </ScrollView>
  );
}
