import assert from "node:assert/strict";
import test from "node:test";
import { Session } from "../dist/session.js";
import { displayP3, elevation, lens, linearGradient, material, meshGradient,
  mixColor, oklab, oklch, radialGradient, reflection, spillLight, toneMap } from "../dist/index.js";

function close(actual, expected, epsilon = .0001) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < epsilon, String(actual)));
}

test("D65 primary, neutral and transfer curve references, gamut and HDR shoulder", () => {
  close(oklab(.62795536, .22486306, .12584630), [1, 0, 0, 1]);
  close(oklch(.62795536, .25768331, 29.23389, .46), [1, 0, 0, .46]);
  close(displayP3(.4, .4, .4, .7), [.4, .4, .4, .7]);
  const mapped = displayP3(1, 0, 0);
  assert.ok(mapped.every(x => x >= 0 && x <= 1));
  assert.ok(mapped[0] > .999 && mapped[1] > .1, "chroma compression preserves lightness");
  close(toneMap(.5, .5, .5), [.735357, .735357, .735357, 1]);
  assert.ok(toneMap(1, 0, 0)[0] < toneMap(2, 0, 0)[0]);
  assert.ok(toneMap(10, 0, 0)[0] < 1);
  assert.throws(() => oklch(.7, NaN, 64), /finite/);
});

test("color space controls the midpoint, transparent stops do not add dark fringes", () => {
  for (const [space, half] of [["srgb", .5], ["linear-srgb", .735357], ["oklab", .388573], ["oklch", .388573]]) {
    close(mixColor("#000", "#fff", .5, space), [half, half, half, 1]);
    close(mixColor("#0f00", "#fff", .25, space), [1, 1, 1, .25]);
    close(mixColor("#0f00", "#f000", .25, space), [0, 0, 0, 0]);
  }
  close(mixColor(oklch(.65, .08, 175), oklch(.65, .08, -175), .5, "oklch"), oklch(.65, .08, 180));
});

test("gradient topology shares programs and leaves color, position and orientation animatable", () => {
  const base = linearGradient(["#000", "#fff"]);
  const angle = linearGradient([{ offset: .2, color: "white" }, "black"], { angle: 90, dither: false });
  assert.equal(angle.shader, base.shader);
  assert.deepEqual(angle.uniforms.offsets0, [.2, 1, 0, 0]);
  assert.equal(angle.uniforms.angle, Math.PI / 2);
  assert.equal(angle.uniforms.grain, 0);
  assert.equal(base.uniforms.grain, 1);
  assert.notEqual(angle.shader, radialGradient(["white", "black"]).shader);
  const mesh = meshGradient([["#fff", "#fcc"], ["#123", "#fff"]]);
  assert.deepEqual(mesh.uniforms.stop0, mesh.uniforms.stop3);
  assert.throws(() => meshGradient([["#123"], ["#123", "#456"]]), RangeError);
  assert.throws(() => radialGradient(["white", "black"], { radii: [1, 0] }), RangeError);
  assert.throws(() => linearGradient(["#abc"]), RangeError);
  assert.throws(() => linearGradient([{ color: "white", offset: .75 }, { color: "black", offset: .2 }]), RangeError);
});

test("materials subscribe only to inputs they need and effects retain usable zero states", () => {
  assert.equal(material("paper").shader.op.reads.backdrop, undefined);
  assert.equal(material("metal").shader.op.reads.pointer, false);
  assert.equal(material("glass").shader.op.reads.backdrop.blur, "blur");
  assert.equal(material("acrylic", { pointer: true }).shader.op.reads.pointer, true);
  assert.equal(material("glass", { opacity: .4, tint: [0, 0, 0, .5] }).uniforms.tint[3], .2);
  assert.ok(elevation(0).every(s => s.uniforms.color[3] === 0));
  assert.equal(spillLight(0).uniforms.strength, 0);
  assert.equal(reflection(0).opacity, 0);
  assert.equal(lens().shader.op.gate.uniform, "blur");
  assert.throws(() => lens({ blur: -1 }), RangeError);
});

test("only the needed geometry and snap declarations cross the socket, including on replay", () => {
  const session = new Session({ socket: "/nonexistent" });
  const welcome = { type: "welcome", protocol: 3, instance: "1", display: "wayland-1", outputs: [],
    cameras: [], focus: [], shares: [], modifiers: [], windows: [] };
  const { shader } = material("glass");
  const binding = { id: "panel", axis: "x", distance: 300 };
  const snap = { points: [0, .38, 1], projection: 0 };
  const ops = [shader.op, { op: "set", id: 8, props: { interaction: { ...binding, snap }, handlers: ["down", "snap"] } }];
  try {
    for (const features of [["box-geometry", "interactions", "progress-snap"], ["interactions"], [],
      ["box-geometry", "interactions", "progress-snap"]]) {
      session.store.apply({ ...welcome, features });
      const [def, move] = session.supported(ops);
      assert.equal(def.source.includes("#ifndef STAGE_BOX_GLSL"), !features.includes("box-geometry"));
      assert.ok(def.source.includes("vec4 paint("));
      assert.deepEqual(move.props.handlers, features.includes("progress-snap") ? ["down", "snap"] : ["down"]);
      assert.deepEqual(move.props.interaction, features.includes("progress-snap")
        ? { ...binding, snap } : features.includes("interactions") ? binding : undefined);
    }
    assert.ok(shader.op.source.includes("#ifndef STAGE_BOX_GLSL"));
    assert.equal(ops[1].props.interaction.snap, snap);
  } finally {
    session.stop();
  }
});

test("velocity binding falls back to a stationary shader and survives a reconnect", () => {
  const session = new Session({ socket: "/nonexistent" });
  const welcome = { type: "welcome", protocol: 3, instance: "1", display: "wayland-1", outputs: [],
    cameras: [], focus: [], shares: [], modifiers: [], windows: [] };
  const { shader } = lens({ shutter: 1 / 120 });
  session.store.apply(welcome);
  const [old] = session.supported([shader.op]);
  assert.deepEqual(old.reads, {});
  assert.equal(old.uniforms.movement, 4);
  session.store.apply({ ...welcome, features: ["effect-velocity"] });
  assert.equal(session.supported([shader.op])[0].reads.velocity, "movement");
  session.stop();
});
