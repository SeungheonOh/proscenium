/**
 * How busy the machine is: processor load, memory in use, how full the disk
 * is and what the network carries, from /proc and the file system. Nothing
 * announces these, so they are read every couple of seconds, and only while
 * something shows them.
 */

import { readFileSync, statfsSync } from "node:fs";
import { useSyncExternalStore } from "react";
import { Source } from "../../lib/system/source.js";

export interface Usage {
  /** Processor time spent working since the last reading, 0..100 across all cores. */
  cpu: number;
  /** Memory in use and installed, in GiB to one decimal. */
  memoryUsed: number;
  memoryTotal: number;
  /** The disk the system is on: what is used of it and its size, in GiB. Zero where it cannot be read. */
  diskUsed: number;
  diskTotal: number;
  /** Bytes a second received and sent since the last reading, over every interface but the loopback. */
  down: number;
  up: number;
}

/** Jiffies the processors have spent in all, and idle. */
function cpuTimes(): { total: number; idle: number } | null {
  try {
    const values = readFileSync("/proc/stat", "utf8").split("\n")[0]!.trim().split(/\s+/).slice(1).map(Number);
    // user nice system idle iowait irq softirq steal: waiting on I/O is idle time.
    return { total: values.slice(0, 8).reduce((sum, value) => sum + value, 0), idle: values[3]! + values[4]! };
  } catch {
    return null;
  }
}

function memory(): { used: number; total: number } {
  try {
    const info = readFileSync("/proc/meminfo", "utf8");
    const kib = (key: string) => Number(info.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"))?.[1] ?? 0);
    const gib = (value: number) => Math.round((value / 1024 / 1024) * 10) / 10;
    return { used: gib(kib("MemTotal") - kib("MemAvailable")), total: gib(kib("MemTotal")) };
  } catch {
    return { used: 0, total: 0 };
  }
}

function disk(): { used: number; total: number } {
  try {
    const at = statfsSync("/");
    const gib = (blocks: number) => Math.round((blocks * at.bsize) / 1024 ** 3);
    // What is free to the user, as df counts it: blocks kept for root are neither used nor free.
    return { used: gib(at.blocks - at.bfree), total: gib(at.blocks - at.bfree + at.bavail) };
  } catch {
    return { used: 0, total: 0 };
  }
}

/** Bytes received and sent so far, over every interface but the loopback. */
function traffic(): { down: number; up: number } | null {
  try {
    let down = 0;
    let up = 0;
    for (const line of readFileSync("/proc/net/dev", "utf8").split("\n").slice(2)) {
      const [name, counts] = line.split(":");
      if (!counts || name!.trim() === "lo") continue;
      const values = counts.trim().split(/\s+/).map(Number);
      down += values[0] ?? 0;
      up += values[8] ?? 0;
    }
    return { down, up };
  } catch {
    return null;
  }
}

const seconds = 2;

const usage = new Source<Usage | null>(null, (source) => {
  let before = cpuTimes();
  let carried = traffic();
  let carriedAt = performance.now();
  const read = () => {
    const now = cpuTimes();
    const span = now && before ? now.total - before.total : 0;
    const cpu = now && before && span > 0 ? Math.round(100 * (1 - (now.idle - before.idle) / span)) : 0;
    before = now;
    const { used, total } = memory();
    const carries = traffic();
    const at = performance.now();
    const elapsed = Math.max(0.001, (at - carriedAt) / 1000);
    const rate = (now: number, then: number) => Math.max(0, Math.round((now - then) / elapsed));
    const down = carries && carried ? rate(carries.down, carried.down) : 0;
    const up = carries && carried ? rate(carries.up, carried.up) : 0;
    carried = carries;
    carriedAt = at;
    const held = disk();
    source.set({ cpu, memoryUsed: used, memoryTotal: total, diskUsed: held.used, diskTotal: held.total, down, up });
  };
  // The first reading needs a moment of history to measure load over.
  const first = setTimeout(read, 250);
  const timer = setInterval(read, seconds * 1000);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
    source.value = null;
  };
});

const noop = () => () => {};

/** Processor and memory use, measured while active and subscribed; null until the first reading. */
export function useUsage(active = true): Usage | null {
  return useSyncExternalStore(active ? usage.subscribe : noop, active ? usage.read : () => null);
}
