/**
 * Gemini Live tool declarations & autonomous desktop control bridge for Omarchy:
 * live screenshots (JPEG/PNG), virtual pointer/keyboard via proscenium-drive,
 * window/workspace/canvas navigation, system controls, clipboard, and shell commands.
 */

import { spawn } from "node:child_process";
import { chmodSync, existsSync, readlinkSync, unlinkSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { close, copyData, encodePng, focus, launch, screenshot, type OutputInfo } from "proscenium";
import type { MetaContextValue } from "../../meta/MetaProvider.js";
import type { Canvas } from "../Canvas.js";
import { config } from "../config.js";
import type { Workspaces } from "../Desk.js";
import { installed, onPath } from "../launcher/actions.js";
import { lockSession } from "../Lock.js";
import { flashLevel } from "../Osd.js";
import type { SessionValue } from "../session.js";
import { setDisplayBrightness, setOutputMuted, setOutputVolume, useOutputVolume } from "./levels.js";
import { overlayCoordGrid } from "./voiceGrid.js";
import { openTerminal } from "../terminal.js";
import { themes } from "../themes.js";

export type VoiceUiKind = "math" | "markdown" | "code" | "html";

export interface VoiceUiCard {
  id: number;
  kind: VoiceUiKind;
  title?: string;
  content: string;
  caption?: string;
  language?: string;
  at: number;
}

export interface VoiceUiPushInput {
  kind?: VoiceUiKind;
  content?: string;
  title?: string;
  caption?: string;
  language?: string;
  mode?: "replace" | "append";
  clear?: boolean;
}

export interface VoiceDeskBridge {
  session: SessionValue;
  outputs: readonly OutputInfo[];
  meta: MetaContextValue;
  workspaces: Workspaces;
  canvas: Canvas;
  volumePercent: number | null;
  volumeMuted: boolean;
  onAction: (label: string, point?: { x: number; y: number }) => void;
  onPushUi?: (input: VoiceUiPushInput) => { ok: boolean; count: number; id?: number };
  onCloseAssistant: (delayMs?: number) => void;
}

const deskGlobal = globalThis as { omarchyVoiceDesk?: VoiceDeskBridge | null };

/** Called by Voice.tsx to keep the live desktop control context fresh across hot reloads. */
export function registerVoiceDesk(bridge: VoiceDeskBridge | null): void {
  deskGlobal.omarchyVoiceDesk = bridge;
}

function desk(): VoiceDeskBridge {
  if (!deskGlobal.omarchyVoiceDesk) throw new Error("Omarchy desktop bridge is not mounted.");
  return deskGlobal.omarchyVoiceDesk;
}

function driveBinary(): string {
  if (process.env.PROSCENIUM_DRIVE) return process.env.PROSCENIUM_DRIVE;
  const parent = process.env.PROSCENIUM_PARENT;
  if (parent) {
    try {
      return join(dirname(readlinkSync(`/proc/${parent}/exe`)), "proscenium-drive");
    } catch {
      // fall through to PATH
    }
  }
  return "proscenium-drive";
}

function drive(lines: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(driveBinary(), [], { stdio: ["pipe", "ignore", "pipe"], timeout: 15000 });
    let stderr = "";
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code, signal) => {
      if (code === 0) finish();
      else finish(new Error(stderr.trim() || `proscenium-drive exited (${code ?? signal ?? "unknown"})`));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(lines.join("\n") + "\n");
  });
}

const keysyms: Record<string, string> = {
  enter: "Return",
  return: "Return",
  esc: "Escape",
  escape: "Escape",
  tab: "Tab",
  space: "space",
  backspace: "BackSpace",
  delete: "Delete",
  del: "Delete",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  home: "Home",
  end: "End",
  pageup: "Prior",
  pagedown: "Next",
  minus: "minus",
  equal: "equal",
  plus: "plus",
};

const modifiers: Record<string, string> = {
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  shift: "shift",
  super: "super",
  meta: "super",
  logo: "super",
  cmd: "super",
};

function normalizeChord(keys: string): string {
  const parts = keys
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("Empty key sequence.");
  const rawKey = parts.pop()!;
  const sym = keysyms[rawKey.toLowerCase()] ?? rawKey;
  const mods = parts.map((m) => modifiers[m.toLowerCase()] ?? m.toLowerCase());
  return mods.length > 0 ? `chord ${[...mods, sym].join("+")}` : `key ${sym}`;
}

function clampNorm(value: unknown, fallback = 500): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(0, Math.min(1000, Math.round(n)));
}

function resolvePoint(rawX: unknown, rawY: unknown, output: OutputInfo, outputs: readonly OutputInfo[]) {
  const nx = clampNorm(rawX, 500);
  const ny = clampNorm(rawY, 500);
  const localX = Math.round((nx / 1000) * output.width);
  const localY = Math.round((ny / 1000) * output.height);
  let layoutWidth = output.x + output.width;
  let layoutHeight = output.height;
  for (const out of outputs) {
    if (out.x + out.width > layoutWidth) layoutWidth = out.x + out.width;
    if (out.height > layoutHeight) layoutHeight = out.height;
  }
  const layoutX = Math.max(0, Math.min(layoutWidth, output.x + (nx / 1000) * output.width));
  const layoutY = Math.max(0, Math.min(layoutHeight, (ny / 1000) * output.height));
  return {
    nx,
    ny,
    localX,
    localY,
    layoutX: layoutX.toFixed(1),
    layoutY: layoutY.toFixed(1),
    extent: `extent ${Math.round(layoutWidth)} ${Math.round(layoutHeight)}`,
  };
}

function pipeBytes(command: string, args: string[], input: Uint8Array, timeoutMs = 8000): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"], timeout: timeoutMs });
    const chunks: Buffer[] = [];
    let settled = false;
    const done = (buf: Buffer | null) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => done(null));
    child.on("close", (code) => done(code === 0 ? Buffer.concat(chunks) : null));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

export interface CapturedFrame {
  mimeType: string;
  base64: string;
  logicalWidth: number;
  logicalHeight: number;
}

/** Captures the active output cleanly, downscaled JPEG via ffmpeg with PNG fallback. */
export async function captureScreenFrame(): Promise<CapturedFrame> {
  const { session } = desk();
  const shot = await screenshot({ output: session.output.name });
  const gridded = overlayCoordGrid(shot.pixels, shot.width, shot.height);
  const jpeg = await pipeBytes(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${shot.width}x${shot.height}`,
      "-i",
      "pipe:0",
      "-vf",
      "scale='min(1280,iw)':-2",
      "-f",
      "mjpeg",
      "-q:v",
      "5",
      "pipe:1",
    ],
    gridded,
  );
  if (jpeg && jpeg.byteLength > 0) {
    return {
      mimeType: "image/jpeg",
      base64: jpeg.toString("base64"),
      logicalWidth: session.output.width,
      logicalHeight: session.output.height,
    };
  }
  const png = await encodePng({ ...shot, pixels: gridded });
  return {
    mimeType: "image/png",
    base64: Buffer.from(png).toString("base64"),
    logicalWidth: session.output.width,
    logicalHeight: session.output.height,
  };
}

const defaultWorkerPngPath = join(tmpdir(), `omarchy-voice-worker-${process.pid}.png`);

/** Captures the active output to a PNG file on disk (for worker vision via view_file). */
async function captureScreenPngFile(destPath?: string): Promise<{ path: string; logicalWidth: number; logicalHeight: number }> {
  const { session } = desk();
  const shot = await screenshot({ output: session.output.name });
  const gridded = overlayCoordGrid(shot.pixels, shot.width, shot.height);
  const png = await encodePng({ ...shot, pixels: gridded });
  const custom = destPath && destPath.trim() !== "" ? destPath.trim() : "";
  const path = custom || defaultWorkerPngPath;
  await writeFile(path, png, custom ? undefined : { mode: 0o600 });
  return { path, logicalWidth: session.output.width, logicalHeight: session.output.height };
}

function commandAvailable(cmd: string): boolean {
  return cmd.includes("/") ? existsSync(cmd) : onPath(cmd);
}

function resolveBrowser(hint?: unknown): string {
  const h = typeof hint === "string" ? hint.trim().toLowerCase() : "";
  const candidates = /chrome|google/.test(h)
    ? ["google-chrome-stable", "google-chrome", "chromium", "brave", ...config.browser]
    : /firefox|zen/.test(h)
      ? ["firefox", "zen-browser", ...config.browser]
      : [...config.browser, "google-chrome-stable", "google-chrome", "chromium", "firefox", "xdg-open"];
  return candidates.find(commandAvailable) ?? "xdg-open";
}

function listWindowsSnapshot() {
  const { meta, workspaces, session } = desk();
  const { width: outW, height: outH } = session.output;
  const roomToWs = new Map<number, number>();
  for (const ws of workspaces.list) roomToWs.set(ws.id, ws.number);

  const normX = (px: number) => (outW > 0 ? Math.round((px / outW) * 1000) : undefined);
  const normY = (py: number) => (outH > 0 ? Math.round((py / outH) * 1000) : undefined);

  const list = [...meta.windows.entries()]
    .filter(([id]) => meta.present.has(id))
    .map(([id, info]) => {
      const box = meta.boxes.get(id);
      const roomId = meta.state.roomOf[id];
      const wPx = box?.width ?? info.width;
      const hPx = box?.height ?? info.height;
      return {
        id,
        title: info.title,
        appId: info.appId,
        workspace: roomId !== undefined ? (roomToWs.get(roomId) ?? null) : null,
        focused: id === meta.focused,
        x: box ? normX(box.x) : undefined,
        y: box ? normY(box.y) : undefined,
        width: normX(wPx),
        height: normY(hPx),
        centerX: box ? normX(box.x + box.width / 2) : undefined,
        centerY: box ? normY(box.y + box.height / 2) : undefined,
      };
    });
  const activeWs = workspaces.list.find((w) => w.active)?.number ?? null;
  return {
    windows: list,
    activeWorkspace: activeWs,
    canvasMode: workspaces.canvas,
    focusedWindowId: meta.focused,
    browser: resolveBrowser(),
  };
}

/** Tool declarations sent in Gemini Live setup frame. */
export const voiceToolDeclarations = [
  {
    name: "take_screenshot",
    description:
      "Capture the current live computer screen with a 0..1000 coordinate grid along the edges (x: 0..1000 left-to-right, y: 0..1000 top-to-bottom). Call this before clicking UI elements if you haven't seen the screen recently.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "mouse_click",
    description:
      "Move the mouse pointer to normalized screen coordinates (x, y) in 0..1000 space and click. (0, 0) is top-left, (1000, 1000) is bottom-right, (500, 500) is center — matching the coordinate grid on screenshots.",
    parameters: {
      type: "OBJECT",
      properties: {
        x: { type: "NUMBER", description: "Normalized X coordinate from 0 (left edge) to 1000 (right edge)" },
        y: { type: "NUMBER", description: "Normalized Y coordinate from 0 (top edge) to 1000 (bottom edge)" },
        button: { type: "STRING", description: "Mouse button: left, right, or middle (default left)" },
        double: { type: "BOOLEAN", description: "True for a double click" },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "mouse_move",
    description: "Move the mouse pointer to normalized screen coordinates (x, y) in 0..1000 space without clicking.",
    parameters: {
      type: "OBJECT",
      properties: {
        x: { type: "NUMBER", description: "Normalized X coordinate from 0 (left edge) to 1000 (right edge)" },
        y: { type: "NUMBER", description: "Normalized Y coordinate from 0 (top edge) to 1000 (bottom edge)" },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "mouse_drag",
    description: "Press and drag the mouse pointer from (from_x, from_y) to (to_x, to_y) in normalized 0..1000 screen coordinates.",
    parameters: {
      type: "OBJECT",
      properties: {
        from_x: { type: "NUMBER", description: "Start X in 0..1000 normalized screen space" },
        from_y: { type: "NUMBER", description: "Start Y in 0..1000 normalized screen space" },
        to_x: { type: "NUMBER", description: "End X in 0..1000 normalized screen space" },
        to_y: { type: "NUMBER", description: "End Y in 0..1000 normalized screen space" },
        button: { type: "STRING", description: "left, right, or middle (default left)" },
      },
      required: ["from_x", "from_y", "to_x", "to_y"],
    },
  },
  {
    name: "mouse_scroll",
    description: "Scroll vertically at normalized 0..1000 screen coordinate (x, y). Negative steps scroll up; positive steps scroll down.",
    parameters: {
      type: "OBJECT",
      properties: {
        x: { type: "NUMBER", description: "Normalized X coordinate in 0..1000 space" },
        y: { type: "NUMBER", description: "Normalized Y coordinate in 0..1000 space" },
        steps: { type: "NUMBER", description: "Wheel notches (negative = up, positive = down)" },
      },
      required: ["x", "y", "steps"],
    },
  },
  {
    name: "type_text",
    description: "Type text into the currently focused window or input field.",
    parameters: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", description: "Text to type" },
        press_enter: { type: "BOOLEAN", description: "Press Return/Enter after typing" },
      },
      required: ["text"],
    },
  },
  {
    name: "press_keys",
    description:
      "Press a keyboard key or shortcut chord (examples: 'Return', 'Escape', 'Tab', 'ctrl+c', 'ctrl+l', 'super+Return', 'super+Space', 'alt+Tab').",
    parameters: {
      type: "OBJECT",
      properties: {
        keys: { type: "STRING", description: "Key name or modifier+key chord" },
      },
      required: ["keys"],
    },
  },
  {
    name: "launch_app",
    description:
      "Launch a desktop application or friendly alias directly (examples: 'chrome', 'terminal', 'files', 'foot', 'google-chrome-stable', 'firefox').",
    parameters: {
      type: "OBJECT",
      properties: {
        command: { type: "STRING", description: "Application name, alias, or shell command to launch" },
      },
      required: ["command"],
    },
  },
  {
    name: "open_url",
    description: "Open a URL directly in Google Chrome or the default web browser and focus it.",
    parameters: {
      type: "OBJECT",
      properties: {
        url: { type: "STRING", description: "URL to open (e.g. 'https://www.youtube.com/watch?v=...')" },
        browser: { type: "STRING", description: "Optional browser hint (e.g. 'chrome', 'firefox')" },
      },
      required: ["url"],
    },
  },
  {
    name: "manage_window",
    description: "List, focus, or close open windows.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", description: "One of: list, focus, close" },
        id: { type: "NUMBER", description: "Window id if known" },
        query: { type: "STRING", description: "Case-insensitive substring matching window title or appId" },
      },
      required: ["action"],
    },
  },
  {
    name: "switch_workspace",
    description: "Switch to numbered workspace 1..10, or toggle the infinite canvas view.",
    parameters: {
      type: "OBJECT",
      properties: {
        workspace: { type: "NUMBER", description: "Workspace number 1..10" },
        canvas: { type: "BOOLEAN", description: "Set true to toggle or open canvas overview" },
      },
    },
  },
  {
    name: "control_system",
    description: "Control desktop volume, mute, screen brightness, night light, theme, or lock screen.",
    parameters: {
      type: "OBJECT",
      properties: {
        volume: { type: "NUMBER", description: "Speaker volume 0..100" },
        muted: { type: "BOOLEAN", description: "Mute/unmute speaker output" },
        brightness: { type: "NUMBER", description: "Display brightness 0..100" },
        night_light: { type: "BOOLEAN", description: "Enable or disable warm night light" },
        theme: { type: "STRING", description: "Theme id or name (e.g. 'tokyo-night', 'catppuccin', 'gruvbox')" },
        lock: { type: "BOOLEAN", description: "Lock screen if true" },
      },
    },
  },
  {
    name: "run_shell",
    description: "Execute a bash command and return stdout/stderr (great for file operations, system inspection, git, scripts).",
    parameters: {
      type: "OBJECT",
      properties: {
        command: { type: "STRING", description: "Bash command to execute" },
        timeout_ms: { type: "NUMBER", description: "Optional timeout in ms (default 25000, max 60000)" },
      },
      required: ["command"],
    },
  },
  {
    name: "clipboard",
    description: "Read from or write text to the Wayland clipboard.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", description: "read or write" },
        text: { type: "STRING", description: "Text to copy when action is write" },
      },
      required: ["action"],
    },
  },
  {
    name: "run_agent_task",
    description:
      "Delegate any complex, multi-step, coding, file, web/browser, research, or intricate GUI task to the smart autonomous background agent (non-blocking). Returns immediately so you can keep talking with the user while it works and announces completion when done.",
    parameters: {
      type: "OBJECT",
      properties: {
        goal: { type: "STRING", description: "Clear objective for the autonomous worker agent" },
        context: { type: "STRING", description: "Optional extra details, file paths, or constraints" },
        new_session: { type: "BOOLEAN", description: "Set true to start a fresh worker conversation instead of continuing context" },
        replace: { type: "BOOLEAN", description: "Default true: cancel any currently running background task to start this new one" },
      },
      required: ["goal"],
    },
  },
  {
    name: "check_agent_task",
    description: "Check the current status, step, or output of the background worker task.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "cancel_agent_task",
    description: "Cancel the currently running background agent task.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "push_ui",
    description:
      "Render rich visual UI inside the voice transcript card — LaTeX math expressions (kind: 'math'), Markdown with inline $...$ and block $$...$$ LaTeX / tables / Mermaid diagrams (kind: 'markdown'), code snippets (kind: 'code'), or sanitized HTML/SVG widgets (kind: 'html'). Set clear: true to dismiss.",
    parameters: {
      type: "OBJECT",
      properties: {
        kind: { type: "STRING", description: "Visual kind: math | markdown | code | html" },
        content: { type: "STRING", description: "LaTeX formula, Markdown (with $...$/$$...$$ math or ```mermaid), code, or HTML/SVG" },
        title: { type: "STRING", description: "Optional short title shown in card header" },
        caption: { type: "STRING", description: "Optional caption shown below the visual" },
        language: { type: "STRING", description: "Optional code language when kind is 'code'" },
        mode: { type: "STRING", description: "replace (default) or append" },
        clear: { type: "BOOLEAN", description: "Set true to clear all rich UI cards" },
      },
    },
  },
  {
    name: "close_voice_assistant",
    description: "Close and disconnect the voice assistant when the user says goodbye or asks to turn voice mode off.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
] as const;

export interface ToolExecContext {
  sendVisualFrame: (frame: CapturedFrame) => void;
  startWorkerTask?: (
    goal: string,
    opts?: { context?: string; newSession?: boolean; replace?: boolean },
  ) => Record<string, unknown>;
  getWorkerStatus?: () => Record<string, unknown>;
  cancelWorkerTask?: () => Record<string, unknown>;
  pushUi?: (input: VoiceUiPushInput) => { ok: boolean; count: number; id?: number };
}

function runBash(command: string, timeoutMs: number): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("/bin/bash", ["-lc", command], { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const cap = 8192;
    const done = (exitCode: number | null, errText?: string) => {
      if (settled) return;
      settled = true;
      resolve({ exitCode, stdout: stdout.slice(0, cap), stderr: errText ?? stderr.slice(0, cap) });
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < cap) stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < cap) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => done(1, err.message));
    child.on("close", (code) => done(code));
  });
}

function readClipboard(): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("wl-paste", ["--no-newline"], { stdio: ["ignore", "pipe", "ignore"], timeout: 3000 });
    const out: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const cap = 8192;
    const done = (text: string) => {
      if (settled) return;
      settled = true;
      resolve(text);
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      if (bytes >= cap) return;
      const take = bytes + chunk.byteLength > cap ? chunk.subarray(0, cap - bytes) : chunk;
      out.push(take);
      bytes += take.byteLength;
    });
    child.on("error", () => done(""));
    child.on("close", () => done(Buffer.concat(out).toString("utf8").slice(0, cap)));
  });
}

function resolveWindowId(id: unknown, query: unknown): number | null {
  const { meta } = desk();
  const hasId = typeof id === "number" && Number.isFinite(id);
  const hasQuery = typeof query === "string" && query.trim() !== "";
  if (hasId) return meta.present.has(id) && meta.windows.has(id) ? id : null;
  if (hasQuery) {
    const q = query.trim().toLowerCase();
    for (const [winId, info] of meta.windows) {
      if (!meta.present.has(winId)) continue;
      if (info.title.toLowerCase().includes(q) || info.appId.toLowerCase().includes(q)) return winId;
    }
    return null;
  }
  return meta.focused !== null && meta.present.has(meta.focused) ? meta.focused : null;
}

/** Executes a single Gemini tool call against the live Omarchy desktop. */
export async function executeVoiceTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecContext,
): Promise<Record<string, unknown>> {
  const d = desk();
  const { output } = d.session;
  const coordinateSpace = "normalized 0..1000 (x: 0 left..1000 right, y: 0 top..1000 bottom; matches screenshot grid)";

  switch (name) {
    case "take_screenshot": {
      d.onAction("Capturing screen");
      const frame = await captureScreenFrame();
      ctx.sendVisualFrame(frame);
      return {
        ok: true,
        coordinateSpace,
        screen: { width: frame.logicalWidth, height: frame.logicalHeight },
        theme: d.session.theme.id,
        ...listWindowsSnapshot(),
      };
    }

    case "take_screenshot_file": {
      d.onAction("Capturing screen");
      const requested = typeof args.path === "string" ? args.path : undefined;
      const saved = await captureScreenPngFile(requested);
      return {
        ok: true,
        path: saved.path,
        coordinateSpace,
        screen: { width: saved.logicalWidth, height: saved.logicalHeight },
        theme: d.session.theme.id,
        ...listWindowsSnapshot(),
      };
    }

    case "mouse_click": {
      const p = resolvePoint(args.x, args.y, output, d.outputs);
      const button = typeof args.button === "string" && ["left", "right", "middle"].includes(args.button) ? args.button : "left";
      const dbl = Boolean(args.double);
      d.onAction(`${dbl ? "Double-clicking" : "Clicking"} (${p.nx}, ${p.ny})`, { x: p.localX, y: p.localY });
      const lines = [p.extent, `move ${p.layoutX} ${p.layoutY}`, "sleep 25", `click ${button}`];
      if (dbl) lines.push("sleep 45", `click ${button}`);
      await drive(lines);
      return { ok: true, x: p.nx, y: p.ny, logicalX: p.localX, logicalY: p.localY, button, double: dbl };
    }

    case "mouse_move": {
      const p = resolvePoint(args.x, args.y, output, d.outputs);
      d.onAction(`Moving to (${p.nx}, ${p.ny})`, { x: p.localX, y: p.localY });
      await drive([p.extent, `move ${p.layoutX} ${p.layoutY}`]);
      return { ok: true, x: p.nx, y: p.ny, logicalX: p.localX, logicalY: p.localY };
    }

    case "mouse_drag": {
      const from = resolvePoint(args.from_x, args.from_y, output, d.outputs);
      const to = resolvePoint(args.to_x, args.to_y, output, d.outputs);
      const button = typeof args.button === "string" && ["left", "right", "middle"].includes(args.button) ? args.button : "left";
      d.onAction(`Dragging (${from.nx},${from.ny}) → (${to.nx},${to.ny})`, { x: to.localX, y: to.localY });
      await drive([
        from.extent,
        `move ${from.layoutX} ${from.layoutY}`,
        "sleep 20",
        `down ${button}`,
        `glide ${to.layoutX} ${to.layoutY} 220`,
        "sleep 20",
        `up ${button}`,
      ]);
      return { ok: true, from: { x: from.nx, y: from.ny }, to: { x: to.nx, y: to.ny } };
    }

    case "mouse_scroll": {
      const p = resolvePoint(args.x, args.y, output, d.outputs);
      const steps = typeof args.steps === "number" && Number.isFinite(args.steps) ? Math.max(-20, Math.min(20, Math.round(args.steps))) : 3;
      d.onAction(`Scrolling at (${p.nx}, ${p.ny})`, { x: p.localX, y: p.localY });
      await drive([p.extent, `move ${p.layoutX} ${p.layoutY}`, `wheel ${steps}`]);
      return { ok: true, x: p.nx, y: p.ny, steps };
    }

    case "type_text": {
      const text = typeof args.text === "string" ? args.text : "";
      const pressEnter = Boolean(args.press_enter);
      d.onAction(`Typing "${text.slice(0, 24)}${text.length > 24 ? "…" : ""}"`);
      const asciiOnly = /^[\x20-\x7e\r\n]*$/.test(text);
      if (asciiOnly) {
        const lines: string[] = [];
        const parts = text.replaceAll("\r\n", "\n").split("\n");
        parts.forEach((part, idx) => {
          if (part.length > 0) lines.push(`type ${part}`);
          if (idx < parts.length - 1) lines.push("key Return");
        });
        if (pressEnter) lines.push("key Return");
        if (lines.length > 0) await drive(lines);
      } else {
        await copyData("text/plain", Buffer.from(text, "utf8"));
        const lines = ["chord ctrl+v"];
        if (pressEnter) lines.push("sleep 40", "key Return");
        await drive(lines);
      }
      return { ok: true, length: text.length, pressEnter };
    }

    case "press_keys": {
      const keys = typeof args.keys === "string" ? args.keys : "";
      const cmd = normalizeChord(keys);
      d.onAction(`Pressing ${keys}`);
      await drive([cmd]);
      return { ok: true, keys };
    }

    case "launch_app": {
      const command = typeof args.command === "string" ? args.command.trim() : "";
      if (!command) return { ok: false, error: "Command is empty" };
      const low = command.toLowerCase();
      if (low === "terminal" || low === "omarchy-terminal") {
        d.onAction("Launching terminal");
        openTerminal(d.session.theme);
        return { ok: true, command: "terminal" };
      }
      if (low === "files" || low === "file manager" || low === "file-manager") {
        const fm = installed(config.files);
        d.onAction(`Launching ${fm}`);
        launch([fm]);
        return { ok: true, command: fm };
      }
      if (low === "chrome" || low === "google chrome" || low === "google-chrome" || low === "browser") {
        const bin = resolveBrowser("chrome");
        d.onAction(`Launching ${bin}`);
        launch([bin]);
        return { ok: true, command: bin };
      }
      if (/[|&;<>()$`"'\\]/.test(command)) {
        d.onAction(`Launching ${command.split(/\s+/)[0]}`);
        launch(["/bin/sh", "-lc", command]);
        return { ok: true, command };
      }
      const parts = command.split(/\s+/);
      if (parts[0] === "google-chrome" && !commandAvailable("google-chrome")) {
        parts[0] = resolveBrowser("chrome");
      }
      if (!commandAvailable(parts[0]!)) {
        return { ok: false, error: `Executable '${parts[0]}' not found on PATH.` };
      }
      d.onAction(`Launching ${parts[0]}`);
      launch(parts);
      return { ok: true, command: parts.join(" ") };
    }

    case "open_url": {
      let url = typeof args.url === "string" ? args.url.trim() : "";
      if (!url) return { ok: false, error: "URL is empty" };
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) url = `https://${url}`;
      const bin = resolveBrowser(args.browser);
      let label = url;
      try {
        label = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        label = url.slice(0, 28);
      }
      d.onAction(`Opening ${label}`);
      launch([bin, url]);
      for (const [winId, info] of d.meta.windows) {
        if (d.meta.present.has(winId) && /chrome|chromium|firefox|zen|brave/i.test(info.appId)) {
          d.meta.reveal(winId);
          focus(winId);
          break;
        }
      }
      return { ok: true, url, browser: bin };
    }

    case "manage_window": {
      const action = String(args.action ?? "list").toLowerCase();
      if (action === "list") {
        d.onAction("Listing windows");
        return { ok: true, ...listWindowsSnapshot() };
      }
      const target = resolveWindowId(args.id, args.query);
      if (target === null) return { ok: false, error: "No matching window found" };
      if (action === "focus") {
        d.onAction(`Focusing window #${target}`);
        d.meta.reveal(target);
        focus(target);
        return { ok: true, action: "focus", id: target };
      }
      if (action === "close") {
        d.onAction(`Closing window #${target}`);
        close(target);
        return { ok: true, action: "close", id: target };
      }
      return { ok: false, error: `Unknown manage_window action: ${action}` };
    }

    case "switch_workspace": {
      if (args.canvas) {
        d.onAction("Toggling canvas view");
        d.workspaces.toggleCanvas();
        return { ok: true, canvas: !d.workspaces.canvas };
      }
      const ws =
        typeof args.workspace === "number" && Number.isFinite(args.workspace)
          ? Math.max(1, Math.min(10, Math.round(args.workspace)))
          : null;
      if (ws === null) return { ok: false, error: "Specify workspace (1..10) or canvas: true" };
      d.onAction(`Switching to workspace ${ws}`);
      d.workspaces.go(ws);
      return { ok: true, workspace: ws };
    }

    case "control_system": {
      const changed: string[] = [];
      if (typeof args.volume === "number" && Number.isFinite(args.volume)) {
        const v = Math.max(0, Math.min(100, Math.round(args.volume)));
        setOutputVolume(v / 100, true);
        flashLevel("volume");
        changed.push(`volume ${v}%`);
      }
      if (typeof args.muted === "boolean") {
        setOutputMuted(args.muted, d.volumeMuted);
        flashLevel("volume");
        changed.push(args.muted ? "muted" : "unmuted");
      }
      if (typeof args.brightness === "number" && Number.isFinite(args.brightness)) {
        const b = Math.max(0, Math.min(100, Math.round(args.brightness)));
        setDisplayBrightness(b);
        flashLevel("brightness");
        changed.push(`brightness ${b}%`);
      }
      if (typeof args.night_light === "boolean") {
        d.session.setNight({ ...d.session.night, on: args.night_light });
        changed.push(`night light ${args.night_light ? "on" : "off"}`);
      }
      if (typeof args.theme === "string" && args.theme.trim() !== "") {
        const q = args.theme.trim().toLowerCase();
        const found = themes.find((t) => t.id.toLowerCase() === q || t.name.toLowerCase() === q || t.name.toLowerCase().includes(q));
        if (found) {
          d.session.setTheme(found.id);
          changed.push(`theme ${found.name}`);
        } else {
          return { ok: false, error: `Unknown theme "${args.theme}". Available sample: ${themes.slice(0, 8).map((t) => t.id).join(", ")}` };
        }
      }
      if (args.lock === true) {
        changed.push("locked");
        setTimeout(() => lockSession(), 150);
      }
      d.onAction(changed.length ? changed.join(" · ") : "System updated");
      return { ok: true, changed };
    }

    case "run_shell": {
      const command = typeof args.command === "string" ? args.command.trim() : "";
      if (!command) return { ok: false, error: "Command is empty" };
      const timeout = typeof args.timeout_ms === "number" && Number.isFinite(args.timeout_ms) ? Math.min(60000, Math.max(500, args.timeout_ms)) : 25000;
      d.onAction(`Running: ${command.slice(0, 26)}${command.length > 26 ? "…" : ""}`);
      const res = await runBash(command, timeout);
      return { ok: res.exitCode === 0, ...res };
    }

    case "clipboard": {
      const action = String(args.action ?? "read").toLowerCase();
      if (action === "write") {
        const text = typeof args.text === "string" ? args.text : "";
        d.onAction("Copied to clipboard");
        await copyData("text/plain", Buffer.from(text, "utf8"));
        return { ok: true, action: "write", bytes: text.length };
      }
      d.onAction("Reading clipboard");
      const text = await readClipboard();
      return { ok: true, action: "read", text };
    }

    case "run_agent_task": {
      const rawGoal = args.goal ?? args.task ?? args.prompt ?? args.instruction;
      const goal = typeof rawGoal === "string" ? rawGoal.trim() : "";
      if (!goal) return { ok: false, error: "Goal is empty" };
      if (!ctx.startWorkerTask) return { ok: false, error: "Background agent worker is unavailable." };
      d.onAction(`Agent: ${goal.slice(0, 24)}${goal.length > 24 ? "…" : ""}`);
      return ctx.startWorkerTask(goal, {
        context: typeof args.context === "string" ? args.context : undefined,
        newSession: Boolean(args.new_session),
        replace: args.replace !== false,
      });
    }

    case "check_agent_task": {
      if (!ctx.getWorkerStatus) return { ok: false, error: "Background agent worker is unavailable." };
      return ctx.getWorkerStatus();
    }

    case "cancel_agent_task": {
      if (!ctx.cancelWorkerTask) return { ok: false, error: "Background agent worker is unavailable." };
      d.onAction("Cancelled agent task");
      return ctx.cancelWorkerTask();
    }

    case "push_ui": {
      const clear = Boolean(args.clear);
      const rawKind = typeof args.kind === "string" ? args.kind.trim().toLowerCase() : "markdown";
      const kind: VoiceUiKind =
        rawKind === "math" || rawKind === "markdown" || rawKind === "code" || rawKind === "html"
          ? rawKind
          : "markdown";
      const pushFn = ctx.pushUi ?? d.onPushUi;
      if (!pushFn) return { ok: false, error: "Voice transcript UI bridge is unavailable." };
      const res = pushFn({
        kind,
        content: typeof args.content === "string" ? args.content : undefined,
        title: typeof args.title === "string" ? args.title : undefined,
        caption: typeof args.caption === "string" ? args.caption : undefined,
        language: typeof args.language === "string" ? args.language : undefined,
        mode: args.mode === "append" ? "append" : "replace",
        clear,
      });
      if (res.ok) {
        d.onAction(clear ? "Cleared visual card" : kind === "math" ? "Rendered math" : "Updated transcript UI");
        if (!clear) {
          return { ...res, displayed: true, note: "Displayed to user; do not repeat what you already said." };
        }
      }
      return res;
    }

    case "close_voice_assistant": {
      d.onAction("Closing voice assistant");
      d.onCloseAssistant(1400);
      return { ok: true };
    }

    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

export function voiceDeskOutputSync() {
  return useOutputVolume();
}

export interface VoiceDesktopServerOptions {
  onToolCall?: (
    callId: number,
    name: string,
    args: Record<string, unknown>,
    phase: "start" | "done",
    result?: Record<string, unknown>,
  ) => void;
}

const sockGlobal = globalThis as { omarchyVoiceSockSeq?: number; omarchyVoiceCallSeq?: number };

/**
 * Starts a local 0600 Unix domain socket bridge allowing the background worker
 * (via voiceDesktop.mjs) to invoke `executeVoiceTool` asynchronously for desktop control.
 */
export function startVoiceDesktopServer(opts: VoiceDesktopServerOptions = {}): { socketPath: string; stop: () => void } {
  const dir = process.env.XDG_RUNTIME_DIR ?? tmpdir();
  const sockSeq = (sockGlobal.omarchyVoiceSockSeq = (sockGlobal.omarchyVoiceSockSeq ?? 0) + 1);
  const socketPath = join(dir, `omarchy-voice-worker-${process.pid}-${Date.now()}-${sockSeq}.sock`);
  try {
    unlinkSync(socketPath);
  } catch {
    // ignore missing file
  }

  const sockets = new Set<Socket>();
  const server: Server = createServer((conn) => {
    sockets.add(conn);
    conn.on("close", () => sockets.delete(conn));
    let buf = "";
    conn.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let nl = buf.indexOf("\n");
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        nl = buf.indexOf("\n");
        if (!line) continue;
        void (async () => {
          const callId = (sockGlobal.omarchyVoiceCallSeq = (sockGlobal.omarchyVoiceCallSeq ?? 0) + 1);
          let toolName = "";
          let toolArgs: Record<string, unknown> = {};
          let started = false;
          try {
            const parsed: unknown = JSON.parse(line);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("Invalid desktop request payload");
            }
            const req = parsed as { name?: unknown; args?: unknown };
            if (typeof req.name !== "string" || req.name.trim() === "") {
              throw new Error("Missing desktop tool name");
            }
            toolName = req.name.trim();
            toolArgs =
              req.args && typeof req.args === "object" && !Array.isArray(req.args)
                ? (req.args as Record<string, unknown>)
                : {};
            started = true;
            opts.onToolCall?.(callId, toolName, toolArgs, "start");
            const res = await executeVoiceTool(toolName, toolArgs, { sendVisualFrame: () => {} });
            opts.onToolCall?.(callId, toolName, toolArgs, "done", res);
            if (!conn.destroyed && conn.writable) {
              try {
                conn.write(JSON.stringify(res) + "\n");
              } catch {
                // ignore closing socket
              }
            }
          } catch (err) {
            const errRes = { ok: false, error: err instanceof Error ? err.message : String(err) };
            if (started) opts.onToolCall?.(callId, toolName, toolArgs, "done", errRes);
            if (!conn.destroyed && conn.writable) {
              try {
                conn.write(JSON.stringify(errRes) + "\n");
              } catch {
                // ignore closing socket
              }
            }
          }
        })();
      }
    });
    conn.on("error", () => {});
  });

  server.on("error", (err) => {
    console.error("[voice] desktop socket error:", err.message);
  });

  const cleanupFiles = () => {
    try {
      unlinkSync(socketPath);
    } catch {
      // ignore
    }
    try {
      unlinkSync(defaultWorkerPngPath);
    } catch {
      // ignore
    }
  };

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    process.removeListener("exit", stop);
    for (const s of sockets) {
      try {
        s.destroy();
      } catch {
        // ignore
      }
    }
    sockets.clear();
    try {
      server.close();
    } catch {
      // ignore
    }
    cleanupFiles();
  };

  process.once("exit", stop);

  server.listen(socketPath, () => {
    try {
      chmodSync(socketPath, 0o600);
    } catch {
      // ignore chmod failure
    }
  });

  return { socketPath, stop };
}
