/**
 * PNGs of what the screen showed, made off the director's event loop: a
 * picture of the screen is 9 MB of pixels at 1920 × 1200, and the SDK's
 * encodePng, which filters nothing and compresses at zlib's level 6, takes half
 * a second to more than a second of it, while the shell waits to say it is done.
 *
 * Here worker threads do all of it: one makes the small copy a card shows
 * while the other makes the picture itself. Each row is given PNG's Sub
 * filter, which takes most of a picture's flat runs and gradients down to
 * zeros, and deflated at level 1: the file is about the size encodePng makes,
 * or smaller, in a fifth of the time (about 150 ms for a 1920 × 1200
 * photograph, much less for a desktop of flat colors). The picture's pixels
 * are moved to its worker, not copied; the card's worker gets a copy.
 */

import { Worker } from "node:worker_threads";
import type { Screenshot } from "proscenium";

/** The worker, in plain JavaScript: it runs as it is, with no build of its own. */
const source = `
const { parentPort } = require("node:worker_threads");
const { crc32, deflateSync } = require("node:zlib");

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function png(width, height, pixels, level) {
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    const row = y * stride;
    rows[at] = 1;
    for (let x = 0; x < 4 && x < stride; x++) rows[at + 1 + x] = pixels[row + x];
    for (let x = 4; x < stride; x++) rows[at + 1 + x] = (pixels[row + x] - pixels[row + x - 4]) & 255;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level })),
    chunk("IEND", new Uint8Array()),
  ]);
}

// The picture at no more than LONGEST pixels to a side, each pixel the mean of those it covers.
function shrink(width, height, pixels, longest) {
  const factor = Math.max(1, Math.max(width, height) / longest);
  const w = Math.max(1, Math.round(width / factor));
  const h = Math.max(1, Math.round(height / factor));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const top = Math.floor((y * height) / h);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const left = Math.floor((x * width) / w);
      const right = Math.max(left + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = top; sy < bottom; sy++) {
        for (let sx = left; sx < right; sx++) {
          const at = (sy * width + sx) * 4;
          r += pixels[at]; g += pixels[at + 1]; b += pixels[at + 2]; a += pixels[at + 3];
        }
      }
      const n = (bottom - top) * (right - left);
      const to = (y * w + x) * 4;
      out[to] = Math.round(r / n); out[to + 1] = Math.round(g / n); out[to + 2] = Math.round(b / n); out[to + 3] = Math.round(a / n);
    }
  }
  return { width: w, height: h, pixels: out };
}

parentPort.on("message", ({ id, width, height, pixels, longest }) => {
  try {
    const view = new Uint8Array(pixels);
    if (longest) {
      const small = shrink(width, height, view, longest);
      parentPort.postMessage({ id, kind: "thumb", png: png(small.width, small.height, small.pixels, 1) });
    } else {
      parentPort.postMessage({ id, kind: "full", png: png(width, height, view, 1) });
    }
  } catch (error) {
    parentPort.postMessage({ id, kind: "error", message: String(error && error.message || error) });
  }
});
`;

interface Pending {
  onThumb?: (png: Uint8Array) => void;
  resolve?: (png: Uint8Array) => void;
  reject?: (error: Error) => void;
}

interface Encoder {
  worker: Worker;
  pending: Map<number, Pending>;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const workerIdleMs = 60_000;

/**
 * Two workers kept on globalThis across hot reloads; started lazily on first
 * screenshot and terminated after 60s of inactivity so idle sessions pay 0 MB / 0 V8 threads.
 */
const shared = globalThis as unknown as { omarchyPngWorkers?: { small: Encoder | null; whole: Encoder | null; serial: number } };
const workers = (shared.omarchyPngWorkers ??= { small: null, whole: null, serial: 0 });

function armIdleTermination(which: "small" | "whole", state: Encoder): void {
  if (state.idleTimer) clearTimeout(state.idleTimer);
  if (state.pending.size > 0) {
    state.idleTimer = null;
    return;
  }
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    if (workers[which] === state && state.pending.size === 0) {
      workers[which] = null;
      void state.worker.terminate();
    }
  }, workerIdleMs);
  state.idleTimer.unref?.();
}

function encoder(which: "small" | "whole"): Encoder {
  const running = workers[which];
  if (running) {
    if (running.idleTimer) {
      clearTimeout(running.idleTimer);
      running.idleTimer = null;
    }
    return running;
  }
  const worker = new Worker(source, { eval: true });
  worker.unref();
  const state: Encoder = { worker, pending: new Map(), idleTimer: null };
  worker.on("message", (message: { id: number; kind: "thumb" | "full" | "error"; png?: Uint8Array; message?: string }) => {
    const waiting = state.pending.get(message.id);
    state.pending.delete(message.id);
    armIdleTermination(which, state);
    if (!waiting) return;
    if (message.kind === "thumb") waiting.onThumb?.(message.png!);
    else if (message.kind === "full") waiting.resolve?.(message.png!);
    else waiting.reject?.(new Error(message.message));
  });
  // A worker that dies takes its pictures with it: they fail, and the next picture starts a new one.
  const failAll = (error: Error) => {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
    for (const waiting of state.pending.values()) waiting.reject?.(error);
    state.pending.clear();
    if (workers[which] === state) workers[which] = null;
  };
  worker.on("error", failAll);
  worker.on("exit", (code: number) => failAll(new Error(`png worker exited (${code})`)));
  workers[which] = state;
  return state;
}

/**
 * SHOT as a PNG, made on a worker. With THUMB, ON_THUMB gets a copy no more
 * than THUMB pixels to a side, made on the other worker at the same time, and
 * so first. SHOT's pixels go to the worker and are gone from it after.
 */
export function encodeShot(shot: Screenshot, thumb?: { longest: number; onThumb: (png: Uint8Array) => void }): Promise<Uint8Array> {
  const { width, height, pixels } = shot;
  if (width <= 0 || height <= 0 || pixels.byteLength < width * height * 4) {
    return Promise.reject(new Error("invalid screenshot buffer"));
  }
  const id = ++workers.serial;
  if (thumb) {
    const small = encoder("small");
    // A copy of its own: a Node Buffer's slice() is a view of the same memory, which moving the picture's would take away.
    const copy = new Uint8Array(pixels).buffer;
    small.pending.set(id, { onThumb: thumb.onThumb });
    small.worker.postMessage({ id, width, height, pixels: copy, longest: thumb.longest }, [copy]);
  }
  // The whole buffer is moved when the pixels are all of it; a view into a larger one is copied out first.
  const buffer = pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength ? pixels.buffer : new Uint8Array(pixels).buffer;
  const whole = encoder("whole");
  return new Promise((resolve, reject) => {
    whole.pending.set(id, { resolve, reject });
    whole.worker.postMessage({ id, width, height, pixels: buffer }, [buffer as ArrayBuffer]);
  });
}
