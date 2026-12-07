import type { OutputInfo, Rectangle } from "proscenium";
import { layout as layoutTree, withGaps, type Gaps } from "./dwindle.js";
import { masterNodes } from "./master.js";
import { normalizeHypr, type HyprState } from "./state.js";

export const workspaceNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const defaultGaps: Gaps = { gap: 10, outer: 18 };

/** A window's box in its output's logical pixels, and that output. */
export type PlacedBox = Rectangle & { output: OutputInfo };

/** The workspace an output shows. */
export function shownWorkspace(
  state: HyprState,
  outputs: readonly OutputInfo[],
  output: OutputInfo,
): number {
  return state.shown[output.name] ?? outputs.indexOf(output) + 1;
}

/** The windows that tile or float on a workspace, in order. */
export function workspaceWindows(
  state: HyprState,
  workspace: number,
  present: ReadonlySet<number>,
): number[] {
  return state.order.filter(
    (id) =>
      present.has(id) &&
      state.workspaces[id] === workspace &&
      !state.scratchpad.includes(id) &&
      id !== state.fullscreen,
  );
}

/**
 * Where WORKSPACE's tiled windows (of WINDOWS, its windows) go in AREA, its
 * work area: dwindle's tree, or master's order; a maximized one fills the work
 * area inside the outer gap.
 */
export function tileWorkspace(
  saved: HyprState,
  workspace: number,
  windows: readonly number[],
  area: Rectangle,
  gaps: Gaps = defaultGaps,
): Map<number, Rectangle> {
  const state = normalizeHypr(saved);
  const tiled = windows.filter((id) => !state.floating[id]);
  const boxes = new Map<number, Rectangle>();
  if (state.layouts[workspace] === "master") {
    for (const [id, box] of withGaps(masterNodes(tiled, area, state.master?.[workspace]), area, gaps)) boxes.set(id, box);
  } else {
    // A window fullscreen keeps its place in the tree, so the others keep theirs under it.
    const placed = layoutTree(state.trees[workspace] ?? null, area, gaps);
    for (const id of tiled) {
      const box = placed.get(id);
      if (box) boxes.set(id, box);
    }
  }
  const { maximized } = state;
  if (maximized !== null && windows.includes(maximized)) {
    const { outer } = gaps;
    boxes.set(maximized, { x: area.x + outer, y: area.y + outer, width: area.width - 2 * outer, height: area.height - 2 * outer });
  }
  return boxes;
}

/** Boxes for the windows on every shown workspace. */
export function placeWindows(
  saved: HyprState,
  outputs: readonly OutputInfo[],
  present: ReadonlySet<number>,
  gaps: Gaps = defaultGaps,
): Map<number, PlacedBox> {
  const state = normalizeHypr(saved);
  const boxes = new Map<number, PlacedBox>();
  for (const output of outputs) {
    const workspace = shownWorkspace(state, outputs, output);
    const windows = workspaceWindows(state, workspace, present);
    for (const [id, box] of tileWorkspace(state, workspace, windows, output.workArea, gaps)) {
      boxes.set(id, { ...box, output });
    }
    for (const id of windows) {
      const box = state.floating[id];
      if (box) boxes.set(id, { ...box, output });
    }
  }
  return boxes;
}

/** Boxes in desktop coordinates, so directions work across outputs. */
export function onDesktop(boxes: ReadonlyMap<number, PlacedBox>): Map<number, Rectangle> {
  return new Map(
    [...boxes].map(([id, { output, ...box }]) => [id, { ...box, x: box.x + output.x }]),
  );
}
