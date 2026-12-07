/**
 * The shell's notifications: what it says itself (session.notify) and what
 * applications send over D-Bus, as Omarchy's notification service keeps them.
 * Cards live here, not in React: they and their history survive a reload of
 * the world, and so does the server that receives them (notifyd.py, a small
 * Python process owning org.freedesktop.Notifications, supervised below).
 *
 * Timeouts are Omarchy's (plugins/notifications/Service.qml): low 5 s, normal
 * 8 s, a sender's own timeout up to 30 s, critical until dismissed; all of them
 * held while the pointer is over the cards. Do not disturb and a fullscreen
 * window keep new cards off the screen (Delivery.js), straight to the history.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { useSyncExternalStore } from "react";
import { iconFile } from "../../lib/system/applications.js";
import type { GlyphName } from "../ui.js";
import helperPath from "./notifyd.py?url";

/** A button a notification offers: the sender's action key, and its label. */
export interface NoticeAction {
  key: string;
  label: string;
}

export interface Notice {
  id: number;
  /** A glyph of the shell's for what it says itself. */
  icon?: GlyphName;
  /** A glyph character a sender asked for (Omarchy's `omarchy-glyph` hint), drawn in place of an icon. */
  glyph?: string;
  title: string;
  /** The body as plain text, for one-line places (the control centre). */
  body?: string;
  /** The body as Pango markup: the spec's <b>, <i>, <u> and links, everything else escaped. */
  markup?: string;
  /** The sending application's name; "" for the shell's own. */
  app?: string;
  /** A picture the sender sent (image-data, image-path): drawn filling its square. */
  image?: string;
  /** The application's icon file, from app_icon or its desktop entry. */
  appIcon?: string;
  /** 0 low, 1 normal, 2 critical. */
  urgency?: 0 | 1 | 2;
  /** Buttons, without the default action, which a click on the card runs. */
  actions?: readonly NoticeAction[];
  /** The sender's "value" hint, 0..100: a progress bar. */
  progress?: number;
  /** Its id on the bus; absent for the shell's own. */
  remote?: number;
  /** Whether the sender has a default action for a click. */
  hasDefault?: boolean;
  /** The desktop-entry hint: which application's window a click brings forward. */
  desktop?: string;
  /** When it arrived, or was last replaced, in ms since the epoch. */
  at: number;
}

/** A notification that has been, and when. */
export interface PastNotice extends Notice {
  /** The card it was, while it is on screen. */
  card?: number;
}

/**
 * What the shell gives notify(): a notice without its bookkeeping, and how it
 * goes: TIMEOUT the sender's wish in ms (Omarchy keeps it between its
 * urgency's time and 30 s), TRANSIENT kept out of the history.
 */
export type NoticeInput = Omit<Notice, "id" | "at"> & { at?: number; timeout?: number; transient?: boolean };

/** Why a card went, as the spec numbers it for NotificationClosed. */
export const closedBy = { expired: 1, dismissed: 2, closed: 3, other: 4 } as const;
type Reason = keyof typeof closedBy;

/** A card on screen and its clock. */
interface Live {
  notice: Notice;
  /** Ms it shows for, 0 until dismissed. */
  duration: number;
  /** Ms left when its clock last stopped. */
  remaining: number;
  /** When its clock last started; null while held. */
  since: number | null;
  /** Whether a replay from the history: no sender behind it. */
  restored?: boolean;
}

interface Store {
  live: Live[];
  history: PastNotice[];
  nextId: number;
  nextPast: number;
  quiet: boolean;
  fullscreen: boolean;
  held: boolean;
  timer: NodeJS.Timeout | null;
  listeners: Set<() => void>;
  /** Snapshots handed to React, remade on change. */
  cards: readonly Notice[];
}

// Kept on the process, not the module: a reload of the world loads this file anew.
const store = ((globalThis as { omarchyNotices?: Store }).omarchyNotices ??= {
  live: [],
  history: [],
  nextId: 1,
  nextPast: 1,
  quiet: false,
  fullscreen: false,
  held: false,
  timer: null,
  listeners: new Set(),
  cards: [],
});

/** Omarchy's lifetimes (Service.qml durationFor). */
export const lifetimes = { low: 5000, normal: 8000, longest: 30000 } as const;
/** A replayed history entry's grace (Store.js RESTORE_GRACE). */
const replayGrace = 20000;
/** How many the history replay brings back (Service.qml replayCount). */
const replayCount = 6;
/** The history: 100 entries, kept a day (Store.js). */
const historyLimit = 100;
const historyHours = 24;

function durationFor(urgency: number, requested: number): number {
  if (urgency === 2) return 0;
  const base = urgency === 0 ? lifetimes.low : lifetimes.normal;
  return Math.min(lifetimes.longest, Math.max(base, requested > 0 ? requested : 0));
}

function changed(): void {
  store.cards = store.live.map((each) => each.notice);
  schedule();
  for (const listener of store.listeners) listener();
}

function subscribe(listener: () => void): () => void {
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}

/** Calls LISTENER whenever the cards, the history or do not disturb change. */
export const subscribeNotices = subscribe;
/** The cards on screen now, for a reader that subscribes itself. */
export const currentNotices = (): readonly Notice[] => store.cards;
/** The history now, for a reader that subscribes itself. */
export const currentHistory = (): readonly PastNotice[] => store.history;

/** The cards on screen, newest first. */
export function useNotices(): readonly Notice[] {
  return useSyncExternalStore(subscribe, () => store.cards);
}

/** The notifications there have been, newest first. */
export function useHistory(): readonly PastNotice[] {
  return useSyncExternalStore(subscribe, () => store.history);
}

/** Whether do not disturb is on, for the bar's indicator. */
export function useQuiet(): boolean {
  return useSyncExternalStore(subscribe, () => store.quiet);
}

/** The session keeps do not disturb (persisted) and tells the store. */
export function setQuiet(quiet: boolean): void {
  if (store.quiet === quiet) return;
  store.quiet = quiet;
  changed();
}

/** Whether a window is fullscreen on the screen the cards are on: they keep quiet over it, as over a game. */
export function setFullscreen(fullscreen: boolean): void {
  store.fullscreen = fullscreen;
}

// ---------------------------------------------------------------- the clock

function left(live: Live, now: number): number {
  return live.since === null ? live.remaining : live.remaining - (now - live.since);
}

/** One timer for every card: the next to run out. */
function schedule(): void {
  if (store.timer) clearTimeout(store.timer);
  store.timer = null;
  if (store.held) return;
  const now = Date.now();
  let soonest = Infinity;
  for (const live of store.live) if (live.duration > 0) soonest = Math.min(soonest, left(live, now));
  if (soonest === Infinity) return;
  store.timer = setTimeout(expire, Math.max(0, soonest) + 5);
}

function expire(): void {
  store.timer = null;
  const now = Date.now();
  const gone = store.live.filter((live) => live.duration > 0 && left(live, now) <= 0).map((live) => live.notice.id);
  if (gone.length) close(gone, "expired");
  else schedule();
}

/**
 * Holds every card's clock while the pointer is over them, or lets them run
 * again with what they had left: nothing goes while it is being read.
 */
export function hold(on: boolean): void {
  if (store.held === on) return;
  const now = Date.now();
  store.held = on;
  for (const live of store.live) {
    if (on) {
      live.remaining = left(live, now);
      live.since = null;
    } else live.since = now;
  }
  schedule();
}

// ---------------------------------------------------------------- arrival

/**
 * Whether a notice gets through quiet (Delivery.js bypassesQuiet): the shell's
 * own, which answer what was just done, as Omarchy's "omarchy-action" toasts
 * do, and a notify-send alarm. Critical alone is not enough: chat apps send
 * critical to force themselves through.
 */
function bypassesQuiet(notice: NoticeInput, always: boolean): boolean {
  if (always || !notice.app) return true;
  return notice.urgency === 2 && notice.app === "notify-send";
}

/** Nobody looks back at these: quiet drops them rather than keeping them (Delivery.js isEphemeral). */
function ephemeral(notice: NoticeInput, transient: boolean): boolean {
  return transient || notice.app === "notify-send";
}

function record(notice: Notice, card?: number): void {
  const now = Date.now();
  const kept = store.history.filter((past) => (card === undefined || past.card !== card) && now - past.at < historyHours * 3600_000);
  store.history = [{ ...notice, id: store.nextPast++, card }, ...kept].slice(0, historyLimit);
}

/**
 * Shows NOTICE: a new card, or with REPLACES an update of the card that id is,
 * in place. ALWAYS gets it through do not disturb. Returns the card's id, or
 * null when quiet kept it off the screen.
 */
export function notify(input: NoticeInput, options: { always?: boolean; replaces?: number } = {}): number | null {
  const { always = false, replaces } = options;
  const { timeout = -1, transient = false, ...fields } = input;
  // The shell's own say something low, as omarchy-notification-send does by default: 5 s.
  const urgency = input.urgency ?? (input.app ? 1 : 0);
  const existing = replaces === undefined ? undefined : store.live.find((live) => live.notice.id === replaces);
  // An update to a card on screen changes it there, even under quiet: it was let through once.
  if (!existing && (store.quiet || store.fullscreen) && !bypassesQuiet(input, always)) {
    if (!ephemeral(input, transient)) {
      record({ ...fields, urgency, id: 0, at: Date.now() });
      changed();
    }
    return null;
  }
  const notice: Notice = { ...fields, urgency, id: existing ? existing.notice.id : store.nextId++, at: input.at ?? Date.now() };
  const duration = durationFor(urgency, timeout);
  const live: Live = { notice, duration, remaining: duration, since: store.held ? null : Date.now() };
  if (existing) store.live = store.live.map((each) => (each === existing ? live : each));
  else store.live = [live, ...store.live];
  if (!transient) record(notice, notice.id);
  changed();
  return notice.id;
}

/** Puts NOTICE in the history without showing it: for what the shell has already shown its own way. */
export function remember(input: NoticeInput): void {
  const { timeout: _timeout, transient: _transient, ...fields } = input;
  record({ ...fields, id: 0, at: input.at ?? Date.now() });
  changed();
}

/** Takes cards off the screen, telling their senders why. */
function close(ids: readonly number[], reason: Reason): void {
  const going = store.live.filter((live) => ids.includes(live.notice.id));
  if (!going.length) return;
  store.live = store.live.filter((live) => !ids.includes(live.notice.id));
  for (const live of going) {
    if (live.notice.remote !== undefined && !live.restored) send({ t: "closed", id: live.notice.remote, reason: closedBy[reason] });
  }
  changed();
}

/** Dismisses the card ID, as its ✕, a right or middle click or a key does. */
export function dismiss(id: number): void {
  close([id], "dismissed");
}

/**
 * Takes cards IDS off the screen into the history, as if their time were up:
 * what the control centre does to the cards as it opens, since it lists them.
 */
export function absorb(ids: readonly number[]): void {
  close(ids, "expired");
}

export function dismissAll(): void {
  close(
    store.live.map((live) => live.notice.id),
    "dismissed",
  );
}

/** The newest card on screen, or null. */
export function newest(): Notice | null {
  return store.live[0]?.notice ?? null;
}

/**
 * Runs the sender's action KEY of card ID ("default" for a click) and takes
 * the card away, as Omarchy does (invokeAction closes the card "activated").
 */
export function invoke(id: number, key: string): void {
  const live = store.live.find((each) => each.notice.id === id);
  if (!live) return;
  if (live.notice.remote !== undefined && !live.restored) send({ t: "action", id: live.notice.remote, key });
  close([id], "dismissed");
}

/** A card an application closed itself (CloseNotification). */
function closedBySender(remote: number): void {
  const live = store.live.find((each) => each.notice.remote === remote && !each.restored);
  if (live) close([live.notice.id], "closed");
  else send({ t: "closed", id: remote, reason: closedBy.closed });
}

/** Puts the last few of the history back on screen, or says there are none (Service.qml replayHistory). */
export function replayHistory(): void {
  const rows = store.history.slice(0, replayCount);
  if (rows.length === 0) {
    notify({ glyph: "\u{f009a}", title: "No recent notifications", urgency: 0, transient: true }, { always: true });
    return;
  }
  const now = Date.now();
  // Oldest first, so the newest ends on top.
  for (const row of [...rows].reverse()) {
    const { id: _id, card: _card, ...notice } = row;
    // The server lets a sent picture go with its card: past that, the app's icon or letter stands in.
    const image = notice.image && existsSync(notice.image) ? notice.image : undefined;
    const restored: Notice = { ...notice, image, id: store.nextId++, actions: undefined, hasDefault: false };
    const duration = row.urgency === 2 ? 0 : replayGrace;
    store.live = [{ notice: restored, duration, remaining: duration, since: store.held ? null : now, restored: true }, ...store.live];
  }
  changed();
}

/** Takes one entry out of the history. */
export function forget(id: number): void {
  store.history = store.history.filter((past) => past.id !== id);
  changed();
}

export function clearHistory(): void {
  store.history = [];
  changed();
}

// ---------------------------------------------------------------- body markup

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** One pass of entity decoding; senders stack escapes, so it runs up to three times (Markup.js). */
function decodeOnce(text: string): string {
  return text
    .replace(/&#(\d{1,7});/g, (whole, n: string) => (Number(n) > 0 && Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : whole))
    .replace(/&#x([0-9a-f]{1,6});/gi, (whole, n: string) => {
      const code = parseInt(n, 16);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    })
    .replace(/&([a-z]+);/gi, (whole, name: string) => entities[name.toLowerCase()] ?? whole);
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const styles: Record<string, string> = { b: "b", strong: "b", i: "i", em: "i", u: "u", s: "s" };

/**
 * A body as the spec's markup reads (b, i, u, a, img, and entities) turned into
 * Pango markup that always parses: those tags kept, balanced, links underlined
 * in LINK color, images and every other tag dropped, everything else escaped.
 * Also the body as plain text.
 */
export function readBody(raw: string, link: string): { markup: string; plain: string } {
  let out = "";
  let plain = "";
  const open: string[] = [];
  // Tags first, on the raw text, so an escaped "&lt;b&gt;" stays text; a "<" that starts no tag ("<3") is text.
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;
  let at = 0;
  const text = (chunk: string) => {
    let decoded = chunk;
    for (let pass = 0; pass < 3; pass++) {
      const next = decodeOnce(decoded);
      if (next === decoded) break;
      decoded = next;
    }
    out += escape(decoded);
    plain += decoded;
  };
  for (const match of raw.matchAll(tag)) {
    text(raw.slice(at, match.index));
    at = match.index! + match[0].length;
    const [, closing, nameRaw, , selfClosing] = match;
    const name = nameRaw!.toLowerCase();
    if (name === "br") {
      out += "\n";
      plain += " ";
      continue;
    }
    const style = name === "a" ? "a" : styles[name];
    if (!style || selfClosing) continue;
    if (closing) {
      const index = open.lastIndexOf(style);
      if (index < 0) continue;
      // Close what was opened inside it too, so the markup nests.
      while (open.length > index) out += closeTag(open.pop()!);
    } else {
      open.push(style);
      out += style === "a" ? `<span underline="single"${link ? ` foreground="${link.slice(0, 7)}"` : ""}>` : `<${style}>`;
    }
  }
  text(raw.slice(at));
  while (open.length) out += closeTag(open.pop()!);
  return { markup: out.trim(), plain: plain.replace(/\s+/g, " ").trim() };
}

function closeTag(style: string): string {
  return style === "a" ? "</span>" : `</${style}>`;
}

// ---------------------------------------------------------------- icons

/** Icon themes looked in after the applications' own (iconFile), best first. */
const fallbackThemes = ["hicolor", "Adwaita", "AdwaitaLegacy", "breeze", "breeze-dark", "HighContrast"];
let iconIndex: Map<string, string> | null = null;
let indexing: Promise<void> | null = null;

/** Every icon of the fallback themes by name, the largest of each: built once, in the background. */
function indexIcons(): Promise<void> {
  indexing ??= (async () => {
    const found = new Map<string, { path: string; size: number }>();
    const data = [process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")];
    for (const theme of fallbackThemes) {
      for (const root of [join(homedir(), ".icons"), ...data.map((directory) => join(directory, "icons"))]) {
        const files = await readdir(join(root, theme), { recursive: true }).catch(() => [] as string[]);
        for (const file of files) {
          const match = /([^/]+)\.(png|svg)$/.exec(file);
          if (!match) continue;
          const size = file.includes("scalable") || match[2] === "svg" ? 512 : Number(/(\d+)x\d+|\/(\d+)\//.exec(file)?.slice(1).find(Boolean) ?? 0);
          const best = found.get(match[1]!);
          if (!best || size > best.size) found.set(match[1]!, { path: join(root, theme, file), size });
        }
      }
    }
    iconIndex = new Map([...found].map(([name, { path }]) => [name, path]));
  })();
  return indexing;
}

/** The desktop entry ID's icon name, read from its file. */
async function desktopIcon(id: string): Promise<string | null> {
  if (!id || id.includes("/")) return null;
  const home = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
  const roots = [home, ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")];
  for (const root of roots) {
    const text = await readFile(join(root, "applications", `${id.replace(/\.desktop$/, "")}.desktop`), "utf8").catch(() => null);
    const icon = text?.match(/^Icon=(.+)$/m)?.[1]?.trim();
    if (icon) return icon;
  }
  return null;
}

/** An icon NAME (a theme name or a path) as a file to draw. */
async function iconPath(name: string): Promise<string | null> {
  if (!name) return null;
  if (name.startsWith("/")) return existsSync(name) ? name : null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,255}$/.test(name)) return null;
  const app = iconFile(name);
  if (app) return app;
  await indexIcons();
  return iconIndex?.get(name) ?? null;
}

/** An application's icon, from what it sent: app_icon, then its desktop entry, then its name (Icons.js candidates). */
async function appIconFor(icon: string, desktop: string, app: string): Promise<string | null> {
  const slug = app.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  for (const name of [icon, desktop && (await desktopIcon(desktop)), desktop, app && app !== "notify-send" ? slug : ""]) {
    const found = name ? await iconPath(name) : null;
    if (found) return found;
  }
  return null;
}

// ---------------------------------------------------------------- the server

/** What notifyd.py says. */
type Incoming =
  | { t: "ready" }
  | { t: "taken"; owner: string }
  | { t: "close"; id: number }
  | {
      t: "notify";
      id: number;
      replaced: boolean;
      app: string;
      icon: string;
      summary: string;
      body: string;
      actions: [string, string][];
      urgency: 0 | 1 | 2;
      timeout: number;
      category: string;
      desktop: string;
      image: string | null;
      transient: boolean;
      resident: boolean;
      value: number | null;
      glyph: string;
    };

interface Daemon {
  child: ChildProcess | null;
  /** The helper's source as it ran, so a reload that changed it starts the new one. */
  version: string;
  users: number;
  idle: NodeJS.Timeout | null;
  retry: NodeJS.Timeout | null;
  failures: number;
  /** Ids on screen and the next free one, for a helper that takes over. */
  live: Set<number>;
  nextId: number;
  images: string;
  /** What was said in the log already, said once. */
  said: Set<string>;
  /** How the current module handles a message: a reload swaps it. */
  handle: (message: Incoming) => void;
  hooked: boolean;
}

const daemon = ((globalThis as { omarchyNotifyd?: Daemon }).omarchyNotifyd ??= {
  child: null,
  version: "",
  users: 0,
  idle: null,
  retry: null,
  failures: 0,
  live: new Set(),
  nextId: 1,
  images: join(process.env.XDG_RUNTIME_DIR || "/tmp", `omarchy-notifications-${process.pid}`),
  said: new Set(),
  handle: () => undefined,
  hooked: false,
});

function log(message: string): void {
  if (daemon.said.has(message)) return;
  daemon.said.add(message);
  console.error(`[omarchy] notifications: ${message}`);
}

function send(message: object): void {
  if (message && (message as { t?: string }).t === "closed") daemon.live.delete((message as { id: number }).id);
  daemon.child?.stdin?.write(`${JSON.stringify(message)}\n`);
}

function helperVersion(): string {
  try {
    return createHash("sha1").update(readFileSync(helperPath)).digest("hex");
  } catch {
    return "";
  }
}

/** Starts the helper; REPLACE takes the name over from an older one of ours. */
function start(replace: boolean): void {
  const args = ["-I", helperPath, "--images", daemon.images, "--first-id", String(daemon.nextId)];
  if (daemon.live.size) args.push("--live", [...daemon.live].join(","));
  if (replace) args.push("--replace");
  const previous = daemon.child;
  let child: ChildProcess;
  try {
    child = spawn("python3", args, { stdio: ["pipe", "pipe", "inherit"] });
  } catch {
    log("python3 could not be started; only the shell's own notifications show");
    return;
  }
  daemon.child = child;
  daemon.version = helperVersion();
  const started = Date.now();
  child.on("error", () => undefined);
  child.stdin?.on("error", () => undefined);
  createInterface({ input: child.stdout! }).on("line", (line) => {
    let message: Incoming;
    try {
      message = JSON.parse(line) as Incoming;
    } catch {
      return;
    }
    // The new one answers: the old one, if it still runs, has nothing left to do.
    if (previous && previous.exitCode === null) previous.kill();
    if (message.t === "notify") {
      daemon.live.add(message.id);
      daemon.nextId = Math.max(daemon.nextId, message.id + 1);
    }
    if (message.t === "ready") daemon.failures = 0;
    daemon.handle(message);
  });
  child.on("exit", () => {
    if (daemon.child !== child) return;
    daemon.child = null;
    if (daemon.users === 0) return;
    // A crash restarts it, ever more slowly if it keeps crashing at once; five in a row and it stays down.
    daemon.failures = Date.now() - started < 5000 ? daemon.failures + 1 : 0;
    if (daemon.failures >= 5) {
      log("the server keeps exiting (is python3-gobject installed?); only the shell's own notifications show");
      return;
    }
    daemon.retry = setTimeout(() => {
      daemon.retry = null;
      if (daemon.users > 0 && !daemon.child) start(false);
    }, 500 * 2 ** daemon.failures);
  });
}

function stop(): void {
  if (daemon.retry) clearTimeout(daemon.retry);
  daemon.retry = null;
  const child = daemon.child;
  daemon.child = null;
  // Its input ending is its cue: it gives the name up and removes the pictures.
  child?.stdin?.end();
}

/** What the server's messages do, in this version of the module. */
function handle(message: Incoming): void {
  if (message.t === "taken") log(`${message.owner} already serves org.freedesktop.Notifications; applications' notifications go there`);
  else if (message.t === "close") arrivals = arrivals.then(() => closedBySender(message.id));
  else if (message.t === "notify") arrivals = arrivals.then(() => arrive(message)).catch(() => undefined);
}

/** Arrivals in the order they came: one looking up its icon must not let a later one, or its own update, pass it. */
let arrivals: Promise<void> = Promise.resolve();

/** The link color bodies are written with: the accent of the theme in effect, set by the cards; until then, the text's own. */
let linkColor = "";
export function setLinkColor(color: string): void {
  linkColor = color;
}

async function arrive(message: Extract<Incoming, { t: "notify" }>): Promise<void> {
  // image-path may name a theme icon rather than a file (notify-send -i does): then it is the icon.
  const picture = message.image?.startsWith("/") ? message.image : null;
  const named = message.image && !picture ? message.image : "";
  const appIcon = await appIconFor(message.icon || named, message.desktop, message.app);
  const actions = message.actions.filter(([key, label]) => key && key !== "default" && !/^settings$/i.test(label || key));
  const body = message.body ? readBody(message.body, linkColor) : null;
  const card = store.live.find((live) => live.notice.remote === message.id && !live.restored);
  // A replacement of a card that went already is a new card, under the same id on the bus.
  const shown = notify(
    {
      app: message.app,
      title: message.summary,
      body: body?.plain || undefined,
      markup: body?.markup || undefined,
      appIcon: appIcon ?? undefined,
      image: picture && existsSync(picture) ? picture : undefined,
      glyph: message.glyph || undefined,
      urgency: message.urgency,
      actions: actions.map(([key, label]) => ({ key, label: label || key })),
      hasDefault: message.actions.some(([key]) => key === "default"),
      progress: message.value === null ? undefined : Math.max(0, Math.min(100, message.value)),
      remote: message.id,
      desktop: message.desktop || undefined,
      timeout: message.timeout,
      transient: message.transient,
    },
    { replaces: card?.notice.id },
  );
  // Kept off the screen by quiet: there is no card for the sender to wait on.
  if (shown === null) send({ t: "closed", id: message.id, reason: closedBy.other });
}

/**
 * Keeps the server running while the cards are mounted: the first user starts
 * it, the last lets it go a moment later, so a reload, which unmounts and
 * mounts again at once, keeps it and its bus name. A reload that changed the
 * helper starts the new one, which takes the name over from the old.
 */
export function attachServer(): () => void {
  daemon.handle = handle;
  daemon.users++;
  if (daemon.idle) clearTimeout(daemon.idle);
  daemon.idle = null;
  if (!daemon.hooked) {
    daemon.hooked = true;
    process.once("exit", () => {
      daemon.child?.kill();
      rmSync(daemon.images, { recursive: true, force: true });
    });
  }
  // The icon themes are read now, in the background, so the first card with an icon is not held up by them.
  void indexIcons();
  if (!daemon.child && !daemon.retry) start(false);
  else if (daemon.child && daemon.version !== helperVersion()) start(true);
  return () => {
    daemon.users--;
    if (daemon.users > 0) return;
    daemon.idle = setTimeout(() => {
      daemon.idle = null;
      if (daemon.users === 0) stop();
    }, 3000);
  };
}
