/**
 * What the Hypr world remembers, and every change to it, as a pure reducer.
 * Window ids key records, so they come back from JSON as strings.
 *
 * Each workspace's tiled windows are a dwindle tree (dwindle.ts). The reducer
 * keeps every tree in step with the windows after each action: a window that
 * is tiled on a workspace and not in its tree splits the focused one there
 * (actions that can bring one carry `recent`, the windows most recently
 * focused first, and `area`, the work area the split is measured in), and one
 * that is no longer tiled there leaves it.
 */

import type { Rectangle } from "proscenium";
import * as dwindle from "./dwindle.js";
import type { DwindleNode, Edge, Edges, Gaps } from "./dwindle.js";
import { masterNodes, type MasterSizes } from "./master.js";

/** How a workspace's windows are placed: dwindle's tree, master and stack, or (Omarchy's floating mode) each where it is put. */
export type Layout = "dwindle" | "master" | "floating";

export interface HyprState {
  /** Each window's workspace. */
  workspaces: Record<number, number>;
  /** The workspace each output shows, by output name; unset outputs show their own, from 1. */
  shown: Record<string, number>;
  /** Windows in the order they came: master's order, and the order Alt+Tab cycles in. */
  order: number[];
  /** Each workspace's dwindle tree of its tiled windows. */
  trees: Record<number, DwindleNode | null>;
  /** Floating windows and where they float. */
  floating: Record<number, Rectangle>;
  /** Where each window last floated, for floating it again. */
  lastFloating: Record<number, Rectangle>;
  layouts: Record<number, Layout>;
  /** Each master workspace's sizes, where a drag of its lines set them (master.ts). */
  master?: Record<number, MasterSizes>;
  fullscreen: number | null;
  /** The window filling the work area, bar and gaps kept: Hyprland's maximized, Omarchy's "full width". */
  maximized: number | null;
  /** Windows told they are fullscreen while they stay in their tiles: Omarchy's tiled fullscreen. */
  clientFullscreen: number[];
  /** Windows popped out: floating, above the rest, and shown on whichever workspace is. */
  pinned: number[];
  scratchpad: number[];
  /** The work area last laid out in, for actions that come without one. */
  area: Rectangle | null;
  /** The output last worked on, for keyboard actions while no window there has focus. */
  active: string | null;
  /** The compositor instance the window ids belong to. */
  instance: string | null;
}

export const initialHyprState: HyprState = {
  workspaces: {},
  shown: {},
  order: [],
  trees: {},
  floating: {},
  lastFloating: {},
  layouts: {},
  fullscreen: null,
  maximized: null,
  clientFullscreen: [],
  pinned: [],
  scratchpad: [],
  area: null,
  active: null,
  instance: null,
};

/** Where a tiling decision is measured before any work area is known. */
const fallbackArea: Rectangle = { x: 0, y: 0, width: 1920, height: 1080 };

/** What an action that may tile a window brings: the windows most recently focused first, and the work area. */
export interface Placing {
  recent?: readonly number[];
  area?: Rectangle;
  /** The gaps the tiles are drawn with: where a floating mode leaves them floating. */
  gaps?: Gaps;
}

export type HyprAction =
  /** The mapped windows changed; new ones join `workspace`, and those in `float` float there instead. */
  | ({ type: "sync"; windows: readonly number[]; workspace: number; instance: string; float?: Record<number, Rectangle> } & Placing)
  /** Show `workspace` on `output`, which becomes the active output. */
  | { type: "show"; output: string; workspace: number }
  | { type: "activate"; output: string }
  | ({ type: "move"; window: number; workspace: number } & Placing)
  | { type: "swap"; first: number; second: number }
  /** Float the window in `box`, or tile it again with null. */
  | ({ type: "float"; window: number; box: Rectangle | null } & Placing)
  | { type: "fullscreen"; window: number | null }
  /** Maximize the window, or none with null. */
  | { type: "maximize"; window: number | null }
  /** Tell the window it is fullscreen while it keeps its tile, or no longer. */
  | { type: "clientFullscreen"; window: number; value: boolean }
  /** Pop the window out (floating in `box`, pinned) or back in with null. */
  | ({ type: "pin"; window: number; box: Rectangle | null } & Placing)
  | ({ type: "toggleLayout"; workspace: number } & Placing)
  | ({ type: "setLayout"; workspace: number; layout: Layout } & Placing)
  | { type: "toggleScratchpad"; window: number }
  /** Flip the split the window is in: side by side to stacked, or back. */
  | { type: "toggleSplit"; window: number }
  /** Move the window's edges by DX and DY px, as Hyprland's `resizeactive`, or those in `edges` (a pointer's drag). */
  | { type: "resize"; window: number; dx: number; dy: number; edges?: Edges; area?: Rectangle }
  /** Make a tile's box BOX as far as its splits allow, from CURRENT (the same kind of box), dragging EDGES. */
  | { type: "resizeTo"; window: number; box: Rectangle; current: Rectangle; edges: Edges; area?: Rectangle }
  /**
   * Put the line at EDGE of a tile at POSITION (an x, or a y for top and bottom, in the work area), as a drag of
   * its border does; MIN keeps each window at least its smallest size (dwindle.ts's `dividerAt`).
   */
  | { type: "moveEdge"; window: number; edge: Edge; position: number; min?: Record<number, { width: number; height: number }>; area?: Rectangle }
  /** Put the line of the split at PATH of a workspace's tree at POSITION, as a drag of it does (dwindle.ts's `splitLines`). */
  | { type: "moveSplit"; workspace: number; path: string; position: number; min?: Record<number, { width: number; height: number }>; area?: Rectangle }
  /** Take a tile out and put it back beside AT, first or second, as dropping a dragged tile there does. */
  | ({ type: "insertBeside"; window: number; at: number; first: boolean } & Placing)
  /** A master workspace's sizes, as a drag of its lines leaves them (master.ts): those given replace theirs. */
  | { type: "masterSizes"; workspace: number; sizes: MasterSizes };

function omit<T>(record: Record<number, T>, drop: (id: number) => boolean): Record<number, T> {
  const kept = Object.entries(record).filter(([id]) => !drop(Number(id)));
  return Object.fromEntries(kept) as Record<number, T>;
}

/** Whether WINDOW tiles on its workspace: neither floating nor put away. */
function isTiled(state: HyprState, window: number): boolean {
  return !state.floating[window] && !state.scratchpad.includes(window) && state.workspaces[window] !== undefined;
}

/**
 * STATE with every workspace's tree holding just its tiled windows. A window
 * missing from its tree splits the most recently focused one in it, or the
 * window that joined just before it when several join at once.
 */
function tidy(state: HyprState, { recent = [], area }: Placing = {}): HyprState {
  const root = area ?? state.area ?? fallbackArea;
  const workspaces = new Set([...Object.values(state.workspaces).map(Number), ...Object.keys(state.trees).map(Number)]);
  let trees = state.trees;
  for (const workspace of workspaces) {
    const want = state.order.filter((id) => state.workspaces[id] === workspace && isTiled(state, id));
    const before = trees[workspace] ?? null;
    let tree = before;
    for (const id of dwindle.leaves(tree)) if (!want.includes(id)) tree = dwindle.remove(tree, id);
    let last: number | null = null;
    for (const id of want) {
      if (dwindle.contains(tree, id)) continue;
      const focused = recent.find((each) => each !== id && dwindle.contains(tree, each)) ?? null;
      tree = dwindle.insert(tree, id, last ?? focused, root);
      last = id;
    }
    if (tree !== before) trees = { ...trees, [workspace]: tree };
    if (!tree && trees[workspace] === null && !want.length) trees = omit(trees, (id) => id === workspace);
  }
  const live = (id: number | null) => (id !== null && state.workspaces[id] !== undefined ? id : null);
  return {
    ...state,
    trees,
    area: area ?? state.area,
    maximized: live(state.maximized),
  };
}

/** Omarchy's floating-window size (windows.lua), where a window comes to a floating workspace with no box of its own. */
const floatingSize = { width: 875, height: 600 };

/** A box of the floating size, centered in AREA and no larger. */
function centered(area: Rectangle): Rectangle {
  const width = Math.min(floatingSize.width, area.width);
  const height = Math.min(floatingSize.height, area.height);
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}

/**
 * STATE with WORKSPACE laid out by LAYOUT. Into the floating mode each tile floats where it is, so nothing moves
 * until it is moved; out of it every floating window tiles again, as Hyprland's workspace mode does.
 */
function withLayout(state: HyprState, workspace: number, layout: Layout, placing: Placing): HyprState {
  const from = state.layouts[workspace] ?? "dwindle";
  if (from === layout) return state;
  const next = { ...state, layouts: { ...state.layouts, [workspace]: layout } };
  const members = state.order.filter((id) => state.workspaces[id] === workspace && !state.scratchpad.includes(id));
  if (layout === "floating") {
    const root = placing.area ?? state.area ?? fallbackArea;
    const gaps = placing.gaps ?? { gap: 0, outer: 0 };
    const tiled = members.filter((id) => isTiled(state, id));
    const placed =
      from === "master"
        ? dwindle.withGaps(masterNodes(tiled, root, state.master?.[workspace]), root, gaps)
        : dwindle.layout(state.trees[workspace] ?? null, root, gaps);
    const boxes = Object.fromEntries(tiled.map((id) => [id, placed.get(id) ?? centered(root)]));
    // Where each floated before is still remembered: the mode's boxes are only where the tiles were.
    return tidy({ ...next, floating: { ...state.floating, ...boxes } }, placing);
  }
  if (from !== "floating") return next;
  // Pinned windows stay over every workspace; the rest tile, in their order.
  const tiling = (id: number) => members.includes(id) && !state.pinned.includes(id);
  const floating = omit(state.floating, tiling);
  // Each remembers where it floated in the mode, for the next time it floats.
  const kept = Object.fromEntries(Object.entries(state.floating).filter(([id]) => tiling(Number(id))));
  return tidy({ ...next, floating, lastFloating: { ...state.lastFloating, ...kept } }, placing);
}

/**
 * New windows join the end of the order and closed ones are forgotten. Ids
 * restart with the compositor, so a new instance forgets every window saved.
 */
function sync(state: HyprState, action: Extract<HyprAction, { type: "sync" }>): HyprState {
  const { windows, workspace, instance } = action;
  if (state.instance !== instance)
    state = {
      ...state,
      workspaces: {},
      order: [],
      trees: {},
      floating: {},
      lastFloating: {},
      fullscreen: null,
      maximized: null,
      clientFullscreen: [],
      pinned: [],
      scratchpad: [],
      instance,
    };
  const live = new Set(windows);
  const isStale = (id: number) => !live.has(id);
  const fresh = windows.filter((id) => !state.order.includes(id));
  const changed =
    fresh.length > 0 ||
    state.order.some(isStale) ||
    Object.keys(state.workspaces).some((id) => isStale(Number(id)));
  if (!changed) return action.area && !sameBox(action.area, state.area) ? { ...state, area: action.area } : state;

  const float = action.float ?? {};
  return tidy(
    {
      ...state,
      order: [...state.order.filter((id) => !isStale(id)), ...fresh],
      workspaces: {
        ...omit(state.workspaces, isStale),
        ...Object.fromEntries(fresh.map((id) => [id, workspace])),
      },
      floating: {
        ...omit(state.floating, isStale),
        ...Object.fromEntries(fresh.filter((id) => float[id]).map((id) => [id, float[id]!])),
        // On a floating workspace every window floats, centered unless a rule puts it somewhere.
        ...(state.layouts[workspace] === "floating"
          ? Object.fromEntries(fresh.filter((id) => !float[id]).map((id) => [id, centered(action.area ?? state.area ?? fallbackArea)]))
          : {}),
      },
      lastFloating: omit(state.lastFloating, isStale),
      scratchpad: state.scratchpad.filter((id) => !isStale(id)),
      clientFullscreen: state.clientFullscreen.filter((id) => !isStale(id)),
      pinned: state.pinned.filter((id) => !isStale(id)),
      fullscreen: state.fullscreen !== null && isStale(state.fullscreen) ? null : state.fullscreen,
    },
    action,
  );
}

function sameBox(a: Rectangle | null, b: Rectangle | null): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** The tree WINDOW tiles in, and its workspace. */
function treeOf(state: HyprState, window: number): { workspace: number; tree: DwindleNode | null } | null {
  const workspace = state.workspaces[window];
  if (workspace === undefined) return null;
  return { workspace, tree: state.trees[workspace] ?? null };
}

function withTree(state: HyprState, workspace: number, tree: DwindleNode | null): HyprState {
  return tree === (state.trees[workspace] ?? null) ? state : { ...state, trees: { ...state.trees, [workspace]: tree } };
}

/** STATE as saved by any version: one saved before trees tiles its windows in their order, as it did. */
export function normalizeHypr(state: HyprState): HyprState {
  if (state.trees && state.lastFloating && state.clientFullscreen && state.pinned && "maximized" in state) return state;
  const filled: HyprState = { ...initialHyprState, ...state, trees: state.trees ?? {} };
  if (state.trees) return filled;
  const root = filled.area ?? fallbackArea;
  const trees: Record<number, DwindleNode | null> = {};
  for (const workspace of new Set(Object.values(filled.workspaces).map(Number))) {
    const tiled = filled.order.filter((id) => Number(filled.workspaces[id]) === workspace && isTiled(filled, id));
    trees[workspace] = dwindle.fromOrder(tiled, root);
  }
  return { ...filled, trees };
}

export function hyprReducer(saved: HyprState, action: HyprAction): HyprState {
  const state = normalizeHypr(saved);
  switch (action.type) {
    case "sync":
      return sync(state, action);

    case "show":
      return {
        ...state,
        shown: { ...state.shown, [action.output]: action.workspace },
        active: action.output,
      };

    case "activate":
      return { ...state, active: action.output };

    case "move":
      // It leaves its tree and splits the focused window of the workspace it goes to.
      return tidy(
        {
          ...state,
          workspaces: { ...state.workspaces, [action.window]: action.workspace },
          scratchpad: state.scratchpad.filter((id) => id !== action.window),
          fullscreen: state.fullscreen === action.window ? null : state.fullscreen,
          maximized: state.maximized === action.window ? null : state.maximized,
        },
        action,
      );

    case "swap": {
      const { first, second } = action;
      const order = state.order.map((id) => (id === first ? second : id === second ? first : id));
      const a = treeOf(state, first);
      const b = treeOf(state, second);
      if (a && b && a.workspace === b.workspace) return withTree({ ...state, order }, a.workspace, dwindle.swap(a.tree, first, second));
      if (!a || !b) return { ...state, order };
      let next: HyprState = { ...state, order, workspaces: { ...state.workspaces, [first]: b.workspace, [second]: a.workspace } };
      if (dwindle.contains(a.tree, first) && dwindle.contains(b.tree, second)) {
        // On two workspaces, each takes the other's place there.
        const across = (tree: DwindleNode | null, from: number, to: number) =>
          dwindle.swap(dwindle.insert(tree, to, from, state.area ?? fallbackArea), from, to);
        next = withTree(next, a.workspace, dwindle.remove(across(a.tree, first, second), first));
        next = withTree(next, b.workspace, dwindle.remove(across(b.tree, second, first), second));
        return next;
      }
      return tidy(next);
    }

    case "float": {
      const rest = omit(state.floating, (id) => id === action.window);
      const floating = action.box ? { ...rest, [action.window]: action.box } : rest;
      const was = state.floating[action.window];
      const lastFloating = action.box ?? was ? { ...state.lastFloating, [action.window]: (action.box ?? was)! } : state.lastFloating;
      const pinned = action.box ? state.pinned : state.pinned.filter((id) => id !== action.window);
      return tidy({ ...state, floating, lastFloating, pinned, maximized: state.maximized === action.window ? null : state.maximized }, action);
    }

    case "fullscreen":
      return { ...state, fullscreen: action.window, maximized: action.window !== null && state.maximized === action.window ? null : state.maximized };

    case "maximize":
      return { ...state, maximized: action.window, fullscreen: action.window !== null && state.fullscreen === action.window ? null : state.fullscreen };

    case "clientFullscreen": {
      const rest = state.clientFullscreen.filter((id) => id !== action.window);
      return { ...state, clientFullscreen: action.value ? [...rest, action.window] : rest };
    }

    case "pin": {
      const rest = state.pinned.filter((id) => id !== action.window);
      if (!action.box) {
        return tidy({ ...state, pinned: rest, floating: omit(state.floating, (id) => id === action.window) }, action);
      }
      const floating = { ...state.floating, [action.window]: action.box };
      return tidy(
        {
          ...state,
          pinned: [...rest, action.window],
          floating,
          fullscreen: state.fullscreen === action.window ? null : state.fullscreen,
          maximized: state.maximized === action.window ? null : state.maximized,
        },
        action,
      );
    }

    case "toggleLayout": {
      const current = state.layouts[action.workspace] ?? "dwindle";
      return withLayout(state, action.workspace, current === "dwindle" ? "master" : "dwindle", action);
    }

    case "setLayout":
      return withLayout(state, action.workspace, action.layout, action);

    case "toggleScratchpad": {
      const stashed = state.scratchpad.includes(action.window);
      const scratchpad = stashed
        ? state.scratchpad.filter((id) => id !== action.window)
        : [...state.scratchpad, action.window];
      return tidy({ ...state, scratchpad });
    }

    case "toggleSplit": {
      const found = treeOf(state, action.window);
      return found ? withTree(state, found.workspace, dwindle.toggleSplit(found.tree, action.window)) : state;
    }

    case "resize": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      return withTree(state, found.workspace, dwindle.resize(found.tree, action.window, action.dx, action.dy, root, action.edges));
    }

    case "resizeTo": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      return withTree(state, found.workspace, dwindle.resizeTo(found.tree, action.window, action.box, action.current, action.edges, root));
    }

    case "moveEdge": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      const minimum = (window: number) => action.min?.[window] ?? { width: 0, height: 0 };
      return withTree(state, found.workspace, dwindle.moveEdge(found.tree, action.window, action.edge, action.position, root, minimum));
    }

    case "moveSplit": {
      const root = action.area ?? state.area ?? fallbackArea;
      const minimum = (window: number) => action.min?.[window] ?? { width: 0, height: 0 };
      const tree = state.trees[action.workspace] ?? null;
      return withTree(state, action.workspace, dwindle.moveSplit(tree, action.path, action.position, root, minimum));
    }

    case "insertBeside": {
      const found = treeOf(state, action.window);
      if (!found || state.workspaces[action.at] !== found.workspace || !isTiled(state, action.window)) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      return withTree(state, found.workspace, dwindle.insertBeside(found.tree, action.window, action.at, action.first, root));
    }

    case "masterSizes":
      return { ...state, master: { ...state.master, [action.workspace]: { ...state.master?.[action.workspace], ...action.sizes } } };
  }
}
