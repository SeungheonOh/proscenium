/**
 * The shell's own shaders. Each does one job, in the theme's colors:
 *
 * - `groundLife`: the canvas under the workspaces answers the pointer and
 *   carries a ring out from where windows land (Ground.tsx).
 * - `Marked`: a window the grouping band has taken, tinted, with a light
 *   travelling around its edge.
 * - `frosted`: what is behind a floating surface shows as soft color, as
 *   Hyprland's blur does.
 *
 * All of them draw nothing at zero and are gated there, so none costs anything
 * while it is not seen. Positions are in the node's own units; `pixel` is how
 * many of them one output pixel takes, so widths given in output pixels keep
 * their size on screen out on the canvas.
 */

import { createElement } from "react";
import { effectShader, Group, instant, paintShader, tween, type Rectangle, type Shader, type Shading } from "proscenium";
import { useLook, type Look } from "./style.js";

/** Distance to a rounded box centered at the origin: negative inside. */
const roundedBox = `
float rounded_box(vec2 p, vec2 half_size, float r) {
  vec2 q = abs(p) - half_size + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
`;

/** A pixel's own offset of half a step of 8 bits, so slow gradients do not band. */
const dither = `
float dither() {
  return (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
`;

/** Between the dots of the canvas's grid: the ground's `grid` spacing, in canvas units. */
export const groundGap = 40;
/** The radius of a dot of the grid, in output pixels. */
export const groundDot = 2;

/**
 * The life of the canvas's ground, drawn over its plain dot grid (`gap` apart,
 * `weight` output pixels in radius). The dots near the pointer swell and take the
 * accent, under a faint pool of light; a slow tide of the accent drifts across,
 * the dots it passes a little brighter; and `wave`, played from 0 to 1, sends
 * one ring out from `origin` through the dots. Every dot is lit as a whole from
 * its center, so the grid stays crisp. `amount` is how much of the standing
 * light shows: 0 inside a workspace, where only a ring would be drawn.
 */
export const groundLife = paintShader({
  uniforms: { amount: 1, wave: 1, origin: 2, accent: 4, gap: 1, weight: 1 },
  reads: { time: true, pointer: true },
  gate: ["amount", "wave"],
  source: `${dither}
/* A slow tide, 0 to 1, a few workspaces across. */
float tide(vec2 p) {
  vec2 q = p / 2600.0;
  float a = sin(q.x * 1.7 + 0.9 * sin(q.y * 1.3 + time * 0.3) + time * 0.17);
  float b = sin(q.y * 1.9 - 0.8 * sin(q.x * 1.1 - time * 0.26) + 1.7);
  return 0.5 + 0.5 * a * b;
}
/* The pointer's light at P: a pool about 170 output pixels across its half. */
float pool(vec2 p) {
  vec2 away = (p - pointer) / (170.0 * pixel);
  return exp(-dot(away, away) * 2.2);
}
/* The ring at P: a band that leaves from about a workspace's edge, widening and fading as it travels. */
float ring(vec2 p) {
  float reach = 420.0 + wave * 2500.0;
  float width = 90.0 + 220.0 * wave;
  float off = (length(p - origin) - reach) / width;
  return exp(-off * off) * smoothstep(0.0, 0.1, wave) * pow(1.0 - wave, 1.3);
}
vec4 paint(vec2 position) {
  float spacing = max(gap, 1.0);
  vec2 offset = (fract(position / spacing + 0.5) - 0.5) * spacing;
  vec2 center = position - offset;
  float nearness = amount * pool(center);
  float pulse = ring(center);
  /* The dot, grown by what lights it; none where the grid is too dense to read. */
  float lit = clamp(nearness * 0.85 + amount * tide(center) * 0.16 + pulse, 0.0, 1.0);
  float grown = weight + nearness * 1.3 + pulse * 1.8;
  float cover = clamp(grown + 0.5 - length(offset) / pixel, 0.0, 1.0) * smoothstep(4.0, 12.0, spacing / pixel);
  float dots = cover * lit * accent.a;
  /* The light on the ground itself, far fainter than on the dots. */
  float haze = (amount * (tide(position) * 0.05 + pool(position) * 0.05) + ring(position) * 0.1) * accent.a;
  float alpha = dots + haze * (1.0 - dots);
  return vec4(accent.rgb * alpha + dither() * step(0.0001, alpha), alpha);
}
`,
});

/** The ground's use of `groundLife`: lit while the canvas shows, its colors changing with the theme. */
export function groundLight(look: Look, overview: boolean, origin: readonly [number, number]): Shading {
  return {
    id: "life",
    shader: groundLife,
    uniforms: { amount: overview ? 1 : 0, wave: 0, origin, accent: look.color.accent, gap: groundGap, weight: groundDot },
    // The tide stands still while no one can see it.
    time: overview,
    transition: { default: look.motion.theme, amount: look.motion.camera, origin: instant, gap: instant, weight: instant },
  };
}

/**
 * The mark of a window taken by the grouping band: a flat wash of `tint`, its
 * edge lined in it, and two lights travelling around that edge, each a stretch
 * where the line thickens and brightens toward `glint` with a short tail
 * behind it. Widths are output pixels, so it reads out on the canvas.
 */
export const markedEdge = paintShader({
  uniforms: { tint: 4, glint: 4, wash: 1 },
  reads: { time: true },
  extent: { pixel: 5 },
  gate: { uniform: "tint", component: 3 },
  source: `${roundedBox}
/* How far around the box's edge the point of it nearest P lies, clockwise from the top left, 0 to 1. */
float around(vec2 p, vec2 half_size) {
  vec2 q = clamp(p, -half_size, half_size);
  vec2 room = half_size - abs(q);
  float w = 2.0 * half_size.x, h = 2.0 * half_size.y;
  float along = room.y < room.x
    ? (q.y < 0.0 ? q.x + half_size.x : w + h + half_size.x - q.x)
    : (q.x > 0.0 ? w + q.y + half_size.y : 2.0 * w + h + half_size.y - q.y);
  return along / (2.0 * (w + h));
}
vec4 paint(vec2 position) {
  vec2 half_size = size * 0.5;
  vec2 p = position - half_size;
  float edge = rounded_box(p, half_size, min(radius, min(half_size.x, half_size.y))) / pixel;
  /* Two lights a half turn apart, each a soft head with a tail behind it. */
  float turn = fract(around(p, half_size) * 2.0 - time * 0.3);
  float light = pow(turn, 5.0) * smoothstep(1.0, 0.95, turn);
  /* The line: two pixels just outside the box, where a window's border is, up to five where a light is. */
  float line = clamp(1.5 + 1.5 * light - abs(edge - 1.0), 0.0, 1.0);
  float inside = clamp(0.5 - edge, 0.0, 1.0);
  float halo = inside * exp(edge / 7.0) * 0.4 * light;
  vec3 lit = mix(tint.rgb, glint.rgb, light * 0.55);
  float fill = inside * (wash + halo);
  float alpha = max(line, fill) * tint.a;
  return vec4(mix(tint.rgb, lit, step(fill, line)) * alpha, alpha);
}
`,
});

/**
 * Over a window the grouping band has marked: BOX is the window's, on the
 * canvas. It fades in and out with the band.
 */
export function Marked({ box, moving = false }: { box: Rectangle; moving?: boolean }) {
  const look = useLook();
  return createElement(Group, {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    radius: look.radius,
    interactive: false,
    shaders: [
      {
        id: "marked",
        shader: markedEdge,
        uniforms: { tint: look.color.accent, glint: look.color.bright, wash: 0.1 },
        transition: look.motion.theme,
      },
    ],
    initial: { opacity: 0 },
    exit: { opacity: 0 },
    // While its window is being moved it keeps exactly to it.
    transition: { default: look.motion.quick, ...(moving ? { x: instant, y: instant } : null) },
  });
}

/**
 * Frosted glass for a floating surface: what is behind its rounded box,
 * blurred by `blur`, under `tint` at its own alpha. Calm on purpose: no
 * refraction, no added vibrancy, and what is behind may differ from the tint
 * in lightness only so far, so a white window under a dark popup takes no
 * contrast from its text.
 */
export const frostPaint = paintShader({
  uniforms: { tint: 4, blur: 1 },
  reads: { backdrop: { blur: "blur" } },
  gate: { uniform: "tint", component: 3 },
  source: `${roundedBox}${dither}
vec4 paint(vec2 position) {
  vec2 half_size = size * 0.5;
  float corner = min(radius, min(half_size.x, half_size.y));
  float coverage = clamp(0.5 - rounded_box(position - half_size, half_size, corner) / pixel, 0.0, 1.0);
  vec3 behind = backdrop(position).rgb;
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  float apart = dot(behind - tint.rgb, luma);
  behind -= apart - clamp(apart, -0.35, 0.35);
  vec3 glass = mix(behind, tint.rgb, tint.a);
  return vec4(clamp(glass + dither(), 0.0, 1.0), 1.0) * coverage;
}
`,
});

/** How much of the theme's surface color a frosted card keeps over what is behind it. */
export const frostTint = 0.8;
/** How far what is behind a frosted card blurs. */
export const frostBlur = 22;

/**
 * A surface's use of `frostPaint` in COLOR, for a node's `shaders`; the node's
 * own fill is then left clear. KEEP is how much of COLOR stays, `frostTint`
 * unless given.
 */
export function frosted(look: Look, color: string = look.color.background, keep = frostTint): Shading {
  const hex = color.replace("#", "").slice(0, 6);
  const alpha = Math.round(Math.max(0, Math.min(1, keep)) * 255).toString(16).padStart(2, "0");
  return {
    id: "frost",
    shader: frostPaint,
    uniforms: { tint: `#${hex}${alpha}`, blur: frostBlur },
    transition: { default: look.motion.theme, blur: instant },
  };
}

/** How long the desktop takes to go behind the lock, and to come back from it, in seconds. */
export const lockSeconds = 0.75;
export const unlockSeconds = 1.4;

/** How the lock's face comes, once the front has passed the middle of the screen, and how it goes. */
export const lockArrive = tween(0.34, "ease-out", { delay: 0.5 });
export const lockLeave = tween(0.38, "ease-in");

/** What the lock's two shaders share: an ordered-dither threshold, a hash, and the unit they count in. */
const lockParts = `
const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
/* The threshold of cell A in a 4 by 4 ordered dither, from 1/32 to 31/32. */
float bayer2(vec2 a) {
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}
float bayer4(vec2 a) {
  a = mod(floor(a), 4.0);
  return bayer2(floor(0.5 * a)) * 0.25 + bayer2(a) + 0.03125;
}
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
/* A whole number of output pixels, about one logical pixel: blocks counted in it lie on the pixel grid. */
float unit_size() {
  return max(1.0, floor(1.0 / pixel + 0.5)) * pixel;
}
`;

/**
 * The desktop behind the lock: a picture that has lost its keyframe. At
 * `veil` 1 what is behind is binned into cells 16 units wide and drawn as an
 * ordered dither of `paper` and `ink`, in dots a quarter of a cell, by how
 * light each cell is between the two: its shapes stay, nothing in it can be
 * read. Around `calm` (a middle and two half sizes) the ink thins by `hush`,
 * where the lock's face stands.
 *
 * `veil` from 0 to 1 locks: a front comes down the screen in rows of
 * macroblocks, and behind it the picture is binned coarser a size at a time,
 * 1 unit to 2, 4, 8 and 16, slips a little, and its cells give up their colors
 * for the two. `thaw` from 0 to 1 unlocks, the same way down but as a decoder
 * that missed its keyframe shows a picture: ahead of the front each macroblock
 * shows the picture from further and further along a vector of its own, some
 * columns hold a row and drag it down into a streak, and a few cells already
 * have the desktop's colors; then the keyframe arrives, a row lit in the ink,
 * and the picture refines from 16 units to 8, 4, 2 and 1, each step taking
 * back part of the drift, until the last pixels clear through the dither's
 * threshold. One macroblock in ten stays stale a moment longer than its row.
 * Where it has cleared it draws nothing, so it ends on the untouched desktop.
 *
 * A pixel takes four samples of what is behind while its cell is in two tones,
 * one while it is in the desktop's colors, and none once it is clear.
 */
export const lockVeil = paintShader({
  uniforms: { veil: 1, thaw: 1, paper: 4, ink: 4, calm: 4, hush: 1 },
  reads: { backdrop: true },
  gate: "veil",
  source: `${lockParts}
vec4 paint(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  /* The macroblock, and how far down the screen it is: when the front reaches it. */
  vec2 block = floor(p / 32.0);
  float chance = hash(block);
  float depth = min((block.y + 0.5) * 32.0 * unit / size.y, 1.0);
  float taken = clamp(veil * 2.0 - depth, 0.0, 1.0);
  float late = chance > 0.9 ? 0.13 : chance * 0.04;
  float freed = clamp(thaw * 2.0 - depth * 0.87 - late, 0.0, 1.0);
  /* How sharp it is here, in five steps: 16 units to a cell, 8, 4, 2, 1. */
  float sharp = max(1.0 - taken, clamp(freed * 2.0 - 1.0, 0.0, 1.0));
  if (sharp >= 1.0) return vec4(0.0);
  float level = floor(sharp * 5.0);
  if (level >= 4.0 && bayer4(gl_FragCoord.xy) < sharp * 5.0 - 4.0) return vec4(0.0);
  float cell = 16.0 * exp2(-level);
  /* The drift: a slip as it locks; ahead of the keyframe it grows, and each step of refining takes some back. */
  float pull = freed < 0.5 ? freed * 2.0 : max(0.0, 1.0 - 0.5 * level);
  pull = max(pull, 2.0 * taken * (1.0 - taken));
  pull *= pull;
  /* Each macroblock shows the picture from a vector away, in whole dots, as a block predicted from a stale frame is. */
  vec2 vector = vec2(hash(block + 7.3) - 0.5, 0.3 + 0.7 * hash(block.yx + 3.1)) * vec2(24.0, 60.0) * pull;
  vec2 d = p - floor(vector / 4.0 + 0.5) * 4.0;
  /* In some columns a row of it is held and drawn again and again below: a streak along the drift. */
  float run = 16.0 * floor(4.99 * pull * hash(vec2(floor(p.x / 16.0), block.y) + 1.7));
  if (run > 0.0) d.y = floor(d.y / run) * run + mod(d.y, 4.0);
  vec2 index = floor(d / cell);
  vec2 middle = (index + 0.5) * cell;
  vec2 at = middle * unit;
  /* Which cells are in two tones: all of them when locked, the coarse ones as it locks, fewer as it frees. */
  float toned = min(smoothstep(0.75, 1.0, taken), 1.0 - 0.3 * smoothstep(0.1, 0.5, freed) - 0.7 * smoothstep(0.5, 0.58, freed));
  vec3 color;
  if (toned > hash(index + 11.0)) {
    /* How light the cell is from the paper to the ink, by four samples of it, dithered in dots a quarter of a cell. */
    vec2 quarter = vec2(0.25 * cell * unit);
    vec3 seen = 0.25 * (backdrop(at - quarter).rgb + backdrop(at + quarter).rgb
                        + backdrop(at + vec2(quarter.x, -quarter.y)).rgb + backdrop(at + vec2(-quarter.x, quarter.y)).rgb);
    float from = dot(paper.rgb, luma);
    float span = dot(ink.rgb, luma) - from;
    span = abs(span) < 0.08 ? (span < 0.0 ? -0.08 : 0.08) : span;
    float tone = clamp((dot(seen, luma) - from) / span, 0.0, 1.0);
    tone = sqrt(tone * sqrt(tone));
    vec2 away = (middle * unit - calm.xy) / max(calm.zw, vec2(1.0));
    tone *= 1.0 - hush * (1.0 - smoothstep(0.6, 1.0, max(abs(away.x), abs(away.y))));
    color = mix(paper.rgb, ink.rgb, step(bayer4(d / max(cell * 0.25, 1.0)), tone));
  } else {
    color = backdrop(at).rgb;
  }
  /* The keyframe arriving: the row is lit in the ink for a moment. */
  float arrived = (freed - 0.5) / 0.05;
  color = mix(color, ink.rgb, arrived >= 0.0 && arrived < 1.0 ? 0.3 * (1.0 - arrived) : 0.0);
  return vec4(color, 1.0);
}
`,
});

/**
 * The lock's face going the way the desktop behind it does: as `gone` goes
 * from 0 to 1 the node and what it holds bin into blocks of 1, 2, 4, 8 and 16
 * units on the screen's own grid, slip down in columns, and thin out through
 * the dither threshold until nothing is left. Played back, it resolves out of
 * blocks. At 0 it is skipped.
 */
export const lockGlyphs = effectShader({
  uniforms: { gone: 1 },
  reads: { output: true },
  extent: { pad: 72 },
  gate: "gone",
  source: `${lockParts}
vec4 effect(vec2 position) {
  float unit = unit_size();
  vec2 p = to_output(position) / unit;
  float cell = exp2(floor(min(gone, 0.999) * 5.0));
  float slip = gone * gone * 48.0 * (0.35 + hash(vec2(floor(p.x / 16.0), 5.0)));
  vec2 middle = (floor(p / cell) + 0.5) * cell;
  vec4 color = content(from_output((middle - vec2(0.0, slip)) * unit));
  float thin = smoothstep(0.15, 1.0, gone);
  return color * step(thin, bayer4(floor(p / max(cell * 0.25, 1.0))));
}
`,
});

/** How far into its play an effect is at its most: where the camera is fastest, and where a workspace that does not travel changes. */
export const switchCrest = 0.3;

/**
 * A workspace going as one picture: its wallpaper and windows together, `gone`
 * of the way out. A group's own opacity would fade each window on its own, and
 * a see-through window would show its wallpaper through it on the way.
 */
export const workspaceGoing = effectShader({
  uniforms: { gone: 1 },
  reads: { local: true },
  gate: "gone",
  source: `vec4 effect(vec2 position) {
  return content(position) * (1.0 - clamp(gone, 0.0, 1.0));
}
`,
});

/**
 * What the effects of a change share. `go` is the play, 0 to 1 in even time;
 * at both ends every one of them draws nothing, so it starts and ends on the
 * untouched picture. `aim` is the way the camera travels across the screen, and
 * `leap` is 1 going out to the canvas, -1 coming back from it, and 0 between
 * workspaces. `paper` and `ink` are the theme's background and accent. Every
 * one of them takes these five, whether or not it uses them all.
 */
const switchUniforms = { go: 1, aim: 2, leap: 1, paper: 4, ink: 4 } as const;

const switchParts = `${lockParts}
/* The threshold of cell A in an 8 by 8 ordered dither, from 1/128 to 127/128. */
float bayer8(vec2 a) {
  a = mod(floor(a), 8.0);
  return bayer2(floor(0.25 * a)) * 0.0625 + bayer2(floor(0.5 * a)) * 0.25 + bayer2(a) + 0.0078125;
}
/* When the change reaches P, 0 for the first place and 1 for the last. Between workspaces it crosses the
   screen as the picture does, against the travel; out to the canvas it opens from the middle, and back
   from the canvas it closes on the middle. */
float turn(vec2 p) {
  vec2 from = p - 0.5 * size;
  if (leap != 0.0) {
    float far = min(length(from) / length(0.5 * size), 1.0);
    return leap > 0.0 ? far : 1.0 - far;
  }
  return clamp(0.5 - dot(from, aim) / max(dot(abs(aim), size), 1.0), 0.0, 1.0);
}
/* How far through its own play P is, where the last place starts SPREAD of a play after the first. */
float local(vec2 p, float spread) {
  return clamp(go * (1.0 + spread) - turn(p) * spread, 0.0, 1.0);
}
/* How strong an effect is at T of a play: up quickly as the camera leaves, and slowly down as it lands. */
float swell(float t) {
  const float crest = ${switchCrest.toFixed(3)};
  return t < crest ? smoothstep(0.0, crest, t) : 1.0 - smoothstep(crest, 1.0, t);
}
/* What is behind at P, or at the nearest place on the screen: for an effect that looks beside the point it draws. */
vec3 behind(vec2 p) {
  return backdrop(clamp(p, vec2(0.0), size)).rgb;
}
`;

/**
 * `glitch`, between workspaces: the picture as a decoder that lost its
 * keyframe shows it, the way a window comes and goes (effects.ts) but all of
 * the screen at once. Each macroblock of 32 units shows the picture from a
 * vector of its own away, further along the travel, binned coarser the faster
 * the camera goes, and a little off in `ink`; in some stripes a slice is held
 * and drawn again and again into a streak the way the picture moves; and red
 * and blue part along the travel. It grows as the camera leaves and eases as
 * it lands, and then the keyframe arrives: a line of blocks lit in `ink`
 * crosses the screen with the picture, behind it the picture sharpens a size
 * at a time, and then it is whole. One block in ten stays stale a moment
 * longer than its line.
 *
 * A pixel takes three samples of what is behind while it drifts, one while
 * it sharpens, and none once it is whole.
 */
export const switchGlitch = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  vec2 block = floor(p / 32.0);
  float chance = hash(block);
  float t = local((block + 0.5) * 32.0 * unit, 0.42);
  /* The keyframe reaches the block: lit for a moment as it sharpens, 8 units to 4, 2 and 1, and clear from then on. */
  float arrival = chance > 0.9 ? 0.84 : 0.74 + 0.015 * chance;
  float since = (t - arrival) / 0.07;
  if (t <= 0.0 || since >= 1.0) return vec4(0.0);
  if (since >= 0.0) {
    float cell = exp2(3.0 - floor(since * 4.0));
    vec3 seen = backdrop(cell > 1.0 ? (floor(p / cell) + 0.5) * cell * unit : position).rgb;
    return vec4(mix(seen, ink.rgb, 0.42 * (1.0 - since) * ink.a), 1.0);
  }
  /* The drift: all of it where the camera is fastest, and some of it still when the keyframe comes. */
  const float crest = ${switchCrest.toFixed(3)};
  float pull = t < crest ? smoothstep(0.0, crest, t) : 1.0 - 0.4 * smoothstep(crest, arrival, t);
  pull *= pull;
  /* Along the travel and across it: the axis the camera mostly moves on. */
  vec2 along = abs(aim.x) >= abs(aim.y) ? vec2(aim.x < 0.0 ? -1.0 : 1.0, 0.0) : vec2(0.0, aim.y < 0.0 ? -1.0 : 1.0);
  vec2 across = along.yx;
  /* Each macroblock shows the picture from a vector away, in whole steps, as one predicted from a stale frame does. */
  float far = (0.2 + 0.8 * hash(block.yx + 3.1)) * 96.0 * pull;
  vec2 d = p + along * (floor(far / 4.0 + 0.5) * 4.0);
  float a = dot(d, along);
  float c = dot(d, across);
  /* In some stripes the slice ahead is held and drawn again and again behind it: a streak the way the picture moves. */
  float held = hash(vec2(floor(c / 16.0), dot(block, along)) + 1.7);
  float run = 16.0 * floor(clamp((held - 0.7) / 0.3, 0.0, 1.0) * pull * 4.99);
  if (run > 0.0) a = (floor(a / run) + 1.0) * run - 4.0 + mod(a, 4.0);
  d = along * a + across * c;
  /* Coarser the faster it goes: 1 unit to 2, 4 and 8. */
  float cell = exp2(floor(pull * 3.999));
  vec2 at = (cell > 1.0 ? (floor(d / cell) + 0.5) * cell : d) * unit;
  vec2 split = along * (6.0 * pull * unit);
  vec3 seen = vec3(backdrop(at + split).r, backdrop(at).g, backdrop(at - split).b);
  return vec4(mix(seen, ink.rgb, 0.14 * pull * hash(block + 1.9) * ink.a), 1.0);
}
`,
});

/**
 * `pixel`, between workspaces and to and from the canvas: the picture binned.
 * It coarsens a size at a time, 1 unit to 2, 4, 8 and 16, as the camera
 * leaves, and refines back the same way as it lands, in its own colors. Each
 * size comes and goes cell by cell in the order of an ordered dither, and the
 * macroblocks take their turn across the screen, so the sizes pass as a front.
 *
 * A pixel takes sixteen samples of what is behind in cells of 8 and 16 units,
 * four in cells of 4, one in cells of 2, and none while it is whole.
 */
export const switchPixel = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  vec2 block = floor(p / 32.0);
  float steps = swell(local((block + 0.5) * 32.0 * unit, 0.3)) * 4.999;
  if (steps <= 0.0) return vec4(0.0);
  /* The size it is at, and over the second half of a step the next one, which its cells take in the dither's order. */
  float cell = exp2(floor(steps));
  float next = smoothstep(0.45, 1.0, fract(steps));
  if (cell < 16.0 && bayer4(floor(p / (2.0 * cell))) < next) cell *= 2.0;
  if (cell < 2.0) return vec4(0.0);
  vec2 at = (floor(p / cell) + 0.5) * cell * unit;
  if (cell < 4.0) return vec4(backdrop(at).rgb, 1.0);
  /* The cell's own color: what is behind taken at the middles of its quarters, or of its sixteenths. */
  float taps = cell < 8.0 ? 2.0 : 4.0;
  float apart = cell * unit / taps;
  vec2 first = at - vec2(0.5 * (taps - 1.0) * apart);
  vec3 sum = vec3(0.0);
  for (int row = 0; row < 4; row++) {
    for (int column = 0; column < 4; column++) {
      vec2 tap = vec2(float(column), float(row));
      if (tap.x < taps && tap.y < taps) sum += backdrop(first + tap * apart).rgb;
    }
  }
  return vec4(sum / (taps * taps), 1.0);
}
`,
});

/**
 * `dither`, between workspaces and to and from the canvas: for a moment the
 * picture is in two of the theme's colors, an ordered dither of `paper` and
 * `ink` in dots of 2 units, by how light each dot is between the two. It comes
 * and goes through the threshold of a coarser dither, in tiles of 4 units, as
 * a front that crosses the screen: a halftone that thickens until all of the
 * picture is in two tones, and thins again from where it began.
 *
 * A pixel takes one sample of what is behind while it is in two tones, and
 * none while it is not.
 */
export const switchDither = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float unit = unit_size();
  vec2 p = position / unit;
  vec2 tile = floor(p / 4.0);
  float t = local((tile + 0.5) * 4.0 * unit, 0.3);
  /* How many of the tiles here are in two tones: all of them through the middle of the play. */
  float cover = min(smoothstep(0.0, 0.22, t), 1.0 - smoothstep(0.62, 1.0, t));
  if (bayer8(tile) >= cover) return vec4(0.0);
  vec2 spot = floor(p / 2.0);
  vec3 seen = backdrop((spot + 0.5) * 2.0 * unit).rgb;
  /* How light the dot is from the paper to the ink, whichever of them is the lighter. */
  float from = dot(paper.rgb, luma);
  float span = dot(ink.rgb, luma) - from;
  span = abs(span) < 0.2 ? (span < 0.0 ? -0.2 : 0.2) : span;
  float tone = clamp((dot(seen, luma) - from) / span, 0.0, 1.0);
  tone = sqrt(tone * sqrt(tone));
  return vec4(mix(paper.rgb, ink.rgb, step(bayer4(spot), tone)), 1.0);
}
`,
});

/**
 * `warp`, to and from the canvas: the jump, through a lens. What is behind
 * streaks along the lines out of the middle of the screen, not at all in the
 * middle and most in the corners, and its colors part along the streak, red
 * to one end and blue to the other. Going out to the canvas (`leap` 1) the
 * picture is pushed outward, and coming back (-1) it is pulled in.
 *
 * A pixel takes twelve samples of what is behind while it plays, each pixel's
 * a little off its neighbours' so the streak is even.
 */
export const switchWarp = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `
const float crest = ${switchCrest.toFixed(3)};
vec4 paint(vec2 position) {
  float strength = go < crest ? smoothstep(0.0, crest, go) : 1.0 - smoothstep(crest, 1.0, go);
  if (strength <= 0.0) return vec4(0.0);
  vec2 middle = 0.5 * size;
  vec2 from = position - middle;
  float far = dot(from, from) / dot(middle, middle);
  /* How long the streak is here, as a part of the way from the middle. */
  float reach = leap * strength * (0.012 + 0.1 * far);
  float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0);
  vec3 weight = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float k = (float(i) + start) / 12.0;
    vec3 share = vec3(1.0 - k, 1.0 - abs(2.0 * k - 1.0), k);
    sum += backdrop(middle + from * (1.0 - reach * k)).rgb * share;
    weight += share;
  }
  return vec4(sum / weight, 1.0);
}
`,
});

/**
 * `dots`, to and from the canvas: the picture goes into the canvas's own dot
 * grid and comes back out of it. A ring opens from the middle of the screen
 * going out, and closes on it coming back; where it passes, the picture is
 * cut into the cells of a grid, each a round dot of the one color the picture
 * has there. The dots shrink to the size of the grid's and take on `ink`,
 * `paper` between them, red and blue parting along the way out of the middle:
 * for a moment that part of the screen is the canvas's bare ground. Then they
 * grow back into the picture the camera has arrived at.
 *
 * A pixel takes three samples of what is behind while the ring is on it, and
 * none before and after.
 */
export const switchDots = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float pitch = 20.0 * unit_size();
  vec2 center = (floor(position / pitch) + 0.5) * pitch;
  float strength = swell(local(center, 0.6));
  if (strength <= 0.0) return vec4(0.0);
  /* The dot: from wider than its cell, the whole picture, down to a dot of the grid. */
  float radius = mix(0.75, 0.17, strength) * pitch;
  float cover = clamp((radius - length(position - center)) / pixel + 0.5, 0.0, 1.0);
  /* Its color: the picture here, then the one color of its cell, then partly the ink. */
  vec2 at = mix(position, center, smoothstep(0.0, 0.3, strength));
  vec2 out_of = normalize(center - 0.5 * size + 0.001);
  vec2 split = out_of * (strength * 7.0 * pitch / 20.0);
  vec3 seen = vec3(backdrop(at + split).r, backdrop(at).g, backdrop(at - split).b);
  vec3 dot_color = mix(seen, ink.rgb, 0.6 * smoothstep(0.5, 1.0, strength));
  float ground = smoothstep(0.0, 0.35, strength);
  return vec4(dot_color * cover + paper.rgb * ground * (1.0 - cover), cover + ground * (1.0 - cover));
}
`,
});

/**
 * `ripple`, between workspaces and to and from the canvas: the picture seen
 * through water. Rings run out of the middle of the screen going out to the
 * canvas and into it coming back, and between workspaces waves cross it the
 * way the camera travels; the picture bends on them, red a little more than
 * blue, and their crests catch `ink`.
 *
 * A pixel takes three samples of what is behind while it plays.
 */
export const switchRipple = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float strength = swell(go);
  if (strength <= 0.0) return vec4(0.0);
  float unit = unit_size();
  vec2 from = position - 0.5 * size;
  /* The way the waves run here, and how far along it this place is. */
  vec2 way = leap != 0.0 ? normalize(from + 0.001) : normalize(aim + vec2(0.0001, 0.0));
  float wave = sin(dot(from, way) / (18.0 * unit) - (leap < 0.0 ? -30.0 : 30.0) * go);
  vec2 push = way * (wave * strength * 14.0 * unit);
  vec3 seen = vec3(behind(position + 1.3 * push).r, behind(position + push).g, behind(position + 0.7 * push).b);
  float crest = max(wave, 0.0);
  return vec4(min(seen + ink.rgb * (0.2 * crest * crest * strength * ink.a), 1.0), 1.0);
}
`,
});

/**
 * `tape`, between workspaces: the picture off a worn tape. Bands of it slip
 * sideways, most a little and a few far, anew many times over the play; a
 * tracking bar full of snow rolls up the screen and tears the rows it is on;
 * the colors bleed apart sideways and every third line is dimmed.
 *
 * A pixel takes three samples of what is behind while it plays.
 */
export const switchTape = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float strength = swell(go);
  if (strength <= 0.0) return vec4(0.0);
  float unit = unit_size();
  float y = position.y / unit;
  float tick = floor(go * 28.0);
  /* Bands of 24 units, each slipping its own way: the cube keeps most of them near where they were. */
  float slip = 2.0 * hash(vec2(floor(y / 24.0), tick)) - 1.0;
  slip = slip * slip * slip * 70.0;
  /* The tracking bar, from the foot of the screen to its top, tearing its rows two units at a time. */
  float bar = 1.0 - smoothstep(0.0, 46.0 * unit, abs(position.y - (1.1 - 1.2 * go) * size.y));
  float tear = bar * 110.0 * (hash(vec2(floor(y / 2.0), tick)) - 0.35);
  float wobble = 3.0 * sin(y / 9.0 + go * 44.0);
  vec2 at = position + vec2((slip + tear + wobble) * strength * unit, 0.0);
  vec2 split = vec2(5.0 * strength * unit, 0.0);
  vec3 seen = vec3(behind(at + split).r, behind(at).g, behind(at - split).b);
  seen *= 1.0 - 0.24 * strength * step(0.5, fract(y / 3.0));
  float snow = step(0.8, hash(floor(position / (2.0 * unit)) + tick)) * bar * strength;
  return vec4(mix(seen, vec3(0.92), 0.65 * snow), 1.0);
}
`,
});

/**
 * `swirl`, to and from the canvas: the picture stirred. It turns about the
 * middle of the screen, most at the middle and not at all at the corners, one
 * way going out to the canvas and the other coming back, red a little ahead
 * of the turn and blue a little behind, and unwinds as the camera lands.
 *
 * A pixel takes three samples of what is behind while it plays.
 */
export const switchSwirl = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec3 stirred(vec2 from, float angle) {
  vec2 at = 0.5 * size + vec2(cos(angle) * from.x - sin(angle) * from.y, sin(angle) * from.x + cos(angle) * from.y);
  /* What the turn brings in from beyond the screen is the dark of the paper. */
  vec2 past = max(max(-at, at - size), 0.0);
  return mix(backdrop(clamp(at, vec2(0.0), size)).rgb, paper.rgb * 0.5, smoothstep(0.0, 24.0 * unit_size(), max(past.x, past.y)));
}
vec4 paint(vec2 position) {
  float strength = swell(go);
  if (strength <= 0.0) return vec4(0.0);
  vec2 from = position - 0.5 * size;
  float near = 1.0 - min(length(from) / length(0.5 * size), 1.0);
  float angle = (leap < 0.0 ? -2.6 : 2.6) * strength * near * near;
  return vec4(stirred(from, 1.07 * angle).r, stirred(from, angle).g, stirred(from, 0.93 * angle).b, 1.0);
}
`,
});

/**
 * `slats`, between workspaces: the screen as a board of slats that turn over.
 * Each slat, 72 units across the travel, turns about its own middle until it
 * is edge on and on round to face you again, darker the further it is turned,
 * `paper` in the gaps it opens and `ink` along its edge; they go one after
 * another, the way the picture moves. Out to the canvas they turn from the
 * middle of the screen outward.
 *
 * A pixel takes one sample of what is behind while its slat turns.
 */
export const switchSlats = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float unit = unit_size();
  float slat = 72.0 * unit;
  vec2 along = leap != 0.0 || abs(aim.x) >= abs(aim.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  float a = dot(position, along);
  float middle = (floor(a / slat) + 0.5) * slat;
  float t = local(along * middle + along.yx * 0.5 * size, 0.55);
  if (t <= 0.0 || t >= 1.0) return vec4(0.0);
  t = t * t * (3.0 - 2.0 * t);
  float facing = abs(cos(3.14159265 * t));
  float v = (a - middle) / max(facing, 0.02);
  if (abs(v) > 0.5 * slat) return vec4(paper.rgb * 0.55, 1.0);
  vec3 seen = behind(position + along * (middle + v - a));
  float edge = smoothstep(0.5 * slat - 2.0 * unit / max(facing, 0.02), 0.5 * slat, abs(v)) * (1.0 - facing);
  return vec4(mix(seen * (0.3 + 0.7 * facing), ink.rgb, 0.85 * edge * ink.a), 1.0);
}
`,
});

/**
 * `prism`, between workspaces: the picture through a prism. Its colors part
 * along the travel into a smear, red drawn ahead and blue left behind, widest
 * where the camera is fastest, and close up as it lands. To and from the
 * canvas they part along the lines out of the middle instead.
 *
 * A pixel takes twelve samples of what is behind while it plays, each pixel's
 * a little off its neighbours' so the smear is even.
 */
export const switchPrism = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float strength = swell(go);
  if (strength <= 0.0) return vec4(0.0);
  vec2 span = leap != 0.0
    ? (position - 0.5 * size) * (0.16 * leap * strength)
    : normalize(aim + vec2(0.0001, 0.0)) * (150.0 * strength * unit_size());
  float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0);
  vec3 weight = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float k = (float(i) + start) / 12.0;
    vec3 share = vec3(1.0 - k, 1.0 - abs(2.0 * k - 1.0), k);
    share *= share;
    sum += behind(position + span * (k - 0.5)) * share;
    weight += share;
  }
  return vec4(sum / weight, 1.0);
}
`,
});

/**
 * `tube`, to and from the canvas: a picture tube switched off and on again.
 * The picture closes to a bright line across the middle of the screen and
 * the line to a point, the dark of the tube around it; then it opens the
 * same way back, on the place the camera has gone to.
 *
 * A pixel takes one sample of what is behind while it plays.
 */
export const switchTube = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float strength = swell(go);
  if (strength <= 0.0) return vec4(0.0);
  vec2 middle = 0.5 * size;
  vec2 from = position - middle;
  /* How tall and how wide the picture still is: it flattens first, and only then narrows. */
  float tall = 1.0 - 0.996 * smoothstep(0.0, 0.72, strength);
  float wide = 1.0 - 0.92 * smoothstep(0.6, 1.0, strength);
  vec2 at = from / vec2(wide, tall);
  vec3 dark = paper.rgb * 0.1;
  if (abs(at.x) > middle.x || abs(at.y) > middle.y) {
    /* The line's glow on the glass above and below it. */
    float glow = exp(-abs(from.y) / (0.012 * size.y)) * (1.0 - smoothstep(wide * middle.x, wide * middle.x * 1.15 + 1.0, abs(from.x)));
    return vec4(dark + vec3(0.55) * glow * smoothstep(0.4, 0.9, strength), 1.0);
  }
  vec3 seen = backdrop(middle + at).rgb;
  return vec4(mix(seen, vec3(1.0), 0.9 * smoothstep(0.3, 1.0, strength)), 1.0);
}
`,
});

/**
 * `facet`, between workspaces and to and from the canvas: the picture through
 * cut glass. The screen is in triangles of 96 units; each shows the picture
 * from its own middle, a little nearer and a step aside, lit or shaded as it
 * is tilted, a few of them in `ink`. They come and go in their turn across the
 * screen, and the glass is smooth again where the camera lands.
 *
 * A pixel takes one sample of what is behind while its triangle is cut.
 */
export const switchFacet = paintShader({
  uniforms: switchUniforms,
  reads: { backdrop: true },
  gate: "go",
  source: `${switchParts}
vec4 paint(vec2 position) {
  float cell = 96.0 * unit_size();
  /* The triangle here: squares of a cell, each cut along one of its diagonals. */
  vec2 square = floor(position / cell);
  vec2 f = fract(position / cell);
  bool falling = hash(square + 11.0) > 0.5;
  float side = falling ? step(f.x + f.y, 1.0) : step(f.y, f.x);
  vec2 third = falling ? (side > 0.5 ? vec2(1.0, 1.0) : vec2(2.0, 2.0)) : (side > 0.5 ? vec2(2.0, 1.0) : vec2(1.0, 2.0));
  vec2 centre = (square + third / 3.0) * cell;
  float strength = swell(local(centre, 0.5));
  if (strength <= 0.0) return vec4(0.0);
  float chance = hash(square * 2.0 + side + 3.7);
  vec2 aside = (vec2(hash(square + side + 1.3), chance) - 0.5) * (0.7 * strength * cell);
  vec3 seen = behind(centre + (position - centre) * (1.0 - 0.5 * strength) + aside);
  seen *= 1.0 + (chance - 0.5) * 0.7 * strength;
  return vec4(min(mix(seen, ink.rgb, 0.22 * strength * step(0.72, chance) * ink.a), 1.0), 1.0);
}
`,
});

/**
 * An effect for a change, in config.ts: one of the names, or GLSL of your
 * own, alone or with how long it plays. Your own defines
 * `vec4 paint(vec2 p)`, the color over the screen at P, premultiplied, with
 * `backdrop(p)` what is behind there, `size` the screen's size and `go` the
 * play from 0 to 1; draw nothing at both ends. `aim`, `leap`, `paper`, `ink`
 * (and `accent`, the same) are as above, and `turn`, `local`, `swell`, `hash`,
 * `bayer4`, `bayer8` and `behind` are there to use.
 */
export type SwitchEffect =
  | "none"
  | "glitch"
  | "pixel"
  | "dither"
  | "warp"
  | "dots"
  | "ripple"
  | "tape"
  | "swirl"
  | "slats"
  | "prism"
  | "tube"
  | "facet"
  | (string & {})
  | { shader: string; seconds?: number };

/** A change's effect to play: its shader, and how long it plays, in seconds. */
export interface SwitchKind {
  shader: Shader;
  seconds: number;
  /** Whether it only plays out to the canvas and back: between workspaces it would show nothing, and only hold the change up. */
  canvasOnly?: boolean;
  /**
   * Where in its play it hides the most of the screen at once, where a workspace that does not travel changes:
   * its height, switchCrest, unless it crosses the screen as a front, which covers its far side later.
   */
  swap?: number;
}

/**
 * How long each plays is the camera's flight and a little more, so that the
 * last of it resolves over a picture that has all but landed.
 */
const switchNamed: Record<string, SwitchKind> = {
  glitch: { shader: switchGlitch, seconds: 0.66, swap: 0.36 },
  pixel: { shader: switchPixel, seconds: 0.58, swap: 0.35 },
  dither: { shader: switchDither, seconds: 0.62, swap: 0.44 },
  warp: { shader: switchWarp, seconds: 0.54, canvasOnly: true },
  dots: { shader: switchDots, seconds: 0.78, swap: 0.375 },
  ripple: { shader: switchRipple, seconds: 0.8 },
  tape: { shader: switchTape, seconds: 0.7 },
  swirl: { shader: switchSwirl, seconds: 0.72 },
  slats: { shader: switchSlats, seconds: 0.76, swap: 0.5 },
  prism: { shader: switchPrism, seconds: 0.6 },
  tube: { shader: switchTube, seconds: 0.8 },
  facet: { shader: switchFacet, seconds: 0.76, swap: 0.37 },
};

/** Shaders written in the config, by their source: a save that leaves one as it was makes nothing new. */
const switchWritten = new Map<string, Shader>();

/** The names that play no shader: "none", "zoom" (the canvas's plain flight), and "slide" of older configs. */
const switchPlain = new Set(["", "none", "zoom", "slide"]);
/** The names already warned of: a config read on every change says it once. */
const switchWarned = new Set<string>();

/** The effect EFFECT names or is, or null for one that plays no shader; a name that is none of them is said once and is none. */
export function switchKind(effect: SwitchEffect): SwitchKind | null {
  const source = typeof effect === "string" ? effect : effect.shader;
  const seconds = typeof effect === "string" ? undefined : effect.seconds;
  const known = switchNamed[source.trim()];
  if (known) return seconds ? { ...known, seconds } : known;
  if (switchPlain.has(source.trim())) return null;
  if (!source.includes("paint")) {
    if (!switchWarned.has(source)) {
      switchWarned.add(source);
      console.error(`[omarchy] effects: "${source.trim()}" is no effect (none, zoom, ${Object.keys(switchNamed).join(", ")}, or GLSL with paint); using none`);
    }
    return null;
  }
  let shader = switchWritten.get(source);
  if (!shader) {
    shader = paintShader({
      uniforms: switchUniforms,
      reads: { backdrop: true },
      gate: "go",
      source: `${switchParts}#define accent ink\n${source}`,
    });
    switchWritten.set(source, shader);
  }
  return { shader, seconds: seconds ?? 0.6 };
}

/** The effect EFFECT names for a change between workspaces: none for one that plays only to the canvas and back. */
export function workspaceKind(effect: SwitchEffect): SwitchKind | null {
  const kind = switchKind(effect);
  return kind?.canvasOnly ? null : kind;
}

/**
 * A node's use of SHADER, an effect for a change, under ID, waiting at the
 * start of its play: animate its `go` from 0 to 1 to play it once. AIM is the
 * way the camera travels, and LEAP whether it goes out to the canvas (1),
 * comes back (-1) or neither (0).
 */
export function switchShading(look: Look, shader: Shader, id: string, aim: readonly [number, number], leap: number): Shading {
  // Where it is aimed is set as a play starts; only its colors move, with the theme.
  return {
    id,
    shader,
    uniforms: { go: 0, aim, leap, paper: look.color.background, ink: look.color.accent },
    transition: { default: instant, paper: look.motion.theme, ink: look.motion.theme },
  };
}
