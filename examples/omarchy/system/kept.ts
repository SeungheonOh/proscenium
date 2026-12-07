/**
 * What the shell last knew of the system, kept across a reload of the world.
 * Saving a file loads every module anew: a source would start empty and the
 * bar would show "off" until its first reading. Started from what the last one
 * held, the bar shows what it showed until fresh values arrive.
 */

import { useEffect, useState } from "react";
import { Source } from "../../lib/system/source.js";

const known = ((globalThis as { omarchyKept?: Map<string, unknown> }).omarchyKept ??= new Map<string, unknown>());

/** A source that starts from the last value a source called NAME held, or INITIAL the first time. */
class KeptSource<T> extends Source<T> {
  constructor(
    private readonly name: string,
    initial: T,
    feed: (source: Source<T>) => () => void,
  ) {
    super(known.has(name) ? (known.get(name) as T) : initial, feed);
  }

  override set(value: T): void {
    super.set(value);
    known.set(this.name, this.value);
  }
}

/**
 * FEED, started a moment after it is first asked for rather than in the commit that asks, and kept running for LINGER
 * milliseconds after its last reader goes: starting one spawns a process, which holds the director's loop for some
 * milliseconds, and a reader that comes and goes with the pointer (a bar item's hover) would otherwise pay it every time.
 */
function lingering<T>(feed: (source: Source<T>) => () => void, linger: number): (source: Source<T>) => () => void {
  let stop: (() => void) | null = null;
  let starting: NodeJS.Timeout | null = null;
  let stopping: NodeJS.Timeout | null = null;
  return (source) => {
    if (stopping) clearTimeout(stopping);
    stopping = null;
    if (!stop && !starting)
      starting = setTimeout(() => {
        starting = null;
        stop = feed(source);
      }, 0);
    return () => {
      if (stopping) clearTimeout(stopping);
      stopping = setTimeout(() => {
        stopping = null;
        if (starting) clearTimeout(starting);
        starting = null;
        stop?.();
        stop = null;
      }, linger);
    };
  };
}

/**
 * A Source called NAME, started from what the last one of that name held.
 * SETTLE takes out of a kept value what was only under way when it was held
 * (a scan, a connection being made), which a reload ends. With LINGER, its feed
 * starts just after it is asked for and runs on that long after it is last read.
 */
export function keptSource<T>(
  name: string,
  initial: T,
  feed: (source: Source<T>) => () => void,
  settle: (value: T) => T = (value) => value,
  linger?: number,
): Source<T> {
  if (known.has(name)) known.set(name, settle(known.get(name) as T));
  return new KeptSource(name, initial, linger === undefined ? feed : lingering(feed, linger));
}

const loaded = Date.now();
/** How long after a reload a reading still to come is stood in for by the last one. */
const graceMilliseconds = 2000;

/**
 * VALUE; or, while it is null right after a reload, what it last was. For
 * readings from sources that start empty: null later than that means there is
 * nothing to read.
 */
export function useKept<T>(name: string, value: T | null): T | null {
  const [expired, setExpired] = useState(() => Date.now() - loaded >= graceMilliseconds);
  useEffect(() => {
    if (expired) return;
    const remaining = loaded + graceMilliseconds - Date.now();
    if (remaining <= 0) {
      setExpired(true);
      return;
    }
    const timer = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [expired]);
  useEffect(() => {
    if (value !== null) known.set(name, value);
    else if (expired) known.delete(name);
  }, [name, value, expired]);
  if (value !== null) return value;
  return expired ? null : ((known.get(name) as T | undefined) ?? null);
}
