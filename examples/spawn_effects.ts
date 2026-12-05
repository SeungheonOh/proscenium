/**
 * Tasteful, optical-grade GPU window spawn & close `effectShader`s for Proscenium.
 *
 * All 5 effects use `reads: { backdrop: true }`, `gate: "amount"` (0 GPU cost at rest),
 * and `extent: { uniforms: { margin: 1 } }`:
 *   1. `camo`     — Thermoptic Camo (Canvas World's Ghost-in-the-Shell refractive cloak)
 *   2. `focus`    — Lens Focus (12-tap Vogel-spiral optical bokeh focus pull + subtle glass CA)
 *   3. `fluted`   — Fluted Glass (architectural reeded glass curtain refracting & flattening)
 *   4. `ripple`   — Glass Ripple (calm physical concentric surface-tension refraction rings)
 *   5. `dissolve` — Fine Dissolve (editorial micro-grain veil with delicate hairline glint)
 */

import { effectShader, tween } from "proscenium";
import { noise } from "./lib/effects.js";

export type SpawnEffectId = "camo" | "focus" | "fluted" | "ripple" | "dissolve";

const sharedHelpers = `${noise}
float rounded_box(vec2 p, vec2 half_size, float r) {
  vec2 q = abs(p) - half_size + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
float lightness(vec2 p) {
  return dot(content(p).rgb, vec3(0.299, 0.587, 0.114));
}
`;

/** 1. Thermoptic Camo — Canvas World's exact Ghost-in-the-Shell optical cloak. */
export const camoSpawnShader = effectShader({
  uniforms: { amount: 1, margin: 1 },
  extent: { uniforms: { margin: 1 } },
  reads: { backdrop: true },
  gate: "amount",
  source: `${sharedHelpers}
vec4 effect(vec2 position) {
  vec4 color = content(position);
  vec2 half_size = size * 0.5;
  float d = rounded_box(position - half_size, half_size, min(radius, min(half_size.x, half_size.y)));
  float inside = clamp(0.5 - d / pixel, 0.0, 1.0);

  float cloaked = smoothstep(0.0, 0.55, amount);
  float settle = smoothstep(0.6, 1.0, amount);

  float phase = amount * 6.0;
  vec2 ripple = vec2(noise(position / 46.0 + vec2(phase, 0.0)), noise(position / 46.0 + vec2(13.7, -phase))) - 0.5;
  float rim = exp(-abs(d) / (10.0 * pixel));
  vec2 bend = ripple * (14.0 + 26.0 * rim) * pixel * (1.0 - settle);
  vec3 behind = vec3(
    backdrop(position + bend * 1.08).r,
    backdrop(position + bend).g,
    backdrop(position + bend * 0.92).b
  );
  float e = 2.0 * pixel;
  float edge = length(vec2(
    lightness(position + vec2(e, 0.0)) - lightness(position - vec2(e, 0.0)),
    lightness(position + vec2(0.0, e)) - lightness(position - vec2(0.0, e))
  ));
  vec3 shimmer = vec3(0.55, 0.85, 1.0) * (edge * 0.6 + rim * 0.25);
  vec4 cloak = vec4(behind + shimmer, 1.0) * color.a * (1.0 - settle);

  vec4 body = mix(color, cloak, cloaked);
  vec4 shadow = color * (1.0 - cloaked);
  return mix(shadow, body, inside);
}`,
});

/** 2. Lens Focus — Cinema prime-lens bokeh focus pull with gentle optical breathe & micro-CA. */
export const focusSpawnShader = effectShader({
  uniforms: { amount: 1, margin: 1 },
  extent: { uniforms: { margin: 1 } },
  reads: { backdrop: true },
  gate: "amount",
  source: `${sharedHelpers}
vec4 effect(vec2 position) {
  vec2 half_size = max(size * 0.5, vec2(1.0));
  vec2 local = position - half_size;
  float d = rounded_box(local, half_size, min(radius, min(half_size.x, half_size.y)));
  float inside = clamp(0.5 - d / pixel, 0.0, 1.0);
  vec4 plain = content(position);

  // Subtle optical scale pull (0.95 -> 1.0) as the lens focuses.
  float t = clamp(amount, 0.0, 1.0);
  float ease = t * t * (3.0 - 2.0 * t);
  float invScale = 1.0 / mix(1.0, 0.94, ease);
  vec2 focusedPos = half_size + local * invScale;

  // 12-tap Vogel-spiral disc bokeh blur (clean circular cinema lens defocus).
  float blurR = ease * 18.0 * pixel;
  vec4 acc = vec4(0.0);
  float ca = ease * 3.5 * pixel;
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float rad = sqrt((fi + 0.5) / 12.0) * blurR;
    float ang = fi * 2.3999632; // golden angle
    vec2 off = vec2(cos(ang), sin(ang)) * rad;
    vec2 sp = focusedPos + off;
    vec4 s = content(sp);
    // Subtle lateral chromatic aberration on outer bokeh taps.
    float sr = content(sp + vec2(ca, 0.0)).r;
    float sb = content(sp - vec2(ca, 0.0)).b;
    acc += vec4(mix(s.r, sr, 0.5), s.g, mix(s.b, sb, 0.5), s.a);
  }
  vec4 bokeh = acc / 12.0;

  // Softly refract the live backdrop through the optical lens plane as the window fades out.
  float vis = 1.0 - smoothstep(0.18, 0.95, t);
  float glassRim = exp(-abs(d) / (12.0 * pixel)) * sin(t * 3.14159);
  vec2 norm = normalize(local + vec2(0.001));
  vec3 bg = backdrop(position + norm * glassRim * 10.0 * pixel).rgb;
  vec3 rimSheen = vec3(0.92, 0.96, 1.0) * glassRim * 0.22;

  float outA = max(bokeh.a * vis, glassRim * 0.35);
  vec3 rgb = mix(bg, bokeh.rgb / max(bokeh.a, 0.001), bokeh.a * vis) + rimSheen;
  vec4 body = vec4(rgb * outA, outA);
  vec4 shadow = plain * (1.0 - smoothstep(0.0, 0.55, t));
  return mix(shadow, body, inside);
}`,
});

/** 3. Fluted Glass — Architectural reeded glass curtain refracting and flattening cleanly. */
export const flutedSpawnShader = effectShader({
  uniforms: { amount: 1, margin: 1 },
  extent: { uniforms: { margin: 1 } },
  reads: { backdrop: true },
  gate: "amount",
  source: `${sharedHelpers}
vec4 effect(vec2 position) {
  vec2 half_size = max(size * 0.5, vec2(1.0));
  vec2 local = position - half_size;
  float r = min(radius, min(half_size.x, half_size.y));
  float d = rounded_box(local, half_size, r);
  float inside = clamp(0.5 - d / pixel, 0.0, 1.0);
  vec4 plain = content(position);

  float t = clamp(amount, 0.0, 1.0);
  vec2 uv = clamp(position / max(size, vec2(1.0)), 0.0, 1.0);

  // Silky left-to-right architectural glass sweep.
  float sweep = clamp((t * 1.48 - (1.0 - uv.x) * 0.48), 0.0, 1.0);
  float fluteEnv = sin(sweep * 3.14159);
  float reveal = 1.0 - smoothstep(0.32, 0.88, sweep);

  // Vertical cylindrical glass ribs (architectural fluted glass).
  float pitch = 18.0 * pixel;
  float phase = position.x / pitch * 6.2831853;
  float lensSlope = cos(phase);
  float ribCrest = pow(max(0.0, sin(phase)), 6.0);
  float bendX = lensSlope * (14.0 * fluteEnv + 6.0 * sweep) * pixel;

  // Refract both the live app content and the live backdrop through the vertical glass flutes.
  vec2 appPos = position + vec2(bendX, 0.0);
  vec4 appG = content(appPos);
  float appR = content(appPos + vec2(2.2 * fluteEnv * pixel, 0.0)).r;
  float appB = content(appPos - vec2(2.2 * fluteEnv * pixel, 0.0)).b;
  vec3 refractedApp = vec3(appR, appG.g, appB);

  vec3 refractedBg = vec3(
    backdrop(position + vec2(bendX * 1.15, 0.0)).r,
    backdrop(position + vec2(bendX, 0.0)).g,
    backdrop(position + vec2(bendX * 0.85, 0.0)).b
  );

  // Crisp subtle specular edge along each glass flute + leading curtain edge.
  float leadingEdge = exp(-pow((sweep - 0.52) / 0.14, 2.0)) * (1.0 - smoothstep(0.90, 1.0, t));
  vec3 glassSpec = vec3(0.95, 0.98, 1.0) * (ribCrest * 0.22 * fluteEnv + leadingEdge * 0.18);

  float settle = smoothstep(0.72, 1.0, sweep);
  vec3 glassCol = mix(refractedBg, refractedApp, reveal) + glassSpec;
  float bodyA = appG.a * (1.0 - settle);
  vec4 body = vec4(glassCol * bodyA, bodyA);

  vec4 shadow = plain * (1.0 - smoothstep(0.0, 0.55, t));
  return mix(shadow, body, inside);
}`,
});

/** 4. Glass Ripple — Calm physical concentric surface-tension refraction waves. */
export const rippleSpawnShader = effectShader({
  uniforms: { amount: 1, margin: 1 },
  extent: { uniforms: { margin: 1 } },
  reads: { backdrop: true },
  gate: "amount",
  source: `${sharedHelpers}
vec4 effect(vec2 position) {
  vec2 half_size = max(size * 0.5, vec2(1.0));
  vec2 local = position - half_size;
  float d = rounded_box(local, half_size, min(radius, min(half_size.x, half_size.y)));
  float inside = clamp(0.5 - d / pixel, 0.0, 1.0);
  vec4 plain = content(position);

  float t = clamp(amount, 0.0, 1.0);
  float maxR = length(half_size);
  float dist = length(local);
  float rNorm = dist / max(maxR, 1.0);
  vec2 dir = local / max(dist, 1.0);

  // Clean expanding/contracting water wavefront (no noise mud).
  float front = (1.0 - t) * 1.18;
  float delta = rNorm - front;
  float env = exp(-delta * delta * 26.0) * sin(t * 3.14159);
  float wave = sin(delta * 26.0) * env;
  float slope = cos(delta * 26.0) * env;

  vec2 refractOff = dir * (slope * 18.0 + wave * 6.0) * pixel;
  vec4 appG = content(position - refractOff);
  float appR = content(position - refractOff * 1.12).r;
  float appB = content(position - refractOff * 0.88).b;
  vec3 refractedApp = vec3(appR, appG.g, appB);

  vec3 refractedBg = vec3(
    backdrop(position + refractOff * 1.2).r,
    backdrop(position + refractOff).g,
    backdrop(position + refractOff * 0.8).b
  );

  // Subtle crystal caustic highlight right along the water ridge.
  float caustic = max(0.0, slope) * env * 0.32;
  float rim = exp(-abs(d) / (9.0 * pixel)) * sin(t * 3.14159) * 0.16;
  float mask = 1.0 - smoothstep(-0.08, 0.12, delta);
  float settle = smoothstep(0.84, 1.0, t);

  vec3 col = mix(refractedBg, refractedApp, mask) + vec3(0.88, 0.96, 1.0) * (caustic + rim);
  float outA = max(appG.a * mask, clamp(env * 0.92, 0.0, 1.0)) * (1.0 - settle);
  vec4 body = vec4(col * outA, outA);

  vec4 shadow = plain * (1.0 - smoothstep(0.0, 0.55, t)) * mask;
  return mix(shadow, body, inside);
}`,
});

/** 5. Fine Dissolve — Editorial architectural micro-grain veil with hairline light edge. */
export const dissolveSpawnShader = effectShader({
  uniforms: { amount: 1, margin: 1 },
  extent: { uniforms: { margin: 1 } },
  reads: { backdrop: true },
  gate: "amount",
  source: `${sharedHelpers}
vec4 effect(vec2 position) {
  vec2 half_size = max(size * 0.5, vec2(1.0));
  vec2 local = position - half_size;
  float d = rounded_box(local, half_size, min(radius, min(half_size.x, half_size.y)));
  float inside = clamp(0.5 - d / pixel, 0.0, 1.0);
  vec4 plain = content(position);

  float t = clamp(amount, 0.0, 1.0);
  vec2 uv = clamp(position / max(size, vec2(1.0)), 0.0, 1.0);

  // Subtle upward drift + smooth architectural mist/grain field (velvety, never crunchy).
  float driftY = t * t * 22.0 * pixel;
  vec4 sampleC = content(position + vec2(0.0, driftY));
  float mist = noise(position / (34.0 * pixel) + vec2(0.0, t * 1.4)) * 0.65
             + noise(position / (11.0 * pixel) - vec2(t * 0.8, 0.0)) * 0.35;
  // Sweep smoothly from bottom-to-top blended with soft optical mist.
  float field = (1.0 - uv.y) * 0.62 + mist * 0.38;
  float thresh = t * 1.24 - 0.12;

  float keep = smoothstep(thresh - 0.12, thresh + 0.12, field);
  float edge = exp(-pow((field - thresh) / 0.065, 2.0)) * sin(t * 3.14159);

  // Soft refractive backdrop blur right along the vanishing silk veil.
  vec2 driftRefract = vec2((mist - 0.5) * 14.0 * edge * pixel, -edge * 10.0 * pixel);
  vec3 bg = vec3(
    backdrop(position + driftRefract * 1.1).r,
    backdrop(position + driftRefract).g,
    backdrop(position + driftRefract * 0.9).b
  );
  vec3 edgeGlint = vec3(0.92, 0.96, 1.0) * edge * 0.32;

  float vis = clamp(keep + edge * 0.38, 0.0, 1.0) * (1.0 - smoothstep(0.88, 1.0, t));
  vec3 rgb = mix(bg, sampleC.rgb, keep) + edgeGlint;
  vec4 body = vec4(rgb * sampleC.a * vis, sampleC.a * vis);

  vec4 shadow = plain * (1.0 - smoothstep(0.0, 0.45, t));
  return mix(shadow, body, inside);
}`,
});

export interface SpawnEffectSpec {
  id: SpawnEffectId;
  label: string;
  short: string;
  duration: number;
  shader: typeof camoSpawnShader;
}

export const SPAWN_EFFECTS: readonly SpawnEffectSpec[] = [
  { id: "camo", label: "Thermoptic Camo", short: "Camo", duration: 1.15, shader: camoSpawnShader },
  { id: "focus", label: "Lens Focus", short: "Focus", duration: 1.05, shader: focusSpawnShader },
  { id: "fluted", label: "Fluted Glass", short: "Fluted", duration: 1.15, shader: flutedSpawnShader },
  { id: "ripple", label: "Glass Ripple", short: "Ripple", duration: 1.15, shader: rippleSpawnShader },
  { id: "dissolve", label: "Fine Dissolve", short: "Veil", duration: 1.1, shader: dissolveSpawnShader },
] as const;

export function getSpawnEffect(id: SpawnEffectId): SpawnEffectSpec {
  return SPAWN_EFFECTS.find((e) => e.id === id) ?? SPAWN_EFFECTS[0]!;
}

/**
 * Build the Proscenium `shaders` entry + `initial` target for a window wrapper box.
 * When `isOpening` is true, adds a brief 0.14s delay so freshly launched Wayland apps
 * commit their first painted frame before the optical unveil sweep begins.
 */
export function buildSpawnEffectUse(id: SpawnEffectId, amount: number, margin = 104, isOpening = false) {
  const spec = getSpawnEffect(id);
  return {
    spec,
    use: {
      id: `spawn-${spec.id}`,
      shader: spec.shader,
      uniforms: { amount, margin },
      transition: isOpening
        ? tween(spec.duration, "ease-in-out", { delay: 0.14 })
        : tween(spec.duration, "ease-in-out"),
    },
    hidden: { shaders: { [`spawn-${spec.id}`]: { amount: 1 } } },
  };
}
