// Shaders: everything a node looks like beyond its own content.
//
// A shader is GLSL the compositor builds once, defined by id; nodes then use it
// in their `shaders`, with uniforms that animate like any prop. A paint draws
// over the node's box, under or over its content; a filter recolors the node's
// own pixels as they are drawn; an effect draws the node through a shader that
// reads it. Fills, borders, shadows, backdrop blur, dimming and the background
// grid are shaders of this module. See docs/SHADERS.md.

import { type Color, toWireColor } from "./color.js";
import { type Motion, wireMotion } from "./motion.js";
import { contentId, type Op, type WireProps, type WireShader, type WireValue } from "./protocol.js";

/** Left, top, right and bottom. */
export type Sides = readonly [number, number, number, number];

/** A float, vec2 or vec4 uniform; a color is a vec4 of straight (not premultiplied) RGBA. */
export type UniformValue = number | readonly [number, number]
  | readonly [number, number, number, number] | Color;

/** A uniform's component: its name for the first, or the uniform and which. */
export type UniformComponent = string | { uniform: string; component?: number };

/**
 * Four distances, one per side, linear in what a shader shows: `pad` local
 * units, `pixel` output pixels, `radius` times the node's corner radius, and
 * each uniform component's value, first raised to its `floor`, times its
 * coefficients (a number for every side, four sides, or a row of sides per
 * component). The compositor evaluates it every frame from the values on
 * screen, so what it bounds stays exactly as tight as the shader as it animates.
 */
export interface BoundForm {
  pad?: number | Sides;
  pixel?: number | Sides;
  radius?: number | Sides;
  uniforms?: Record<string, number | Sides | readonly Sides[]>;
  floor?: Record<string, number>;
}

/** A form, or up to four of them standing for the largest, side by side. */
export type Bound = BoundForm | readonly BoundForm[];

/** The node's box inset by `inset`, while every component of `when` is at least 1 (opaque) or at most 0 (hole). */
export interface Region {
  inset?: Bound;
  when?: UniformComponent | readonly UniformComponent[];
}

interface Definition {
  /** GLSL ES 1.0, the stage's entry point and what it needs. */
  source: string;
  /** Uniforms by name and number of values (1, 2 or 4), in declaration order. */
  uniforms?: Record<string, 1 | 2 | 4>;
  /**
   * Components of which at least one must be above zero for the shader to show
   * anything; while none is, it is skipped and costs nothing.
   */
  gate?: UniformComponent | readonly UniformComponent[];
}

/**
 * A paint defines `vec4 paint(vec2 position)`, the premultiplied color at a
 * point in the node's local units, drawn over its box grown by `extent`. It
 * reads `size` (the box), `radius` (its corner radius), `pixel` (local units per
 * output pixel), its uniforms, and what `reads` asks for. Drawn with every
 * uniform at zero, it should show nothing: that is where a paint added to a
 * shown node fades in from, and where a removed one fades out to.
 */
export interface PaintDefinition extends Definition {
  reads?: {
    /** `time`, the seconds its clock has run; while it runs the output repaints every frame. */
    time?: boolean;
    /** `pointer`, in local units; the output repaints it as the pointer moves. */
    pointer?: boolean;
    /** `to_output(p)`, `from_output(p)` and `output_size`: where the node lies on its output. */
    output?: boolean;
    /** `backdrop(position)`: what is drawn behind, blurred by the `blur` uniform's local units. */
    backdrop?: boolean | { blur: string };
  };
  /** How far it draws beyond the box. Pixels outside it are never shaded. */
  extent?: Bound;
  /** Where it is fully opaque, so what it hides is never drawn. */
  opaque?: Region;
  /** Where it draws nothing: a border is drawn, and repaints, as a ring. */
  hole?: Region;
}

/**
 * A filter defines `vec4 filter(vec4 color, vec2 position)`: the node's own
 * premultiplied color at a point, as its window, page, image or text draws it,
 * to what it shows instead. It reads `size`, `radius`, `pixel`, its uniforms,
 * and `time` and `pointer` when it asks.
 */
export interface FilterDefinition extends Definition {
  reads?: { time?: boolean; pointer?: boolean; output?: boolean };
  /** Opaque pixels stay opaque through it, always or while `when` holds. */
  opaque?: true | { when?: UniformComponent | readonly UniformComponent[] };
}

/**
 * An effect defines `vec4 effect(vec2 position)`, drawing the node and its
 * children, rendered offscreen first, with `content(position)`; with
 * `backdrop`, `backdrop(position)` is what is behind it. It reads `size`,
 * `radius`, `pixel`, its uniforms, and `time` and `pointer` when it asks.
 */
export interface EffectDefinition extends Definition {
  reads?: {
    time?: boolean;
    pointer?: boolean;
    /** `to_output(p)`, `from_output(p)` and `output_size`: where the node lies on its output. */
    output?: boolean;
    backdrop?: boolean;
    /** Overwrite this vec4 with the box center's local velocity (x, y, speed, sample seconds).
     * Without "effect-velocity" its declared value is used instead. */
    velocity?: string;
    /** It reads `content` only at its own position, so changes repaint only where they are. */
    local?: boolean;
  };
  /** Room around the box it draws into, e.g. for a glow or a ripple. */
  extent?: Bound;
}

export type ShaderStage = WireShader["stage"];

export interface Shader<Stage extends ShaderStage = ShaderStage> {
  /** Derived from the definition: equal definitions share one program. */
  readonly id: string;
  readonly stage: Stage;
  /** The commit op defining it. */
  readonly op: WireShader;
}

/** A node's use of a shader, in its `shaders`. */
export interface Shading {
  /**
   * Names the use on its node: across renders and remounts its values animate
   * on from there. The decoration props use "box", "shadow", "blur", "dim" and
   * "plane".
   */
  id: string;
  shader: Shader;
  /** Values by name; uniforms left out are 0. */
  uniforms?: Record<string, UniformValue>;
  /** A paint's place: under the node's content (the default) or over it; either way under its children. */
  layer?: "under" | "over";
  /** A paint's or effect's: the node's box, or the whole output, positions then in output pixels. */
  area?: "box" | "output";
  /** Whether its clock runs, for a shader reading `time`; stopped, `time` holds. */
  time?: boolean;
  /** How its uniforms animate: one motion, or motions by uniform and a `default`. */
  transition?: Motion | ({ default?: Motion } & { [uniform: string]: Motion | undefined });
}

function wireComponent(component: UniformComponent): WireProps {
  return typeof component === "string" ? { uniform: component } : { ...component };
}

function wireComponents(value: UniformComponent | readonly UniformComponent[]): WireValue {
  return Array.isArray(value)
    ? (value as readonly UniformComponent[]).map(wireComponent)
    : wireComponent(value as UniformComponent);
}

function copy(value: unknown): WireValue {
  return JSON.parse(JSON.stringify(value)) as WireValue;
}

function wireRegion(region: Region): WireProps {
  const out: WireProps = {};
  if (region.inset) out.inset = copy(region.inset);
  if (region.when !== undefined) out.when = wireComponents(region.when);
  return out;
}

const shaders = new Map<string, Shader>();

function define<Stage extends ShaderStage>(stage: Stage, definition: PaintDefinition | FilterDefinition
  | EffectDefinition): Shader<Stage> {
  const body: Omit<WireShader, "op" | "id"> = {
    stage, source: definition.source, uniforms: { ...definition.uniforms },
  };
  if (definition.reads) body.reads = structuredClone(definition.reads);
  if (definition.gate !== undefined) body.gate = wireComponents(definition.gate);
  if ("extent" in definition && definition.extent) body.extent = copy(definition.extent);
  if ("hole" in definition && definition.hole) body.hole = wireRegion(definition.hole);
  const opaque = (definition as { opaque?: true | Region }).opaque;
  if (opaque) body.opaque = opaque === true ? {} : wireRegion(opaque);
  const content = JSON.stringify(body);
  const id = `s${contentId(content)}${content.length.toString(36)}`;
  const known = shaders.get(id);
  if (known) return known as Shader<Stage>;
  const shader: Shader<Stage> = Object.freeze({ id, stage, op: { op: "shader" as const, id, ...body } });
  shaders.set(id, shader);
  return shader;
}

/** A paint: drawn over a node's box, under or over its content. */
export function paintShader(definition: PaintDefinition): Shader<"paint"> {
  return define("paint", definition);
}

/** A filter: recolors a node's own pixels as they are drawn. A node takes one. */
export function filterShader(definition: FilterDefinition): Shader<"filter"> {
  return define("filter", definition);
}

/** An effect: draws a node and its children through a shader reading them. A node takes one. */
export function effectShader(definition: EffectDefinition): Shader<"effect"> {
  return define("effect", definition);
}

/**
 * Ops defining the shaders OPS use that the compositor has not been sent yet,
 * by SENT, to go first in their commit.
 */
export function shaderOps(ops: readonly Op[], sent: Set<string>): Op[] {
  const defines: Op[] = [];
  for (const op of ops) {
    if ((op.op !== "create" && op.op !== "set") || !Array.isArray(op.props.shaders)) continue;
    for (const shading of op.props.shaders as WireProps[]) {
      const id = shading.shader as string;
      if (sent.has(id)) continue;
      const shader = shaders.get(id);
      if (!shader) continue;
      sent.add(id);
      defines.push(shader.op);
    }
  }
  return defines;
}

/** Adapt a definition only when sending it. A replay to an older compositor
 * still needs the original helper code and the velocity uniform's zero value. */
export function supportedShader(op: WireShader, boxGeometry: boolean, velocity: boolean): WireShader {
  if (boxGeometry && op.source.startsWith(BOX_GLSL))
    op = { ...op, source: op.source.slice(BOX_GLSL.length) };
  if (!velocity && op.reads?.velocity) {
    const { velocity: _, ...reads } = op.reads;
    op = { ...op, reads };
  }
  return op;
}

/** A uniform's wire value: a color (a string, or three numbers) becomes a vec4. */
export function wireUniform(value: UniformValue): WireValue {
  return typeof value === "number" ? value
    : typeof value === "string" || value.length === 3 ? toWireColor(value as Color)
    : [...(value as readonly number[])];
}

export function wireUniforms(uniforms: Record<string, UniformValue>): WireProps {
  const out: WireProps = {};
  for (const name of Object.keys(uniforms)) out[name] = wireUniform(uniforms[name]!);
  return out;
}

/** A use's transition on the wire: one motion, or motions by uniform. */
function wireShadingMotion(motion: Shading["transition"]): WireValue | undefined {
  if (!motion) return undefined;
  if ("type" in motion) return wireMotion(motion as Motion);
  const out: WireProps = {};
  for (const [name, part] of Object.entries(motion)) if (part) out[name] = wireMotion(part);
  return Object.keys(out).length ? out : undefined;
}

/** The wire form of SHADING, moving with MOTION unless it has its own transition. */
export function wireShading(shading: Shading, motion?: Motion): WireProps {
  const out: WireProps = { id: shading.id, shader: shading.shader.id };
  if (shading.uniforms) out.uniforms = wireUniforms(shading.uniforms);
  if (shading.layer === "over") out.layer = "over";
  if (shading.area === "output") out.area = "output";
  if (shading.time === false) out.time = false;
  const transition = wireShadingMotion(shading.transition ?? motion);
  if (transition) out.transition = transition;
  return out;
}

/* The standard library. */

/** The compositor supplies these helpers. Keep older protocol v3 hosts working
 * with the same shape and their original scalar pixel size. */
export const BOX_GLSL = `
#ifndef STAGE_BOX_GLSL
#define STAGE_BOX_GLSL
float stage_box_exponent(vec2 half_size, float corner) {
  float roundness = corner / max(min(half_size.x, half_size.y), 1e-6);
  return mix(2.8, 2.0, smoothstep(0.65, 1.0, roundness));
}
vec3 stage_box_edge(vec2 point, vec2 half_size, float corner) {
  float r = max(0.0, min(corner, min(half_size.x, half_size.y)));
  vec2 q = abs(point) - half_size + r;
  if (min(q.x, q.y) <= 0.0) {
    vec2 side = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    return vec3(sign(point) * side, max(q.x, q.y) - r);
  }
  float p = stage_box_exponent(half_size, r);
  vec2 terms = pow(q, vec2(p));
  float sum = max(terms.x + terms.y, 1e-20);
  float reach = pow(sum, 1.0 / p);
  vec2 gradient = sign(point) * (terms / sum) * (reach / q);
  return vec3(gradient, reach - r) / max(length(gradient), 1e-6);
}
float stage_box_distance(vec2 point, vec2 half_size, float corner) {
  return stage_box_edge(point, half_size, corner).z;
}
vec2 stage_box_layers(vec2 point, vec2 half_size, float corner, float stroke, float unit) {
  float width = max(unit, 1e-6);
  vec2 dist = half_size - abs(point);
  vec2 inset = vec2(0.0, max(0.0, stroke));
  vec2 xc = min(0.5 + (dist.x - inset) / width, 2.0 * (half_size.x - inset) / width);
  vec2 yc = min(0.5 + (dist.y - inset) / width, 2.0 * (half_size.y - inset) / width);
  vec2 coverage = clamp(xc, 0.0, 1.0) * clamp(yc, 0.0, 1.0);
  if (corner > 0.0 && max(dist.x, dist.y) < min(corner, min(half_size.x, half_size.y))) {
    float d = stage_box_distance(point, half_size, corner);
    coverage = min(coverage, max(0.5 - (d + inset) / width, 0.0));
  }
  return coverage;
}
float stage_box_coverage(vec2 point, vec2 half_size, float corner, float unit) {
  return stage_box_layers(point, half_size, corner, 0.0, unit).x;
}
#endif
`;

/*
 * Where the fill shows whole, which is also where a box without a fill draws
 * nothing: the inside of the border, inset from the box's corners by the most a
 * rounded corner (at least 0.29 of its radius) reaches into the inscribed
 * rectangle, and a pixel for the antialiased edge.
 */
const BOX_INSIDE: Bound = [
  { uniforms: { border: 1, outset: -1 }, pixel: 1 },
  { uniforms: { border: 0.7, outset: -0.7 }, radius: 0.3, pixel: 1 },
];

/**
 * A rounded box's fill and border, each a color or a two-stop linear gradient
 * at an angle in radians, 0 running left to right. The box is the node's grown
 * by `outset`, its corners too, and the border runs `border` wide along its
 * inside edge: a window's border lies outside its content with `outset` equal
 * to `border`.
 */
export const boxPaint = paintShader({
  uniforms: {
    fill: 4, fillEnd: 4, fillAngle: 1, border: 1, borderColor: 4, borderColorEnd: 4,
    borderAngle: 1, outset: 1,
  },
  extent: { uniforms: { outset: 1 }, pixel: 1 },
  opaque: { inset: BOX_INSIDE, when: [{ uniform: "fill", component: 3 }, { uniform: "fillEnd", component: 3 }] },
  hole: { inset: BOX_INSIDE, when: [{ uniform: "fill", component: 3 }, { uniform: "fillEnd", component: 3 }] },
  gate: [{ uniform: "fill", component: 3 }, { uniform: "fillEnd", component: 3 }, "border"],
  source: `${BOX_GLSL}
float box_gradient(vec2 point, vec2 half_size, float angle) {
  vec2 direction = vec2(cos(angle), sin(angle));
  float reach = abs(half_size.x * direction.x) + abs(half_size.y * direction.y);
  return clamp(0.5 + 0.5 * dot(point, direction) / max(reach, 1e-4), 0.0, 1.0);
}
vec4 box_paint(vec4 start, vec4 end, float angle, vec2 point, vec2 half_size) {
  vec4 color = vec4(start.rgb * start.a, start.a);
  if (end == start) return color;
  return mix(color, vec4(end.rgb * end.a, end.a), box_gradient(point, half_size, angle));
}
vec4 paint(vec2 position) {
  vec2 half_size = size * 0.5 + outset;
  vec2 point = position - size * 0.5;
  float corner = min(radius + outset, min(half_size.x, half_size.y));
  vec2 coverage = stage_box_layers(point, half_size, corner, border, pixel);
  float outer = coverage.x, inner = coverage.y;
  vec4 inside = inner > 0.0 ? box_paint(fill, fillEnd, fillAngle, point, half_size) : vec4(0.0);
  vec4 edge = outer > inner
    ? box_paint(borderColor, borderColorEnd, borderAngle, point, half_size) : vec4(0.0);
  return inside * inner + edge * (outer - inner);
}
`,
});

/**
 * A Gaussian shadow of the same continuous box, offset by `x`, `y` and grown
 * by `spread`. After Evan Wallace, "Fast Rounded Rectangle Shadows" (public
 * domain). Straight sides integrate analytically. Each corner uses six
 * Gaussian-weighted samples along the nearer side.
 */
export const boxShadow = paintShader({
  uniforms: { color: 4, blur: 1, spread: 1, x: 1, y: 1 },
  // Three standard deviations beyond the offset box, plus room for the sharp edge.
  extent: {
    uniforms: { blur: 1.5, spread: 1, x: [-1, 0, 1, 0], y: [0, -1, 0, 1] },
    floor: { blur: 0 },
    pixel: 1,
  },
  gate: { uniform: "color", component: 3 },
  source: `${BOX_GLSL}
vec2 shadow_erf(vec2 x) {
  vec2 s = sign(x);
  vec2 a = abs(x);
  x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
  x *= x;
  return s - s / (x * x);
}
float shadow_mass(float lo, float hi, float scale) {
  vec2 integral = shadow_erf(vec2(lo, hi) * scale);
  return 0.5 * (integral.y - integral.x);
}
float shadow_eval(vec2 point, vec2 hs, float sigma, float r) {
  float scale = 0.70710678 / sigma;
  vec2 inset = hs - abs(point);
  if (min(inset.x, inset.y) >= r + 3.0 * sigma) return 1.0;
  if (r <= 0.0 || max(inset.x, inset.y) >= r + 3.0 * sigma) {
    return shadow_mass(point.x - hs.x, point.x + hs.x, scale)
         * shadow_mass(point.y - hs.y, point.y + hs.y, scale);
  }
  // Integrate exactly across the nearest edge to keep even tight shadows smooth.
  if (inset.y < inset.x) {
    point = point.yx;
    hs = hs.yx;
  }
  float p = stage_box_exponent(hs, r);
  float row = max(-3.0 * sigma, point.y - hs.y);
  float end = min(3.0 * sigma, point.y + hs.y);
  if (end <= row) return 0.0;
  float stride = (end - row) / 6.0;
  float value = 0.0;
  for (int i = 0; i < 6; i++) {
    float dy = max(abs(point.y - (row + 0.5 * stride)) - hs.y + r, 0.0);
    float span = hs.x - r + r * pow(max(0.0, 1.0 - pow(dy / r, p)), 1.0 / p);
    value += shadow_mass(point.x - span, point.x + span, scale) * shadow_mass(row, row + stride, scale);
    row += stride;
  }
  return value;
}
vec4 paint(vec2 position) {
  vec2 hs = size * 0.5 + spread;
  if (min(hs.x, hs.y) <= 0.0) return vec4(0.0);
  vec2 point = position - size * 0.5 - vec2(x, y);
  float r = min(max(radius + spread, 0.0), min(hs.x, hs.y));
  vec4 tint = vec4(color.rgb * color.a, color.a);
  if (blur >= pixel) return tint * shadow_eval(point, hs, blur * 0.5, r);
  float sharp = stage_box_coverage(point, hs, r, pixel);
  if (blur <= 0.0) return tint * sharp;
  return tint * mix(sharp, shadow_eval(point, hs, pixel * 0.5, r), smoothstep(0.0, pixel, blur));
}
`,
});

/** Frosted glass: what is drawn behind the rounded box, blurred by `blur` local units with vibrancy and dither. */
export const backdropBlur = paintShader({
  uniforms: { blur: 1 },
  reads: { backdrop: { blur: "blur" } },
  gate: "blur",
  source: `${BOX_GLSL}
vec4 paint(vec2 position) {
  vec2 half_size = size * 0.5;
  float corner = min(radius, min(half_size.x, half_size.y));
  float coverage = stage_box_coverage(position - half_size, half_size, corner, pixel);
  vec3 col = backdrop(position).rgb;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 vibrant = clamp(mix(vec3(luma), col, 1.45), 0.0, 1.0);
  float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  return vec4(clamp(vibrant + dither, 0.0, 1.0), 1.0) * coverage;
}
`,
});

/** Darkens a node's content by `amount`, 0 to 1, e.g. an inactive window's. */
export const dimFilter = filterShader({
  uniforms: { amount: 1 },
  gate: "amount",
  opaque: true,
  source: `
vec4 filter(vec4 color, vec2 position) {
  return vec4(color.rgb * (1.0 - clamp(amount, 0.0, 1.0)), color.a);
}
`,
});

/**
 * A background's plane: `color` under a grid in `gridColor` of dots, or with
 * `lines` of lines, `spacing` units apart and `weight` output pixels thick,
 * which fades out where it would become a dense texture.
 */
export const planePaint = paintShader({
  uniforms: { color: 4, gridColor: 4, spacing: 1, weight: 1, lines: 1 },
  gate: [{ uniform: "color", component: 3 }, { uniform: "gridColor", component: 3 }],
  opaque: { when: { uniform: "color", component: 3 } },
  source: `
vec4 paint(vec2 position) {
  float gap = max(spacing, 1e-3);
  vec2 cell = abs(fract(position / gap + 0.5) - 0.5) * gap / pixel;
  float distance = lines > 0.5 ? min(cell.x, cell.y) : length(cell);
  float coverage = clamp(weight + 0.5 - distance, 0.0, 1.0) * smoothstep(4.0, 12.0, gap / pixel);
  vec4 grid = vec4(gridColor.rgb * gridColor.a, gridColor.a) * coverage;
  return grid + vec4(color.rgb * color.a, color.a) * (1.0 - grid.a);
}
`,
});
