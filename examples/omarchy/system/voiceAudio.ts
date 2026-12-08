/**
 * Real-time PipeWire audio capture (16 kHz mono s16le mic -> Gemini Live),
 * speaker playback (24 kHz mono s16le Gemini -> speakers with instant barge-in),
 * and 4-band Goertzel spectral telemetry for shader reactivity.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Bands = [number, number, number, number];

export interface SpectralFrame {
  level: number;
  bands: Bands;
}

const bandFrequencies: readonly [number, number, number, number] = [180, 550, 1400, 3400];

/** Goertzel magnitude normalized by sample count N (0..1 for full-scale tone = ~0.5..1). */
function goertzelMagnitude(samples: Int16Array, targetHz: number, sampleRate: number): number {
  const n = samples.length;
  if (n < 16 || targetHz >= sampleRate * 0.48) return 0;
  const k = Math.round((n * targetHz) / sampleRate);
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const x = samples[i]! / 32768;
    const s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
  return (2 * Math.sqrt(power)) / n;
}

/** Extracts normalized speech level + 4 voice-band magnitudes (0..1) from signed 16-bit mono PCM. */
export function analyzePcm16(pcm: Buffer, sampleRate: number): SpectralFrame {
  const count = Math.floor(pcm.byteLength / 2);
  if (count < 16) return { level: 0, bands: [0, 0, 0, 0] };

  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, count);
  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    const s = samples[i]! / 32768;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / count);
  if (rms < 0.0035) return { level: 0, bands: [0, 0, 0, 0] };

  const level = Math.min(1, Math.pow(Math.max(0, (rms - 0.0035) * 6.5), 0.68));
  const rawBands = bandFrequencies.map((hz) => {
    const mag = goertzelMagnitude(samples, hz, sampleRate);
    // Boost higher formants slightly so sibilance & consonants register visually.
    const weight = hz > 2000 ? 11 : hz > 1000 ? 8.5 : 6.5;
    return Math.min(1, Math.pow(mag * weight, 0.72));
  }) as Bands;

  return { level, bands: rawBands };
}

/** Converts any little-endian Buffer view into Int16Array reliably even on unaligned byteOffsets. */
export function alignedPcmCopy(buf: Buffer): Buffer {
  return buf.byteOffset % 2 === 0 ? buf : Buffer.from(buf);
}

/** Asymmetric attack/release envelope smoother for fluid shader animation. */
export class SpectralSmoother {
  private curLevel = 0;
  private curBands: Bands = [0, 0, 0, 0];
  private readonly attack: number;
  private readonly release: number;

  constructor(attack = 0.52, release = 0.18) {
    this.attack = attack;
    this.release = release;
  }

  step(target: SpectralFrame): SpectralFrame {
    const kL = target.level > this.curLevel ? this.attack : this.release;
    this.curLevel += (target.level - this.curLevel) * kL;
    for (let i = 0; i < 4; i++) {
      const kB = target.bands[i]! > this.curBands[i]! ? this.attack : this.release;
      this.curBands[i] = this.curBands[i]! + (target.bands[i]! - this.curBands[i]!) * kB;
    }
    return {
      level: this.curLevel < 0.002 ? 0 : this.curLevel,
      bands: [
        this.curBands[0] < 0.002 ? 0 : this.curBands[0],
        this.curBands[1] < 0.002 ? 0 : this.curBands[1],
        this.curBands[2] < 0.002 ? 0 : this.curBands[2],
        this.curBands[3] < 0.002 ? 0 : this.curBands[3],
      ],
    };
  }

  reset(): SpectralFrame {
    this.curLevel = 0;
    this.curBands = [0, 0, 0, 0];
    return { level: 0, bands: [0, 0, 0, 0] };
  }
}

const zeroFrame: SpectralFrame = { level: 0, bands: [0, 0, 0, 0] };

const micBackends: readonly { cmd: string; args: readonly string[] }[] = [
  { cmd: "pw-record", args: ["--raw", "--rate", "16000", "--channels", "1", "--format", "s16", "-"] },
  { cmd: "parec", args: ["--raw", "--rate=16000", "--channels=1", "--format=s16le"] },
];

const speakerBackends: readonly { cmd: string; args: readonly string[] }[] = [
  { cmd: "pw-play", args: ["--raw", "--rate", "24000", "--channels", "1", "--format", "s16", "--latency", "80ms", "--media-role", "Assistant", "-"] },
  { cmd: "paplay", args: ["--raw", "--rate=24000", "--channels=1", "--format=s16le", "--latency-msec=80"] },
];

function terminate(child: ChildProcess | null): void {
  if (!child) return;
  try {
    child.stdin?.on("error", () => {});
    child.stdout?.on("error", () => {});
    child.stderr?.on("error", () => {});
    child.stdout?.removeAllListeners("data");
    child.stderr?.removeAllListeners("data");
    child.stdin?.destroy();
  } catch {
    // ignore closed pipes
  }
  if (!child.killed && child.exitCode === null) {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }, 300).unref();
  }
}

/** 50 ms of 16 kHz mono s16le silence sent when local echo suppression gates mic audio. */
export const zeroMicPcmBase64 = Buffer.alloc(1600).toString("base64");

function pactlListShort(kind: "sources" | "sinks"): Promise<string> {
  return new Promise((resolve) => {
    execFile("pactl", ["list", "short", kind], { timeout: 1500 }, (err, stdout) => {
      resolve(err ? "" : stdout);
    });
  });
}

let aecSeq = 0;

/**
 * Spawns a session-scoped PipeWire WebRTC Echo Canceller (`aec/libspa-aec-webrtc`)
 * exposing dedicated virtual mic/speaker nodes without changing system defaults.
 */
export class VoiceEchoCanceller {
  readonly sinkName: string;
  readonly sourceName: string;
  readonly ready: Promise<boolean>;

  private readonly confPath: string;
  private child: ChildProcess | null = null;
  private closed = false;
  private active = false;
  private readonly exitCleanup = () => this.stop();

  constructor() {
    const seq = ++aecSeq;
    const tag = `${process.pid}_${seq}`;
    this.sinkName = `omarchy_voice_aec_sink_${tag}`;
    this.sourceName = `omarchy_voice_aec_source_${tag}`;
    this.confPath = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), `omarchy-voice-aec-${process.pid}-${seq}.conf`);

    const conf = `
context.properties = { log.level = 0 }
context.spa-libs = {
  audio.convert.* = audioconvert/libspa-audioconvert
  support.* = support/libspa-support
}
context.modules = [
  { name = libpipewire-module-rt flags = [ ifexists nofail ] }
  { name = libpipewire-module-protocol-native }
  { name = libpipewire-module-client-node }
  { name = libpipewire-module-adapter }
  { name = libpipewire-module-echo-cancel
    args = {
      library.name = aec/libspa-aec-webrtc
      node.latency = 480/48000
      audio.rate = 48000
      audio.channels = 2
      aec.args = {
        webrtc.gain_control = false
        webrtc.extended_filter = true
        webrtc.noise_suppression = true
        webrtc.high_pass_filter = true
        webrtc.voice_detection = false
      }
      capture.props = { node.name = "${this.sourceName}_cap" node.passive = true }
      source.props = { node.name = "${this.sourceName}" node.description = "Omarchy Voice AEC Mic" priority.session = 0 priority.driver = 0 }
      sink.props = { node.name = "${this.sinkName}" node.description = "Omarchy Voice AEC Speaker" priority.session = 0 priority.driver = 0 }
      playback.props = { node.name = "${this.sinkName}_play" node.passive = true }
    }
  }
]
`;

    let spawned = false;
    try {
      writeFileSync(this.confPath, conf, { mode: 0o600 });
      const child = spawn("pipewire", ["-c", this.confPath], { stdio: ["ignore", "ignore", "pipe"] });
      this.child = child;
      child.stderr?.on("error", () => {});
      child.on("error", () => {
        if (this.child === child) this.child = null;
        this.active = false;
      });
      child.on("exit", () => {
        if (this.child === child) this.child = null;
        this.active = false;
      });
      process.once("exit", this.exitCleanup);
      spawned = true;
    } catch {
      this.stop();
    }

    this.ready = spawned ? this.waitForNodes() : Promise.resolve(false);
  }

  private async waitForNodes(): Promise<boolean> {
    const deadline = Date.now() + 900;
    while (!this.closed && this.child && this.child.exitCode === null && Date.now() < deadline) {
      const [sources, sinks] = await Promise.all([pactlListShort("sources"), pactlListShort("sinks")]);
      if (this.closed || !this.child || this.child.exitCode !== null) return false;
      if (sources.includes(this.sourceName) && sinks.includes(this.sinkName)) {
        this.active = true;
        return true;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
    if (!this.active) this.stop();
    return false;
  }

  isActive(): boolean {
    return this.active && !this.closed && this.child !== null && this.child.exitCode === null;
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.active = false;
    process.removeListener("exit", this.exitCleanup);
    const c = this.child;
    this.child = null;
    terminate(c);
    try {
      unlinkSync(this.confPath);
    } catch {
      // ignore missing config
    }
  }
}

export interface MicCallbacks {
  target?: string;
  onAudio: (pcmBase64: string, spectral: SpectralFrame) => void;
  onLevel?: (spectral: SpectralFrame) => void;
  onError?: (reason: string) => void;
}

/** Captures 16 kHz mono s16le microphone audio in 50 ms chunks with spectral analysis. */
export class MicStream {
  private child: ChildProcess | null = null;
  private closed = false;
  private muted = false;
  private backendIndex = 0;
  private pending = Buffer.alloc(0);
  private readonly chunkBytes = 1600; // 800 samples = 50 ms at 16 kHz mono s16le
  private readonly smoother = new SpectralSmoother(0.55, 0.22);

  private readonly callbacks: MicCallbacks;

  constructor(callbacks: MicCallbacks) {
    this.callbacks = callbacks;
    this.startBackend(0);
  }

  private startBackend(index: number): void {
    if (this.closed) return;
    if (index >= micBackends.length) {
      this.callbacks.onError?.("Microphone capture unavailable (pw-record / parec not available)");
      return;
    }
    this.backendIndex = index;
    const spec = micBackends[index]!;
    const args = [...spec.args];
    if (this.callbacks.target) {
      if (spec.cmd === "pw-record") args.splice(args.length - 1, 0, "--target", this.callbacks.target);
      else args.push(`--device=${this.callbacks.target}`);
    }
    let stderr = "";
    let sawAudio = false;
    const child = spawn(spec.cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    child.stdout?.on("error", () => {});
    child.stderr?.on("error", () => {});

    child.stdout?.on("data", (chunk: Buffer) => {
      if (this.closed || this.child !== child) return;
      sawAudio = true;
      this.pending = Buffer.concat([this.pending, chunk]);
      while (this.pending.byteLength >= this.chunkBytes) {
        const slice = this.pending.subarray(0, this.chunkBytes);
        this.pending = this.pending.subarray(this.chunkBytes);
        if (this.muted) {
          const quiet = this.smoother.step(zeroFrame);
          this.callbacks.onLevel?.(quiet);
          continue;
        }
        const raw = analyzePcm16(alignedPcmCopy(slice), 16000);
        const smoothed = this.smoother.step(raw);
        this.callbacks.onAudio(slice.toString("base64"), smoothed);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 1024) stderr += chunk.toString("utf8");
    });

    child.on("error", () => {
      if (this.closed || this.child !== child) return;
      this.child = null;
      this.startBackend(this.backendIndex + 1);
    });

    child.on("exit", (code, signal) => {
      if (this.closed || this.child !== child) return;
      this.child = null;
      if (!sawAudio && this.backendIndex + 1 < micBackends.length) {
        this.startBackend(this.backendIndex + 1);
        return;
      }
      if (signal !== "SIGTERM" && signal !== "SIGKILL") {
        const msg = stderr.trim().split("\n")[0] || `Mic stream exited (${code ?? signal ?? "unknown"})`;
        this.callbacks.onError?.(msg);
      }
    });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.pending = Buffer.alloc(0);
      this.callbacks.onLevel?.(this.smoother.reset());
    }
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    const c = this.child;
    this.child = null;
    terminate(c);
  }
}

export interface SpeakerCallbacks {
  target?: string;
  onLevel?: (spectral: SpectralFrame, active: boolean) => void;
  onError?: (reason: string) => void;
}

const frameMs = 40;
const frameBytes = 1920; // 40ms @ 24 kHz mono s16le (48,000 B/s)
const prebufferBytes = 5760; // 120ms jitter buffer before playback starts
const prebufferMaxWaitMs = 140;
const idleSilenceStopMs = 600;
const turnTailSilenceStopMs = 240;
const echoTailMs = 700;
const zeroPcmFrame = Buffer.alloc(frameBytes);

/**
 * Plays 24 kHz mono s16le PCM returned by Gemini Live through a drift-free
 * jitter-buffered 40 ms pump so network burstiness never underruns PipeWire and
 * visuals stay tightly lip-synced to actual speaker output.
 */
export class SpeakerStream {
  private child: ChildProcess | null = null;
  private wroteAudioToChild = false;
  private backendIndex = 0;
  private closed = false;
  private playing = false;
  private turnComplete = true;
  private firstQueuedAt = 0;
  private playingStartedAt = 0;
  private lastLevel = 0;
  private lastEnqueueAt = 0;
  private lastRealAudioAt = 0;
  private nextFrameAt = 0;
  private echoTailUntil = 0;
  private readonly pcmQueue: Buffer[] = [];
  private headOffset = 0;
  private queuedBytes = 0;
  private pumpTimer: ReturnType<typeof setInterval> | null = null;
  private readonly smoother = new SpectralSmoother(0.62, 0.2);

  private target: string | undefined;
  private readonly callbacks: SpeakerCallbacks;

  constructor(callbacks: SpeakerCallbacks = {}) {
    this.callbacks = callbacks;
    this.target = callbacks.target;
  }

  setTarget(target: string | undefined): void {
    this.target = target;
  }

  private ensureProcess(): ChildProcess | null {
    if (this.closed) return null;
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    if (this.backendIndex >= speakerBackends.length) return null;

    const spec = speakerBackends[this.backendIndex]!;
    const args = [...spec.args];
    if (this.target) {
      if (spec.cmd === "pw-play") args.splice(args.length - 1, 0, "--target", this.target);
      else args.push(`--device=${this.target}`);
    }
    let stderr = "";
    const child = spawn(spec.cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
    this.child = child;
    this.wroteAudioToChild = false;
    child.stdin?.on("error", () => {
      // Ignore EPIPE when interrupted mid-write.
    });
    child.stderr?.on("error", () => {});
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", () => {
      if (this.child === child) this.child = null;
      if (!this.closed && this.backendIndex + 1 < speakerBackends.length) {
        this.backendIndex++;
      } else if (!this.closed) {
        this.callbacks.onError?.("Speaker playback unavailable (pw-play / paplay failed)");
      }
    });
    child.on("exit", (code) => {
      if (this.child === child) this.child = null;
      if (!this.closed && code !== null && code !== 0 && !this.wroteAudioToChild) {
        if (this.backendIndex + 1 < speakerBackends.length) {
          this.backendIndex++;
        } else {
          const msg = stderr.trim().split("\n")[0] || `${spec.cmd} exited with code ${code}`;
          this.callbacks.onError?.(msg);
        }
      }
    });
    return child;
  }

  private writePcmToChild(buf: Buffer): void {
    const proc = this.ensureProcess();
    if (proc?.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
      try {
        proc.stdin.write(buf);
        this.wroteAudioToChild = true;
      } catch {
        // ignore closed pipe
      }
    }
  }

  private pullFrame(padPartial: boolean): Buffer | null {
    if (this.queuedBytes === 0) return null;
    if (this.queuedBytes < frameBytes && !padPartial) return null;

    const out = Buffer.alloc(frameBytes);
    let written = 0;
    while (written < frameBytes && this.pcmQueue.length > 0) {
      const head = this.pcmQueue[0]!;
      const avail = head.byteLength - this.headOffset;
      const take = Math.min(avail, frameBytes - written);
      head.copy(out, written, this.headOffset, this.headOffset + take);
      written += take;
      this.headOffset += take;
      this.queuedBytes -= take;
      if (this.headOffset >= head.byteLength) {
        this.pcmQueue.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }

  private stopPump(): void {
    if (this.pumpTimer !== null) {
      clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
  }

  private pumpTick(): void {
    if (this.closed) {
      this.stopPump();
      return;
    }
    const now = Date.now();
    if (!this.playing) {
      if (this.queuedBytes === 0) {
        this.stopPump();
        return;
      }
      const waited = now - this.firstQueuedAt;
      if (this.queuedBytes < prebufferBytes && !this.turnComplete && waited < prebufferMaxWaitMs) {
        return;
      }
      this.playing = true;
      this.playingStartedAt = now;
      this.nextFrameAt = now;
      this.lastRealAudioAt = now;
    }

    let steps = 0;
    while (now >= this.nextFrameAt && steps < 3) {
      this.nextFrameAt += frameMs;
      steps++;

      const padPartial = this.turnComplete || now - this.lastEnqueueAt >= frameMs;
      const frame = this.pullFrame(padPartial);
      if (frame) {
        this.writePcmToChild(frame);
        this.lastRealAudioAt = now;
        this.echoTailUntil = now + echoTailMs;
        const spectral = analyzePcm16(frame, 24000);
        const smoothed = this.smoother.step(spectral);
        this.lastLevel = smoothed.level;
        this.callbacks.onLevel?.(smoothed, true);
        continue;
      }

      const idleLimit = this.turnComplete ? turnTailSilenceStopMs : idleSilenceStopMs;
      if (now - this.lastRealAudioAt < idleLimit) {
        this.writePcmToChild(zeroPcmFrame);
        const smoothed = this.smoother.step(zeroFrame);
        this.lastLevel = smoothed.level;
        this.callbacks.onLevel?.(smoothed, true);
        continue;
      }

      this.stopPump();
      this.playing = false;
      this.playingStartedAt = 0;
      this.lastLevel = 0;
      this.firstQueuedAt = 0;
      const c = this.child;
      this.child = null;
      terminate(c);
      this.callbacks.onLevel?.(this.smoother.reset(), false);
      return;
    }

    // Prevent large wall-clock jumps from leaving nextFrameAt permanently behind.
    if (now - this.nextFrameAt > frameMs * 3) {
      this.nextFrameAt = now;
    }
  }

  private ensurePump(): void {
    if (this.pumpTimer !== null || this.closed) return;
    this.pumpTimer = setInterval(() => this.pumpTick(), 20);
  }

  /** Enqueues a 24 kHz mono s16le PCM chunk for jitter-buffered playback & synced visual telemetry. */
  write(pcm24k: Buffer): void {
    if (this.closed || pcm24k.byteLength === 0) return;
    const now = Date.now();
    this.pcmQueue.push(pcm24k);
    this.queuedBytes += pcm24k.byteLength;
    this.turnComplete = false;
    this.lastEnqueueAt = now;
    this.echoTailUntil = Math.max(this.echoTailUntil, now + echoTailMs);
    if (!this.playing && this.firstQueuedAt === 0) {
      this.firstQueuedAt = now;
    }
    this.ensurePump();
    this.pumpTick();
  }

  /** Marks the current Gemini response turn complete so trailing <120ms PCM drains immediately. */
  markTurnComplete(): void {
    this.turnComplete = true;
    if (this.queuedBytes > 0 && !this.closed) {
      this.ensurePump();
      this.pumpTick();
    }
  }

  /** Immediately stops queued speaker audio & clears buffered PCM on user barge-in. */
  interrupt(): void {
    const wasActive = this.playing || this.queuedBytes > 0;
    this.pcmQueue.length = 0;
    this.headOffset = 0;
    this.queuedBytes = 0;
    this.playing = false;
    this.playingStartedAt = 0;
    this.lastLevel = 0;
    this.turnComplete = true;
    this.firstQueuedAt = 0;
    this.echoTailUntil = wasActive && !this.closed ? Math.max(this.echoTailUntil, Date.now() + 250) : 0;
    this.stopPump();
    const c = this.child;
    this.child = null;
    terminate(c);
    this.callbacks.onLevel?.(this.smoother.reset(), false);
  }

  currentLevel(): number {
    return this.playing ? this.lastLevel : 0;
  }

  playbackAgeMs(): number {
    return this.playing && this.playingStartedAt > 0 ? Math.max(0, Date.now() - this.playingStartedAt) : 0;
  }

  isActive(): boolean {
    return this.queuedBytes > 0 || this.playing || this.pumpTimer !== null;
  }

  /** True while speaking or within the PipeWire + room acoustic echo tail after speech stops. */
  isEchoGated(): boolean {
    return this.isActive() || Date.now() < this.echoTailUntil;
  }

  stop(): void {
    this.closed = true;
    this.interrupt();
  }
}
