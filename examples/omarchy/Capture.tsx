/**
 * Capture (Print): pictures and recordings of the screen.
 *
 * Print turns the screen into a viewfinder: what is out of the frame loses its
 * color and dims, two hairlines cross at the pointer, and a loupe beside it
 * shows the pixels under it enlarged, the one that will be the frame's corner
 * marked. Moving over a window frames it; a press takes that window, a drag
 * takes the area dragged, and Return takes the whole screen. Tab goes through
 * what it takes, as Omarchy's capture menu lists them: a picture, a recording,
 * a color, the text in an area, the QR code in one.
 *
 * A picture is saved in Pictures and copied; it leaves the place
 * it was taken from for a card in the screen's corner, which a press opens. A
 * recording goes on until its chip on the bar is pressed, or Super+Print: the
 * area is edged while it runs, and the clip is saved in Videos and shown on
 * the same card. Both are named and kept where Omarchy keeps its own. Neither has the night light's warmth in it.
 * The card says what Omarchy's notification says, and has its buttons: Open
 * and Edit for a picture, Open and Cut for a recording.
 *
 * The color (Super+Print, Omarchy's color picker) is the pixel the loupe marks:
 * a press copies it as hex. The text in an area is read by tesseract and the
 * QR code by zbarimg, and what they read is copied, as Omarchy's
 * omarchy-capture-text and omarchy-capture-qr copy it.
 *
 * The compositor only renders and reads the pixels; encoding the PNG is a
 * worker's and the clip's is ffmpeg's (system/recorder.ts).
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Box,
  copyData,
  Image,
  instant,
  launch,
  paintShader,
  Rect,
  scale,
  Screen,
  screenshot,
  translate,
  tween,
  useCamera,
  useKeyboardGrab,
  type Motion,
  type Rectangle,
  type Shading,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { Pressable } from "proscenium/ui";
import { config } from "./config.js";
import { useMeta } from "../meta/MetaProvider.js";
import { shownBoxes } from "./Grouping.js";
import { encodeShot } from "./system/pngencode.js";
import { nightTint, useSession, useSurfaceIs, type CaptureMode, type SessionValue } from "./session.js";
import { alpha, iconSize, useLook, type Look } from "./style.js";
import { advance } from "./system/glyphs.js";
import { call } from "./system/exec.js";
import { SoundUnavailable, startRecording, type AudioSource, type Recording } from "./system/recorder.js";
import { dockMetrics } from "./DesktopDock.js";
import { Button, Card, Icon, innerRadius, Keycap, Label, type GlyphName } from "./ui.js";

/** Where pictures are saved: Omarchy's place for them, and its name for it. */
const screenshotDirectory = process.env.OMARCHY_SCREENSHOT_DIR ?? process.env.XDG_PICTURES_DIR ?? join(homedir(), "Pictures");

/** Where recordings are saved, likewise. */
export const recordingDirectory = process.env.OMARCHY_SCREENRECORD_DIR ?? process.env.XDG_VIDEOS_DIR ?? join(homedir(), "Videos");

type Mode = CaptureMode;

/** What the viewfinder goes through with Tab, in the order of Omarchy's capture menu. */
const modes: readonly Mode[] = ["picture", "recording", "color", "text", "qr"];

/** What each is called on the viewfinder's toolbar, and its mark: Omarchy's menu's names and icons. */
const modeLabels: Record<Mode, { label: string; icon: GlyphName }> = {
  picture: { label: "Picture", icon: "camera" },
  recording: { label: "Recording", icon: "circle" },
  color: { label: "Color", icon: "eyedropper" },
  text: { label: "Text", icon: "textScan" },
  qr: { label: "QR Code", icon: "qrcode" },
};

/** What a recording hears: Omarchy's choices, none by default. */
export type RecordingAudio = "none" | "desktop" | "microphone";

const audioLabels: Record<RecordingAudio, string> = { none: "No audio", desktop: "Desktop audio", microphone: "Desktop + mic" };
const audioSources: Record<RecordingAudio, AudioSource[]> = { none: [], desktop: ["desktop"], microphone: ["desktop", "microphone"] };

/** What was just taken: the card that shows it. */
interface Taken {
  kind: "picture" | "recording";
  /** The file a press opens. */
  path: string;
  /** The picture the card shows: the picture itself, or a recording's first frame. */
  thumb: string;
  /** Where on the screen it was taken from. */
  from: Rectangle;
  /** Its size, or its length. */
  detail: string;
  /** Which one it is: a new one flies anew. */
  serial: number;
}

interface CaptureState {
  /** The recording under way: its area on the screen, or null for the whole screen. */
  recording: { area: Rectangle | null; startedAt: number } | null;
  taken: Taken | null;
  /** The area of a recording that has ended and is being written: its edge stays until its card comes. */
  ending?: Rectangle | null;
  /** A picture is being taken: the night light is lifted while the screen is read. */
  bare: boolean;
  /** What the next recording hears. */
  audio: RecordingAudio;
}

interface Store {
  state: CaptureState;
  recorder: Recording | null;
  serial: number;
  listeners: Set<() => void>;
}

// Kept on the process, not the module: a reload of the world loads this file anew, and a recording
// under way must still be there to be stopped.
const store = ((globalThis as { omarchyCapture?: Store }).omarchyCapture ??= {
  state: { recording: null, taken: null, bare: false, audio: "none" },
  recorder: null,
  serial: 0,
  listeners: new Set(),
});

function set(next: Partial<CaptureState>) {
  store.state = { ...store.state, ...next };
  for (const listener of store.listeners) listener();
}
function subscribe(listener: () => void) {
  store.listeners.add(listener);
  return () => void store.listeners.delete(listener);
}

// A store kept from before recordings had sound hears none.
store.state.audio ??= "none";

/** What is being recorded, what was last taken, and whether a picture is being taken now. */
export function useCapture(): CaptureState {
  return useSyncExternalStore(subscribe, () => store.state);
}

/** "2026-10-05_14-30-00": local time as Omarchy stamps its captures. */
function stamp(): string {
  return new Date().toLocaleString("sv-SE").replaceAll(":", "-").replace(" ", "_");
}

function whole(session: SessionValue): Rectangle {
  return { x: 0, y: 0, width: session.output.width, height: session.output.height };
}

/** "0:07": minutes and seconds. */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

/** How long the card of what was taken stays: a recording's as long as Omarchy's notification of it, 10 seconds. */
const cardSeconds = { picture: 5, recording: 10 } as const;

/** Shows the card for TAKEN, in place of the one before it. */
function show(taken: Omit<Taken, "serial">): void {
  const mine = ++store.serial;
  set({ taken: { ...taken, serial: mine } });
  setTimeout(() => store.state.taken?.serial === mine && set({ taken: null }), cardSeconds[taken.kind] * 1000);
}

/** Whether COMMAND is on the PATH. */
function present(command: string): boolean {
  return (process.env.PATH ?? "").split(":").some((directory) => directory !== "" && existsSync(join(directory, command)));
}

/** What the card's second button does, where Omarchy's tool for it is installed: Edit a picture in omasnap, Cut a recording in omacut. */
function secondAction(kind: Taken["kind"]): { label: string; command: (path: string) => string[] } | null {
  if (kind === "picture") return present("omasnap") ? { label: "Edit", command: (path) => ["omasnap", "--file", path] } : null;
  return present("omacut") ? { label: "Cut", command: (path) => ["omacut", path] } : null;
}

/** Opens PATH as Omarchy's Open button does: in omaview, where it is installed. */
function openTaken(path: string): void {
  launch(present("omaview") ? ["omaview", "open", path] : ["xdg-open", path]);
}

/**
 * Hands INPUT to COMMAND, which may stay on in the background (wl-copy does, to
 * keep the selection): whether it took it. Its output is not waited for.
 */
function hand(command: string, args: string[], input: Uint8Array): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], timeout: 5000 });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** "12.4 MB": a size as Omarchy's recording notification gives it, in thousands. */
function sizeOf(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

/** Runs COMMAND with INPUT on its standard input, for at most SECONDS: what it printed, or null if it failed. */
function pipe(command: string, args: string[], input: Uint8Array, seconds = 20): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"], timeout: seconds * 1000 });
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code === 0 ? Buffer.concat(out).toString("utf8") : null));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Long enough for a change of the scene to be drawn before the screen is read. */
const oneFrame = 34;

/** A picture as it was taken: where it was saved, its PNG, and its size in pixels. */
export interface Snap {
  path: string;
  png: Uint8Array;
  width: number;
  height: number;
}

/**
 * Reads AREA of the screen, or all of it, without the shell's own passing
 * things (the night light, the card of the picture before), and saves it in
 * Pictures. ONREAD is called as soon as the screen is read; ONTHUMB, with a
 * small copy of the picture in a file, a few milliseconds after, while the
 * picture itself is still being made (system/pngencode.ts, off the event loop).
 */
export async function snap(
  session: SessionValue,
  area: Rectangle | null,
  onRead?: () => void,
  onThumb?: (thumb: string, taking: Omit<Snap, "png">) => void,
): Promise<Snap> {
  const shot = await read(session, area);
  const { width, height } = shot;
  // The screen is read: the rest takes a moment, which whoever shows a shutter does not wait for.
  onRead?.();
  const path = join(screenshotDirectory, `screenshot-${stamp()}.png`);
  const serial = ++thumbs;
  const png = await encodeShot(
    shot,
    onThumb && {
      longest: thumbLongest,
      onThumb: (small) => {
        const thumb = join(tmpdir(), `omarchy-screenshot-${process.pid}-${serial}.png`);
        void writeFile(thumb, small).then(() => {
          if (shotThumb) void rm(shotThumb, { force: true });
          shotThumb = thumb;
          onThumb(thumb, { path, width, height });
        });
      },
    },
  );
  await mkdir(screenshotDirectory, { recursive: true });
  await writeFile(path, png);
  return { path, png, width, height };
}

/**
 * The card's copy of the last picture: the side it is made at, the file it is
 * in, and how many there have been. Half a 1920-pixel screen: the card starts
 * its flight the picture's own size, where a smaller copy shows soft.
 */
const thumbLongest = 960;
let shotThumb: string | null = null;
let thumbs = 0;

/** Reads AREA of the screen, or all of it, as it is without the shell's own passing things. */
async function read(session: SessionValue, area: Rectangle | null) {
  // The night light is the shell's own drawing: lifted for the frame that is read, so it is not in the picture.
  set({ bare: true });
  await sleep(oneFrame);
  // So is the card of the picture before this one, which this one then replaces.
  return screenshot({ output: session.output.name, ...(area ? { region: area } : null) }).finally(() => set({ bare: false, taken: null }));
}

/**
 * Takes a picture of AREA of the screen, or of all of it: shown on a card as
 * soon as its small copy is made, then copied and saved as the picture itself
 * is ready, a tenth of a second or so later.
 */
export async function shoot(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const dimensions = ({ width, height }: { width: number; height: number }) => `${width} × ${height}`;
    const from = area ?? whole(session);
    const taken = await snap(session, area, undefined, (thumb, taking) => show({ kind: "picture", path: taking.path, thumb, from, detail: dimensions(taking) }));
    const size = dimensions(taken);
    await copyData("image/png", taken.png);
    session.remember({ icon: "camera", title: "Screenshot saved and copied", body: `${size} · ${basename(screenshotDirectory)}` });
  } catch (error) {
    session.notify({ icon: "camera", title: "Screenshot failed", body: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The ffmpeg filter that takes the night light's warmth back out of a frame:
 * each channel divided by what the light leaves of it. Exact for the warmth
 * there is when the recording starts; a change of it mid-recording shows.
 */
function unwarm(session: SessionValue): string | undefined {
  if (!session.night.on) return undefined;
  const [, green, blue] = nightTint(session.night).map((left) => 1 / Math.max(left, 0.01));
  return `colorchannelmixer=gg=${green!.toFixed(4)}:bb=${blue!.toFixed(4)}`;
}

/** Starts recording AREA of the screen, or all of it, with the sound chosen for it. */
export async function record(session: SessionValue, area: Rectangle | null): Promise<void> {
  if (store.recorder) return;
  try {
    const path = join(recordingDirectory, `screenrecording-${stamp()}.mp4`);
    const source = { output: session.output.name, ...(area ? { region: area } : null) };
    const audio = store.state.audio;
    try {
      store.recorder = await startRecording(source, path, unwarm(session), audioSources[audio]);
    } catch (error) {
      if (!(error instanceof SoundUnavailable)) throw error;
      // As Omarchy does when a sound cannot be added: it records all the same, and says so.
      store.recorder = await startRecording(source, path, unwarm(session));
      session.notify({ icon: "microphoneOff", title: `Recording without ${audio === "desktop" ? "desktop" : "desktop and microphone"} audio`, body: "No sound server answered" });
    }
    set({ recording: { area, startedAt: store.recorder.startedAt } });
  } catch (error) {
    store.recorder = null;
    session.notify({ icon: "camera", title: "Recording failed", body: error instanceof Error ? error.message : String(error) });
  }
}

/** The picture a recording's card shows: one at a time, each under a name of its own so it is read anew. */
let still: string | null = null;

/** Ends the recording under way, and shows it on a card with its first frame. */
export async function stopRecording(session: SessionValue): Promise<void> {
  const running = store.recorder;
  const area = store.state.recording?.area ?? null;
  if (!running) return;
  store.recorder = null;
  set({ recording: null, ending: area });
  try {
    const clip = await running.stop();
    const bytes = await stat(clip.path).then((file) => file.size).catch(() => 0);
    // "1:07 · 12.4 MB", as Omarchy's notification of a recording has it.
    const length = `${clock(clip.seconds)} · ${sizeOf(bytes)}`;
    const thumb = join(tmpdir(), `omarchy-screencast-${process.pid}-${store.serial + 1}.png`);
    // The picture is from 0.2 s in, as Omarchy's preview is: the first frame may be the one before the chooser went.
    const at = clip.seconds > 0.4 ? ["-ss", "0.2"] : [];
    const framed = await call("ffmpeg", ["-v", "error", "-y", ...at, "-i", clip.path, "-frames:v", "1", thumb], 10);
    if (still) void rm(still, { force: true });
    still = framed.ok ? thumb : null;
    if (framed.ok) show({ kind: "recording", path: clip.path, thumb, from: area ?? whole(session), detail: length });
    const told = { icon: "circle", title: "Screen recording saved", body: `${length} · ${basename(recordingDirectory)}` } as const;
    if (framed.ok) session.remember(told);
    else session.notify(told);
  } catch (error) {
    session.notify({ icon: "camera", title: "Recording failed", body: error instanceof Error ? error.message : String(error) });
  } finally {
    set({ ending: null });
  }
}

/** Print: the chooser, or the end of the recording under way. A color, text or a QR code is taken while a recording runs. */
export function toggleCapture(session: SessionValue, mode: Mode): void {
  if (store.state.recording && (mode === "picture" || mode === "recording")) void stopRecording(session);
  else session.toggle({ kind: "capture", mode });
}

/** Omarchy's color picker (Super+Print): the viewfinder, a press copying the pixel's hex. Again, it goes. */
export function pickColor(session: SessionValue): void {
  toggleCapture(session, "color");
}

/** Omarchy's "Extract text (OCR)" (Super+Ctrl+Print): the text in an area, copied. */
export function captureText(session: SessionValue): void {
  toggleCapture(session, "text");
}

/** Omarchy's Capture › QR Code: the QR code in an area, read and copied. */
export function captureQr(session: SessionValue): void {
  toggleCapture(session, "qr");
}

/** What the next recording hears, as Omarchy's Screenrecord menu chooses it. */
export function setRecordingAudio(audio: RecordingAudio): void {
  set({ audio });
}

/** Omarchy's Screenrecord › With no audio, With desktop audio, With desktop + microphone audio: the chooser for a recording that hears AUDIO. */
export function recordWithAudio(session: SessionValue, audio: RecordingAudio): void {
  set({ audio });
  if (store.state.recording) void stopRecording(session);
  else session.open({ kind: "capture", mode: "recording" });
}

/** The pixel at POINT on the screen as "#RRGGBB", copied, as hyprpicker -a copies it. */
async function takeColor(session: SessionValue, point: { x: number; y: number }): Promise<void> {
  try {
    // The compositor reads no less than 8 by 8: the block is read from the point, or up to it near the
    // screen's right and bottom edges, and the point's pixel picked out of it, the one the loupe marks.
    const side = 8;
    const x = Math.max(0, Math.min(Math.floor(point.x), session.output.width - side));
    const y = Math.max(0, Math.min(Math.floor(point.y), session.output.height - side));
    const shot = await read(session, { x, y, width: side, height: side });
    const scale = shot.width / side;
    const at = (Math.round((Math.floor(point.y) - y) * scale) * shot.width + Math.round((Math.floor(point.x) - x) * scale)) * 4;
    const [red, green, blue] = shot.pixels.slice(at, at + 3);
    const hex = `#${[red, green, blue].map((value) => (value ?? 0).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    await copyData("text/plain;charset=utf-8", new TextEncoder().encode(hex));
    session.notify({ icon: "eyedropper", title: "Color copied", body: hex }, true);
  } catch (error) {
    session.notify({ icon: "eyedropper", title: "No color picked", body: error instanceof Error ? error.message : String(error) });
  }
}

/** A line of what was copied, for its notification: the start of its first lines, on one. */
function excerpt(text: string, longest = 80): string {
  const line = text.split("\n").map((each) => each.trim()).filter((each) => each !== "").join(" ⏎ ");
  return line.length > longest ? `${line.slice(0, longest - 1)}…` : line;
}

/** The text in AREA, or on the whole screen, read by tesseract as Omarchy's omarchy-capture-text reads it, and copied. */
async function takeText(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const png = await encodeShot(await read(session, area));
    const languages = process.env.OMARCHY_OCR_LANGS || "eng";
    const args = ["stdin", "stdout", "--oem", "1", "--psm", "6", "-l", languages, "--dpi", "300", "-c", "preserve_interword_spaces=1"];
    const text = (await pipe("tesseract", args, png, 30))?.replace(/\s+$/, "") ?? null;
    if (text === null) {
      session.notify({ icon: "textScan", title: "Text could not be read", body: present("tesseract") ? "tesseract failed" : "tesseract is not installed" });
      return;
    }
    if (text === "") {
      session.notify({ icon: "textScan", title: "No text found", body: "Select an area with text in it" });
      return;
    }
    await copyData("text/plain;charset=utf-8", new TextEncoder().encode(text));
    session.notify({ icon: "textScan", title: "Copied text from selection to clipboard", body: excerpt(text) }, true);
  } catch (error) {
    session.notify({ icon: "textScan", title: "Text could not be read", body: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The QR code in AREA, or on the whole screen, read by zbarimg as Omarchy's
 * omarchy-capture-qr reads it: QR codes only, so text on the screen is never
 * taken for a barcode. It is copied marked secret, so the clipboard's history
 * does not keep it, and the notification does not show it: a QR code often
 * carries a secret, as a two-factor code's setup does. A link only says where
 * it goes.
 */
async function takeQr(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const png = await encodeShot(await read(session, area));
    const found = (await pipe("zbarimg", ["-q", "--raw", "-Sdisable", "-Sqrcode.enable", "-"], png))?.replace(/\n$/, "") ?? "";
    if (found === "") {
      session.notify({ icon: "qrcode", title: "No QR code found", body: "Select a region containing a QR code" });
      return;
    }
    if (!(await hand("wl-copy", ["--sensitive"], new TextEncoder().encode(found)))) await copyData("text/plain;charset=utf-8", new TextEncoder().encode(found));
    const link = /^https?:\/\/([^/?#]+)/i.exec(found);
    session.notify({ icon: "qrcode", title: "QR code copied to clipboard", body: link ? `A link to ${link[1]}` : undefined }, true);
  } catch (error) {
    session.notify({ icon: "qrcode", title: "QR code could not be read", body: error instanceof Error ? error.message : String(error) });
  }
}

/** Pixels a side of the loupe shows: odd, so one is in the middle. */
const loupeCells = 19;

/**
 * The viewfinder. Out of `hole` (a box: x, y, width, height) the screen keeps
 * a third of its color and is shaded with `shade`; the hole is left as it is,
 * edged with a line in `line` and held at its corners by brackets twice as
 * thick. `held` is how much of that edge shows: none before there is a hole.
 * An area's edge is a pixel just outside it; a window's (`band` its border's
 * width) lies on the window's own border, inside the hole, in its place.
 *
 * Two hairlines cross the screen at `aim`, the pointer, by as much as `cross`
 * says. The loupe is a square at `loupe`, shown by as much as `lens` says: the
 * screen's pixels around the aim, each a block `cell` to a side, ruled apart,
 * the one under the aim outlined.
 */
const viewfinder = paintShader({
  uniforms: { hole: 4, shade: 4, line: 4, held: 1, band: 1, aim: 2, cross: 1, loupe: 2, cell: 1, lens: 1, show: 1 },
  reads: { backdrop: true },
  gate: { uniform: "show" },
  source: `
const float cells = ${loupeCells}.0;

vec4 paint(vec2 position) {
  vec3 seen = backdrop(position).rgb;
  vec2 half_size = hole.zw * 0.5;
  vec2 inside = half_size - abs(position - hole.xy - half_size);
  /* How far out of the hole, in the node's units: negative in it. */
  float out_by = -min(inside.x, inside.y);
  float outside = clamp(out_by / pixel + 0.5, 0.0, 1.0);
  float grey = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  vec3 color = mix(seen, mix(mix(seen, vec3(grey), 0.68), shade.rgb, shade.a), outside);

  /* The hairlines: one output pixel each, through the pixel under the aim. */
  vec2 off = abs(position - aim - 0.5 * pixel);
  float hair = clamp(1.0 - min(off.x, off.y) / pixel, 0.0, 1.0) * cross * 0.34;
  color = mix(color, line.rgb, hair * line.a);

  /* The hole's edge and the brackets, the stretches of it within 12 of a corner, twice as thick: just outside an
     area; over a window's border, inside it. */
  float corner = step(max(inside.x, inside.y), 12.0 + band);
  float outer = outside * clamp((mix(1.0, 2.0, corner) - out_by) / pixel + 0.5, 0.0, 1.0);
  float inner = (1.0 - outside) * clamp((band * mix(1.0, 2.0, corner) + out_by) / pixel + 0.5, 0.0, 1.0);
  float edge = mix(outer, inner, step(0.5, band)) * held * line.a;
  color = mix(color, line.rgb, edge);

  /* The loupe. */
  vec2 at = position - loupe;
  float side = cells * cell;
  if (lens > 0.0 && at.x >= -1.0 && at.y >= -1.0 && at.x < side + 1.0 && at.y < side + 1.0) {
    vec3 glass;
    if (at.x < 0.0 || at.y < 0.0 || at.x >= side || at.y >= side) {
      /* Its frame. */
      glass = line.rgb;
    } else {
      vec2 which = floor(at / cell) - floor(cells * 0.5);
      glass = backdrop((floor(aim / pixel) + 0.5 + which) * pixel).rgb;
      /* Where in its block, in output pixels, and how many a block has. */
      vec2 within = fract(at / cell) * cell / pixel;
      float block = cell / pixel;
      float light = dot(glass, vec3(0.2126, 0.7152, 0.0722));
      /* Ruled: the first output pixel of each block, toward white on dark and toward black on light. */
      float rule = max(step(within.x, 1.0), step(within.y, 1.0));
      glass = mix(glass, vec3(step(light, 0.5)), rule * 0.14);
      /* The pixel under the aim, outlined. */
      if (which == vec2(0.0)) {
        float ring = max(max(step(within.x, 1.0), step(block - 1.0, within.x)), max(step(within.y, 1.0), step(block - 1.0, within.y)));
        glass = mix(glass, line.rgb, ring);
      }
    }
    color = mix(color, glass, lens);
  }
  return vec4(mix(seen, color, show), 1.0);
}
`,
});

/** MOTION, starting DELAY seconds later. */
function later(motion: Motion, delay: number): Motion {
  return delay <= 0 || motion.type === "instant" ? motion : { ...motion, delay: (motion.delay ?? 0) + delay };
}

/** A press that moves less than this is a press, not a drag. */
const dragSlop = 6;

/** The box, on the screen, of the one of WINDOWS under the screen point (X, Y): the smallest one there. */
function windowAt(x: number, y: number, windows: readonly number[], toScreen: (box: Rectangle) => Rectangle, screen: Rectangle): Rectangle | null {
  let found: Rectangle | null = null;
  for (const id of windows) {
    const box = shownBoxes.get(id);
    if (!box) continue;
    const on = toScreen(box);
    if (x < on.x || y < on.y || x >= on.x + on.width || y >= on.y + on.height) continue;
    if (on.x + on.width <= 0 || on.y + on.height <= 0 || on.x >= screen.width || on.y >= screen.height) continue;
    if (!found || on.width * on.height < found.width * found.height) found = on;
  }
  return found;
}

/** BOX kept to the screen, on whole pixels. */
function onScreen(box: Rectangle, screen: Rectangle): Rectangle {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  return { x, y, width: Math.min(screen.width, Math.round(box.x + box.width)) - x, height: Math.min(screen.height, Math.round(box.y + box.height)) - y };
}

/** A button's width for LABEL beside its mark, so a choice made bold does not move what follows it. */
function buttonWidth(look: Look, label: string): number {
  return Math.ceil(label.length * look.type.body * advance) + look.px(14) + look.space.md + 2 * look.size.controlPadX + look.px(6);
}

/** A key and what it does, on the chooser's toolbar. */
function Hint({ keys, does }: { keys: string; does: string }) {
  const look = useLook();
  return (
    <Box flexDirection="row" alignItems="center" gap={look.space.md} flexShrink={0}>
      <Keycap>{keys}</Keycap>
      <Label role="small" tone="text">
        {does}
      </Label>
    </Box>
  );
}

function Chooser({ mode }: { mode: Mode }) {
  const session = useSession();
  const look = useLook();
  const camera = useCamera(session.output.name);
  const screen = whole(session);
  // The windows of what is on screen, a workspace or the canvas: those of the others lie elsewhere in the same world.
  const meta = useMeta();
  const room = meta.outputs[0] ? meta.enteredRoom(meta.outputs[0]) : null;
  const showing = room === null ? [] : meta.windowsOf(room);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [dragged, setDragged] = useState<Rectangle | null>(null);
  const [hovered, setHovered] = useState<Rectangle | null>(null);
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
  // Put away, it fades, whatever put it away; taking, it is gone at once, so that it is not in what is taken.
  const [taking, setTaking] = useState<{ area: Rectangle | null } | null>(null);
  useEffect(() => {
    if (!taking) return;
    session.close();
    const { area } = taking;
    const go = {
      picture: () => shoot(session, area),
      recording: () => record(session, area),
      color: () => area && takeColor(session, area),
      text: () => takeText(session, area),
      qr: () => takeQr(session, area),
    }[mode];
    setTimeout(() => void go(), oneFrame);
  }, [taking]);
  const { audio } = useCapture();
  // A color is a point: no window or area is framed for it, only the pixel the loupe marks.
  const framing = mode !== "color";
  // The card of what was taken last goes as the chooser comes: it is not part of what is taken next.
  useEffect(() => {
    set({ taken: null });
  }, []);

  const zoom = camera?.zoom ?? 1;
  // A window's border is part of its picture; the viewfinder's edge lies on it.
  const border = Math.round(config.border * zoom);
  const toScreen = (box: Rectangle): Rectangle => {
    const [cx, cy] = [camera?.x ?? screen.width / 2, camera?.y ?? screen.height / 2];
    // On whole pixels, as the window is drawn: its edges are where the hole's are.
    const x = Math.round((box.x - cx) * zoom + screen.width / 2) - border;
    const y = Math.round((box.y - cy) * zoom + screen.height / 2) - border;
    return {
      x,
      y,
      width: Math.round((box.x + box.width - cx) * zoom + screen.width / 2) + border - x,
      height: Math.round((box.y + box.height - cy) * zoom + screen.height / 2) + border - y,
    };
  };

  /** Puts the chooser away and, once it is off the screen, takes AREA. */
  const take = (area: Rectangle | null) => setTaking({ area });

  /** The next of what it takes, STEP along (-1: back), around. */
  const cycle = (step: number) => modes[(modes.indexOf(mode) + step + modes.length) % modes.length]!;
  const nextAudio = (): RecordingAudio => (audio === "none" ? "desktop" : audio === "desktop" ? "microphone" : "none");

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Return" || event.key === "KP_Enter") {
      if (framing) take(null);
    } else if (event.key === "Tab" || event.key === "ISO_Left_Tab") session.open({ kind: "capture", mode: cycle(event.modifiers.includes("shift") || event.key === "ISO_Left_Tab" ? -1 : 1) });
    else if (mode === "recording" && event.key.toLowerCase() === "a" && !event.repeat) setRecordingAudio(nextAudio());
  });

  // On whole pixels from the first, so its edges are crisp while it is dragged and it is what is taken.
  const areaTo = (event: StagePointerEvent): Rectangle | null => {
    if (!start) return null;
    const [x0, y0, x1, y1] = [start.x, start.y, event.screenX, event.screenY].map(Math.round) as [number, number, number, number];
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
  };

  function point(event: StagePointerEvent) {
    const area = areaTo(event);
    setAim({ x: Math.round(event.screenX), y: Math.round(event.screenY) });
    if (!framing) return;
    if (area && Math.max(area.width, area.height) >= dragSlop) setDragged(area);
    else if (!start) setHovered(windowAt(event.screenX, event.screenY, showing, toScreen, screen));
  }

  const margin = look.size.edgeMargin;
  const toolbarHeight = look.size.control + 2 * look.space.lg + 2;
  // The edge margin from the screen's bottom, or from the dock's top where the dock is out.
  const dock = session.dock.visibility === "always" || (session.dock.visibility === "first-app" && showing.length === 0);
  const toolbarTop = screen.height - toolbarHeight - margin - (dock && !look.touch ? dockMetrics(look).cell : 0);

  // The loupe: beside the pointer, below and to its right, or on the other side where the screen or the toolbar ends.
  const cell = look.px(6);
  const side = loupeCells * cell;
  const beside = look.px(20);
  const loupe = aim && {
    x: aim.x + beside + side + 1 > screen.width - margin ? aim.x - beside - side : aim.x + beside,
    y: aim.y + beside + side + 1 > toolbarTop - margin ? aim.y - beside - side : aim.y + beside,
  };

  const hole = framing ? (dragged ?? hovered) : null;
  const ink = mode === "recording" ? look.color.red : look.color.accent;
  const veil = useMemo<Shading>(
    () => ({
      id: "viewfinder",
      shader: viewfinder,
      uniforms: {
        hole: hole ? [hole.x, hole.y, hole.width, hole.height] : [screen.width / 2, screen.height / 2, 0, 0],
        shade: look.color.scrim,
        line: ink,
        held: hole ? 1 : 0,
        // A window's edge lies on its border; an area's, outside it.
        band: hole && !dragged ? border : 0,
        aim: aim ? [aim.x, aim.y] : [0, 0],
        // The hairlines aim; once an area is being dragged its own edge does.
        cross: aim && !dragged ? 1 : 0,
        loupe: loupe ? [loupe.x, loupe.y] : [0, 0],
        cell,
        lens: loupe ? 1 : 0,
        show: 1,
      },
      // Dragged, the hole keeps to the pointer; from window to window it travels. What follows the pointer keeps to it.
      transition: { default: look.motion.quick, hole: dragged ? instant : look.motion.layout, aim: instant, loupe: instant },
    }),
    [hole, aim, dragged !== null, look, ink, cell, loupe?.x, loupe?.y, screen.width, screen.height, border],
  );

  // The viewfinder comes and goes by how much of itself it shows over the screen.
  const unseen = { shaders: { viewfinder: { show: 0 } } };
  const lowered = { opacity: 0, transform: translate(0, look.px(10)) };
  const size = hole && `${Math.round(hole.width)} × ${Math.round(hole.height)}`;
  // The size's tag: outside the hole, clear of its edge and brackets, over its top left corner; under its bottom left
  // where the bar is in the way; inside its top left where neither has room (an area the screen's height). Kept on the
  // screen at the edge margin, however small the hole or near the screen's side.
  const tagHeight = look.px(20);
  const tagWidth = size ? Math.ceil(size.length * look.type.small * advance) + 2 * look.space.md + 2 : 0;
  // Clear of the edge: an area's lies outside it, its brackets two pixels; a window's inside, its brackets twice its border.
  const clearance = look.space.md + (hole && !dragged ? 0 : 2);
  const within = 2 * border + look.space.md;
  const outside = hole && (hole.y - clearance - tagHeight >= look.barHeight + margin ? "above" : hole.y + hole.height + clearance + tagHeight <= toolbarTop - margin ? "below" : null);
  const tag = hole && {
    // Square with the edge's outer side: an area's brackets stand two pixels out of it.
    x: Math.max(margin, Math.min(outside ? hole.x - (dragged ? 2 : 0) : hole.x + within, screen.width - margin - tagWidth)),
    y: outside === "above" ? hole.y - clearance - tagHeight : outside === "below" ? hole.y + hole.height + clearance : Math.max(hole.y, look.barHeight) + within,
  };

  return (
    <>
      <Rect
        width={screen.width}
        height={screen.height}
        cursor="crosshair"
        shaders={[veil]}
        initial={unseen}
        exit={taking ? undefined : unseen}
        onPointerDown={(event) => {
          setStart({ x: event.screenX, y: event.screenY });
          setDragged(null);
        }}
        // Where the pointer already is as the chooser comes is aimed at as well.
        onPointerEnter={point}
        onPointerMove={point}
        onPointerUp={(event) => {
          const area = areaTo(event);
          setStart(null);
          if (!framing) take({ x: Math.round(event.screenX), y: Math.round(event.screenY), width: 1, height: 1 });
          else if (area && Math.max(area.width, area.height) >= dragSlop) take(onScreen(area, screen));
          else if (hovered) take(onScreen(hovered, screen));
        }}
        onPointerLeave={() => !start && setAim(null)}
      />
      {/* The hole's size: over its top left corner, or in it where the bar is in the way. */}
      {tag && size && (
        <Box
          x={tag.x}
          y={tag.y}
          width={tagWidth}
          height={tagHeight}
          paddingX={look.space.md}
          radius={innerRadius(look)}
          fill={alpha(look.color.background, 0.92)}
          border={{ width: 1, color: alpha(ink, 0.6) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          exit={taking ? undefined : { opacity: 0 }}
          transition={{ default: dragged ? instant : look.motion.layout, opacity: look.motion.quick, border: look.motion.quick }}
        >
          <Label role="small" tone="bright">
            {size}
          </Label>
        </Box>
      )}
      {/* The toolbar, in the middle under everything it could be taken of. */}
      <Box
        x={0}
        y={toolbarTop}
        width={screen.width}
        height={toolbarHeight}
        flexDirection="row"
        justifyContent="center"
        interactive={false}
        initial={lowered}
        exit={taking ? undefined : { ...lowered, transition: look.motion.popupOut }}
        transition={{ default: look.motion.popupIn }}
      >
        <Card
          variant="menu"
          height={toolbarHeight}
          padding={look.space.lg}
          flexDirection="row"
          alignItems="center"
          gap={look.space.md}
          // A press on the toolbar is not the start of an area.
          onPointerDown={() => {}}
        >
          {modes.map((each) => (
            <Button
              key={each}
              icon={modeLabels[each].icon}
              label={modeLabels[each].label}
              width={buttonWidth(look, modeLabels[each].label)}
              active={mode === each}
              onPress={() => session.open({ kind: "capture", mode: each })}
            />
          ))}
          <Rect width={1} height={look.px(16)} fill={look.color.divider} marginLeft={look.space.md} marginRight={look.space.md} />
          {mode === "recording" && (
            <>
              <Button icon={audio === "none" ? "volumeOff" : audio === "desktop" ? "volumeHigh" : "microphone"} label={audioLabels[audio]} width={buttonWidth(look, audioLabels.microphone)} onPress={() => setRecordingAudio(nextAudio())} />
              <Hint keys="A" does="Sound" />
            </>
          )}
          {framing ? <Hint keys="Return" does="Screen" /> : <Hint keys="Click" does="Copy hex" />}
          <Hint keys="Tab" does={modeLabels[cycle(1)].label} />
          <Hint keys="Esc" does="Close" />
          <Box width={look.space.xs} />
        </Card>
      </Box>
    </>
  );
}

/** The largest the card shows what was taken, at font size 12. */
const thumbMost = { width: 248, height: 156 };
/** The card's border, which its content stays inside of. */
const cardEdge = 2;

/**
 * The card of what was just taken. The picture leaves the place it was taken
 * from at its own size, behind the blink of a shutter, and comes to rest in the
 * card, which arrives around it as it lands. Its caption is Omarchy's
 * notification's, and so are its buttons, which come under the pointer: Open,
 * and Edit a picture or Cut a recording. A line under the caption shows how
 * long it has left; a press anywhere else opens the file.
 */
function TakenCard({ taken, hidden }: { taken: Taken; hidden: boolean }) {
  const session = useSession();
  const look = useLook();
  const { from } = taken;
  const margin = look.size.edgeMargin;
  const pad = look.px(6);
  const caption = look.px(28);
  const line = look.px(2);
  const below = look.px(4);

  const fit = Math.min(look.px(thumbMost.width) / from.width, look.px(thumbMost.height) / from.height, 1);
  const thumb = { width: Math.max(1, Math.round(from.width * fit)), height: Math.max(1, Math.round(from.height * fit)) };
  // The well the picture lies in: never too narrow for the caption, nor so low the card is a strip.
  const inset = Math.max(pad, look.radius + below);
  const said = taken.kind === "picture" ? "Screenshot saved and copied" : "Screen recording saved";
  const actions = [{ label: "Open", run: () => openTaken(taken.path) }, ...[secondAction(taken.kind)].flatMap((second) => (second ? [{ label: second.label, run: () => launch(second.command(taken.path)) }] : []))];
  const [hovered, setHovered] = useState(false);
  // The caption at its longest: its mark, what was done, and its size or length, or the buttons that take its place.
  const wide = (characters: number, size: number) => Math.ceil(characters * size * advance) + 1;
  const actionHeight = look.px(20);
  const actionWidths = actions.map((action) => wide(action.label.length, look.type.small) + 2 * look.space.lg);
  const actionsWidth = actionWidths.reduce((sum, width) => sum + width, 0) + look.space.sm * (actions.length - 1);
  const captionWidth =
    2 * inset + Math.round(look.px(12) * 1.25) + wide(said.length, look.type.body) + Math.max(wide(taken.detail.length, look.type.small), actionsWidth) + 3 * look.space.md;
  const well = { width: Math.max(thumb.width, captionWidth - 2 * pad, look.px(196)), height: Math.max(thumb.height, look.px(48)) };
  const card = { width: well.width + 2 * (pad + cardEdge), height: well.height + pad + caption + line + below + 2 * cardEdge };
  const x = session.output.width - margin - card.width;
  const y = session.output.height - margin - card.height;
  const thumbX = x + cardEdge + pad + Math.round((well.width - thumb.width) / 2);
  const thumbY = y + cardEdge + pad + Math.round((well.height - thumb.height) / 2);

  // It stays where it was taken for the blink of the shutter, then goes; once it has landed it leaves with the card.
  const picture = taken.kind === "picture";
  // The shutter's light: the lightest of the theme's own.
  const shutter = look.palette.mode === "dark" ? look.color.bright : look.color.background;
  const flight = useMemo(() => tween(0.44, [0.33, 1, 0.68, 1], { delay: picture ? 0.05 : 0 }), [picture]);
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), 700);
    return () => clearTimeout(timer);
  }, []);
  const arrive = useMemo(() => later(look.motion.popupIn, 0.24), [look]);
  const away = translate(look.px(24), 0);
  const playMark = look.px(28);
  const settled = useMemo(() => later(look.motion.popupIn, 0.46), [look]);
  // The picture and the hairline around it, which keeps its weight as the picture changes size.
  const inFlight = {
    x: thumbX,
    y: thumbY,
    width: thumb.width,
    height: thumb.height,
    interactive: false,
    opacity: hidden ? 0 : 1,
    initial: { x: from.x, y: from.y, width: from.width, height: from.height, opacity: picture ? 1 : 0 },
    exit: { opacity: 0, transform: away, transition: look.motion.popupOut },
    transition: { default: landed ? look.motion.popupIn : flight, opacity: hidden ? instant : look.motion.popupIn, border: look.motion.theme },
  };

  return (
    <>
      <Card
        x={x}
        y={y}
        width={card.width}
        height={card.height}
        padding={cardEdge}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        opacity={hidden ? 0 : 1}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transform: away, transition: look.motion.popupOut }}
        transition={{ default: look.motion.layout, opacity: hidden ? instant : landed ? look.motion.popupIn : arrive, transform: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      >
        <Pressable
          onPress={() => {
            openTaken(taken.path);
            set({ taken: null });
          }}
          style={{ flexGrow: 1, flexDirection: "column", cursor: "pointer" }}
        >
          <Rect marginLeft={pad} marginTop={pad} width={well.width} height={well.height} radius={Math.round(look.radius * 0.6)} fill={look.color.sunken} interactive={false} />
          <Box height={caption} flexDirection="row" alignItems="center" gap={look.space.md} paddingX={inset} interactive={false}>
            <Icon icon={taken.kind === "picture" ? "check" : "circle"} size={iconSize.small} tone={taken.kind === "picture" ? "green" : "red"} flexShrink={0} />
            <Label tone="bright" weight={600} flexShrink={1}>
              {said}
            </Label>
            <Box flexGrow={1} />
            <Label role="small" tone="dim" flexShrink={0} opacity={hovered ? 0 : 1} transition={{ default: look.motion.quick, color: look.motion.theme }}>
              {taken.detail}
            </Label>
          </Box>
        </Pressable>
        {/* Omarchy's buttons, in the place of the size or the length while the card is under the pointer. */}
        <Box
          position="absolute"
          x={card.width - cardEdge - inset - actionsWidth}
          y={cardEdge + pad + well.height + Math.round((caption - actionHeight) / 2)}
          height={actionHeight}
          flexDirection="row"
          gap={look.space.sm}
          opacity={hovered ? 1 : 0}
          interactive={hovered}
          transition={{ opacity: look.motion.quick }}
        >
          {actions.map((action, index) => (
            <Pressable
              key={action.label}
              onPress={() => {
                action.run();
                set({ taken: null });
              }}
              style={({ hovered: over, pressed }) => ({
                width: actionWidths[index],
                height: actionHeight,
                alignItems: "center",
                justifyContent: "center",
                radius: look.radius,
                cursor: "pointer",
                fill: pressed ? look.color.fillPressed : over ? look.color.fillHover : look.color.fill,
                border: { width: 1, color: over ? look.color.lineHover : look.color.line },
                transform: scale(pressed ? 0.97 : 1),
                transition: { default: look.motion.control, transform: look.motion.press },
              })}
            >
              <Label role="small" tone="bright">
                {action.label}
              </Label>
            </Pressable>
          ))}
        </Box>
        {/* What is left of its time. */}
        <Rect
          position="absolute"
          x={inset + cardEdge}
          y={card.height - cardEdge - below - line}
          width={0}
          height={line}
          // A countdown is a value, in the value's ink; a recording's keeps the red of what is armed.
          fill={taken.kind === "picture" ? look.color.value : look.color.urgent}
          interactive={false}
          initial={{ width: card.width - 2 * (inset + cardEdge) }}
          transition={{ width: tween(cardSeconds[taken.kind], "linear"), fill: look.motion.theme }}
        />
      </Card>
      {/* The picture: from the place and the size it was taken at to the card, in a hairline that keeps its weight. */}
      <Image src={taken.thumb} fit="fill" {...inFlight} />
      <Box border={{ width: 1, color: alpha(look.color.bright, 0.45) }} {...inFlight} />
      {/* A recording's picture says that it plays, once it has landed. */}
      {!picture && (
        <Box
          x={thumbX + Math.round((thumb.width - playMark) / 2)}
          y={thumbY + Math.round((thumb.height - playMark) / 2)}
          width={playMark}
          height={playMark}
          radius={look.radius}
          fill={alpha(look.color.background, 0.78)}
          border={{ width: 1, color: alpha(look.color.bright, 0.45) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          opacity={hidden ? 0 : 1}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0, transform: away, transition: look.motion.popupOut }}
          transition={{ default: look.motion.popupIn, opacity: hidden ? instant : landed ? look.motion.popupIn : settled }}
        >
          <Icon icon="play" size={iconSize.small} tone="bright" />
        </Box>
      )}
      {/* The shutter: the place a picture was taken from lights up for a moment. A recording has none. */}
      {picture && <Rect {...from} fill={shutter} opacity={0} initial={{ opacity: 0.6 }} transition={{ opacity: look.motion.dim }} interactive={false} />}
    </>
  );
}

/** The edge of what is being recorded: just outside it, so it is not in the clip. */
function RecordingEdge({ area }: { area: Rectangle }) {
  const look = useLook();
  const edge = 2;
  const sides: Rectangle[] = [
    { x: area.x - edge, y: area.y - edge, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y + area.height, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y, width: edge, height: area.height },
    { x: area.x + area.width, y: area.y, width: edge, height: area.height },
  ];
  return (
    <>
      {sides.map((side, index) => (
        <Rect key={index} {...side} fill={look.color.urgent} interactive={false} initial={{ opacity: 0 }} exit={{ opacity: 0, transition: look.motion.popupOut }} transition={{ opacity: look.motion.popupIn, fill: look.motion.theme }} />
      ))}
    </>
  );
}

/**
 * The recording's chip, on the bar beside the clock: a light that breathes and
 * the time it has run. Under the pointer it is the button that stops it.
 */
/** How wide the recording's chip is: the bar keeps that room by its clock. */
export const recordingChipWidth = (look: Look): number => look.px(62);

export function RecordingChip() {
  const { recording } = useCapture();
  return <>{recording && <Chip key="recording" startedAt={recording.startedAt} />}</>;
}

function Chip({ startedAt }: { startedAt: number }) {
  const session = useSession();
  const look = useLook();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, []);
  const height = look.barHeight - 2 * look.px(4);
  const light = look.px(8);
  return (
    <Pressable
      onPress={() => void stopRecording(session)}
      style={({ hovered }) => ({
        width: recordingChipWidth(look),
        height,
        flexShrink: 0,
        radius: look.radius,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.md,
        cursor: "pointer",
        fill: hovered ? look.color.red : alpha(look.color.red, 0.24),
        // A chip is a card: the 2-pixel edge of every card.
        border: { width: 2, color: hovered ? look.color.red : alpha(look.color.red, 0.8) },
        // It comes down out of the bar's top edge, and goes back up into it.
        initial: { opacity: 0, transform: translate(0, -look.px(8)) },
        exit: { opacity: 0, transform: translate(0, -look.px(8)), transition: look.motion.popupOut },
        transition: { default: look.motion.control, opacity: look.motion.popupIn, transform: look.motion.popupIn },
      })}
    >
      {({ hovered }) => (
        <>
          <Rect
            width={light}
            height={light}
            radius={hovered ? 1 : light / 2}
            fill={hovered ? look.color.onAccent : look.color.red}
            animate={hovered ? undefined : { opacity: [1, 0.35, 1], duration: 1.4, iterations: Infinity, ease: "ease-in-out" }}
            interactive={false}
            transition={{ default: look.motion.quick }}
          />
          <Label role="small" color={hovered ? look.color.onAccent : look.color.bright} weight={600}>
            {hovered ? "Stop" : clock((performance.now() - startedAt) / 1000)}
          </Label>
        </>
      )}
    </Pressable>
  );
}

export function Capture() {
  const mode = useSurfaceIs((surface) => (surface?.kind === "capture" ? surface.mode : null));
  const { recording, taken, bare, ending } = useCapture();
  const edged = recording?.area ?? ending;
  return (
    <>
      {/* The screen stays as the chooser goes, so that the chooser can fade from it. */}
      <Screen>{mode !== null && <Chooser key="chooser" mode={mode} />}</Screen>
      <Screen>
        {taken && <TakenCard key={taken.serial} taken={taken} hidden={bare} />}
        {edged && <RecordingEdge key="edge" area={edged} />}
      </Screen>
    </>
  );
}
