/**
 * What the dock and the app grid work out without drawing anything, after
 * Omarchy's plugins/dock/DockModel.js and services/AppSearch.js: which
 * desktop entry a window belongs to, the dock's items and their order, which
 * window a click brings forward, and how the grid finds apps by what is typed.
 */

import { existsSync } from "node:fs";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { ApplicationInfo } from "../lib/system/applications.js";
import { call } from "./system/exec.js";

// ---------------------------------------------------------------- minimized windows

/**
 * Windows minimized to the dock (Omarchy's Super+M), which the dock is the way
 * back to. The window manager provides it; until it does, there are none.
 */
export interface Minimized {
  /** Minimized windows, oldest first. */
  windows: readonly number[];
  /** Brings WINDOW back to the workspace on screen, focused. */
  restore: (window: number) => void;
}

const none: Minimized = { windows: [], restore: () => undefined };

/** Provide it around the shell: `<MinimizedContext.Provider value={{ windows, restore }}>`. */
export const MinimizedContext = createContext<Minimized>(none);

export function useMinimized(): Minimized {
  return useContext(MinimizedContext);
}

/** A box on the screen, in pixels. */
export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the dock shows each window's app, as it last laid out: the icon's box on the screen with the dock out, for
 * a window going down into it to shrink into and one coming back to rise from. Null where the dock is not there.
 */
let dockSlots: (window: number) => ScreenBox | null = () => null;

/** The dock tells where its icons are (DesktopDock.tsx). */
export function setDockSlots(slots: (window: number) => ScreenBox | null): void {
  dockSlots = slots;
}

/** The box of the icon WINDOW goes down into, or comes back out of; null with no dock to go to. */
export function dockSlotOf(window: number): ScreenBox | null {
  return dockSlots(window);
}

/** Whether a tucked dock is temporarily peeking out, and when that peek ends. */
let peekState = { active: false, until: 0 };
let peekTimer: ReturnType<typeof setTimeout> | null = null;
const peekListeners = new Set<() => void>();

/** Brings a tucked dock out for MS milliseconds, from now: it then tucks again of itself. */
export function peekDock(ms: number): void {
  const until = Math.max(peekState.until, performance.now() + ms);
  peekState = { active: true, until };
  if (peekTimer) clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    peekTimer = null;
    if (performance.now() >= peekState.until) {
      peekState = { active: false, until: 0 };
      for (const listener of peekListeners) listener();
    }
  }, Math.max(0, until - performance.now()) + 1);
  peekTimer.unref?.();
  for (const listener of peekListeners) listener();
}

/** Whether the dock is out of its own accord just now (peekDock). */
export function useDockPeek(): boolean {
  return useSyncExternalStore(
    (listener) => {
      peekListeners.add(listener);
      return () => peekListeners.delete(listener);
    },
    () => peekState.active,
  );
}

// ---------------------------------------------------------------- windows and entries

/** A window as the dock counts it. */
export interface DockWindow {
  id: number;
  /** The desktop id of the entry that claims it, or its own app id. */
  key: string;
  hasEntry: boolean;
  /** Its workspace's room, or -1 for none (the canvas, or minimized). */
  room: number;
  minimized: boolean;
  focused: boolean;
}

export interface DockItem {
  key: string;
  pinned: boolean;
  windows: DockWindow[];
}

const last = (id: string) => id.split(".").pop() ?? id;

/**
 * The entry whose windows carry APP_ID, as Quickshell's heuristic lookup finds
 * it (the id itself, its last part, StartupWMClass, the name), then a terminal
 * app's entry that hands the terminal that app id, or Omarchy's TUI launcher's
 * org.omarchy.<command>, then a web app's entry on the same host.
 */
export function entryForAppId<T extends ApplicationInfo>(appId: string, entries: readonly T[]): T | undefined {
  if (!appId) return undefined;
  const lower = appId.toLowerCase();
  const found =
    entries.find((entry) => entry.id === appId) ??
    entries.find((entry) => entry.id.toLowerCase() === lower) ??
    entries.find((entry) => (entry.wmClass ?? "").toLowerCase() === lower) ??
    entries.find((entry) => last(entry.id).toLowerCase() === lower) ??
    entries.find((entry) => entry.name.toLowerCase() === lower);
  if (found) return found;
  const flag = `--app-id=${appId}`;
  const claiming = entries.find((entry) => (entry.exec ?? "").split(/\s+/).includes(flag));
  if (claiming) return claiming;
  if (appId.startsWith("org.omarchy.")) {
    const command = appId.slice("org.omarchy.".length);
    const tui = entries.find((entry) => {
      const program = (entry.exec ?? "").split(/\s+/)[0] ?? "";
      return entry.terminal && program.slice(program.lastIndexOf("/") + 1) === command;
    });
    if (tui) return tui;
  }
  const end = appId.indexOf("__");
  if (appId.startsWith("chrome-") && end > "chrome-".length) {
    const host = appId.slice(0, end + 2);
    return entries.find((entry) => (entry.wmClass ?? "").startsWith(host));
  }
  return undefined;
}

/**
 * The launcher's Terminal and Browser open the default terminal and browser,
 * whose windows carry that app's own id: a pinned Terminal or Browser claims
 * the windows of any app in its category, unless that app is pinned itself.
 */
const standIns = [
  { id: "omarchy-terminal", category: "TerminalEmulator" },
  { id: "omarchy-browser", category: "WebBrowser" },
] as const;

export function standInKey(key: string, categories: readonly string[], pinned: readonly string[]): string {
  if (pinned.includes(key)) return key;
  for (const standIn of standIns) {
    if (key !== standIn.id && pinned.includes(standIn.id) && categories.includes(standIn.category)) return standIn.id;
  }
  return key;
}

/**
 * Only app windows on numbered workspaces belong in the dock: helpers without a
 * desktop entry and what lies on the canvas (Omarchy's scratchpad) stay out. A
 * minimized window always belongs, entry or not: the dock is the way back.
 */
function isDockWindow(window: DockWindow): boolean {
  return window.minimized || (window.hasEntry && window.room >= 0);
}

/** Pinned apps first, in pin order, running or not; then running apps that are not, in the order their first window came. */
export function buildItems(pinned: readonly string[], windows: readonly DockWindow[]): DockItem[] {
  const items: DockItem[] = [];
  const byKey = new Map<string, DockItem>();
  const itemFor = (key: string, isPinned: boolean) => {
    let item = byKey.get(key);
    if (!item) {
      item = { key, pinned: isPinned, windows: [] };
      byKey.set(key, item);
      items.push(item);
    }
    return item;
  };
  for (const key of pinned) itemFor(key, true);
  for (const window of windows) if (isDockWindow(window)) itemFor(window.key, false).windows.push(window);
  return items;
}

/** The items in the dock's own order for the session: an app keeps its slot while it stays; one that joins goes at the end. */
export function orderItems(items: readonly DockItem[], order: readonly string[]): DockItem[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const result: DockItem[] = [];
  const placed = new Set<string>();
  for (const key of order) {
    const item = byKey.get(key);
    if (item && !placed.has(key)) {
      result.push(item);
      placed.add(key);
    }
  }
  for (const item of items) if (!placed.has(item.key)) result.push(item);
  return result;
}

/** Whether the session's order still shows the pins in their saved order; pins changed from elsewhere take over from it. */
export function orderKeepsPins(order: readonly string[], pins: readonly string[]): boolean {
  const shown = orderItems(
    pins.map((key) => ({ key, pinned: true, windows: [] })),
    order,
  );
  return shown.every((item, index) => item.key === pins[index]);
}

/** ORDER with KEY moved to INDEX, counted once KEY has left its old slot. */
export function orderWithKeyAt(order: readonly string[], key: string, index: number): string[] {
  const keys = order.filter((other) => other !== key);
  keys.splice(Math.max(0, Math.min(keys.length, index)), 0, key);
  return keys;
}

/** Where a dragged icon lands: its own slot moved by however many slots the pointer has travelled, kept in the dock. */
export function dropIndex(from: number, offset: number, slot: number, count: number): number {
  if (count <= 0 || !(slot > 0)) return from;
  return Math.max(0, Math.min(count - 1, from + Math.round(offset / slot)));
}

/** The pins to save for ORDER: the pinned apps in that order, then pins not shown (their app not installed) as they were. */
export function pinsInOrder(order: readonly string[], pinned: ReadonlySet<string>, allPinned: readonly string[]): string[] {
  const result = order.filter((key) => pinned.has(key));
  for (const key of allPinned) if (!result.includes(key) && !order.includes(key)) result.push(key);
  return result;
}

/**
 * The window a click on an app brings forward: those on the workspace in front
 * first, then minimized ones, then those elsewhere; clicking again while one
 * of them is focused moves on to the next. -1 with none.
 */
export function pickWindow(windows: readonly DockWindow[], room: number): number {
  if (windows.length === 0) return -1;
  const rank = (window: DockWindow) => (window.minimized ? 1 : window.room === room ? 0 : 2);
  const order = windows.map((_, index) => index).sort((a, b) => rank(windows[a]!) - rank(windows[b]!) || a - b);
  for (let at = 0; at < order.length; at++) {
    if (windows[order[at]!]!.focused) return order[(at + 1) % order.length]!;
  }
  return order[0]!;
}

/**
 * The window a click brings forward, or -1 to launch instead, by the app's
 * X-Omarchy-Dock-Click: "new" launches, "workspace" brings back only a window
 * of the workspace in front; either way a minimized one comes back first.
 */
export function pickClickWindow(mode: string, windows: readonly DockWindow[], room: number): number {
  if (mode !== "new" && mode !== "workspace") return pickWindow(windows, room);
  const candidates = windows.flatMap((window, index) => (window.minimized || (mode === "workspace" && window.room === room) ? [index] : []));
  const picked = pickWindow(
    candidates.map((index) => windows[index]!),
    room,
  );
  return picked < 0 ? -1 : candidates[picked]!;
}

// ---------------------------------------------------------------- search

const keywordText = (entry: ApplicationInfo) => (entry.keywords ?? []).join(" ");

function searchText(entry: ApplicationInfo): string {
  return [entry.name, entry.genericName ?? "", entry.comment ?? "", keywordText(entry), entry.id].join(" ").toLowerCase();
}

function words(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._:/\\-]+/g, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function acronym(entry: ApplicationInfo): string {
  return words([entry.name, entry.genericName ?? "", keywordText(entry), entry.id].join(" "))
    .map((word) => word.charAt(0))
    .join("");
}

function termMatches(entry: ApplicationInfo, term: string): boolean {
  if (!term) return true;
  if (entry.name.toLowerCase().includes(term) || entry.id.toLowerCase().includes(term) || searchText(entry).includes(term)) return true;
  return term.length <= 5 && acronym(entry).includes(term);
}

/** How well ENTRY matches QUERY, as Omarchy's AppSearch scores it; -1 if it does not. */
export function appScore(entry: ApplicationInfo, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (!q.split(/\s+/).every((term) => termMatches(entry, term))) return -1;
  const name = entry.name.toLowerCase();
  const id = entry.id.toLowerCase();
  const directName = name.indexOf(q);
  const directId = id.indexOf(q);
  if (directName === 0) return 10000 - name.length;
  if (directId === 0) return 9500 - id.length;
  if (directName > 0) return 8000 - directName * 10 - name.length;
  if (directId > 0) return 7600 - directId * 10 - id.length;
  const hay = searchText(entry).indexOf(q);
  if (hay >= 0) return 6000 - hay;
  const letters = acronym(entry);
  const at = letters.indexOf(q);
  if (at === 0) return 5000 - letters.length;
  if (at > 0) return 4600 - at * 10 - letters.length;
  return 4000 - name.length;
}

/** The entries QUERY finds, best first; with nothing typed, all of them by name. */
export function searchApps<T extends ApplicationInfo>(entries: readonly T[], query: string): T[] {
  const q = query.trim();
  return entries
    .map((entry) => ({ entry, score: appScore(entry, q), key: entry.name.toLowerCase() }))
    .filter((row) => row.score >= 0)
    .sort((a, b) => (q && a.score !== b.score ? b.score - a.score : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((row) => row.entry);
}

// ---------------------------------------------------------------- versions

/** Each app's package version by desktop id, from Omarchy's omarchy-launch-versions; read again when the grid opens. */
let versions = new Map<string, string>();
const listeners = new Set<() => void>();
let reading = false;

export function refreshVersions(): void {
  if (reading) return;
  reading = true;
  const installed = "/usr/share/omarchy/bin/omarchy-launch-versions";
  void call(existsSync(installed) ? installed : "omarchy-launch-versions", [], 10).then((outcome) => {
    reading = false;
    if (!outcome.ok) return;
    versions = new Map(
      outcome.stdout
        .split("\n")
        .map((line) => line.split("\t"))
        .filter((parts): parts is [string, string] => parts.length === 2 && parts[0] !== "" && parts[1] !== ""),
    );
    listeners.forEach((listener) => listener());
  });
}

export function useVersions(): ReadonlyMap<string, string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => versions,
  );
}
