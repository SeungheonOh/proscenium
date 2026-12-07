/**
 * Voice Assistant shaders: clean, warm and quiet, after the operating system of the film "Her".
 * - `voiceOrbShader`: one cream line of one width, color and opacity, and the soft shade it
 *   casts; nothing around it. Only its shape moves: listening and speaking it is a figure of
 *   eight the voice rings like a string, thinking it winds into a helix, acting it settles into
 *   a beating circle, muted it lies flat.
 * - `voiceAuraShader`: the little light that falls on the screen: a faint warmth along its
 *   edges and up from the bottom, and a thin ring wherever the assistant touches.
 *
 * Speeds never depend on the state: states blend the loop's shapes, so a change of state never
 * spins or jumps anything. Both gate on `presence`: closed, they draw nothing and cost nothing.
 */

import { paintShader } from "proscenium";
import { mix, type Look } from "../style.js";

const glslClean = `
const float TAU = 6.28318530718;

float fx_dither() {
  return (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}

/* Coverage of a line W wide around distance 0, and of everything below distance 0. */
float fx_stroke(float d, float w, float aa) {
  return 1.0 - smoothstep(w * 0.5 - aa * 0.5, w * 0.5 + aa * 0.5, abs(d));
}
float fx_below(float d, float aa) { return 1.0 - smoothstep(-aa * 0.5, aa * 0.5, d); }

/* Premultiplied layers: paint laid over, and light added. */
vec4 fx_over(vec4 dst, vec3 c, float a) {
  a = clamp(a, 0.0, 1.0);
  return dst * (1.0 - a) + vec4(c * a, a);
}
vec4 fx_lit(vec4 dst, vec3 c, float a) {
  a = max(a, 0.0);
  return dst + vec4(c * a, a * 0.5);
}

/* The color of the state: listening, thinking and speaking are shades of one warmth. */
vec3 fx_state_tint(vec4 st, vec3 listen_c, vec3 think_c, vec3 speak_c) {
  vec3 c = mix(listen_c, think_c, clamp(st.y, 0.0, 1.0));
  return mix(c, speak_c, clamp(st.z, 0.0, 1.0));
}

vec3 fx_mute(vec3 c, float m) {
  return mix(c, vec3(dot(c, vec3(0.30, 0.55, 0.15))) * 0.62 + 0.10, m * 0.8);
}
`;

/** How far the warmth along the screen's edges reaches, and how high it rises from the bottom. */
const auraEdge = 96;
const auraWash = 240;

/**
 * The light on the screen. Uniforms (10): presence, level, bands, state, muted, primary,
 * secondary, tertiary, actionPos, actionWave.
 */
export const voiceAuraShader = paintShader({
  uniforms: {
    presence: 1,
    level: 1,
    bands: 4,
    state: 4,
    muted: 1,
    primary: 4,
    secondary: 4,
    tertiary: 4,
    actionPos: 2,
    actionWave: 1,
  },
  reads: { time: true },
  gate: "presence",
  // Without a ring the middle of the screen is empty, and is neither drawn nor repainted.
  hole: { inset: { pad: [auraEdge, auraEdge, auraEdge, auraWash] }, when: "actionWave" },
  source: `${glslClean}
const float EDGE = ${auraEdge.toFixed(1)};
const float WASH = ${auraWash.toFixed(1)};

vec4 paint(vec2 position) {
  vec2 S = max(size, vec2(1.0));
  vec2 p = position;
  vec2 c = min(p, S - p);
  float d = min(c.x, c.y);
  float up = S.y - p.y;
  bool ring_on = actionWave > 0.001 && actionWave < 0.999;
  if (d > EDGE && up > WASH && !ring_on) return vec4(0.0);

  float open = presence * presence * (3.0 - 2.0 * presence);
  float energy = level * (1.0 - muted * 0.85);
  float think_w = clamp(state.y, 0.0, 1.0);
  float act_w = clamp(state.w, 0.0, 1.0);
  vec3 base = fx_mute(fx_state_tint(state, primary.rgb, tertiary.rgb, secondary.rgb), muted);
  float breath = mix(1.0, 0.78 + 0.22 * sin(time * 1.3), think_w);

  vec4 acc = vec4(0.0);

  /* 1. A faint warmth along the edges of the glass, shifting into a subtle colored glow while acting. */
  if (d <= EDGE) {
    float perim = 0.5 + 0.5 * sin(atan(p.y - S.y * 0.5, p.x - S.x * 0.5) * 2.0 - time * 1.4);
    vec3 act_col = mix(secondary.rgb, tertiary.rgb, perim);
    vec3 edge_col = mix(base, act_col, act_w);
    float act_pulse = 0.86 + 0.14 * sin(time * 2.4);
    float edge_reach = 20.0 + 22.0 * energy + 26.0 * act_w;
    float warm = exp(-d / edge_reach) * ((0.045 + 0.15 * energy) * breath + 0.22 * act_w * act_pulse);
    float rim = exp(-d / 3.2) * 0.24 * act_w * act_pulse;
    acc = fx_lit(acc, edge_col, (warm + rim) * (1.0 - smoothstep(EDGE * 0.55, EDGE, d)));
  }

  /* 2. And up from the bottom, where the line sits, rising with the voice. */
  if (up <= WASH) {
    vec2 e = vec2((p.x - S.x * 0.5) / (S.x * 0.30 * mix(0.5, 1.0, open)), up / (110.0 + 90.0 * energy));
    float wash = exp(-dot(e, e) * 1.6) * (0.06 + 0.20 * energy) * breath;
    acc = fx_lit(acc, base, wash * (1.0 - smoothstep(WASH * 0.6, WASH, up)));
  }

  /* 3. Where it touches the screen: one thin ring opening out, and a soft point. */
  if (ring_on) {
    /* The wave eases out hard; this is about linear in time again. */
    float tl = clamp(-log2(max(1.0 - actionWave, 0.001)) * 0.1, 0.0, 1.0);
    float dr = length(p - actionPos);
    float ease = 1.0 - (1.0 - tl) * (1.0 - tl);
    float fade = (1.0 - tl) * smoothstep(0.0, 0.05, tl);
    vec3 cream = mix(base, vec3(1.0, 0.97, 0.93), 0.82);
    float r1 = 9.0 + 52.0 * ease;
    acc = fx_lit(acc, base, exp(-abs(dr - r1) / 9.0) * 0.16 * fade);
    acc = fx_over(acc, cream, fx_stroke(dr - r1, 1.6, pixel) * 0.9 * fade);
    acc = fx_over(acc, cream, fx_below(dr - 3.2, pixel) * 0.9 * fade);
  }

  acc *= open * mix(1.0, 0.5, muted);
  acc.a = clamp(acc.a, 0.0, 1.0);
  acc.rgb = clamp(acc.rgb + fx_dither() * step(0.002, acc.a), 0.0, 1.0);
  return acc;
}
`,
});

/**
 * The line. Uniforms (10): presence, level, bands, state, muted, hover, primary, secondary,
 * tertiary, ink.
 */
export const voiceOrbShader = paintShader({
  uniforms: {
    presence: 1,
    level: 1,
    bands: 4,
    state: 4,
    muted: 1,
    hover: 1,
    primary: 4,
    secondary: 4,
    tertiary: 4,
    ink: 4,
  },
  reads: { time: true },
  gate: "presence",
  // The line swings a little past its box when the voice is loud.
  extent: { pad: 20 },
  source: `${glslClean}
const float LINE = 0.030; /* the line's width, in half boxes */

/* How far P is from the segment A..B. */
float fx_segment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0));
}

vec2 fx_turn(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

/*
 * The loop at U. Three figures blended by W, the
 * weights of the eight, the helix and the circle, each alive on its own:
 * - the eight turns about its long axis while its crossing wanders and its width breathes, and
 *   every band of the voice rings a harmonic that runs along the line;
 * - the helix winds between three and five turns as a swell travels down it;
 * - the circle beats, and a ripple runs around it.
 * The whole figure sways, leans with the voice and grows with its level.
 */
vec2 fx_loop(float u, float t, vec3 w, vec4 b, float swell, float flat_f) {
  float su = sin(u);

  float a8 = 2.0 * u - t * 0.9 + 0.55 * sin(t * 0.6);
  float tall = (0.18 + 0.05 * sin(t * 1.3) + 0.26 * swell) * flat_f;
  float ring = 0.110 * b.x * sin(3.0 * u + t * 3.1) + 0.085 * b.y * sin(4.0 * u - t * 4.3)
             + 0.060 * b.z * sin(6.0 * u + t * 5.9) + 0.040 * b.w * sin(9.0 * u - t * 7.7);
  float idle = 0.030 * sin(3.0 * u + t * 1.1) * flat_f;
  vec2 eight = vec2((0.76 + 0.06 * sin(t * 0.8)) * su + 0.035 * sin(2.0 * u - t * 1.7) * flat_f,
                    tall * sin(a8) + ring * swell * flat_f + idle);

  float a3 = 3.0 * u - t * 2.0;
  float a5 = 5.0 * u - t * 2.6;
  float wind = 0.5 + 0.5 * sin(t * 0.7);
  float pass = 0.72 + 0.28 * sin(u - t * 1.5);
  vec2 helix = vec2((0.78 + 0.07 * sin(t * 2.0)) * su, 0.30 * pass * mix(sin(a3), sin(a5), wind));

  float rc = 0.50 + 0.035 * sin(t * 4.0) + 0.045 * sin(3.0 * u - t * 5.0);
  vec2 circle = vec2(rc * su, -rc * cos(u));

  vec2 p = (eight * w.x + helix * w.y + circle * w.z) / max(w.x + w.y + w.z, 0.001);
  return fx_turn(p, 0.09 * sin(t * 0.7) + 0.22 * (b.x - b.z) * swell) * (1.0 + 0.08 * swell);
}

vec4 paint(vec2 position) {
  float span = max(min(size.x, size.y) * 0.5, 1.0);
  float open = presence * presence * (3.0 - 2.0 * presence);
  vec2 uv = (position - size * 0.5) / (span * mix(0.6, 1.0, open));
  float aa = pixel / span;

  float energy = level * (1.0 - muted * 0.88);
  float listen_w = clamp(state.x, 0.0, 1.0);
  float think_w = clamp(state.y, 0.0, 1.0);
  float speak_w = clamp(state.z, 0.0, 1.0);
  float act_w = clamp(state.w, 0.0, 1.0);

  /* One line of one width, one color and one opacity; only its shape moves. Under it, the soft shade it casts. */
  vec3 w = vec3(listen_w + speak_w + 0.0001, think_w, act_w);
  float swell = energy * (0.55 * listen_w + speak_w + 0.35 * think_w + 0.35 * act_w);
  float flat_f = mix(1.0, 0.06, muted);
  float near = 10.0;
  float fell = 10.0;
  vec2 prev = fx_loop(0.0, time, w, bands, swell, flat_f);
  for (int i = 1; i <= 72; i++) {
    vec2 cur = fx_loop(float(i) * (TAU / 72.0), time, w, bands, swell, flat_f);
    near = min(near, fx_segment(uv, prev, cur));
    fell = min(fell, fx_segment(uv - vec2(0.010, 0.028), prev, cur));
    prev = cur;
  }

  vec4 acc = fx_over(vec4(0.0), vec3(0.0), (1.0 - smoothstep(0.0, 0.085, fell)) * 0.26);
  acc = fx_over(acc, ink.rgb, fx_stroke(near, LINE, aa));

  acc *= open;
  acc.a = clamp(acc.a, 0.0, 1.0);
  acc.rgb = clamp(acc.rgb + fx_dither() * step(0.002, acc.a), 0.0, 1.0);
  return acc;
}
`,
});

/**
 * One warmth and its neighbors, from the Omarchy look: coral listening, rosier speaking, amber
 * thinking, and the cream of the line.
 */
export function voicePalette(look: Look): { primary: string; secondary: string; tertiary: string; ink: string } {
  const { color } = look;
  // Half the look's own warm reds, half the coral this is after, so it sits in any theme and is still itself.
  const coral = mix(mix(color.red, color.orange, 0.5), "#dc5a44", 0.5);
  return {
    primary: coral,
    secondary: mix(coral, color.red, 0.45),
    tertiary: mix(coral, color.yellow, 0.4),
    ink: mix("#fff6ec", color.bright, 0.12),
  };
}
