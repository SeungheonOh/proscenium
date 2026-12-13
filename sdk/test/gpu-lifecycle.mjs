// Integration check for the binary framing, resource lifetime and presentation clock.
// Run with node sdk/test/gpu-lifecycle.mjs [compositor] on a GLES 3 host.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement as h } from "react";
import { Box, Rect, Screen, filterShader, paintShader, scale } from "../dist/index.js";
import { Gpu, Surface, SurfaceTexture } from "../dist/gpu/index.js";
import { Session } from "../dist/session.js";

const folder = mkdtempSync(join(tmpdir(), "pt-alt-lifetime-"));
const socket = join(folder, "director.sock");
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^(DISPLAY|WAYLAND_|PROSCENIUM_|DBUS_|WLR_)/.test(key)));
Object.assign(env, { XDG_RUNTIME_DIR: folder, XDG_CACHE_HOME: join(folder, "cache"),
  XDG_CONFIG_HOME: join(folder, "config"), XDG_STATE_HOME: join(folder, "state"),
  PROSCENIUM_TRACE_GPU: "1" });
let child, exited, log = "";
const fail = [], ticks = [], packets = [];
const session = new Session({ socket, onError: e => fail.push(e), onRejected: e => fail.push(e) });
const rejected = [];
const receive = session.receive.bind(session);
session.receive = message => {
  if (message.type === "error" && !message.fatal) rejected.push(message.message);
  else receive(message);
};
let pause = false;
const send = session.connection.sendGpu.bind(session.connection);
session.connection.sendGpu = (node, packet) => {
  packets.push({ node, base: packet.readUInt32LE(8) });
  return send(node, packet) && !pause;
};
const ref = { current: null };
const size = { width: 320, height: 180 };
const geometry = { size: 2, data: new Float32Array([-1, -1, 3, -1, -1, 3]) };
const draw = {
  attributes: [geometry],
  vertex: `#version 300 es
    layout(location=0) in vec2 p;
    void main() { gl_Position = vec4(p, 0., 1.); }`,
  fragment: `#version 300 es
    precision highp float;
    uniform vec3 factor;
    uniform sampler2D image;
    out vec4 color;
    void main() { color = vec4(texture(image, vec2(.5)).rgb * factor, 1.); }`,
};
function frame(factor) {
  return { passes: [
    { width: 32, height: 32, draws: [{ ...draw, textures: { image: new SurfaceTexture(7) },
      uniforms: { factor } }] },
    { ...size, draws: [{ ...draw, textures: { image: { pass: 0 } }, uniforms: { factor: [1, 1, 1] } }] },
  ] };
}
// Whole-output paints inside a surface must see the texture size on both
// outputs, independent of the size of the screen and the outer pass.
const source = paintShader({
  reads: { output: true },
  source: `vec4 paint(vec2 p) {
    return size == vec2(20.) && output_size == size ? vec4(1.) : vec4(0., 0., 0., 1.);
  }`,
});
const red = frame([1, 0, 0]);
const blue = frame([0, 0, 1]);
function show(covered, key = 1) {
  session.render(h(Screen, null,
    h(Gpu, { ...size, key, frame: red, ref,
      onFrame: e => ticks.push(e.time), onError: e => fail.push(e),
      fallback: h(Rect, { ...size, fill: "#ff00ff" }) },
      h(Surface, { slot: 7, width: 20, height: 20 }, h(Rect, { width: 10, height: 10, shaders: [{ id: "source", shader: source, area: "output" }] }))),
    // Leave the antialiased edges outside of the viewport.
    covered && h(Rect, { x: -8, y: -8, width: 336, height: 196, fill: "#00ff00" })));
}
async function wait(ready, name) {
  for (let i = 0; i < 250; i++) {
    assert.deepEqual(fail, []);
    if (ready()) return;
    await sleep(20);
  }
  assert.fail(name + ": " + JSON.stringify({ ticks, packets }) + "\n" + log.slice(-1300));
}
async function launch(gles2 = false) {
  child = spawn(process.argv[2] ?? "build/meson/proscenium",
    ["--headless", "--size", "400x240", "--outputs", "2", "--socket", socket,
      "--no-xwayland", "--no-screen-sharing", "--run-for", "25"],
    { env: gles2 ? { ...env, MESA_GLES_VERSION_OVERRIDE: "2.0" } : env });
  exited = once(child, "exit");
  child.stderr.on("data", chunk => log += chunk);
  await wait(() => existsSync(socket), "socket");
  await wait(() => session.connection.connected && session.store.outputs().length === 2, "two outputs");
}
async function terminate() {
  if (!child) return;
  if (child.exitCode == null) child.kill("SIGTERM");
  const [code] = await exited;
  child = undefined;
  assert.equal(code, 0, log.slice(-1300));
  await wait(() => !session.connection.connected, "disconnect");
}
async function check(rgb) {
  for (const { name } of session.store.outputs()) {
    const { pixels } = await session.screenshot({ output: name });
    const start = (90 * 400 + 160) * 4;
    assert.deepEqual([...pixels.subarray(start, start + 3)], rgb, name);
  }
}
try {
  session.start();
  await launch();
  assert.ok(session.store.hasFeature("gpu-v1"), "needs GLES 3");
  show(false);
  await wait(() => ticks.length === 1, "one visible tick");
  await check([255, 0, 0]);
  const idle = log.match(/gpu: snapshot=/g)?.length;
  await sleep(240);
  assert.equal(log.match(/gpu: snapshot=/g)?.length, idle);
  assert.equal(ticks.length, 1);
  assert.ok(Number.isFinite(ticks[0]));
  show(true);
  await sleep(100);
  await check([0, 255, 0]);
  // Force one backpressure signal after a real socket write. Subsequent
  // updates should coalesce before encoding, even across event-loop turns.
  pause = true;
  ref.current.submit(red);
  await sleep(30);
  const before = packets.length;
  for (let i = 0; i < 200; ++i) {
    ref.current.submit(i === 199 ? blue : red);
    if (i % 50 === 0) await sleep(5);
  }
  assert.equal(packets.length, before);
  pause = false;
  session.container.resume();
  await sleep(150);
  assert.equal(packets.length, before + 1);
  assert.ok(packets.at(-1).base > 0);
  assert.equal(ticks.length, 1, "an opaque cover pauses submissions");
  show(false);
  await wait(() => ticks.length === 2, "resume");
  await check([0, 0, 255]);
  // Invalid payload includes a newline and NUL. Both outputs should keep
  // the last good viewport and subsequent JSON must still be parsed.
  send(packets.at(-1).node, Buffer.from([10, 0, 255, 10]));
  await check([0, 0, 255]);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0], /GPU1/);
  await terminate();
  await launch();
  await wait(() => ticks.length === 3, "replay after disconnect");
  assert.equal(packets.at(-1).base, 0);
  await check([0, 0, 255]);
  show(false, 2);
  await wait(() => ticks.length === 4, "new viewport");
  assert.equal(packets.at(-1).base, 0);
  await check([255, 0, 0]);
  await terminate();
  await launch(true);
  if (!session.store.hasFeature("gpu-v1")) {
    await wait(() => !ref.current, "install fallback");
    await check([255, 0, 255]);
    await terminate();
    await launch();
    await wait(() => ref.current && ticks.length === 5, "remount on GLES 3");
    await check([255, 0, 0]);
  }
  const tint = filterShader({ source: "vec4 filter(vec4 color, vec2 p) { return color.bgra; }" });
  const clear = { passes: [{ width: 16, height: 16, clear: [1, 0, 0, 1], draws: [] }] };
  const base = ticks.length;
  session.render(h(Screen, null,
    h(Rect, { width: 400, height: 240, fill: "#000" }),
    h(Box, { width: 230, height: 180, clip: true, flexDirection: "row" },
      h(Rect, { width: 80, flexShrink: 0 }),
      h(Gpu, { width: 240, height: 180, flexShrink: 0, transform: scale(.5), radius: 32,
        opacity: .5, frame: clear, ref, onFrame: e => ticks.push(e.time),
        onError: e => fail.push(e), shaders: [{ id: "tint", shader: tint }] }))));
  await wait(() => ticks.length > base, "layout");
  await sleep(100);
  const { pixels } = await session.screenshot();
  const rgb = (x, y) => [...pixels.subarray((400*y+x)*4, (400*y+x)*4+3)];
  assert.ok(Math.abs(rgb(200,90)[2] - 128) <= 1 && !rgb(200,90)[0], "filter and opacity");
  assert.deepEqual(rgb(141,46), [0,0,0], "rounded corner");
  assert.deepEqual(rgb(133,90), [0,0,0], "box layout and half scale");
  assert.deepEqual(rgb(241,90), [0,0,0], "parent clip");
  session.render(null);
  await wait(() => !ref.current, "unmount");
  assert.ok(!session.container.hasStreams);
  assert.match(log, /gpu: snapshot=.*cache=1/);
  assert.doesNotMatch(log, /ERROR: AddressSanitizer|runtime error:/);
  assert.deepEqual(fail, []);
  console.log("GPU passes, two outputs, pacing, occlusion, reconnect, layout, filter and clipping passed");
} finally {
  session.stop();
  try { await terminate(); }
  finally { rmSync(folder, { recursive: true, force: true }); }
}
