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
 * A Source called NAME, started from what the last one of that name held.
 * SETTLE takes out of a kept value what was only under way when it was held
 * (a scan, a connection being made), which a reload ends.
 */
export function keptSource<T>(
  name: string,
  initial: T,
  feed: (source: Source<T>) => () => void,
  settle: (value: T) => T = (value) => value,
): Source<T> {
  if (known.has(name)) known.set(name, settle(known.get(name) as T));
  return new KeptSource(name, initial, feed);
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
  const [, expire] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => expire(true), Math.max(0, loaded + graceMilliseconds - Date.now()));
    return () => clearTimeout(timer);
  }, []);
  if (value !== null) {
    known.set(name, value);
    return value;
  }
  if (Date.now() - loaded < graceMilliseconds) return (known.get(name) as T | undefined) ?? null;
  known.delete(name);
  return null;
}
