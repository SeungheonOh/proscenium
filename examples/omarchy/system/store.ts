import { useEffect, useState, useSyncExternalStore } from "react";

export interface Store<T> {
  get: () => T;
  set: (next: T) => void;
  update: (patch: Partial<T> | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  useStore: () => T;
}

export type ProcessStore<T> = Store<T>;

interface Holder<T> {
  state: T;
  listeners: Set<() => void>;
}

function makeStore<T>(holder: Holder<T>): Store<T> {
  const subscribe = (listener: () => void) => {
    holder.listeners.add(listener);
    return () => {
      holder.listeners.delete(listener);
    };
  };

  const set = (next: T) => {
    if (Object.is(holder.state, next)) return;
    holder.state = next;
    for (const listener of holder.listeners) listener();
  };

  const update = (patch: Partial<T> | ((prev: T) => T)) => {
    const next = typeof patch === "function" ? patch(holder.state) : { ...holder.state, ...patch };
    set(next);
  };

  const get = () => holder.state;

  const useStore = () => useSyncExternalStore(subscribe, get);

  return { get, set, update, subscribe, useStore };
}

/** Module-local reactive store backed by useSyncExternalStore. */
export function createStore<T>(initial: T): Store<T> {
  return makeStore({ state: initial, listeners: new Set() });
}

/** Process-wide store persisted on globalThis so world hot-reloads keep live state. */
export function createProcessStore<T>(globalKey: string, initial: T): Store<T> {
  const root = globalThis as typeof globalThis & { __omarchyStores?: Map<string, Holder<unknown>> };
  const stores = (root.__omarchyStores ??= new Map());
  let holder = stores.get(globalKey) as Holder<T> | undefined;
  if (!holder) {
    holder = { state: initial, listeners: new Set() };
    stores.set(globalKey, holder as Holder<unknown>);
  }
  return makeStore(holder);
}

export const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "12.4 MB": decimal byte sizes used across notifications, capture and system panels. */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

/** Rotates through PHRASES on a steady interval while ACTIVE is true. */
export function useRotatingPhrase(phrases: readonly string[], active: boolean, intervalMs = 1800): string {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!active) {
      setIndex(0);
      return;
    }
    const timer = setInterval(() => setIndex((current) => (current + 1) % phrases.length), intervalMs);
    return () => clearInterval(timer);
  }, [active, phrases.length, intervalMs]);
  return phrases[index % phrases.length]!;
}
