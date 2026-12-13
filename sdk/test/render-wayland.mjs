// From the repository root after building the SDK and compositor:
// node sdk/test/render-wayland.mjs [compositor] [driver]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement as h } from "react";
import { encodePng, Rect, Screen, Window } from "../dist/index.js";
import { Gpu, Surface, SurfaceTexture, WindowTexture } from "../dist/gpu/index.js";
import { Connection } from "../dist/connection.js";
import { Session } from "../dist/session.js";

const binary = process.argv[2] ?? "build/meson/proscenium";
const driver = process.argv[3] ?? join(dirname(binary), "proscenium-drive");
for (const path of [binary, driver]) accessSync(path, constants.X_OK);

const folder = mkdtempSync(join(tmpdir(), "pt-alt-wayland-"));
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^(DISPLAY|WAYLAND_|PROSCENIUM_|DBUS_|WLR_|DRIVE_MARKS)/.test(key)));
Object.assign(env, { XDG_RUNTIME_DIR: folder, XDG_CACHE_HOME: join(folder, "cache"),
  XDG_CONFIG_HOME: join(folder, "config"), XDG_STATE_HOME: join(folder, "state"), PROSCENIUM_CHECK: "1" });
const errors = [], children = [], presses = [];
let session, client, log = "", trace = "", outside = 0;
function run(command, args, report, environment = env) {
  const child = spawn(command, args, { env: environment });
  children.unshift(child);
  child.stderr.on("data", report);
  child.on("error", error => errors.push(error));
  child.stdin.on("error", error => errors.push(error));
  child.done = new Promise(resolve => child.once("close", resolve));
  return child;
}
async function until(description, query) {
  for (let i = 0; i < 300; ++i) {
    assert.deepEqual(errors, []);
    const value = await query();
    if (value) return value;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for ${description}: ${JSON.stringify(events.slice(-4))} ${typed}\n${trace.slice(-800)}\n${log.slice(-800)}`);
}

// The director supplies clip W = 1 + z. Predict the pointer trajectory
// independently with the continuous curve instead of consulting any hit result.
const positions = [], coords = [], indices = [], strips = 68;
for (let i = 0; i <= strips; ++i) {
  const u = i / strips;
  for (const v of [1, 0]) {
    positions.push(.97 * (2 * u - 1), .97 * (1 - 2 * v), .2 * Math.sin(Math.PI * u));
    coords.push(u, v);
  }
  if (i < strips) for (const offset of [0, 2, 1, 1, 2, 3]) indices.push(2 * i + offset);
}
function project(x, y) {
  const scale = .97 / (1 + .2 * Math.sin(Math.PI * x / 760));
  return [480 + scale * (x - 380), 440 + scale * (y - 380)].join(" ");
}
const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1];
const draw = {
  vertex: `#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 coord;
    uniform mat4 matrix;
    out vec2 uv;
    void main() { uv = coord; gl_Position = matrix * vec4(position, 1.0); }`,
  fragment: `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D page;
    out vec4 pixel;
    void main() { pixel = texture(page, uv); }`,
  attributes: [{ data: new Float32Array(positions), size: 3 }, { data: new Float32Array(coords), size: 2 }],
  indices: new Uint16Array(indices), uniforms: { matrix }, textures: { page: new SurfaceTexture(1) },
  pick: { position: 0, uv: 1, surface: 1, matrix },
};

async function read(name, ready) {
  const shot = await until(name, async () => {
    const image = await session.screenshot();
    return ready(image.pixels) && image;
  });
  if (process.env.GPU_TEST_DIR)
    writeFileSync(join(process.env.GPU_TEST_DIR, name + ".png"), await encodePng(shot));
  return shot.pixels;
}

// Use a second compositor as an independent Wayland client. It only sees
// normal seat events, and repaints a solid swatch on each input change.
const events = [];
let typed = "";
function receive(message) {
  const paint = color => client.send({ type: "commit", ops: [
    { op: "set", id: 1, props: { shaders: [{ id: "fill", shader: color }] } },
  ] });
  if (message.type === "welcome") {
    const ops = [{ op: "reset" }];
    const colors = { white: "1,1,1", red: "1,0,0", green: "0,1,0", blue: "0,0,1" };
    for (const [color, rgb] of Object.entries(colors)) {
      ops.push({ op: "shader", id: color, stage: "paint", source: `vec4 paint(vec2 p) { return vec4(${rgb},1); }` });
    }
    ops.push({ op: "create", type: "group", id: 1, props: { width: 760, height: 760,
      handlers: ["pointermove", "pointerdown", "pointerup", "wheel"], shaders: [{ id: "fill", shader: "white" }] } },
      { op: "insert", id: 1, parent: 0 });
    client.send({ type: "commit", ops });
    client.send({ type: "grab-keyboard", grab: true });
  } else if (message.type === "event") {
    events.push(message);
    if (message.name === "pointerdown") paint("red");
    if (message.name === "wheel") paint("blue");
  } else if (message.type === "key" && message.pressed && message.text) {
    typed += message.text;
    paint("green");
  } else if (message.type === "error") errors.push(message);
}

try {
  const host = run(binary, ["--headless", "--size", "980x900", "--no-screen-sharing",
    "--no-xwayland", "--run-for", "30"], chunk => log += chunk);
  const socket = join(folder, `proscenium-${host.pid}.sock`);
  await until("private director socket", () => existsSync(socket));
  session = new Session({ socket, onError: e => errors.push(e), onRejected: e => errors.push(e) });
  session.start();
  await until("output", () => session.store.outputs().length);
  const display = session.store.display;
  assert.ok(display && !display.includes("/") && existsSync(join(folder, display)));
  assert.ok(session.store.hasFeature("gpu-v1"), "requires an ES 3 compositor");
  env.WAYLAND_DISPLAY = display;
  const input = run(driver, [], chunk => errors.push(String(chunk)));
  const send = text => input.stdin.write(text + "\n");
  send("extent 980 900\nmove 5 5");
  const runtime = join(folder, "client");
  mkdirSync(runtime, { mode: 0o700 });
  const nested = run(binary, ["--no-screen-sharing", "--no-xwayland", "--run-for", "30"],
    chunk => trace += chunk, { ...env, WLR_BACKENDS: "wayland", WAYLAND_DISPLAY: join(folder, display),
      XDG_RUNTIME_DIR: runtime, PROSCENIUM_CHECK: "0" });
  client = new Connection(join(runtime, `proscenium-${nested.pid}.sock`),
    { message: receive, drained() {}, closed() {}, orphaned() {} });
  client.start();
  const app = await until("mapped Wayland client", () => session.store.windows().find(w => w.mapped));
  const mirror = new WindowTexture(app.id, 180, 180, 2);
  const preview = { ...draw, pick: undefined, textures: { page: mirror } };
  session.render(h(Screen, null,
    h(Rect, { width: 980, height: 900, fill: "#28221f", onPointerDown: () => outside++ }),
    h(Gpu, { x: 3, y: 8, width: 90, height: 90, windows: [mirror], interactive: false,
      frame: { passes: [{ width: 180, height: 180, draws: [preview] }] } }),
    h(Gpu, { x: 100, y: 60, width: 760, height: 760, onError: e => errors.push(e),
      frame: { passes: [{ width: 760, height: 760, draws: [draw] }] } },
      h(Surface, { slot: 1, width: 760, height: 760 },
        h(Window, { window: app.id, width: 760, height: 760, onPointerDown: e => presses.push(e) })))));
  // Check the projection and the separate read-only mirror against the
  // same application buffer, including updates after input.
  const swatch = (name, rgb) => read(name, pixels => [360 * 980 + 480, 53 * 980 + 48].every(i =>
    rgb.every((channel, k) => Math.abs(pixels[4 * i + k] - channel) < 4)));
  await swatch("initial", [255, 255, 255]);
  send(`move ${project(60, 405)}\nmove ${project(63, 405)}`);
  await until("pointer on client", () => events.some(e => e.name === "pointermove" && Math.abs(e["local-x"] - 63) < 1));
  send(`down left\nglide ${project(216, 405)} 200\nup left`);
  await until("client drag", () => presses.length && events.some(e => e.name === "pointerup"));
  const down = events.find(e => e.name === "pointerdown");
  const up = events.find(e => e.name === "pointerup");
  assert.ok(Math.abs(presses[0].localX - 63) < .25 && Math.abs(presses[0].localY - 405) < .25);
  assert.ok(Math.abs(down["local-x"] - 63) < 1 && Math.abs(down["local-y"] - 405) < 1);
  assert.ok(Math.abs(up["local-x"] - 216) < 1 && Math.abs(up["local-y"] - 405) < 1);
  assert.ok(events.some(e => e.name === "pointermove" && e["local-x"] > 100 && e["local-x"] < 200));
  await swatch("pressed", [255, 0, 0]);
  send("type hello");
  await until("keyboard focus and typing", () => typed === "hello");
  await swatch("typed", [0, 255, 0]);
  send("wheel 2");
  await until("client scroll", () => events.some(e => e.name === "wheel" && e.delta > 0));
  await swatch("scrolled", [0, 0, 255]);
  const current = session.store.windows().find(w => w.id === app.id);
  assert.deepEqual([current.width, current.height], [760, 760], "the mirror never configures the app");

  // Retain the Wayland grab off the mesh, release it, then hit the backdrop
  // through empty pixels that still lie inside the viewport rectangle.
  send(`move ${project(235, 405)}\ndown left\nmove 70 455\nup left\nmove 480 78\nclick left`);
  await until("off-edge release and pass-through", () => events.filter(e => e.name === "pointerup").length === 2 && outside === 1);
  assert.equal(presses.length, 2);
  // The nested compositor confines the Wayland pointer to its own output.
  assert.equal(events.findLast(e => e.name === "pointerup")["local-x"], 0);
  client.stop();
  session.close(app.id);
  await until("client unmapped", () => !session.store.windows().some(w => w.id === app.id && w.mapped));
  if (nested.exitCode === null) nested.kill("SIGTERM");
  await until("clean client exit", () => nested.exitCode === 0);
  input.stdin.end();
  await until("clean driver exit", () => input.exitCode === 0);
  assert.deepEqual(errors, []);
} finally {
  client?.stop();
  session?.stop();
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await child.done;
  }
  rmSync(folder, { recursive: true, force: true });
}
assert.doesNotMatch(log, /\[ERROR\]/);
assert.match(log, /check: .*: 0 of [1-9]\d* frames differed/);
console.log("Curved Wayland picking, dragging, typing, scrolling and off-edge release passed.");
