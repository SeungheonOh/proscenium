/**
 * Voice Assistant state store and Gemini Live API bidirectional WebSocket client.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { useSyncExternalStore } from "react";
import { createProcessStore } from "./store.js";
import {
  MicStream,
  SpeakerStream,
  VoiceEchoCanceller,
  zeroMicPcmBase64,
  type Bands,
  type SpectralFrame,
} from "./voiceAudio.js";
import {
  captureScreenFrame,
  executeVoiceTool,
  voiceToolDeclarations,
  type VoiceUiCard,
  type VoiceUiKind,
  type VoiceUiPushInput,
} from "./voiceTools.js";
import { VoiceWorkerManager, type WorkerSnapshot } from "./voiceWorker.js";

export type VoicePhase =
  | "closed"
  | "needs_key"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "acting"
  | "demo"
  | "error";

export const voiceNames = ["Aoede", "Puck", "Kore", "Fenrir", "Charon", "Zephyr"] as const;
export type VoiceName = (typeof voiceNames)[number];

export interface VoiceAction {
  id: number;
  label: string;
  at: number;
}

export type { WorkerSnapshot, WorkerStep } from "./voiceWorker.js";
export type { VoiceUiCard, VoiceUiKind, VoiceUiPushInput } from "./voiceTools.js";

export interface VoiceState {
  open: boolean;
  phase: VoicePhase;
  muted: boolean;
  visionLive: boolean;
  voiceName: VoiceName;
  model: string;
  hasKey: boolean;
  editingKey: boolean;
  level: number;
  bands: Bands;
  userTranscript: string;
  assistantTranscript: string;
  uiCards: readonly VoiceUiCard[];
  activeTool: string | null;
  worker: WorkerSnapshot | null;
  recentActions: readonly VoiceAction[];
  actionRipple: { serial: number; x: number; y: number } | null;
  error: string | null;
}

const configDir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "proscenium");
const keyFile = join(configDir, "gemini-key");
const prefsFile = join(configDir, "voice.json");
const envFile = join(configDir, "env");

const defaultModel =
  process.env.OMARCHY_GEMINI_VOICE_MODEL ??
  process.env.GEMINI_LIVE_MODEL ??
  "models/gemini-4-live";

const systemInstruction = `You are Omarchy's built-in voice assistant on a Linux Wayland desktop running Proscenium.
You can handle simple quick actions directly AND delegate any complex multi-step work to a smarter autonomous background agent.

Guidelines:
- Keep spoken answers concise, natural, and clear — you are speaking out loud.
- Call action tools (control_system, switch_workspace, launch_app, open_url, manage_window, take_screenshot, mouse_click, push_ui, etc.) SILENTLY FIRST without announcing them beforehand — NEVER say "Sure, switching the theme…" before calling a tool and then repeat it after the tool returns. Wait for the tool result, then confirm concisely ONCE.
- Handle quick 1-step requests directly with fast tools (volume/brightness/theme/night light via control_system, switching workspace, launching a single app, managing a window, clipboard, quick shell query).
- When explaining math equations, derivations, formulas, tables, diagrams, or code snippets, call push_ui (kind: "math" with LaTeX, kind: "markdown" with $...$ / $$...$$ / tables / mermaid fences, or kind: "code") FIRST before speaking, then explain the visual ONCE after the tool returns.
- Call push_ui ONCE per visual and NEVER repeat or rephrase a sentence you already spoke in the same or previous turn.
- If the user interrupts or says 'stop', 'quiet', 'pause', 'shut up', or 'cancel', stop immediately and stay silent or say only 'Okay' — NEVER continue or repeat your previous explanation.
- Whenever the user asks to start or run a background task/agent, or asks for multi-step coding, file editing, browser/web, research, or complex GUI work, you MUST call run_agent_task — NEVER say you started a background task unless you actually called run_agent_task and received ok: true. It runs asynchronously in the background—once started, tell the user you've kicked it off so you can stay in conversation, and report the summary when notified.
- When live screen sharing is enabled, live desktop frames stream automatically via video input with a 0..1000 coordinate grid, and you can still call take_screenshot anytime for a fresh gridded frame.
- ALL pointer tools (mouse_click, mouse_move, mouse_drag, mouse_scroll) take NORMALIZED 0..1000 coordinates (x: 0 left edge to 1000 right edge; y: 0 top edge to 1000 bottom edge), NOT pixel coordinates. Read positions directly from the 100..900 grid lines and edge labels on the screenshot (call take_screenshot first if you haven't seen a fresh frame).`;

function readSavedPrefs(): { voiceName: VoiceName } {
  try {
    const parsed = JSON.parse(readFileSync(prefsFile, "utf8")) as { voiceName?: string };
    if (parsed.voiceName && (voiceNames as readonly string[]).includes(parsed.voiceName)) {
      return { voiceName: parsed.voiceName as VoiceName };
    }
  } catch {
    // ignore missing/corrupt prefs
  }
  return { voiceName: "Aoede" };
}

function writeSavedPrefs(voiceName: VoiceName): void {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    writeFileSync(prefsFile, JSON.stringify({ voiceName }, null, 2) + "\n", { mode: 0o600 });
  } catch {
    // ignore write failures
  }
}

export function loadGeminiApiKey(): string | null {
  const fromEnv = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "").trim();
  if (fromEnv) return fromEnv;

  try {
    if (existsSync(keyFile)) {
      const saved = readFileSync(keyFile, "utf8").trim();
      if (saved) return saved;
    }
  } catch {
    // ignore
  }

  try {
    if (existsSync(envFile)) {
      const raw = readFileSync(envFile, "utf8");
      const match = raw.match(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY)=["']?([^\s"'#]+)["']?/m);
      if (match?.[1]) return match[1].trim();
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveGeminiApiKey(key: string): void {
  const clean = key.trim();
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  writeFileSync(keyFile, clean + "\n", { mode: 0o600 });
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // ignore
  }
  voiceStore.update({ hasKey: clean.length > 0, editingKey: false });
  if (clean && voiceStore.get().open) {
    connectGeminiLive();
  }
}

const initialPrefs = readSavedPrefs();

const voiceStore = createProcessStore<VoiceState>("omarchyVoiceState", {
  open: false,
  phase: "closed",
  muted: false,
  visionLive: false,
  voiceName: initialPrefs.voiceName,
  model: defaultModel,
  hasKey: loadGeminiApiKey() !== null,
  editingKey: false,
  level: 0,
  bands: [0, 0, 0, 0],
  userTranscript: "",
  assistantTranscript: "",
  uiCards: [],
  activeTool: null,
  worker: null,
  recentActions: [],
  actionRipple: null,
  error: null,
});

// Clean up any stale worker / UI card shape after hot reload.
if (voiceStore.get().worker === undefined) {
  voiceStore.update({ worker: null });
}
if (!Array.isArray(voiceStore.get().uiCards)) {
  voiceStore.update({ uiCards: [] });
}
if (voiceStore.get().model !== defaultModel) {
  voiceStore.update({ model: defaultModel });
}

export function useVoice(): VoiceState {
  return voiceStore.useStore();
}

export function useVoiceOpen(): boolean {
  return useSyncExternalStore(voiceStore.subscribe, () => voiceStore.get().open);
}

let cachedVoiceStatus: { open: boolean; muted: boolean; phase: VoicePhase } | null = null;

export function useVoiceKeyCardOpen(): boolean {
  return useSyncExternalStore(voiceStore.subscribe, () => {
    const s = voiceStore.get();
    return s.open && (s.editingKey || s.phase === "needs_key");
  });
}

export function useVoiceStatus(): { open: boolean; muted: boolean; phase: VoicePhase } {
  return useSyncExternalStore(voiceStore.subscribe, () => {
    const s = voiceStore.get();
    if (
      cachedVoiceStatus &&
      cachedVoiceStatus.open === s.open &&
      cachedVoiceStatus.muted === s.muted &&
      cachedVoiceStatus.phase === s.phase
    ) {
      return cachedVoiceStatus;
    }
    cachedVoiceStatus = { open: s.open, muted: s.muted, phase: s.phase };
    return cachedVoiceStatus;
  });
}

interface VoiceRuntime {
  ws: WebSocket | null;
  mic: MicStream | null;
  speaker: SpeakerStream | null;
  aec?: VoiceEchoCanceller | null;
  suppressedTurn?: boolean;
  cancelledToolIds?: Set<string>;
  turnOutputText?: string;
  lastUserLogged?: string;
  recentTool?: { key: string; at: number; result: Record<string, unknown> } | null;
  worker?: VoiceWorkerManager | null;
  workerDismissTimer?: ReturnType<typeof setTimeout> | null;
  closeTimer?: ReturnType<typeof setTimeout> | null;
  visionTimer: ReturnType<typeof setInterval> | null;
  visionInFlight?: boolean;
  demoTimer: ReturnType<typeof setInterval> | null;
  turnDone: boolean;
  actionSeq: number;
  rippleSeq: number;
  uiCardSeq?: number;
  lastWorkerUiTaskId?: number;
  awaitingNewUserTurn: boolean;
  awaitingNewAssistantTurn: boolean;
  sessionGen: number;
}

const runtime = ((globalThis as { omarchyVoiceRuntime?: VoiceRuntime }).omarchyVoiceRuntime ??= {
  ws: null,
  mic: null,
  speaker: null,
  aec: null,
  suppressedTurn: false,
  cancelledToolIds: new Set(),
  turnOutputText: "",
  lastUserLogged: "",
  recentTool: null,
  closeTimer: null,
  visionTimer: null,
  visionInFlight: false,
  demoTimer: null,
  turnDone: true,
  actionSeq: 0,
  rippleSeq: 0,
  uiCardSeq: 0,
  awaitingNewUserTurn: true,
  awaitingNewAssistantTurn: true,
  sessionGen: 0,
});

function stripMathDelimiters(raw: string): string {
  const s = raw.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length >= 4) {
    const inner = s.slice(2, -2);
    if (!inner.includes("$$")) return inner.trim();
  } else if (s.startsWith("\\[") && s.endsWith("\\]") && s.length >= 4) {
    const inner = s.slice(2, -2);
    if (!inner.includes("\\[") && !inner.includes("\\]")) return inner.trim();
  }
  return s;
}

function normalizeLatexDelimiters(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
    .replace(/\\\((.+?)\\\)/g, (_, inner: string) => `$${inner.trim()}$`);
}

export function clearVoiceUi(): void {
  voiceStore.update({ uiCards: [] });
}

export function pushVoiceUi(input: VoiceUiPushInput): { ok: boolean; count: number; id?: number } {
  const cur = voiceStore.get();
  const cards = Array.isArray(cur.uiCards) ? cur.uiCards : [];
  if (input.clear) {
    voiceStore.update({ uiCards: [] });
    return { ok: true, count: 0 };
  }
  const kind: VoiceUiKind =
    input.kind === "math" || input.kind === "markdown" || input.kind === "code" || input.kind === "html"
      ? input.kind
      : "markdown";
  const rawContent = typeof input.content === "string" ? input.content.trim() : "";
  const content = kind === "math" ? stripMathDelimiters(rawContent) : rawContent;
  if (!content) {
    return { ok: false, count: cards.length };
  }
  const id = (runtime.uiCardSeq = (runtime.uiCardSeq ?? 0) + 1);
  if (cur.worker?.running) {
    runtime.lastWorkerUiTaskId = cur.worker.id;
  }
  const card: VoiceUiCard = {
    id,
    kind,
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    content: content.slice(0, 12000),
    ...(input.caption?.trim() ? { caption: input.caption.trim() } : {}),
    ...(input.language?.trim() ? { language: input.language.trim() } : {}),
    at: Date.now(),
  };
  const next = input.mode === "append" ? [...cards, card].slice(-4) : [card];
  voiceStore.update({ uiCards: next });
  return { ok: true, count: next.length, id };
}

export function recordVoiceAction(label: string, point?: { x: number; y: number }): void {
  const id = ++runtime.actionSeq;
  const current = voiceStore.get();
  const nextActions = [{ id, label, at: Date.now() }, ...current.recentActions].slice(0, 3);
  voiceStore.update({
    recentActions: nextActions,
    ...(point ? { actionRipple: { serial: ++runtime.rippleSeq, x: point.x, y: point.y } } : {}),
  });
}

function stopVisionTimer(): void {
  runtime.visionInFlight = false;
  if (runtime.visionTimer) {
    clearInterval(runtime.visionTimer);
    runtime.visionTimer = null;
  }
}

function stopDemoTimer(): void {
  if (runtime.demoTimer) {
    clearInterval(runtime.demoTimer);
    runtime.demoTimer = null;
  }
}

function stopWorkerDismissTimer(): void {
  if (runtime.workerDismissTimer) {
    clearTimeout(runtime.workerDismissTimer);
    runtime.workerDismissTimer = null;
  }
}

function stopStreams(): void {
  ++runtime.sessionGen;
  stopVisionTimer();
  stopDemoTimer();
  stopWorkerDismissTimer();
  if (runtime.closeTimer) {
    clearTimeout(runtime.closeTimer);
    runtime.closeTimer = null;
  }
  runtime.mic?.stop();
  runtime.mic = null;
  runtime.speaker?.stop();
  runtime.speaker = null;
  runtime.aec?.stop();
  runtime.aec = null;
  runtime.suppressedTurn = false;
  runtime.cancelledToolIds?.clear();
  runtime.turnOutputText = "";
  runtime.lastUserLogged = "";
  runtime.recentTool = null;
  runtime.lastWorkerUiTaskId = undefined;
  runtime.worker?.stopAll();
  runtime.worker = null;
  voiceStore.update({ worker: null });
  if (runtime.ws) {
    const ws = runtime.ws;
    runtime.ws = null;
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
}

const idempotentTools = new Set(["push_ui", "control_system", "switch_workspace", "open_url", "close_voice_assistant"]);

function sendJson(payload: unknown): void {
  const ws = runtime.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore send on closing socket
  }
}

function sendAudioChunk(pcmBase64: string): void {
  sendJson({
    realtimeInput: {
      audio: { mimeType: "audio/pcm;rate=16000", data: pcmBase64 },
    },
  });
}

function sendVideoFrame(frame: { mimeType: string; base64: string }): void {
  sendJson({
    realtimeInput: {
      video: { mimeType: frame.mimeType, data: frame.base64 },
    },
  });
}

function decodeWsDataSync(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  return null;
}

async function decodeWsBlob(data: Blob): Promise<string | null> {
  try {
    return Buffer.from(await data.arrayBuffer()).toString("utf8");
  } catch {
    return null;
  }
}

function publishSpectral(frame: SpectralFrame): void {
  const cur = voiceStore.get();
  if (
    Math.abs(cur.level - frame.level) < 0.005 &&
    Math.abs(cur.bands[0] - frame.bands[0]) < 0.005 &&
    Math.abs(cur.bands[1] - frame.bands[1]) < 0.005 &&
    Math.abs(cur.bands[2] - frame.bands[2]) < 0.005 &&
    Math.abs(cur.bands[3] - frame.bands[3]) < 0.005
  ) {
    return;
  }
  voiceStore.update({ level: frame.level, bands: frame.bands });
}

function startSyntheticDemoWave(phase: VoicePhase): void {
  stopDemoTimer();
  let t = 0;
  if (phase === "acting") {
    recordVoiceAction("Clicking (640, 360)", { x: 640, y: 360 });
  }
  voiceStore.update({
    open: true,
    phase,
    muted: false,
    editingKey: false,
    error: null,
    userTranscript: phase === "speaking" || phase === "acting" ? "Open a terminal and check system load." : "",
    assistantTranscript:
      phase === "speaking"
        ? "Launching Foot terminal now and checking CPU and memory load for you."
        : phase === "acting"
          ? "Clicking target control and running command…"
          : "",
    activeTool: phase === "acting" ? "Clicking (640, 360)" : null,
  });

  runtime.demoTimer = setInterval(() => {
    t += 0.14;
    const base = phase === "listening" ? 0.34 : phase === "thinking" ? 0.48 : 0.72;
    const level = Math.min(1, Math.max(0.12, base + 0.22 * Math.sin(t * 2.1) + 0.1 * Math.cos(t * 3.7)));
    const bands: Bands = [
      Math.min(1, Math.max(0.08, 0.55 + 0.38 * Math.sin(t * 1.9))),
      Math.min(1, Math.max(0.08, 0.5 + 0.42 * Math.cos(t * 2.7 + 0.8))),
      Math.min(1, Math.max(0.08, 0.45 + 0.4 * Math.sin(t * 3.8 + 1.6))),
      Math.min(1, Math.max(0.08, 0.35 + 0.38 * Math.cos(t * 5.1 + 2.1))),
    ];
    publishSpectral({ level, bands });
  }, 50);
}

/** Starts local live microphone shader visualizer mode (no Gemini API key needed). */
export function startVoiceDemo(): void {
  stopStreams();
  const gen = ++runtime.sessionGen;
  voiceStore.update({
    open: true,
    phase: "demo",
    muted: false,
    editingKey: false,
    error: null,
    activeTool: null,
    userTranscript: "Mic Visualizer Mode · Speak to test shader",
    assistantTranscript: "",
  });

  runtime.mic = new MicStream({
    onAudio: (_b64, spectral) => {
      if (gen !== runtime.sessionGen) return;
      publishSpectral(spectral);
    },
    onLevel: (spectral) => {
      if (gen !== runtime.sessionGen) return;
      publishSpectral(spectral);
    },
    onError: () => {
      if (gen !== runtime.sessionGen) return;
      startSyntheticDemoWave("demo");
    },
  });
}

function connectGeminiLive(): void {
  const apiKey = loadGeminiApiKey();
  if (!apiKey) {
    stopStreams();
    voiceStore.update({ open: true, phase: "needs_key", hasKey: false, editingKey: true, error: null });
    return;
  }

  stopStreams();
  const gen = ++runtime.sessionGen;
  const model = defaultModel;
  runtime.turnDone = true;
  runtime.suppressedTurn = false;
  runtime.cancelledToolIds = new Set();
  runtime.turnOutputText = "";
  runtime.lastUserLogged = "";
  runtime.recentTool = null;
  runtime.awaitingNewUserTurn = true;
  runtime.awaitingNewAssistantTurn = true;

  voiceStore.update({
    open: true,
    phase: "connecting",
    model,
    hasKey: true,
    editingKey: false,
    error: null,
    activeTool: null,
    level: 0.12,
    bands: [0.1, 0.1, 0.1, 0.1],
  });

  const aec = new VoiceEchoCanceller();
  runtime.aec = aec;

  const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  runtime.ws = ws;

  const speaker = new SpeakerStream({
    onLevel: (spectral, active) => {
      if (gen !== runtime.sessionGen) return;
      publishSpectral(spectral);
      const cur = voiceStore.get();
      if (!active && cur.phase === "speaking" && runtime.turnDone) {
        voiceStore.update({ phase: "listening" });
      }
    },
    onError: (msg) => {
      if (gen !== runtime.sessionGen) return;
      console.error("[voice] speaker:", msg);
      voiceStore.update({ error: msg });
    },
  });
  runtime.speaker = speaker;

  const ensureWorker = (): VoiceWorkerManager => {
    if (!runtime.worker) {
      runtime.worker = new VoiceWorkerManager({
        onUpdate: (snap: WorkerSnapshot) => {
          if (gen !== runtime.sessionGen) return;
          stopWorkerDismissTimer();
          voiceStore.update({ worker: snap });
        },
        onComplete: (snap: WorkerSnapshot) => {
          if (gen !== runtime.sessionGen) return;
          stopWorkerDismissTimer();
          voiceStore.update({ worker: snap });
          if (
            snap.status === "done" &&
            snap.output &&
            runtime.lastWorkerUiTaskId !== snap.id &&
            /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/.test(snap.output)
          ) {
            runtime.lastWorkerUiTaskId = snap.id;
            pushVoiceUi({
              kind: "markdown",
              title: snap.goal.slice(0, 48),
              content: normalizeLatexDelimiters(snap.output),
              mode: "replace",
            });
          }
          if (snap.status === "cancelled" || runtime.ws?.readyState !== WebSocket.OPEN) return;
          const full = snap.output || "Completed with no text output.";
          const summary =
            snap.status === "done"
              ? full.length > 1500
                ? full.slice(-1500)
                : full
              : `Error: ${snap.error || snap.output || "Task failed."}`;
          sendJson({
            realtimeInput: {
              text: `[Background agent task #${snap.id} finished]\nGoal: ${snap.goal}\nStatus: ${snap.status}\nResult: ${summary}\n\nBriefly report this result to the user out loud in 1-2 natural spoken sentences.`,
            },
          });
        },
      });
    }
    return runtime.worker;
  };

  ws.addEventListener("open", () => {
    if (gen !== runtime.sessionGen) return;
    console.log("[voice] setup model:", model);
    sendJson({
      setup: {
        model,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceStore.get().voiceName,
              },
            },
          },
        },
        realtimeInputConfig: {
          automaticActivityDetection: { disabled: false },
          activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: { parts: [{ text: systemInstruction }] },
        tools: [{ functionDeclarations: voiceToolDeclarations }],
      },
    });
  });

  ws.addEventListener("message", async (event) => {
    if (gen !== runtime.sessionGen) return;
    const raw =
      decodeWsDataSync(event.data) ??
      (typeof Blob !== "undefined" && event.data instanceof Blob ? await decodeWsBlob(event.data) : null);
    if (gen !== runtime.sessionGen || !raw) return;

    let msg: Record<string, any>;
    try {
      msg = JSON.parse(raw) as Record<string, any>;
    } catch {
      return;
    }

    if (msg.setupComplete !== undefined) {
      const aecReady = await aec.ready;
      if (gen !== runtime.sessionGen) return;
      if (aecReady) {
        speaker.setTarget(aec.sinkName);
        console.log("[voice] aec: active");
      } else {
        console.log("[voice] aec: fallback");
      }
      voiceStore.update({ phase: "listening", error: null });
      if (voiceStore.get().visionLive) startVisionLoop();
      let aecSpeechFrames = 0;
      let bargeHoldUntil = 0;
      let fallbackBargeFrames = 0;
      runtime.mic = new MicStream({
        target: aecReady ? aec.sourceName : undefined,
        onAudio: (pcmBase64, spectral) => {
          if (gen !== runtime.sessionGen) return;
          const cur = voiceStore.get();
          const now = Date.now();
          if (aecReady) {
            const speakingOut = speaker.isActive() || speaker.isEchoGated();
            if (speakingOut) {
              if (spectral.level >= 0.14) {
                aecSpeechFrames++;
                if (aecSpeechFrames >= 2) {
                  bargeHoldUntil = now + 1500;
                }
                if (aecSpeechFrames >= 3 && spectral.level >= 0.22 && speaker.isActive()) {
                  console.log("[voice] local barge-in interrupt");
                  if (!runtime.turnDone) runtime.suppressedTurn = true;
                  speaker.interrupt();
                  runtime.awaitingNewAssistantTurn = true;
                  if (cur.phase === "speaking") {
                    voiceStore.update({ phase: "listening", level: 0, bands: [0, 0, 0, 0] });
                  }
                }
              } else {
                aecSpeechFrames = 0;
              }
              const chunk = now < bargeHoldUntil || aecSpeechFrames >= 2 ? pcmBase64 : zeroMicPcmBase64;
              if (now < bargeHoldUntil && !speaker.isActive() && cur.phase !== "acting") {
                publishSpectral(spectral);
              }
              sendAudioChunk(chunk);
              return;
            }
            aecSpeechFrames = 0;
            if (!speaker.isActive() && cur.phase !== "acting") {
              publishSpectral(spectral);
            }
            sendAudioChunk(pcmBase64);
            return;
          }
          const gated = !runtime.turnDone || speaker.isEchoGated() || cur.phase === "speaking";
          if (gated) {
            if (spectral.level >= 0.42) {
              fallbackBargeFrames++;
              if (fallbackBargeFrames < 4) return;
              fallbackBargeFrames = 0;
              interruptVoiceSpeech();
            } else {
              fallbackBargeFrames = 0;
              return;
            }
          } else {
            fallbackBargeFrames = 0;
            if (cur.phase !== "acting") {
              publishSpectral(spectral);
            }
          }
          sendAudioChunk(pcmBase64);
        },
        onLevel: (spectral) => {
          if (gen !== runtime.sessionGen) return;
          if (!speaker.isActive() && runtime.turnDone) publishSpectral(spectral);
        },
        onError: (err) => {
          if (gen !== runtime.sessionGen) return;
          console.error("[voice] mic:", err);
          voiceStore.update({ error: err });
        },
      });
      if (voiceStore.get().muted) runtime.mic.setMuted(true);
      return;
    }

    if (msg.error) {
      const errMsg = typeof msg.error.message === "string" ? msg.error.message : JSON.stringify(msg.error);
      console.error("[voice] server error:", errMsg);
      stopStreams();
      voiceStore.update({ phase: "error", error: errMsg });
      return;
    }

    const cancelledIds = msg.toolCallCancellation?.ids;
    if (Array.isArray(cancelledIds)) {
      runtime.cancelledToolIds ??= new Set();
      for (const cid of cancelledIds) runtime.cancelledToolIds.add(String(cid));
      console.log("[voice] toolCallCancellation:", cancelledIds.join(", "));
    }

    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) {
        console.log("[voice] server interrupted");
        runtime.suppressedTurn = false;
        runtime.turnOutputText = "";
        speaker.interrupt();
        runtime.turnDone = true;
        runtime.awaitingNewAssistantTurn = true;
        if (voiceStore.get().phase === "speaking") {
          voiceStore.update({ phase: "listening", level: 0, bands: [0, 0, 0, 0] });
        }
      }

      if (typeof sc.inputTranscription?.text === "string" && sc.inputTranscription.text) {
        const chunk = sc.inputTranscription.text;
        const curState = voiceStore.get();
        if (chunk.trim() !== "" && (speaker.isActive() || curState.phase === "speaking")) {
          console.log("[voice] user transcript interrupted speaker");
          speaker.interrupt();
          if (!runtime.turnDone) runtime.suppressedTurn = true;
          runtime.awaitingNewAssistantTurn = true;
        } else if (runtime.turnDone) {
          runtime.suppressedTurn = false;
        }
        const prev = runtime.awaitingNewUserTurn ? "" : curState.userTranscript;
        const nextTranscript = (prev + chunk).slice(-240);
        if (/^(stop|quiet|shut up|pause|cancel|never ?mind|be quiet)[.!?]*$/i.test(nextTranscript.trim())) {
          speaker.interrupt();
          if (!runtime.turnDone) runtime.suppressedTurn = true;
        }
        runtime.awaitingNewUserTurn = false;
        runtime.awaitingNewAssistantTurn = true;
        voiceStore.update({
          userTranscript: nextTranscript,
          ...(curState.phase === "listening" || curState.phase === "speaking" ? { phase: "thinking" } : {}),
        });
      }

      if (typeof sc.outputTranscription?.text === "string" && sc.outputTranscription.text) {
        const chunk = sc.outputTranscription.text;
        const prev = runtime.awaitingNewAssistantTurn ? "" : voiceStore.get().assistantTranscript;
        runtime.awaitingNewAssistantTurn = false;
        runtime.turnOutputText = (runtime.turnOutputText ?? "") + chunk;
        voiceStore.update({ assistantTranscript: (prev + chunk).slice(-320) });
      }

      const parts = sc.modelTurn?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          const inline = part?.inlineData;
          if (inline?.data && typeof inline.mimeType === "string" && inline.mimeType.startsWith("audio/pcm")) {
            if (runtime.suppressedTurn) continue;
            if (!runtime.awaitingNewUserTurn) {
              const userText = voiceStore.get().userTranscript.trim();
              if (userText && userText !== runtime.lastUserLogged) {
                console.log("[voice] user:", userText.slice(0, 140));
                runtime.lastUserLogged = userText;
              }
            }
            runtime.turnDone = false;
            runtime.awaitingNewUserTurn = true;
            if (voiceStore.get().phase !== "acting") {
              voiceStore.update({ phase: "speaking" });
            }
            speaker.write(Buffer.from(inline.data, "base64"));
          }
        }
      }

      if (sc.turnComplete) {
        const spoken = (runtime.turnOutputText ?? "").trim();
        if (spoken) {
          console.log("[voice] assistant:", spoken.slice(0, 140));
        }
        runtime.turnOutputText = "";
        runtime.suppressedTurn = false;
        runtime.turnDone = true;
        speaker.markTurnComplete();
        runtime.awaitingNewUserTurn = true;
        runtime.awaitingNewAssistantTurn = true;
        if (!speaker.isActive() && voiceStore.get().phase === "speaking") {
          voiceStore.update({ phase: "listening" });
        }
      }
    }

    const calls = msg.toolCall?.functionCalls;
    if (Array.isArray(calls) && calls.length > 0) {
      console.log("[voice] toolCall:", calls.map((c: any) => c.name).join(", "));
      const spokeBeforeTool = (runtime.turnOutputText ?? "").trim().length >= 16;
      runtime.turnOutputText = "";
      voiceStore.update({ phase: "acting", activeTool: calls.map((c: any) => c.name).join(", ") });
      const responses: Array<{ id: string; name: string; response: { output: unknown } }> = [];
      for (const call of calls) {
        const name = String(call.name ?? "");
        const id = String(call.id ?? name);
        if (runtime.cancelledToolIds?.has(id)) {
          runtime.cancelledToolIds.delete(id);
          continue;
        }
        const args = (call.args && typeof call.args === "object" ? call.args : {}) as Record<string, unknown>;
        const dedupKey = idempotentTools.has(name) ? `${name}:${JSON.stringify(args)}` : "";
        if (dedupKey && runtime.recentTool && runtime.recentTool.key === dedupKey && Date.now() - runtime.recentTool.at < 2500) {
          console.log("[voice] toolDedup:", name);
          responses.push({
            id,
            name,
            response: {
              output: {
                ...runtime.recentTool.result,
                deduplicated: true,
                note: "Already executed moments ago — do NOT repeat your previous spoken response.",
              },
            },
          });
          continue;
        }
        voiceStore.update({ activeTool: name.replaceAll("_", " ") });
        try {
          const result = await executeVoiceTool(name, args, {
            sendVisualFrame: sendVideoFrame,
            startWorkerTask: (goal, opts) => ensureWorker().startTask(goal, opts),
            getWorkerStatus: () => (runtime.worker ? runtime.worker.getStatus() : { ok: true, running: false, status: "idle" }),
            cancelWorkerTask: () => (runtime.worker ? runtime.worker.cancelTask() : { ok: true, cancelledTaskId: null }),
            pushUi: (input) => pushVoiceUi(input),
          });
          console.log("[voice] toolResult:", name, "ok=" + String((result as { ok?: unknown })?.ok ?? true));
          if (runtime.cancelledToolIds?.has(id)) {
            runtime.cancelledToolIds.delete(id);
            continue;
          }
          if (dedupKey) {
            runtime.recentTool = { key: dedupKey, at: Date.now(), result };
          }
          const output = spokeBeforeTool
            ? {
                ...result,
                note: "You already spoke to the user before this tool call — do NOT repeat or rephrase what you already said.",
              }
            : result;
          responses.push({ id, name, response: { output } });
        } catch (err) {
          console.error("[voice] toolResult error:", name, err instanceof Error ? err.message : String(err));
          if (runtime.cancelledToolIds?.has(id)) {
            runtime.cancelledToolIds.delete(id);
            continue;
          }
          responses.push({
            id,
            name,
            response: { output: { ok: false, error: err instanceof Error ? err.message : String(err) } },
          });
        }
      }
      if (gen !== runtime.sessionGen) return;
      if (responses.length > 0) {
        sendJson({ toolResponse: { functionResponses: responses } });
      }
      voiceStore.update({
        activeTool: null,
        phase: speaker.isActive() ? "speaking" : "thinking",
      });
    }
  });

  ws.addEventListener("error", (ev) => {
    if (gen !== runtime.sessionGen) return;
    console.error("[voice] ws error:", (ev as { message?: string }).message ?? "Connection error to Gemini Live API");
    const cur = voiceStore.get();
    if (cur.open && cur.phase !== "closed") {
      voiceStore.update({ phase: "error", error: "Connection error to Gemini Live API" });
    }
  });

  ws.addEventListener("close", (event) => {
    if (gen !== runtime.sessionGen) return;
    if (event.code !== 1000) {
      console.error("[voice] ws close:", event.code, event.reason || "(no reason)");
    }
    stopStreams();
    const cur = voiceStore.get();
    if (cur.open && cur.phase !== "needs_key" && cur.phase !== "error") {
      const reason = event.reason || (event.code !== 1000 ? `Disconnected (${event.code})` : "Session ended");
      voiceStore.update({ phase: event.code === 1000 ? "listening" : "error", error: event.code === 1000 ? null : reason });
    }
  });
}

async function pushLiveVisionFrame(announceError = false): Promise<boolean> {
  if (runtime.visionInFlight) return false;
  const cur = voiceStore.get();
  if (!cur.open || !cur.visionLive || runtime.ws?.readyState !== WebSocket.OPEN) return false;
  const gen = runtime.sessionGen;
  runtime.visionInFlight = true;
  try {
    const frame = await captureScreenFrame();
    const after = voiceStore.get();
    if (gen !== runtime.sessionGen || !after.open || !after.visionLive || runtime.ws?.readyState !== WebSocket.OPEN) {
      return false;
    }
    sendVideoFrame(frame);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[voice] vision frame error:", msg);
    if (announceError && gen === runtime.sessionGen) voiceStore.update({ error: msg });
    return false;
  } finally {
    if (gen === runtime.sessionGen) runtime.visionInFlight = false;
  }
}

function startVisionLoop(): void {
  stopVisionTimer();
  void pushLiveVisionFrame(true);
  runtime.visionTimer = setInterval(() => {
    const cur = voiceStore.get();
    if (!cur.open || !cur.visionLive || cur.phase === "acting" || runtime.ws?.readyState !== WebSocket.OPEN) return;
    void pushLiveVisionFrame(false);
  }, 3000);
}

/** Opens Voice Assistant Mode (connects to Gemini Live if configured, otherwise shows setup card). */
export function openVoice(): void {
  const cur = voiceStore.get();
  if (cur.open && cur.phase !== "closed" && cur.phase !== "error") return;
  if (loadGeminiApiKey()) {
    connectGeminiLive();
  } else {
    stopStreams();
    voiceStore.update({
      open: true,
      phase: "needs_key",
      hasKey: false,
      editingKey: true,
      error: null,
    });
  }
}

/** Disconnects audio & WebSocket cleanly and hides Voice Assistant Mode. */
export function closeVoice(delayMs?: number): void {
  if (typeof delayMs === "number" && delayMs > 0) {
    if (runtime.closeTimer) {
      clearTimeout(runtime.closeTimer);
      runtime.closeTimer = null;
    }
    const gen = runtime.sessionGen;
    runtime.closeTimer = setTimeout(() => {
      runtime.closeTimer = null;
      if (gen === runtime.sessionGen) closeVoice();
    }, delayMs);
    return;
  }
  stopStreams();
  voiceStore.update({
    open: false,
    phase: "closed",
    muted: false,
    visionLive: false,
    editingKey: false,
    activeTool: null,
    userTranscript: "",
    assistantTranscript: "",
    uiCards: [],
    recentActions: [],
    error: null,
    level: 0,
    bands: [0, 0, 0, 0],
  });
}

export function toggleVoice(): void {
  if (voiceStore.get().open) closeVoice();
  else openVoice();
}

export function interruptVoiceSpeech(): void {
  const cur = voiceStore.get();
  if (!cur.open) return;
  runtime.suppressedTurn = true;
  runtime.speaker?.interrupt();
  runtime.turnDone = true;
  runtime.awaitingNewUserTurn = true;
  runtime.awaitingNewAssistantTurn = true;
  if (cur.phase === "speaking") {
    voiceStore.update({ phase: "listening", level: 0, bands: [0, 0, 0, 0] });
  }
}

export function toggleVoiceMute(): void {
  const cur = voiceStore.get();
  if (!cur.open) return;
  const muted = !cur.muted;
  runtime.mic?.setMuted(muted);
  voiceStore.update({
    muted,
    ...(muted ? { level: 0, bands: [0, 0, 0, 0] } : {}),
  });
}

export function toggleVisionLive(): void {
  const cur = voiceStore.get();
  if (!cur.open) return;
  const next = !cur.visionLive;
  voiceStore.update({ visionLive: next });
  if (next) {
    recordVoiceAction("Screen sharing on");
    if (runtime.ws?.readyState === WebSocket.OPEN) startVisionLoop();
  } else {
    stopVisionTimer();
    recordVoiceAction("Screen sharing off");
  }
}

export function cycleVoiceName(): void {
  const cur = voiceStore.get();
  const next = voiceNames[(voiceNames.indexOf(cur.voiceName) + 1) % voiceNames.length]!;
  writeSavedPrefs(next);
  voiceStore.update({ voiceName: next });
  if (cur.open && cur.phase !== "needs_key" && cur.phase !== "demo" && loadGeminiApiKey()) {
    connectGeminiLive();
  }
}

export function openVoiceKeyEditor(open = true): void {
  voiceStore.update({ editingKey: open });
}

export function retryVoiceConnection(): void {
  if (loadGeminiApiKey()) connectGeminiLive();
  else voiceStore.update({ phase: "needs_key", editingKey: true, hasKey: false, error: null });
}

export function cancelVoiceWorker(): void {
  runtime.worker?.cancelTask();
  stopWorkerDismissTimer();
  runtime.workerDismissTimer = setTimeout(() => {
    const cur = voiceStore.get().worker;
    if (cur && !cur.running) voiceStore.update({ worker: null });
  }, 2500);
}

export function dismissVoiceWorker(): void {
  stopWorkerDismissTimer();
  voiceStore.update({ worker: null });
}

// Optional headless screenshot preview hook (OMARCHY_VOICE_DEMO=listening|thinking|speaking|acting|worker|math|needs_key|demo)
const demoEnv = process.env.OMARCHY_VOICE_DEMO as (VoicePhase | "worker" | "math") | undefined;
if (demoEnv) {
  setTimeout(() => {
    if (demoEnv === "needs_key") {
      voiceStore.update({ open: true, phase: "needs_key", editingKey: true, hasKey: false });
    } else if (demoEnv === "math") {
      const now = Date.now();
      startSyntheticDemoWave("speaking");
      voiceStore.update({
        userTranscript: "State the Riemann hypothesis.",
        assistantTranscript: "Every non-trivial zero of the Riemann zeta function has real part one-half.",
        uiCards: [
          {
            id: 1,
            kind: "math",
            title: "Riemann Hypothesis",
            content: String.raw`\zeta(s) = \sum_{n=1}^{\infty} \frac{1}{n^s} = 0 \implies \operatorname{Re}(s) = \frac{1}{2}`,
            caption: "For all non-trivial zeros (0 < Re(s) < 1) of the analytically continued zeta function.",
            at: now - 1000,
          },
          {
            id: 2,
            kind: "math",
            title: "Formal Statement",
            content:
              "For all non-trivial zeros of $\\zeta(s)$ (not the trivial zeros at $s = -2, -4, -6, \\dots$), the real part satisfies $\\operatorname{Re}(s) = \\frac{1}{2}$.",
            at: now,
          },
        ],
      });
    } else if (demoEnv === "worker") {
      const now = Date.now();
      startSyntheticDemoWave("listening");
      voiceStore.update({
        userTranscript: "Open Chrome, go to YouTube, and play an Omarchy video.",
        assistantTranscript: "On it — finding an Omarchy video and opening it in Chrome.",
        worker: {
          id: 1,
          goal: "Open Google Chrome, go to YouTube, and play an Omarchy video",
          model: "GPT-6 Luna · Fast",
          step: "Opening URL",
          latestMessage: "",
          reasoning: "",
          steps: [
            { id: 1, label: "Searching web", detail: "Omarchy youtube video", state: "done", at: now - 8000 },
            {
              id: 2,
              label: "Managing windows",
              detail: "list",
              output: "2 windows: foot (ws 1), Google Chrome (ws 2)",
              state: "done",
              at: now - 5000,
            },
            {
              id: 3,
              label: "Opening URL",
              detail: "youtube.com/watch?v=oXJIPs3X55o chrome",
              state: "active",
              at: now - 2000,
            },
          ],
          running: true,
          status: "running",
          output: "",
          error: null,
          startedAt: now - 9000,
          finishedAt: null,
        },
      });
    } else if (demoEnv === "listening" || demoEnv === "thinking" || demoEnv === "speaking" || demoEnv === "acting" || demoEnv === "demo") {
      startSyntheticDemoWave(demoEnv);
    }
  }, 180);
}
