/**
 * The list under a field: rows of one height, one of them selected. The
 * selection is a single highlight that slides between rows; the list scrolls
 * by whole rows to keep it in view, so a row is never cut at an edge once
 * things are at rest. The pointer selects what it moves over and activates what
 * it presses; the wheel and a finger scroll.
 */

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, instant, Rect, type StagePointerEvent, type StageWheelEvent } from "proscenium";
import { useLook } from "../style.js";
import { innerRadius } from "../ui.js";
import { rowHeight, useInkMotion } from "./Overlay.js";

export interface PickListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /** One row's content, laid out in a row as wide as the list. Keep it the same function between renders. */
  renderRow: (item: T, selected: boolean) => ReactNode;
  selected: number;
  /** The pointer or the wheel chose another row. */
  onSelect: (index: number) => void;
  /** A row was pressed. */
  onActivate: (index: number) => void;
  /** A press of the secondary button. */
  onSecondaryPress?: () => void;
  width: number;
  /** Rows shown at once, at most. */
  rows: number;
  /** Changes when the items are another list altogether (a new query): the list then starts over without gliding. */
  resetKey?: string;
  /** Shown but not to be touched: the pointer goes through it. */
  inert?: boolean;
}

/** The first row to show so that SELECTED sits in the middle of ROWS, where the list allows. */
function centered(selected: number, count: number, rows: number): number {
  return Math.max(0, Math.min(count - rows, selected - Math.floor((rows - 1) / 2)));
}

interface SlotProps<T> {
  item: T;
  selected: boolean;
  y: number;
  width: number;
  height: number;
  renderRow: (item: T, selected: boolean) => ReactNode;
}

function Slot<T>({ item, selected, y, width, height, renderRow }: SlotProps<T>) {
  const look = useLook();
  return (
    <Box
      x={0}
      y={y}
      width={width}
      height={height}
      flexDirection="row"
      alignItems="center"
      gap={look.space.lg}
      paddingX={look.size.rowPadX}
      transition={instant}
    >
      {renderRow(item, selected)}
    </Box>
  );
}

const MemoSlot = memo(Slot) as typeof Slot;

export function PickList<T>({
  items,
  keyOf,
  renderRow,
  selected,
  onSelect,
  onActivate,
  onSecondaryPress,
  width,
  rows,
  resetKey = "",
  inert = false,
}: PickListProps<T>) {
  const look = useLook();
  const { color, motion } = look;
  const ink = useInkMotion();
  const count = items.length;
  const visible = Math.max(1, Math.min(rows, count));
  const row = rowHeight(look);
  const height = visible * row;
  const last = Math.max(0, count - visible);

  // The first row shown. It follows the selection, and the wheel moves it.
  const [top, setTop] = useState(() => centered(selected, count, visible));
  let first = Math.max(0, Math.min(last, top));
  if (selected < first) first = Math.max(0, selected);
  else if (selected > first + visible - 1) first = Math.min(last, selected - visible + 1);
  if (first !== top) setTop(first);

  // What was last shown, to tell a step from a leap: a leap does not glide past rows that are not there.
  const was = useRef({ first, selected, resetKey, visible });
  const fresh = was.current.resetKey !== resetKey;
  const leap = fresh || Math.abs(first - was.current.first) > visible;
  const hop = fresh || Math.abs(selected - was.current.selected) > visible;
  // Rows that went are gone at once, so the list is shorter at once; rows that came are uncovered as it grows.
  const resize = visible < was.current.visible ? instant : { default: motion.layout };
  useEffect(() => {
    was.current = { first, selected, resetKey, visible };
  });

  const [pressed, setPressed] = useState<number | null>(null);
  const pointer = useRef({ x: NaN, y: NaN });
  const travel = useRef(0);

  const indexAt = (event: StagePointerEvent) =>
    Math.max(0, Math.min(count - 1, first + Math.floor(event.localY / row)));

  /** Scrolls BY rows; the selection goes to the row that comes under the pointer, LINE rows down the view. */
  const scrollBy = (by: number, line: number) => {
    const next = Math.max(0, Math.min(last, first + by));
    if (next === first) return;
    setTop(next);
    const under = Math.min(count - 1, next + Math.max(0, Math.min(visible - 1, line)));
    if (under !== selected) onSelect(under);
  };

  const onWheel = (event: StageWheelEvent) => {
    if (event.orientation !== "vertical") return;
    event.stopPropagation();
    const line = Math.floor(event.localY / row);
    if (event.source === "wheel") {
      scrollBy(Math.sign(event.delta) * 3, line);
      return;
    }
    // A finger or a touchpad: whole rows as their travel adds up.
    travel.current += event.delta;
    const by = Math.trunc(travel.current / row);
    if (by === 0) return;
    travel.current -= by * row;
    scrollBy(by, line);
  };

  // Rows near the ones shown; a page either side covers any glide.
  const from = count > 3 * visible ? Math.max(0, first - visible) : 0;
  const to = count > 3 * visible ? Math.min(count, first + 2 * visible) : count;

  const thumb = Math.max(look.px(16), Math.round((height * visible) / Math.max(1, count)));
  const gutter = Math.round((look.size.popupPad - look.px(2)) / 2);

  return (
    <Box width={width} height={height} flexShrink={0} transition={resize}>
      <Box position="absolute" x={0} y={0} width={width} height={height} clip transition={resize}>
        <Group position="absolute" x={0} y={-first * row} transition={leap ? instant : { default: motion.layout }}>
          {count > 0 && (
            <Rect
              x={0}
              y={selected * row}
              width={width}
              height={row}
              radius={innerRadius(look)}
              fill={pressed === selected ? color.fillPressed : color.fillHover}
              border={{ width: 1, color: color.lineHover }}
              transition={{ default: hop ? instant : motion.quick, fill: ink, border: motion.theme }}
            />
          )}
          {items.slice(from, to).map((item, offset) => (
            <MemoSlot
              key={keyOf(item)}
              item={item}
              selected={from + offset === selected}
              y={(from + offset) * row}
              width={width}
              height={row}
              renderRow={renderRow}
            />
          ))}
        </Group>
      </Box>
      {count > 0 && !inert && (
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
            if (event.button === 273) {
              if (!onSecondaryPress) return;
              event.stopPropagation();
              onSecondaryPress();
              return;
            }
            if (event.button !== undefined && event.button !== 272) return;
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
          onWheel={onWheel}
        />
      )}
      {count > visible && (
        <Rect
          position="absolute"
          x={width + gutter}
          y={Math.round(((height - thumb) * first) / last)}
          width={look.px(2)}
          height={thumb}
          fill={color.faint}
          transition={{ default: leap ? instant : motion.layout, fill: motion.theme }}
        />
      )}
    </Box>
  );
}
