/**
 * Recording the screen: pictures of an output, or of an area of one, taken one
 * after another and handed to ffmpeg, which makes an H.264 MP4 of them. The
 * compositor only renders and reads the pixels, as for a screenshot; encoding
 * is ffmpeg's, in its own process.
 *
 * The clip keeps real time: a frame is written for every tick of the rate, and
 * where a picture took longer than a tick to come, the last one is written
 * again in its place.
 *
 * A picture of more than 2560x1440 pixels is halved each way, so a 4K screen
 * at scale 2 is recorded at 1920x1080: a size whose pictures can be read,
 * handed over and encoded as fast as the rate asks.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { screenshot, type ShareSource } from "proscenium";

export interface Clip {
  path: string;
  seconds: number;
  /** Pictures taken, and frames written: more where pictures came slower than the rate. */
  pictures: number;
  frames: number;
}

export interface Recording {
  /** When it started, as `performance.now()` gives it. */
  startedAt: number;
  /** Ends it, and resolves once the file is whole. */
  stop: () => Promise<Clip>;
}

/** Frames a second in the file. */
export const recordingRate = 30;

/** The most pixels a frame of the file has; a picture of more is halved each way. */
const mostPixels = 2560 * 1440;

/** PIXELS (RGBA, WIDTH by HEIGHT) at half the size each way: every pixel the mean of four. */
function halved(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const aligned = pixels.byteOffset % 4 === 0 ? pixels : pixels.slice();
  const from = new Uint32Array(aligned.buffer, aligned.byteOffset, width * height);
  const [columns, rows] = [width >> 1, height >> 1];
  const out = new Uint32Array(columns * rows);
  // The mean of two pixels, all four channels at once: each channel halved, then added.
  const even = 0xfefefefe;
  for (let y = 0, to = 0; y < rows; y++) {
    let top = 2 * y * width;
    let bottom = top + width;
    for (let x = 0; x < columns; x++, top += 2, bottom += 2, to++) {
      const upper = ((from[top]! & even) >>> 1) + ((from[top + 1]! & even) >>> 1);
      const lower = ((from[bottom]! & even) >>> 1) + ((from[bottom + 1]! & even) >>> 1);
      out[to] = ((upper & even) >>> 1) + ((lower & even) >>> 1);
    }
  }
  return new Uint8Array(out.buffer);
}

/**
 * Starts recording SOURCE into the MP4 at PATH. FILTER is an ffmpeg video
 * filter put on every frame, e.g. to take the night light's warmth back out.
 * Rejects when the first picture or ffmpeg fails.
 */
export async function startRecording(source: ShareSource, path: string, filter?: string): Promise<Recording> {
  await mkdir(dirname(path), { recursive: true });
  const first = await screenshot(source);
  const halve = first.width * first.height > mostPixels;
  const [width, height] = halve ? [first.width >> 1, first.height >> 1] : [first.width, first.height];
  const frame = (shot: { pixels: Uint8Array }) => (halve ? halved(shot.pixels, first.width, first.height) : shot.pixels);
  const encoder: ChildProcess = spawn(
    "ffmpeg",
    [
      "-v", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-video_size", `${width}x${height}`, "-framerate", String(recordingRate), "-i", "pipe:0",
      // H.264 wants even sides.
      "-vf", ["pad=ceil(iw/2)*2:ceil(ih/2)*2", ...(filter ? [filter] : [])].join(","),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      path,
    ],
    { stdio: ["pipe", "ignore", "ignore"] },
  );
  let failed: Error | null = null;
  encoder.on("error", (error) => (failed = error));
  encoder.stdin!.on("error", (error) => (failed ??= error));
  const done = once(encoder, "close").catch(() => undefined);

  const startedAt = performance.now();
  let stopped = false;
  let pictures = 1;
  let frames = 0;
  /** Writes PIXELS for every tick that has come due by now. */
  async function write(pixels: Uint8Array): Promise<void> {
    const due = Math.floor(((performance.now() - startedAt) * recordingRate) / 1000) + 1;
    while (frames < due && !failed && !stopped) {
      frames++;
      if (!encoder.stdin!.write(pixels)) await once(encoder.stdin!, "drain");
    }
  }
  const loop = (async () => {
    await write(frame(first));
    while (!stopped && !failed) {
      const shot = await screenshot(source).catch((error: Error) => {
        failed ??= error;
        return null;
      });
      if (!shot || stopped) break;
      // A change of mode mid-recording would change the picture's size: the file keeps its own.
      if (shot.width !== first.width || shot.height !== first.height) continue;
      pictures++;
      await write(frame(shot));
      const next = startedAt + (frames * 1000) / recordingRate;
      const wait = next - performance.now();
      if (wait > 1) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  })();

  return {
    startedAt,
    stop: async () => {
      stopped = true;
      await loop;
      encoder.stdin!.end();
      await done;
      if (failed) throw failed;
      if (encoder.exitCode !== 0) throw new Error("ffmpeg could not write the recording");
      return { path, seconds: (performance.now() - startedAt) / 1000, pictures, frames };
    },
  };
}
