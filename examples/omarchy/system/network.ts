/**
 * The network, from NetworkManager through nmcli: what the machine is connected
 * by, and for the network popup the Wi-Fi networks in reach. Both follow
 * `nmcli monitor`; the networks in reach are read only while the popup shows
 * them, with a rescan now and then, since nothing announces a network
 * appearing or its signal changing.
 */

import { readFileSync } from "node:fs";
import { useSyncExternalStore } from "react";
import { debounced, follow } from "../../lib/system/source.js";
import { call, type Outcome } from "./exec.js";
import { keptSource } from "./kept.js";

/** A connection that is up. */
export interface Link {
  /** The interface, e.g. "enp5s0". */
  device: string;
  kind: "ethernet" | "wifi";
  /** The Wi-Fi network's name, or the wired connection's. */
  name: string;
  /** Its IPv4 address, once it has one. */
  address: string | null;
}

export interface Network {
  /** Whether the state has been read. */
  ready: boolean;
  /** Whether NetworkManager answers at all. */
  managed: boolean;
  /** Wired links first. */
  links: Link[];
  /** The Wi-Fi adapter, or null without one. */
  wifi: {
    device: string;
    enabled: boolean;
    /** Bars of signal of the network it is connected to, 1..4; 0 when not connected. */
    level: number;
  } | null;
  /** False when a link is up but the internet is not reachable through it (a captive portal, no route). */
  online: boolean;
}

export interface AccessPoint {
  ssid: string;
  /** 0..100. */
  signal: number;
  secured: boolean;
  /** Needs a login the shell cannot ask for (802.1X). */
  enterprise: boolean;
  /** The one the adapter is connected to. */
  active: boolean;
  /** Whether a connection to it is saved, so it connects without asking. */
  known: boolean;
}

export interface WifiList {
  ready: boolean;
  networks: AccessPoint[];
  /** The network being connected to, by name. */
  joining: string | null;
}

/** Fields of one line of `nmcli -t`, which separates with ":" and escapes it, and "\", with "\". */
function fields(line: string): string[] {
  const out: string[] = [];
  let field = "";
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    if (char === "\\" && at + 1 < line.length) field += line[++at];
    else if (char === ":") {
      out.push(field);
      field = "";
    } else field += char;
  }
  out.push(field);
  return out;
}

const rows = (output: string): string[][] => output.split("\n").filter(Boolean).map(fields);

/** Bars for a signal of 0..100, as NetworkManager's own applets cut it. */
export function signalLevel(signal: number): number {
  return signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
}

/** The kernel's link quality for DEVICE as 0..100, or null: read from /proc, which costs nothing. */
function linkQuality(device: string): number | null {
  try {
    const line = readFileSync("/proc/net/wireless", "utf8").split("\n").find((each) => each.trim().startsWith(`${device}:`));
    const quality = Number(line?.trim().split(/\s+/)[2]?.replace(".", ""));
    return Number.isFinite(quality) ? Math.min(100, Math.round((quality / 70) * 100)) : null;
  } catch {
    return null;
  }
}

async function readNetwork(): Promise<Network> {
  const [devices, radio, general] = await Promise.all([
    call("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device", "status"]),
    call("nmcli", ["-t", "-f", "WIFI", "radio"]),
    call("nmcli", ["-t", "-f", "CONNECTIVITY", "general", "status"]),
  ]);
  if (!devices.ok) return { ready: true, managed: false, links: [], wifi: null, online: false };
  const all = rows(devices.stdout).map(([device = "", type = "", state = "", name = ""]) => ({ device, type, state, name }));
  const up = all.filter((each) => (each.type === "ethernet" || each.type === "wifi") && each.state === "connected");
  const addresses = await Promise.all(
    up.map((each) => call("nmcli", ["-t", "-f", "IP4.ADDRESS", "device", "show", each.device])),
  );
  const links = up
    .map((each, index): Link => ({
      device: each.device,
      kind: each.type as Link["kind"],
      name: each.name,
      address: rows(addresses[index]!.stdout)[0]?.[1]?.split("/")[0] ?? null,
    }))
    .sort((a, b) => Number(a.kind === "wifi") - Number(b.kind === "wifi") || a.device.localeCompare(b.device));
  const adapter = all.find((each) => each.type === "wifi");
  const connected = adapter?.state === "connected";
  return {
    ready: true,
    managed: true,
    links,
    wifi: adapter
      ? {
          device: adapter.device,
          enabled: radio.stdout.trim() === "enabled",
          level: connected ? signalLevel(linkQuality(adapter.device) ?? 100) : 0,
        }
      : null,
    online: links.length > 0 && !/^(portal|limited|none)$/.test(general.stdout.trim()),
  };
}

/** How often the connected network's signal is read again; only its bars are kept, so little ever changes. */
const signalSeconds = 30;

const listeners = new Set<() => void>();

const network = keptSource<Network>("network", { ready: false, managed: false, links: [], wifi: null, online: false }, (source) => {
  const read = () => void readNetwork().then((value) => source.set(value));
  const refresh = debounced(() => {
    read();
    for (const listener of listeners) listener();
  }, 150);
  read();
  // nmcli monitor prints a line whenever a device, a connection or connectivity changes.
  const stop = follow("nmcli", ["monitor"], refresh);
  const timer = setInterval(() => {
    const wifi = source.value.wifi;
    if (!wifi || wifi.level === 0) return;
    const level = signalLevel(linkQuality(wifi.device) ?? 100);
    if (level !== wifi.level) source.set({ ...source.value, wifi: { ...wifi, level } });
  }, signalSeconds * 1000);
  return () => {
    stop();
    clearInterval(timer);
  };
});

/** What the machine is connected by, current while something shows it. */
export function useNetwork(): Network {
  return useSyncExternalStore(network.subscribe, network.read);
}

async function readWifi(): Promise<AccessPoint[]> {
  const [list, saved] = await Promise.all([
    call("nmcli", ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "no"]),
    call("nmcli", ["-t", "-f", "NAME,TYPE", "connection", "show"]),
  ]);
  const known = new Set(rows(saved.stdout).filter(([, type]) => type === "802-11-wireless").map(([name]) => name));
  // A network is heard from several access points and bands: keep each name once, at its best.
  const best = new Map<string, AccessPoint>();
  for (const [inUse = "", ssid = "", signal = "0", security = ""] of rows(list.stdout)) {
    if (!ssid) continue;
    const point: AccessPoint = {
      ssid,
      signal: Number(signal) || 0,
      secured: security !== "" && security !== "--",
      enterprise: security.includes("802.1X"),
      active: inUse.trim() === "*",
      known: known.has(ssid),
    };
    const other = best.get(ssid);
    if (!other) best.set(ssid, point);
    else best.set(ssid, { ...(point.signal > other.signal ? point : other), active: point.active || other.active });
  }
  // The connected one, then the saved ones, then by signal; bars rather than the raw signal, so rows keep still.
  return [...best.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(b.known) - Number(a.known) ||
      signalLevel(b.signal) - signalLevel(a.signal) ||
      a.ssid.localeCompare(b.ssid),
  );
}

/** How often the adapter is asked to look again while the networks are on screen. */
const rescanSeconds = 20;

const wifi = keptSource<WifiList>(
  "wifi",
  { ready: false, networks: [], joining: null },
  (source) => {
    const read = () => void readWifi().then((networks) => source.set({ ...source.value, ready: true, networks }));
    const rescan = () => void call("nmcli", ["device", "wifi", "rescan"], 15).then(read);
    read();
    rescan();
    listeners.add(read);
    const timer = setInterval(rescan, rescanSeconds * 1000);
    return () => {
      listeners.delete(read);
      clearInterval(timer);
    };
  },
  (kept) => ({ ...kept, joining: null }),
);

/** The Wi-Fi networks in reach, read and rescanned while something shows them. */
export function useWifiList(): WifiList {
  return useSyncExternalStore(wifi.subscribe, wifi.read);
}

/** Turns the Wi-Fi radio on or off. */
export function setWifiEnabled(on: boolean): Promise<Outcome> {
  if (network.value.wifi) network.set({ ...network.value, wifi: { ...network.value.wifi, enabled: on, level: 0 } });
  return call("nmcli", ["radio", "wifi", on ? "on" : "off"], 10);
}

/** nmcli's errors as a person would say them. */
function explain(error: string): string {
  if (/Secrets were required|802-11-wireless-security|password/i.test(error)) return "The password was not accepted.";
  if (/No network with SSID/i.test(error)) return "The network is no longer in reach.";
  if (/timeout|timed out/i.test(error)) return "The network took too long to answer.";
  return error.replace(/^Error:\s*/, "") || "NetworkManager did not say why.";
}

/**
 * Connects to POINT: a saved network by its saved connection, an open one as
 * it is, a secured new one with PASSWORD. A new connection that fails is
 * forgotten again, so a wrong password can be typed anew.
 */
export async function connectWifi(point: AccessPoint, password?: string): Promise<Outcome> {
  wifi.set({ ...wifi.value, joining: point.ssid });
  const wait = ["--wait", "30"];
  const outcome = point.known
    ? await call("nmcli", [...wait, "connection", "up", "id", point.ssid], 35)
    : await call("nmcli", [...wait, "device", "wifi", "connect", point.ssid, ...(password ? ["password", password] : [])], 35);
  if (!outcome.ok && !point.known) await call("nmcli", ["connection", "delete", "id", point.ssid]);
  wifi.set({ ...wifi.value, joining: null });
  return outcome.ok ? outcome : { ...outcome, error: explain(outcome.error) };
}
