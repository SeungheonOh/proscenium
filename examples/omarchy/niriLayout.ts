/**
 * Authentic Niri Column + Vertical-Stack Layout Engine for Proscenium
 *
 * Adapted directly from `examples/niri/model.ts` & `examples/canvas/RoomFrames.tsx`:
 *   - Endless horizontal strip of columns per workspace
 *   - Every column holds 1..N vertically stacked tiles with adjustable height weights
 *   - Exact `computeNiriDropTarget` + `computeNiriHintBox` for live glowing drop-target
 *     highlights: drag near column edges to insert a new column, or drag over the
 *     top/bottom of a column to vertically stack (consume) into a vertical split!
 *   - Exact `fitNiriScroll` minimal-scroll focus tracking
 *   - Live draggable column-width & vertical-tile-height resize helpers
 */

import type { Rectangle } from "proscenium";

export interface NiriTile {
  window: number;
  weight: number;
}

export interface NiriColumn {
  tiles: NiriTile[];
  /** Custom width in logical px, or null to use default proportion */
  width: number | null;
}

export interface PlacedNiriTile {
  window: number;
  colIndex: number;
  rowIndex: number;
  colCount: number;
  rowCount: number;
  box: Rectangle;
}

export interface NiriPlacedStrip {
  columns: NiriColumn[];
  tiles: PlacedNiriTile[];
  boxes: Map<number, Rectangle>;
  colXs: number[];
  colWidths: number[];
  totalWidth: number;
  maxScroll: number;
  clampedScroll: number;
}

export type NiriDropTarget =
  | { kind: "column"; colIndex: number }
  | { kind: "tile"; colIndex: number; rowIndex: number };

/**
 * Reconcile a workspace's Niri column structure against its live tiled window ids
 * (pruning closed/floated windows and appending new windows as their own columns).
 */
export function reconcileNiriColumns(
  prev: readonly NiriColumn[] | undefined,
  tiledIds: readonly number[],
): NiriColumn[] {
  const liveSet = new Set(tiledIds);
  const seen = new Set<number>();
  const next: NiriColumn[] = [];

  for (const col of prev ?? []) {
    const keptTiles = col.tiles.filter((t) => {
      if (!liveSet.has(t.window) || seen.has(t.window)) return false;
      seen.add(t.window);
      return true;
    });
    if (keptTiles.length > 0) {
      next.push({ tiles: keptTiles, width: col.width });
    }
  }

  for (const id of tiledIds) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push({ tiles: [{ window: id, weight: 1 }], width: null });
    }
  }

  return next;
}

export function placeNiriStrip(
  columns: readonly NiriColumn[],
  area: Rectangle,
  gap: number,
  rawScroll: number,
): NiriPlacedStrip {
  const boxes = new Map<number, Rectangle>();
  const tiles: PlacedNiriTile[] = [];
  if (columns.length === 0) {
    return {
      columns: [],
      tiles,
      boxes,
      colXs: [],
      colWidths: [],
      totalWidth: 0,
      maxScroll: 0,
      clampedScroll: 0,
    };
  }

  const defaultW = Math.round(
    columns.length === 1
      ? area.width * 0.86
      : Math.max(400, Math.min(area.width * 0.56, 760)),
  );

  const colWidths = columns.map((c) =>
    c.width !== null ? Math.max(280, Math.min(area.width, Math.round(c.width))) : defaultW,
  );

  const totalWidth =
    colWidths.reduce((a, b) => a + b, 0) + Math.max(0, columns.length - 1) * gap;
  const maxScroll = Math.max(0, totalWidth - area.width);
  const clampedScroll = Math.max(0, Math.min(maxScroll, Math.round(rawScroll)));

  const startX =
    totalWidth <= area.width
      ? Math.round(area.x + (area.width - totalWidth) / 2)
      : Math.round(area.x - clampedScroll);

  const colXs: number[] = [];
  let cursorX = startX;

  columns.forEach((col, colIndex) => {
    const cw = colWidths[colIndex]!;
    colXs.push(cursorX);

    const rowCount = col.tiles.length;
    const totalWeight = col.tiles.reduce((sum, t) => sum + Math.max(0.1, t.weight), 0);
    const availH = Math.max(120, area.height - Math.max(0, rowCount - 1) * gap);
    let cursorY = area.y;
    let remainingH = availH;

    col.tiles.forEach((tile, rowIndex) => {
      const isLast = rowIndex === rowCount - 1;
      const th = isLast
        ? Math.max(100, remainingH)
        : Math.max(100, Math.round((availH * Math.max(0.1, tile.weight)) / totalWeight));
      remainingH -= th;
      const box: Rectangle = { x: cursorX, y: cursorY, width: cw, height: th };
      boxes.set(tile.window, box);
      tiles.push({
        window: tile.window,
        colIndex,
        rowIndex,
        colCount: columns.length,
        rowCount,
        box,
      });
      cursorY += th + gap;
    });

    cursorX += cw + gap;
  });

  return {
    columns: columns as NiriColumn[],
    tiles,
    boxes,
    colXs,
    colWidths,
    totalWidth,
    maxScroll,
    clampedScroll,
  };
}

/** Minimal scroll adjustment that brings `winId`'s column cleanly into `area`. */
export function fitNiriScroll(
  placed: NiriPlacedStrip,
  winId: number,
  area: Rectangle,
): number {
  if (placed.maxScroll <= 0) return 0;
  const box = placed.boxes.get(winId);
  if (!box) return placed.clampedScroll;
  const relLeft = box.x - area.x;
  const relRight = relLeft + box.width;
  if (relLeft < 0) return Math.max(0, Math.round(placed.clampedScroll + relLeft));
  if (relRight > area.width) {
    return Math.min(placed.maxScroll, Math.round(placed.clampedScroll + (relRight - area.width)));
  }
  return placed.clampedScroll;
}

/** Remove a window from its column (dropping the column if emptied). */
export function removeWindowFromNiri(
  columns: readonly NiriColumn[],
  winId: number,
): NiriColumn[] {
  const out: NiriColumn[] = [];
  for (const col of columns) {
    const tiles = col.tiles.filter((t) => t.window !== winId);
    if (tiles.length > 0) out.push({ ...col, tiles });
  }
  return out;
}

/**
 * Compute where a dragged window centered at `(px, py)` (screen coords) would land:
 * - Near a column's outer ~22% left/right edge or past the ends -> inserts a new column
 * - Over the inner body of a column -> stacks vertically above/below the tile under `(px, py)`
 */
export function computeNiriDropTarget(
  placed: NiriPlacedStrip,
  px: number,
  py: number,
  area: Rectangle,
  gap: number,
): NiriDropTarget {
  const n = placed.columns.length;
  if (n === 0) return { kind: "column", colIndex: 0 };

  const firstX = placed.colXs[0]!;
  const lastRight = placed.colXs[n - 1]! + placed.colWidths[n - 1]!;
  if (px < firstX + Math.min(90, placed.colWidths[0]! * 0.22)) {
    return { kind: "column", colIndex: 0 };
  }
  if (px > lastRight - Math.min(90, placed.colWidths[n - 1]! * 0.22)) {
    return { kind: "column", colIndex: n };
  }

  for (let c = 0; c < n; c++) {
    const cx = placed.colXs[c]!;
    const cw = placed.colWidths[c]!;
    const edgeBand = Math.min(76, cw * 0.22);

    // Gap before column c (or left edge band)
    if (px >= cx - gap - edgeBand && px < cx + edgeBand) {
      return { kind: "column", colIndex: c };
    }
    // Right edge band -> gap after column c
    if (px > cx + cw - edgeBand && px <= cx + cw + gap) {
      return { kind: "column", colIndex: c + 1 };
    }
    // Inside column c -> vertical stack target!
    if (px >= cx + edgeBand && px <= cx + cw - edgeBand) {
      const colTiles = placed.tiles.filter((t) => t.colIndex === c);
      let rowIndex = colTiles.length;
      for (let r = 0; r < colTiles.length; r++) {
        const b = colTiles[r]!.box;
        if (py < b.y + b.height / 2) {
          rowIndex = r;
          break;
        }
      }
      return { kind: "tile", colIndex: c, rowIndex };
    }
  }

  // Fallback: nearest column boundary
  let bestCol = 0;
  let bestDist = Infinity;
  for (let c = 0; c <= n; c++) {
    const edge = c < n ? placed.colXs[c]! : lastRight;
    const dist = Math.abs(edge - px);
    if (dist < bestDist) {
      bestDist = dist;
      bestCol = c;
    }
  }
  void area;
  return { kind: "column", colIndex: bestCol };
}

/** Visual highlight rectangle (in screen coords) showing exactly where a drop lands. */
export function computeNiriHintBox(
  placed: NiriPlacedStrip,
  target: NiriDropTarget,
  area: Rectangle,
  gap: number,
): Rectangle {
  const n = placed.columns.length;
  if (target.kind === "column") {
    const hintW = Math.min(180, Math.round(area.width * 0.16));
    let x = area.x;
    if (n === 0) {
      x = Math.round(area.x + (area.width - hintW) / 2);
    } else if (target.colIndex === 0) {
      x = placed.colXs[0]!;
    } else if (target.colIndex >= n) {
      x = placed.colXs[n - 1]! + placed.colWidths[n - 1]! - hintW;
    } else {
      x = Math.round(placed.colXs[target.colIndex]! - gap / 2 - hintW / 2);
    }
    x = Math.max(area.x, Math.min(area.x + area.width - hintW, x));
    return { x, y: area.y, width: hintW, height: area.height };
  }

  const cx = placed.colXs[target.colIndex] ?? area.x;
  const cw = placed.colWidths[target.colIndex] ?? Math.round(area.width * 0.5);
  const colTiles = placed.tiles.filter((t) => t.colIndex === target.colIndex);
  const hintH = Math.min(168, Math.round(area.height * 0.28));

  let y = area.y;
  if (colTiles.length === 0 || target.rowIndex === 0) {
    y = area.y;
  } else if (target.rowIndex >= colTiles.length) {
    y = area.y + area.height - hintH;
  } else {
    y = Math.round(colTiles[target.rowIndex]!.box.y - gap / 2 - hintH / 2);
  }
  y = Math.max(area.y, Math.min(area.y + area.height - hintH, y));
  return { x: cx, y, width: cw, height: hintH };
}

/** Insert `winId` into `columns` at `target`. */
export function applyNiriDrop(
  columns: readonly NiriColumn[],
  winId: number,
  target: NiriDropTarget,
  preservedWidth: number | null,
): NiriColumn[] {
  const next = columns.map((c) => ({ ...c, tiles: [...c.tiles] }));
  if (target.kind === "column") {
    const idx = Math.max(0, Math.min(next.length, target.colIndex));
    next.splice(idx, 0, { tiles: [{ window: winId, weight: 1 }], width: preservedWidth });
    return next;
  }
  const col = next[target.colIndex];
  if (!col) {
    next.push({ tiles: [{ window: winId, weight: 1 }], width: preservedWidth });
    return next;
  }
  const rIdx = Math.max(0, Math.min(col.tiles.length, target.rowIndex));
  col.tiles.splice(rIdx, 0, { window: winId, weight: 1 });
  return next;
}

/**
 * Consume the next column's top tile into `winId`'s column (vertical split!),
 * OR if `winId` is already in a multi-tile column, expel `winId` out into its own column!
 */
export function toggleConsumeOrExpel(
  columns: readonly NiriColumn[],
  winId: number,
): { columns: NiriColumn[]; action: "consumed" | "expelled" | "noop" } {
  const next = columns.map((c) => ({ ...c, tiles: [...c.tiles] }));
  const colIdx = next.findIndex((c) => c.tiles.some((t) => t.window === winId));
  if (colIdx < 0) return { columns: next, action: "noop" };
  const col = next[colIdx]!;

  // Already vertically stacked -> expel `winId` into its own column to the right
  if (col.tiles.length > 1) {
    const tIdx = col.tiles.findIndex((t) => t.window === winId);
    const [tile] = col.tiles.splice(tIdx, 1);
    if (tile) {
      next.splice(colIdx + 1, 0, { tiles: [{ window: tile.window, weight: 1 }], width: null });
    }
    return { columns: next, action: "expelled" };
  }

  // Single-tile column -> consume adjacent column's first tile into this column!
  const donorIdx = colIdx + 1 < next.length ? colIdx + 1 : colIdx - 1;
  if (donorIdx < 0 || donorIdx >= next.length) return { columns: next, action: "noop" };
  const donor = next[donorIdx]!;
  const [stolen] = donor.tiles.splice(0, 1);
  if (!stolen) return { columns: next, action: "noop" };
  col.tiles.push({ window: stolen.window, weight: 1 });
  if (donor.tiles.length === 0) next.splice(donorIdx, 1);
  return { columns: next, action: "consumed" };
}

/** Reorder a column left or right by `delta`. */
export function moveNiriColumn(
  columns: readonly NiriColumn[],
  winId: number,
  delta: 1 | -1,
): NiriColumn[] {
  const next = columns.map((c) => ({ ...c, tiles: [...c.tiles] }));
  const idx = next.findIndex((c) => c.tiles.some((t) => t.window === winId));
  if (idx < 0 || next.length < 2) return next;
  const to = (idx + delta + next.length) % next.length;
  const [col] = next.splice(idx, 1);
  if (col) next.splice(to, 0, col);
  return next;
}

/** Adjust vertical split weights between `rowIndex` and `rowIndex + 1` in `colIndex`. */
export function resizeNiriVerticalSplit(
  columns: readonly NiriColumn[],
  colIndex: number,
  rowIndex: number,
  topHeightPx: number,
  combinedHeightPx: number,
): NiriColumn[] {
  const next = columns.map((c) => ({ ...c, tiles: c.tiles.map((t) => ({ ...t })) }));
  const col = next[colIndex];
  if (!col || rowIndex < 0 || rowIndex + 1 >= col.tiles.length) return next;
  const a = col.tiles[rowIndex]!;
  const b = col.tiles[rowIndex + 1]!;
  const totalW = Math.max(0.2, a.weight + b.weight);
  const frac = Math.max(0.2, Math.min(0.8, topHeightPx / Math.max(combinedHeightPx, 1)));
  a.weight = totalW * frac;
  b.weight = totalW * (1 - frac);
  return next;
}
