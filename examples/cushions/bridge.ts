import { fork, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import tracker from "./eyes.py?url";
import reader from "./imu.mjs?url";
import page from "./phone.html?url";

function port(name: string) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < 1024 || value > 65535)
    throw new Error(`${name} must be a port between 1024 and 65535`);
  return value;
}

// Linux hrtime and Python's monotonic clock share CLOCK_MONOTONIC. Timestamp
// before inference or IPC so a busy compositor doesn't skew the two streams.
export function listenEyes(receive: (frame: unknown, time: number, lens?: number) => void) {
  const { ROOM_CAMERA, ROOM_FACE_MODEL, ROOM_PYTHON = "python3" } = process.env;
  if (!ROOM_CAMERA || !ROOM_FACE_MODEL) return;
  const child = spawn(ROOM_PYTHON, ["-I", "-u", tracker, ROOM_CAMERA, ROOM_FACE_MODEL],
    { stdio: ["pipe", "pipe", "inherit"] });
  child.on("error", error => console.error("Room camera failed", error.message));
  const lines = createInterface({ input: child.stdout });
  lines.once("line", () => console.info("Room camera tracking active"));
  lines.on("line", line => {
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return; }
    if (!Array.isArray(frame)) return;
    // Four values describe an eye directly. The webcam sends a temple
    // pivot with a fifth value for its nominal focal scale.
    if (frame.length === 4) receive(frame.slice(0, 3), frame[3]);
    else if (frame.length === 5 && Number.isFinite(frame[4]) && frame[4] > 0)
      receive(frame.slice(0, 3), frame[3], frame[4]);
  });
  return () => {
    lines.close();
    child.stdin.end();
    child.kill();
  };
}

// Motion is a world input. Keep it local and independent of remote desktop
// access so a USB IMU or a forwarded phone can drive the same simulation.
export function listenMotion(receive: (packet: unknown, time?: number) => void) {
  if (process.env.ROOM_SERIAL) {
    const child = fork(reader, ["--serial", process.env.ROOM_SERIAL], { execArgv: [] });
    const forward = ({ sample, time }: { sample: unknown; time: number }) => receive(sample, time);
    child.on("message", forward);
    child.on("error", error => console.error("Room IMU failed", error.message));
    return () => {
      child.off("message", forward);
      if (child.connected) child.disconnect();
    };
  }
  if (!process.env.ROOM_PORT) return () => {};
  const local = port("ROOM_PORT");
  const remote = process.env.ROOM_REMOTE_PORT ? port("ROOM_REMOTE_PORT") : 0;
  const host = `127.0.0.1:${local}`;
  const html = readFileSync(page, "utf8").replace("ROOM_REMOTE_PORT", String(remote));
  const server = createServer((request, response) => {
    const { headers, method, url } = request;
    const reject = (code: number) => { response.writeHead(code).end(); };
    if (headers.host !== host || (headers.origin !== undefined && headers.origin !== `http://${host}`))
      return reject(403);
    if (method === "GET" && url === "/") {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "frame-ancestors 'none'",
      }).end(html);
      return;
    }
    if (method !== "POST" || url !== "/motion") return reject(404);
    if (headers["content-type"] !== "application/json") return reject(415);
    if (!headers["content-length"] || Number(headers["content-length"]) > 512) return reject(413);
    let data = "";
    request.setEncoding("utf8");
    request.on("data", chunk => { data += chunk; });
    request.on("end", () => {
      let packet: unknown;
      try { packet = JSON.parse(data); } catch { return reject(400); }
      receive(packet);
      response.writeHead(204).end();
    });
  });
  const controller = new AbortController();
  server.on("error", error => console.error("Room motion input failed", error.message));
  server.listen({ port: local, host: "127.0.0.1", signal: controller.signal },
    () => console.log(`Room motion input at http://${host}/`));
  return () => {
    controller.abort();
    server.closeAllConnections();
  };
}
