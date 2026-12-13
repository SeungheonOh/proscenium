// Real director, packet socket, native renderer, pointer and damage checks.
// Run from the worktree root with node sdk/test/render-gpu.mjs after building both sides.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement as h, Fragment, useState } from "react";
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene } from "three/webgpu";
import { encodePng, Rect, Screen } from "../dist/index.js";
import { Gpu, Surface } from "../dist/gpu/index.js";
import { ProsceniumRenderer, SurfaceTexture } from "../dist/three/index.js";
import { Session } from "../dist/session.js";

const folder = mkdtempSync(join(tmpdir(), "pt-alt-gpu-"));
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !/^(DISPLAY|WAYLAND_|PROSCENIUM_|DBUS_)/.test(key)));
Object.assign(env, { XDG_RUNTIME_DIR: folder, XDG_CACHE_HOME: join(folder, "cache"),
  XDG_CONFIG_HOME: join(folder, "config"), XDG_STATE_HOME: join(folder, "state"), PROSCENIUM_CHECK: "1" });
const binary = process.argv[2] ?? "build/meson/proscenium";
const driver = process.argv[3] ?? join(dirname(binary), "proscenium-drive");
const child = spawn(binary,
  ["--headless", "--size", "640x360", "--no-xwayland", "--no-screen-sharing", "--run-for", "25"], { env });
const exited = once(child, "exit");
let logs = "", session, frame;
child.stderr.on("data", chunk => logs += chunk);
const errors = [], hits = [];
const renderer = new ProsceniumRenderer({ width: 480, height: 300, submit(next) { frame = next; } });
const scene = new Scene();
const camera = new PerspectiveCamera(50, 1.6, .1, 50);
camera.position.set(0, 0, 4);
const mesh = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), new MeshBasicMaterial({ color: 0x6699ff }));
mesh.userData.pickId = 42;
scene.add(mesh);
const ref = { current: null };
function click(x, y, extra = "") {
  const display = session.store.display;
  assert.ok(display && !display.includes("/") && existsSync(join(folder, display)));
  const result = spawnSync(driver, [], {
    input: `extent 640 360\nmove ${x} ${y}\ndown left\nup left\n${extra}`,
    env: { ...env, WAYLAND_DISPLAY: display }, timeout: 5000, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
}
async function read(name) {
  await sleep(220);
  const shot = await session.screenshot();
  if (process.env.GPU_TEST_DIR) writeFileSync(join(process.env.GPU_TEST_DIR, name + ".png"), await encodePng(shot));
  assert.deepEqual(errors, []);
  return (x,y) => [...shot.pixels.subarray(4 * (y * shot.width + x), 4 * (y * shot.width + x) + 3)];
}
function show(color = "#ff0000", interactive = true) {
  session.render(h(Screen, null,
    h(Rect, { width: 640, height: 360, fill: "#111122", onPointerDown: () => hits.push("below") }),
    h(Gpu, { x: 80, y: 30, width: 480, height: 300, frame, ref, interactive, onError: error => errors.push(error),
      fallback: h(Rect, { width: 120, height: 100, fill: "#ff00ff" }),
      onPointerDown: e => hits.push(e.objectId) },
      h(Surface, { slot: 1, width: 320, height: 200 },
        h(Rect, { width: 320, height: 100, fill: color, onPointerDown: e => {
          e.stopPropagation(); hits.push([e.localX, e.localY]); } }),
        h(Rect, { y: 100, width: 320, height: 100, fill: "#00ff00" })))));
}
async function checkFiber() {
  const { Three } = await import("../dist/three/fiber.js");
  const { useFrame } = await import("@react-three/fiber");
  const selected = [], moves = [], wheels = [];
  let frames = 0;
  function Model() {
    const [clicked, setClicked] = useState(false);
    useFrame(() => frames++);
    return h(Fragment, null,
      h("ambientLight", { intensity: .35 }),
      h("directionalLight", { position: [0, 0, 3], intensity: 1.4 }),
      h("mesh", null,
        h("planeGeometry", { args: [3.2, 2] }),
        h("meshStandardMaterial", { roughness: .7 }, h("surfaceTexture", { args: [1], attach: "map" }))),
      h("mesh", {
        position: [0, 0, 1],
        onPointerMove: e => moves.push(e.point.x),
        onWheel: e => wheels.push(e.deltaY),
        onClick: event => {
          selected.push(event.distance);
          setClicked(true);
        },
      }, h("boxGeometry"), h("meshBasicMaterial", { color: clicked ? 0x6688ff : 0xff8833 })));
  }
  const surfaces = h(Surface, { slot: 1, width: 320, height: 200 },
    h(Rect, { width: 320, height: 100, fill: "#ff0000" }),
    h(Rect, { y: 100, width: 320, height: 100, fill: "#00ff00" }));
  session.render(h(Screen, null,
    h(Three, { x: 80, y: 30, width: 480, height: 300, camera, surfaces,
      onError: error => errors.push(error) }, h(Model))));
  const before = await read("fiber");
  assert.deepEqual(before(320, 180), [255, 136, 51]);
  const [r, g] = before(417, 138);
  const [r2, g2] = before(417, 222);
  assert.ok(r > g + 100 && g2 > r2 + 100, "lit plane samples both halves in order");
  click(320, 180, "wheel 1\n");
  const after = await read("fiber-click");
  assert.ok(moves.length > 0 && moves.every(Number.isFinite), "rays require viewport-local samples");
  assert.ok(wheels.length === 1 && wheels[0] > 0);
  assert.equal(selected.length, 1);
  assert.ok(Math.abs(selected[0] - 2.5) < .01, "Fiber ray hits the front face");
  assert.deepEqual(after(320, 180), [102, 136, 255]);
  const resting = frames;
  await sleep(200);
  assert.equal(frames, resting, "the director sleeps after a state change");
  console.log("Fiber JSX, mapped PBR, occlusion, click and idle checks passed");
}
try {
  const socket = join(folder, `proscenium-${child.pid}.sock`);
  for (let i = 0; i < 300 && !existsSync(socket) && child.exitCode == null; i++) await sleep(20);
  assert.ok(existsSync(socket), logs.slice(-1000));
  session = new Session({ socket, onError: e => errors.push(e), onRejected: e => errors.push(e) });
  session.start();
  for (let i = 0; i < 150 && !session.store.outputs().length; i++) await sleep(20);
  if (!session.store.hasFeature("gpu-v1")) {
    show();
    assert.deepEqual((await read("fallback"))(40, 50), [255, 0, 255]);
    console.log("GLES 2 fallback passed");
  } else {
    await renderer.init();
    renderer.render(scene, camera);
    show();
    const box = await read("box");
    assert.deepEqual(box(320, 180), [102, 153, 255]);
    assert.deepEqual(box(120, 120), [17, 17, 34]);
    click(320, 180);
    click(120, 120);
    await sleep(50);
    assert.deepEqual(hits, [42, "below"]);
    show(undefined, false);
    await sleep(100);
    click(320, 180);
    await sleep(50);
    assert.equal(hits.at(-1), "below");
    show();
    await sleep(100);
    click(320, 180);
    await sleep(50);
    assert.equal(hits.at(-1), 42, "re-enable input without changing pixels");
    const pass = frame.passes[0];
    ref.current.submit({ passes: [{ ...pass, draws: pass.draws.map(draw =>
      ({ ...draw, fragment: "#version 300 es\ninvalid shader" })) }] });
    for (let i = 0; i < 100 && !errors.length; i++) await sleep(20);
    assert.equal(errors.length, 1);
    assert.ok(errors.shift().message.length);
    click(320, 180);
    await sleep(60);
    assert.equal(hits.at(-1), "below", "an invisible failed draw cannot intercept input");
    show(undefined, false);
    await sleep(60);
    show();
    await sleep(60);
    click(320, 180);
    await sleep(50);
    assert.equal(hits.at(-1), "below", "an input-only edit cannot revive a failed draw");
    mesh.rotation.set(.3, .48, 0);
    renderer.render(scene, camera);
    ref.current.submit(frame);
    assert.deepEqual((await read("turned"))(320, 180), [102, 153, 255]);
    mesh.geometry = new PlaneGeometry(3.2, 2);
    mesh.rotation.set(0, 0, 0);
    mesh.material = new MeshBasicMaterial({ map: new SurfaceTexture(1) });
    renderer.render(scene, camera);
    show();
    const mapped = await read("surface");
    assert.deepEqual(mapped(320, 140), [255, 0, 0]);
    assert.deepEqual(mapped(320, 220), [0, 255, 0]);
    click(320, 140);
    await sleep(50);
    const [x,y] = hits.at(-1);
    assert.ok(Math.abs(x - 160) < 2 && Math.abs(y - 50) < 2);
    show("#ffff00");
    assert.deepEqual((await read("changed"))(320, 140), [255, 255, 0]);
    console.log("Three.js box, reuse, surface mapping, input and redraw passed");
    mesh.material.transparent = true;
    mesh.material.needsUpdate = true;
    renderer.render(scene, camera);
    show("#ff000080");
    const edge = (await read("surface-alpha"))(320, 140);
    assert.ok(Math.abs(edge[0] - 136) <= 2, "a translucent texture is premultiplied only once");
    await renderer.dispose();
    await checkFiber();
  }
  session.render(null);
  await sleep(100);
  assert.deepEqual(errors, []);
} finally {
  session?.stop();
  if (child.exitCode == null) child.kill("SIGTERM");
  const [code] = await exited;
  if (process.env.GPU_TEST_DIR) writeFileSync(join(process.env.GPU_TEST_DIR, "compositor.log"), logs);
  rmSync(folder, { recursive: true, force: true });
  if (code || logs.includes("[ERROR]")) console.error(logs.slice(-1300));
  assert.equal(code, 0);
}
assert.doesNotMatch(logs, /\[ERROR\]/);
assert.match(logs, /check: .*: 0 of [1-9]\d* frames differed/);
