import assert from "node:assert/strict";
import test from "node:test";
import { TextMetrics } from "../dist/layout.js";
import { normalizeProps, spanAttributes, wireTextProps } from "../dist/props.js";

test("text, selection and measurement share canonical shaping settings", () => {
  const style = { size: 20, axes: { wght: 550, wdth: 91.5 }, opticalSize: "auto",
    features: { tnum: true, liga: false, ss01: 2 }, letterSpacing: -0.25 };
  const shaping = { text: "office", fontSize: 20, fontVariations: "wdth=91.5,wght=550",
    opticalSize: 0, fontFeatures: "liga=0,ss01=2,tnum=1", letterSpacing: -0.25 };
  const { wire } = normalizeProps("text", {
    ...style, children: "office", hinting: "slight", contrast: 1.1, subpixel: true,
  });
  assert.deepEqual(wire, { ...shaping, hinting: "slight", contrast: 1.1, subpixel: true });
  assert.deepEqual(wireTextProps("office", style, 200), { ...shaping, width: 200 });

  const metrics = new TextMetrics();
  metrics.measure(wire);
  metrics.measure({ ...wire, contrast: 1, hinting: "none" });
  assert.deepEqual(metrics.takePending(), [{ key: 1, props: shaping }]);
  for (const key of ["opticalSize", "fontVariations", "fontFeatures", "letterSpacing"]) {
    metrics.measure({ ...wire, [key]: undefined });
  }
  assert.equal(metrics.takePending().length, 4, "each changed shaping setting needs new metrics");
});

test("inline Text sizes update the optical axis and inherit other axes", () => {
  const outer = { size: 20, weight: 500, italic: false, variations: "wdth=90", opticalSize: 0 };
  const [attrs, inner] = spanAttributes({ size: 12, features: { tnum: true }, letterSpacing: .5 }, outer);
  assert.match(attrs, /font="12px @wdth=90,opsz=9"/);
  assert.match(attrs, /font_features="tnum=1"/);
  assert.match(attrs, /letter_spacing="512"/);
  const [custom] = spanAttributes({ axes: { wght: 540 }, opticalSize: 11 }, inner);
  assert.match(custom, /font="12px @wght=540,opsz=11"/);
  assert.throws(() => normalizeProps("text", { axes: { "wdth,opsz": 90 } }), /OpenType tag/);
  assert.throws(() => normalizeProps("text", { features: { liga: 1.25 } }), /OpenType tag/);
});
