/**
 * The network, from NetworkManager through nmcli: what the machine is connected
 * by, and for the network popup the Wi-Fi networks in reach. Both follow
 * `nmcli monitor`; the networks in reach are read only while the popup shows
 * them, with a rescan now and then, since nothing announces a network
 * appearing or its signal changing.
 */

import { readFileSync } from "node:fs";
import { useEffect, useSyncExternalStore } from "react";
import { launch } from "proscenium";
import { debounced, follow, Source } from "../../lib/system/source.js";
import { call, type Outcome } from "./exec.js";
import { isDisplayAwake } from "./displays.js";
import { fixtures, later } from "./fixtures.js";
import { keptSource } from "./kept.js";
import { createStore } from "./store.js";

/** A connection that is up. */
export interface Link {
  /** The interface, e.g. "enp5s0". */
  device: string;
  kind: "ethernet" | "wifi";
  /** The Wi-Fi network's name, or the wired connection's. */
  name: string;
  /** Its IPv4 address, once it has one. */
  address: string | null;
  /** The router it reaches the rest of the world through. */
  gateway: string | null;
  /** What the header says after the name: the wire's speed ("1gbit"), or the Wi-Fi band ("5ghz"). */
  detail: string;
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
  /** NetworkManager's word for it: "portal" wants a sign-in, "limited" reaches only the local network. */
  connectivity: "full" | "limited" | "portal" | "none" | "unknown";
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
  /** What is under way for a network, by name: connecting, disconnecting, forgetting. */
  busy: { ssid: string; doing: "connect" | "disconnect" | "forget" } | null;
  /** The network whose last connection failed, and why, for a few seconds after. */
  failed: { ssid: string; reason: string } | null;
  /** Whether the adapter is looking for networks right now. */
  scanning: boolean;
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

/** Bars for a signal of 0..100, as Omarchy's network panel cuts it (wifiIconFor): 0 below 15. */
export function signalLevel(signal: number): number {
  return signal >= 60 ? 4 : signal >= 50 ? 3 : signal >= 40 ? 2 : signal >= 15 ? 1 : 0;
}

/** "1gbit", "2.5gbit", "100mbit" from a speed in Mb/s; empty when unknown. */
function speedText(mbps: number): string {
  if (!(mbps > 0)) return "";
  return mbps >= 1000 ? `${Math.round(mbps / 100) / 10}gbit` : `${mbps}mbit`;
}

/** "2.4ghz", "5ghz", "6ghz" from a frequency in MHz. */
function bandText(mhz: number): string {
  if (mhz >= 2400 && mhz < 2500) return "2.4ghz";
  if (mhz >= 4900 && mhz < 5925) return "5ghz";
  if (mhz >= 5925 && mhz < 7125) return "6ghz";
  return "";
}

function readNumber(path: string): number {
  try {
    return Number(readFileSync(path, "utf8").trim());
  } catch {
    return NaN;
  }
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
  if (!devices.ok) return { ready: true, managed: false, links: [], wifi: null, online: false, connectivity: "unknown" };
  const all = rows(devices.stdout).map(([device = "", type = "", state = "", name = ""]) => ({ device, type, state, name }));
  const up = all.filter((each) => (each.type === "ethernet" || each.type === "wifi") && each.state === "connected");
  const [shown, frequency] = await Promise.all([
    Promise.all(up.map((each) => call("nmcli", ["-t", "-f", "IP4.ADDRESS,IP4.GATEWAY", "device", "show", each.device]))),
    up.some((each) => each.type === "wifi")
      ? call("nmcli", ["-t", "-f", "IN-USE,FREQ", "device", "wifi", "list", "--rescan", "no"])
      : Promise.resolve(null),
  ]);
  const inUse = rows(frequency?.stdout ?? "").find(([use]) => use?.trim() === "*");
  const links = up
    .map((each, index): Link => {
      const facts = new Map(rows(shown[index]!.stdout).map(([key = "", value = ""]) => [key.replace(/\[\d+\]$/, ""), value]));
      const detail =
        each.type === "ethernet" ? speedText(readNumber(`/sys/class/net/${each.device}/speed`)) : bandText(parseInt(inUse?.[1] ?? "", 10));
      return {
        device: each.device,
        kind: each.type as Link["kind"],
        name: each.name,
        address: facts.get("IP4.ADDRESS")?.split("/")[0] || null,
        gateway: facts.get("IP4.GATEWAY") || null,
        detail,
      };
    })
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
    connectivity: (["full", "limited", "portal", "none"].find((word) => word === general.stdout.trim()) ?? "unknown") as Network["connectivity"],
  };
}

function sampleNetwork(): Network {
  const wifi = { device: "wlan0", enabled: true, level: fixtures === "empty" ? 0 : 3 };
  if (fixtures === "empty") return { ready: true, managed: true, links: [], wifi, online: false, connectivity: "none" };
  return {
    ready: true,
    managed: true,
    links: [{ device: "wlan0", kind: "wifi", name: "Hearth", address: "192.168.1.42", gateway: "192.168.1.1", detail: "5ghz" }],
    wifi,
    online: true,
    connectivity: "full",
  };
}

/** How often the connected network's signal is read again; only its bars are kept, so little ever changes. */
const signalSeconds = 30;
const ignoredNmDevices = /^(lo|veth|docker|br-|virbr|podman|cni-)[\w.-]*:/;

const listeners = new Set<() => void>();

const network = keptSource<Network>("network", { ready: false, managed: false, links: [], wifi: null, online: false, connectivity: "unknown" }, (source) => {
  if (fixtures) {
    if (!source.value.ready) source.set(sampleNetwork());
    return () => undefined;
  }
  const read = () => void readNetwork().then((value) => source.set(value));
  const refresh = debounced(() => {
    read();
    for (const listener of listeners) listener();
  }, 150);
  read();
  // nmcli monitor prints a line whenever a device, a connection or connectivity changes.
  const stop = follow("nmcli", ["monitor"], (line) => {
    const trimmed = line.trim();
    if (!trimmed || ignoredNmDevices.test(trimmed)) return;
    refresh();
  });
  const timer = setInterval(() => {
    if (!isDisplayAwake()) return;
    const wifi = source.value.wifi;
    if (!wifi || wifi.level === 0) return;
    const level = signalLevel(linkQuality(wifi.device) ?? 100);
    if (level !== wifi.level) source.set({ ...source.value, wifi: { ...wifi, level } });
  }, signalSeconds * 1000);
  return () => {
    refresh.cancel();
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
const rescanSeconds = 45;

function sampleWifi(): AccessPoint[] {
  if (fixtures === "empty") return [];
  const point = (ssid: string, signal: number, secured: boolean, known = false, active = false): AccessPoint => ({
    ssid,
    signal,
    secured,
    enterprise: false,
    active,
    known,
  });
  const points = [
    point("Hearth", 72, true, true, true),
    point("Hearth 2.4", 64, true, true),
    point("Café Lumen", 55, false, true),
    point("NETGEAR-5G-Guest", 48, true),
    point("Pretty Fly for a WiFi", 41, true),
    point("xfinitywifi", 30, false),
    point("DIRECT-roku-118-Living-Room-Projector-Screen", 22, true),
  ];
  if (fixtures === "many") {
    for (let index = 0; index < 12; index++) points.push(point(`Neighbour ${index + 1}`, 60 - index * 4, index % 3 !== 0));
  }
  return points;
}

/** How long a row says its connection failed. */
const failedSeconds = 4;

const wifi = keptSource<WifiList>(
  "wifi",
  { ready: false, networks: [], joining: null, busy: null, failed: null, scanning: false },
  (source) => {
    if (fixtures) {
      // A scan's results take a moment to arrive, as they do from the radio.
      source.set({ ...source.value, scanning: true });
      const timer = setTimeout(() => source.set({ ...source.value, ready: true, scanning: false, networks: sampleWifi() }), 900);
      return () => clearTimeout(timer);
    }
    const read = () => void readWifi().then((networks) => source.set({ ...source.value, ready: true, networks }));
    const rescan = () => {
      source.set({ ...source.value, scanning: true });
      void call("nmcli", ["device", "wifi", "rescan"], 15).then(() => {
        source.set({ ...source.value, scanning: false });
        read();
      });
    };
    read();
    rescan();
    listeners.add(read);
    const timer = setInterval(rescan, rescanSeconds * 1000);
    return () => {
      listeners.delete(read);
      clearInterval(timer);
    };
  },
  (kept) => ({ ...kept, joining: null, busy: null, failed: null, scanning: false }),
);

/** The Wi-Fi networks in reach, read and rescanned while something shows them (and while ACTIVE: a panel kept hidden does not). */
export function useWifiList(active = true): WifiList {
  return useSyncExternalStore(active ? wifi.subscribe : idle, wifi.read);
}

/** Subscribes to nothing: for a source a hidden panel holds without keeping it running. */
const idle = () => () => {};

/** Turns the Wi-Fi radio on or off. */
export async function setWifiEnabled(on: boolean): Promise<Outcome> {
  if (network.value.wifi) network.set({ ...network.value, wifi: { ...network.value.wifi, enabled: on, level: 0 } });
  if (fixtures) {
    await later(300);
    if (on) network.set(sampleNetwork());
    else network.set({ ...network.value, links: [], online: false, connectivity: "none" });
    return { ok: true, stdout: "", error: "" };
  }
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
/** Ends what was under way for SSID, saying for a few seconds why it failed if it did. */
function settle(ssid: string, outcome: Outcome): Outcome {
  const failed = outcome.ok ? null : { ssid, reason: /password/i.test(explain(outcome.error)) ? "Wrong password" : "Failed to connect" };
  wifi.set({ ...wifi.value, joining: null, busy: null, failed });
  if (failed) {
    setTimeout(() => {
      if (wifi.value.failed === failed) wifi.set({ ...wifi.value, failed: null });
    }, failedSeconds * 1000);
  }
  return outcome.ok ? outcome : { ...outcome, error: explain(outcome.error) };
}

/** What a sample network does when joined: a moment's wait, and "Pretty Fly for a WiFi" refuses every password. */
async function sampleJoin(point: AccessPoint): Promise<Outcome> {
  await later(1400);
  if (point.ssid.startsWith("Pretty Fly")) return { ok: false, stdout: "", error: "Secrets were required, but not provided" };
  const address = "192.168.1.57";
  network.set({
    ...network.value,
    links: [{ device: "wlan0", kind: "wifi", name: point.ssid, address, gateway: "192.168.1.1", detail: "5ghz" }],
    online: true,
    connectivity: "full",
  });
  wifi.set({
    ...wifi.value,
    networks: wifi.value.networks.map((each) => ({ ...each, active: each.ssid === point.ssid, known: each.known || each.ssid === point.ssid })),
  });
  return { ok: true, stdout: "", error: "" };
}

export async function connectWifi(point: AccessPoint, password?: string): Promise<Outcome> {
  wifi.set({ ...wifi.value, joining: point.ssid, busy: { ssid: point.ssid, doing: "connect" }, failed: null });
  if (fixtures) return settle(point.ssid, await sampleJoin(point));
  const wait = ["--wait", "30"];
  const outcome = point.known
    ? await call("nmcli", [...wait, "connection", "up", "id", point.ssid], 35)
    : await call("nmcli", [...wait, "device", "wifi", "connect", point.ssid, ...(password ? ["password", password] : [])], 35);
  if (!outcome.ok && !point.known) await call("nmcli", ["connection", "delete", "id", point.ssid]);
  return settle(point.ssid, outcome);
}

/** Leaves the network the adapter is on, without forgetting it. */
export async function disconnectWifi(point: AccessPoint): Promise<Outcome> {
  wifi.set({ ...wifi.value, busy: { ssid: point.ssid, doing: "disconnect" }, failed: null });
  if (fixtures) {
    await later(700);
    network.set({ ...network.value, links: [], online: false, connectivity: "none" });
    wifi.set({ ...wifi.value, networks: wifi.value.networks.map((each) => ({ ...each, active: false })) });
    return settle(point.ssid, { ok: true, stdout: "", error: "" });
  }
  const device = network.value.wifi?.device;
  const outcome = device ? await call("nmcli", ["device", "disconnect", device], 15) : { ok: false, stdout: "", error: "No Wi-Fi adapter" };
  return settle(point.ssid, outcome);
}

/** Forgets a saved network: its saved connection is deleted, so it no longer joins by itself. */
export async function forgetWifi(point: AccessPoint): Promise<Outcome> {
  wifi.set({ ...wifi.value, busy: { ssid: point.ssid, doing: "forget" }, failed: null });
  if (fixtures) {
    await later(700);
    wifi.set({ ...wifi.value, networks: wifi.value.networks.map((each) => (each.ssid === point.ssid ? { ...each, known: false } : each)) });
    return settle(point.ssid, { ok: true, stdout: "", error: "" });
  }
  const outcome = await call("nmcli", ["connection", "delete", "id", point.ssid], 15);
  return settle(point.ssid, outcome);
}

export interface Traffic {
  /** Bytes a second, in and out, over the last second; null before two readings. */
  receiving: number | null;
  sending: number | null;
  /** Bytes since the interface came up. */
  received: number | null;
  sent: number | null;
  /** The last round trip to the internet in ms, null without an answer; and the share of the last pings lost, 0..1. */
  ping: number | null;
  loss: number | null;
}

const noTraffic: Traffic = { receiving: null, sending: null, received: null, sent: null, ping: null, loss: null };
/** Pings kept for the loss figure. */
const pingWindow = 10;

/**
 * How much DEVICE moves, read from the kernel's counters each second, and how
 * the internet answers a ping every few seconds; only while the network panel
 * shows them.
 */
function trafficSource(device: string): Source<Traffic> {
  return new Source<Traffic>(noTraffic, (source) => {
    if (fixtures) {
      source.set({ receiving: 182_400, sending: 21_300, received: 1_843_000_000, sent: 212_000_000, ping: 18, loss: 0 });
      return () => undefined;
    }
    let last: { at: number; rx: number; tx: number } | null = null;
    const read = () => {
      const rx = readNumber(`/sys/class/net/${device}/statistics/rx_bytes`);
      const tx = readNumber(`/sys/class/net/${device}/statistics/tx_bytes`);
      if (!Number.isFinite(rx) || !Number.isFinite(tx)) return;
      const at = Date.now();
      const seconds = last ? (at - last.at) / 1000 : 0;
      source.set({
        ...source.value,
        received: rx,
        sent: tx,
        receiving: last && seconds > 0 ? Math.max(0, (rx - last.rx) / seconds) : source.value.receiving,
        sending: last && seconds > 0 ? Math.max(0, (tx - last.tx) / seconds) : source.value.sending,
      });
      last = { at, rx, tx };
    };
    const answers: boolean[] = [];
    const ping = () =>
      void call("ping", ["-n", "-c", "1", "-W", "1", "1.1.1.1"], 3).then((outcome) => {
        const time = outcome.ok ? Number(outcome.stdout.match(/time=([\d.]+)/)?.[1]) : NaN;
        answers.push(Number.isFinite(time));
        if (answers.length > pingWindow) answers.shift();
        source.set({
          ...source.value,
          ping: Number.isFinite(time) ? Math.round(time) : null,
          loss: answers.filter((answered) => !answered).length / answers.length,
        });
      });
    read();
    ping();
    const counters = setInterval(read, 1000);
    const pings = setInterval(ping, 3000);
    return () => {
      clearInterval(counters);
      clearInterval(pings);
    };
  });
}

const traffics = new Map<string, Source<Traffic>>();
const noDevice = new Source<Traffic>(noTraffic, () => () => undefined);

/** DEVICE's traffic and the internet's ping, while something shows them. */
export function useTraffic(device: string | null): Traffic {
  let source = device ? traffics.get(device) : noDevice;
  if (!source) traffics.set(device!, (source = trafficSource(device!)));
  return useSyncExternalStore(source.subscribe, source.read);
}

export interface WifiBandState {
  band: string;
  selected: string;
  available: string[];
  busy: boolean;
}

const bandStore = createStore<WifiBandState>({
  band: fixtures ? "5" : "",
  selected: "auto",
  available: fixtures ? ["2.4", "5", "6"] : [],
  busy: false,
});

function parseBandStatus(raw: string): Pick<WifiBandState, "band" | "selected" | "available"> {
  let band = "";
  let selected = "auto";
  let available: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const key = line.slice(0, tab).trim();
    const val = line.slice(tab + 1).trim();
    if (key === "band") band = val;
    else if (key === "selected") selected = val || "auto";
    else if (key === "available") available = val ? val.split(/\s+/).filter(Boolean) : [];
  }
  return { band, selected, available };
}

async function refreshWifiBand(): Promise<void> {
  if (fixtures) return;
  const outcome = await call("omarchy-network-band", [], 4);
  if (!outcome.ok) return;
  const parsed = parseBandStatus(outcome.stdout);
  const current = bandStore.get();
  if (current.busy && parsed.available.length === 0) return;
  bandStore.update({ band: parsed.band, selected: parsed.selected, available: parsed.available });
}

/** Live Wi-Fi band state ("2.4", "5", "6", and whether "auto" or pinned), updated on open and link events. */
export function useWifiBand(active: boolean, isWifi: boolean): WifiBandState {
  useEffect(() => {
    if (fixtures || !active || !isWifi) return;
    const check = () => void refreshWifiBand();
    check();
    listeners.add(check);
    return () => {
      listeners.delete(check);
    };
  }, [active, isWifi]);
  return bandStore.useStore();
}

export async function setWifiBand(band: string): Promise<Outcome> {
  const prev = bandStore.get();
  if (!band || prev.busy) return { ok: false, stdout: "", error: "" };
  bandStore.update({ selected: band, busy: true });
  if (fixtures) {
    await later(150);
    bandStore.update({ band: band === "auto" ? "5" : band, selected: band, busy: false });
    return { ok: true, stdout: "", error: "" };
  }
  const outcome = await call("omarchy-network-wifi", ["band", band], 15);
  bandStore.update({ selected: outcome.ok ? band : prev.selected, busy: false });
  void refreshWifiBand();
  return outcome;
}

export interface DnsState {
  provider: string;
  providers: string[];
  busy: boolean;
}

const defaultDnsProviders = ["DHCP", "Cloudflare", "Google", "Custom"];
const cnDnsProviders = ["DHCP", "AliDNS", "Custom"];

const dnsStore = createStore<DnsState>({
  provider: "DHCP",
  providers: defaultDnsProviders,
  busy: false,
});

async function refreshDnsProvider(): Promise<void> {
  if (fixtures) return;
  const [dnsOut, regionOut] = await Promise.all([call("omarchy-dns", [], 4), call("omarchy-region", [], 3)]);
  const provider = dnsOut.ok ? dnsOut.stdout.trim() || "DHCP" : dnsStore.get().provider;
  const providers = regionOut.ok && regionOut.stdout.trim() === "cn" ? cnDnsProviders : defaultDnsProviders;
  dnsStore.update({ provider, providers });
}

/** Configured DNS provider and choices for this region, read when the network popup opens. */
export function useDnsProvider(active: boolean): DnsState {
  useEffect(() => {
    if (fixtures || !active) return;
    void refreshDnsProvider();
  }, [active]);
  return dnsStore.useStore();
}

export async function setDnsProvider(provider: string): Promise<Outcome> {
  const prev = dnsStore.get();
  if (!provider || prev.busy) return { ok: false, stdout: "", error: "" };
  if (provider === "Custom") {
    if (!fixtures) launch(["omarchy-launch-floating-terminal-with-presentation", "omarchy-dns Custom"]);
    return { ok: true, stdout: "", error: "" };
  }
  dnsStore.update({ provider, busy: true });
  if (fixtures) {
    await later(150);
    dnsStore.update({ provider, busy: false });
    return { ok: true, stdout: "", error: "" };
  }
  const outcome = await call("omarchy-dns", [provider], 15);
  dnsStore.update({ provider: outcome.ok ? provider : prev.provider, busy: false });
  return outcome;
}
