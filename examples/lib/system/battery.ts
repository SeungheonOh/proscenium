import { readdirSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { useSyncExternalStore } from "react";
import { debounced, follow, Source } from "./source.js";

export interface BatteryInfo {
  /** Charge, 0..100. */
  percent: number;
  charging: boolean;
  full: boolean;
  /** On external power, whether or not it is charging. */
  pluggedIn: boolean;
  /** Minutes until empty while discharging, or until full while charging; null if unknown. */
  minutes: number | null;
  /** Current draw or charge rate in watts, when the battery reports it. */
  watts: number | null;
}

const root = "/sys/class/power_supply";
/** What is read of each supply, and of the battery. */
const supplyKeys = ["type", "scope", "online"];
const batteryKeys = ["status", "capacity", "energy_now", "charge_now", "energy_full", "charge_full", "power_now", "current_now"];

/** The battery's state from FILE, the trimmed contents of a file under /sys/class/power_supply (null if unreadable). */
function batteryFrom(entries: string[], file: (path: string) => string | null): BatteryInfo | null {
  // By its type: not every battery is called BAT0 (a Snapdragon laptop's is qcom-battmgr-bat). A
  // mouse's or a headset's says it powers a device (scope), not the machine.
  const name = entries.find((entry) => {
    const type = file(`${entry}/type`);
    if (type === null) return entry.startsWith("BAT");
    return type === "Battery" && file(`${entry}/scope`) !== "Device";
  });
  if (!name) return null;
  const field = (key: string) => file(`${name}/${key}`);
  const number = (key: string) => {
    const value = Number(field(key));
    return Number.isFinite(value) ? value : null;
  };
  const status = field("status");
  const now = number("energy_now") ?? number("charge_now");
  const full = number("energy_full") ?? number("charge_full");
  const rate = number("power_now") ?? number("current_now");
  const charging = status === "Charging";
  const adapter = entries.find((entry) => file(`${entry}/type`) === "Mains");
  const online = adapter ? file(`${adapter}/online`) === "1" : status !== "Discharging";
  const minutes =
    rate && rate > 0 && now !== null && full !== null
      ? Math.round((60 * (charging ? full - now : now)) / rate)
      : null;
  return {
    percent: Number(field("capacity") ?? 0),
    charging,
    full: status === "Full",
    pluggedIn: online,
    minutes,
    watts: rate && number("power_now") !== null ? Math.round(rate / 1e5) / 10 : null,
  };
}

/** The files batteryFrom may read, for ENTRIES. */
function paths(entries: string[]): string[] {
  return entries.flatMap((entry) => [...supplyKeys, ...batteryKeys].map((key) => `${entry}/${key}`));
}

/** Read once at load, so the first frame already shows the battery. */
function readBatteryNow(): BatteryInfo | null {
  try {
    const entries = readdirSync(root);
    const files = new Map<string, string | null>();
    for (const path of paths(entries)) {
      try {
        files.set(path, readFileSync(`${root}/${path}`, "utf8").trim());
      } catch {
        files.set(path, null);
      }
    }
    return batteryFrom(entries, (path) => files.get(path) ?? null);
  } catch {
    return null;
  }
}

let cachedBatteryDirs: { count: number; dirs: string[] } | null = null;

/** Read again on each change, off the director's loop: reads only discovered battery & mains supplies. */
async function readBattery(): Promise<BatteryInfo | null> {
  try {
    const entries = await readdir(root);
    let dirs = cachedBatteryDirs?.count === entries.length ? cachedBatteryDirs.dirs : null;
    if (!dirs) {
      const types = await Promise.all(
        entries.map((entry) =>
          Promise.all([
            readFile(`${root}/${entry}/type`, "utf8").then((t) => t.trim(), () => null),
            readFile(`${root}/${entry}/scope`, "utf8").then((t) => t.trim(), () => null),
          ]),
        ),
      );
      dirs = entries.filter((entry, i) => {
        const [type, scope] = types[i]!;
        return (type === "Battery" && scope !== "Device") || (type === null && entry.startsWith("BAT")) || type === "Mains";
      });
      cachedBatteryDirs = { count: entries.length, dirs };
    }
    const list = paths(dirs);
    const read = await Promise.all(list.map((path) => readFile(`${root}/${path}`, "utf8").then((text) => text.trim(), () => null)));
    const files = new Map(list.map((path, index) => [path, read[index]!]));
    const parsed = batteryFrom(dirs, (path) => files.get(path) ?? null);
    if (!parsed) cachedBatteryDirs = null;
    return parsed;
  } catch {
    cachedBatteryDirs = null;
    return null;
  }
}

const battery = new Source(readBatteryNow(), (source) => {
  // Readings land in the order they were asked for, so a slow one never overwrites a newer one.
  let asked = 0;
  const reread = () => {
    const ask = ++asked;
    void readBattery().then((value) => ask === asked && source.set(value));
  };
  const refresh = debounced(reread, 200);
  reread();
  // UPower reports charge and power changes; without it, read the battery every few minutes.
  let fallback: NodeJS.Timeout | undefined;
  const stop = follow("upower", ["--monitor"], refresh, () => {
    fallback = setInterval(refresh, 300_000);
  });
  return () => {
    refresh.cancel();
    stop();
    clearInterval(fallback);
  };
});

/** The first battery's state; null without a battery. */
export function useBattery(): BatteryInfo | null {
  return useSyncExternalStore(battery.subscribe, battery.read);
}

const readHasBattery = () => battery.read() !== null;

/** Whether the system has a battery, without re-rendering on watt/percentage updates. */
export function useHasBattery(): boolean {
  return useSyncExternalStore(battery.subscribe, readHasBattery);
}
