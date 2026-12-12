import { ENCODE_SRGB, FROM_LAB } from "./color-shader.js";
import type { Color } from "./color.js";
import { components, type ColorSpace } from "./color-space.js";
import { BOX_GLSL, paintShader, type Shader, type Shading, type UniformValue } from "./shader.js";

export type GradientStop = Color | { offset: number; color: Color };
export interface GradientOptions {
  /** Stable use id. Give multiple paints on one node distinct ids. */
  id?: string;
  /** Defaults to OKLab. */
  space?: ColorSpace;
  /** One code value of screen-stable dither by default. */
  dither?: boolean;
}
export interface LinearOptions extends GradientOptions {
  /** Degrees clockwise from left to right. */
  angle?: number;
}
export interface RadialOptions extends GradientOptions {
  /** Center and radii as fractions of the box, both default to [0.5, 0.5]. */
  center?: readonly [number, number];
  radii?: readonly [number, number];
}

// Evaluate only the final color in display space. In particular, converting
// both stops to sRGB before mixing would put the dark band back in a ramp.
function interpolation(space: ColorSpace) {
  const polar = space === "oklch";
  const lab = polar || space === "oklab";
  return `${space !== "srgb" ? ENCODE_SRGB : ""}${lab ? FROM_LAB : ""}
vec4 interpolate(vec4 a, vec4 b, float t) {
  float alpha = mix(a.a, b.a, t);
  float k = t * b.a / max(alpha, .000001);
  ${polar ? `if (a.y < 1.e-6) a.z = b.z;
  if (b.y < 1.e-6) b.z = a.z;
  b.z = a.z + mod(b.z - a.z + 3.14159265, 6.28318531) - 3.14159265;` : ""}
  return vec4(mix(a.rgb, b.rgb, k), alpha);
}
vec3 display_rgb(vec3 c) {
  ${polar ? "c.yz = c.y * vec2(cos(c.z), sin(c.z));" : ""}
  ${lab ? "c = map_lab(c);" : ""}
  return ${space === "srgb" ? "c" : "encode_srgb(c)"};
}`;
}

type Shape = "linear" | "radial" | "mesh";
const programs = new Map<string, Shader>();

// Only topology and color space affect source. Uniforms hold every position,
// angle and color, including for animated gradients. No program per palette.
function program(shape: Shape, space: ColorSpace, count: number, columns: number) {
  const key = [shape, space, count, columns].join("/");
  const cached = programs.get(key);
  if (cached) return cached;
  const uniforms: Record<string, 1 | 2 | 4> = { grain: 1, strength: 1 };
  for (let i = 0; i < count; i++) uniforms["stop" + i] = 4;
  let ramp: string;
  if (shape === "mesh") {
    const rows = count / columns;
    function row(y: number) {
      const stops = Array.from({ length: columns }, (_, x) => "stop" + (y * columns + x));
      return across(stops, "x");
    }
    const lines = Array.from({ length: rows }, (_, i) => `vec4 r${i} = ${row(i)};`);
    ramp = `${lines.join("\n  ")}
  return ${across(lines.map((_, i) => "r" + i), "y")};`;
  } else {
    if (shape === "linear") {
      uniforms.angle = 1;
      ramp = `vec2 dir = vec2(cos(angle), sin(angle)) * size;
  float t = .5 + dot(uv - .5, dir) / max(dot(abs(dir), vec2(1.)), 1.e-6);`;
    } else {
      uniforms.center = uniforms.radii = 2;
      ramp = "float t = length((uv - center) / max(radii, vec2(1.e-6)));";
    }
    for (let i = 0; i < Math.ceil(count / 4); i++) uniforms["offsets" + i] = 4;
    const pos = (i: number) => "offsets" + Math.floor(i / 4) + "." + "xyzw"[i % 4];
    for (let i = 1; i < count; i++) {
      const a = pos(i - 1), b = pos(i);
      ramp += `
  if (t < ${b}) return interpolate(stop${i - 1}, stop${i}, clamp((t-${a}) / max(${b}-${a}, 1.e-6), 0., 1.));`;
    }
    ramp += "\n  return stop" + (count - 1) + ";";
  }
  const shader = paintShader({
    uniforms, extent: { pixel: 1 }, gate: "strength",
    source: `${BOX_GLSL}
${interpolation(space)}
vec4 ramp(vec2 uv) {
  ${ramp}
}
vec4 paint(vec2 p) {
  vec4 c = ramp(clamp(p / max(size, vec2(.0001)), 0., 1.));
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec3 rgb = display_rgb(c.rgb) + (noise - .5) * grain / 255.;
  float mask = stage_box_coverage(p - size * .5, size * .5, radius, pixel);
  return vec4(clamp(rgb, 0., 1.), 1.) * (mask * clamp(c.a * strength, 0., 1.));
}`,
  });
  programs.set(key, shader);
  return shader;
}

// Tensor product of two or three smooth spans, passing through each mesh color.
function across(colors: string[], axis: string): string {
  const t = "uv." + axis;
  if (colors.length === 2) return `interpolate(${colors[0]}, ${colors[1]}, smoothstep(0., 1., ${t}))`;
  return `interpolate(interpolate(${colors[0]}, ${colors[1]}, smoothstep(0., .5, ${t})),
    ${colors[2]}, smoothstep(.5, 1., ${t}))`;
}

function gradient(shape: Shape, stops: readonly GradientStop[], options: GradientOptions,
                  uniforms: Record<string, UniformValue>, columns = 0): Shading {
  const { id = "gradient", space = "oklab", dither = true } = options;
  if (!columns && (stops.length < 2 || stops.length > 8)) {
    throw new RangeError("A gradient takes 2 to 8 stops");
  }
  const positions = [0, 0, 0, 0, 0, 0, 0, 0];
  stops.forEach((stop, i) => {
    const explicit = typeof stop === "object" && "offset" in stop;
    const offset = explicit ? stop.offset : i / (stops.length - 1);
    if (!(offset >= (positions[i - 1] ?? 0) && offset <= 1)) {
      throw new RangeError("Gradient offsets must be ordered in 0..1");
    }
    positions[i] = offset;
    uniforms["stop" + i] = components(explicit ? stop.color : stop, space);
  });
  if (!columns) {
    uniforms.offsets0 = [positions[0], positions[1], positions[2], positions[3]];
    if (stops.length > 4) uniforms.offsets1 = [positions[4], positions[5], positions[6], positions[7]];
  }
  uniforms.strength = 1;
  uniforms.grain = dither ? 1 : 0;
  return { id, shader: program(shape, space, stops.length, columns), uniforms };
}

export function linearGradient(stops: readonly GradientStop[], options: LinearOptions = {}): Shading {
  const angle = (options.angle ?? 0) * Math.PI / 180;
  if (!Number.isFinite(angle)) throw new RangeError("Gradient angle must be finite");
  return gradient("linear", stops, options, { angle });
}

export function radialGradient(stops: readonly GradientStop[], options: RadialOptions = {}): Shading {
  const { center = [0.5, 0.5], radii = [0.5, 0.5] } = options;
  if (!center.every(Number.isFinite) || !radii.every(x => Number.isFinite(x) && x > 0)) {
    throw new RangeError("Expected a finite center and positive radii");
  }
  return gradient("radial", stops, options, { center, radii });
}

/** A rectangular mesh with 2 or 3 rows and 2 or 3 columns, in reading order. */
export function meshGradient(rows: readonly (readonly Color[])[], options: GradientOptions = {}): Shading {
  const columns = rows[0]?.length ?? 0;
  if (rows.length < 2 || rows.length > 3 || columns < 2 || columns > 3 || rows.some(r => r.length !== columns)) {
    throw new RangeError("Expected a uniform 2 or 3 by 2 or 3 color mesh");
  }
  return gradient("mesh", rows.flat(), options, {}, columns);
}
