import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { useSyncExternalStore } from "react";
import { debounced, follow, run, Source } from "./source.js";

export interface PowerProfileInfo {
  /** "power-saver", "balanced" or "performance". */
  current: string;
  available: string[];
}

async function readPowerProfile(): Promise<PowerProfileInfo | null> {
  const [current, list] = await Promise.all([
    run("powerprofilesctl", ["get"]),
    run("powerprofilesctl", ["list"]),
  ]);
  if (!current) return null;
  const available = [...(list ?? "").matchAll(/^[* ] ([\w-]+):/gm)].map((match) => match[1]!);
  return {
    current: current.trim(),
    available: available.length > 0 ? available.reverse() : [current.trim()],
  };
}

const idleSubscribe = () => () => {};

const powerProfile = new Source<PowerProfileInfo | null>(null, (source) => {
  const refresh = debounced(() => void readPowerProfile().then((value) => source.set(value)), 80);
  refresh();
  // Changes made elsewhere (a power button, the daemon on low battery) arrive as property signals.
  const stop = follow(
    "gdbus",
    ["monitor", "--system", "--dest", "org.freedesktop.UPower.PowerProfiles"],
    (line) => {
      if (line.includes("ActiveProfile")) refresh();
    },
  );
  return () => {
    refresh.cancel();
    stop();
  };
});

/** The active power profile, from power-profiles-daemon; null without it. */
export function usePowerProfile(active = true): PowerProfileInfo | null {
  return useSyncExternalStore(active ? powerProfile.subscribe : idleSubscribe, powerProfile.read);
}

export function setPowerProfile(name: string): void {
  if (powerProfile.value) powerProfile.set({ ...powerProfile.value, current: name });
  void run("powerprofilesctl", ["set", name])
    .then(() => readPowerProfile())
    .then((value) => powerProfile.set(value));
}

/**
 * What a battery panel shows beyond the charge, from Omarchy's own
 * omarchy-battery-status where it is installed: size, health, the rate, the
 * time left or to full, and the charge limit; each a string with its unit, as
 * the tool prints it ("70Wh", "13.1W", "75-80%"). Without the tool, what the
 * kernel says of the first battery.
 */
export interface BatteryReport {
  percentage?: string;
  state?: string;
  rate?: string;
  size?: string;
  time?: string;
  health?: string;
  cycles?: string;
  /** The charge it is held at while a limit is on, "75-80%". */
  threshold?: string;
  /** "1" where the charge limit can be set. */
  limit_supported?: string;
  /** "on", "off" or "once" (topping up to 100% this once). */
  limit_state?: string;
  limit_end?: string;
  limit_mode?: string;
}

/** The first battery's directory under /sys/class/power_supply, by its type: not every battery is called BAT0. */
export function batteryDirectory(): string | null {
  try {
    const root = "/sys/class/power_supply";
    const name = readdirSync(root).find((entry) => {
      try {
        if (readFileSync(`${root}/${entry}/type`, "utf8").trim() !== "Battery") return false;
        return !existsSync(`${root}/${entry}/scope`) || readFileSync(`${root}/${entry}/scope`, "utf8").trim() !== "Device";
      } catch {
        return false;
      }
    });
    return name ? `${root}/${name}` : null;
  } catch {
    return null;
  }
}

function kernelReport(): BatteryReport {
  const directory = batteryDirectory();
  if (!directory) return {};
  const number = (key: string) => {
    try {
      return Number(readFileSync(`${directory}/${key}`, "utf8").trim());
    } catch {
      return NaN;
    }
  };
  const full = number("energy_full");
  const design = number("energy_full_design");
  const report: BatteryReport = {};
  if (full > 0) report.size = `${Math.round(full / 1e6)}Wh`;
  if (full > 0 && design > 0) report.health = `${Math.min(100, Math.round((full / design) * 100))}%`;
  return report;
}

async function readReport(): Promise<BatteryReport> {
  const raw = await run("omarchy-battery-status", ["--shell"]);
  if (!raw) return kernelReport();
  const report: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0) report[line.slice(0, tab)] = line.slice(tab + 1).trim();
  }
  return report as BatteryReport;
}

/** How often the report is read again while shown: the rate and the time left move slowly. */
const reportSeconds = 5;

const report = new Source<BatteryReport | null>(null, (source) => {
  const read = () => void readReport().then((value) => source.set(value));
  read();
  const timer = setInterval(read, reportSeconds * 1000);
  return () => clearInterval(timer);
});

/** The battery's report, read now and every few seconds while shown; null until read. */
export function useBatteryReport(active = true): BatteryReport | null {
  // Read once even while inactive, so a panel built hidden is laid out with what it will show.
  return useSyncExternalStore(active || report.value === null ? report.subscribe : idle, report.read);
}

/** Subscribes to nothing: the report is not read while nothing ACTIVE shows it. */
const idle = () => () => {};

/** Turns the charge limit on, off, or lifts it once to charge to 100% (Omarchy's omarchy-battery-limit); whether it took. */
export async function setChargeLimit(mode: "on" | "off" | "once"): Promise<boolean> {
  if (report.value) report.set({ ...report.value, limit_state: mode });
  const done = (await run("omarchy-battery-limit", [mode])) !== null;
  report.set(await readReport());
  return done;
}

/**
 * Sets the power profile the way Omarchy's power panel does: through
 * omarchy-powerprofiles-set, which also remembers it for the power source in
 * use (on battery or plugged in), so it comes back the next time; through
 * powerprofilesctl where that is not installed.
 */
export function choosePowerProfile(name: string): void {
  if (powerProfile.value) powerProfile.set({ ...powerProfile.value, current: name });
  void run("omarchy-powerprofiles-set", ["autodetect", name])
    .then((done) => (done === null ? run("powerprofilesctl", ["set", name]) : done))
    .then(() => readPowerProfile())
    .then((value) => powerProfile.set(value));
}

/** One hour of the battery's last day, as Omarchy's battery service records it: level %, seconds plugged in and with the screen on. */
export interface BatteryHour {
  start: number;
  /** The level at the end of the hour, or between two that were read (`measured` false); -1 with nothing either side. */
  level: number;
  measured: boolean;
  plugged: number;
  screen: number;
  /** The change in level over the hour. */
  change: number;
}

export interface BatteryHistory {
  hours: BatteryHour[];
  /** Seconds of screen-on time, and percent of the battery used, over the day. */
  screen: number;
  used: number;
}

/**
 * The last 24 hours of the battery, from the record Omarchy's own battery
 * service keeps (omarchy/battery/usage.json in the state directory), hour by
 * hour, the gaps between readings filled in straight: Omarchy's usageChart.
 */
export function readBatteryHistory(now = Date.now()): BatteryHistory {
  let tallies: Record<string, { level?: number; plugged?: number; screen?: number; used?: number }> = {};
  for (const state of [process.env.XDG_STATE_HOME, `${homedir()}/.local/state`]) {
    if (!state) continue;
    try {
      tallies = JSON.parse(readFileSync(`${state}/omarchy/battery/usage.json`, "utf8"));
      break;
    } catch {
      continue;
    }
  }
  const seconds = Math.floor(now / 1000);
  const current = seconds - (seconds % 3600);
  const hours: BatteryHour[] = [];
  for (let back = 23; back >= 0; back--) {
    const start = current - back * 3600;
    const hour = tallies[String(start)] ?? {};
    hours.push({
      start,
      level: typeof hour.level === "number" ? hour.level : -1,
      measured: typeof hour.level === "number",
      plugged: Math.min(3600, hour.plugged ?? 0),
      screen: Math.min(3600, hour.screen ?? 0),
      change: 0,
    });
  }
  let before = -1;
  hours.forEach((hour, index) => {
    if (!hour.measured) return;
    for (let gap = before + 1; before >= 0 && gap < index; gap++) {
      hours[gap]!.level = hours[before]!.level + ((hour.level - hours[before]!.level) * (gap - before)) / (index - before);
    }
    before = index;
  });
  let screen = 0;
  let used = 0;
  hours.forEach((hour, index) => {
    screen += hour.screen;
    used += tallies[String(hour.start)]?.used ?? 0;
    const previous = hours[index - 1];
    if (previous && previous.level >= 0 && hour.level >= 0) hour.change = hour.level - previous.level;
  });
  return { hours, screen, used };
}
