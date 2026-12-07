import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { copyData, launch, screenshot, type Rectangle } from "proscenium";
import { nightTint, type CaptureMode, type SessionValue } from "../session.js";
import { call } from "./exec.js";
import { encodeShot } from "./pngencode.js";
import { SoundUnavailable, startRecording, type AudioSource, type Recording } from "./recorder.js";
import { createProcessStore, sleep } from "./store.js";

export const screenshotDirectory =
  process.env.OMARCHY_SCREENSHOT_DIR ?? process.env.XDG_PICTURES_DIR ?? join(homedir(), "Pictures");
export const recordingDirectory =
  process.env.OMARCHY_SCREENRECORD_DIR ?? process.env.XDG_VIDEOS_DIR ?? join(homedir(), "Videos");

export type RecordingAudio = "none" | "desktop" | "microphone";

export interface Taken {
  kind: "picture" | "recording";
  path: string;
  thumb: string;
  from: Rectangle;
  detail: string;
  serial: number;
}

export interface CaptureState {
  recording: { area: Rectangle | null; startedAt: number } | null;
  taken: Taken | null;
  ending?: Rectangle | null;
  bare: boolean;
  audio: RecordingAudio;
}

export interface Snap {
  path: string;
  png: Uint8Array;
  width: number;
  height: number;
}

const audioSources: Record<RecordingAudio, AudioSource[]> = {
  none: [],
  desktop: ["desktop"],
  microphone: ["desktop", "microphone"],
};

const cardSeconds = { picture: 5, recording: 10 } as const;
const thumbLongest = 960;
export const oneFrameMs = 34;

const captureStore = createProcessStore<CaptureState>("omarchyCaptureState", {
  recording: null,
  taken: null,
  bare: false,
  audio: "none",
});

const runtime = ((globalThis as {
  omarchyCaptureRuntime?: { recorder: Recording | null; serial: number; shotThumb: string | null; still: string | null };
}).omarchyCaptureRuntime ??= {
  recorder: null,
  serial: 0,
  shotThumb: null,
  still: null,
});

export function useCapture(): CaptureState {
  return captureStore.useStore();
}

export function clearTaken(): void {
  captureStore.update({ taken: null });
}

export function setRecordingAudio(audio: RecordingAudio): void {
  captureStore.update({ audio });
}

function stamp(): string {
  return new Date().toLocaleString("sv-SE").replaceAll(":", "-").replace(" ", "_");
}

function whole(session: SessionValue): Rectangle {
  return { x: 0, y: 0, width: session.output.width, height: session.output.height };
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function show(taken: Omit<Taken, "serial">): void {
  const mine = ++runtime.serial;
  captureStore.update({ taken: { ...taken, serial: mine } });
  setTimeout(() => {
    if (captureStore.get().taken?.serial === mine) captureStore.update({ taken: null });
  }, cardSeconds[taken.kind] * 1000);
}

function present(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(":")
    .some((directory) => directory !== "" && existsSync(join(directory, command)));
}

export function secondAction(kind: Taken["kind"]): { label: string; command: (path: string) => string[] } | null {
  if (kind === "picture") return present("omasnap") ? { label: "Edit", command: (path) => ["omasnap", "--file", path] } : null;
  return present("omacut") ? { label: "Cut", command: (path) => ["omacut", path] } : null;
}

export function openTaken(path: string): void {
  launch(present("omaview") ? ["omaview", "open", path] : ["xdg-open", path]);
}

function hand(command: string, args: string[], input: Uint8Array): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], timeout: 5000 });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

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

let thumbs = 0;

async function read(session: SessionValue, area: Rectangle | null) {
  captureStore.update({ bare: true });
  await sleep(oneFrameMs);
  return screenshot({ output: session.output.name, ...(area ? { region: area } : null) }).finally(() =>
    captureStore.update({ bare: false, taken: null }),
  );
}

export async function snap(
  session: SessionValue,
  area: Rectangle | null,
  onRead?: () => void,
  onThumb?: (thumb: string, taking: Omit<Snap, "png">) => void,
): Promise<Snap> {
  const shot = await read(session, area);
  const { width, height } = shot;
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
          if (runtime.shotThumb) void rm(runtime.shotThumb, { force: true });
          runtime.shotThumb = thumb;
          onThumb(thumb, { path, width, height });
        });
      },
    },
  );
  await mkdir(screenshotDirectory, { recursive: true });
  await writeFile(path, png);
  return { path, png, width, height };
}

export async function shoot(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const dimensions = ({ width, height }: { width: number; height: number }) => `${width} × ${height}`;
    const from = area ?? whole(session);
    const taken = await snap(session, area, undefined, (thumb, taking) =>
      show({ kind: "picture", path: taking.path, thumb, from, detail: dimensions(taking) }),
    );
    const size = dimensions(taken);
    await copyData("image/png", taken.png);
    session.remember({
      icon: "camera",
      title: "Screenshot saved and copied",
      body: `${size} · ${basename(screenshotDirectory)}`,
    });
  } catch (error) {
    session.notify({
      icon: "camera",
      title: "Screenshot failed",
      body: error instanceof Error ? error.message : String(error),
    });
  }
}

function unwarm(session: SessionValue): string | undefined {
  if (!session.night.on) return undefined;
  const [, green, blue] = nightTint(session.night).map((left) => 1 / Math.max(left, 0.01));
  return `colorchannelmixer=gg=${green!.toFixed(4)}:bb=${blue!.toFixed(4)}`;
}

export async function record(session: SessionValue, area: Rectangle | null): Promise<void> {
  if (runtime.recorder) return;
  try {
    const path = join(recordingDirectory, `screenrecording-${stamp()}.mp4`);
    const source = { output: session.output.name, ...(area ? { region: area } : null) };
    const { audio } = captureStore.get();
    try {
      runtime.recorder = await startRecording(source, path, unwarm(session), audioSources[audio]);
    } catch (error) {
      if (!(error instanceof SoundUnavailable)) throw error;
      runtime.recorder = await startRecording(source, path, unwarm(session));
      session.notify({
        icon: "microphoneOff",
        title: `Recording without ${audio === "desktop" ? "desktop" : "desktop and microphone"} audio`,
        body: "No sound server answered",
      });
    }
    captureStore.update({ recording: { area, startedAt: runtime.recorder.startedAt } });
  } catch (error) {
    runtime.recorder = null;
    session.notify({
      icon: "camera",
      title: "Recording failed",
      body: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function stopRecording(session: SessionValue): Promise<void> {
  const running = runtime.recorder;
  const area = captureStore.get().recording?.area ?? null;
  if (!running) return;
  runtime.recorder = null;
  captureStore.update({ recording: null, ending: area });
  try {
    const clip = await running.stop();
    const bytes = await stat(clip.path)
      .then((file) => file.size)
      .catch(() => 0);
    const length = `${clock(clip.seconds)} · ${sizeOf(bytes)}`;
    const thumb = join(tmpdir(), `omarchy-screencast-${process.pid}-${runtime.serial + 1}.png`);
    const at = clip.seconds > 0.4 ? ["-ss", "0.2"] : [];
    const framed = await call("ffmpeg", ["-v", "error", "-y", ...at, "-i", clip.path, "-frames:v", "1", thumb], 10);
    if (runtime.still) void rm(runtime.still, { force: true });
    runtime.still = framed.ok ? thumb : null;
    if (framed.ok) show({ kind: "recording", path: clip.path, thumb, from: area ?? whole(session), detail: length });
    const told = {
      icon: "circle",
      title: "Screen recording saved",
      body: `${length} · ${basename(recordingDirectory)}`,
    } as const;
    if (framed.ok) session.remember(told);
    else session.notify(told);
  } catch (error) {
    session.notify({
      icon: "camera",
      title: "Recording failed",
      body: error instanceof Error ? error.message : String(error),
    });
  } finally {
    captureStore.update({ ending: null });
  }
}

export function toggleCapture(session: SessionValue, mode: CaptureMode): void {
  if (captureStore.get().recording && (mode === "picture" || mode === "recording")) void stopRecording(session);
  else session.toggle({ kind: "capture", mode });
}

export function pickColor(session: SessionValue): void {
  toggleCapture(session, "color");
}

export function captureText(session: SessionValue): void {
  toggleCapture(session, "text");
}

export function captureQr(session: SessionValue): void {
  toggleCapture(session, "qr");
}

export function recordWithAudio(session: SessionValue, audio: RecordingAudio): void {
  setRecordingAudio(audio);
  if (captureStore.get().recording) void stopRecording(session);
  else session.open({ kind: "capture", mode: "recording" });
}

export async function takeColor(session: SessionValue, point: { x: number; y: number }): Promise<void> {
  try {
    const side = 8;
    const x = Math.max(0, Math.min(Math.floor(point.x), session.output.width - side));
    const y = Math.max(0, Math.min(Math.floor(point.y), session.output.height - side));
    const shot = await read(session, { x, y, width: side, height: side });
    const scale = shot.width / side;
    const at =
      (Math.round((Math.floor(point.y) - y) * scale) * shot.width + Math.round((Math.floor(point.x) - x) * scale)) * 4;
    const [red, green, blue] = shot.pixels.slice(at, at + 3);
    const hex = `#${[red, green, blue].map((value) => (value ?? 0).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    await copyData("text/plain;charset=utf-8", new TextEncoder().encode(hex));
    session.notify({ icon: "eyedropper", title: "Color copied", body: hex }, true);
  } catch (error) {
    session.notify({
      icon: "eyedropper",
      title: "No color picked",
      body: error instanceof Error ? error.message : String(error),
    });
  }
}

function excerpt(text: string, longest = 80): string {
  const line = text
    .split("\n")
    .map((each) => each.trim())
    .filter((each) => each !== "")
    .join(" ⏎ ");
  return line.length > longest ? `${line.slice(0, longest - 1)}…` : line;
}

export async function takeText(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const png = await encodeShot(await read(session, area));
    const languages = process.env.OMARCHY_OCR_LANGS || "eng";
    const args = [
      "stdin",
      "stdout",
      "--oem",
      "1",
      "--psm",
      "6",
      "-l",
      languages,
      "--dpi",
      "300",
      "-c",
      "preserve_interword_spaces=1",
    ];
    const text = (await pipe("tesseract", args, png, 30))?.replace(/\s+$/, "") ?? null;
    if (text === null) {
      session.notify({
        icon: "textScan",
        title: "Text could not be read",
        body: present("tesseract") ? "tesseract failed" : "tesseract is not installed",
      });
      return;
    }
    if (text === "") {
      session.notify({ icon: "textScan", title: "No text found", body: "Select an area with text in it" });
      return;
    }
    await copyData("text/plain;charset=utf-8", new TextEncoder().encode(text));
    session.notify({ icon: "textScan", title: "Copied text from selection to clipboard", body: excerpt(text) }, true);
  } catch (error) {
    session.notify({
      icon: "textScan",
      title: "Text could not be read",
      body: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function takeQr(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const png = await encodeShot(await read(session, area));
    const found = (await pipe("zbarimg", ["-q", "--raw", "-Sdisable", "-Sqrcode.enable", "-"], png))?.replace(/\n$/, "") ?? "";
    if (found === "") {
      session.notify({ icon: "qrcode", title: "No QR code found", body: "Select a region containing a QR code" });
      return;
    }
    if (!(await hand("wl-copy", ["--sensitive"], new TextEncoder().encode(found))))
      await copyData("text/plain;charset=utf-8", new TextEncoder().encode(found));
    const link = /^https?:\/\/([^/?#]+)/i.exec(found);
    session.notify({ icon: "qrcode", title: "QR code copied to clipboard", body: link ? `A link to ${link[1]}` : undefined }, true);
  } catch (error) {
    session.notify({
      icon: "qrcode",
      title: "QR code could not be read",
      body: error instanceof Error ? error.message : String(error),
    });
  }
}
