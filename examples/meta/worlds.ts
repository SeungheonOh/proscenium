/**
 * What a room can be: a Hyprland-style tiler, a niri strip of columns or a deck
 * of cards. Each runs that world's own reducer and layout on the room, as if
 * the room were its only output and the room's windows the only ones, keeping
 * that world's state as the room's.
 */

import type { OutputInfo, Rectangle } from "proscenium";
import { cardOf } from "../deck/DeckProvider.js";
import { hyprReducer, initialHyprState, normalizeHypr, type HyprAction, type HyprState } from "../hypr/state.js";
import type { Gaps } from "../hypr/dwindle.js";
import { placeWindows, workspaceWindows } from "../hypr/tiling.js";
import { handReducer, initialHandState, type HandAction, type HandState } from "../lib/hand.js";
import { floaterBox, placeTiles, type Env, type WindowEnv } from "../niri/model.js";
import {
  allWindows,
  focusedWindow,
  initialNiriState,
  niriReducer,
  normalizeState,
  type EnvAction,
  type NiriAction,
  type NiriState,
} from "../niri/state.js";
import type { Size } from "./geometry.js";

export const kinds = ["hypr", "niri", "deck"] as const;
export type Kind = (typeof kinds)[number];

export type World =
  | { kind: "hypr"; state: HyprState }
  | { kind: "niri"; state: NiriState }
  | { kind: "deck"; state: HandState };

export type WorldAction =
  | { kind: "hypr"; action: HyprAction }
  | { kind: "niri"; action: NiriAction }
  | { kind: "deck"; action: HandAction };

/**
 * What a world's rules say of a new window, as Hyprland's window rules do:
 * whether it floats (dialogs and fixed-size windows do by themselves) or is
 * kept tiled whatever it is, at what size and where, and whether it is pinned.
 */
type Extent = { width: number; height: number };

export interface WindowRule {
  float?: boolean;
  tile?: boolean;
  /** Its size, given the screen's (the room's). */
  size?: (screen: Extent) => Extent;
  /** Where its top left goes, in the room's terms, given its size, the work area and the screen; centered in the work area otherwise. */
  at?: (size: Extent, area: Rectangle, screen: Extent) => { x: number; y: number };
  pin?: boolean;
}

/** A room as its world sees it: its only output, and every window's size limits. */
export interface RoomEnv extends Env {
  room: OutputInfo;
  /** The windows most recently focused, the latest first: a new tile splits the focused one. */
  recent?: readonly number[];
  /** The world's rules for a window, consulted as it first comes. */
  rule?: (window: number) => WindowRule | null;
  /** Where a window that floated in another room floats on coming here. */
  carried?: Record<number, Rectangle>;
  /** The gaps hypr rooms tile with, where the world keeps its own. */
  gaps?: Gaps;
}

/** The output a room is to its world. */
export const roomOutput = "room";
/** The one workspace of a hypr room. */
export const hyprWorkspace = 1;

/** A room of SIZE as an output, windows tiling in AREA. */
export function roomInfo(size: Size, area: Rectangle): OutputInfo {
  return {
    name: roomOutput,
    x: 0,
    y: 0,
    ...size,
    scale: 1,
    workArea: area,
    power: true,
    enabled: true,
    refresh: 60000,
    transform: "normal",
    make: "",
    model: "",
    serial: "",
    description: roomOutput,
    physicalWidth: 0,
    physicalHeight: 0,
    currentMode: { width: size.width, height: size.height, refresh: 60000 },
    modes: [],
  };
}

export function emptyWorld(kind: Kind): World {
  switch (kind) {
    case "hypr":
      return { kind, state: initialHyprState };
    case "niri":
      return { kind, state: initialNiriState };
    case "deck":
      return { kind, state: initialHandState };
  }
}

/** The kind after KIND, round again after the last. */
export function nextKind(kind: Kind): Kind {
  return kinds[(kinds.indexOf(kind) + 1) % kinds.length]!;
}

/** WORLD as saved by any version, or a fresh hypr world without one. */
export function normalizeWorld(world: World | undefined): World {
  if (!world || !kinds.includes(world.kind)) return emptyWorld("hypr");
  if (world.kind === "niri" && !world.state?.monitors) return { kind: "niri", state: normalizeState(world.state) };
  if (world.kind === "hypr") {
    // Saved before trees: the windows tile as they did, each splitting the one before.
    const state = normalizeHypr(world.state);
    return state === world.state ? world : { kind: "hypr", state };
  }
  return world;
}

/** Whether a window is a dialog or of one size only: those float by themselves on Hyprland. */
function floatsItself(window: WindowEnv): boolean {
  const fixed = window.minWidth > 0 && window.minWidth === window.maxWidth && window.minHeight > 0 && window.minHeight === window.maxHeight;
  return window.parent != null || fixed;
}

/**
 * Where WINDOW, new to a hypr room, floats by the rules and by what it is, or
 * null to tile it: a rule's size, else its own, within the work area; a
 * rule's place, else centered over the window it belongs to, else in the
 * work area. PARENTS gives the boxes of windows already there.
 */
function newFloatBox(window: number, env: RoomEnv, parents: () => ReadonlyMap<number, Rectangle>): { box: Rectangle; pin: boolean } | null {
  const info = env.windows[window];
  const rule = env.rule?.(window) ?? null;
  if (!info || rule?.tile) return null;
  if (!rule?.float && !floatsItself(info)) return null;
  const area = env.room.workArea;
  const limit = (value: number, min: number, max: number, room: number) =>
    Math.round(Math.min(Math.max(value, min || 1, 1), max || Infinity, room));
  const screen = { width: env.room.width, height: env.room.height };
  const size = rule?.size?.(screen);
  const width = limit(size?.width ?? (info.width || 640), info.minWidth, info.maxWidth, area.width);
  const height = limit(size?.height ?? (info.height || 480), info.minHeight, info.maxHeight, area.height);
  const parent = info.parent != null ? parents().get(info.parent) : undefined;
  const around = rule?.at ? null : (parent ?? area);
  const spot = rule?.at
    ? rule.at({ width, height }, area, screen)
    : { x: around!.x + (around!.width - width) / 2, y: around!.y + (around!.height - height) / 2 };
  const x = Math.round(Math.min(Math.max(spot.x, area.x), area.x + area.width - width));
  const y = Math.round(Math.min(Math.max(spot.y, area.y), area.y + area.height - height));
  return { box: { x, y, width, height }, pin: Boolean(rule?.pin) };
}

/** The windows among WINDOWS that are cards: the deck deals dialogs onto their windows' cards. */
function cards(windows: readonly number[], env: Env): number[] {
  const parents = new Map(windows.map((id) => [id, { parent: env.windows[id]?.parent ?? null }]));
  return windows.filter((id) => cardOf(parents, id) === id);
}

/** The windows WORLD arranges itself, in its order: for a deck, its cards, most recently played first. */
export function arranged(world: World): number[] {
  switch (world.kind) {
    case "hypr":
      return world.state.order;
    case "niri":
      return allWindows(world.state);
    case "deck":
      return world.state.recent;
  }
}

/**
 * WORLD arranging WINDOWS, the room's, of compositor INSTANCE: new ones join
 * it as they would its own world, and gone ones leave. The same world while
 * nothing changed.
 */
export function syncWorld(world: World, windows: readonly number[], instance: string,
                          env: RoomEnv): World {
  const members = world.kind === "deck" ? cards(windows, env) : windows;
  const known = new Set(arranged(world));
  const inStep = world.state.instance === instance && known.size === members.length &&
    members.every((id) => known.has(id));
  if (inStep) return world;
  switch (world.kind) {
    case "hypr": {
      // A new window floats where the rules or what it is say, or where it floated in the room it came from.
      const fresh = world.state.instance === instance ? members.filter((id) => !known.has(id)) : [...members];
      const float: Record<number, Rectangle> = {};
      const pin: number[] = [];
      let boxes: Map<number, Rectangle> | null = null;
      const parents = () => (boxes ??= new Map([...placeWindows(world.state, [env.room], new Set(windows), env.gaps)].map(([id, box]) => [id, box])));
      for (const id of fresh) {
        const carried = env.carried?.[id];
        if (carried) {
          float[id] = carried;
          continue;
        }
        const placed = newFloatBox(id, env, parents);
        if (!placed) continue;
        float[id] = placed.box;
        if (placed.pin) pin.push(id);
      }
      const action = { type: "sync", windows, workspace: hyprWorkspace, instance, float, recent: env.recent, area: env.room.workArea } as const;
      let state = hyprReducer(world.state, action);
      for (const window of pin) state = hyprReducer(state, { type: "pin", window, box: float[window]! });
      return { kind: "hypr", state };
    }
    case "niri":
      return { kind: "niri", state: niriReducer(world.state, { type: "sync", windows, instance, env }) };
    case "deck":
      return { kind: "deck", state: handReducer(world.state, { type: "sync", windows: members, instance }) };
  }
}

/** WORLD after ACTION, if ACTION is for its kind. */
export function reduceWorld(world: World, action: WorldAction, env: RoomEnv): World {
  if (world.kind === "hypr" && action.kind === "hypr") {
    // A window tiled again splits the focused one, measured in the room's work area, unless the action says otherwise.
    const placed = { recent: env.recent, area: env.room.workArea, gaps: env.gaps, ...action.action } as HyprAction;
    return { kind: "hypr", state: hyprReducer(world.state, placed) };
  }
  if (world.kind === "niri" && action.kind === "niri")
    return { kind: "niri", state: niriReducer(world.state, { ...action.action, env } as EnvAction) };
  if (world.kind === "deck" && action.kind === "deck")
    return { kind: "deck", state: handReducer(world.state, action.action) };
  return world;
}

/**
 * The window WORLD gives the keyboard, of WINDOWS, the room's: hypr's fullscreen
 * one, or the one focused last (ENV's `recent`), or its first, niri's focused one, or the deck's window in play, or its
 * newest dialog while it has one.
 */
export function worldFocus(world: World, windows: readonly number[], env: Env & { recent?: readonly number[] }): number | null {
  switch (world.kind) {
    case "hypr": {
      const { fullscreen } = world.state;
      if (fullscreen !== null && windows.includes(fullscreen)) return fullscreen;
      // As Hyprland, the window last focused there, so coming back to a room finds the keyboard where it was left.
      const last = env.recent?.find((id) => windows.includes(id));
      return last ?? workspaceWindows(world.state, hyprWorkspace, new Set(windows))[0] ?? null;
    }
    case "niri":
      return focusedWindow(world.state);
    case "deck": {
      const { played } = world.state;
      if (played === null) return null;
      const parents = new Map(windows.map((id) => [id, { parent: env.windows[id]?.parent ?? null }]));
      const dialogs = windows.filter((id) => id !== played && cardOf(parents, id) === played);
      return dialogs.at(-1) ?? played;
    }
  }
}

/**
 * Where WORLD shows its windows, in the room's coordinates: hypr's tiles and
 * floating windows, the columns niri's view shows, the deck's window in play.
 */
export function worldBoxes(world: World, env: RoomEnv, present: ReadonlySet<number>,
                           table: Rectangle): Map<number, Rectangle> {
  const boxes = new Map<number, Rectangle>();
  switch (world.kind) {
    case "hypr":
      for (const [id, { x, y, width, height }] of placeWindows(world.state, [env.room], present, env.gaps))
        boxes.set(id, { x, y, width, height });
      break;
    case "niri": {
      const monitor = world.state.monitors[roomOutput];
      const workspace = monitor?.workspaces[monitor.active];
      if (!workspace) break;
      for (const { window, x, y, width, height, hidden } of placeTiles(workspace, env.room, env)) {
        if (!hidden) boxes.set(window, { x: x - workspace.view, y, width, height });
      }
      for (const floater of workspace.floating) boxes.set(floater.window, floaterBox(floater, env));
      break;
    }
    case "deck":
      if (world.state.played !== null) boxes.set(world.state.played, table);
      break;
  }
  return boxes;
}
