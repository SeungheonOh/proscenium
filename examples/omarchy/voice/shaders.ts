/**
 * Voice assistant shaders:
 * - `voiceAuraShader`: full-screen non-interactive perimeter aurora & click-target ripple
 * - `voiceOrbShader`: floating liquid-plasma iridescent glass orb with live backdrop refraction
 * - `voiceWaveShader`: compact multi-harmonic spectral ribbon for the HUD pill
 *
 * All three gate on `presence` so they draw nothing and cost zero GPU when closed,
 * and stay within GLSL ES 1.00 & Proscenium's 16-uniform ceiling.
 */

import { paintShader } from "proscenium";
import { mix, type Look } from "../style.js";

const glslHelpers = `
float voice_dither() {
  return (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}

float voice_hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float voice_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(voice_hash(i + vec2(0.0, 0.0)), voice_hash(i + vec2(1.0, 0.0)), u.x),
    mix(voice_hash(i + vec2(0.0, 1.0)), voice_hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

/* Smooth 3-color iridescent shift modulated by PHASE. */
vec3 voice_palette(float phase, vec3 c1, vec3 c2, vec3 c3) {
  float t = 0.5 + 0.5 * sin(phase);
  float u = 0.5 + 0.5 * cos(phase * 0.73 + 1.4);
  return mix(mix(c1, c2, t), c3, u * 0.55);
}
`;

/**
 * Full-screen reactive edge aura + autonomous action target ripple.
 * Uniforms (10): presence, level, bands, state(listen, think, speak, act),
 * muted, primary, secondary, tertiary, actionPos, actionWave.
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
  reads: { time: true, pointer: true },
  gate: "presence",
  source: `${glslHelpers}
vec4 paint(vec2 position) {
  vec2 res = max(size, vec2(1.0));
  vec2 uv = position / res;
  vec2 p = (position - res * 0.5) / min(res.x, res.y);
  float angle = atan(p.y, p.x);

  float active_energy = level * (1.0 - muted * 0.8);
  float listen_w = state.x;
  float think_w = state.y;
  float speak_w = state.z;
  float act_w = state.w;

  /* Distance in output pixels to the nearest screen edge. */
  float d_left = position.x / pixel;
  float d_right = (res.x - position.x) / pixel;
  float d_top = position.y / pixel;
  float d_bottom = (res.y - position.y) / pixel;
  float edge_px = min(min(d_left, d_right), min(d_top, d_bottom));

  /* Organic audio-driven warp along the perimeter. */
  float speed = 1.1 + think_w * 2.1 + speak_w * 0.8 + act_w * 1.4;
  float wave_a = sin(angle * 3.0 + time * speed) * bands.x;
  float wave_b = sin(angle * 5.0 - time * (speed * 1.37) + 1.3) * bands.y;
  float wave_c = sin(angle * 9.0 + time * (speed * 1.8) + 2.7) * bands.z;
  float wave_d = cos(angle * 13.0 - time * 2.4) * bands.w;
  float harmonic = 0.5 + 0.5 * (wave_a * 0.42 + wave_b * 0.28 + wave_c * 0.18 + wave_d * 0.12);

  /* Bottom-center plume rising subtly behind the floating orb. */
  float dx_center = (uv.x - 0.5) * (res.x / max(res.y, 1.0));
  float bottom_plume = exp(-(dx_center * dx_center) * 7.5) * exp(-max(d_bottom, 0.0) / (110.0 + 135.0 * active_energy + speak_w * 45.0));

  /* Perimeter ribbon thickness grows with voice amplitude & low/mid bands. */
  float reach = 22.0 + 38.0 * active_energy + 26.0 * bands.x + 14.0 * harmonic + speak_w * 16.0;
  float aura = exp(-max(edge_px, 0.0) / max(reach, 1.0));
  float crisp_rim = exp(-max(edge_px, 0.0) / (3.2 + 3.5 * active_energy + act_w * 2.0));

  /* Subtle shimmer near the live cursor along the edge. */
  float ptr_dist = length((position - pointer) / pixel);
  float ptr_glow = exp(-ptr_dist / 160.0) * 0.25 * aura;

  /* Traveling aurora phase around edges, spinning faster while thinking. */
  float phase = angle * (2.0 + think_w * 2.0) + time * (0.9 + think_w * 2.2 + speak_w * 0.7) + harmonic * 2.4;
  vec3 tint = voice_palette(phase, primary.rgb, secondary.rgb, tertiary.rgb);
  if (act_w > 0.01) {
    vec3 act_tint = mix(primary.rgb, vec3(0.22, 0.96, 0.72), 0.55);
    tint = mix(tint, act_tint, clamp(act_w, 0.0, 1.0));
  }
  tint = mix(tint, primary.rgb * 0.65 + vec3(0.18), muted * 0.65);

  float intensity = (aura * (0.16 + 0.34 * active_energy + 0.16 * harmonic) + crisp_rim * (0.28 + 0.45 * active_energy + 0.15 * think_w) + bottom_plume * (0.24 + 0.38 * active_energy) + ptr_glow) * presence;
  intensity *= mix(1.0, 0.38, muted);

  /* Action target sonar ripple when Gemini clicks, drags, or scrolls somewhere on screen. */
  float ripple_alpha = 0.0;
  vec3 ripple_col = primary.rgb;
  if (actionWave > 0.001 && actionWave < 0.999) {
    float w_prog = actionWave;
    float w_fade = (1.0 - w_prog) * (1.0 - w_prog) * smoothstep(0.0, 0.08, w_prog);
    float d_act = length((position - actionPos) / pixel);
    float r1 = 10.0 + w_prog * 96.0;
    float r2 = 4.0 + w_prog * 56.0;
    float ring1 = exp(-pow((d_act - r1) / (2.5 + 3.0 * w_prog), 2.0));
    float ring2 = exp(-pow((d_act - r2) / 2.0, 2.0)) * 0.75;
    float core_dot = exp(-d_act * d_act / 64.0) * (1.0 - w_prog);
    ripple_alpha = clamp((ring1 + ring2 + core_dot) * w_fade * 0.92 * presence, 0.0, 1.0);
    ripple_col = mix(vec3(0.32, 0.98, 0.78), secondary.rgb, w_prog * 0.65);
  }

  float final_alpha = clamp(max(intensity, ripple_alpha), 0.0, 0.92);
  vec3 final_col = mix(tint, ripple_col, clamp(ripple_alpha / max(final_alpha, 0.001), 0.0, 1.0));
  vec3 premul = clamp(final_col + voice_dither() * step(0.002, final_alpha), 0.0, 1.0) * final_alpha;
  return vec4(premul, final_alpha);
}
`,
});

/**
 * Floating centerpiece liquid-plasma iridescent glass orb.
 * Uniforms (10): presence, level, bands, state, muted, hover, blur,
 * primary, secondary, tertiary.
 */
export const voiceOrbShader = paintShader({
  uniforms: {
    presence: 1,
    level: 1,
    bands: 4,
    state: 4,
    muted: 1,
    hover: 1,
    blur: 1,
    primary: 4,
    secondary: 4,
    tertiary: 4,
  },
  reads: { time: true, backdrop: { blur: "blur" }, pointer: true },
  gate: "presence",
  source: `${glslHelpers}
vec4 paint(vec2 position) {
  vec2 center = size * 0.5;
  vec2 delta = (position - center) / pixel;
  float span = max(min(size.x, size.y) * 0.5 / pixel, 1.0);
  vec2 uv = delta / span;
  float dist = length(uv);
  float angle = atan(uv.y, uv.x);

  float active_energy = level * (1.0 - muted * 0.85);
  float listen_w = state.x;
  float think_w = state.y;
  float speak_w = state.z;
  float act_w = state.w;

  float spin = time * (1.25 + think_w * 2.8 + speak_w * 0.95 + act_w * 1.4);

  /* Audio-displaced organic liquid radius (max core radius stays well inside span so glow never clips). */
  float lobe2 = cos(angle * 2.0 + spin * 1.1) * (0.018 + 0.055 * bands.x);
  float lobe3 = sin(angle * 3.0 - spin * 1.45) * (0.012 + 0.048 * bands.y);
  float lobe5 = cos(angle * 5.0 + spin * 2.1) * (0.006 + 0.032 * bands.z);
  float lobe7 = sin(angle * 7.0 - spin * 2.7) * (0.004 + 0.018 * bands.w);
  float ripple_sum = (lobe2 + lobe3 + lobe5 + lobe7) * (0.45 + 0.75 * active_energy + think_w * 0.35);

  float core_r = (0.46 + 0.055 * active_energy + 0.015 * hover + 0.01 * sin(time * 2.1)) * mix(1.0, 0.92, muted) + ripple_sum * mix(1.0, 0.2, muted);
  float sdf = dist - core_r;
  float px_edge = 1.6 / span;
  float inside = 1.0 - smoothstep(-px_edge, px_edge, sdf);

  /* Pseudo-3D sphere normal and refracted backdrop sampling. */
  vec2 sphere_xy = uv / max(core_r, 0.001);
  float r2 = min(dot(sphere_xy, sphere_xy), 0.999);
  float nz = sqrt(max(0.0, 1.0 - r2));
  vec3 normal = normalize(vec3(sphere_xy, nz));

  vec2 refract_px = normal.xy * (12.0 + 10.0 * active_energy + hover * 3.0);
  vec3 glass_bg = backdrop(position - refract_px * pixel).rgb;

  /* Rotate 3D coordinates for volumetric swirling internal filaments. */
  float c = cos(spin * 0.65);
  float s = sin(spin * 0.65);
  vec3 rot = vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c);
  float warp = voice_noise(rot.xy * 2.4 + vec2(time * 0.45, -time * 0.35));

  float rib1 = exp(-pow(abs(sin(rot.x * 3.1 + rot.y * 2.2 + warp * 2.6 + time * 1.4)) * 3.2, 1.6));
  float rib2 = exp(-pow(abs(cos(rot.y * 3.8 - rot.z * 2.6 + warp * 2.1 - time * 1.9)) * 3.4, 1.6));
  float rib3 = exp(-pow(abs(sin((rot.x - rot.y) * 4.5 + warp * 3.0 + time * 2.3)) * 3.8, 1.8));
  float core_nucleus = exp(-r2 * (3.2 - 1.3 * active_energy));

  vec3 c1 = primary.rgb;
  vec3 c2 = secondary.rgb;
  vec3 c3 = tertiary.rgb;
  if (act_w > 0.01) {
    c2 = mix(c2, vec3(0.24, 0.98, 0.74), clamp(act_w, 0.0, 1.0));
  }

  vec3 plasma = c1 * (rib1 * (0.75 + 0.65 * bands.x + speak_w * 0.4))
              + c2 * (rib2 * (0.65 + 0.70 * bands.y + think_w * 0.5))
              + c3 * (rib3 * (0.55 + 0.75 * (bands.z + bands.w) * 0.5));
  plasma += mix(c1, vec3(0.96, 0.97, 1.0), 0.55) * core_nucleus * (0.45 + 0.65 * active_energy);

  /* Obsidian tinted refractive glass base + internal plasma + Fresnel rim. */
  vec3 deep_tint = mix(glass_bg * 0.32, c1 * 0.14 + vec3(0.02, 0.025, 0.045), 0.72);
  float fresnel = pow(1.0 - nz, 2.35);
  vec3 rim_color = voice_palette(angle * 2.0 - time * 1.6 + nz * 1.5, c1, c2, c3);
  rim_color = mix(rim_color, vec3(0.95, 0.98, 1.0), 0.25 * fresnel);

  /* Crisp top-left glass specular highlight + live pointer glint. */
  vec3 spec_dir = normalize(vec3(-0.42, -0.56, 0.71));
  float spec = pow(max(dot(normal, spec_dir), 0.0), 26.0) * 0.78;
  vec2 ptr_dir = (pointer - center) / pixel;
  float ptr_len = max(length(ptr_dir), 1.0);
  vec3 ptr_vec = normalize(vec3(ptr_dir / max(ptr_len, span), 0.78));
  float ptr_spec = pow(max(dot(normal, ptr_vec), 0.0), 16.0) * (0.18 + 0.22 * hover);

  vec3 sphere_col = deep_tint + plasma * mix(0.85, 0.28, muted) + rim_color * fresnel * (0.85 + 0.45 * active_energy) + vec3(1.0) * (spec + ptr_spec);
  sphere_col = clamp(sphere_col, 0.0, 1.0);

  /* Outer orbital spectral frequency ring around the sphere. */
  float eq = (cos(angle * 4.0 + spin * 1.5) * bands.x + sin(angle * 6.0 - spin * 2.1) * bands.y + cos(angle * 10.0 + spin * 2.8) * bands.z) * 0.045;
  float ring_r = core_r * 1.24 + 0.03 * active_energy + eq * (0.35 + active_energy);
  float ring_dist = abs(dist - ring_r);
  float ring_glow = exp(-pow(ring_dist / (0.012 + 0.012 * active_energy + 0.008 * think_w), 2.0));
  float ring_mask = smoothstep(0.0, 0.14, active_energy + think_w * 0.55 + speak_w * 0.65 + act_w * 0.75 + hover * 0.35) * (1.0 - muted * 0.75);
  vec3 ring_col = voice_palette(angle * 3.0 + time * 2.4, c2, c3, c1);

  /* Crisp radar arc on the orbital ring while acting on the desktop. */
  float radar_arc = smoothstep(0.35, 0.98, cos(angle - time * 5.2)) * exp(-pow(abs(dist - (core_r * 1.36)) / 0.014, 2.0)) * act_w;

  /* Soft outer atmospheric halo that reaches zero cleanly before the quad's boundary. */
  float outer_fade = smoothstep(0.98, 0.56, dist);
  float halo = exp(-max(sdf, 0.0) * (5.2 - 1.6 * active_energy)) * outer_fade * (0.36 + 0.44 * active_energy + 0.12 * hover) * mix(1.0, 0.22, muted);
  vec3 halo_col = voice_palette(angle * 1.5 - time * 1.1, c1, c2, c3);

  float outer_alpha = clamp(halo + ring_glow * ring_mask * outer_fade * 0.75 + radar_arc * outer_fade * 0.85, 0.0, 1.0);
  vec3 outer_rgb = halo_col * halo + ring_col * (ring_glow * ring_mask * outer_fade * 0.85) + vec3(0.35, 1.0, 0.78) * (radar_arc * outer_fade);
  outer_rgb = outer_rgb / max(outer_alpha, 0.001);

  float total_alpha = clamp(max(inside, outer_alpha) * presence, 0.0, 1.0);
  vec3 final_col = mix(outer_rgb, sphere_col, inside);

  /* Crisp edge hairline around the deformed orb silhouette. */
  float rim_line = exp(-pow(sdf / (1.8 / span), 2.0)) * (0.45 + 0.4 * active_energy) * presence;
  final_col = mix(final_col, rim_color, clamp(rim_line, 0.0, 0.85));

  vec3 premul = clamp(final_col + voice_dither() * step(0.002, total_alpha), 0.0, 1.0) * total_alpha;
  return vec4(premul, total_alpha);
}
`,
});

/**
 * Sleek multi-harmonic horizontal live waveform ribbon for the HUD caption pill.
 * Uniforms (6): presence, level, bands, primary, secondary, muted.
 */
export const voiceWaveShader = paintShader({
  uniforms: {
    presence: 1,
    level: 1,
    bands: 4,
    primary: 4,
    secondary: 4,
    muted: 1,
  },
  reads: { time: true },
  gate: "presence",
  source: `${glslHelpers}
vec4 paint(vec2 position) {
  vec2 res = max(size, vec2(1.0));
  vec2 uv = position / res;
  float edge_taper = sin(clamp(uv.x, 0.0, 1.0) * 3.14159265);
  float amp = (0.08 + 0.36 * level) * edge_taper * (1.0 - muted * 0.85);

  float x = uv.x * 12.0;
  float y0 = 0.5 + amp * (0.55 * sin(x * 1.1 - time * 5.2) * (0.4 + bands.x) + 0.45 * sin(x * 2.3 + time * 7.4) * (0.3 + bands.y));
  float y1 = 0.5 + amp * (0.55 * cos(x * 1.5 + time * 6.1) * (0.4 + bands.y) + 0.45 * sin(x * 3.1 - time * 8.6) * (0.3 + bands.z));
  float y2 = 0.5 + amp * 0.8 * sin(x * 4.2 + time * 9.8) * (0.25 + bands.w);

  float d0 = abs(uv.y - y0) * res.y / pixel;
  float d1 = abs(uv.y - y1) * res.y / pixel;
  float d2 = abs(uv.y - y2) * res.y / pixel;

  float w0 = exp(-d0 * d0 * 0.55);
  float w1 = exp(-d1 * d1 * 0.65) * 0.82;
  float w2 = exp(-d2 * d2 * 0.8) * 0.6;

  float alpha = clamp(max(w0, max(w1, w2)) * edge_taper * presence * mix(1.0, 0.35, muted), 0.0, 1.0);
  vec3 col = mix(primary.rgb, secondary.rgb, clamp(w1 / max(w0 + w1, 0.001), 0.0, 1.0));
  col = mix(col, vec3(0.95, 0.97, 1.0), clamp(w2 * 0.45, 0.0, 0.6));
  vec3 premul = clamp(col + voice_dither() * step(0.002, alpha), 0.0, 1.0) * alpha;
  return vec4(premul, alpha);
}
`,
});

/** Iridescent 3-stop palette harmonized with the active Omarchy look. */
export function voicePalette(look: Look): { primary: string; secondary: string; tertiary: string } {
  const { color } = look;
  return {
    primary: color.accent,
    secondary: mix(color.cyan, color.magenta, 0.42),
    tertiary: mix(color.blue, color.orange, 0.35),
  };
}
