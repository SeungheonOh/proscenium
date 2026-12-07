/**
 * Resizing tiles with the pointer, as Hyprland on Omarchy does with
 * `resize_on_border`: the line between two tiles is taken hold of in the gap
 * between them and follows the pointer, and so do the tiles on either side.
 *
 * Every layout has its lines: a dwindle tree's splits, master's share and the
 * lines between its stacked windows, a strip's column widths and the lines
 * between the windows of a column. A line is drawn as an unseen handle over
 * the gap, the gap and the two borders wide, so it never takes a click or a
 * scrollbar from a window; where two lines meet, a handle there takes both.
 * The work area's own edges have none, so no cursor promises a resize there.
 *
 * Super with the right button, and a window's own edges (client-side
 * decorations), take the same lines by the edges they name.
 */

import { type ReactNode } from "react";
import { Group, type Rectangle, type StagePointerEvent } from "proscenium";
import { splitLines, type MinimumSize } from "../hypr/dwindle.js";
import { masterLines, moveMasterLine } from "../hypr/master.js";
import { mouseButton } from "./style.js";
import { workspaceWindows } from "../hypr/tiling.js";
import { hyprWorkspace, type World, type WorldAction } from "../meta/worlds.js";
import { defaultWidth } from "../niri/config.js";
import { config } from "./config.js";
import { stripOf, type ScrollLayout } from "./layouts.js";

/** A line between tiles that a drag moves. */
export interface Line {
  key: string;
  /** "x": an upright line, moved sideways; "y": a line across, moved up and down. */
  axis: "x" | "y";
  /** Where it is (an x, or a y), as the middle of the gap it lies in, in the workspace's terms. */
  position: number;
  /** How long it is, along the other axis: what it divides, gaps not taken. */
  from: number;
  to: number;
  /** How far it can go either way. */
  min: number;
  max: number;
  /** Where a double click puts it: halfway, or the layout's own size. */
  rest: number;
  /** What puts it at POSITION, for the world as it was when it was taken hold of. */
  place: (position: number) => WorldAction[];
}

/** The smallest a window's client may be made by a drag, where it does not ask for more. */
const floor = { width: 120, height: 80 };

/** Each window's smallest size as a tile measures it: what its client asks for, with its border and gaps around it. */
export function tileMinimum(windows: ReadonlyMap<number, { minWidth: number; minHeight: number }>): MinimumSize {
  // A tile's box holds its border, and gives up half the gap, or the outer gap, on each side: at most both.
  const around = 2 * config.border + config.gapsIn + config.gapsOut;
  return (window) => {
    const info = windows.get(window);
    return {
      width: Math.max(floor.width, info?.minWidth ?? 0) + around,
      height: Math.max(floor.height, info?.minHeight ?? 0) + around,
    };
  };
}

/** MINIMUM written down for WINDOWS, as the hypr world's actions carry it. */
function minimumRecord(windows: readonly number[], minimum: MinimumSize): Record<number, { width: number; height: number }> {
  return Object.fromEntries(windows.map((id) => [id, minimum(id)]));
}

/**
 * The lines of WORLD's tiles in AREA. SCROLL is a strip's layout as it is drawn, view and all; MINIMUM keeps
 * every window at least its smallest size.
 */
export function linesOf(world: World, area: Rectangle, present: ReadonlySet<number>, minimum: MinimumSize, scroll: ScrollLayout | null): Line[] {
  if (world.kind === "hypr") {
    const { state } = world;
    const tiled = workspaceWindows(state, hyprWorkspace, present).filter((id) => !state.floating[id]);
    if (tiled.length < 2) return [];
    const min = minimumRecord(tiled, minimum);
    if (state.layouts[hyprWorkspace] === "master") {
      const sizes = state.master?.[hyprWorkspace] ?? {};
      return masterLines(tiled, area, sizes, minimum).map((line) => {
        const [start, span] = line.stacked ? [line.box.y, line.box.height] : [line.box.x, line.box.width];
        return {
          key: `master:${line.index}`,
          axis: line.stacked ? "y" : "x",
          position: line.position,
          from: line.stacked ? line.box.x : line.box.y,
          to: line.stacked ? line.box.x + line.box.width : line.box.y + line.box.height,
          min: line.min,
          max: line.max,
          // The master's line goes back to Hyprland's share; a line between two stacked windows halves their height.
          rest: line.index === -1 ? area.x + area.width * 0.55 : start + span / 2,
          place: (position) => {
            const moved = moveMasterLine(tiled, area, sizes, line.index, position, minimum);
            const changed = line.index === -1 ? { ratio: moved.ratio } : { weights: moved.weights };
            return [{ kind: "hypr", action: { type: "masterSizes", workspace: hyprWorkspace, sizes: changed } }];
          },
        };
      });
    }
    return splitLines(state.trees[hyprWorkspace] ?? null, area, minimum).map((line) => {
      const [start, span] = line.stacked ? [line.box.y, line.box.height] : [line.box.x, line.box.width];
      return {
        key: `split:${line.path}`,
        axis: line.stacked ? "y" : "x",
        position: line.position,
        from: line.stacked ? line.box.x : line.box.y,
        to: line.stacked ? line.box.x + line.box.width : line.box.y + line.box.height,
        min: line.min,
        max: line.max,
        rest: start + span / 2,
        place: (position) => [{ kind: "hypr", action: { type: "moveSplit", workspace: hyprWorkspace, path: line.path, position, min, area } }],
      };
    });
  }
  const strip = stripOf(world);
  if (!strip || !scroll) return [];
  const gap = config.gapsIn * 2;
  const outer = config.gapsOut;
  const lines: Line[] = [];
  const right = area.x + area.width - outer;
  strip.columns.forEach((column, index) => {
    if (column.sizing !== "normal") return;
    const width = scroll.widths[index]!;
    const left = area.x + outer + scroll.xs[index]! - scroll.view;
    const first = column.tiles[0]!.window;
    // A column's right edge sets its width, the columns after it moving along, as a strip's do. Not where it
    // lies at the work area's edge or past it, nor for a column out of sight.
    const edge = left + width;
    if (edge + gap / 2 < right && edge > area.x + outer && !column.fullWidth) {
      const least = Math.max(...column.tiles.map((tile) => minimum(tile.window).width - config.gapsIn - config.gapsOut));
      lines.push({
        key: `column:${first}`,
        axis: "x",
        position: edge + gap / 2,
        from: area.y,
        to: area.y + area.height,
        min: Math.min(edge + gap / 2, left + least + gap / 2),
        max: Math.max(edge + gap / 2, left + scroll.span + gap / 2),
        rest: left + Math.round((scroll.span + gap) * defaultWidth - gap) + gap / 2,
        place: (position) => [{ kind: "niri", action: { type: "resizeColumn", window: first, width: Math.round(position - gap / 2 - left) } }],
      });
    }
    if (column.tabbed || column.tiles.length < 2) return;
    // Between two windows of a column, their two heights are shared out anew; the others keep theirs.
    const boxes = column.tiles.map((tile) => scroll.boxes.get(tile.window)!);
    for (let row = 0; row < column.tiles.length - 1; row++) {
      const above = boxes[row]!;
      const below = boxes[row + 1]!;
      const at = above.y + above.height + gap / 2;
      const top = above.y;
      const bottom = below.y + below.height;
      const leastAbove = minimum(column.tiles[row]!.window).height - config.gapsIn - config.gapsOut;
      const leastBelow = minimum(column.tiles[row + 1]!.window).height - config.gapsIn - config.gapsOut;
      lines.push({
        key: `tile:${column.tiles[row]!.window}`,
        axis: "y",
        position: at,
        from: left - gap / 2,
        to: edge + gap / 2,
        min: Math.min(at, top + leastAbove + gap / 2),
        max: Math.max(at, bottom - leastBelow - gap / 2),
        rest: (top + bottom) / 2,
        place: (position) => {
          const heights = boxes.map((box) => box.height);
          const both = heights[row]! + heights[row + 1]!;
          heights[row] = position - gap / 2 - top;
          heights[row + 1] = both - heights[row]!;
          return [{ kind: "niri", action: { type: "tileWeights", window: first, weights: heights } }];
        },
      });
    }
  });
  return lines;
}

/** Whether A and B are within a pixel. */
const near = (a: number, b: number) => Math.abs(a - b) < 1;

/** Where an end of a line meets another line across it: a handle there takes both. */
export interface Junction {
  key: string;
  lines: [Line, Line];
}

/** The places where an end of one of LINES lies on another. */
export function junctionsOf(lines: readonly Line[]): Junction[] {
  const out: Junction[] = [];
  for (const line of lines) {
    for (const other of lines) {
      if (other.axis === line.axis) continue;
      // LINE ends on OTHER: at OTHER's position, and within its length.
      const ends = (near(line.from, other.position) || near(line.to, other.position)) && line.position > other.from && line.position < other.to;
      if (ends) out.push({ key: `${line.key}+${other.key}`, lines: [line, other] });
    }
  }
  return out;
}

/** The line on EDGE of BOX (a tile's box, border and all), of LINES: the one in the gap along that side. */
export function lineAt(lines: readonly Line[], box: Rectangle, edge: "left" | "right" | "top" | "bottom"): Line | null {
  const gap = config.gapsIn * 2;
  const axis = edge === "left" || edge === "right" ? "x" : "y";
  const at =
    edge === "left" ? box.x - gap / 2 : edge === "right" ? box.x + box.width + gap / 2 : edge === "top" ? box.y - gap / 2 : box.y + box.height + gap / 2;
  const middle = axis === "x" ? box.y + box.height / 2 : box.x + box.width / 2;
  return lines.find((line) => line.axis === axis && Math.abs(line.position - at) <= 2 && line.from <= middle && middle <= line.to) ?? null;
}

/** How far into the corner of two lines a handle there reaches along each, past the gap. */
const cornerReach = 18;

interface Handle {
  key: string;
  box: Rectangle;
  lines: Line[];
  cursor: "ew-resize" | "ns-resize" | "move";
}

/**
 * The handles for LINES in AREA: a line's over the gap it lies in, the gap and the borders on either side wide
 * (at least eight pixels, so a desktop without gaps still has one, over the borders), along its length but not
 * into the work area's outer gap; and over each junction one for both lines, reaching a little along each.
 */
function handlesOf(lines: readonly Line[], area: Rectangle): Handle[] {
  const gap = config.gapsIn * 2;
  const half = gap / 2;
  const reach = Math.max(4, half + config.border);
  // Across a line at P, from the first window's border to the second's, in whole pixels as the tiles are.
  const across = (p: number): [number, number] =>
    half + config.border >= 4 ? [Math.round(p - half) - config.border, Math.round(p + half) + config.border] : [Math.round(p - reach), Math.round(p + reach)];
  const inner = { x0: area.x + config.gapsOut, y0: area.y + config.gapsOut, x1: area.x + area.width - config.gapsOut, y1: area.y + area.height - config.gapsOut };
  const clip = (x0: number, y0: number, x1: number, y1: number): Rectangle | null => {
    const [left, top] = [Math.max(x0, inner.x0), Math.max(y0, inner.y0)];
    const [right, bottom] = [Math.min(x1, inner.x1), Math.min(y1, inner.y1)];
    return right - left >= 1 && bottom - top >= 1 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  };
  const handles: Handle[] = [];
  for (const line of lines) {
    const [a, b] = across(line.position);
    const box = line.axis === "x" ? clip(a, line.from, b, line.to) : clip(line.from, a, line.to, b);
    if (box) handles.push({ key: line.key, box, lines: [line], cursor: line.axis === "x" ? "ew-resize" : "ns-resize" });
  }
  for (const { key, lines: [line, other] } of junctionsOf(lines)) {
    // LINE ends on OTHER: the corner covers OTHER's gap a little either side of LINE, and LINE's gap a little
    // past OTHER's, on the side LINE goes.
    const [a, b] = across(other.position);
    const [c, d] = across(line.position);
    const alongOther = [c - cornerReach, d + cornerReach] as const;
    const alongLine = [line.from < other.position - 1 ? a - cornerReach : a, line.to > other.position + 1 ? b + cornerReach : b] as const;
    const parts =
      line.axis === "x"
        ? [clip(alongOther[0], a, alongOther[1], b), clip(c, alongLine[0], d, alongLine[1])]
        : [clip(a, alongOther[0], b, alongOther[1]), clip(alongLine[0], c, alongLine[1], d)];
    // The line's own handle runs into OTHER's gap; the corner's lies over both.
    parts.forEach((box, index) => box && handles.push({ key: `${key}:${index}`, box, lines: [line, other], cursor: "move" }));
  }
  return handles;
}

/**
 * The handles of a workspace's LINES, over its tiles and under its floating windows. A press on one calls
 * ONGRAB with the lines it takes and the pointer (in the workspace's terms); a second press in a row, ONRESET.
 * The pointer stays with the handle until it is let go: ONMOVE and ONRELEASE.
 */
export function Dividers({
  lines,
  area,
  onGrab,
  onMove,
  onRelease,
  onReset,
}: {
  lines: readonly Line[];
  area: Rectangle;
  onGrab: (lines: Line[], x: number, y: number) => void;
  onMove: (x: number, y: number) => void;
  onRelease: () => void;
  onReset: (lines: Line[]) => void;
}): ReactNode {
  const left = (event: StagePointerEvent) => event.button === undefined || event.button === mouseButton.left;
  return handlesOf(lines, area).map((handle) => (
    <Group
      key={handle.key}
      x={handle.box.x}
      y={handle.box.y}
      width={handle.box.width}
      height={handle.box.height}
      cursor={handle.cursor}
      onPointerDown={(event) => {
        if (!left(event)) return;
        if ((event.clickCount ?? 1) >= 2 && config.resetOnDoubleClick) onReset(handle.lines);
        else onGrab(handle.lines, event.x, event.y);
      }}
      onPointerMove={(event) => onMove(event.x, event.y)}
      onPointerUp={(event) => left(event) && onRelease()}
    />
  ));
}
