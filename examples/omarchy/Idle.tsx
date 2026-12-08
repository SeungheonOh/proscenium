/**
 * Locking on idle, as Omarchy's idle service (shell/plugins/services/idle):
 * after config.idleLock seconds without input (300, shell.json's idle.lock)
 * the session locks, with nothing played on the way. Nothing locks while a
 * window asks to stay awake (Wayland's idle inhibitor, which a video player
 * holds while it plays), while an application holds org.freedesktop.ScreenSaver
 * (browsers playing video, and the Inhibit portal, through Omarchy's own
 * helper, screensaver.py), or while Stay Awake is on: Super+Ctrl+I, the mug by
 * the clock, or Trigger › Toggle in the menu. Once any of those lets go, the
 * whole wait starts again from then.
 *
 * Stay Awake is the file Omarchy keeps it in, ~/.local/state/omarchy/indicators/stay-awake,
 * so `omarchy toggle idle` turns it on and off here too, and it is the same
 * under Omarchy's own session.
 *
 * An application's inhibit and Stay Awake are held in the compositor
 * (useIdleInhibit), as a window's are, so its count starts again when the last
 * lets go; a compositor without "idle-inhibit" has the world wait them out
 * itself. Under the lock nothing is held: Omarchy's lock blanks the displays
 * whatever inhibits (Blank.ts).
 *
 * Omarchy also starts its terminal screensaver after 150 seconds; that is not
 * here: it is a layer-shell client, which this compositor does not serve.
 */

import { useEffect, useRef, useSyncExternalStore } from "react";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, rmSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { hasFeature, Shortcut, useFeature, useIdle, useIdleInhibit, useIdleInhibited } from "proscenium";
import { config } from "./config.js";
import { lockSessionNow, useLocked } from "./Lock.js";

/** Where Omarchy notes that the machine is to stay awake: the file is there or not. */
const indicators = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "omarchy/indicators");
const stayAwakeFile = join(indicators, "stay-awake");

/** Omarchy's helper that owns org.freedesktop.ScreenSaver and says, a line of JSON each, who inhibits. */
const helper = join(process.env.OMARCHY_PATH ?? "/usr/share/omarchy", "shell/plugins/services/idle/screensaver.py");

interface IdleStore {
  stayAwake: boolean;
  /** Applications holding a ScreenSaver inhibit, by name. */
  inhibitors: readonly string[];
  listeners: Set<() => void>;
  watcher: FSWatcher | null;
  child: ChildProcess | null;
  users: number;
  stop: NodeJS.Timeout | null;
  retry: NodeJS.Timeout | null;
  failures: number;
  hooked: boolean;
}

// Kept on the process, not the module: a reload of the world keeps the helper and its bus name.
const store = ((globalThis as { omarchyIdle?: IdleStore }).omarchyIdle ??= {
  stayAwake: existsSync(stayAwakeFile),
  inhibitors: [],
  listeners: new Set(),
  watcher: null,
  child: null,
  users: 0,
  stop: null,
  retry: null,
  failures: 0,
  hooked: false,
});

function changed(): void {
  for (const listener of store.listeners) listener();
}

function subscribe(listener: () => void): () => void {
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}

/** Reads the file again, for when `omarchy toggle idle` or Omarchy's own session changed it. */
function reread(): void {
  const now = existsSync(stayAwakeFile);
  if (now === store.stayAwake) return;
  store.stayAwake = now;
  changed();
}

/** Whether Stay Awake is on, outside React (the menu asks so). */
export function stayingAwake(): boolean {
  return store.stayAwake;
}

/** Whether Stay Awake is on. */
export function useStayAwake(): boolean {
  return useSyncExternalStore(subscribe, () => store.stayAwake);
}

/** Turns Stay Awake on or off, in Omarchy's file, as omarchy-toggle-idle does. */
export function setStayAwake(on: boolean): void {
  try {
    if (on) {
      mkdirSync(indicators, { recursive: true });
      writeFileSync(stayAwakeFile, "");
    } else rmSync(stayAwakeFile, { force: true });
  } catch (error) {
    console.error(`[omarchy] idle: ${stayAwakeFile}: ${error instanceof Error ? error.message : String(error)}`);
  }
  store.stayAwake = on;
  changed();
}

export function toggleStayAwake(): void {
  setStayAwake(!store.stayAwake);
}

/** Whether locking on idle can happen here at all: the compositor keeps the time. */
export function idleWorks(): boolean {
  return hasFeature("idle");
}

/** Starts screensaver.py, which serves the inhibits; it exits by itself when its input closes. */
function startHelper(): void {
  if (store.retry) {
    clearTimeout(store.retry);
    store.retry = null;
  }
  if (store.child || !existsSync(helper)) return;
  let child: ChildProcess;
  try {
    child = spawn("python3", ["-I", helper], { stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    return;
  }
  store.child = child;
  child.on("error", () => undefined);
  child.stdin?.on("error", () => undefined);
  createInterface({ input: child.stdout! }).on("line", (line) => {
    try {
      const { inhibitors } = JSON.parse(line) as { inhibitors?: { app?: string }[] };
      if (!Array.isArray(inhibitors)) return;
      store.failures = 0;
      store.inhibitors = inhibitors.map((each) => String(each.app ?? ""));
      changed();
    } catch {
      // Not a line of its own: nothing to learn from it.
    }
  });
  child.on("exit", (code) => {
    if (store.child !== child) return;
    store.child = null;
    if (store.inhibitors.length) {
      store.inhibitors = [];
      changed();
    }
    // Back off up to 60s and stop after 5 consecutive failures, unless session bus is absent (78).
    const failures = (store.failures = (store.failures ?? 0) + 1);
    if (code !== 78 && store.users > 0 && failures <= 5) {
      const delay = Math.min(60_000, 5000 * 2 ** (failures - 1));
      if (store.retry) clearTimeout(store.retry);
      store.retry = setTimeout(() => {
        store.retry = null;
        if (store.users > 0) startHelper();
      }, delay);
    }
  });
}

/**
 * Keeps the helper and the watch on the file while mounted: the last user lets
 * them go a moment later, so a reload, which unmounts and mounts again at
 * once, keeps them.
 */
function attach(): () => void {
  store.users++;
  if (store.stop) clearTimeout(store.stop);
  store.stop = null;
  if (!store.hooked) {
    store.hooked = true;
    process.once("exit", () => store.child?.kill());
  }
  startHelper();
  if (!store.watcher) {
    try {
      mkdirSync(indicators, { recursive: true });
      store.watcher = watch(indicators, reread);
      store.watcher.on("error", () => undefined);
    } catch {
      store.watcher = null;
    }
  }
  reread();
  return () => {
    store.users--;
    if (store.users > 0) return;
    store.stop = setTimeout(() => {
      store.stop = null;
      if (store.users > 0) return;
      if (store.retry) {
        clearTimeout(store.retry);
        store.retry = null;
      }
      store.watcher?.close();
      store.watcher = null;
      const child = store.child;
      store.child = null;
      child?.stdin?.end();
    }, 3000);
  };
}

/** Whether an application holds a ScreenSaver inhibit now. */
function useAppInhibited(): boolean {
  return useSyncExternalStore(subscribe, () => store.inhibitors.length > 0);
}

/** Locks the session once it has been idle long enough, and binds Super+Ctrl+I. */
export function Idle() {
  const locked = useLocked();
  const stayAwake = useStayAwake();
  const appInhibited = useAppInhibited();
  const windowInhibited = useIdleInhibited();
  const works = useFeature("idle");
  const holds = useFeature("idle-inhibit");
  useEffect(attach, []);
  useIdleInhibit(holds && !locked && (stayAwake || appInhibited));

  const seconds = Number.isFinite(config.idleLock) ? Math.max(0, config.idleLock) : 0;
  // Where the compositor holds the inhibits its count already waits them out; elsewhere the world does.
  const armed = works && seconds > 0 && !locked && (holds || (!stayAwake && !appInhibited && !windowInhibited));
  const idle = useIdle(Math.max(1, seconds));
  // An older compositor counts from the last input alone: the wait counts from then or from when nothing held
  // it off any more, whichever was later, so a video that ends does not lock at once.
  const armedAt = useRef(0);
  useEffect(() => {
    if (armed) armedAt.current = performance.now();
  }, [armed]);
  useEffect(() => {
    if (!armed || !idle) return;
    const wait = holds ? 0 : Math.max(0, armedAt.current + seconds * 1000 - performance.now());
    const timer = setTimeout(() => lockSessionNow(), wait);
    return () => clearTimeout(timer);
  }, [armed, idle, seconds, holds]);

  // Omarchy's Super+Ctrl+I; it stands down with the shell's other keys under the lock.
  // Bound even where this compositor cannot tell idle (it still marks the choice for Omarchy's own shell), so the key never reaches a window as Ctrl+I.
  if (locked) return null;
  return <Shortcut keys="Super+Ctrl+I" onPress={toggleStayAwake} />;
}
