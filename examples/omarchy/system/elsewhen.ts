/**
 * Omarchy World Clock (`elsewhen`) data model & persistence: reads and writes
 * `~/.config/omarchy/shell.json` (`omarchy.elsewhen` bar module entry), formats
 * live times/dates/daylight phases via Intl.DateTimeFormat, and searches cities
 * & IANA timezones without spawning helper processes.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { useEffect } from "react";
import { createProcessStore, pad2 } from "./store.js";

export interface CitySpec {
  name: string;
  zone: string;
}

export type DaylightPhase = "dawn" | "day" | "dusk" | "night";

export interface CityClock {
  city: CitySpec;
  time: string;
  meridiem: string;
  dateLabel: string;
  dayDeltaLabel: string;
  offsetMinutes: number;
  relativeLabel: string;
  utcLabel: string;
  abbr: string;
  hour: number;
  minute: number;
  phase: DaylightPhase;
  /** 0..1 fraction of the local 24h day. */
  progress: number;
}

export interface ElsewhenState {
  cities: readonly CitySpec[];
  hour24: boolean;
  offsetMode: "home" | "utc";
  homeZone: string;
  homeCity: string;
}

export interface CitySearchHit {
  name: string;
  zone: string;
  region: string;
  utcLabel: string;
  currentTime: string;
}

const configHome = () => process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const shellJsonPath = () => join(configHome(), "omarchy/shell.json");

const defaultCities: readonly CitySpec[] = [
  { name: "Los Angeles", zone: "America/Los_Angeles" },
  { name: "Paris", zone: "Europe/Paris" },
  { name: "Tokyo", zone: "Asia/Tokyo" },
];

const popularCities: readonly { name: string; zone: string; region: string }[] = [
  { name: "San Francisco", zone: "America/Los_Angeles", region: "California, US" },
  { name: "Los Angeles", zone: "America/Los_Angeles", region: "California, US" },
  { name: "Seattle", zone: "America/Los_Angeles", region: "Washington, US" },
  { name: "Denver", zone: "America/Denver", region: "Colorado, US" },
  { name: "Austin", zone: "America/Chicago", region: "Texas, US" },
  { name: "Chicago", zone: "America/Chicago", region: "Illinois, US" },
  { name: "New York", zone: "America/New_York", region: "New York, US" },
  { name: "Boston", zone: "America/New_York", region: "Massachusetts, US" },
  { name: "Miami", zone: "America/New_York", region: "Florida, US" },
  { name: "Toronto", zone: "America/Toronto", region: "Canada" },
  { name: "Vancouver", zone: "America/Vancouver", region: "Canada" },
  { name: "Mexico City", zone: "America/Mexico_City", region: "Mexico" },
  { name: "Sao Paulo", zone: "America/Sao_Paulo", region: "Brazil" },
  { name: "Buenos Aires", zone: "America/Argentina/Buenos_Aires", region: "Argentina" },
  { name: "London", zone: "Europe/London", region: "United Kingdom" },
  { name: "Dublin", zone: "Europe/Dublin", region: "Ireland" },
  { name: "Lisbon", zone: "Europe/Lisbon", region: "Portugal" },
  { name: "Paris", zone: "Europe/Paris", region: "France" },
  { name: "Amsterdam", zone: "Europe/Amsterdam", region: "Netherlands" },
  { name: "Berlin", zone: "Europe/Berlin", region: "Germany" },
  { name: "Zurich", zone: "Europe/Zurich", region: "Switzerland" },
  { name: "Madrid", zone: "Europe/Madrid", region: "Spain" },
  { name: "Rome", zone: "Europe/Rome", region: "Italy" },
  { name: "Stockholm", zone: "Europe/Stockholm", region: "Sweden" },
  { name: "Copenhagen", zone: "Europe/Copenhagen", region: "Denmark" },
  { name: "Warsaw", zone: "Europe/Warsaw", region: "Poland" },
  { name: "Athens", zone: "Europe/Athens", region: "Greece" },
  { name: "Istanbul", zone: "Europe/Istanbul", region: "Turkey" },
  { name: "Cairo", zone: "Africa/Cairo", region: "Egypt" },
  { name: "Johannesburg", zone: "Africa/Johannesburg", region: "South Africa" },
  { name: "Dubai", zone: "Asia/Dubai", region: "United Arab Emirates" },
  { name: "Tel Aviv", zone: "Asia/Jerusalem", region: "Israel" },
  { name: "Mumbai", zone: "Asia/Kolkata", region: "India" },
  { name: "Bengaluru", zone: "Asia/Kolkata", region: "India" },
  { name: "Bangkok", zone: "Asia/Bangkok", region: "Thailand" },
  { name: "Singapore", zone: "Asia/Singapore", region: "Singapore" },
  { name: "Hong Kong", zone: "Asia/Hong_Kong", region: "China" },
  { name: "Shanghai", zone: "Asia/Shanghai", region: "China" },
  { name: "Taipei", zone: "Asia/Taipei", region: "Taiwan" },
  { name: "Seoul", zone: "Asia/Seoul", region: "South Korea" },
  { name: "Tokyo", zone: "Asia/Tokyo", region: "Japan" },
  { name: "Sydney", zone: "Australia/Sydney", region: "Australia" },
  { name: "Melbourne", zone: "Australia/Melbourne", region: "Australia" },
  { name: "Auckland", zone: "Pacific/Auckland", region: "New Zealand" },
  { name: "Honolulu", zone: "Pacific/Honolulu", region: "Hawaii, US" },
  { name: "UTC", zone: "UTC", region: "Coordinated Universal Time" },
];

const validZones = (() => {
  try {
    return new Set(Intl.supportedValuesOf("timeZone"));
  } catch {
    return new Set<string>(popularCities.map((c) => c.zone));
  }
})();

export function isValidTimeZone(zone: string): boolean {
  if (!zone) return false;
  if (zone === "UTC" || validZones.has(zone)) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function cityLabelFromZone(zone: string): string {
  const leaf = zone.split("/").pop() ?? zone;
  return leaf.replace(/_/g, " ");
}

function uses24HourLocale(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).formatToParts(new Date(Date.UTC(2026, 0, 1, 14, 0)));
    return !parts.some((p) => p.type === "dayPeriod");
  } catch {
    return true;
  }
}

interface ShellBarEntry {
  id?: string;
  cities?: unknown;
  hour24?: unknown;
  offsetMode?: unknown;
  [key: string]: unknown;
}

function findModuleEntry(doc: Record<string, unknown>): ShellBarEntry | null {
  const bar = doc.bar as Record<string, unknown> | undefined;
  const layout = bar?.layout as Record<string, unknown> | undefined;
  if (!layout || typeof layout !== "object") return null;
  for (const key of Object.keys(layout)) {
    const arr = layout[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (item && typeof item === "object" && (item as ShellBarEntry).id === "omarchy.elsewhen") {
        return item as ShellBarEntry;
      }
    }
  }
  return null;
}

function readShellJson(): Record<string, unknown> | null {
  try {
    const raw = readFileSync(shellJsonPath(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function loadState(): ElsewhenState {
  const doc = readShellJson();
  const entry = doc ? findModuleEntry(doc) : null;
  const parsedCities: CitySpec[] = [];
  if (entry && Array.isArray(entry.cities)) {
    for (const raw of entry.cities) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as { name?: unknown; zone?: unknown };
      const zone = typeof obj.zone === "string" ? obj.zone.trim() : "";
      if (!isValidTimeZone(zone)) continue;
      const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : cityLabelFromZone(zone);
      parsedCities.push({ name, zone });
    }
  }
  const homeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const hour24 = typeof entry?.hour24 === "boolean" ? entry.hour24 : uses24HourLocale();
  const offsetMode = entry?.offsetMode === "utc" ? "utc" : "home";
  return {
    cities: parsedCities.length > 0 ? parsedCities : defaultCities,
    hour24,
    offsetMode,
    homeZone,
    homeCity: cityLabelFromZone(homeZone),
  };
}

function persistModulePatch(patch: Partial<{ cities: readonly CitySpec[]; hour24: boolean; offsetMode: "home" | "utc" }>): void {
  const path = shellJsonPath();
  const doc = readShellJson() ?? { version: 1 };
  const bar = ((doc.bar as Record<string, unknown> | undefined) ??= {});
  const layout = ((bar.layout as Record<string, unknown> | undefined) ??= {});
  let entry = findModuleEntry(doc);
  if (!entry) {
    const centerEnd = Array.isArray(layout.centerEnd) ? (layout.centerEnd as ShellBarEntry[]) : (layout.centerEnd = [] as ShellBarEntry[]);
    entry = { id: "omarchy.elsewhen" };
    centerEnd.unshift(entry);
  }
  if (patch.cities !== undefined) {
    entry.cities = patch.cities.map((c) => ({ name: c.name, zone: c.zone }));
  }
  if (patch.hour24 !== undefined) entry.hour24 = patch.hour24;
  if (patch.offsetMode !== undefined) entry.offsetMode = patch.offsetMode;

  try {
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.tmp-${process.pid}`;
    writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    renameSync(temp, path);
  } catch {
    // Ignore read-only config directories.
  }
}

const elsewhenStore = createProcessStore<ElsewhenState>("omarchyElsewhen", loadState());

const watcherState = {
  users: 0,
  watcher: null as FSWatcher | null,
  debounce: null as ReturnType<typeof setTimeout> | null,
};

function scheduleReload(): void {
  if (watcherState.debounce) clearTimeout(watcherState.debounce);
  watcherState.debounce = setTimeout(() => {
    watcherState.debounce = null;
    elsewhenStore.set(loadState());
  }, 150);
}

function attachWatcher(): () => void {
  watcherState.users++;
  if (watcherState.users === 1) {
    const dir = dirname(shellJsonPath());
    if (existsSync(dir)) {
      try {
        watcherState.watcher = watch(dir, (_event, file) => {
          if (!file || file === "shell.json") scheduleReload();
        });
        watcherState.watcher.on("error", () => undefined);
      } catch {
        // Ignore unwatched directory.
      }
    }
    elsewhenStore.set(loadState());
  }
  return () => {
    watcherState.users--;
    if (watcherState.users > 0) return;
    if (watcherState.debounce) {
      clearTimeout(watcherState.debounce);
      watcherState.debounce = null;
    }
    watcherState.watcher?.close();
    watcherState.watcher = null;
  };
}

/** Reactive world clock cities & display options; watches disk only while ACTIVE. */
export function useElsewhen(active = true): ElsewhenState {
  useEffect(() => (active ? attachWatcher() : undefined), [active]);
  return elsewhenStore.useStore();
}

export function toggleHour24(): void {
  const next = !elsewhenStore.get().hour24;
  elsewhenStore.update({ hour24: next });
  persistModulePatch({ hour24: next });
}

export function toggleOffsetMode(): void {
  const next = elsewhenStore.get().offsetMode === "utc" ? "home" : "utc";
  elsewhenStore.update({ offsetMode: next });
  persistModulePatch({ offsetMode: next });
}

export function addElsewhenCity(city: CitySpec): void {
  const state = elsewhenStore.get();
  if (!isValidTimeZone(city.zone)) return;
  const dup = state.cities.some((c) => c.zone === city.zone && c.name.toLowerCase() === city.name.toLowerCase());
  if (dup) return;
  const next = [...state.cities, { name: city.name.trim() || cityLabelFromZone(city.zone), zone: city.zone }];
  elsewhenStore.update({ cities: next });
  persistModulePatch({ cities: next });
}

export function removeElsewhenCity(index: number): void {
  const state = elsewhenStore.get();
  if (state.cities.length <= 1 || index < 0 || index >= state.cities.length) return;
  const next = state.cities.filter((_, i) => i !== index);
  elsewhenStore.update({ cities: next });
  persistModulePatch({ cities: next });
}

const formatterCache = new Map<string, { parts: Intl.DateTimeFormat; offset: Intl.DateTimeFormat }>();

function zoneFormatters(zone: string): { parts: Intl.DateTimeFormat; offset: Intl.DateTimeFormat } {
  let cached = formatterCache.get(zone);
  if (!cached) {
    cached = {
      parts: new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        year: "numeric",
        month: "short",
        day: "numeric",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZoneName: "short",
      }),
      offset: new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        timeZoneName: "shortOffset",
      }),
    };
    formatterCache.set(zone, cached);
  }
  return cached;
}

const monthIndex: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

function parseGmtOffsetMinutes(label: string): number {
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(label);
  if (!match) return 0;
  const mins = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "-" ? -mins : mins;
}

export function formatUtcOffset(minutes: number): string {
  const rounded = Math.round(minutes);
  if (rounded === 0) return "UTC";
  const sign = rounded < 0 ? "-" : "+";
  const abs = Math.abs(rounded);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${pad2(mins)}`;
}

export function formatRelativeOffset(zoneMinutes: number, homeMinutes: number): string {
  const diff = Math.round(zoneMinutes - homeMinutes);
  if (diff === 0) return "Same time";
  const sign = diff < 0 ? "-" : "+";
  const abs = Math.abs(diff);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) return `${sign}${hours}h`;
  return hours === 0 ? `${sign}${mins}m` : `${sign}${hours}:${pad2(mins)}h`;
}

export function formatScrubDelta(scrubMinutes: number): string {
  const total = Math.round(scrubMinutes);
  if (total === 0) return "";
  const sign = total > 0 ? "+" : "-";
  const abs = Math.abs(total);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  const span = hours > 0 && mins > 0 ? `${hours}h ${mins}m` : hours > 0 ? `${hours}h` : `${mins}m`;
  return `${sign}${span} · Esc for now`;
}

function extractZoneFields(zone: string, date: Date) {
  const { parts, offset } = zoneFormatters(zone);
  let year = date.getUTCFullYear();
  let month = "Jan";
  let day = 1;
  let weekday = "Mon";
  let hour = 0;
  let minute = 0;
  let abbr = zone;
  for (const part of parts.formatToParts(date)) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "weekday") weekday = part.value;
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "timeZoneName") abbr = part.value;
  }
  const offsetPart = offset.formatToParts(date).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const offsetMinutes = parseGmtOffsetMinutes(offsetPart);
  return { year, month, day, weekday, hour, minute, abbr, offsetMinutes };
}

function phaseForHour(hour: number): DaylightPhase {
  if (hour < 6 || hour >= 20) return "night";
  if (hour < 8) return "dawn";
  if (hour < 17) return "day";
  return "dusk";
}

/** Computes live formatted clock, date, day delta, offsets, and daylight phase for CITY at NOWMS. */
export function cityClock(city: CitySpec, nowMs: number, hour24: boolean): CityClock {
  const instant = new Date(nowMs);
  const info = extractZoneFields(city.zone, instant);
  const homeOffsetMinutes = -instant.getTimezoneOffset();

  const cityUtcDay = Date.UTC(info.year, monthIndex[info.month] ?? 0, info.day);
  const homeUtcDay = Date.UTC(instant.getFullYear(), instant.getMonth(), instant.getDate());
  const dayDelta = Math.round((cityUtcDay - homeUtcDay) / 86_400_000);
  const dayDeltaLabel =
    dayDelta === 0
      ? ""
      : dayDelta === 1
        ? "Tomorrow"
        : dayDelta === -1
          ? "Yesterday"
          : dayDelta > 0
            ? `+${dayDelta}d`
            : `${dayDelta}d`;

  const displayHour = hour24 ? pad2(info.hour) : String(info.hour % 12 || 12);
  const time = `${displayHour}:${pad2(info.minute)}`;
  const meridiem = hour24 ? "" : info.hour < 12 ? "AM" : "PM";

  return {
    city,
    time,
    meridiem,
    dateLabel: `${info.weekday} ${info.month} ${info.day}`,
    dayDeltaLabel,
    offsetMinutes: info.offsetMinutes,
    relativeLabel: formatRelativeOffset(info.offsetMinutes, homeOffsetMinutes),
    utcLabel: formatUtcOffset(info.offsetMinutes),
    abbr: info.abbr,
    hour: info.hour,
    minute: info.minute,
    phase: phaseForHour(info.hour),
    progress: (info.hour * 60 + info.minute) / 1440,
  };
}

/** Searches curated cities + all IANA timezones, excluding duplicates already in EXISTING. */
export function searchElsewhenCities(query: string, existing: readonly CitySpec[], hour24: boolean, nowMs: number): CitySearchHit[] {
  const q = query.trim().toLowerCase();
  const seen = new Set(existing.map((c) => `${c.zone}|${c.name.toLowerCase()}`));
  const results: CitySearchHit[] = [];
  const addedKeys = new Set<string>();

  const pushHit = (name: string, zone: string, region: string) => {
    if (!isValidTimeZone(zone)) return;
    const key = `${zone}|${name.toLowerCase()}`;
    if (seen.has(key) || addedKeys.has(key)) return;
    addedKeys.add(key);
    const clock = cityClock({ name, zone }, nowMs, hour24);
    results.push({
      name,
      zone,
      region,
      utcLabel: clock.utcLabel,
      currentTime: clock.meridiem ? `${clock.time} ${clock.meridiem}` : clock.time,
    });
  };

  for (const city of popularCities) {
    if (!q || city.name.toLowerCase().includes(q) || city.zone.toLowerCase().includes(q) || city.region.toLowerCase().includes(q)) {
      pushHit(city.name, city.zone, city.region);
      if (results.length >= 10) return results;
    }
  }

  for (const zone of validZones) {
    const label = cityLabelFromZone(zone);
    if (!q || label.toLowerCase().includes(q) || zone.toLowerCase().includes(q)) {
      const region = zone.includes("/") ? zone.slice(0, zone.lastIndexOf("/")).replace(/\//g, " / ").replace(/_/g, " ") : "IANA";
      pushHit(label, zone, region);
      if (results.length >= 12) return results;
    }
  }

  return results;
}
