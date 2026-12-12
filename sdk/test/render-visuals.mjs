// Integration test. Run after building the SDK and compositor with
// node sdk/test/render-visuals.mjs [path/to/proscenium] [path/to/proscenium-drive]
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement as h } from "react";
import { displayP3, effectShader, encodePng, Group, Image, instant, lens, linearBlend,
  linearGradient, material, meshGradient, mixColor, PointerBinding, radialGradient, Rect, reflection, scale,
  Screen, sourceColor, spillLight, tween } from "../dist/index.js";
import { Session } from "../dist/session.js";
import { BOX_GLSL, paintShader } from "../dist/shader.js";

const folder = mkdtempSync(join(tmpdir(), "pt-alt-visuals-"));
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^(DISPLAY|WAYLAND_|PROSCENIUM_|DBUS_)/.test(key)));
Object.assign(env, { XDG_RUNTIME_DIR: folder, XDG_CACHE_HOME: join(folder, "cache"),
  XDG_CONFIG_HOME: join(folder, "config"), XDG_STATE_HOME: join(folder, "state"), PROSCENIUM_CHECK: "1" });
const binary = process.argv[2] ?? "build/meson/proscenium";
const driver = process.argv[3] ?? join(dirname(binary), "proscenium-drive");
const child = spawn(binary,
  ["--headless", "--size", "640x360", "--no-xwayland", "--no-screen-sharing", "--run-for", "25"], { env });
const exited = once(child, "exit");
let logs = "", session;
child.stderr.on("data", chunk => logs += chunk);
const errors = [];
const diagnostic = effectShader({
  uniforms: { motion: 4 }, reads: { velocity: "motion" }, gate: { uniform: "motion", component: 2 },
  // The parent moves at 500 units/s. The child's 2x scale halves the local speed.
  source: `vec4 effect(vec2 p) {
    if (abs(motion.z - 250.) > 4. || abs(motion.y) > .5 || motion.w <= 0.) return vec4(1.);
    return motion.x > 0. ? vec4(0., 1., 0., 1.) : vec4(1., 0., 0., 1.);
  }`,
});

// Compile the legacy SDK helpers alongside the compositor's prelude. At 1:1
// scale the two paths have the same pixel footprint. Red and green record
// differences in outer and inner coverage. Blue proves the probe actually drew.
const legacyBox = BOX_GLSL.replaceAll("STAGE_BOX_GLSL", "SDK_BOX_GLSL").replaceAll("stage_box_", "sdk_box_");
const boxes = [[.125, .125, 0, 0], [13.75, 12.25, 0, 1.375], [13, 15, 6.5, .375],
  [13.75, 14, 12, .75], [13.25, 13.25, 29, 2.5]];
const boxProbe = paintShader({
  uniforms: { box: 4 },
  source: `${legacyBox}
  vec4 paint(vec2 p) {
    vec2 q = p - size * .5 + vec2(.25, .125);
    vec2 native = stage_box_layers(q, box.xy, box.z, box.w, pixel);
    vec2 legacy = sdk_box_layers(q, box.xy, box.z, box.w, pixel);
    return vec4(abs(native - legacy), native.x, 1.);
  }`,
});

const spaces = ["srgb", "linear-srgb", "oklab", "oklch"];
const gradient = ["#916ef4", "#f8cd90"];
const png = join(folder, "source.png");
function show(x) {
  session.render(h(Screen, null,
    h(Rect, { width: 640, height: 360, fill: "black" }),
    ...spaces.map((space, i) => h(Rect, { key: space, x: 120*i, width: 101, height: 48,
      shaders: [linearGradient(gradient, { space, dither: false })] })),
    h(Rect, { x: 480, width: 100, height: 48, fill: "#ffffff80", shaders: [linearBlend()] }),
    h(Rect, { y: 60, width: 101, height: 51, shaders: [radialGradient(["#00ff00", "#f00"])] }),
    h(Rect, { x: 120, y: 60, width: 101, height: 51,
      shaders: [meshGradient([["white", "black"], ["black", "white"]])] }),
    h(Image, { src: png, x: 240, y: 60, width: 96, height: 48, shaders: [sourceColor("display-p3")] }),
    h(Image, { src: png, x: 360, y: 60, width: 96, height: 48, shaders: [sourceColor("rec2100-pq")] }),
    h(Rect, { x: 500, y: 60, width: 80, height: 48, fill: "#ff0000", shaders: [spillLight(20)] }),
    ...["glass", "acrylic", "metal", "paper"].map((kind, i) => h(Rect, { key: kind, x: i * 120,
      y: 124, width: 100, height: 48, radius: 12, shaders: [material(kind, { mode: "light" })] })),
    ...boxes.map((box, i) => h(Rect, { key: "box" + i, x: 480 + i * 32, y: 124, width: 32, height: 32,
      shaders: [{ id: "check", shader: boxProbe, uniforms: { box } }] })),
    h(Group, { x, y: 190, transition: tween(.8, "linear") },
      h(Rect, { width: 30, height: 24, originX: 0, originY: 0, transform: scale(2), fill: "#0000ff",
        shaders: [{ id: "probe", shader: diagnostic }] }),
      h(Rect, { y: 60, width: 32, height: 28, fill: "white", shaders: [lens({ shutter: .036 })] })),
    // Only the first 40 pixels of the reflection are on the output.
    h(Group, { y: 320, width: 100, height: 100, ...reflection(1, 0), transition: instant },
      h(Rect, { width: 100, height: 50, fill: "#f00" }),
      h(Rect, { width: 100, height: 50, y: 50, fill: "#00f" }))));
}

const pixel = (shot, x, y) => shot.pixels.subarray(4 * (y * shot.width + x), 4 * (y * shot.width + x) + 3);
function near(shot, x, y, color) {
  const p = pixel(shot, x, y);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(p[c] - 255 * color[c]) < 3,
    `at (${x}, ${y}) received [${p.join()}] expected ${color}`);
}

async function moving(x, channel) {
  show(x);
  let samples = 0, soft = 0;
  for (let i = 0; i < 18; i++) {
    await sleep(33);
    const shot = await session.screenshot();
    for (let u = 0; u < 600; u++) {
      if (pixel(shot, u, 210)[channel] === 255 && pixel(shot, u, 210)[2] === 0) samples++;
      const red = pixel(shot, u, 260)[0];
      if (red > 10 && red < 245) soft++;
    }
  }
  assert.ok(samples > 60, "the signed velocity follows the parent and accounts for local scale");
  assert.ok(soft > 10, "motion blur must widen the moving edge");
  await sleep(450);
  const end = await session.screenshot();
  near(end, x + 15, 210, [0, 0, 1]);
  near(end, x - 1, 260, [0, 0, 0]);
  near(end, x, 260, [1, 1, 1]);
}

async function snapPanel() {
  const decisions = [];
  session.render(h(Group, null,
    h(PointerBinding, { button: "middle", progress: "panel", distance: 400, transition: instant,
      snap: { points: [0, .4, 1], projection: 0 }, onSnap: event => decisions.push(event) }),
    h(Screen, null, h(Rect, { width: 640, height: 360, fill: "black" }),
      h(Rect, { x: 40, y: 100, width: 32, height: 32, fill: "white",
        progress: { id: "panel", to: { x: 440 } } }))));
  await sleep(120);
  near(await session.screenshot(), 56, 116, [1, 1, 1]);
  const display = session.store.display;
  assert.ok(display && !display.includes("/") && existsSync(join(folder, display)), "expected a private Wayland socket");
  const drive = spawnSync(driver, [], {
    input: "extent 640 360\nmove 80 200\ndown middle\nmove 200 200\nup middle\n",
    env: { ...env, WAYLAND_DISPLAY: display }, timeout: 5000, encoding: "utf8",
  });
  assert.equal(drive.status, 0, drive.error?.message ?? drive.stderr);
  const after = await session.screenshot();
  near(after, 56, 116, [0, 0, 0]);
  near(after, 216, 116, [1, 1, 1]);
  assert.equal(decisions.length, 1);
  assert.ok(Math.abs(decisions[0].value - .3) < .001);
  assert.equal(decisions[0].destination, .4);
}

try {
  const socket = join(folder, `proscenium-${child.pid}.sock`);
  for (let i = 0; i < 300 && !existsSync(socket) && child.exitCode == null; i++) await sleep(20);
  assert.ok(existsSync(socket), logs.slice(-1000));
  writeFileSync(png, await encodePng({ width: 2, height: 1, pixels: Buffer.from([255, 0, 0, 255, 128, 128, 128, 255]) }));
  session = new Session({ socket, onError: e => errors.push(e) });
  session.start();
  for (let i = 0; i < 150 && !session.store.outputs().length; i++) await sleep(20);
  assert.ok(session.store.hasFeature("effect-velocity"));
  show(60);
  await sleep(950);
  const still = await session.screenshot();
  assert.deepEqual(errors, []);
  spaces.forEach((space, i) => near(still, i*120 + 50, 24, mixColor(...gradient, .5, space)));
  near(still, 520, 24, [.7366, .7366, .7366]);
  near(still, 50, 85, [0, 1, 0]);
  near(still, 170, 85, [.38857, .38857, .38857]);
  near(still, 252, 85, displayP3(1, 0, 0));
  near(still, 445, 85, [.71, .71, .71]);
  assert.ok(pixel(still, 494, 85)[0] > 40, "red light outside the source");
  for (let i = 0; i < 4; i++) assert.ok(pixel(still, i * 120 + 50, 146)[0] > 140);
  for (let i = 0; i < boxes.length; i++) {
    const start = 480 + i * 32;
    assert.ok(pixel(still, start + 15, 139)[2] > 0, `box ${i} is missing`);
    for (let y = 124; y < 156; y++) for (let x = start; x < start + 32; x++) {
      const [outer, inner] = pixel(still, x, y);
      assert.ok(outer <= 1 && inner <= 1, `box ${i} at (${x},${y}) coverage differs by ${outer}, ${inner}`);
    }
  }
  near(still, 70, 210, [0, 0, 1]);
  near(still, 40, 325, [0, 0, .893]);
  await moving(460, 1);
  await moving(60, 0);
  await snapPanel();
  assert.deepEqual(errors, []);
} finally {
  session?.stop();
  if (child.exitCode == null) child.kill("SIGTERM");
  const [code] = await exited;
  rmSync(folder, { recursive: true, force: true });
  if (code || logs.includes("[ERROR]")) console.error(logs.slice(-2000));
  assert.equal(code, 0);
}
assert.doesNotMatch(logs, /\[ERROR\]/);
assert.match(logs, /check: .*: 0 of [1-9]\d* frames differed/);
console.log("Headless color, geometry, materials, reflection, motion, snap and damage checks passed.");
