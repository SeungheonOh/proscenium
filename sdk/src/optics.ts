import { scale, type Transform } from "./transform.js";
import { BOX_GLSL, effectShader, type Shading } from "./shader.js";

export interface LensOptions {
  /** Defocus radius in local pixels. */
  blur?: number;
  /** Exposure time in seconds, e.g. 1/120. Zero disables motion sampling. */
  shutter?: number;
  /** Cap the motion path in local pixels. Defaults to 24. */
  maxTravel?: number;
  /** Room around the content for existing shadows. */
  margin?: number;
  id?: string;
}

// Pair opposite taps so the centroid never moves. The golden-angle spiral
// samples a disk at rest and collapses to a line for motion alone.
function lensShader(moving: boolean) {
  return effectShader({
    uniforms: { blur: 1, margin: 1, ...moving ? { shutter: 1, travel: 1, movement: 4 } : {} },
    reads: moving ? { velocity: "movement" } : {},
    gate: moving ? ["blur", { uniform: "movement", component: 2 }] : "blur",
    extent: { uniforms: { margin: 1, blur: 1, ...moving ? { travel: .5 } : {} }, pixel: 1 },
    source: `
vec4 effect(vec2 p) {
  vec2 path = ${moving ? "movement.xy * min(max(0., shutter), max(0., travel) / max(.0001, movement.z))" : "vec2(0.)"};
  float r = max(0., blur);
  float span = max(length(path), 2. * r) / pixel;
  if (span < .25) return content(p);
  vec4 sum = content(p);
  vec2 direction = vec2(1., 0.);
  for (int i = 0; i < 12; i++) {
    float u = (float(i) + .5) / 12.;
    vec2 offset = path * (.5 * u) + direction * (r * sqrt(u));
    sum += content(p - offset) + content(p + offset);
    direction = mat2(-.73736888, .67549029, -.67549029, -.73736888) * direction;
  }
  return sum / 25.;
}`,
  });
}
const focus = lensShader(false), tracking = lensShader(true);

/** Focus and motion blur on a sized subtree. Both gates are closed at rest in focus. */
export function lens({ blur = 0, shutter = 0, maxTravel = 24, margin = 0, id = "lens" }: LensOptions = {}): Shading {
  if (![blur, shutter, maxTravel, margin].every(x => Number.isFinite(x) && x >= 0)) {
    throw new RangeError("Lens parameters must be finite and nonnegative");
  }
  const moving = shutter > 0 && maxTravel > 0;
  return {
    id, shader: moving ? tracking : focus,
    uniforms: { blur, margin, ...moving ? { shutter, travel: maxTravel } : {} },
  };
}

// Sample inside the content rather than smearing one clamped edge texel.
// As the source changes the effect's non-local damage covers its entire halo.
const spill = effectShader({
  uniforms: { reach: 1, strength: 1 }, gate: "strength", extent: { uniforms: { reach: 1 } },
  source: `${BOX_GLSL}
vec4 effect(vec2 p) {
  vec4 base = content(p);
  float r = max(reach, .001);
  float d = stage_box_distance(p - size * .5, size * .5, radius);
  if (d < -pixel || d >= r || base.a >= 1.) return base;
  vec2 inset = min(size * .45, vec2(max(radius * .48, r * .45)));
  vec2 q = clamp(p, inset, size - inset);
  vec4 sum = vec4(0.);
  vec2 step_v = vec2(.82, 0.);
  for (int i = 0; i < 12; i++) {
    sum += content(q + step_v * inset);
    step_v = mat2(.8660254, .5, -.5, .8660254) * step_v;
  }
  float fade = 1. - clamp(d / r, 0., 1.);
  return base + sum * ((1. - base.a) * fade * fade * clamp(strength, 0., 1.) / 12.);
}`,
});

/** Spill colored light from an image, live window or subtree onto its surroundings. */
export function spillLight(reach: number, strength = .6): Shading {
  if (!Number.isFinite(reach) || reach < 0 || !(strength >= 0 && strength <= 1)) {
    throw new RangeError("Expected nonnegative reach and strength in 0..1");
  }
  return { id: "spill", shader: spill, uniforms: { reach, strength: reach ? strength : 0 } };
}

const reflected = effectShader({
  uniforms: { softness: 1 },
  source: `
vec4 effect(vec2 p) {
  float y = clamp(1. - p.y / max(size.y, .001), 0., 1.);
  vec2 q = p;
  vec4 sum = content(q);
  vec2 offset = vec2(y * softness, 0.);
  for (int i = 0; i < 8; i++) {
    sum += content(q + offset);
    offset = mat2(.70710678, .70710678, -.70710678, .70710678) * offset;
  }
  return sum * ((1. - y) * (1. - y) / 9.);
}`,
});

/**
 * Spread on a Mirror positioned below a window. Flip the plane before
 * rendering so a partially offscreen reflection samples the visible edge.
 */
export function reflection(strength = .32, softness = 6): {
  transform: Transform; opacity: number; shaders: Shading[];
} {
  if (!Number.isFinite(softness) || softness < 0 || !(strength >= 0 && strength <= 1)) {
    throw new RangeError("Expected strength in 0..1 and nonnegative softness");
  }
  return { transform: scale(1, -1), opacity: strength,
    shaders: [{ id: "reflection", shader: reflected, uniforms: { softness } }] };
}
