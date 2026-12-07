/**
 * Real-time PipeWire audio capture (16 kHz mono s16le mic -> Gemini Live),
 * speaker playback (24 kHz mono s16le Gemini -> speakers with instant barge-in),
 * and 4-band Goertzel spectral telemetry for shader reactivity.
 */

import { spawn, type ChildProcess } from "node:child_process";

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
  { cmd: "pw-play", args: ["--raw", "--rate", "24000", "--channels", "1", "--format", "s16", "-"] },
  { cmd: "paplay", args: ["--raw", "--rate=24000", "--channels=1", "--format=s16le"] },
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

export interface MicCallbacks {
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
    let stderr = "";
    let sawAudio = false;
    const child = spawn(spec.cmd, [...spec.args], { stdio: ["ignore", "pipe", "pipe"] });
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
  onLevel?: (spectral: SpectralFrame, active: boolean) => void;
  onError?: (reason: string) => void;
}

/**
 * Plays 24 kHz mono s16le PCM returned by Gemini Live and paces spectral frames
 * into 50 ms ticks so visuals stay lip-synced to real playback, with instant
 * process-kill flush on user barge-in.
 */
export class SpeakerStream {
  private child: ChildProcess | null = null;
  private backendIndex = 0;
  private closed = false;
  private readonly visualQueue: SpectralFrame[] = [];
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private readonly smoother = new SpectralSmoother(0.62, 0.2);

  private readonly callbacks: SpeakerCallbacks;

  constructor(callbacks: SpeakerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private ensureProcess(): ChildProcess | null {
    if (this.closed) return null;
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    if (this.backendIndex >= speakerBackends.length) return null;

    const spec = speakerBackends[this.backendIndex]!;
    const child = spawn(spec.cmd, [...spec.args], { stdio: ["pipe", "ignore", "ignore"] });
    this.child = child;
    child.stdin?.on("error", () => {
      // Ignore EPIPE when interrupted mid-write.
    });
    child.on("error", () => {
      if (this.child === child) this.child = null;
      if (!this.closed && this.backendIndex + 1 < speakerBackends.length) {
        this.backendIndex++;
      } else if (!this.closed) {
        this.callbacks.onError?.("Speaker playback unavailable (pw-play / paplay failed)");
      }
    });
    child.on("exit", () => {
      if (this.child === child) this.child = null;
    });
    return child;
  }

  private ensureTick(): void {
    if (this.tickTimer !== null || this.closed) return;
    this.tickTimer = setInterval(() => {
      if (this.closed) {
        this.stopTick();
        return;
      }
      const next = this.visualQueue.shift();
      if (next) {
        const smoothed = this.smoother.step(next);
        this.callbacks.onLevel?.(smoothed, true);
      } else {
        const decayed = this.smoother.step(zeroFrame);
        const stillGlowing = decayed.level > 0.01;
        this.callbacks.onLevel?.(decayed, stillGlowing);
        if (!stillGlowing) this.stopTick();
      }
    }, 45);
  }

  private stopTick(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  /** Enqueues a 24 kHz mono s16le PCM chunk for immediate audio output and paced visual reactivity. */
  write(pcm24k: Buffer): void {
    if (this.closed || pcm24k.byteLength === 0) return;
    const proc = this.ensureProcess();
    if (proc?.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
      try {
        proc.stdin.write(pcm24k);
      } catch {
        // ignore closed pipe
      }
    }

    // Slice into 50 ms frames (1200 samples = 2400 bytes at 24 kHz) for smooth visual pacing.
    const stepBytes = 2400;
    for (let offset = 0; offset < pcm24k.byteLength; offset += stepBytes) {
      const slice = pcm24k.subarray(offset, Math.min(offset + stepBytes, pcm24k.byteLength));
      if (slice.byteLength >= 32) {
        this.visualQueue.push(analyzePcm16(alignedPcmCopy(slice), 24000));
      }
    }
    this.ensureTick();
  }

  /** Immediately stops queued speaker audio & clears paced visual queue on barge-in. */
  interrupt(): void {
    this.visualQueue.length = 0;
    const c = this.child;
    this.child = null;
    terminate(c);
    this.stopTick();
    this.callbacks.onLevel?.(this.smoother.reset(), false);
  }

  isActive(): boolean {
    return this.visualQueue.length > 0 || this.tickTimer !== null;
  }

  stop(): void {
    this.closed = true;
    this.interrupt();
  }
}
