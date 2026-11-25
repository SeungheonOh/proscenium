// Unified keyboard focus & scope engine for proscenium/ui:
// - Single coordinated keyboard grab and outside-click blur across all controls.
// - Tab / Shift+Tab traversal in mount order, constrained to active FocusScope traps.
// - Distinguishes keyboard vs. pointer modality so focus rings (:focus-visible)
//   appear on keyboard navigation and stay clean on pointer clicks.

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { StageInputEvent, StageKeyEvent } from "../events.js";
import { currentSession, type Session } from "../session.js";

export type FocusModality = "keyboard" | "pointer";

export interface FocusEntry {
  id: string;
  scopePath: readonly string[];
  disabled: boolean;
  onKeyDown?: (event: StageKeyEvent) => boolean | void;
}

interface ScopeRecord {
  id: string;
  trap: boolean;
  onEscape?: () => void;
}

interface FocusSnapshot {
  focusedId: string | null;
  modality: FocusModality;
}

let focusedId: string | null = null;
let modality: FocusModality = "pointer";
let snapshot: FocusSnapshot = { focusedId, modality };
let lastPressedAt = 0;
let blurTimer: ReturnType<typeof setTimeout> | null = null;

const entries = new Map<string, FocusEntry>();
const scopeStack: ScopeRecord[] = [];
const listeners = new Set<() => void>();

let activeSession: Session | null = null;
let releaseGrab: (() => void) | null = null;
let releaseWatch: (() => void) | null = null;

function trySession(): Session | null {
  try {
    return currentSession();
  } catch {
    return null;
  }
}

function notify(): void {
  snapshot = { focusedId, modality };
  syncSessionGrab();
  for (const listener of [...listeners]) listener();
}

function syncSessionGrab(): void {
  const session = trySession();
  if (session !== activeSession) {
    releaseGrab?.();
    releaseWatch?.();
    releaseGrab = null;
    releaseWatch = null;
    activeSession = session;
  }
  if (!session) return;
  const want = focusedId !== null || scopeStack.some((scope) => scope.trap);
  if (want && !releaseGrab) {
    releaseGrab = session.grabKeyboard(dispatchFocusKey);
    releaseWatch = session.watchInput(dispatchFocusInput);
  } else if (!want && releaseGrab) {
    releaseGrab();
    releaseWatch?.();
    releaseGrab = null;
    releaseWatch = null;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): FocusSnapshot {
  return snapshot;
}

function activeTrapScope(): ScopeRecord | undefined {
  for (let i = scopeStack.length - 1; i >= 0; i--) {
    if (scopeStack[i]!.trap) return scopeStack[i];
  }
  return undefined;
}

function focusablePool(): FocusEntry[] {
  const trap = activeTrapScope();
  const list: FocusEntry[] = [];
  for (const entry of entries.values()) {
    if (entry.disabled) continue;
    if (trap && !entry.scopePath.includes(trap.id)) continue;
    list.push(entry);
  }
  return list;
}

/** Focus a specific registered control ID. */
export function focusId(id: string | null, how: FocusModality = "pointer"): void {
  if (id !== null) {
    const entry = entries.get(id);
    if (!entry || entry.disabled) return;
  }
  if (focusedId === id && modality === how) return;
  focusedId = id;
  modality = how;
  notify();
}

/** Move focus to the next focusable control in the active scope (or globally). */
export function focusNext(): boolean {
  const pool = focusablePool();
  if (pool.length === 0) return false;
  const idx = focusedId ? pool.findIndex((entry) => entry.id === focusedId) : -1;
  const next = pool[(idx + 1) % pool.length]!;
  focusedId = next.id;
  modality = "keyboard";
  notify();
  return true;
}

/** Move focus to the previous focusable control in the active scope (or globally). */
export function focusPrevious(): boolean {
  const pool = focusablePool();
  if (pool.length === 0) return false;
  const idx = focusedId ? pool.findIndex((entry) => entry.id === focusedId) : 0;
  const prev = pool[(idx - 1 + pool.length) % pool.length]!;
  focusedId = prev.id;
  modality = "keyboard";
  notify();
  return true;
}

/** Clear keyboard focus from any active proscenium/ui control. */
export function blurAll(): void {
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
  if (focusedId === null) return;
  focusedId = null;
  notify();
}

export function getFocusedId(): string | null {
  return focusedId;
}

/** Record that a pointer press landed on a focusable control so outside-click blur ignores it. */
export function markPointerPressOnFocusable(): void {
  lastPressedAt = performance.now();
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
}

/** Route a key event through the focus engine; exported for tests as well as session grab. */
export function dispatchFocusKey(event: StageKeyEvent): boolean {
  if (!event.pressed) {
    if (focusedId) {
      const entry = entries.get(focusedId);
      if (entry?.onKeyDown?.(event) === true) return true;
    }
    return false;
  }

  if (event.key === "Tab" || event.key === "ISO_Left_Tab") {
    const shift = event.key === "ISO_Left_Tab" || event.modifiers.includes("shift");
    return shift ? focusPrevious() : focusNext();
  }

  if (focusedId) {
    const entry = entries.get(focusedId);
    if (entry && !entry.disabled && entry.onKeyDown?.(event) === true) {
      return true;
    }
  }

  if (event.key === "Escape") {
    const focused = focusedId ? entries.get(focusedId) : undefined;
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      const scope = scopeStack[i]!;
      if (!scope.onEscape) continue;
      if (scope.trap || (focused && focused.scopePath.includes(scope.id))) {
        scope.onEscape();
        return true;
      }
    }
    if (focusedId !== null) {
      blurAll();
      return true;
    }
  }
  return false;
}

/** Handle global pointer presses to blur focus when clicking outside any focusable control. */
export function dispatchFocusInput(event: StageInputEvent): void {
  if (event.kind !== "button" || focusedId === null) return;
  const heardAt = performance.now();
  if (blurTimer) clearTimeout(blurTimer);
  blurTimer = setTimeout(() => {
    blurTimer = null;
    if (lastPressedAt < heardAt - 5) blurAll();
  }, 20);
}

/** Reset focus state; intended for unit tests. */
export function resetFocusForTest(): void {
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
  entries.clear();
  scopeStack.length = 0;
  focusedId = null;
  modality = "pointer";
  lastPressedAt = 0;
  releaseGrab?.();
  releaseWatch?.();
  releaseGrab = null;
  releaseWatch = null;
  activeSession = null;
  notify();
}

const ScopeContext = createContext<readonly string[]>([]);

export interface FocusScopeProps {
  /** Keep Tab/Shift+Tab cycling within descendants of this scope (e.g. a Dialog or Menu). */
  trap?: boolean;
  /** Focus the first enabled descendant when this scope mounts. */
  autoFocus?: boolean;
  /** Return focus to whichever control held it before this scope mounted (defaults to `trap`). */
  restoreFocus?: boolean;
  /** Invoked when Escape is pressed inside this scope and not consumed by the focused control. */
  onEscape?: () => void;
  children?: ReactNode;
}

/** Group focusable controls, optionally trapping Tab navigation and handling Escape. */
export function FocusScope({
  trap = false,
  autoFocus = false,
  restoreFocus = trap,
  onEscape,
  children,
}: FocusScopeProps) {
  const id = useId();
  const parentPath = useContext(ScopeContext);
  const pathRef = useRef<readonly string[]>([...parentPath, id]);
  if (pathRef.current.length !== parentPath.length + 1 ||
      parentPath.some((p, i) => pathRef.current[i] !== p)) {
    pathRef.current = [...parentPath, id];
  }

  const latestEscape = useRef(onEscape);
  latestEscape.current = onEscape;

  useLayoutEffect(() => {
    const previous = restoreFocus ? focusedId : null;
    const record: ScopeRecord = {
      id,
      trap,
      onEscape: () => latestEscape.current?.(),
    };
    scopeStack.push(record);
    syncSessionGrab();

    if (autoFocus) {
      const current = focusedId ? entries.get(focusedId) : undefined;
      if (!current || !current.scopePath.includes(id)) {
        for (const entry of entries.values()) {
          if (!entry.disabled && entry.scopePath.includes(id)) {
            focusedId = entry.id;
            modality = "keyboard";
            notify();
            break;
          }
        }
      }
    }

    return () => {
      const idx = scopeStack.indexOf(record);
      if (idx >= 0) scopeStack.splice(idx, 1);
      if (restoreFocus && previous && entries.has(previous)) {
        const current = focusedId ? entries.get(focusedId) : undefined;
        if (!focusedId || current?.scopePath.includes(id)) {
          focusedId = previous;
          notify();
          return;
        }
      }
      if (focusedId) {
        const current = entries.get(focusedId);
        if (current?.scopePath.includes(id)) {
          focusedId = null;
          notify();
          return;
        }
      }
      syncSessionGrab();
    };
  }, [id, trap, autoFocus, restoreFocus]);

  return createElement(ScopeContext.Provider, { value: pathRef.current }, children);
}

export interface UseFocusableOptions {
  /** Exclude from Tab navigation and release focus if disabled while focused. */
  disabled?: boolean;
  /** Take focus immediately when mounted. */
  autoFocus?: boolean;
  /** Called for key events while focused; return true to consume the key (including Escape). */
  onKeyDown?: (event: StageKeyEvent) => boolean | void;
  /** Called whenever this control's focused state changes. */
  onFocusChange?: (focused: boolean) => void;
}

export interface FocusableState {
  id: string;
  focused: boolean;
  /** True when focused via keyboard navigation (Tab/arrows), false when clicked with pointer. */
  focusVisible: boolean;
  focus: (how?: FocusModality) => void;
  blur: () => void;
  /** Mark that a pointer press hit this control so outside-click blur ignores it. */
  markPressed: () => void;
}

/** Participate in proscenium/ui keyboard focus, Tab traversal, and :focus-visible styling. */
export function useFocusable(options: UseFocusableOptions = {}): FocusableState {
  const { disabled = false, autoFocus = false, onKeyDown, onFocusChange } = options;
  const id = useId();
  const scopePath = useContext(ScopeContext);
  const snap = useSyncExternalStore(subscribe, getSnapshot);
  const focused = !disabled && snap.focusedId === id;
  const focusVisible = focused && snap.modality === "keyboard";

  const latestKey = useRef(onKeyDown);
  latestKey.current = onKeyDown;
  const latestFocusChange = useRef(onFocusChange);
  latestFocusChange.current = onFocusChange;

  useLayoutEffect(() => {
    entries.set(id, {
      id,
      scopePath,
      disabled,
      onKeyDown: (event) => latestKey.current?.(event),
    });
    if (disabled && focusedId === id) {
      focusedId = null;
      notify();
    } else {
      syncSessionGrab();
    }
    return () => {
      entries.delete(id);
      if (focusedId === id) {
        focusedId = null;
        notify();
      } else {
        syncSessionGrab();
      }
    };
  }, [id, disabled, scopePath]);

  useLayoutEffect(() => {
    if (autoFocus && !disabled) {
      focusId(id, "keyboard");
    }
  }, []);

  const wasFocused = useRef(focused);
  useEffect(() => {
    if (wasFocused.current === focused) return;
    wasFocused.current = focused;
    latestFocusChange.current?.(focused);
  }, [focused]);

  return {
    id,
    focused,
    focusVisible,
    focus: (how = "pointer") => focusId(id, how),
    blur: () => {
      if (focusedId === id) blurAll();
    },
    markPressed: markPointerPressOnFocusable,
  };
}
