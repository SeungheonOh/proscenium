/**
 * What the whole shell shares: the theme in effect, which one surface is open
 * over the desktop, and notifications. One surface at a time, by design: the
 * launcher, the menu, a bar popup or the hotkeys list replace each other and
 * never stack, so Escape always means "back to the desktop".
 */

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useOutputs, usePersistentState, useRemote, type OutputInfo } from "proscenium";
import { config } from "./config.js";
import { LookContext, makeLook } from "./style.js";
import { themeById, type Palette } from "./themes.js";
import { KitTheme, type GlyphName } from "./ui.js";

/** What drops from a bar item. */
export type PopupId = "audio" | "bluetooth" | "network" | "clock" | "remote";

export type Surface =
  /** The launcher: applications and a calculator, the clipboard's history, or the themes. */
  | { kind: "launcher"; mode: "apps" | "clipboard" | "themes" }
  /** The Omarchy menu. */
  | { kind: "menu" }
  /** The list of key bindings. */
  | { kind: "hotkeys" }
  /** The paper, out on the canvas to draw on. */
  | { kind: "paper" }
  /** A bar popup, under the bar item whose middle is ANCHOR pixels from the screen's left. */
  | { kind: "popup"; id: PopupId; anchor: number }
  /** The control center, in from the screen's right. */
  | { kind: "center" }
  /** Choosing what to take a picture of, or to record. */
  | { kind: "capture"; mode: "picture" | "recording" };

export interface Notice {
  id: number;
  icon?: GlyphName;
  title: string;
  body?: string;
}

/** A notification that has been, and when. */
export interface PastNotice extends Notice {
  at: number;
}

/** The night light: whether the screen is warmed, and how much, 0..1. */
export interface Night {
  on: boolean;
  warmth: number;
}

/** What the night light at its warmest leaves of red, green and blue: a lamp's light on a page. */
export const nightWarmest = [1, 0.8, 0.5] as const;

/** How far toward its warmest the night light is, 0..1: a quarter of the way at the least, once on. */
export function nightAmount(night: Night): number {
  return night.on ? 0.25 + 0.75 * night.warmth : 0;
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
  /** Shows a notification for a few seconds. ALWAYS shows it through do not disturb: what the user asked to be told. */
  notify: (notice: Omit<Notice, "id">, always?: boolean) => void;
  dismiss: (id: number) => void;
  /** The notifications there have been this session, the newest first. */
  history: readonly PastNotice[];
  /** Puts NOTICE in the history without showing it: for what the shell has already shown its own way. */
  remember: (notice: Omit<Notice, "id">) => void;
  /** Takes one notification out of the history. */
  forget: (id: number) => void;
  clearHistory: () => void;
  /** Do not disturb: notifications are kept in the history and not shown. */
  quiet: boolean;
  setQuiet: (quiet: boolean) => void;
  night: Night;
  setNight: (night: Night) => void;
  /** The output the shell draws on, in logical pixels. */
  output: OutputInfo;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <Session>.");
  return value;
}

function sameSurface(a: Surface | null, b: Surface): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "popup" && b.kind === "popup") return a.id === b.id;
  if (a.kind === "launcher" && b.kind === "launcher") return a.mode === b.mode;
  return true;
}

/** How long a notification shows. */
const noticeSeconds = 4;

export function Session({ children }: { children: ReactNode }) {
  const outputs = useOutputs();
  const output = outputs[0];
  const remote = useRemote();
  const [chosen, setChosen] = usePersistentState("omarchy.theme", config.theme);
  const [preview, setPreview] = useState<string | null>(null);
  const [surface, setSurface] = useState<Surface | null>(null);
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const [history, setHistory] = useState<readonly PastNotice[]>([]);
  const [quiet, setQuiet] = usePersistentState("omarchy.quiet", false);
  const [night, setNight] = usePersistentState<Night>("omarchy.night", { on: false, warmth: 0.6 });
  const nextNotice = useRef(1);
  const hushed = useRef(quiet);
  hushed.current = quiet;

  const theme = themeById(preview ?? chosen);
  // A phone or a folded tablet is driving: fingers need larger targets.
  const touch = remote.viewers > 0 && remote.posture !== "desktop";
  // config's values are read when the look is made, so a saved config.ts (a new module) remakes it.
  const look = useMemo(() => makeLook(theme, touch), [theme, touch, config]);

  const dismiss = useCallback((id: number) => {
    setNotices((all) => all.filter((notice) => notice.id !== id));
  }, []);
  const remember = useCallback((notice: Omit<Notice, "id">) => {
    const id = nextNotice.current++;
    setHistory((all) => [{ ...notice, id, at: Date.now() }, ...all.slice(0, 19)]);
    return id;
  }, []);
  const forget = useCallback((id: number) => setHistory((all) => all.filter((notice) => notice.id !== id)), []);
  const notify = useCallback(
    (notice: Omit<Notice, "id">, always = false) => {
      const id = remember(notice);
      if (hushed.current && !always) return;
      setNotices((all) => [...all.slice(-3), { ...notice, id }]);
      setTimeout(() => dismiss(id), noticeSeconds * 1000);
    },
    [dismiss, remember],
  );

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
            surface,
            open: setSurface,
            close: () => setSurface(null),
            toggle: (next) => setSurface((current) => (sameSurface(current, next) ? null : next)),
            notices,
            notify,
            dismiss,
            history,
            remember,
            forget,
            clearHistory: () => setHistory([]),
            quiet,
            setQuiet,
            night,
            setNight,
            output,
          }
        : null,
    [theme, surface, notices, notify, dismiss, history, remember, forget, quiet, night, output, setChosen],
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
