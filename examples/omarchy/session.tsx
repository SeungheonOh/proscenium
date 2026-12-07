/**
 * What the whole shell shares: the theme in effect, which one surface is open
 * over the desktop, and notifications. One surface at a time, by design: the
 * launcher, the menu, a bar popup or the hotkeys list replace each other and
 * never stack, so Escape always means "back to the desktop".
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useOutputs, usePersistentState, useRemote, type OutputInfo } from "proscenium";
import { backgroundOf } from "./backgrounds.js";
import { config, type DockBackground, type DockVisibility } from "./config.js";
import { LookContext, makeLook } from "./style.js";
import {
  clearHistory,
  currentHistory,
  currentNotices,
  dismiss as dismissNotice,
  forget as forgetNotice,
  notify as showNotice,
  remember as rememberNotice,
  setQuiet as quietNotices,
  subscribeNotices,
  type Notice,
  type NoticeInput,
  type PastNotice,
} from "./system/notifications.js";
import { themeById, type Palette } from "./themes.js";
import { KitTheme } from "./ui.js";

/** What drops from a bar item. */
export type PopupId = "audio" | "bluetooth" | "network" | "clock" | "remote" | "power";

export type Surface =
  /** The launcher: applications and a calculator, the clipboard's history, the themes, or the theme's backgrounds. */
  | { kind: "launcher"; mode: "apps" | "clipboard" | "themes" | "backgrounds" }
  /** The Omarchy menu, at ROUTE if given: a submenu's id, e.g. "system" (Menu.tsx's menuRoutes). */
  | { kind: "menu"; route?: string }
  /** The emoji picker. */
  | { kind: "emoji" }
  /** Every app on one grid (Super+Alt+Space, and the dock's apps button). */
  | { kind: "apps" }
  /** The list of key bindings. */
  | { kind: "hotkeys" }
  /** The paper, out on the canvas to draw on. */
  | { kind: "paper" }
  /** A bar popup, under the bar item whose middle is ANCHOR pixels from the screen's left. */
  | { kind: "popup"; id: PopupId; anchor: number }
  /** The control center, in from the screen's right. */
  | { kind: "center" }
  /** Choosing what to take a picture of, or to record. */
  | { kind: "capture"; mode: CaptureMode };

/** What the capture viewfinder takes: a picture, a recording, a pixel's color, the text in an area, or the QR code in one. */
export type CaptureMode = "picture" | "recording" | "color" | "text" | "qr";

/** A notification on screen, and one that has been: kept by system/notifications.ts, which also serves applications. */
export type { Notice, NoticeInput, PastNotice } from "./system/notifications.js";

/** The night light: whether the screen is warmed, and how much, 0..1. */
export interface Night {
  on: boolean;
  warmth: number;
}

/** The warmth at which the night light is Omarchy's: the panel's slider starts there. */
export const nightStandard = 0.6;

/**
 * The night light's color temperature, in kelvin: Omarchy's 4000 K at the
 * standard warmth (its toggle's one temperature), warmer above it, cooler
 * below, and 6500 K, no tint at all, while it is off.
 */
export function nightKelvin(night: Night): number {
  if (!night.on) return 6500;
  return 6500 - (2500 * Math.max(0.25, night.warmth)) / nightStandard;
}

/**
 * What light at KELVIN leaves of red, green and blue, as hyprsunset, which
 * Omarchy's night light runs, works it out: 4000 K is (1, 0.807, 0.651), and
 * 6500 K and above leave all of it.
 */
export function kelvinTint(kelvin: number): [number, number, number] {
  if (kelvin >= 6500) return [1, 1, 1];
  const t = kelvin / 100;
  const clamp = (value: number) => Math.max(0, Math.min(1, value / 255));
  const green = 99.4708025861 * Math.log(t) - 161.1195681661;
  const blue = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [1, clamp(green), clamp(blue)];
}

/** What the night light leaves of red, green and blue now. */
export function nightTint(night: Night): [number, number, number] {
  return kelvinTint(nightKelvin(night));
}

/** The dock's settings: config.ts's `dock`, with what its menus changed since, which is remembered. */
export interface DockSettings {
  visibility: DockVisibility;
  background: DockBackground;
  /** Pinned apps, by desktop id, in the dock's order. */
  pinned: readonly string[];
}

export interface SessionValue {
  theme: Palette;
  setTheme: (id: string) => void;
  /** Shows a theme without choosing it, while a picker's choice moves; null goes back to the chosen one. */
  previewTheme: (id: string | null) => void;
  surface: Surface | null;
  open: (surface: Surface) => void;
  /** Closes the open surface. */
  close: () => void;
  /** Opens SURFACE, or closes it if it is the one open. */
  toggle: (surface: Surface) => void;
  notices: readonly Notice[];
  /**
   * Shows a notification for Omarchy's time (8 s; 5 s at urgency 0, until dismissed at 2). ALWAYS shows it
   * through do not disturb: what the user asked to be told.
   */
  notify: (notice: NoticeInput, always?: boolean) => void;
  dismiss: (id: number) => void;
  /** The notifications there have been, the newest first: the shell's own and applications'. */
  history: readonly PastNotice[];
  /** Puts NOTICE in the history without showing it: for what the shell has already shown its own way. */
  remember: (notice: NoticeInput) => void;
  /** Takes one notification out of the history. */
  forget: (id: number) => void;
  clearHistory: () => void;
  /** Do not disturb: notifications are kept in the history and not shown (system/notifications.ts useQuiet reads it too). */
  quiet: boolean;
  setQuiet: (quiet: boolean) => void;
  night: Night;
  setNight: (night: Night) => void;
  /** The theme's background (backgrounds.ts): the one chosen for it, kept per theme across restarts. Null for none. */
  background: string | null;
  /** Shows PATH as the theme's background, and remembers it for the theme. */
  setBackground: (path: string | null) => void;
  /** The output the shell draws on, in logical pixels. */
  output: OutputInfo;
  dock: DockSettings;
  /** Changes some of the dock's settings, and remembers them across restarts. */
  setDock: (change: Partial<DockSettings>) => void;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Which surface is open, kept out of the session's context value: it changes with every overlay and panel that
 * opens, and a context change draws every component under it again (some thirty), which made each opening a frame
 * late. Only what reads it is drawn again when it changes.
 */
let openSurface: Surface | null = null;
const surfaceListeners = new Set<() => void>();
function setOpenSurface(next: Surface | null): void {
  if (next === openSurface) return;
  openSurface = next;
  for (const listener of surfaceListeners) listener();
}
const subscribeSurface = (listener: () => void) => {
  surfaceListeners.add(listener);
  return () => void surfaceListeners.delete(listener);
};
const readSurface = () => openSurface;

/** The open surface, for a component that needs nothing else of the session. */
export function useSurface(): Surface | null {
  return useSyncExternalStore(subscribeSurface, readSurface);
}

/** Whether SELECT of the open surface changed: a component drawn again only when its own answer does. */
export function useSurfaceIs<T>(select: (surface: Surface | null) => T): T {
  return useSyncExternalStore(subscribeSurface, () => select(openSurface));
}

/** The session's values kept out of its context value, as the surface is: each with its store. */
const tracked = {
  surface: { subscribe: subscribeSurface, read: readSurface },
  // A notification changes these; only the cards and the control center show them.
  notices: { subscribe: subscribeNotices, read: currentNotices },
  history: { subscribe: subscribeNotices, read: currentHistory },
} as const;
type Tracked = keyof typeof tracked;

/**
 * The session. Its `surface`, `notices` and `history` are read through their stores: a component that reads one while
 * it is drawn is drawn again when it changes, one that does not (most of them, which only open and close) is not.
 * Read in a handler or an effect, they are the latest and draw nothing again.
 */
export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <Session>.");
  const reads = useRef(new Set<Tracked>());
  // Between this hook and the component's commit it is being drawn; reads after that are a handler's or an effect's.
  const drawing = useRef(true);
  drawing.current = true;
  useLayoutEffect(() => {
    drawing.current = false;
  });
  useSyncExternalStore(subscribeSurface, () => (reads.current.has("surface") ? openSurface : null));
  useSyncExternalStore(subscribeNotices, () => (reads.current.has("notices") ? currentNotices() : null));
  useSyncExternalStore(subscribeNotices, () => (reads.current.has("history") ? currentHistory() : null));
  return useMemo(() => {
    const session = { ...value };
    for (const key of Object.keys(tracked) as Tracked[]) {
      Object.defineProperty(session, key, {
        enumerable: true,
        get: () => {
          if (drawing.current) reads.current.add(key);
          return tracked[key].read();
        },
      });
    }
    return session;
  }, [value]);
}

/** The open surface now, without drawing anything again when it changes: for handlers and effects. */
export const currentSurface = readSurface;

/**
 * Calls RUN after each commit in which what SELECT makes of the open surface changed (not on mounting): an effect of
 * the component it is put in, for which only this is drawn again, not that component.
 */
export function SurfaceWatch<T>({ select, run }: { select: (surface: Surface | null) => T; run: (value: T) => void }) {
  const value = useSurfaceIs(select);
  const latest = useRef(run);
  latest.current = run;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else latest.current(value);
  }, [value]);
  return null;
}

function sameSurface(a: Surface | null, b: Surface): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "popup" && b.kind === "popup") return a.id === b.id;
  if (a.kind === "launcher" && b.kind === "launcher") return a.mode === b.mode;
  if (a.kind === "menu" && b.kind === "menu") return a.route === b.route;
  return true;
}

export function Session({ children }: { children: ReactNode }) {
  const outputs = useOutputs();
  const output = outputs[0];
  const remote = useRemote();
  const [chosen, setChosen] = usePersistentState("omarchy.theme", config.theme);
  const [preview, setPreview] = useState<string | null>(null);
  // A reload of the world starts with nothing open.
  useLayoutEffect(() => setOpenSurface(null), []);
  const [quiet, setQuiet] = usePersistentState("omarchy.quiet", false);
  // Saved here, across restarts; the notifications read it from their store, which keeps it across reloads.
  useLayoutEffect(() => quietNotices(quiet), [quiet]);
  const [night, setNight] = usePersistentState<Night>("omarchy.night", { on: false, warmth: nightStandard });
  const [backgrounds, setBackgrounds] = usePersistentState<Readonly<Record<string, string>>>("omarchy.backgrounds", {});
  const theme = themeById(preview ?? chosen);
  const background = backgroundOf(theme.id, backgrounds);
  // Only what was changed is kept, so the rest follows config.ts.
  const [dockChanges, setDockChanges] = usePersistentState<Partial<DockSettings>>("omarchy.dock", {});
  const dock = useMemo<DockSettings>(() => ({ ...config.dock, ...dockChanges }), [dockChanges, config]);
  // A phone or a folded tablet is driving: fingers need larger targets.
  const touch = remote.viewers > 0 && remote.posture !== "desktop";
  // config's values are read when the look is made, so a saved config.ts (a new module) remakes it.
  const look = useMemo(() => makeLook(theme, touch), [theme, touch, config]);

  const notify = useCallback((notice: NoticeInput, always = false) => void showNotice(notice, { always }), []);

  const value = useMemo<SessionValue | null>(
    () =>
      output
        ? {
            theme,
            setTheme: (id) => {
              setPreview(null);
              setChosen(id);
            },
            previewTheme: setPreview,
            surface: openSurface,
            open: setOpenSurface,
            close: () => setOpenSurface(null),
            toggle: (next) => setOpenSurface(sameSurface(openSurface, next) ? null : next),
            // Read through their stores (useSession).
            notices: [],
            notify,
            dismiss: dismissNotice,
            history: [],
            remember: rememberNotice,
            forget: forgetNotice,
            clearHistory,
            quiet,
            setQuiet,
            night,
            setNight,
            background,
            setBackground: (path) =>
              setBackgrounds((all) => {
                const { [theme.id]: _, ...rest } = all;
                return path === null ? rest : { ...rest, [theme.id]: path };
              }),
            output,
            dock,
            setDock: (change) => setDockChanges((all) => ({ ...all, ...change })),
          }
        : null,
    [theme, notify, quiet, night, background, output, setChosen, dock],
  );

  if (!value) return null;
  return (
    <SessionContext.Provider value={value}>
      <LookContext.Provider value={look}>
        <KitTheme>{children}</KitTheme>
      </LookContext.Provider>
    </SessionContext.Provider>
  );
}
