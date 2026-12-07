import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { currentSession } from "./session.js";
import type { Modifier, StageInputEvent, StageKeyEvent } from "./events.js";
import type { Feature } from "./protocol.js";
import type { CameraInfo, OutputInfo, PeerInfo, RemoteViewerInfo, ShareInfo, WindowInfo } from "./store.js";

/** Mapped windows in creation order. */
export function useWindows(): readonly WindowInfo[] {
  const store = currentSession().store;
  const all = useSyncExternalStore(store.subscribe, store.windows);
  return useMemo(() => all.filter((window) => window.mapped), [all]);
}

/** Ids of mapped windows in creation order; a new array only when a window maps or unmaps. */
export function useWindowIds(): readonly number[] {
  const windows = useWindows();
  const key = windows.map((window) => window.id).join();
  return useMemo(() => windows.map((window) => window.id), [key]);
}

export function useWindow(id: number): WindowInfo | undefined {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.window(id));
}

/** Outputs left to right, in logical pixels. */
export function useOutputs(): readonly OutputInfo[] {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.outputs);
}

/**
 * Where OUTPUT's camera (or the first output's) is headed, updated as pans and
 * zooms happen. Read-only: move the camera with moveCamera(), not by feeding
 * this back into <Camera> props.
 */
export function useCamera(output?: string): CameraInfo | undefined {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.camera(output));
}

/** Text copied this session, newest first, and actions on it. */
export function useClipboard(): { history: readonly string[]; copy: (text: string) => void;
                                  clear: () => void } {
  const session = currentSession();
  const history = useSyncExternalStore(session.store.subscribe, session.store.clipboard);
  return useMemo(() => ({ history, copy: (text: string) => session.copy(text),
                          clear: () => session.store.clearClipboard() }), [history, session]);
}

/** Screen-sharing requests awaiting a choice (source null) and running shares. */
export function useShares(): readonly ShareInfo[] {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.shares);
}

/** Connected multiplayer remote viewers and their live 60 FPS collaborative cursors. */
export function usePeers(): readonly PeerInfo[] {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.peers);
}

/** Active remote viewer's device posture, touch mode, and soft-keyboard inset (stable across pointer moves). */
export function useRemote(): RemoteViewerInfo {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.remote);
}

/**
 * True once SECONDS have passed without input from the seat's devices while no
 * shown window inhibits idling (a video playing, say), false again at the next
 * input. The compositor keeps the time: an idle session stays idle.
 */
export function useIdle(seconds: number): boolean {
  const session = currentSession();
  useEffect(() => session.watchIdle(seconds), [session, seconds]);
  return useSyncExternalStore(session.store.subscribe, () => session.store.idle(seconds));
}

/**
 * Inhibit idling while ACTIVE, as a window's idle inhibitor does: for what inhibits
 * it outside Wayland, such as an application's ScreenSaver inhibit. `useIdle`
 * counts from when the last inhibitor, a window's or the world's, lets go.
 * Needs "idle-inhibit"; elsewhere nothing is inhibited.
 */
export function useIdleInhibit(active: boolean): void {
  const session = currentSession();
  useEffect(() => (active ? session.inhibitIdle() : undefined), [session, active]);
}

/** Whether a shown window inhibits idling, as a video player does while it plays. */
export function useIdleInhibited(): boolean {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.idleInhibited);
}

/**
 * Whether the compositor connected to can do FEATURE, so a world can adapt to
 * an older one: e.g. offer a resize handle where there is no "resize-border".
 * False until the compositor welcomes the director.
 */
export function useFeature(feature: Feature): boolean {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.hasFeature(feature));
}

/**
 * Lock the session while LOCKED is true, and unlock it when it turns false; see
 * `Session.setLocked`. Undefined, and unmounting, change nothing: a lock outlasts
 * the component that drew it, a world that fails, and a reload.
 */
export function useSessionLock(locked: boolean | undefined): void {
  // Before the commit is sent, so the commit that draws the lock comes after it.
  useLayoutEffect(() => {
    if (locked !== undefined) currentSession().setLocked(locked);
  }, [locked]);
}

/**
 * Whether the session is locked: as the compositor said when this director
 * connected, and as this director locked and unlocked it since. A world that
 * finds it locked shows its lock again. False without "session-lock".
 */
export function useSessionLocked(): boolean {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, store.locked);
}

/** Window with keyboard focus on SEAT, or on the first seat. */
export function useFocusedWindow(seat?: string): number | null {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.focus(seat));
}

/**
 * The compositor process the director is connected to, or null before it says
 * hello. Window ids start over when it restarts, so state kept by window id
 * belongs to one instance: forget it when this changes.
 */
export function useCompositorInstance(): string | null {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.instance);
}

/** Modifiers held on SEAT, or on the first seat: e.g. to end a switcher when they are let go. */
export function useModifiers(seat?: string): readonly Modifier[] {
  const store = currentSession().store;
  return useSyncExternalStore(store.subscribe, () => store.modifiers(seat));
}

type SetState<T> = (next: T | ((previous: T) => T)) => void;

/**
 * Like useState, but kept across hot reloads, remounts and restarts: values
 * are saved as JSON next to the runtime's state, so they must be serializable.
 * Use it for layout and camera state an edited or restarted world should keep.
 */
export function usePersistentState<T>(key: string, initial: T | (() => T)): [T, SetState<T>] {
  const store = currentSession().store;
  const init = typeof initial === "function" ? initial as () => T : () => initial;
  const subscribe = useCallback((listener: () => void) => store.subscribePersistent(key, listener),
                                [store, key]);
  const value = useSyncExternalStore(subscribe, () => store.getPersistent(key, init));
  const set = useCallback<SetState<T>>((next) => {
    const previous = store.getPersistent(key, init);
    store.setPersistent(key, typeof next === "function" ? (next as (value: T) => T)(previous) : next);
  }, [store, key]);
  return [value, set];
}

/** Like useReducer, kept across hot reloads, remounts and restarts as usePersistentState is. */
export function usePersistentReducer<S, A>(key: string, reducer: (state: S, action: A) => S,
                                           initial: S | (() => S)): [S, (action: A) => void] {
  const [state, setState] = usePersistentState(key, initial);
  const dispatch = useCallback((action: A) => setState((previous) => reducer(previous, action)),
                               [setState, reducer]);
  return [state, dispatch];
}

/** HANDLER, current at every render, behind a stable function; null while there is none. */
function useLatest<T extends (...args: never[]) => void>(handler: T | null | undefined): T | null {
  const latest = useRef(handler);
  latest.current = handler;
  const stable = useCallback(((...args) => latest.current?.(...args)) as T, []);
  return handler ? stable : null;
}

/**
 * Hear every key and button press, wheel turn and gesture start while HANDLER
 * is given; they still reach whatever they go to. E.g. to close an overlay at
 * any input, as niri's hotkey overlay does.
 */
export function useInput(handler: ((event: StageInputEvent) => void) | null | undefined): void {
  const listener = useLatest(handler);
  useEffect(() => (listener ? currentSession().watchInput(listener) : undefined), [listener]);
}

/**
 * Hold the keyboard while HANDLER is given: keys no Shortcut takes come to it
 * (presses, repeats and releases) instead of reaching windows and pages, which
 * lose keyboard focus meanwhile. Shortcuts still work. The latest grab holds
 * the keyboard until it lets go: e.g. a dialog, an overview or a world-drawn
 * text field.
 */
export function useKeyboardGrab(handler: ((event: StageKeyEvent) => void) | null | undefined): void {
  const listener = useLatest(handler);
  useEffect(() => (listener ? currentSession().grabKeyboard(listener) : undefined), [listener]);
}
