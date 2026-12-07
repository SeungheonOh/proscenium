/**
 * Google AI Ultra voice backend:
 *   PipeWire 16 kHz mic (VAD) -> `superwhisper` cloud/offline STT ->
 *   `agy` (Google AI Ultra subscription, multi-turn conversation + desktop control via voiceCtl.mjs) ->
 *   `uvx edge-tts` neural speech (with espeak-ng fallback) -> ffmpeg 24 kHz PCM -> SpeakerStream.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SpectralFrame } from "./voiceAudio.js";
import { MicStream, SpeakerStream } from "./voiceAudio.js";
import { startVoiceControlServer } from "./voiceTools.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const voiceCtlPath = join(moduleDir, "voiceCtl.mjs");

const defaultUltraModel = process.env.OMARCHY_VOICE_ULTRA_MODEL ?? "gemini-4-carbon-low";

const neuralVoiceMap: Record<string, string> = {
  Aoede: "en-US-AvaMultilingualNeural",
  Puck: "en-US-AndrewMultilingualNeural",
  Kore: "en-US-EmmaMultilingualNeural",
  Fenrir: "en-US-BrianMultilingualNeural",
  Charon: "en-GB-SoniaNeural",
  Zephyr: "en-US-SteffanNeural",
};

/** Checks whether the Google AI Ultra `agy` CLI is installed on PATH or /usr/bin/agy. */
export function hasAgyCli(): boolean {
  if (existsSync("/usr/bin/agy")) return true;
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(":")) {
    if (dir && existsSync(join(dir, "agy"))) return true;
  }
  return false;
}

/** Wraps raw 16 kHz mono signed 16-bit PCM into a standard RIFF WAVE buffer. */
export function encodeWav16k(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // Linear PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(16000, 24); // Sample rate
  header.writeUInt32LE(32000, 28); // Byte rate = 16000 * 1 * 2
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

/** Strips markdown, URLs, and code noise so spoken TTS sounds natural and concise. */
export function speakableText(raw: string): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]{1,3}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 900) return cleaned;
  const cut = cleaned.slice(0, 900);
  const lastPeriod = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (lastPeriod > 300 ? cut.slice(0, lastPeriod + 1) : cut).trim();
}

function runCommand(
  cmd: string,
  args: string[],
  timeoutMs = 15000,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => resolve({ code: 1, stdout, stderr: err.message }));
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

let sttSeq = 0;

/** Transcribes a 16 kHz mono s16le PCM utterance via the local superwhisper service without auto-paste. */
export async function transcribeWithSuperwhisper(pcm16k: Buffer): Promise<string> {
  const wavPath = join(tmpdir(), `omarchy-voice-utt-${process.pid}-${++sttSeq}.wav`);
  await writeFile(wavPath, encodeWav16k(pcm16k));
  try {
    const tx = await runCommand("superwhisper", ["transcribe", wavPath], 10000);
    if (tx.code !== 0) {
      throw new Error(tx.stderr.trim() || `superwhisper transcribe exited ${tx.code}`);
    }
    const parsed = JSON.parse(tx.stdout) as { ok?: boolean; session_id?: number; error?: string };
    if (!parsed.ok || typeof parsed.session_id !== "number") {
      throw new Error(parsed.error || "superwhisper failed to queue audio");
    }
    const sid = parsed.session_id;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const readRes = await runCommand("superwhisper", ["read"], 5000);
      if (readRes.code === 0 && readRes.stdout.trim()) {
        try {
          const doc = JSON.parse(readRes.stdout) as { session_id?: number; text?: string; raw?: string; error?: string };
          if (doc.session_id === sid) {
            if (doc.error) throw new Error(doc.error);
            return (doc.text ?? doc.raw ?? "").trim();
          }
        } catch (err) {
          if (err instanceof SyntaxError) {
            // partial read retry
          } else {
            throw err;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 140));
    }
    throw new Error("Timed out waiting for superwhisper transcription.");
  } finally {
    await unlink(wavPath).catch(() => {});
  }
}

let ttsSeq = 0;

function streamFfmpegAudio(inputPath: string, speaker: SpeakerStream, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const ff = spawn(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", "-i", inputPath, "-f", "s16le", "-ar", "24000", "-ac", "1", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    let wroteBytes = false;
    const onAbort = () => {
      try {
        ff.kill("SIGKILL");
      } catch {
        // ignore
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    ff.stdout?.on("data", (chunk: Buffer) => {
      if (signal.aborted) return;
      wroteBytes = true;
      speaker.write(chunk);
    });
    ff.on("error", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    });
    ff.on("exit", (code) => {
      signal.removeEventListener("abort", onAbort);
      resolve(!signal.aborted && code === 0 && wroteBytes);
    });
  });
}

function synthToFile(cmd: string, args: string[], signal: AbortSignal, timeoutMs = 20000): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "ignore"], timeout: timeoutMs });
    const onAbort = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    });
    child.on("exit", (code) => {
      signal.removeEventListener("abort", onAbort);
      resolve(!signal.aborted && code === 0);
    });
  });
}

/** Synthesizes spoken reply into 24 kHz PCM for lip-synced playback via SpeakerStream. */
export async function synthesizeSpeechToSpeaker(
  text: string,
  voiceName: string,
  speaker: SpeakerStream,
  signal: AbortSignal,
): Promise<void> {
  const spoken = speakableText(text);
  if (!spoken || signal.aborted) return;

  const neuralVoice = neuralVoiceMap[voiceName] ?? "en-US-AvaMultilingualNeural";
  const seq = ++ttsSeq;
  const mp3Path = join(tmpdir(), `omarchy-voice-tts-${process.pid}-${seq}.mp3`);
  const wavPath = join(tmpdir(), `omarchy-voice-tts-${process.pid}-${seq}.wav`);

  try {
    const edgeOk = await synthToFile("uvx", ["edge-tts", "--voice", neuralVoice, "--text", spoken, "--write-media", mp3Path], signal);
    if (edgeOk && !signal.aborted && existsSync(mp3Path)) {
      if (await streamFfmpegAudio(mp3Path, speaker, signal)) return;
    }
    if (signal.aborted) return;
    const espeakOk = await synthToFile("espeak-ng", ["-w", wavPath, "-s", "165", spoken], signal, 12000);
    if (espeakOk && !signal.aborted && existsSync(wavPath)) {
      await streamFfmpegAudio(wavPath, speaker, signal);
    }
  } finally {
    await unlink(mp3Path).catch(() => {});
    await unlink(wavPath).catch(() => {});
  }
}

export interface UltraCallbacks {
  onPhase: (phase: "listening" | "thinking" | "speaking" | "acting" | "error", activeTool?: string | null) => void;
  onSpectral: (frame: SpectralFrame) => void;
  onUserTranscript: (text: string) => void;
  onAssistantDelta: (text: string, reset?: boolean) => void;
  onError: (message: string) => void;
}

/**
 * Interactive multi-turn Google AI Ultra voice session backed by `agy`,
 * `superwhisper`, `edge-tts`, and the local Unix desktop-control bridge.
 */
export class UltraVoiceSession {
  private readonly callbacks: UltraCallbacks;
  private readonly speaker: SpeakerStream;
  private readonly ctl: { socketPath: string; stop: () => void };
  private mic: MicStream | null = null;
  private agyProc: ChildProcess | null = null;
  private ttsAbort: AbortController | null = null;
  private conversationId: string | null = null;
  private voiceName: string;
  private muted = false;
  private closed = false;
  private processing = false;
  private ttsPlaying = false;
  private readonly preRoll: Buffer[] = [];
  private speechChunks: Buffer[] = [];
  private speechActive = false;
  private onsetStreak = 0;
  private bargeStreak = 0;
  private lastVoiceMs = 0;

  constructor(voiceName: string, callbacks: UltraCallbacks) {
    this.voiceName = voiceName;
    this.callbacks = callbacks;
    this.ctl = startVoiceControlServer();
    this.speaker = new SpeakerStream({
      onLevel: (spectral, active) => {
        if (this.closed) return;
        this.callbacks.onSpectral(spectral);
        if (!active && !this.ttsPlaying && !this.processing) {
          this.callbacks.onPhase("listening", null);
        }
      },
      onError: (msg) => {
        if (!this.closed) this.callbacks.onError(msg);
      },
    });
    this.startMic();
  }

  private startMic(): void {
    this.callbacks.onPhase("listening", null);
    this.mic = new MicStream({
      onAudio: (pcmBase64, spectral) => {
        if (this.closed) return;
        const pcmChunk = Buffer.from(pcmBase64, "base64");
        this.handleMicChunk(pcmChunk, spectral);
      },
      onLevel: (spectral) => {
        if (!this.closed && !this.ttsPlaying && !this.speaker.isActive()) {
          this.callbacks.onSpectral(spectral);
        }
      },
      onError: (msg) => {
        if (!this.closed) {
          this.callbacks.onPhase("error", null);
          this.callbacks.onError(msg);
        }
      },
    });
  }

  private handleMicChunk(pcmChunk: Buffer, spectral: SpectralFrame): void {
    if (this.muted) {
      this.onsetStreak = 0;
      this.bargeStreak = 0;
      return;
    }

    if (!this.ttsPlaying && !this.speaker.isActive() && !this.processing) {
      this.callbacks.onSpectral(spectral);
    }

    // Barge-in while Gemini is speaking out loud
    if (this.ttsPlaying || this.speaker.isActive()) {
      if (spectral.level >= 0.32) {
        this.bargeStreak++;
        if (this.bargeStreak >= 3) {
          this.interruptOutput();
          this.speechActive = true;
          this.speechChunks = [...this.preRoll, pcmChunk];
          this.lastVoiceMs = Date.now();
          this.bargeStreak = 0;
        }
      } else {
        this.bargeStreak = 0;
      }
      return;
    }

    if (this.processing) return;

    const now = Date.now();
    if (!this.speechActive) {
      this.preRoll.push(pcmChunk);
      if (this.preRoll.length > 7) this.preRoll.shift();

      if (spectral.level >= 0.16) {
        this.onsetStreak++;
        if (this.onsetStreak >= 2) {
          this.speechActive = true;
          this.speechChunks = [...this.preRoll];
          this.lastVoiceMs = now;
          this.onsetStreak = 0;
        }
      } else {
        this.onsetStreak = 0;
      }
      return;
    }

    this.speechChunks.push(pcmChunk);
    if (spectral.level >= 0.14) {
      this.lastVoiceMs = now;
    }

    const silentMs = now - this.lastVoiceMs;
    if (silentMs >= 900 || this.speechChunks.length >= 450) {
      this.flushCapturedSpeech();
    }
  }

  private flushCapturedSpeech(): void {
    const chunks = this.speechChunks;
    this.speechChunks = [];
    this.speechActive = false;
    this.onsetStreak = 0;
    this.preRoll.length = 0;
    if (chunks.length < 7) return;
    const pcm = Buffer.concat(chunks);
    void this.runVoiceUtterance(pcm);
  }

  private interruptOutput(): void {
    if (this.ttsAbort) {
      this.ttsAbort.abort();
      this.ttsAbort = null;
    }
    this.ttsPlaying = false;
    this.speaker.interrupt();
  }

  private buildPrompt(userText: string): string {
    if (this.conversationId) return userText;
    return `You are Omarchy's built-in Voice Assistant running locally on Linux Wayland (powered by Google AI Ultra).
Because your response is read aloud via text-to-speech, respond naturally and concisely in plain spoken sentences (no markdown bullets, code fences, or URLs unless genuinely necessary).

You have full autonomous computer control. For desktop/GUI interaction, call \`node ${voiceCtlPath}\` via \`run_command\`:
- \`node ${voiceCtlPath} screenshot\` -> saves a live screen PNG and prints screen dimensions & open windows JSON (then call \`view_file\` on that path to see the screen!)
- \`node ${voiceCtlPath} click <x> <y> [left|right|middle] [double]\`
- \`node ${voiceCtlPath} move <x> <y>\`
- \`node ${voiceCtlPath} drag <fx> <fy> <tx> <ty>\`
- \`node ${voiceCtlPath} scroll <x> <y> <steps>\`
- \`node ${voiceCtlPath} type [--enter] <text>\`
- \`node ${voiceCtlPath} keys <chord>\` (e.g. ctrl+c, Return, super+Return)
- \`node ${voiceCtlPath} launch <command>\`
- \`node ${voiceCtlPath} window <list|focus|close> [id_or_query]\`
- \`node ${voiceCtlPath} workspace <1..10|canvas>\`
- \`node ${voiceCtlPath} system '{"volume":50,"brightness":70,"night_light":true,"theme":"tokyo-night"}'\`
- \`node ${voiceCtlPath} clipboard <read|write> [text]\`
- \`node ${voiceCtlPath} close\` (closes voice assistant mode)

User said: ${userText}`;
  }

  private runAgyTurn(userText: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error("Voice session closed"));
        return;
      }
      const prompt = this.buildPrompt(userText);
      const args = [
        "--model",
        defaultUltraModel,
        "--dangerously-skip-permissions",
        "--disable-slash-commands",
        "--output-format",
        "stream-json",
      ];
      if (this.conversationId) {
        args.push("--conversation", this.conversationId);
      }
      args.push(`--print=${prompt}`);

      const child = spawn("agy", args, {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, OMARCHY_VOICE_CTL_SOCK: this.ctl.socketPath },
      });
      this.agyProc = child;

      let lineBuf = "";
      let stderr = "";
      let responseText = "";
      let firstDelta = true;

      child.stdout?.on("data", (chunk: Buffer) => {
        lineBuf += chunk.toString("utf8");
        let nl = lineBuf.indexOf("\n");
        while (nl !== -1) {
          const raw = lineBuf.slice(0, nl).trim();
          lineBuf = lineBuf.slice(nl + 1);
          nl = lineBuf.indexOf("\n");
          if (!raw.startsWith("{")) continue;
          try {
            const evt = JSON.parse(raw) as Record<string, any>;
            if (typeof evt.conversation_id === "string") {
              this.conversationId = evt.conversation_id;
            }
            if (evt.event === "step_update" && evt.step_update) {
              const su = evt.step_update as Record<string, any>;
              if (typeof su.conversation_id === "string") this.conversationId = su.conversation_id;
              if (su.step_type === "tool") {
                const toolName = String(su.tool_name ?? "tool").replaceAll("_", " ");
                if (su.state === "ACTIVE") {
                  this.callbacks.onPhase("acting", toolName);
                } else {
                  this.callbacks.onPhase("thinking", null);
                }
              } else if (su.step_type === "agent_response" && typeof su.text_delta === "string" && su.text_delta) {
                if (firstDelta) {
                  firstDelta = false;
                  this.callbacks.onAssistantDelta(su.text_delta, true);
                } else {
                  this.callbacks.onAssistantDelta(su.text_delta, false);
                }
                responseText += su.text_delta;
              }
            } else if (evt.event === "result" && evt.result) {
              const res = evt.result as Record<string, any>;
              if (typeof res.conversation_id === "string") this.conversationId = res.conversation_id;
              if (typeof res.response === "string" && res.response.trim()) {
                responseText = res.response.trim();
              }
            }
          } catch {
            // ignore non-JSON progress lines
          }
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderr.length < 1024) stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        if (this.agyProc === child) this.agyProc = null;
        reject(err);
      });

      child.on("exit", (code) => {
        if (this.agyProc === child) this.agyProc = null;
        if (this.closed) {
          reject(new Error("Voice session closed"));
          return;
        }
        if (code !== 0 && !responseText.trim()) {
          reject(new Error(stderr.trim().split("\n").pop() || `agy exited with code ${code}`));
          return;
        }
        resolve(responseText.trim());
      });
    });
  }

  private async runVoiceUtterance(pcm: Buffer): Promise<void> {
    if (this.closed || this.processing) return;
    this.processing = true;
    this.callbacks.onPhase("thinking", "Transcribing…");
    try {
      const text = await transcribeWithSuperwhisper(pcm);
      if (this.closed) return;
      if (!text) {
        this.processing = false;
        this.callbacks.onPhase("listening", null);
        return;
      }
      this.callbacks.onUserTranscript(text);
      await this.executePrompt(text);
    } catch (err) {
      this.processing = false;
      if (!this.closed) {
        this.callbacks.onPhase("error", null);
        this.callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  private async executePrompt(text: string): Promise<void> {
    this.processing = true;
    this.callbacks.onPhase("thinking", null);
    this.callbacks.onAssistantDelta("", true);
    try {
      const reply = await this.runAgyTurn(text);
      if (this.closed) return;
      this.processing = false;
      if (reply) {
        this.callbacks.onAssistantDelta(reply, true);
        this.interruptOutput();
        const ac = new AbortController();
        this.ttsAbort = ac;
        this.ttsPlaying = true;
        this.callbacks.onPhase("speaking", null);
        await synthesizeSpeechToSpeaker(reply, this.voiceName, this.speaker, ac.signal);
        this.ttsPlaying = false;
        if (this.ttsAbort === ac) this.ttsAbort = null;
        if (!this.closed && !this.speaker.isActive() && !this.processing) {
          this.callbacks.onPhase("listening", null);
        }
      } else {
        this.callbacks.onPhase("listening", null);
      }
    } catch (err) {
      this.processing = false;
      this.ttsPlaying = false;
      if (!this.closed) {
        this.callbacks.onPhase("error", null);
        this.callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  /** Sends an explicit prompt directly (for manual Look / vision triggers). */
  sendTextTurn(prompt: string): void {
    if (this.closed || this.processing) return;
    this.interruptOutput();
    this.callbacks.onUserTranscript(prompt);
    void this.executePrompt(prompt);
  }

  /** Interrupts TTS immediately if speaking, or flushes captured speech right away if talking. */
  handleOrbAction(): "interrupted" | "flushed" | "toggle_mute" {
    if (this.ttsPlaying || this.speaker.isActive()) {
      this.interruptOutput();
      this.callbacks.onPhase("listening", null);
      return "interrupted";
    }
    if (this.speechActive && this.speechChunks.length >= 7) {
      this.flushCapturedSpeech();
      return "flushed";
    }
    return "toggle_mute";
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.mic?.setMuted(muted);
    if (muted) {
      this.speechActive = false;
      this.speechChunks = [];
      this.onsetStreak = 0;
      this.preRoll.length = 0;
    }
  }

  setVoiceName(voiceName: string): void {
    this.voiceName = voiceName;
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.interruptOutput();
    if (this.agyProc && this.agyProc.exitCode === null) {
      try {
        this.agyProc.kill("SIGTERM");
      } catch {
        // ignore
      }
      this.agyProc = null;
    }
    this.mic?.stop();
    this.mic = null;
    this.speaker.stop();
    this.ctl.stop();
  }
}
