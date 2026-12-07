/**
 * The list under a search line, as Omarchy's menu draws it: rows 3 apart, one
 * of them selected, a hairline before the rows found deeper than the menu
 * that is open. The selection is one highlight that glides between rows. A
 * list longer than its card ends mid-row, the next row peeking past the fold,
 * and scrolls to keep the selection in view with a peeking neighbour on the
 * side it travels to; rows cut at an edge fade, as under Omarchy's scrims. The
 * pointer selects what it moves over and activates what it presses; the wheel
 * and a finger scroll.
 */

import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, instant, Rect, type Motion, type StagePointerEvent, type StageWheelEvent } from "proscenium";
import { mouseButton, revealAfter, useLook } from "../style.js";
import { innerRadius } from "../ui.js";
import { metrics, useInkMotion, useLeaving, type Metrics } from "./Overlay.js";

/** Where each row of a list starts, where the hairline goes (-1 for none), and how tall it all is. */
export interface ListLayout {
  tops: number[];
  heights: number[];
  divider: number;
  total: number;
}

/** The layout of rows HEIGHTS tall, with the hairline before row DIVIDER (or none). */
export function layoutRows(heights: readonly number[], divider: number, m: Metrics): ListLayout {
  const tops: number[] = [];
  let y = 0;
  let line = -1;
  heights.forEach((height, index) => {
    if (index > 0) y += m.gap;
    if (index === divider && index > 0) {
      line = y + Math.floor(m.divider / 2);
      y += m.divider;
    }
    tops.push(y);
    y += height;
  });
  return { tops, heights: [...heights], divider: line, total: y };
}

/**
 * How tall a list of LAYOUT is in AVAILABLE pixels (Menu.qml foldedListHeight):
 * all of it when it fits, and otherwise it ends mid-row, the next row peeking,
 * never even on a row's edge, so the eye can tell there is more below.
 */
export function foldHeight(layout: ListLayout, available: number, m: Metrics): number {
  const count = layout.tops.length;
  if (count === 0) return m.row;
  if (layout.total <= available) return layout.total;
  const bottom = (index: number) => layout.tops[index]! + layout.heights[index]!;
  let full = 0;
  while (full < count && bottom(full) <= available) full++;
  while (full > 1 && bottom(full - 1) + m.gap + m.peek > available) full--;
  if (full < 1) return Math.max(available, m.row);
  return bottom(full - 1) + m.gap + m.peek;
}

export interface PickListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /** One row's content, laid out in a row as wide as the list. Keep it the same function between renders. */
  renderRow: (item: T, selected: boolean) => ReactNode;
  layout: ListLayout;
  /** The selected row; -1 for none. */
  selected: number;
  /** The pointer or the wheel chose another row. */
  onSelect: (index: number) => void;
  /** A row was pressed. */
  onActivate: (index: number) => void;
  /** A press of the secondary button. */
  onSecondaryPress?: () => void;
  width: number;
  /** The list's height on the card. */
  height: number;
  /** Changes when the items are another list altogether (a new query): the list then starts over without gliding. */
  resetKey?: string;
  /** Shown but not to be touched: the pointer goes through it. */
  inert?: boolean;
}

interface SlotProps<T> {
  item: T;
  selected: boolean;
  y: number;
  width: number;
  height: number;
  /** How much of it shows: rows cut at an edge fade. */
  opacity: number;
  /** Fade newly expanded below-fold rows behind the growing container edge. */
  delayedReveal: boolean;
  opacityMotion: Motion;
  renderRow: (item: T, selected: boolean) => ReactNode;
}

function Slot<T>({ item, selected, y, width, height, opacity, delayedReveal, opacityMotion, renderRow }: SlotProps<T>) {
  return (
    <Box
      x={0}
      y={y}
      width={width}
      height={height}
      flexDirection="row"
      alignItems="center"
      opacity={opacity}
      initial={delayedReveal ? { opacity: 0 } : undefined}
      transition={{ default: instant, opacity: opacityMotion }}
    >
      {renderRow(item, selected)}
    </Box>
  );
}

const MemoSlot = memo(Slot) as typeof Slot;

/** Where the list scrolled to S must be for row INDEX to show, with a peeking neighbour on either side where there is one. */
function reveal(layout: ListLayout, index: number, s: number, view: number, m: Metrics): number {
  const count = layout.tops.length;
  if (index < 0 || index >= count) return s;
  const most = Math.max(0, layout.total - view);
  const top = layout.tops[index]!;
  const bottom = top + layout.heights[index]!;
  const reach = m.peek + m.gap;
  let next = s;
  if (bottom > next + view) next = bottom - view;
  if (top < next) next = top;
  if (index < count - 1 && bottom + reach > next + view) next = Math.min(bottom + reach - view, most);
  if (index > 0 && top - reach < next) next = Math.max(top - reach, 0);
  return Math.max(0, Math.min(most, next));
}

export function PickList<T>({
  items,
  keyOf,
  renderRow,
  layout,
  selected,
  onSelect,
  onActivate,
  onSecondaryPress,
  width,
  height,
  resetKey = "",
  inert = false,
}: PickListProps<T>) {
  const look = useLook();
  const leaving = useLeaving();
  const { color } = look;
  const m = metrics(look);
  const ink = useInkMotion();
  const count = items.length;
  const most = Math.max(0, layout.total - height);

  // How far the list is scrolled, in pixels. It follows the selection, and the wheel moves it.
  const [scroll, setScroll] = useState(() => reveal(layout, selected, 0, height, m));
  const was = useRef({ selected, resetKey, count, height, scroll });
  const fresh = was.current.resetKey !== resetKey;
  let s = Math.max(0, Math.min(most, scroll));
  if (fresh) s = reveal(layout, selected, 0, height, m);
  else if (selected !== was.current.selected || count !== was.current.count || height !== was.current.height) {
    s = reveal(layout, selected, s, height, m);
  }
  // A leap does not glide past rows that are not there.
  const leap = fresh || Math.abs(s - was.current.scroll) > height;
  const hop = fresh || leap;
  const expanding = !fresh && height > was.current.height;
  const prevHeight = was.current.height;
  useLayoutEffect(() => {
    was.current = { selected, resetKey, count, height, scroll: s };
    if (s !== scroll) setScroll(s);
  });

  const [pressed, setPressed] = useState<number | null>(null);
  const pointer = useRef({ x: NaN, y: NaN });
  const travel = useRef(0);

  /** The row at Y in the list's content, or the nearest one. */
  const rowAt = (y: number) => {
    let found = 0;
    for (let index = 0; index < count; index++) {
      if (layout.tops[index]! <= y) found = index;
      else break;
    }
    return found;
  };
  const indexAt = (event: StagePointerEvent) => rowAt(event.localY + s);

  const scrollBy = (by: number, localY: number) => {
    const next = Math.max(0, Math.min(most, s + by));
    if (next === s) return;
    setScroll(next);
    // The selection goes to the row that comes under the pointer.
    const under = rowAt(localY + next);
    if (under !== selected) {
      was.current = { ...was.current, selected: under };
      onSelect(under);
    }
  };

  const onWheel = (event: StageWheelEvent) => {
    if (event.orientation !== "vertical") return;
    event.stopPropagation();
    if (event.source === "wheel") {
      scrollBy(Math.sign(event.delta) * 3 * (m.row + m.gap), event.localY);
      return;
    }
    travel.current += event.delta;
    const by = Math.trunc(travel.current);
    if (by === 0) return;
    travel.current -= by;
    scrollBy(by, event.localY);
  };

  // Rows near the ones shown; a view either side covers any glide. A list that opens first builds only the rows in
  // view, which is all its first frame shows, and the rest a moment later.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWide(true), 0);
    return () => clearTimeout(timer);
  }, []);
  const near = (index: number) => {
    const top = layout.tops[index]!;
    const bottom = top + layout.heights[index]!;
    return wide ? bottom >= s - height && top <= s + 2 * height : bottom >= s && top <= s + height;
  };
  const fade = (index: number) => {
    const top = layout.tops[index]! - s;
    const bottom = top + layout.heights[index]!;
    const tall = layout.heights[index]! + m.peek;
    if (bottom > height + 0.5) return Math.max(0.2, Math.min(1, (height - top) / tall));
    if (top < -0.5) return Math.max(0.2, Math.min(1, bottom / tall));
    return 1;
  };

  const glide = leaving ? instant : look.motion.glide;
  const expandReveal = revealAfter(look, look.motion.resize, 0.35);
  return (
    <Box width={width} height={height} flexShrink={0} clip transition={{ default: look.motion.resize }}>
      <Group position="absolute" x={0} y={-s} transition={hop ? instant : { default: look.motion.scroll }}>
        {layout.divider >= 0 && (
          <Rect
            x={look.px(4)}
            y={layout.divider}
            width={width - 2 * look.px(4)}
            height={1}
            fill={color.hairline}
            transition={{ default: instant, fill: look.motion.theme }}
          />
        )}
        {count > 0 && selected >= 0 && selected < count && (
          <Rect
            x={0}
            y={layout.tops[selected]!}
            width={width}
            height={layout.heights[selected]!}
            radius={innerRadius(look)}
            fill={pressed === selected ? color.fillPressed : color.fillHover}
            transition={{ default: hop ? instant : glide, width: instant, fill: ink }}
          />
        )}
        {items.map((item, index) => {
          if (!near(index)) return null;
          const top = layout.tops[index]!;
          const delayedReveal = expanding && top - s >= prevHeight - 1;
          return (
            <MemoSlot
              key={keyOf(item)}
              item={item}
              selected={index === selected}
              y={top}
              width={width}
              height={layout.heights[index]!}
              opacity={fade(index)}
              delayedReveal={delayedReveal}
              opacityMotion={delayedReveal ? expandReveal : look.motion.scroll}
              renderRow={renderRow}
            />
          );
        })}
      </Group>
      {count > 0 && !inert && !leaving && (
        <Group
          position="absolute"
          x={0}
          y={0}
          width={width}
          height={height}
          cursor="pointer"
          onPointerMove={(event: StagePointerEvent) => {
            // Rows that scroll under a pointer at rest are not the pointer's choice.
            if (event.screenX === pointer.current.x && event.screenY === pointer.current.y) return;
            pointer.current = { x: event.screenX, y: event.screenY };
            const index = indexAt(event);
            if (index !== selected) onSelect(index);
          }}
          onPointerDown={(event: StagePointerEvent) => {
            if (event.button === mouseButton.right) {
              if (!onSecondaryPress) return;
              event.stopPropagation();
              onSecondaryPress();
              return;
            }
            if (event.button !== undefined && event.button !== mouseButton.left) return;
            const index = indexAt(event);
            if (index !== selected) onSelect(index);
            setPressed(index);
          }}
          onPointerUp={(event: StagePointerEvent) => {
            if (pressed === null) return;
            setPressed(null);
            const inside = event.localX >= 0 && event.localX <= width && event.localY >= 0 && event.localY <= height;
            if (inside && indexAt(event) === pressed) onActivate(pressed);
          }}
          onPointerLeave={() => setPressed(null)}
          onWheel={onWheel}
        />
      )}
    </Box>
  );
}
