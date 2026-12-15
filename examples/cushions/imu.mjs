// Run separately so a blocking device read cannot stall the compositor.
import { execFileSync } from "node:child_process";
import { closeSync, constants, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isatty } from "node:tty";
import { calibrate } from "./zero.mjs";

const [mode, device, other] = process.argv.slice(2);
if (!device || !["--serial", "--iio"].includes(mode)) {
  console.error("Usage: node examples/cushions/imu.mjs --serial DEVICE [BAUD] | --iio ACCEL_DIR [GYRO_DIR]");
  process.exit(1);
}
const port = Number(process.env.ROOM_PORT ?? 8774);
const angle = Number(process.env.ROOM_ANGLE ?? 0);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || angle % 90 !== 0 || Math.abs(angle) > 360)
  throw new Error("Invalid ROOM_PORT or ROOM_ANGLE");

function number(path) {
  const value = Number(readFileSync(path, "utf8").trim());
  if (!Number.isFinite(value)) throw new Error("Invalid reading from " + path);
  return value;
}

// IIO scales may be shared or per axis. Accelerometers report m/s²,
// angular velocity is in rad/s.
function channel(dir, name, factor) {
  const base = join(dir, "in_" + name);
  const axes = ["x", "y", "z"].map(axis => {
    const key = base + "_" + axis;
    const file = suffix => existsSync(key + suffix) ? key + suffix : base + suffix;
    const scale = factor * number(file("_scale"));
    const offset = existsSync(file("_offset")) ? number(file("_offset")) : 0;
    return () => (number(key + "_raw") + offset) * scale;
  });
  return () => axes.map(read => read());
}

function iio() {
  const acceleration = channel(device, "accel", 1);
  const rotation = channel(other ?? device, "anglvel", 180 / Math.PI);
  return { read: () => ({ accel: acceleration(), gyro: rotation(), angle }) };
}

function serial() {
  const baud = other ?? "115200";
  if (!/^\d+$/.test(baud)) throw new Error("Expected a baud rate");
  const fd = openSync(device, constants.O_RDONLY | constants.O_NOCTTY | constants.O_NONBLOCK);
  const stty = (...args) => execFileSync("stty", args, { stdio: [fd, "pipe", "inherit"] });
  let original, speed;
  try {
    if (!isatty(fd)) throw new Error("Expected a serial device");
    original = stty("-g").toString().trim();
    speed = stty("speed").toString().trim().split(/\s+/);
    stty("raw", "-echo", "-crtscts", "clocal", "cs8", "-cstopb", "-parenb", baud);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  const buffer = Buffer.alloc(4096);
  let tail = "";
  return {
    read() {
      let count;
      try { count = readSync(fd, buffer); }
      catch (err) {
        if (err.code === "EAGAIN") return;
        throw err;
      }
      if (!count) throw new Error("IMU disconnected");
      const lines = (tail + buffer.toString("utf8", 0, count)).split("\n");
      tail = lines.pop();
      if (tail.length > 256) tail = "invalid";
      // Only forward the newest complete sample. Never replay a backlog
      // of old movements if the renderer falls behind or the board resets.
      for (const line of lines.reverse()) {
        const fields = line.trim().split(",");
        if (fields.length !== 6 || fields.some(x => !x.trim())) continue;
        const a = fields.map(Number);
        if (a.every(Number.isFinite)) return { accel: a.slice(0,3), gyro: a.slice(3), angle };
      }
    },
    close() {
      try {
        // stty -g alone leaves stale speed fields on some USB tty drivers.
        if (isatty(fd)) stty(original, "ispeed", speed[0], "ospeed", speed[1] ?? speed[0]);
      } finally {
        closeSync(fd);
      }
    },
  };
}

let done = false;
for (const signal of ["SIGINT", "SIGTERM", "disconnect"]) process.on(signal, () => { done = true; });
// The director can close the pipe between the connected check and send.
function sent(error) {
  if (error) done = true;
}

async function stream(source) {
  const correct = process.env.ROOM_ZERO === "1" ? calibrate() : undefined;
  let first = true;
  try {
    while (!done) {
      const start = performance.now();
      const raw = source.read();
      if (raw) {
        // A handheld sensor may not be still for a while after reconnecting.
        // Keep its orientation usable while waiting for a stable bias estimate.
        const sample = correct?.(raw) ?? raw;
        if (first) console.error("Room IMU connected:", device);
        first = false;
        if (process.send) {
          if (!process.connected) break;
          process.send({ sample, time: Number(process.hrtime.bigint()) / 1e9 }, sent);
        } else {
          const response = await fetch(`http://127.0.0.1:${port}/motion`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(sample), signal: AbortSignal.timeout(1500),
          });
          if (!response.ok) throw new Error("Room returned HTTP " + response.status);
        }
      }
      // Drain the 104 Hz USB stream between samples. Keep the HTTP path at 60 Hz.
      const interval = process.send ? 7 : 1000/60;
      await sleep(Math.max(0, interval - (performance.now() - start)));
    }
  } finally {
    source.close?.();
  }
}

// A desktop session can start before USB enumeration and survive a replug.
while (!done) {
  if (process.send && !existsSync(device)) {
    await sleep(750);
    continue;
  }
  try {
    await stream(mode === "--serial" ? serial() : iio());
  } catch (error) {
    if (!process.send) throw error;
    console.error("Room IMU:", error.message);
    await sleep(1000);
  }
}
