/**
 * How a workspace arranges its windows: Hyprland's dwindle or master tiling,
 * or scroll, niri's strip of columns. Tiling is a hypr world and scroll a niri
 * world (../meta/worlds.ts); converting keeps every window, its order on screen,
 * which one has focus and where the floating ones float, so each window glides
 * from its old box to its new one.
 */

import { useCallback } from "react";
import { focus, type Rectangle } from "proscenium";
import { workspaceWindows } from "../hypr/tiling.js";
import { useMeta } from "../meta/MetaProvider.js";
import { hyprWorkspace, roomOutput, type World } from "../meta/worlds.js";
import { floaterBox, type Env, type Height, type Workspace } from "../niri/model.js";
import { config } from "./config.js";
import type { GlyphName } from "./ui.js";

export const layouts = ["dwindle", "master", "floating", "scroll"] as const;
export type Layout = (typeof layouts)[number];

export const layoutInfo: Record<Layout, { label: string; menuLabel: string; message: string; glyph: GlyphName }> = {
  dwindle: { label: "Dwindle", menuLabel: "Tiling", message: "tiling", glyph: "layoutDwindle" },
  master: { label: "Master", menuLabel: "Master", message: "master", glyph: "layoutMaster" },
  floating: { label: "Floating", menuLabel: "Floating", message: "floating", glyph: "layoutFloating" },
  scroll: { label: "Scroll", menuLabel: "Scrolling", message: "scrolling", glyph: "layoutScroll" },
};
export const layoutGlyphs: Record<Layout, GlyphName> = {
  dwindle: "layoutDwindle",
  master: "layoutMaster",
  floating: "layoutFloating",
  scroll: "layoutScroll",
};

export function layoutOf(world: World): Layout {
  if (world.kind === "niri") return "scroll";
  const layout = world.kind === "hypr" ? world.state.layouts[hyprWorkspace] : undefined;
  return layout === "master" || layout === "floating" ? layout : "dwindle";
}

/**
 * The layout after LAYOUT as Omarchy's Super+L cycles (omarchy-hyprland-workspace-layout-toggle): dwindle, floating,
 * scrolling and round; back (Super+Alt+L) the other way. Master is not in the cycle, and either way leads to dwindle.
 */
export function nextLayout(layout: Layout, step = 1): Layout {
  if (step >= 0) return layout === "dwindle" ? "floating" : layout === "floating" ? "scroll" : "dwindle";
  return layout === "dwindle" ? "scroll" : layout === "scroll" ? "floating" : "dwindle";
}

/** The niri workspace a scroll room shows. */
export function stripOf(world: World): Workspace | null {
  if (world.kind !== "niri") return null;
  const monitor = world.state.monitors[roomOutput];
  return monitor?.workspaces[monitor.active] ?? null;
}

/** A scroll room's tiled windows, column by column. */
export function scrollWindows(strip: Workspace | null): number[] {
  return strip?.columns.flatMap((column) => column.tiles.map((tile) => tile.window)) ?? [];
}

/** The window a room shows fullscreen, if any. */
export function fullscreenOf(world: World): number | null {
  if (world.kind === "hypr") return world.state.fullscreen;
  const strip = stripOf(world);
  const column = strip?.columns.find((each) => each.sizing === "fullscreen");
  return column ? column.tiles[column.active]!.window : null;
}

/** What a scroll room's strip is, laid out in AREA with Omarchy's gaps. */
export interface ScrollLayout {
  boxes: Map<number, Rectangle>;
  /** Left of the strip at 0: each column's x and width, the whole strip's width, and the view's width. */
  xs: number[];
  widths: number[];
  total: number;
  span: number;
  /** The active column, or -1. */
  active: number;
  /** The view it is laid out at: the strip's position at the area's inner left edge. */
  view: number;
}

/**
 * The columns of STRIP side by side in AREA, Omarchy's gaps around and between
 * them, each window of a column a share of its height, shifted by VIEW (the
 * strip position at the area's inner left edge); its floating windows where
 * they float. On a narrow screen every column is the screen's width.
 */
export function scrollLayout(strip: Workspace | null, area: Rectangle, env: Env, view: number): ScrollLayout {
  const phone = area.width < 720;
  // On a phone every column is a page, edge to edge.
  const outer = phone ? 0 : config.gapsOut;
  const gap = phone ? 0 : config.gapsIn * 2;
  const span = area.width - 2 * outer;
  const boxes = new Map<number, Rectangle>();
  const columns = strip?.columns ?? [];
  const widths = columns.map((column) => {
    if (phone || column.fullWidth || column.sizing === "maximized") return span;
    const width = "proportion" in column.width ? (span + gap) * column.width.proportion - gap : column.width.fixed;
    return Math.round(Math.min(Math.max(width, 120), span));
  });
  const xs: number[] = [];
  let x = 0;
  for (const width of widths) {
    xs.push(x);
    x += width + gap;
  }
  const total = Math.max(0, x - gap);
  const height = area.height - 2 * outer;
  columns.forEach((column, index) => {
    const heights = tileShares(column.tiles.map((tile) => tile.height), height - (column.tiles.length - 1) * gap);
    let y = area.y + outer;
    column.tiles.forEach((tile, row) => {
      const top = Math.round(y);
      const bottom = Math.round(y + heights[row]!);
      boxes.set(tile.window, { x: area.x + outer + xs[index]! - view, y: top, width: widths[index]!, height: bottom - top });
      y += heights[row]! + gap;
    });
  });
  for (const floater of strip?.floating ?? []) boxes.set(floater.window, floaterBox(floater, env));
  return { boxes, xs, widths, total, span, active: columns.length ? (strip?.active ?? -1) : -1, view };
}

/**
 * How a column's windows share FREE, its height less the gaps between them: a fixed height as asked, so far as
 * there is room, and the rest by each one's share (niri's auto weights, which a drag of the line between two sets).
 */
export function tileShares(heights: readonly Height[], free: number): number[] {
  const fixed = heights.map((height) => ("fixed" in height ? Math.max(1, height.fixed) : null));
  const weights = heights.map((height) => ("auto" in height ? Math.max(1e-3, height.auto) : "preset" in height ? 1 : 0));
  const weight = weights.reduce((sum, each) => sum + each, 0);
  const taken = fixed.reduce<number>((sum, each) => sum + (each ?? 0), 0);
  // With no share to take up the rest, the fixed heights stretch or shrink to fill the column.
  if (weight === 0) return fixed.map((each) => ((each ?? 0) * free) / Math.max(1, taken));
  const rest = Math.max(0, free - taken);
  const scale = taken > free ? free / taken : 1;
  return heights.map((_, row) => (fixed[row] !== null ? fixed[row]! * scale : (rest * weights[row]!) / weight));
}

/** The view after LAST that shows the active column whole, moving the least, never past the strip's ends. */
export function followView(layout: Omit<ScrollLayout, "boxes">, last: number): number {
  const { xs, widths, total, span, active } = layout;
  let view = last;
  if (active >= 0) {
    const x = xs[active]!;
    const width = widths[active]!;
    if (x < view) view = x;
    else if (x + width > view + span) view = x + width - span;
  }
  return Math.min(Math.max(view, 0), Math.max(0, total - span));
}

/** Converts a workspace to a layout, live: see the top of this file. */
export function useSetLayout(): (room: number, to: Layout) => void {
  const { worldOf, windowsOf, act, dispatch, focused, present, env } = useMeta();
  return useCallback(
    (room: number, to: Layout) => {
      const world = worldOf(room);
      const from = layoutOf(world);
      if (from === to) return;
      if (world.kind === "hypr" && to !== "scroll") {
        act(room, { kind: "hypr", action: { type: "setLayout", workspace: hyprWorkspace, layout: to } });
        return;
      }
      const windows = windowsOf(room);
      const kept = focused !== null && windows.includes(focused) ? focused : null;
      // What is tiled, in the order it shows, and where the floating windows are.
      const floats = new Map<number, Rectangle>();
      let tiled: number[];
      if (world.kind === "hypr") {
        tiled = workspaceWindows(world.state, hyprWorkspace, present).filter((id) => !world.state.floating[id]);
        if (world.state.fullscreen !== null && windows.includes(world.state.fullscreen)) {
          // A fullscreen window takes its place among the tiles again.
          const at = world.state.order.filter((id) => tiled.includes(id) || id === world.state.fullscreen);
          tiled = at;
        }
        for (const id of windows) {
          const box = world.state.floating[id];
          if (box) floats.set(id, box);
        }
        // Out of the floating mode everything tiles, in its order, but what is pinned.
        if (from === "floating") {
          const pinned = world.state.pinned;
          tiled = world.state.order.filter((id) => windows.includes(id) && !pinned.includes(id) && !world.state.scratchpad.includes(id));
          for (const id of tiled) floats.delete(id);
        }
      } else {
        const strip = stripOf(world);
        tiled = scrollWindows(strip);
        for (const floater of strip?.floating ?? []) floats.set(floater.window, floaterBox(floater, env));
      }
      tiled = tiled.filter((id) => windows.includes(id));

      dispatch({ type: "setKind", room, kind: to === "scroll" ? "niri" : "hypr", focused: kept });
      // The new world took the windows with the focused one last; float what floated, and put the focused one back in its place.
      const target = kept !== null ? tiled.indexOf(kept) : -1;
      if (to === "scroll") {
        for (const [window, box] of floats) {
          act(room, { kind: "niri", action: { type: "toggleFloating", window } });
          act(room, { kind: "niri", action: { type: "placeFloating", window, ...box } });
        }
        if (target >= 0) {
          for (let step = target; step < tiled.length - 1; step++) {
            act(room, { kind: "niri", action: { type: "moveColumn", to: "left" } });
          }
        }
      } else {
        for (const [window, box] of floats) act(room, { kind: "hypr", action: { type: "float", window, box } });
        if (target >= 0) {
          const others = tiled.filter((id) => id !== kept);
          for (let index = others.length - 1; index >= target; index--) {
            act(room, { kind: "hypr", action: { type: "swap", first: kept!, second: others[index]! } });
          }
        }
        // Into the floating mode from a strip: tiled first, so each floats where its tile would be.
        if (to === "floating") act(room, { kind: "hypr", action: { type: "setLayout", workspace: hyprWorkspace, layout: to } });
      }
      if (kept !== null) focus(kept);
    },
    [worldOf, windowsOf, act, dispatch, focused, present, env],
  );
}
