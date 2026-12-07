/**
 * How a window comes and how it goes: config.ts's `openEffect` and
 * `closeEffect`.
 *
 * Each is a name, or GLSL written in the config itself. "pop" is Omarchy's
 * own: the window grows in from 87% and shrinks back out, fading. The others
 * are shaders the window is drawn through:
 *
 * - "decode": the window as a picture being decoded. Rows of macroblocks come
 *   down it, coarse and thin at first; a line lit in the accent follows, the
 *   keyframe, and behind it the window sharpens a size at a time.
 * - "mosh": the window as a picture that has lost its keyframe. It bins into
 *   larger and larger blocks that slip down in columns, and thins out through
 *   an ordered dither until nothing is left.
 * - "burn": the window goes cell by cell from its edges inward, a terminal
 *   clearing itself, the cells about to go lit in the accent.
 * - "ember": it burns as paper does, from the foot up along a ragged front
 *   that chars what it nears and glows in the accent, sparks behind it.
 * - "melt": it runs down in thin columns, each letting go at its own moment,
 *   into its own foot.
 * - "scan": a lit line comes down it; under the line the rows slip sideways
 *   and the colors part, and what the line has passed is gone.
 * - "shatter": a pane struck in the middle. It bursts into shards that turn,
 *   shrink and catch the light as they spread.
 * - "drop": a drop in still water. A ring opens from its middle, rings of
 *   water running ahead of it through the picture.
 * - "vortex": it turns into its middle and is gone, the middle fastest.
 * - "blinds": it is cut in slats that turn edge on, the top one first.
 * - "genie": it is drawn into the middle of its foot, the nearest rows first.
 *
 * Any of them plays either way. A shader of your own is the body of one:
 *
 *   closeEffect: `
 *     vec4 effect(vec2 p) {
 *       float cell = hash(floor(p / 24.0));
 *       return content(p - vec2(0.0, 300.0 * t * t * cell)) * step(t, cell);
 *     }`,
 *
 * `effect` gives the color at P, a point of the window in its own units from
 * its top left corner, premultiplied. `content(p)` is the window there, `size`
 * its size, and `t` how far gone it is: 0 is the whole window and 1 is
 * nothing. Closing plays `t` from 0 to 1 and opening from 1 to 0. `accent` is
 * the theme's accent color; `hash(vec2)`, `noise(vec2)`, `bayer(vec2)` (the
 * threshold of a cell in a 4 by 4 ordered dither) and `take(p)` (the window
 * at P, and nothing outside its box) are there to use. It is
 * GLSL ES 1.0. Save the config and the next window uses it; one that does not
 * compile is reported and the window is drawn plain.
 */

import { effectShader, instant, scale, tween, type AnimatedValues, type Motion, type Shader, type Shading } from "proscenium";
import type { Look } from "./style.js";

/** A window effect: one of the names, or GLSL of your own, alone or with how long it plays. */
export type WindowEffect =
  | "pop"
  | "decode"
  | "mosh"
  | "burn"
  | "ember"
  | "melt"
  | "scan"
  | "shatter"
  | "drop"
  | "vortex"
  | "blinds"
  | "genie"
  | (string & {})
  | { shader: string; seconds?: number };

/** What the window effects have to work with, and a custom one too. */
const parts = `
const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
/* The threshold of cell A in a 4 by 4 ordered dither, from 1/32 to 31/32. */
float bayer2(vec2 a) {
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}
float bayer(vec2 a) {
  a = mod(floor(a), 4.0);
  return bayer2(floor(0.5 * a)) * 0.25 + bayer2(a) + 0.03125;
}
/* A whole number of output pixels, about one of the window's units: blocks counted in it lie on the pixel grid. */
float unit_size() {
  return max(1.0, floor(1.0 / pixel + 0.5)) * pixel;
}
/* The window at P, and nothing outside its box: for an effect that looks beside the point it draws. */
vec4 take(vec2 p) {
  return p.x < 0.0 || p.y < 0.0 || p.x > size.x || p.y > size.y ? vec4(0.0) : content(p);
}
`;

/**
 * A window effect's shader: the window comes through COMING and goes through
 * GOING, each GLSL that defines `effect`. A node takes one effect, so this is
 * one shader holding both. `opening` is played from 1 to 0 as the window
 * comes and `closing` from 0 to 1 as it goes, each at its own pace; whichever
 * is under way is the `t` the effect sees.
 */
function windowShader(coming: string | undefined, going: string | undefined): Shader {
  const one = coming === going || !coming || !going;
  const body = one
    ? `#define effect effect_both\n${coming ?? going}\n#undef effect\n#define effect_coming effect_both\n#define effect_going effect_both`
    : `#define effect effect_coming\n${coming}\n#undef effect\n#define effect effect_going\n${going}\n#undef effect`;
  return effectShader({
    uniforms: { opening: 1, closing: 1, accent: 4, margin: 1 },
    extent: { uniforms: { margin: 1 } },
    // Not `local`: an effect body may read `content` away from its own position (decode reads at block centres).
    gate: ["opening", "closing"],
    source: `float t = 0.0;${parts}${body}
vec4 effect(vec2 position) {
  t = max(opening, closing);
  if (closing > 0.0) return effect_going(position);
  return effect_coming(position);
}`,
  });
}

const decode = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  float come = 1.0 - t;
  /* The macroblock, and how far down the window it is: when its keyframe reaches it. One in ten gets it late. */
  vec2 block = floor(p / 32.0);
  float chance = hash(block);
  float depth = clamp((block.y + 0.5) * 32.0 * unit / size.y, 0.0, 1.0);
  float late = chance > 0.9 ? 0.1 : chance * 0.04;
  /* All of it is there at once, thickening through the dither's threshold: coarse, as predicted from no frame at all. */
  float there = smoothstep(0.0, 0.16, come - 0.05 * chance);
  if (there <= 0.0) return vec4(0.0);
  float key = clamp((come - 0.12) * 2.15 - depth * 0.78 - late, 0.0, 1.0);
  if (key >= 1.0) return content(position);
  /* Then the keyframe comes down the window, and behind it each block sharpens a size at a time. */
  float sharp = clamp((key - 0.1) / 0.9, 0.0, 0.999);
  float cell = 16.0 * exp2(-floor(sharp * 5.0));
  float stale = 1.0 - smoothstep(0.0, 0.1, key);
  vec2 vector = vec2(hash(block + 7.3) - 0.5, hash(block.yx + 3.1) - 0.2) * 32.0 * stale;
  vec2 d = p + floor(vector / 4.0 + 0.5) * 4.0;
  vec4 color = content(cell > 1.0 ? (floor(d / cell) + 0.5) * cell * unit : position);
  /* A block not yet decoded is a little off in the accent, each its own amount; its keyframe lights it for a moment. */
  float since = (key - 0.1) / 0.16;
  float lit = since >= 0.0 && since < 1.0 ? 0.45 * (1.0 - since) : 0.0;
  lit = max(lit, stale * 0.12 * hash(block + 1.9));
  float keep = step(bayer(p / 4.0), there * 1.1);
  return vec4(mix(color.rgb, accent.rgb * color.a, lit), color.a) * keep;
}`;

const mosh = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  /* What is left of it falls, each column at its own pace, in whole steps. */
  float column = floor(p.x / 16.0);
  float fall = smoothstep(0.12, 1.0, t);
  float slip = fall * fall * 132.0 * (0.25 + 0.75 * hash(vec2(column, 5.0)));
  vec2 d = p - vec2(0.0, floor(slip / 4.0 + 0.5) * 4.0);
  vec2 block = floor(d / 32.0);
  float depth = clamp((block.y + 0.5) * 32.0 * unit / size.y, 0.0, 1.0);
  /* First the signal goes: a line comes down the window, and behind it the blocks coarsen a size at a time. */
  float lost = clamp(t * 3.4 - depth - 0.06 * hash(block), 0.0, 1.0);
  if (lost <= 0.0) return content(d * unit);
  float cell = exp2(floor(lost * 4.999));
  /* In some columns a row is held and drawn again and again below it: a streak down the window. */
  float run = 16.0 * floor(3.99 * fall * hash(vec2(column, block.y) + 1.7));
  if (run > 0.0) d.y = floor(d.y / run) * run + mod(d.y, 4.0);
  vec4 color = content(cell > 1.0 ? (floor(d / cell) + 0.5) * cell * unit : d * unit);
  /* A block without its signal is a little off in the accent, each its own amount; the line lights it as it passes. */
  float lit = max(0.4 * (1.0 - smoothstep(0.0, 0.3, lost)), lost * 0.14 * hash(block + 1.9));
  /* Then it thins through the dither's threshold, the top of the window first, the last of it in the accent. */
  float thin = smoothstep(0.3, 1.0, t + 0.2 * (0.5 - d.y * unit / size.y));
  float keep = step(thin, bayer(d / 4.0) * 0.97);
  lit = max(lit, 0.75 * smoothstep(0.35, 0.9, thin));
  return vec4(mix(color.rgb, accent.rgb * color.a, lit), color.a) * keep;
}`;

const burn = `
vec4 effect(vec2 position) {
  vec4 color = content(position);
  /* The cell this point is in, the shape of a terminal's: never under three output pixels wide. */
  vec2 cells = vec2(1.0, 2.0) * max(8.0, 3.0 * pixel);
  vec2 index = floor(position / cells);
  vec2 middle = (index + 0.5) * cells;
  /* How deep in the box the cell is, 0 at the edge and 1 along the middle. */
  vec2 inside = min(middle, size - middle);
  float depth = clamp(min(inside.x, inside.y) / (0.5 * min(size.x, size.y)), 0.0, 1.0);
  /* When it goes: by depth, bent by a slow grain so the front is ragged, and a little by chance. */
  float order = depth * 0.76 + noise(index / vec2(12.0, 6.0)) * 0.18 + hash(index) * 0.06;
  float front = t * 1.1 - 0.05;
  float keep = step(front, order);
  float lit = keep * (1.0 - step(front + 0.035, order));
  return vec4(mix(color.rgb, accent.rgb * color.a, lit * 0.9), color.a) * keep;
}`;


const ember = `
float grain(vec2 p) {
  return 0.5 * noise(p) + 0.3 * noise(p * 2.1 + 5.0) + 0.2 * noise(p * 4.3 + 11.0);
}
vec4 effect(vec2 position) {
  float unit = unit_size();
  /* When this point burns: from the foot up, the front bent by a grain so it is ragged. */
  float order = 0.5 * (1.0 - position.y / size.y) + 0.5 * grain(position / (70.0 * unit));
  float left = order - (t * 1.25 - 0.12);
  if (left < 0.0) {
    /* Behind the front, sparks: a few cells lit for a moment each, fewer the longer it has been. */
    vec2 cell = floor(position / (3.0 * unit));
    float spark = step(0.985, hash(cell + floor(t * 36.0))) * smoothstep(-0.14, 0.0, left);
    return vec4(accent.rgb, 1.0) * spark * take(position).a;
  }
  vec4 color = content(position);
  /* Ahead of it the picture chars; the edge glows in the accent, and the very edge is white hot. */
  float heat = 1.0 - smoothstep(0.0, 0.1, left);
  float glow = 1.0 - smoothstep(0.0, 0.035, left);
  vec3 seen = mix(color.rgb * (1.0 - 0.75 * heat), accent.rgb * color.a, glow);
  seen += color.a * 0.6 * (1.0 - smoothstep(0.0, 0.012, left));
  return vec4(min(seen, vec3(color.a)), color.a);
}`;

const melt = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  if (position.y > size.y) return vec4(0.0);
  /* Columns of 6 units. Each lets go at its own moment, near its neighbours', as wax runs. */
  float column = floor(position.x / (6.0 * unit));
  float start = 0.3 * noise(vec2(column * 0.21, 7.0)) + 0.036 * hash(vec2(column, 3.0));
  float fall = clamp((t - start) / 0.62, 0.0, 1.0);
  vec2 from = position - vec2(0.0, fall * fall * (size.y + 24.0 * unit));
  if (from.y < 0.0) return vec4(0.0);
  vec4 color = content(from);
  /* The top of a column that is running is a bead of the accent. */
  float bead = fall > 0.0 ? 1.0 - smoothstep(0.0, 5.0 * unit, from.y) : 0.0;
  return vec4(mix(color.rgb, accent.rgb * color.a, 0.85 * bead), color.a);
}`;

const scan = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  /* The line, from above the window to below it. What it has passed is gone. */
  float below = position.y - (t * 1.4 - 0.3) * size.y;
  if (below < 0.0) return vec4(0.0);
  float near = 1.0 - smoothstep(0.0, 0.24 * size.y, below);
  /* Close under the line the rows slip sideways, each its own way and anew many times over the play; most a little, a few far. */
  float row = floor(position.y / (2.0 * unit));
  float slip = 2.0 * hash(vec2(row, floor(t * 24.0))) - 1.0;
  vec2 at = position + vec2(near * near * slip * slip * slip * 90.0 * unit, 0.0);
  vec2 split = vec2(near * 6.0 * unit, 0.0);
  vec4 middle = take(at);
  vec4 color = vec4(take(at + split).r, middle.g, take(at - split).b, middle.a);
  /* Scanlines near it; the line itself is the accent, with its glow on what is under it. */
  float lines = mix(1.0, 0.6 + 0.4 * step(0.5, fract(position.y / (3.0 * unit))), near);
  float edge = (1.0 - smoothstep(0.0, 2.0 * unit, below)) * take(position).a;
  float glow = exp(-below / (9.0 * unit)) * middle.a;
  vec3 seen = color.rgb * lines + accent.rgb * 0.4 * glow;
  return vec4(mix(min(seen, vec3(color.a)), accent.rgb, edge), max(color.a, edge));
}`;

const shatter = `
/* The shard P is in: squares of CELL, each cut along one of its diagonals. xy is the square and z the half. */
vec3 shard(vec2 p, float cell) {
  vec2 square = floor(p / cell);
  vec2 f = fract(p / cell);
  float half_of = hash(square + 11.0) > 0.5 ? step(f.x + f.y, 1.0) : step(f.y, f.x);
  return vec3(square, half_of);
}
vec4 effect(vec2 position) {
  float cell = 44.0 * unit_size();
  vec2 middle = 0.5 * size;
  /* The pane gives outward from its middle, where it was struck: a little, so its shards stay by its box. */
  vec2 q = middle + (position - middle) / (1.0 + 0.12 * t * t);
  vec3 id = shard(q, cell);
  /* The middle of the shard: a third of the way in from its right angle. */
  bool falling = hash(id.xy + 11.0) > 0.5;
  vec2 third = falling ? (id.z > 0.5 ? vec2(1.0, 1.0) : vec2(2.0, 2.0)) : (id.z > 0.5 ? vec2(2.0, 1.0) : vec2(1.0, 2.0));
  vec2 centre = (id.xy + third / 3.0) * cell;
  float chance = hash(id.xy * 2.0 + id.z + 3.7);
  /* Each goes in its own time, those nearest the blow first: it turns about its middle and shrinks to a splinter. */
  float far = length(centre - middle) / length(middle);
  float own = clamp(t * 1.55 - far * 0.38 - chance * 0.14, 0.0, 1.0);
  float angle = (chance - 0.5) * 2.6 * own;
  vec2 d = q - centre;
  d = vec2(cos(angle) * d.x - sin(angle) * d.y, sin(angle) * d.x + cos(angle) * d.y) / (1.0 - 0.8 * own * own);
  vec3 back = shard(centre + d, cell);
  if (any(notEqual(back, id))) return vec4(0.0);
  vec4 color = take(centre + d);
  /* Some of them catch the light as they turn. */
  float glint = smoothstep(0.0, 0.25, own) * (1.0 - smoothstep(0.25, 0.7, own)) * step(0.55, chance);
  return vec4(mix(color.rgb, accent.rgb * color.a, 0.55 * glint), color.a) * (1.0 - smoothstep(0.6, 1.0, own));
}`;

const drop = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  vec2 from = position - 0.5 * size;
  float far = length(from);
  float most = 0.5 * length(size);
  /* A ring opens from the middle; inside it the window is gone. */
  float ahead = far - (t * 1.25 - 0.1) * most;
  if (ahead < 0.0) return vec4(0.0);
  /* Ahead of it rings of water run outward through the picture, strongest at the ring. */
  float near = (1.0 - smoothstep(0.0, 0.5 * most, ahead)) * smoothstep(0.0, 0.1, t);
  float wave = sin(ahead / (9.0 * unit) - t * 26.0);
  vec2 out_of = far > 0.0 ? from / far : vec2(0.0);
  vec4 color = take(position + out_of * wave * near * near * 14.0 * unit);
  /* Their crests catch the light, and the ring's own rim is the accent. */
  float crest = max(wave, 0.0);
  float rim = 1.0 - smoothstep(0.0, 3.0 * unit, ahead);
  vec3 seen = color.rgb + accent.rgb * color.a * 0.35 * crest * crest * near * near;
  return vec4(mix(min(seen, vec3(color.a)), accent.rgb * color.a, 0.9 * rim), color.a);
}`;

const vortex = `
/* The window at P, shrunk by SHRINK into its middle and turned: by more the nearer the middle, and by MORE besides. */
vec4 turned(vec2 p, float shrink, float more) {
  vec2 middle = 0.5 * size;
  vec2 d = (p - middle) / shrink;
  float far = min(length(d) / length(middle), 1.0);
  float angle = (2.2 + 3.6 * (1.0 - far)) * t * t + more;
  return take(middle + vec2(cos(angle) * d.x + sin(angle) * d.y, cos(angle) * d.y - sin(angle) * d.x));
}
vec4 effect(vec2 position) {
  float shrink = max(1.0 - t * t * (3.0 - 2.0 * t), 0.002);
  /* Red runs a little ahead of the turn and blue a little behind. */
  vec4 middle = turned(position, shrink, 0.0);
  vec4 color = vec4(turned(position, shrink, 0.05 * t).r, middle.g, turned(position, shrink, -0.05 * t).b, middle.a);
  color.rgb = mix(color.rgb, accent.rgb * color.a, 0.5 * smoothstep(0.45, 1.0, t));
  return color * (1.0 - smoothstep(0.7, 1.0, t));
}`;

const blinds = `
vec4 effect(vec2 position) {
  float unit = unit_size();
  float slat = 30.0 * unit;
  float index = floor(position.y / slat);
  /* Each slat turns about its own middle until it is edge on, the top one first. */
  float own = clamp(t * 1.6 - 0.6 * index / max(ceil(size.y / slat), 1.0), 0.0, 1.0);
  own = own * own * (3.0 - 2.0 * own);
  float facing = cos(own * 1.5707963);
  if (facing < 0.02) return vec4(0.0);
  float middle = (index + 0.5) * slat;
  float v = (position.y - middle) / facing;
  if (abs(v) > 0.5 * slat) return vec4(0.0);
  vec4 color = take(vec2(position.x, middle + v));
  /* It darkens as it turns from the light, and its lower edge catches the accent. */
  float edge = smoothstep(0.5 * slat - 2.0 * unit / facing, 0.5 * slat, v) * (1.0 - facing);
  return vec4(mix(color.rgb * (0.35 + 0.65 * facing), accent.rgb * color.a, 0.8 * edge), color.a);
}`;

const genie = `
vec4 effect(vec2 position) {
  if (position.y < 0.0 || position.y > size.y) return vec4(0.0);
  float y = position.y / size.y;
  /* The rows nearest the foot narrow first, towards its middle; then all of it slides down into it. */
  float squeeze = clamp(t * 2.3 - (1.0 - y) * 1.3, 0.0, 1.0);
  squeeze = squeeze * squeeze * (3.0 - 2.0 * squeeze);
  float x = 0.5 * size.x + (position.x - 0.5 * size.x) / mix(1.0, 0.03, squeeze);
  vec4 color = take(vec2(x, (y - smoothstep(0.25, 1.0, t)) * size.y));
  return vec4(mix(color.rgb, accent.rgb * color.a, 0.35 * squeeze), color.a);
}`;

/** An effect's GLSL: how long it plays coming and going, in seconds, and how far beyond the window's box it draws. */
interface Kind {
  source: string;
  open: number;
  close: number;
  reach: number;
}

const named: Record<string, Kind> = {
  decode: { source: decode, open: 0.58, close: 0.45, reach: 0 },
  mosh: { source: mosh, open: 0.5, close: 0.5, reach: 136 },
  burn: { source: burn, open: 0.48, close: 0.48, reach: 0 },
  ember: { source: ember, open: 0.6, close: 0.6, reach: 0 },
  melt: { source: melt, open: 0.55, close: 0.6, reach: 0 },
  scan: { source: scan, open: 0.55, close: 0.5, reach: 0 },
  shatter: { source: shatter, open: 0.55, close: 0.6, reach: 64 },
  drop: { source: drop, open: 0.55, close: 0.55, reach: 0 },
  vortex: { source: vortex, open: 0.5, close: 0.55, reach: 0 },
  blinds: { source: blinds, open: 0.5, close: 0.5, reach: 0 },
  genie: { source: genie, open: 0.45, close: 0.5, reach: 0 },
};

/** The GLSL EFFECT names or is, or null for the plain pop. */
function kindOf(effect: WindowEffect): Kind | null {
  const source = typeof effect === "string" ? effect : effect.shader;
  const seconds = typeof effect === "string" ? undefined : effect.seconds;
  const known = named[source.trim()];
  if (known) return seconds ? { ...known, open: seconds, close: seconds } : known;
  // Anything else that could be GLSL is taken as it; a name that is not one of ours is the pop.
  if (!source.includes("effect")) return null;
  return { source, open: seconds ?? 0.5, close: seconds ?? 0.5, reach: 64 };
}

/** The shaders made, by their sources: a save that leaves the effects as they were makes nothing new. */
const made = new Map<string, Shader>();

function shaderOf(coming: Kind | null, going: Kind | null): Shader {
  const key = `${coming?.source}\0${going?.source}`;
  let shader = made.get(key);
  if (!shader) {
    shader = windowShader(coming?.source, going?.source);
    made.set(key, shader);
  }
  return shader;
}

/** What a window takes to come and go as the config says: spread over its props. */
export interface WindowEffects {
  /** The window's `shaders`. */
  shaders: Shading[] | undefined;
  /** What a new window starts from, over its box. */
  initial: AnimatedValues;
  exit: AnimatedValues;
  /** How its opacity moves while it is new: at once as its shader starts, or null for the pop's fade. */
  appear: Motion | null;
  /** How its blur comes once its shader has played, or null where it has it from the start; and after how long that is over, in seconds. */
  settle: Motion | null;
  settled: number;
  /** Motions for its `transition`. */
  transition: Record<string, Motion>;
  /** Motions for its `transition` while it is new, over those; and once it has settled, which it goes with. */
  arrive: Record<string, Motion>;
  depart: Record<string, Motion>;
  /** How its opacity moves at rest: what a window going fades with, at once for a shader that has it go. */
  fadeOut: Motion;
}

const popped: AnimatedValues = { opacity: 0, transform: scale(0.87) };
/** Omarchy's pop: windowsIn "popin 87%", 328 ms on easeOutQuint, and windowsOut, 119 ms linear. */
const popIn = tween(0.328, [0.23, 1, 0.32, 1]);
const popOut = tween(0.119, "linear");

/** The effects config.ts names for a window's coming and going, unless the environment names others. */
export function chosenEffects(config: { openEffect: WindowEffect; closeEffect: WindowEffect }): { open: WindowEffect; close: WindowEffect } {
  return { open: process.env.OMARCHY_OPEN_EFFECT ?? config.openEffect, close: process.env.OMARCHY_CLOSE_EFFECT ?? config.closeEffect };
}

/** How fast the effects play, the windows' and the changes': config.ts's `effectSpeed`, unless the environment sets another. */
export function effectSpeed(config: { effectSpeed: number }): number {
  const speed = Number(process.env.OMARCHY_EFFECT_SPEED ?? config.effectSpeed);
  return speed > 0 ? Math.min(Math.max(speed, 0.05), 8) : 1;
}

/**
 * The props of a window that comes as OPEN says and goes as CLOSE says. MARGIN
 * is what the window draws beyond its box, its border's width, DELAY how
 * long a new one waits before it shows, in seconds, and SPEED how fast the
 * effects play: 1 as they were made.
 */
export function windowEffects(look: Look, open: WindowEffect, close: WindowEffect, margin = 0, delay = 0, speed = 1): WindowEffects {
  const [coming, going] = [kindOf(open), kindOf(close)];
  if (!coming && !going) {
    return {
      shaders: undefined,
      initial: popped,
      exit: popped,
      appear: null,
      settle: null,
      settled: 0,
      transition: {},
      arrive: { transform: popIn },
      depart: { transform: popOut },
      fadeOut: look.motion.fadeOut,
    };
  }
  const played = delay + (coming?.open ?? 0) / speed;
  const use: Shading = {
    id: "fx",
    shader: shaderOf(coming, going),
    // At rest both are 0 and it waits behind its gate: only a window coming or going is drawn through it.
    uniforms: { opening: 0, closing: 0, accent: look.color.accent, margin: margin + 1 + Math.max(coming?.reach ?? 0, going?.reach ?? 0) },
    transition: {
      default: instant,
      // Quick to start and slow to finish coming; slow to catch and quick to finish going.
      opening: tween((coming?.open ?? 0) / speed, [0.25, 0.1, 0.4, 1], { delay }),
      closing: tween((going?.close ?? 0) / speed, [0.3, 0, 0.7, 1]),
      accent: look.motion.theme,
    },
  };
  return {
    shaders: [use],
    // What is drawn through a shader has nothing behind it to blur: a new window comes without its blur, which
    // eases in once the shader has played, and the blur goes at once as a window starts to go.
    initial: coming ? { opacity: 0, blur: 0, shaders: { fx: { opening: 1 } } } : popped,
    exit: going ? { blur: 0, shaders: { fx: { closing: 1 } } } : popped,
    appear: coming ? tween(0.02, "linear", { delay }) : null,
    settle: coming ? tween(0.28, "ease-out", { delay: played }) : null,
    settled: coming ? played + 0.4 : 0,
    transition: going ? { blur: instant } : {},
    arrive: coming ? {} : { transform: popIn },
    depart: going ? {} : { transform: popOut },
    fadeOut: going ? instant : look.motion.fadeOut,
  };
}

/** What to say of a shader that did not compile: the first error in the compiler's MESSAGE, without its place. */
export function shaderError(message: string): string {
  const line = message.split("\n").find((each) => each.includes("error:")) ?? message.split("\n")[0]!;
  return line.replace(/^.*?error:\s*/, "").trim();
}
