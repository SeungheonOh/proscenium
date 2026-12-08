/**
 * Omarchy Weather data reader & actions: mirrors Omarchy's weather plugin
 * using `~/.local/state/omarchy/settings/weather.json`, `geo.omarchy.org`
 * IP auto-detection, Open-Meteo current + 3-day forecast, and geocoding search.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { useEffect } from "react";
import { hasCommand, omarchyPath } from "../launcher/omarchy.js";
import { isDisplayAwake, onDisplayWake } from "./displays.js";
import { notify } from "./notifications.js";
import { createProcessStore } from "./store.js";

export interface WeatherLocation {
  name: string;
  latitude: number | null;
  longitude: number | null;
  country: string;
}

export interface WeatherCurrent {
  tempC: number;
  feelsLikeC: number;
  windKmph: number;
  humidity: number;
  weatherCode: number;
  isDay: boolean;
  icon: string;
  condition: string;
}

export interface WeatherForecastDay {
  date: string;
  dayName: string;
  maxC: number;
  minC: number;
  weatherCode: number;
  icon: string;
}

export interface WeatherSuggestion {
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  country: string;
}

export interface WeatherSnapshot {
  configured: WeatherLocation;
  detected: WeatherLocation;
  locationLabel: string;
  isAuto: boolean;
  imperial: boolean;
  current: WeatherCurrent | null;
  forecast: readonly WeatherForecastDay[];
  loading: boolean;
  error: string;
}

const stateHome = () => process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state");
const settingsDir = () => join(stateHome(), "omarchy/settings");
const weatherJsonPath = () => join(settingsDir(), "weather.json");
const weatherUnitPath = () => join(settingsDir(), "weather-unit");
const userAgent = "omarchy-shell (+https://github.com/omacom/omarchy)";
const refreshIntervalMs = 15 * 60 * 1000;
const geoTtlMs = 3 * 60 * 60 * 1000;

const emptyLocation: WeatherLocation = { name: "", latitude: null, longitude: null, country: "" };

function omarchyEnv(): NodeJS.ProcessEnv {
  if (!omarchyPath) return process.env;
  return { ...process.env, OMARCHY_PATH: omarchyPath, PATH: `${join(omarchyPath, "bin")}:${process.env.PATH ?? ""}` };
}

function countryCode(value: unknown): string {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "";
}

function parseLocation(raw: unknown): WeatherLocation {
  if (!raw || typeof raw !== "object") return emptyLocation;
  const data = raw as { name?: unknown; latitude?: unknown; longitude?: unknown; country?: unknown };
  const lat = Number(data.latitude);
  const lon = Number(data.longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return {
    name: typeof data.name === "string" ? data.name.trim() : "",
    latitude: hasCoords ? lat : null,
    longitude: hasCoords ? lon : null,
    country: countryCode(data.country),
  };
}

function readConfiguredLocation(): WeatherLocation {
  try {
    return parseLocation(JSON.parse(readFileSync(weatherJsonPath(), "utf8")));
  } catch {
    return emptyLocation;
  }
}

function readUnitOverride(): "imperial" | "metric" | null {
  try {
    const val = readFileSync(weatherUnitPath(), "utf8").trim().toLowerCase();
    if (val === "imperial" || val === "metric") return val;
  } catch {
    // Missing override file.
  }
  return null;
}

function writeUnitOverride(unit: "imperial" | "metric"): void {
  try {
    const path = weatherUnitPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${unit}\n`, "utf8");
  } catch {
    // Ignore read-only state dir.
  }
}

function isAuto(loc: WeatherLocation): boolean {
  return !loc.name && loc.latitude === null && loc.longitude === null;
}

function shouldUseImperial(override: "imperial" | "metric" | null, country: string): boolean {
  if (override === "imperial") return true;
  if (override === "metric") return false;
  const upper = country.trim().toUpperCase();
  if (upper === "US" || upper === "LR" || upper === "MM") return true;
  if (upper) return false;
  const locale = process.env.LC_ALL || process.env.LC_MEASUREMENT || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
  return /^[a-z]{2,3}[_-](US|LR|MM)($|[_.-])/i.test(locale) || /^my($|[_.-])/i.test(locale);
}

/** Maps Open-Meteo WMO code to Omarchy's Nerd Font weather glyphs & short description. */
export function weatherForCode(code: number, night: boolean): { icon: string; condition: string } {
  switch (code) {
    case 0:
      return { icon: night ? "\ue32b" : "\ue30d", condition: "Clear" };
    case 1:
    case 2:
      return { icon: night ? "\ue32e" : "\ue302", condition: "Partly cloudy" };
    case 3:
      return { icon: "\ue33d", condition: "Overcast" };
    case 45:
    case 48:
      return { icon: night ? "\ue346" : "\ue313", condition: "Fog" };
    case 51:
    case 53:
    case 55:
    case 56:
    case 57:
      return { icon: "\ue318", condition: "Drizzle" };
    case 61:
    case 63:
    case 65:
    case 66:
    case 67:
    case 80:
    case 81:
    case 82:
      return { icon: "\ue318", condition: "Rain" };
    case 71:
    case 73:
    case 75:
    case 77:
    case 85:
    case 86:
      return { icon: "\ue31a", condition: "Snow" };
    case 95:
    case 96:
    case 99:
      return { icon: "\ue31d", condition: "Thunderstorm" };
    default:
      return { icon: "\ue33d", condition: "Cloudy" };
  }
}

export function formatTemperatureValue(tempC: number, imperial: boolean): number {
  return Math.round(imperial ? (tempC * 9) / 5 + 32 : tempC);
}

export function formatTemperature(tempC: number, imperial: boolean): string {
  return `${formatTemperatureValue(tempC, imperial)}°${imperial ? "F" : "C"}`;
}

export function formatWindSpeed(kmph: number, imperial: boolean): string {
  return imperial ? `${Math.round(kmph * 0.621371)} mph` : `${Math.round(kmph)} km/h`;
}

function dayShortName(dateIso: string): string {
  const parsed = new Date(`${dateIso}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][parsed.getDay()] ?? dateIso;
}

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function makeSnapshot(partial: Partial<WeatherSnapshot>): WeatherSnapshot {
  const prev = weatherStore.get();
  const next = { ...prev, ...partial };
  const effective = isAuto(next.configured) && (next.detected.name || next.detected.latitude !== null) ? next.detected : next.configured;
  return {
    ...next,
    locationLabel: effective.name || "Local",
    isAuto: isAuto(next.configured),
    imperial: shouldUseImperial(readUnitOverride(), effective.country),
  };
}

const initialConfigured = readConfiguredLocation();
const weatherStore = createProcessStore<WeatherSnapshot>("omarchyWeather", {
  configured: initialConfigured,
  detected: emptyLocation,
  locationLabel: initialConfigured.name || "Local",
  isAuto: isAuto(initialConfigured),
  imperial: shouldUseImperial(readUnitOverride(), initialConfigured.country),
  current: null,
  forecast: [],
  loading: false,
  error: "",
});

const networkDisabledInTest = (): boolean =>
  Boolean(process.env.PROSCENIUM_TEST_SCRATCH) && process.env.OMARCHY_WEATHER_TEST !== "1";

async function fetchJson<T>(url: string, timeoutMs = 5000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface OpenMeteoForecastResponse {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    weather_code?: number;
    is_day?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
  };
}

interface OpenMeteoGeocodeResponse {
  results?: {
    name?: string;
    admin1?: string;
    country?: string;
    country_code?: string;
    latitude?: number;
    longitude?: number;
  }[];
}

let inFlightRefresh: Promise<void> | null = null;
let geoCachedAt = 0;
let lastWeatherFetchAt = 0;

export async function refreshWeather(): Promise<void> {
  if (networkDisabledInTest()) return;
  if (inFlightRefresh) return inFlightRefresh;

  const task = (async () => {
    const configured = readConfiguredLocation();
    weatherStore.set(makeSnapshot({ configured, loading: true, error: "" }));

    let target = configured;
    let detected = weatherStore.get().detected;

    if (isAuto(configured)) {
      const hasDetected = detected.latitude !== null && detected.longitude !== null;
      if (!hasDetected || Date.now() - geoCachedAt >= geoTtlMs) {
        const geo = await fetchJson<unknown>("https://geo.omarchy.org/", 4000);
        const parsed = parseLocation(geo);
        if (parsed.latitude !== null && parsed.longitude !== null) {
          detected = parsed;
          target = parsed;
          geoCachedAt = Date.now();
        } else if (hasDetected) {
          target = detected;
        }
      } else {
        target = detected;
      }
    } else if (configured.latitude === null && configured.name) {
      const hits = await searchWeatherLocations(configured.name, 1);
      if (hits[0]) {
        target = {
          name: configured.name,
          latitude: hits[0].latitude,
          longitude: hits[0].longitude,
          country: configured.country || hits[0].country,
        };
      }
    }

    if (target.latitude === null || target.longitude === null) {
      weatherStore.set(
        makeSnapshot({
          configured,
          detected,
          loading: false,
          error: weatherStore.get().current ? "" : "Location unavailable",
        }),
      );
      return;
    }

    const url =
      "https://api.open-meteo.com/v1/forecast" +
      `?latitude=${encodeURIComponent(String(target.latitude))}` +
      `&longitude=${encodeURIComponent(String(target.longitude))}` +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
      "&forecast_days=4&timezone=auto";

    const data = await fetchJson<OpenMeteoForecastResponse>(url, 6000);
    if (!data?.current || typeof data.current.temperature_2m !== "number") {
      weatherStore.set(
        makeSnapshot({
          configured,
          detected,
          loading: false,
          error: weatherStore.get().current ? "" : "Weather unavailable",
        }),
      );
      return;
    }

    const code = Number(data.current.weather_code ?? 3);
    const night = Number(data.current.is_day ?? 1) === 0;
    const mapped = weatherForCode(code, night);
    const current: WeatherCurrent = {
      tempC: data.current.temperature_2m,
      feelsLikeC: Number(data.current.apparent_temperature ?? data.current.temperature_2m),
      windKmph: Number(data.current.wind_speed_10m ?? 0),
      humidity: Number(data.current.relative_humidity_2m ?? 0),
      weatherCode: code,
      isDay: !night,
      icon: mapped.icon,
      condition: mapped.condition,
    };

    const today = localTodayIso();
    const forecast: WeatherForecastDay[] = [];
    const times = data.daily?.time ?? [];
    for (let i = 0; i < times.length && forecast.length < 3; i++) {
      const date = times[i];
      if (!date || date <= today) continue;
      const maxC = Number(data.daily?.temperature_2m_max?.[i]);
      const minC = Number(data.daily?.temperature_2m_min?.[i]);
      const dayCode = Number(data.daily?.weather_code?.[i] ?? 3);
      if (!Number.isFinite(maxC) || !Number.isFinite(minC)) continue;
      forecast.push({
        date,
        dayName: dayShortName(date),
        maxC,
        minC,
        weatherCode: dayCode,
        icon: weatherForCode(dayCode, false).icon,
      });
    }

    weatherStore.set(
      makeSnapshot({
        configured,
        detected,
        current,
        forecast,
        loading: false,
        error: "",
      }),
    );
  })();

  inFlightRefresh = task.finally(() => {
    inFlightRefresh = null;
  });
  return inFlightRefresh;
}

export async function searchWeatherLocations(query: string, count = 5): Promise<WeatherSuggestion[]> {
  const q = query.trim();
  if (q.length < 2 || networkDisabledInTest()) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=${count}&language=en&format=json`;
  const data = await fetchJson<OpenMeteoGeocodeResponse>(url, 5000);
  if (!Array.isArray(data?.results)) return [];
  const out: WeatherSuggestion[] = [];
  for (const r of data.results) {
    if (!r?.name || typeof r.latitude !== "number" || typeof r.longitude !== "number") continue;
    out.push({
      name: String(r.name),
      description: [r.admin1, r.country].filter(Boolean).join(", "),
      latitude: r.latitude,
      longitude: r.longitude,
      country: countryCode(r.country_code),
    });
  }
  return out;
}

export function setWeatherLocation(loc: WeatherSuggestion | null): void {
  const nextConfigured: WeatherLocation = loc
    ? { name: loc.name, latitude: loc.latitude, longitude: loc.longitude, country: loc.country }
    : emptyLocation;
  weatherStore.set(makeSnapshot({ configured: nextConfigured }));

  if (hasCommand("omarchy-weather-location")) {
    const args = loc
      ? ["--set", loc.name, `${loc.latitude},${loc.longitude}`, ...(loc.country ? ["--country", loc.country] : [])]
      : ["--clear"];
    execFile("omarchy-weather-location", args, { env: omarchyEnv() }, () => {
      void refreshWeather();
    });
    return;
  }

  const path = weatherJsonPath();
  try {
    if (!loc) {
      if (existsSync(path)) unlinkSync(path);
    } else {
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.tmp-${process.pid}`;
      writeFileSync(temp, `${JSON.stringify(nextConfigured)}\n`, "utf8");
      renameSync(temp, path);
    }
  } catch {
    // Ignore filesystem errors.
  }
  void refreshWeather();
}

export function toggleWeatherUnit(): void {
  const next = weatherStore.get().imperial ? "metric" : "imperial";
  writeUnitOverride(next);
  weatherStore.set(makeSnapshot({}));
}

export function notifyWeatherSummary(): void {
  const snap = weatherStore.get();
  if (!snap.current) {
    notify({ title: "Weather", body: snap.error || "Fetching current weather…" });
    return;
  }
  const { current, imperial, locationLabel } = snap;
  notify({
    glyph: current.icon,
    title: `${locationLabel} · ${formatTemperature(current.tempC, imperial)}`,
    body: `${current.condition} · Feels ${formatTemperature(current.feelsLikeC, imperial)} · Wind ${formatWindSpeed(current.windKmph, imperial)} · ${Math.round(current.humidity)}%`,
  });
}

const lifecycle = {
  users: 0,
  watcher: null as FSWatcher | null,
  timer: null as ReturnType<typeof setInterval> | null,
  debounce: null as ReturnType<typeof setTimeout> | null,
  unsubWake: null as (() => void) | null,
};

function attachWeather(): () => void {
  lifecycle.users++;
  if (lifecycle.users === 1) {
    const dir = settingsDir();
    if (existsSync(dir)) {
      try {
        lifecycle.watcher = watch(dir, (_event, file) => {
          if (file && file !== "weather.json" && file !== "weather-unit") return;
          if (lifecycle.debounce) clearTimeout(lifecycle.debounce);
          lifecycle.debounce = setTimeout(() => {
            lifecycle.debounce = null;
            void refreshWeather();
          }, 150);
        });
        lifecycle.watcher.on("error", () => undefined);
      } catch {
        // Ignore unwatched directory.
      }
    }
    const fetchNow = () => {
      lastWeatherFetchAt = Date.now();
      void refreshWeather();
    };
    fetchNow();
    lifecycle.timer = setInterval(() => {
      if (isDisplayAwake()) fetchNow();
    }, refreshIntervalMs);
    lifecycle.timer.unref?.();
    lifecycle.unsubWake = onDisplayWake(() => {
      if (Date.now() - lastWeatherFetchAt >= refreshIntervalMs) fetchNow();
    });
  }
  return () => {
    lifecycle.users--;
    if (lifecycle.users > 0) return;
    lifecycle.watcher?.close();
    lifecycle.watcher = null;
    if (lifecycle.timer) {
      clearInterval(lifecycle.timer);
      lifecycle.timer = null;
    }
    if (lifecycle.debounce) {
      clearTimeout(lifecycle.debounce);
      lifecycle.debounce = null;
    }
    lifecycle.unsubWake?.();
    lifecycle.unsubWake = null;
  };
}

/** Reactive weather telemetry, location, unit preference, and forecast. */
export function useWeather(): WeatherSnapshot {
  useEffect(attachWeather, []);
  return weatherStore.useStore();
}
