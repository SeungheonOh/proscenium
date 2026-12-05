/**
 * Proscenium Studio — Flagship GPU UI Framework + Native Wayland Compositor Showcase
 *
 * Full-bleed desktop shell (floating top navigation bar, slide-in optical inspector,
 * live multiplayer cursors/presence via `usePeers()`, and 4 themes: Paper / Obsidian / Amber / Brutalist)
 * hosting 5 views:
 *   1. Studio     — Native GTK4 Wayland apps in Hypr Tile / Niri Strip / Exposé Overview with
 *                   live split resizing and 5 optical spawn/close `effectShader`s
 *   2. 10K Canvas — 10,032 GPU-instanced nodes (1 draw call + spatial frustum culling + C-side
 *                   Semantic Zoom LOD), 144 C-thread spring cards, and 300-row virtual Data Grid
 *   3. Craft      — Pointer-reactive Fluid Field shader, morphing pill->sheet, radio accordion,
 *                   radius scrubber, and Crystal Liquid Glass SDF + Fluted Glass over live <Mirror>
 *   4. Tasks      — 9-card Kanban with velocity-tilted drag-and-drop, tag filtering, Board <-> List
 *   5. Synth      — 32-pad step sequencer, 12-band spring VU meter, GLSL oscilloscope, and 2D XY pad
 */

import { resolve } from "node:path";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Group,
  Instances,
  Mirror,
  Rect,
  Screen,
  Spacer,
  Text,
  Window,
  close,
  effectShader,
  encodeInstances,
  focus,
  launch,
  paintShader,
  rotate,
  scale,
  spring,
  translate,
  tween,
  useOutputs,
  usePeers,
  useWindows,
  type InstanceItem,
  type PeerInfo,
  type StagePointerEvent,
  type StageWheelEvent,
  type WindowInfo,
} from "proscenium";
import { Column, Icon, Pressable, Row, ThemeProvider, createTheme, darkTheme } from "proscenium/ui";
import { SPAWN_EFFECTS, buildSpawnEffectUse, getSpawnEffect, type SpawnEffectId } from "./spawn_effects.js";
import { liquidGlassSurfaceShader } from "./liquid_glass.js";
import splitIcon from "./agents/icons/split.svg";
import gridIcon from "./agents/icons/grid.svg";
import slidersIcon from "./agents/icons/sliders.svg";
import commandIcon from "./agents/icons/command.svg";
import plusIcon from "./agents/icons/plus.svg";
import closeIcon from "./agents/icons/close.svg";
import checkIcon from "./agents/icons/check.svg";
import sparklesIcon from "./icons/sparkles.svg";
import kanbanIcon from "./icons/kanban.svg";
import panelRightIcon from "./icons/panel-right.svg";
import swapIcon from "./icons/swap.svg";
import dropletIcon from "./icons/droplet.svg";
import arrowRightIcon from "./icons/arrow-right.svg";

// ---------------------------------------------------------------------------
// 1. Custom GLSL ES 1.00 Paint Shaders (Backdrop, Fluted Glass, 3D Foil Card, Oscilloscope)
// ---------------------------------------------------------------------------

const studioBackdropShader = paintShader({
  uniforms: { light: 1, accent: 4 },
  reads: { time: true, pointer: true },
  source: `
float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = h21(i);
  float b = h21(i + vec2(1.0, 0.0));
  float c = h21(i + vec2(0.0, 1.0));
  float d = h21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
vec4 paint(vec2 position) {
  vec2 uv = position / max(size, vec2(1.0));
  vec3 bgLight = mix(vec3(0.964, 0.962, 0.953), vec3(0.942, 0.941, 0.931), uv.y);
  vec3 bgDark  = mix(vec3(0.036, 0.040, 0.049), vec3(0.020, 0.022, 0.028), uv.y);

  // Subtle monochrome domain-warped liquid ink on dark themes, gently parting around pointer
  float t = time * 0.14;
  vec2 p = uv * vec2(size.x / max(size.y, 1.0), 1.0) * 2.1;
  vec2 ptrPush = vec2(0.0);
  if (pointer.x > -1e4 && pointer.y > -1e4) {
    vec2 dp = (position - pointer) / max(size.y, 1.0);
    float d2 = dot(dp, dp);
    ptrPush = dp * exp(-d2 * 14.0) * 0.55;
  }
  vec2 q = vec2(fbm3(p + ptrPush + vec2(t, 0.0)), fbm3(p - ptrPush + vec2(0.0, t * 0.8) + 4.3));
  float ink = fbm3(p + q * 1.45 - vec2(t * 0.5, 0.0));
  float caustic = smoothstep(0.42, 0.78, ink);
  vec3 darkInk = bgDark + mix(vec3(0.045, 0.052, 0.068), accent.rgb * 0.08, 0.14) * caustic;

  vec3 col = mix(darkInk, bgLight, light);

  vec2 cell = mod(position + 14.0, 28.0) - 14.0;
  float dotMask = 1.0 - smoothstep(0.65, 1.25, length(cell));
  vec3 dotCol = mix(vec3(1.0, 1.0, 1.0), vec3(0.0, 0.0, 0.0), light);
  col = mix(col, dotCol, dotMask * 0.055);

  return vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
});

/** Live Per-Window Real-Time Wayland Effect Shader (1=CRT PVM, 2=Swiss Halftone, 3=0-Lag Optical Magnifier). */
const liveWindowEffect = effectShader({
  uniforms: { mode: 1 },
  reads: { time: true, pointer: true },
  gate: "mode",
  source: `
vec4 effect(vec2 position) {
  vec4 base = content(position);
  if (mode < 0.5) return base;

  // 1: Sony PVM / Trinitron CRT (phosphor aperture grille + crisp scanlines + subtle bloom)
  if (mode < 1.5) {
    vec2 uv = position / max(size, vec2(1.0));
    vec2 c = uv * 2.0 - 1.0;
    vec2 warped = uv + c * dot(c, c) * 0.016;
    vec2 wp = warped * size;
    float ca = 1.35 * pixel;
    float r = content(wp + vec2(ca, 0.0)).r;
    float g = content(wp).g;
    float b = content(wp - vec2(ca, 0.0)).b;
    vec3 col = vec3(r, g, b);
    vec3 glow = (content(wp + vec2(0.0, 2.0 * pixel)).rgb + content(wp - vec2(0.0, 2.0 * pixel)).rgb) * 0.5;
    col = mix(col, max(col, glow), 0.28);
    float scan = 0.86 + 0.14 * cos(wp.y / max(pixel, 0.5) * 3.14159);
    float sub = fract(wp.x / max(pixel * 3.0, 1.0));
    vec3 grille = vec3(
      0.92 + 0.12 * smoothstep(0.0, 0.33, sub) * (1.0 - smoothstep(0.33, 0.5, sub)),
      0.92 + 0.12 * smoothstep(0.28, 0.55, sub) * (1.0 - smoothstep(0.66, 0.82, sub)),
      0.92 + 0.12 * smoothstep(0.60, 0.88, sub)
    );
    float vig = 1.0 - dot(c * vec2(0.55, 0.65), c * vec2(0.55, 0.65)) * 0.28;
    col = col * scan * grille * vig * 1.08;
    float inBounds = step(0.0, warped.x) * step(warped.x, 1.0) * step(0.0, warped.y) * step(warped.y, 1.0);
    return vec4(clamp(col, 0.0, 1.0) * base.a * inBounds, base.a);
  }

  // 2: Swiss Editorial Risograph Halftone Screen (45-degree rotated dot matrix)
  if (mode < 2.5) {
    float cellPx = 4.2 * max(pixel, 1.0);
    float s = 0.70710678;
    vec2 rot = vec2(position.x * s - position.y * s, position.x * s + position.y * s);
    vec2 cellCenter = (floor(rot / cellPx) + 0.5) * cellPx;
    vec2 samplePos = vec2(cellCenter.x * s + cellCenter.y * s, -cellCenter.x * s + cellCenter.y * s);
    vec4 src = content(clamp(samplePos, vec2(0.0), size));
    float luma = pow(clamp(dot(src.rgb, vec3(0.299, 0.587, 0.114)), 0.0, 1.0), 0.72);
    vec2 local = (rot - cellCenter) / (cellPx * 0.5);
    float dotR = clamp(0.18 + sqrt(luma) * 0.84, 0.0, 1.02);
    float dotMask = smoothstep(dotR + 0.14, dotR - 0.14, length(local));
    vec3 inkBg = vec3(0.055, 0.060, 0.072);
    vec3 dotCol = mix(vec3(0.86, 0.90, 0.95), clamp(src.rgb * 1.35 + 0.08, 0.0, 1.0), 0.72);
    vec3 col = mix(inkBg, dotCol, dotMask);
    return vec4(col * base.a, base.a);
  }

  // 3: 0-Lag C-Tracked Refractive Optical Loupe (1.55x circular magnifier under live pointer!)
  vec2 center = (pointer.x > -1e4 && pointer.y > -1e4) ? pointer : size * 0.5;
  vec2 delta = position - center;
  float rad = 104.0;
  float dist = length(delta);
  if (dist > rad + 18.0) return base;

  float sh = exp(-max(length(delta - vec2(0.0, 7.0)) - rad, 0.0) * 0.16) * 0.28;
  float mask = clamp(0.5 - (dist - rad) / max(pixel, 0.75), 0.0, 1.0);
  if (mask <= 0.001) {
    return vec4(base.rgb * (1.0 - sh), base.a);
  }

  float u = clamp(dist / rad, 0.0, 1.0);
  vec2 dir = dist > 0.001 ? delta / dist : vec2(0.0);
  float rimCurve = pow(smoothstep(0.68, 1.0, u), 2.0);
  vec2 samplePt = center + delta / 1.55 - dir * (rimCurve * 24.0);
  float ca = rimCurve * 3.8 * max(pixel, 1.0);
  vec3 mag = vec3(
    content(samplePt + dir * ca).r,
    content(samplePt).g,
    content(samplePt - dir * ca).b
  );
  float rimGlow = exp(-abs(dist - rad) / (2.2 * max(pixel, 1.0)));
  float specTop = pow(max(0.0, dot(dir, normalize(vec2(-0.65, -0.76)))), 6.0) * smoothstep(0.84, 0.99, u);
  float specBot = pow(max(0.0, dot(dir, normalize(vec2(0.65, 0.76)))), 8.0) * smoothstep(0.86, 0.99, u);
  vec3 col = mag * 1.04 + vec3(1.0) * (rimGlow * 0.48 + specTop * 0.55 + specBot * 0.25);
  return vec4(mix(base.rgb, clamp(col, 0.0, 1.0), mask) * base.a, base.a);
}
`,
});

const flutedGlassLoupeShader = paintShader({
  uniforms: { ribs: 1, light: 1 },
  reads: { backdrop: { blur: "ribs" } },
  source: `
float rbox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - (b - vec2(rr));
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr;
}
vec4 paint(vec2 position) {
  vec2 halfSize = size * 0.5;
  vec2 local = position - halfSize;
  float d = rbox(local, halfSize, radius);
  float mask = clamp(0.5 - d / pixel, 0.0, 1.0);
  if (mask <= 0.001) return vec4(0.0);

  float pitch = 16.0 * pixel;
  float phase = position.x / pitch * 6.2831853;
  float slope = cos(phase);
  float ridge = pow(max(0.0, sin(phase)), 6.0);
  vec2 bend = vec2(slope * 14.0 * pixel, 0.0);

  vec3 glass = vec3(
    backdrop(position + bend * 1.14).r,
    backdrop(position + bend).g,
    backdrop(position + bend * 0.86).b
  );
  vec3 tint = mix(vec3(0.92, 0.96, 1.0), vec3(1.0, 1.0, 1.0), light);
  float rim = exp(-abs(d) / (3.0 * pixel));
  vec3 col = glass * mix(1.05, 0.99, light) + tint * (ridge * 0.16 + rim * 0.24);
  return vec4(clamp(col, 0.0, 1.0) * mask, mask);
}
`,
});

/** Exact Analytic SDF Collaborative Multiplayer Cursor Arrow (Figma / Linear crisp silhouette). */
const multiplayerCursorShader = paintShader({
  uniforms: { fillCol: 4 },
  source: `
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
float mapCursor(vec2 p) {
  vec2 a = vec2(3.5, 3.5);
  vec2 b = vec2(6.8, 22.8);
  vec2 c = vec2(11.9, 16.4);
  vec2 e = vec2(20.6, 14.2);
  return min(sdTri(p, a, b, c), sdTri(p, a, c, e));
}
vec4 paint(vec2 position) {
  float aa = max(pixel, 0.75);
  float d = mapCursor(position);
  float dSh = mapCursor(position - vec2(1.0, 2.2));
  float sh = exp(-max(dSh - 1.4, 0.0) * 0.55) * 0.34;
  vec4 outCol = vec4(0.0, 0.0, 0.0, sh);

  float borderMask = clamp(0.5 - (d - 1.75) / aa, 0.0, 1.0);
  float fillMask = clamp(0.5 - d / aa, 0.0, 1.0);

  vec3 body = mix(fillCol.rgb, vec3(1.0), 0.08 * clamp(1.0 - position.y / 24.0, 0.0, 1.0));
  vec3 fg = mix(vec3(1.0), body, fillMask);
  vec4 fgPremul = vec4(fg * borderMask, borderMask);
  return fgPremul + outCol * (1.0 - borderMask);
}
`,
});

/** Interactive Pointer-Reactive Fluid Vorticity & Topographic Field Shader (pure 2D monochrome/editorial). */
const fluidLabShader = paintShader({
  uniforms: { variant: 1, light: 1 },
  reads: { time: true, pointer: true },
  source: `
float h21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
             mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * n2(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(2.3, 1.7);
    a *= 0.5;
  }
  return v;
}
vec4 paint(vec2 position) {
  vec2 uv = position / max(size, vec2(1.0));
  float asp = size.x / max(size.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(asp, 1.0) * 3.2;

  vec2 ptr = (pointer.x > -1e4 && pointer.y > -1e4) ? (pointer / max(size, vec2(1.0))) : vec2(0.5 + sin(time * 0.5) * 0.14, 0.5 + cos(time * 0.4) * 0.10);
  vec2 dp = (uv - ptr) * vec2(asp, 1.0);
  float dist = length(dp);
  float angle = exp(-dist * 3.8) * 1.65;
  float ca = cos(angle);
  float sa = sin(angle);
  vec2 swirl = mat2(ca, -sa, sa, ca) * dp - dp;
  float ripple = sin(dist * 34.0 - time * 5.2) * exp(-dist * 3.4) * 0.18;

  float t = time * 0.24;
  vec2 q = vec2(fbm4(p + swirl * 2.1 + vec2(t, 0.0)), fbm4(p - swirl * 1.7 + vec2(0.0, -t) + 5.2));
  float f = fbm4(p + q * 2.25 + ripple + vec2(t * 0.4, -t * 0.3));

  vec3 col = vec3(0.0);
  if (variant < 0.5) {
    // 0: Liquid Mercury / Obsidian Caustics (monochrome silver specular)
    float ridge = pow(1.0 - abs(f * 2.0 - 1.0), 4.0);
    float spec = pow(clamp(f, 0.0, 1.0), 3.0);
    vec3 base = mix(vec3(0.04, 0.045, 0.055), vec3(0.18, 0.20, 0.24), f);
    col = base + vec3(0.84, 0.88, 0.94) * (ridge * 0.58 + spec * 0.28);
    col += vec3(0.95, 0.98, 1.0) * exp(-dist * 5.5) * 0.18;
  } else if (variant < 1.5) {
    // 1: Topographic Iso-Contours (razor-sharp architectural elevation lines)
    float bands = f * 12.0 + ripple * 2.2;
    float line = 1.0 - smoothstep(0.03, 0.095, abs(fract(bands) - 0.5));
    float major = 1.0 - smoothstep(0.02, 0.075, abs(fract(bands * 0.25) - 0.5));
    vec3 bg = mix(vec3(0.045, 0.048, 0.058), vec3(0.96, 0.955, 0.942), light);
    vec3 fg = mix(vec3(0.86, 0.89, 0.94), vec3(0.09, 0.10, 0.12), light);
    col = mix(bg, fg, clamp(line * 0.42 + major * 0.55, 0.0, 1.0));
  } else {
    // 2: Calligraphic Sumi Ink Wash
    float wash = smoothstep(0.24, 0.78, f + ripple * 0.4);
    vec3 paper = vec3(0.945, 0.938, 0.922);
    vec3 ink = vec3(0.075, 0.080, 0.095);
    col = mix(paper, ink, wash);
    col = mix(col, vec3(0.18, 0.20, 0.24), exp(-dist * 5.0) * 0.22);
  }
  return vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
});

/** Pure-2D Multi-Harmonic Phosphor Oscilloscope & Live Spectral Analyzer Shader. */
const scopeShader = paintShader({
  uniforms: { energy: 1, freq: 1, accent: 4 },
  reads: { time: true },
  source: `
vec4 paint(vec2 position) {
  vec2 uv = position / max(size, vec2(1.0));
  vec3 bg = mix(vec3(0.028, 0.036, 0.054), vec3(0.018, 0.022, 0.034), uv.y);

  // Precision calibration graticule + center axis
  vec2 g = abs(fract(uv * vec2(12.0, 4.0) + 0.5) - 0.5) / vec2(12.0, 4.0);
  float grid = 1.0 - smoothstep(0.0018, 0.0052, min(g.x, g.y));
  float centerAxis = exp(-abs(uv.y - 0.5) * 180.0);
  vec3 col = bg + vec3(0.14, 0.22, 0.34) * grid * 0.28 + vec3(0.22, 0.32, 0.48) * centerAxis * 0.22;

  // Live 2D reactive spectral harmonic bins along the lower half
  float binIdx = floor(uv.x * 48.0);
  float binFrac = fract(uv.x * 48.0);
  float binGap = smoothstep(0.08, 0.22, binFrac) * smoothstep(0.92, 0.78, binFrac);
  float specH = (0.12 + 0.44 * energy)
              * (0.52 + 0.48 * sin(binIdx * 0.42 + time * (2.6 + freq * 3.0)) * cos(binIdx * 0.19 - time * 1.4))
              * (0.45 + 0.55 * sin(uv.x * 3.14159));
  float barMask = smoothstep(specH + 0.015, specH - 0.015, 1.0 - uv.y) * binGap;
  vec3 barCol = mix(accent.rgb, vec3(0.14, 0.78, 1.0), uv.x);
  col += barCol * barMask * (0.24 + (1.0 - uv.y) * 0.22);

  // Layered 2D multi-harmonic phosphor ribbon waves (zero 3D, razor sharp)
  float t = time * (2.4 + freq * 3.8);
  float amp = 0.14 + energy * 0.26;
  float env = smoothstep(0.02, 0.16, uv.x) * smoothstep(0.98, 0.84, uv.x);

  float w1 = 0.5 + sin(uv.x * (8.5 + freq * 11.0) + t) * amp * env
                 + sin(uv.x * 23.0 - t * 1.7) * (amp * 0.26) * env;
  float w2 = 0.5 + cos(uv.x * (6.0 + freq * 7.5) - t * 1.3) * (amp * 0.76) * env
                 + sin(uv.x * 15.0 + t * 2.1) * (amp * 0.18) * env;
  float w3 = 0.5 + sin(uv.x * (12.0 + freq * 14.0) - t * 2.0 + 1.1) * (amp * 0.44) * env;

  // Soft ribbon fill between w1 and w2
  float lo = min(w1, w2);
  float hi = max(w1, w2);
  float band = smoothstep(lo - 0.008, lo + 0.008, uv.y) * smoothstep(hi + 0.008, hi - 0.008, uv.y);
  col += mix(accent.rgb, vec3(0.18, 0.82, 1.0), 0.5) * band * 0.11;

  float d1 = abs(uv.y - w1);
  float d2 = abs(uv.y - w2);
  float d3 = abs(uv.y - w3);
  float trace1 = exp(-d1 * 92.0) * 1.35 + exp(-d1 * 20.0) * 0.36;
  float trace2 = exp(-d2 * 100.0) * 1.05 + exp(-d2 * 24.0) * 0.26;
  float trace3 = exp(-d3 * 120.0) * 0.65 + exp(-d3 * 30.0) * 0.14;

  col += accent.rgb * trace1
       + vec3(0.24, 0.86, 1.0) * trace2
       + vec3(0.68, 0.42, 1.0) * trace3;
  // Hot white phosphor core on primary wave
  col += vec3(1.0) * exp(-d1 * 210.0) * 0.65;

  return vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
});

// ---------------------------------------------------------------------------
// 2. Real Native Linux GUI Wayland Apps (Zero terminals, zero stretched calculator!)
// ---------------------------------------------------------------------------

function spawnGuiApp(cmd: readonly string[]) {
  try {
    launch(["env", "-u", "DBUS_SESSION_BUS_ADDRESS", "ADW_DEBUG_COLOR_SCHEME=prefer-dark", ...cmd]);
  } catch {
    // ignore
  }
}

const SPAWN_POOL: ReadonlyArray<{ label: string; cmd: readonly string[] }> = [
  { label: "Loupe · Red Acer", cmd: ["loupe", "/usr/share/backgrounds/mendhak-Red_Acer.jpg"] },
  { label: "Loupe · Anomaly", cmd: ["loupe", "/usr/share/backgrounds/iryge-Anomaly.png"] },
  { label: "Loupe · Night Sky", cmd: ["loupe", "/usr/share/backgrounds/mizuno-as-Winter_Grand_Triangle.jpg"] },
];

function appMeta(w: WindowInfo): { name: string; tag: string; dot: string } {
  const low = `${w.appId} ${w.title}`.toLowerCase();
  if (low.includes("texteditor") || low.includes("spawn_effects")) return { name: "spawn_effects.ts", tag: "GTK4 Editor", dot: "#38bdf8" };
  if (low.includes("red_acer")) return { name: "Red Acer.jpg", tag: "Loupe Viewer", dot: "#f43f5e" };
  if (low.includes("anomaly")) return { name: "Anomaly.png", tag: "Loupe Viewer", dot: "#f59e0b" };
  if (low.includes("winter")) return { name: "Winter Sky.jpg", tag: "Loupe Viewer", dot: "#a855f7" };
  if (low.includes("loupe")) return { name: "Electric Storm.jpg", tag: "Loupe Viewer", dot: "#6366f1" };
  return { name: w.title || w.appId || "Wayland App", tag: "Wayland", dot: "#94a3b8" };
}

// ---------------------------------------------------------------------------
// 3. Design System Tokens — 4 Truly Distinct Themes (Paper, Obsidian, Amber, Brutalist 0px)
// ---------------------------------------------------------------------------

type StudioThemeId = "paper" | "obsidian" | "amber" | "brutalist";
type NavView = "studio" | "stress" | "craft" | "tasks" | "synth";
type StudioStageMode = "tile" | "niri" | "desk" | "overview";
type LiveWindowFx = "off" | "crt" | "halftone" | "magnify";

interface StudioPalette {
  id: StudioThemeId;
  label: string;
  isLight: boolean;
  accent: string;
  accentSoft: string;
  accentInk: string;
  surface: string;
  surfaceSubtle: string;
  surfaceHover: string;
  sidebarBg: string;
  border: string;
  borderStrong: string;
  borderW: number;
  text: string;
  textSub: string;
  textMuted: string;
  pillBg: string;
  winBg: string;
  winChrome: string;
  shadow: { x?: number; y?: number; blur?: number; color: string };
  shadowLg: { x?: number; y?: number; blur?: number; color: string };
  defaultRadius: number;
}

const PALETTES: Record<StudioThemeId, StudioPalette> = {
  paper: {
    id: "paper",
    label: "Paper",
    isLight: true,
    accent: "#ff4f00",
    accentSoft: "#ff4f0018",
    accentInk: "#ffffff",
    surface: "#ffffff",
    surfaceSubtle: "#f6f6f3",
    surfaceHover: "#efefe9",
    sidebarBg: "#fbfbf9",
    border: "#00000012",
    borderStrong: "#00000024",
    borderW: 1,
    text: "#111827",
    textSub: "#4b5563",
    textMuted: "#868e96",
    pillBg: "#ecece6",
    winBg: "#11131a",
    winChrome: "#f7f7f4",
    shadow: { y: 8, blur: 24, color: "#0000000f" },
    shadowLg: { y: 20, blur: 48, color: "#0000001c" },
    defaultRadius: 0.64,
  },
  obsidian: {
    id: "obsidian",
    label: "Obsidian",
    isLight: false,
    accent: "#38bdf8",
    accentSoft: "#38bdf81e",
    accentInk: "#071019",
    surface: "#12151e",
    surfaceSubtle: "#171c27",
    surfaceHover: "#1f2534",
    sidebarBg: "#0d1017",
    border: "#ffffff14",
    borderStrong: "#ffffff28",
    borderW: 1,
    text: "#f3f4f6",
    textSub: "#9ca3af",
    textMuted: "#6b7280",
    pillBg: "#1a1f2c",
    winBg: "#0b0e15",
    winChrome: "#141924",
    shadow: { y: 12, blur: 32, color: "#00000046" },
    shadowLg: { y: 24, blur: 60, color: "#00000072" },
    defaultRadius: 0.72,
  },
  amber: {
    id: "amber",
    label: "Amber",
    isLight: false,
    accent: "#f59e0b",
    accentSoft: "#f59e0b22",
    accentInk: "#140e06",
    surface: "#181410",
    surfaceSubtle: "#211c16",
    surfaceHover: "#2b241c",
    sidebarBg: "#120f0c",
    border: "#f59e0b26",
    borderStrong: "#f59e0b54",
    borderW: 1,
    text: "#fef3c7",
    textSub: "#d6b889",
    textMuted: "#8f7754",
    pillBg: "#261f18",
    winBg: "#100d0a",
    winChrome: "#201a14",
    shadow: { y: 12, blur: 30, color: "#00000058" },
    shadowLg: { y: 22, blur: 54, color: "#0000007a" },
    defaultRadius: 0.28,
  },
  brutalist: {
    id: "brutalist",
    label: "Brutalist",
    isLight: true,
    accent: "#18181b",
    accentSoft: "#d9f99d",
    accentInk: "#d9f99d",
    surface: "#ffffff",
    surfaceSubtle: "#f5f5ef",
    surfaceHover: "#ecfccb",
    sidebarBg: "#fafaf5",
    border: "#18181b",
    borderStrong: "#18181b",
    borderW: 2,
    text: "#18181b",
    textSub: "#3f3f46",
    textMuted: "#52525b",
    pillBg: "#e4e4dc",
    winBg: "#111113",
    winChrome: "#d9f99d",
    shadow: { x: 5, y: 5, blur: 0, color: "#18181b" },
    shadowLg: { x: 7, y: 7, blur: 0, color: "#18181b" },
    defaultRadius: 0.0,
  },
};

// ---------------------------------------------------------------------------
// 4. Datasets — 144-Element Interactive Stress Nodes + 300-Row Data Grid + 12 Tasks + Synth
// ---------------------------------------------------------------------------

interface StressNode {
  id: number;
  code: string;
  group: "GPU" | "Shaders" | "Wayland" | "Motion";
  hueOrder: number;
  color: string;
  ms: number;
}

const STRESS_COLORS = [
  "#f43f5e", "#fb7185", "#f97316", "#f59e0b",
  "#eab308", "#84cc16", "#10b981", "#14b8a6",
  "#06b6d4", "#0ea5e9", "#3b82f6", "#6366f1",
  "#8b5cf6", "#a855f7", "#d946ef", "#ec4899",
];
const STRESS_GROUPS: ReadonlyArray<StressNode["group"]> = ["GPU", "Shaders", "Wayland", "Motion"];

const STRESS_NODES: readonly StressNode[] = Array.from({ length: 144 }, (_, i) => {
  const hueOrder = (i * 7 + Math.floor(i / 12) * 3) % 16;
  const group = STRESS_GROUPS[hueOrder % 4]!;
  return {
    id: i,
    code: `${(i + 1).toString().padStart(3, "0")}`,
    group,
    hueOrder,
    color: STRESS_COLORS[hueOrder]!,
    ms: Number((0.04 + ((i * 37) % 88) / 100).toFixed(2)),
  };
});

interface GridRow {
  id: number;
  name: string;
  tag: "GPU" | "Shaders" | "Wayland" | "Motion";
  ms: number;
  mem: string;
  pct: number;
  color: string;
}

const DATA_GRID_ROWS: readonly GridRow[] = Array.from({ length: 300 }, (_, i) => {
  const names = [
    "IndexedQuadBatch", "OpticalCamoPass", "FlutedGlassLens", "SpringSolverC",
    "DmaBufZeroCopy", "GlyphAtlasDraw", "BokehFocusPull", "SurfaceRipple",
    "ShadowRingMesh", "BackdropKawase", "WaylandCommit", "TransformMatrix",
  ];
  const tag = STRESS_GROUPS[i % 4]!;
  const color = tag === "GPU" ? "#f97316" : tag === "Shaders" ? "#8b5cf6" : tag === "Wayland" ? "#0ea5e9" : "#10b981";
  const ms = Number((0.04 + ((i * 29 + 11) % 92) / 100).toFixed(2));
  return {
    id: i + 1,
    name: `${names[i % names.length]}_${(i + 1).toString().padStart(3, "0")}`,
    tag,
    ms,
    mem: `${16 + ((i * 19) % 240)} KB`,
    pct: Number((0.18 + ((i * 23) % 78) / 100).toFixed(2)),
    color,
  };
});

type TaskLane = "backlog" | "progress" | "done";
interface TaskItem {
  id: string;
  key: string;
  title: string;
  tag: "Motion" | "Shaders" | "Wayland" | "GLES3";
  lane: TaskLane;
  metric: string;
  dot: string;
}

const INITIAL_TASKS: TaskItem[] = [
  { id: "t1", key: "PRO-104", title: "Collapsible spring sidebar reflow", tag: "Motion", lane: "backlog", metric: "0.14ms", dot: "#f97316" },
  { id: "t2", key: "PRO-108", title: "Fluted glass backdrop refraction", tag: "Shaders", lane: "backlog", metric: "0.22ms", dot: "#8b5cf6" },
  { id: "t3", key: "PRO-110", title: "3D holographic foil tilt shader", tag: "Shaders", lane: "backlog", metric: "0.19ms", dot: "#ec4899" },
  { id: "t4", key: "PRO-112", title: "Thermoptic window uncloak pass", tag: "Wayland", lane: "progress", metric: "0.31ms", dot: "#0ea5e9" },
  { id: "t5", key: "PRO-115", title: "Zero-copy DMA-BUF <Mirror> dock", tag: "Wayland", lane: "progress", metric: "0 copy", dot: "#06b6d4" },
  { id: "t6", key: "PRO-117", title: "144-node spring proximity field", tag: "Motion", lane: "progress", metric: "0.42ms", dot: "#10b981" },
  { id: "t7", key: "PRO-119", title: "Indexed EBO quad batcher", tag: "GLES3", lane: "done", metric: "0.08ms", dot: "#f59e0b" },
  { id: "t8", key: "PRO-121", title: "Vogel-spiral bokeh lens focus", tag: "Shaders", lane: "done", metric: "0.26ms", dot: "#6366f1" },
  { id: "t9", key: "PRO-124", title: "Surface-tension water ripple FX", tag: "Wayland", lane: "done", metric: "0.21ms", dot: "#14b8a6" },
];

const SEQ_PATTERNS: Record<string, boolean[][]> = {
  Pulse: [
    [true, false, false, false, true, false, false, false],
    [false, false, true, false, false, false, true, false],
    [true, true, false, true, true, false, true, false],
    [false, true, false, false, false, true, false, true],
  ],
  Drive: [
    [true, false, true, false, true, false, true, false],
    [false, false, true, false, false, true, true, false],
    [true, true, true, false, true, true, false, true],
    [true, false, false, true, false, true, true, true],
  ],
  Polyrhythm: [
    [true, false, false, true, false, false, true, false],
    [false, true, false, false, true, false, false, true],
    [true, false, true, true, false, true, false, true],
    [false, false, true, false, true, false, true, false],
  ],
};

const SEQ_TRACKS = [
  { name: "KICK", color: "#ff4f00" },
  { name: "SNARE", color: "#0ea5e9" },
  { name: "HI-HAT", color: "#10b981" },
  { name: "SYNTH", color: "#8b5cf6" },
];

const ACCORDION_ROWS = [
  { id: "springs", title: "C-Thread Spring Physics", badge: "60 FPS", summary: "Every rect, width, radius, transform, and shader uniform solves analytically in C with zero JS rAF." },
  { id: "batch", title: "Indexed EBO Quad Batching", badge: "144+ nodes", summary: "Hundreds of styled spring elements render in minimal GLES3 draw calls on AMD RX 6750 XT." },
];

interface ToastCard {
  id: number;
  title: string;
  sub: string;
  dot: string;
}

const NODE_TILE_SPRING = spring({ stiffness: 175, damping: 25 });
const CANVAS_CAMERA_SPRING = spring({ stiffness: 115, damping: 23 });

// ---------------------------------------------------------------------------
// 3B. 10,032-Node Infinite Spatial Canvas Dataset (6 Architectural Sectors)
// ---------------------------------------------------------------------------

interface SpatialSector {
  id: number;
  name: string;
  tag: string;
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
  accent: string;
  palette: readonly string[];
}

const SECTOR_COLS = 44;
const SECTOR_ROWS = 38;
const INST_W = 58;
const INST_H = 44;
const INST_STEP_X = 68;
const INST_STEP_Y = 54;
const SECTOR_W = SECTOR_COLS * INST_STEP_X - (INST_STEP_X - INST_W); // 2982
const SECTOR_H = SECTOR_ROWS * INST_STEP_Y - (INST_STEP_Y - INST_H); // 2042
const SECTOR_GAP = 260;
const CANVAS_WORLD_W = 3 * SECTOR_W + 2 * SECTOR_GAP; // 9466
const CANVAS_WORLD_H = 2 * SECTOR_H + SECTOR_GAP; // 4344
const CANVAS_NODE_COUNT = 6 * SECTOR_COLS * SECTOR_ROWS; // 10,032

const CANVAS_SECTORS: readonly SpatialSector[] = [
  { id: 0, name: "RENDER CORE", tag: "GLES3 INSTANCING", col: 0, row: 0, x: 0, y: 0, w: SECTOR_W, h: SECTOR_H, accent: "#ff4f00", palette: ["#381c14", "#5c2614", "#8a3114", "#c2410c", "#ea580c", "#ff4f00"] },
  { id: 1, name: "WAYLAND COMPOSITOR", tag: "ZERO-COPY DMA-BUF", col: 1, row: 0, x: SECTOR_W + SECTOR_GAP, y: 0, w: SECTOR_W, h: SECTOR_H, accent: "#0ea5e9", palette: ["#0f2336", "#113756", "#0c4a6e", "#0369a1", "#0284c7", "#38bdf8"] },
  { id: 2, name: "SHADER PIPELINE", tag: "GLSL BACKDROP FX", col: 2, row: 0, x: 2 * (SECTOR_W + SECTOR_GAP), y: 0, w: SECTOR_W, h: SECTOR_H, accent: "#8b5cf6", palette: ["#1f1638", "#2e1f5e", "#4c1d95", "#6d28d9", "#7c3aed", "#a78bfa"] },
  { id: 3, name: "MOTION PHYSICS", tag: "C-THREAD SPRINGS", col: 0, row: 1, x: 0, y: SECTOR_H + SECTOR_GAP, w: SECTOR_W, h: SECTOR_H, accent: "#10b981", palette: ["#0d2922", "#0f3f33", "#065f46", "#047857", "#059669", "#34d399"] },
  { id: 4, name: "SPATIAL INDEX", tag: "16×16 FRUSTUM GRID", col: 1, row: 1, x: SECTOR_W + SECTOR_GAP, y: SECTOR_H + SECTOR_GAP, w: SECTOR_W, h: SECTOR_H, accent: "#f59e0b", palette: ["#2e220e", "#4a3310", "#78350f", "#b45309", "#d97706", "#fbbf24"] },
  { id: 5, name: "MEDIA & REMOTE", tag: "60 FPS H.264 STREAM", col: 2, row: 1, x: 2 * (SECTOR_W + SECTOR_GAP), y: SECTOR_H + SECTOR_GAP, w: SECTOR_W, h: SECTOR_H, accent: "#ec4899", palette: ["#331426", "#50173a", "#831843", "#be185d", "#db2777", "#f472b6"] },
];

interface CanvasNodeMeta {
  x: number;
  y: number;
  sector: SpatialSector;
  col: number;
  row: number;
}

const CANVAS_META: CanvasNodeMeta[] = [];
const CANVAS_10K_B64 = (() => {
  const items: InstanceItem[] = new Array(CANVAS_NODE_COUNT);
  let idx = 0;
  for (const sec of CANVAS_SECTORS) {
    for (let r = 0; r < SECTOR_ROWS; r++) {
      for (let c = 0; c < SECTOR_COLS; c++) {
        const x = sec.x + c * INST_STEP_X;
        const y = sec.y + r * INST_STEP_Y;
        const wave = Math.sin(c * 0.24 + sec.id * 1.1) * Math.cos(r * 0.26 - sec.id * 0.7);
        const hash = ((idx * 2654435761) >>> 24) / 255;
        const pIdx = Math.min(sec.palette.length - 1, Math.max(0, Math.floor((wave * 0.35 + 0.45 + hash * 0.28) * sec.palette.length)));
        items[idx] = {
          x,
          y,
          width: INST_W,
          height: INST_H,
          fill: sec.palette[pIdx]!,
          radius: 9,
          borderWidth: 1.5,
          phase: (c * 0.19 + r * 0.23 + hash * 6.283) % 6.283,
          meta: (pIdx + 1) / sec.palette.length,
        };
        CANVAS_META.push({ x, y, sector: sec, col: c, row: r });
        idx++;
      }
    }
  }
  return encodeInstances(items);
})();

/**
 * Independent C-thread animated tile for the 144-Node showcase.
 * Each of the 144 cards runs its OWN phase-staggered C-clock color & gentle scale
 * breathing animation (`iterations: Infinity`) with ZERO JS re-renders!
 */
const StressTile = memo(function StressTile({
  id,
  x,
  y,
  w,
  h,
  radius,
  opacity,
  surface,
  borderColor,
  colorA,
  colorB,
  textColor,
  mutedColor,
  code,
  msText,
  hovered,
  isLight,
  onHover,
}: {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  opacity: number;
  surface: string;
  borderColor: string;
  colorA: string;
  colorB: string;
  textColor: string;
  mutedColor: string;
  code: string;
  msText: string;
  hovered: boolean;
  isLight: boolean;
  onHover: (id: number | null) => void;
}) {
  // Unique calm independent period (2.6s..5.4s) & phase delay per card — 100% C-thread interpolated!
  const duration = 2.6 + ((id * 17) % 28) * 0.1;
  const delay = ((id * 13) % 30) * 0.09;
  const tintA = isLight ? `${colorA}1a` : `${colorA}2c`;
  const tintB = isLight ? `${colorB}24` : `${colorB}38`;

  const tileAnim = useMemo(
    () => ({
      key: `pulse-${id}-${isLight ? "L" : "D"}`,
      fill: [surface, tintA, tintB, surface],
      borderColor: [borderColor, colorA, colorB, borderColor],
      duration,
      delay,
      ease: "ease-in-out" as const,
      iterations: Infinity,
    }),
    [id, isLight, surface, tintA, tintB, borderColor, colorA, colorB, duration, delay],
  );

  const dotAnim = useMemo(
    () => ({
      key: `dot-${id}`,
      fill: [colorA, colorB, colorA],
      transform: [scale(0.88), scale(1.22), scale(0.88)],
      duration: duration * 0.85,
      delay,
      ease: "ease-in-out" as const,
      iterations: Infinity,
    }),
    [id, colorA, colorB, duration, delay],
  );

  return (
    <Box
      x={x}
      y={hovered ? y - 5 : y}
      width={w}
      height={h}
      radius={radius}
      opacity={opacity}
      fill={hovered ? colorA : surface}
      border={{ width: hovered ? 1.5 : 1, color: hovered ? colorA : borderColor }}
      transform={scale(hovered ? 1.1 : 1)}
      animate={hovered ? undefined : tileAnim}
      transition={NODE_TILE_SPRING}
      onPointerEnter={() => onHover(id)}
      onPointerLeave={() => onHover(null)}
    >
      <Group>
        <Box
          x={9}
          y={9}
          width={8}
          height={8}
          radius={4}
          fill={hovered ? "#ffffff" : colorA}
          animate={hovered ? undefined : dotAnim}
        />
        <Box x={w - 30} y={7} width={22} height={12} alignItems="flex-end">
          <Text font="monospace" size={8} weight="bold" color={hovered ? "#ffffff" : mutedColor}>
            {code}
          </Text>
        </Box>
        <Box x={9} y={h - 20} width={w - 18} height={14}>
          <Text font="monospace" size={9.5} weight="bold" color={hovered ? "#ffffff" : textColor}>
            {msText}
          </Text>
        </Box>
      </Group>
    </Box>
  );
});

/** Aspect-ratio-preserving `<Mirror>` wrapper so live Wayland clients are NEVER stretched or squashed. */
function AspectMirror({
  win,
  boxW,
  boxH,
  fit = "cover",
}: {
  win: WindowInfo;
  boxW: number;
  boxH: number;
  fit?: "cover" | "contain";
}) {
  const sw = Math.max(1, win.width || boxW);
  const sh = Math.max(1, win.height || boxH);
  const ratio = fit === "cover" ? Math.max(boxW / sw, boxH / sh) : Math.min(boxW / sw, boxH / sh);
  const mw = Math.round(sw * ratio);
  const mh = Math.round(sh * ratio);
  const mx = Math.round((boxW - mw) / 2);
  const my = Math.round((boxH - mh) / 2);
  return <Mirror window={win.id} x={mx} y={my} width={mw} height={mh} />;
}

/** Apple Liquid Glass Floating Compositor Dock (Layout Modes + Live Window Shader + Spawn FX + Swap + Spawn). */
const WaylandFloatingBar = memo(function WaylandFloatingBar({
  mainW,
  mainH,
  uiRadius,
  accent,
  pal,
  stageMode,
  onSelectStageMode,
  liveWinFx,
  onSelectLiveWinFx,
  spawnFxMode,
  onSelectFx,
  onSpawn,
  onSwapMaster,
}: {
  mainW: number;
  mainH: number;
  uiRadius: number;
  accent: string;
  pal: StudioPalette;
  stageMode: StudioStageMode;
  onSelectStageMode: (m: StudioStageMode) => void;
  liveWinFx: LiveWindowFx;
  onSelectLiveWinFx: (fx: LiveWindowFx) => void;
  spawnFxMode: SpawnEffectId;
  onSelectFx: (id: SpawnEffectId) => void;
  onSpawn: () => void;
  onSwapMaster: () => void;
}) {
  const barW = 1160;
  const barH = 54;
  const barX = Math.round((mainW - barW) / 2);
  const barY = mainH - 58;
  const dockR = Math.min(20, uiRadius + 4);

  return (
    <Box
      x={barX}
      y={barY}
      width={barW}
      height={barH}
      radius={dockR}
      fill={pal.borderW > 1 ? pal.surface : pal.isLight ? "#ffffff96" : "#0b0f17a8"}
      border={{ width: pal.borderW, color: pal.borderStrong }}
      shadow={pal.shadowLg}
      transition={spring({ stiffness: 310, damping: 31 })}
      shaders={
        pal.borderW > 1
          ? undefined
          : [
              {
                id: "wayland-glass-dock",
                shader: liquidGlassSurfaceShader,
                uniforms: {
                  box0: [barW * 0.5, barH * 0.5, barW * 0.5 - 2, barH * 0.5 - 2],
                  box1: [0, 0, 0, 0],
                  box2: [0, 0, 0, 0],
                  box3: [0, 0, 0, 0],
                  radii: [dockR, 0, 0, 0],
                  melt: 12,
                  refract: 14,
                  dispersion: 0.08,
                  frost: 0.45,
                  cursorRad: 0,
                  lightMode: pal.isLight ? 1 : 0,
                  tint: pal.isLight ? [1, 1, 1, 0.24] : [0.06, 0.08, 0.12, 0.36],
                },
              },
            ]
      }
    >
      <Row width={barW} height={barH} paddingX={12} gap={9} alignItems="center">
        {/* Window Layout Mode Switcher */}
        <Row padding={3} gap={2} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
          {(
            [
              { id: "tile", label: "Tile" },
              { id: "niri", label: "Strip" },
              { id: "desk", label: "Desk" },
              { id: "overview", label: "Overview" },
            ] as const
          ).map((m) => {
            const on = stageMode === m.id;
            return (
              <Pressable
                key={m.id}
                clearHoverOnPress
                onPress={() => onSelectStageMode(m.id)}
                style={{
                  height: 30,
                  paddingX: 10,
                  radius: Math.max(0, Math.min(8, uiRadius - 2)),
                  alignItems: "center",
                  justifyContent: "center",
                  fill: on ? pal.surface : "#00000000",
                  border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                  shadow: on && pal.borderW === 1 ? { y: 1, blur: 4, color: "#00000018" } : undefined,
                }}
              >
                <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </Row>

        <Rect width={1} height={22} fill={pal.border} />

        {/* Live Per-Window Real-Time GPU Shaders */}
        <Text font="monospace" size={9.5} weight="bold" color={pal.textMuted}>
          LIVE
        </Text>
        <Row padding={3} gap={2} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
          {(
            [
              { id: "off", label: "Off" },
              { id: "crt", label: "CRT" },
              { id: "halftone", label: "Halftone" },
              { id: "magnify", label: "Magnify" },
            ] as const
          ).map((fx) => {
            const on = liveWinFx === fx.id;
            return (
              <Pressable
                key={fx.id}
                clearHoverOnPress
                onPress={() => onSelectLiveWinFx(fx.id)}
                style={{
                  height: 30,
                  paddingX: 9,
                  radius: Math.max(0, Math.min(8, uiRadius - 2)),
                  alignItems: "center",
                  justifyContent: "center",
                  fill: on ? pal.surface : "#00000000",
                  border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                  shadow: on && pal.borderW === 1 ? { y: 1, blur: 4, color: "#00000018" } : undefined,
                }}
              >
                <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                  {fx.label}
                </Text>
              </Pressable>
            );
          })}
        </Row>

        <Rect width={1} height={22} fill={pal.border} />

        <Text font="monospace" size={9.5} weight="bold" color={pal.textMuted}>
          FX
        </Text>
        <Row padding={3} gap={2} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
          {SPAWN_EFFECTS.map((fx) => {
            const on = spawnFxMode === fx.id;
            return (
              <Pressable
                key={fx.id}
                clearHoverOnPress
                onPress={() => onSelectFx(fx.id)}
                style={{
                  height: 30,
                  paddingX: 9,
                  radius: Math.max(0, Math.min(8, uiRadius - 2)),
                  alignItems: "center",
                  justifyContent: "center",
                  fill: on ? pal.surface : "#00000000",
                  border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                  shadow: on && pal.borderW === 1 ? { y: 1, blur: 4, color: "#00000018" } : undefined,
                }}
              >
                <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                  {fx.short}
                </Text>
              </Pressable>
            );
          })}
        </Row>

        <Spacer />

        <Pressable
          clearHoverOnPress
          onPress={onSwapMaster}
          style={{
            height: 34,
            paddingX: 11,
            radius: Math.min(9, uiRadius),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            fill: pal.surfaceSubtle,
            border: { width: pal.borderW, color: pal.borderStrong },
          }}
        >
          <Icon src={swapIcon} size={13} tint={pal.text} />
          <Text font="monospace" size={10} weight="bold" color={pal.text}>
            Swap
          </Text>
        </Pressable>
        <Pressable
          clearHoverOnPress
          onPress={onSpawn}
          style={{
            height: 34,
            paddingX: 13,
            radius: Math.min(9, uiRadius),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            fill: accent,
          }}
        >
          <Icon src={plusIcon} size={13} tint={pal.accentInk} />
          <Text size={11.5} weight="bold" color={pal.accentInk}>
            Spawn
          </Text>
        </Pressable>
      </Row>
    </Box>
  );
});

/** Interactive Pure-2D Pointer-Reactive Fluid Vorticity & Topographic Field Panel (replaces fake credit card). */
const FluidSurfacePanel = memo(function FluidSurfacePanel({
  x,
  y,
  colW,
  row1H,
  uiRadius,
  pal,
}: {
  x: number;
  y: number;
  colW: number;
  row1H: number;
  uiRadius: number;
  pal: StudioPalette;
}) {
  const [variant, setVariant] = useState<0 | 1 | 2>(0);
  const modes = ["Mercury", "Contour", "Ink"] as const;

  return (
    <Box
      x={x}
      y={y}
      width={colW}
      height={row1H}
      padding={22}
      gap={14}
      radius={uiRadius}
      flexDirection="column"
      fill={pal.surface}
      border={{ width: pal.borderW, color: pal.border }}
      shadow={pal.shadow}
      transition={spring({ stiffness: 310, damping: 31 })}
    >
      <Row width="100%" alignItems="center">
        <Column gap={2}>
          <Text size={14} weight="bold" color={pal.text}>
            Fluid Field
          </Text>
          <Text size={11.5} color={pal.textMuted}>
            0-lag pointer-reactive vorticity &amp; interference ripples in GLSL
          </Text>
        </Column>
        <Spacer />
        <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
          {modes.map((label, idx) => {
            const on = variant === idx;
            return (
              <Pressable
                key={label}
                clearHoverOnPress
                onPress={() => setVariant(idx as 0 | 1 | 2)}
                style={{
                  height: 26,
                  paddingX: 10,
                  radius: Math.max(0, Math.min(7, uiRadius - 2)),
                  alignItems: "center",
                  justifyContent: "center",
                  fill: on ? pal.surface : "#00000000",
                  border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                }}
              >
                <Text size={10.5} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </Row>
      </Row>

      <Box
        width={colW - 44}
        flexGrow={1}
        radius={Math.min(12, uiRadius)}
        clip
        border={{ width: 1, color: pal.borderStrong }}
        onPointerDown={() => setVariant((v) => ((v + 1) % 3) as 0 | 1 | 2)}
        shaders={[
          {
            id: "craft-fluid-lab",
            shader: fluidLabShader,
            uniforms: { variant, light: pal.isLight ? 1 : 0 },
            transition: tween(0.28, "ease-out"),
          },
        ]}
      />
    </Box>
  );
});

// ---------------------------------------------------------------------------
// 5. Minimalist Hairline Slider
// ---------------------------------------------------------------------------

function HairlineSlider({
  label,
  valueText,
  value,
  onChange,
  accent,
  pal,
  radius,
  width,
}: {
  label: string;
  valueText: string;
  value: number;
  onChange: (v: number) => void;
  accent: string;
  pal: StudioPalette;
  radius: number;
  width: number;
}) {
  const draggingRef = useRef(false);
  const clamped = Math.max(0, Math.min(1, value));
  const fillW = Math.max(10, Math.round(width * clamped));
  const thumbX = Math.max(0, Math.min(width - 16, Math.round(width * clamped - 8)));
  const update = (e: StagePointerEvent) => onChange(Math.max(0, Math.min(1, (e.localX ?? 0) / width)));

  return (
    <Column width={width} gap={7}>
      <Row width={width} alignItems="center">
        <Text size={11.5} weight={500} color={pal.textSub}>
          {label}
        </Text>
        <Spacer />
        <Text font="monospace" size={11} weight="bold" color={pal.text}>
          {valueText}
        </Text>
      </Row>
      <Box
        width={width}
        height={22}
        onPointerDown={(e: StagePointerEvent) => {
          e.stopPropagation();
          draggingRef.current = true;
          update(e);
        }}
        onPointerMove={(e: StagePointerEvent) => {
          if (!draggingRef.current) return;
          e.stopPropagation();
          update(e);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      >
        <Group>
          <Box x={0} y={8} width={width} height={6} radius={Math.min(4, radius)} interactive={false} fill={pal.pillBg} border={{ width: 1, color: pal.border }} />
          <Box x={0} y={8} width={fillW} height={6} radius={Math.min(4, radius)} interactive={false} fill={accent} transition={spring({ stiffness: 460, damping: 34 })} />
          <Box
            x={thumbX}
            y={3}
            width={16}
            height={16}
            radius={Math.min(8, radius)}
            interactive={false}
            fill="#ffffff"
            border={{ width: 1.5, color: accent }}
            shadow={{ y: 2, blur: 6, color: "#00000028" }}
            transition={spring({ stiffness: 460, damping: 32 })}
          />
        </Group>
      </Box>
    </Column>
  );
}

// ---------------------------------------------------------------------------
// 5B. Live Multiplayer Presence & Collaborative Cursors (Isolated from Root!)
// ---------------------------------------------------------------------------

/** Top-bar collaborator avatar stack — isolated so 60Hz cursor moves never re-render Studio. */
const MultiplayerHeaderPill = memo(function MultiplayerHeaderPill({
  pal,
  uiRadius,
  onPeerEvent,
}: {
  pal: StudioPalette;
  uiRadius: number;
  onPeerEvent: (title: string, sub: string, dot: string) => void;
}) {
  const peers = usePeers();
  const seenRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(false);
  const cbRef = useRef(onPeerEvent);
  cbRef.current = onPeerEvent;

  useEffect(() => {
    const prev = seenRef.current;
    if (!mountedRef.current) {
      mountedRef.current = true;
      for (const p of peers) prev.add(p.id);
      return;
    }
    for (const p of peers) {
      if (!prev.has(p.id)) {
        prev.add(p.id);
        if (peers.length > 1) {
          cbRef.current(`${p.name} joined session`, `Multiplayer remote · ${peers.length} live cursors`, p.color);
        }
      }
    }
    const activeIds = new Set(peers.map((p) => p.id));
    for (const id of [...prev]) {
      if (!activeIds.has(id)) prev.delete(id);
    }
  }, [peers]);

  if (peers.length === 0) return null;
  const shown = peers.slice(0, 4);
  const stackW = shown.length > 0 ? (shown.length - 1) * 16 + 24 : 0;

  return (
    <Row
      alignItems="center"
      gap={8}
      paddingLeft={6}
      paddingRight={11}
      height={30}
      radius={uiRadius === 0 ? 0 : 999}
      fill={pal.surfaceSubtle}
      border={{ width: 1, color: peers.length > 1 ? "#10b98166" : pal.border }}
    >
      <Box width={stackW} height={24}>
        <Group>
          {shown.map((p: PeerInfo, idx: number) => (
            <Box
              key={p.id}
              x={idx * 16}
              y={0}
              width={24}
              height={24}
              radius={uiRadius === 0 ? 0 : 12}
              fill={p.color}
              border={{ width: 2, color: pal.surface }}
              alignItems="center"
              justifyContent="center"
              transition={spring({ stiffness: 420, damping: 30 })}
            >
              <Text size={10} weight="bold" color="#ffffff">
                {(p.name[0] ?? "V").toUpperCase()}
              </Text>
            </Box>
          ))}
        </Group>
      </Box>
      <Box width={6} height={6} radius={3} fill="#10b981" />
      <Text font="monospace" size={10} weight={500} color={pal.textSub}>
        {peers.length > 1 ? `${peers.length} live` : "1 live"}
      </Text>
    </Row>
  );
});

/** 60 FPS Zero-Lag Collaborative Cursors Overlay — exact pixel lock with dragged UI (`interactive={false}`). */
const MultiplayerCursorsOverlay = memo(function MultiplayerCursorsOverlay({
  screenW,
  screenH,
}: {
  screenW: number;
  screenH: number;
}) {
  const peers = usePeers();
  const rippleSpring = useMemo(() => spring({ stiffness: 420, damping: 28 }), []);

  // Show collaborative GPU cursors when multiplayer is active (2+ peers) or a named session is running
  const activePeers = peers.filter((p) => p.hasCursor);
  const showCursors = peers.length >= 2 || activePeers.some((p) => !p.name.startsWith("Guest"));
  if (!showCursors || activePeers.length === 0) return null;

  return (
    <Box x={0} y={0} width={screenW} height={screenH} interactive={false}>
      <Group>
        {activePeers.map((peer) => {
          const cx = Math.round(peer.x);
          const cy = Math.round(peer.y);
          return (
            <Box
              key={`peer-cur-${peer.id}`}
              x={cx - 4}
              y={cy - 4}
              width={180}
              height={54}
              interactive={false}
            >
              <Group>
                {/* Click-press spring halo centered directly on pointer tip (4, 4) */}
                <Box
                  x={-10}
                  y={-10}
                  width={28}
                  height={28}
                  radius={14}
                  interactive={false}
                  fill={`${peer.color}36`}
                  border={{ width: 1.8, color: peer.color }}
                  opacity={peer.pressing ? 0.92 : 0}
                  transform={scale(peer.pressing ? 1.55 : 0.45)}
                  transition={rippleSpring}
                />

                {/* Crisp Analytic SDF Arrow Cursor */}
                <Box
                  x={0}
                  y={0}
                  width={28}
                  height={28}
                  interactive={false}
                  transform={scale(peer.pressing ? 0.9 : 1.0)}
                  transition={rippleSpring}
                  shaders={[
                    {
                      id: `peer-arrow-${peer.id}`,
                      shader: multiplayerCursorShader,
                      uniforms: { fillCol: peer.color },
                    },
                  ]}
                />

                {/* Sleek Figma-Style Colored Name Tag Pill */}
                <Box
                  x={17}
                  y={18}
                  height={22}
                  paddingX={9}
                  radius={999}
                  interactive={false}
                  alignItems="center"
                  justifyContent="center"
                  fill={peer.color}
                  border={{ width: 1.5, color: "#ffffffeb" }}
                  shadow={{ y: 4, blur: 12, color: "#00000038" }}
                >
                  <Text size={10.5} weight="bold" color="#ffffff">
                    {peer.name}
                  </Text>
                </Box>
              </Group>
            </Box>
          );
        })}
      </Group>
    </Box>
  );
});

// ---------------------------------------------------------------------------
// 6. Main Application — Proscenium Studio
// ---------------------------------------------------------------------------

export default function ProsceniumStudio() {
  const outputs = useOutputs();
  const output = outputs[0];
  const allWindows = useWindows();
  const screenW = output?.width ?? 1920;
  const screenH = output?.height ?? 1080;

  // Shell State (open full-bleed canvas — starts in sleek Obsidian dark mode!)
  const [view, setView] = useState<NavView>("studio");
  const [themeId, setThemeId] = useState<StudioThemeId>("obsidian");
  const [radiusNorm, setRadiusNorm] = useState(PALETTES.obsidian.defaultRadius);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Studio (Wayland Compositor) States
  const [stageMode, setStageMode] = useState<StudioStageMode>("tile");
  const [liveWinFx, setLiveWinFx] = useState<LiveWindowFx>("off");
  const [deskCam, setDeskCam] = useState({ x: 0, y: 0, zoom: 0.72 });
  const [deskPanning, setDeskPanning] = useState(false);
  const deskPanRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [splitRatio, setSplitRatio] = useState(0.52);
  const [splitDragging, setSplitDragging] = useState(false);
  const splitDragRef = useRef<{ sx: number; sr: number } | null>(null);
  const [spawnFxMode, setSpawnFxMode] = useState<SpawnEffectId>("fluted");
  const [activeWinIdx, setActiveWinIdx] = useState(0);
  const [masterOffset, setMasterOffset] = useState(0);
  const [extraSeq, setExtraSeq] = useState(0);
  const [openingFx, setOpeningFx] = useState<Record<number, SpawnEffectId>>({});
  const [closingFx, setClosingFx] = useState<Record<number, SpawnEffectId>>({});
  const seenWinIdsRef = useRef<Set<number> | null>(null);

  // 10,032-Node Infinite Spatial Canvas + 144-Node Spring Stress Test + 300-Row Data Grid States
  const [stressTab, setStressTab] = useState<"canvas" | "nodes" | "table">("canvas");
  const [canvasPreset, setCanvasPreset] = useState<"macro" | "sector" | "micro">("macro");
  const [canvasCam, setCanvasCam] = useState({ cx: CANVAS_WORLD_W / 2, cy: CANVAS_WORLD_H / 2, zoom: 0.185 });
  const [canvasDragging, setCanvasDragging] = useState(false);
  const canvasDragRef = useRef<{ sx: number; sy: number; cx: number; cy: number } | null>(null);
  const [pickedInstance, setPickedInstance] = useState<number | null>(null);
  const [stressLayout, setStressLayout] = useState<"grid" | "spectrum" | "cluster">("grid");
  const [stressFilter, setStressFilter] = useState<"All" | "GPU" | "Shaders" | "Wayland" | "Motion">("All");
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [gridFilter, setGridFilter] = useState<"All" | "GPU" | "Shaders" | "Wayland" | "Motion">("All");
  const [gridSort, setGridSort] = useState<"id" | "ms">("id");
  const [gridPage, setGridPage] = useState(0);
  const [selectedRows, setSelectedRows] = useState<number[]>([1, 3, 5]);

  // Craft Gallery States (Morphing Pill + Accordion + Apple Liquid Glass SDF / Fluted Glass)
  const [pillStage, setPillStage] = useState<"idle" | "working" | "expanded">("idle");
  const [openAccId, setOpenAccId] = useState<string | null>("springs");
  const [craftGlassMode, setCraftGlassMode] = useState<"liquid" | "fluted">("liquid");
  const [lgLayout, setLgLayout] = useState<"split" | "unified" | "cluster">("split");
  const [lgCursorOrb, setLgCursorOrb] = useState(false);
  const [lgMeltNorm, setLgMeltNorm] = useState(0.58);
  const [lgOrbPos, setLgOrbPos] = useState({ x: 1110, y: 245 });
  const [lgOrbDragging, setLgOrbDragging] = useState(false);
  const lgOrbDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [glassBlurNorm, setGlassBlurNorm] = useState(0.65);
  const [loupePos, setLoupePos] = useState({ x: 440, y: 128 });
  const [loupeDragging, setLoupeDragging] = useState(false);
  const loupeDragRef = useRef<{ sx: number; sy: number; lx: number; ly: number } | null>(null);

  // Linear Tasks States
  const [tasks, setTasks] = useState<TaskItem[]>(INITIAL_TASKS);
  const [taskView, setTaskView] = useState<"board" | "list">("board");
  const [taskFilter, setTaskFilter] = useState<"All" | "Motion" | "Shaders" | "Wayland" | "GLES3">("All");
  const [dragTask, setDragTask] = useState<{ id: string; dx: number; dy: number; tilt: number; targetLane: TaskLane } | null>(null);
  const dragTaskRef = useRef<{ id: string; sx: number; sy: number; lastX: number; originLane: TaskLane } | null>(null);
  const taskSeqRef = useRef(130);

  // Synth Desk States (32-Pad Sequencer + VU Bars + Oscilloscope + 2D XY Pad)
  const [seqPlaying, setSeqPlaying] = useState(true);
  const [seqStep, setSeqStep] = useState(0);
  const [seqPreset, setSeqPreset] = useState<"Pulse" | "Drive" | "Polyrhythm">("Pulse");
  const [seqGrid, setSeqGrid] = useState<boolean[][]>(() => SEQ_PATTERNS.Pulse!.map((r) => [...r]));
  const [xyPad, setXyPad] = useState({ x: 0.58, y: 0.72 });
  const [xyDragging, setXyDragging] = useState(false);
  const xyDragRef = useRef(false);
  const [vuBars, setVuBars] = useState<number[]>(() => Array(12).fill(0.24));

  // Sonner Stacked Spring Toasts
  const [toasts, setToasts] = useState<ToastCard[]>([
    { id: 1, title: "Proscenium Studio", sub: "C + GLES3 · 144-Node Springs · Native Wayland", dot: "#ff4f00" },
  ]);
  const [toastsHovered, setToastsHovered] = useState(false);
  const toastSeqRef = useRef(2);

  const pal = PALETTES[themeId];
  const accent = pal.accent;
  const uiRadius = Math.round(radiusNorm * 22);

  const pushToast = (title: string, sub: string, dot = accent) => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [{ id, title, sub, dot }, ...prev].slice(0, 4));
  };

  const shellSpring = useMemo(() => spring({ stiffness: 310, damping: 31 }), []);
  const snappySpring = useMemo(() => spring({ stiffness: 420, damping: 32 }), []);

  // Spawn 3 startup native Linux GUI apps for Spatial 3D theater (GTK4 Editor + Storm + Red Acer)
  const spawnedRef = useRef(false);
  const allWindowsRef = useRef(allWindows);
  allWindowsRef.current = allWindows;

  useEffect(() => {
    if (spawnedRef.current) return;
    spawnedRef.current = true;
    const t = setTimeout(() => {
      const existing = new Set(allWindowsRef.current.map((w) => w.appId));
      if (!existing.has("org.gnome.TextEditor")) {
        spawnGuiApp(["gnome-text-editor", "--standalone", resolve(process.cwd(), "examples/spawn_effects.ts")]);
      }
      if (!existing.has("org.gnome.Loupe")) {
        spawnGuiApp(["loupe", "/usr/share/backgrounds/vale1ntin0omf-Electric_Veins_of_the_Storm.jpg"]);
      }
    }, 120);
    return () => clearTimeout(t);
  }, []);

  const liveWindows = useMemo<WindowInfo[]>(() => allWindows.filter((w) => !w.parent), [allWindows]);

  // Optical `initial` spawn effect trigger for newly arriving real Linux GUI apps
  const freshWinIds = useMemo(() => {
    if (seenWinIdsRef.current === null) return [] as number[];
    return liveWindows.map((w) => w.id).filter((id) => !seenWinIdsRef.current!.has(id));
  }, [liveWindows]);

  useEffect(() => {
    const ids = liveWindows.map((w) => w.id);
    if (seenWinIdsRef.current === null) {
      if (ids.length >= 2) seenWinIdsRef.current = new Set(ids);
      return;
    }
    const arrived = ids.filter((id) => !seenWinIdsRef.current!.has(id));
    if (arrived.length === 0) return;
    const fxMode = spawnFxMode;
    const fxSpec = getSpawnEffect(fxMode);
    for (const id of arrived) {
      seenWinIdsRef.current.add(id);
      setOpeningFx((prev) => ({ ...prev, [id]: fxMode }));
      setTimeout(() => {
        setOpeningFx((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }, Math.round(fxSpec.duration * 1000) + 320);
    }
  }, [liveWindows, spawnFxMode]);

  // Live Synth Sequencer Heartbeat (runs cleanly while on Synth tab!)
  const seqGridRef = useRef(seqGrid);
  seqGridRef.current = seqGrid;
  const bpm = Math.round(90 + xyPad.x * 80);

  useEffect(() => {
    if (!seqPlaying || view !== "synth") return;
    const stepMs = Math.max(115, Math.round((60000 / bpm) / 2));
    const iv = setInterval(() => {
      setSeqStep((prev) => {
        const next = (prev + 1) % 8;
        const g = seqGridRef.current;
        const hits = [g[0]?.[next], g[1]?.[next], g[2]?.[next], g[3]?.[next]];
        setVuBars((old) =>
          old.map((v, i) => {
            const tr = Math.min(3, Math.floor(i / 3));
            const hit = hits[tr] ? 0.56 + ((i * 19 + next * 29) % 44) / 100 : 0;
            return Number(Math.min(1, Math.max(Math.max(0.1, v * 0.52), hit)).toFixed(2));
          }),
        );
        return next;
      });
    }, stepMs);
    return () => clearInterval(iv);
  }, [seqPlaying, bpm, view]);

  const spawnNextGuiApp = () => {
    const item = SPAWN_POOL[extraSeq % SPAWN_POOL.length]!;
    setExtraSeq((n) => n + 1);
    spawnGuiApp(item.cmd);
    const fxSpec = getSpawnEffect(spawnFxMode);
    pushToast(`Spawning ${item.label}`, `${fxSpec.label} optical effectShader`, accent);
  };

  const closeWithOpticalFx = (winId: number, label: string) => {
    const fxMode = spawnFxMode;
    const fxSpec = getSpawnEffect(fxMode);
    setClosingFx((prev) => ({ ...prev, [winId]: fxMode }));
    pushToast(`Closing ${label}`, `${fxSpec.label} reverse transition`, accent);
    setTimeout(() => {
      close(winId);
      setClosingFx((prev) => {
        const next = { ...prev };
        delete next[winId];
        return next;
      });
    }, Math.round(fxSpec.duration * 1000) + 100);
  };

  const selectTheme = (id: StudioThemeId) => {
    setThemeId(id);
    setRadiusNorm(PALETTES[id].defaultRadius);
    pushToast(`Theme · ${PALETTES[id].label}`, `Radius ${Math.round(PALETTES[id].defaultRadius * 22)}px`, PALETTES[id].accent);
  };

  const uiTheme = useMemo(
    () =>
      createTheme(
        {
          colors: {
            accent,
            accentHover: accent,
            accentSoft: `${accent}20`,
            accentSoftHover: `${accent}30`,
            accentLine: `${accent}55`,
            focusRing: accent,
          },
        },
        darkTheme,
      ),
    [accent],
  );

  if (!output) return null;

  // Open Full-Bleed Architectural Geometry (Floating Top Bar + Unbounded Canvas)
  const pad = 20;
  const gap = 16;
  const topBarH = 54;
  const topBarW = screenW - pad * 2;
  const inspectorW = inspectorOpen ? 332 : 0;
  const mainX = pad;
  const mainY = pad + topBarH + gap;
  const mainW = screenW - pad * 2 - (inspectorOpen ? inspectorW + gap : 0);
  const mainH = screenH - mainY - pad;
  const inspectorX = screenW - pad - 332;

  const navItems: ReadonlyArray<{ id: NavView; icon: string; label: string }> = [
    { id: "studio", icon: splitIcon, label: "Studio" },
    { id: "stress", icon: gridIcon, label: "10K Canvas" },
    { id: "craft", icon: sparklesIcon, label: "Craft" },
    { id: "tasks", icon: kanbanIcon, label: "Tasks" },
    { id: "synth", icon: slidersIcon, label: "Synth" },
  ];
  const activeNavIdx = navItems.findIndex((n) => n.id === view);
  const navTabW = 114;
  const navPillW = navItems.length * navTabW + 8;
  const focusedWin = liveWindows[Math.min(activeWinIdx, Math.max(0, liveWindows.length - 1))];
  const beatEnergy = vuBars.reduce((a, b) => a + b, 0) / vuBars.length;

  return (
    <ThemeProvider theme={uiTheme}>
      <Screen>
        {/* 0. CALM ARCHITECTURAL STUDIO BACKDROP */}
        <Box
          x={0}
          y={0}
          width={screenW}
          height={screenH}
          shaders={[
            {
              id: "studio-bg",
              shader: studioBackdropShader,
              uniforms: { light: pal.isLight ? 1 : 0, accent },
              transition: tween(0.32, "ease-out"),
            },
          ]}
        />

        {/* ==================== 1. SLEEK FLOATING TOP NAVIGATION & THEME BAR ==================== */}
        <Box
          x={pad}
          y={pad}
          width={topBarW}
          height={topBarH}
          radius={Math.min(16, uiRadius + 2)}
          fill={pal.surface}
          border={{ width: pal.borderW, color: pal.border }}
          shadow={pal.shadow}
          transition={shellSpring}
        >
          <Group>
            {/* Left: Minimal Brand Mark + Quiet Live Presence */}
            <Row x={14} y={0} height={topBarH} alignItems="center" gap={10}>
              <Box
                width={28}
                height={28}
                radius={Math.min(8, uiRadius)}
                fill={pal.text}
                alignItems="center"
                justifyContent="center"
                transition={snappySpring}
              >
                <Text size={12.5} weight="bold" color={pal.surface}>
                  P
                </Text>
              </Box>
              <Text size={14} weight="bold" color={pal.text}>
                Proscenium
              </Text>
              <MultiplayerHeaderPill pal={pal} uiRadius={uiRadius} onPeerEvent={pushToast} />
            </Row>

            {/* Center: Shared-Element Gliding 5-View Segmented Pill */}
            <Box
              x={Math.round((topBarW - navPillW) / 2)}
              y={8}
              width={navPillW}
              height={38}
              radius={Math.min(12, uiRadius)}
              fill={pal.pillBg}
              border={{ width: 1, color: pal.border }}
              transition={shellSpring}
            >
              <Group>
                <Box
                  x={4 + activeNavIdx * navTabW}
                  y={4}
                  width={navTabW}
                  height={30}
                  radius={Math.max(0, Math.min(9, uiRadius - 2))}
                  fill={pal.surface}
                  border={{ width: pal.borderW > 1 ? 1.5 : 1, color: pal.borderW > 1 ? pal.borderStrong : `${accent}44` }}
                  shadow={pal.borderW === 1 ? { y: 1, blur: 5, color: "#00000018" } : undefined}
                  transition={snappySpring}
                />
                {navItems.map((item, idx) => {
                  const active = view === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      clearHoverOnPress
                      onPress={() => setView(item.id)}
                      style={({ hovered }) => ({
                        x: 4 + idx * navTabW,
                        y: 4,
                        width: navTabW,
                        height: 30,
                        radius: Math.max(0, Math.min(9, uiRadius - 2)),
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 7,
                        fill: !active && hovered ? pal.surfaceHover : "#00000000",
                        transition: snappySpring,
                      })}
                    >
                      <Icon src={item.icon} size={14} tint={active ? accent : pal.textSub} />
                      <Text size={12} weight={active ? "bold" : 500} color={active ? pal.text : pal.textSub}>
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </Group>
            </Box>

            {/* Right: Instant 4-Theme Switcher + ⌘K + Optical Inspector Toggle */}
            <Row x={topBarW - 436} y={0} width={422} height={topBarH} alignItems="center" justifyContent="flex-end" gap={8}>
              <Row padding={3} gap={3} radius={Math.min(11, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
                {(["paper", "obsidian", "amber", "brutalist"] as const).map((tid) => {
                  const on = themeId === tid;
                  return (
                    <Pressable
                      key={tid}
                      clearHoverOnPress
                      onPress={() => selectTheme(tid)}
                      style={{
                        height: 30,
                        paddingX: 11,
                        radius: Math.max(0, Math.min(8, uiRadius - 2)),
                        alignItems: "center",
                        justifyContent: "center",
                        fill: on ? pal.surface : "#00000000",
                        border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                        shadow: on && pal.borderW === 1 ? { y: 1, blur: 4, color: "#00000018" } : undefined,
                      }}
                    >
                      <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                        {PALETTES[tid].label}
                      </Text>
                    </Pressable>
                  );
                })}
              </Row>

              <Pressable
                clearHoverOnPress
                onPress={() => setPaletteOpen((o) => !o)}
                style={{
                  height: 34,
                  paddingX: 10,
                  radius: Math.min(9, uiRadius),
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  fill: pal.surfaceSubtle,
                  border: { width: pal.borderW, color: pal.border },
                }}
              >
                <Icon src={commandIcon} size={12} tint={pal.textSub} />
                <Text font="monospace" size={11} weight="bold" color={pal.textSub}>
                  K
                </Text>
              </Pressable>

              <Pressable
                clearHoverOnPress
                onPress={() => setInspectorOpen((o) => !o)}
                style={{
                  height: 34,
                  paddingX: 10,
                  radius: Math.min(9, uiRadius),
                  alignItems: "center",
                  justifyContent: "center",
                  fill: inspectorOpen ? pal.accentSoft : pal.surfaceSubtle,
                  border: { width: pal.borderW, color: inspectorOpen ? accent : pal.border },
                }}
              >
                <Icon src={panelRightIcon} size={14} tint={inspectorOpen ? accent : pal.textSub} />
              </Pressable>
            </Row>
          </Group>
        </Box>

        {/* ==================== 2. FULL-BLEED OPEN STAGE CANVAS ==================== */}
        <Box
          x={mainX}
          y={mainY}
          width={mainW}
          height={mainH}
          transition={shellSpring}
        >
          <Group>
            {/* ==================== VIEW 1: WAYLAND STUDIO (Open Desktop Compositor Stage) ==================== */}
            {view === "studio" && (() => {
              const stagePad = 0;
              const stageTop = 0;
              const dockReserve = 74;
              const stageW = mainW - stagePad * 2;
              const stageH = mainH - stageTop - dockReserve;
              const shownWins = liveWindows.slice(0, 4);
              const winCount = shownWins.length;
              const splitGap = 18;
              const leftW = Math.round((stageW - splitGap) * splitRatio);
              const rightW = stageW - splitGap - leftW;

              const safeActiveIdx = winCount > 0 ? Math.min(activeWinIdx, winCount - 1) : 0;
              const liveFxNum = liveWinFx === "crt" ? 1 : liveWinFx === "halftone" ? 2 : liveWinFx === "magnify" ? 3 : 0;

              return (
                <Group>
                  {/* Infinite Zoomable 2D Spatial Desk Pan/Wheel Layer */}
                  {stageMode === "desk" && (
                    <Box
                      x={0}
                      y={0}
                      width={stageW}
                      height={stageH}
                      onPointerDown={(e: StagePointerEvent) => {
                        deskPanRef.current = { sx: e.screenX, sy: e.screenY, ox: deskCam.x, oy: deskCam.y };
                        setDeskPanning(true);
                      }}
                      onPointerMove={(e: StagePointerEvent) => {
                        const d = deskPanRef.current;
                        if (!d) return;
                        setDeskCam((c) => ({ ...c, x: Math.round(d.ox + (e.screenX - d.sx)), y: Math.round(d.oy + (e.screenY - d.sy)) }));
                      }}
                      onPointerUp={() => {
                        deskPanRef.current = null;
                        setDeskPanning(false);
                      }}
                      onWheel={(e: StageWheelEvent) => {
                        const factor = e.delta < 0 ? 1.12 : 0.89;
                        setDeskCam((c) => ({ ...c, zoom: Number(Math.max(0.45, Math.min(1.25, c.zoom * factor)).toFixed(3)) }));
                      }}
                    />
                  )}

                  {shownWins.map((win, rawIdx) => {
                    // Rotating slot index enables smooth C-spring Master-Swap in Hypr Tile!
                    const slotIdx = winCount > 0 ? (rawIdx + masterOffset) % winCount : rawIdx;
                    const meta = appMeta(win);
                    const isFocused = rawIdx === safeActiveIdx;

                    let wx = stagePad;
                    let wy = stageTop;
                    let ww = stageW;
                    let wh = stageH;
                    let sc = 1;

                    if (stageMode === "desk") {
                      // Infinite 2D Zoomable Spatial Desktop of Real Live Wayland Apps!
                      const deskW = 940;
                      const deskH = 680;
                      const col = rawIdx % 2;
                      const row = Math.floor(rawIdx / 2);
                      const worldX = (col - 0.5) * (deskW + 56);
                      const worldY = (row - (winCount > 2 ? 0.5 : 0)) * (deskH + 56);
                      wx = Math.round(stageW * 0.5 + deskCam.x + worldX * deskCam.zoom - deskW * 0.5);
                      wy = Math.round(stageH * 0.5 + deskCam.y + worldY * deskCam.zoom - deskH * 0.5);
                      ww = deskW;
                      wh = deskH;
                      sc = deskCam.zoom;
                    } else if (stageMode === "niri") {
                      // Smooth Niri-style Horizontal Scrolling Strip (full-height columns, ZERO overlap!)
                      const colW = Math.round(Math.min(920, stageW * 0.62));
                      const colGap = 24;
                      const focusOffset = safeActiveIdx * (colW + colGap);
                      const centerShift = Math.round((stageW - colW) / 2);
                      wx = stagePad + centerShift + rawIdx * (colW + colGap) - focusOffset;
                      wy = stageTop;
                      ww = colW;
                      wh = stageH;
                      sc = isFocused ? 1.0 : 0.96;
                    } else if (stageMode === "overview") {
                      // Clean Exposé Overview — every app neatly side-by-side with generous gaps!
                      const oGap = 24;
                      const oW = Math.floor((stageW - oGap * Math.max(0, winCount - 1)) / Math.max(1, winCount));
                      const oH = Math.round(stageH * 0.72);
                      wx = stagePad + rawIdx * (oW + oGap);
                      wy = stageTop + Math.round((stageH - oH) / 2);
                      ww = oW;
                      wh = oH;
                      sc = isFocused ? 1.03 : 0.97;
                    } else {
                      // Hypr Master-Stack Tile with Live Split-Pane Resize + Swap Master!
                      if (winCount === 1) {
                        wx = stagePad; wy = stageTop; ww = stageW; wh = stageH;
                      } else if (winCount === 2) {
                        wx = slotIdx === 0 ? stagePad : stagePad + leftW + splitGap;
                        wy = stageTop;
                        ww = slotIdx === 0 ? leftW : rightW;
                        wh = stageH;
                      } else if (winCount === 3) {
                        const halfH = Math.round((stageH - splitGap) / 2);
                        if (slotIdx === 0) {
                          wx = stagePad; wy = stageTop; ww = leftW; wh = stageH;
                        } else if (slotIdx === 1) {
                          wx = stagePad + leftW + splitGap; wy = stageTop; ww = rightW; wh = halfH;
                        } else {
                          wx = stagePad + leftW + splitGap; wy = stageTop + halfH + splitGap; ww = rightW; wh = stageH - halfH - splitGap;
                        }
                      } else {
                        const halfH = Math.round((stageH - splitGap) / 2);
                        const col = slotIdx % 2;
                        const row = Math.floor(slotIdx / 2);
                        wx = col === 0 ? stagePad : stagePad + leftW + splitGap;
                        wy = row === 0 ? stageTop : stageTop + halfH + splitGap;
                        ww = col === 0 ? leftW : rightW;
                        wh = row === 0 ? halfH : stageH - halfH - splitGap;
                      }
                    }

                    const isClosing = win.id in closingFx;
                    const isFresh = freshWinIds.includes(win.id);
                    const isOpening = isFresh || win.id in openingFx;
                    const activeFxId: SpawnEffectId = closingFx[win.id] ?? openingFx[win.id] ?? spawnFxMode;
                    const spawnFx = buildSpawnEffectUse(activeFxId, isClosing ? 1 : 0, 104, isOpening && !isClosing);

                    return (
                      <Box
                        key={`studio-win-${win.id}`}
                        x={wx}
                        y={wy}
                        width={ww}
                        height={wh}
                        radius={uiRadius}
                        transform={scale(sc)}
                        shadow={isFocused ? pal.shadowLg : pal.shadow}
                        shaders={[spawnFx.use as never]}
                        initial={isOpening ? (spawnFx.hidden as never) : undefined}
                        transition={splitDragging || deskPanning ? { transform: snappySpring } : shellSpring}
                        onPointerDown={() => {
                          setActiveWinIdx(rawIdx);
                          focus(win.id);
                        }}
                      >
                        <Box
                          x={0}
                          y={0}
                          width={ww}
                          height={wh}
                          radius={uiRadius}
                          clip
                          flexDirection="column"
                          fill={pal.winBg}
                          border={{ width: pal.borderW, color: isFocused ? (themeId === "brutalist" ? "#18181b" : accent) : pal.border }}
                          transition={splitDragging || deskPanning ? undefined : shellSpring}
                        >
                          <Row width="100%" height={34} paddingX={14} gap={8} alignItems="center" fill={pal.winChrome}>
                            <Box width={8} height={8} radius={themeId === "brutalist" ? 0 : 4} fill={meta.dot} />
                            <Text size={11.5} weight="bold" color={pal.text}>
                              {meta.name}
                            </Text>
                            <Text font="monospace" size={9.5} color={pal.textMuted}>
                              {meta.tag}
                            </Text>
                            <Spacer />
                            <Text font="monospace" size={9.5} color={pal.textMuted}>
                              {stageMode === "niri" ? `COL ${rawIdx + 1}` : stageMode === "desk" ? `${Math.round(deskCam.zoom * 100)}%` : `${Math.round(ww)}×${Math.round(wh - 34)}`}
                            </Text>
                            <Pressable
                              clearHoverOnPress
                              onPress={() => closeWithOpticalFx(win.id, meta.name)}
                              style={{ width: 22, height: 22, radius: Math.min(6, uiRadius), alignItems: "center", justifyContent: "center", fill: pal.surfaceHover }}
                            >
                              <Icon src={closeIcon} size={12} tint={pal.textSub} />
                            </Pressable>
                          </Row>
                          <Box
                            width={ww}
                            height={Math.max(100, wh - 34)}
                            clip
                            shaders={[
                              {
                                id: `live-win-fx-${win.id}`,
                                shader: liveWindowEffect,
                                uniforms: { mode: liveFxNum },
                              },
                            ]}
                          >
                            <Window window={win.id} x={0} y={0} width={ww} height={Math.max(100, wh - 34)} tiled />
                          </Box>
                        </Box>
                      </Box>
                    );
                  })}

                  {/* Infinite Desk Floating Zoom Controls + Live Picture-in-Picture <AspectMirror> Portal */}
                  {stageMode === "desk" && (
                    <Group>
                      <Row
                        x={stageW - 224}
                        y={12}
                        padding={4}
                        gap={4}
                        radius={Math.min(12, uiRadius)}
                        fill={pal.surface}
                        border={{ width: pal.borderW, color: pal.borderStrong }}
                        shadow={pal.shadow}
                      >
                        {(
                          [
                            { label: "55%", z: 0.55 },
                            { label: "72%", z: 0.72 },
                            { label: "100%", z: 1.0 },
                          ] as const
                        ).map((preset) => {
                          const on = Math.abs(deskCam.zoom - preset.z) < 0.04;
                          return (
                            <Pressable
                              key={preset.label}
                              clearHoverOnPress
                              onPress={() => setDeskCam({ x: 0, y: 0, zoom: preset.z })}
                              style={{
                                height: 28,
                                paddingX: 11,
                                radius: Math.max(0, Math.min(8, uiRadius - 2)),
                                alignItems: "center",
                                justifyContent: "center",
                                fill: on ? pal.surfaceSubtle : "#00000000",
                                border: { width: on ? 1 : 0, color: pal.borderStrong },
                              }}
                            >
                              <Text font="monospace" size={10.5} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                                {preset.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </Row>

                      {focusedWin && (
                        <Box
                          x={stageW - 296}
                          y={stageH - 196}
                          width={280}
                          height={180}
                          radius={Math.min(14, uiRadius)}
                          clip
                          flexDirection="column"
                          fill={pal.winBg}
                          border={{ width: pal.borderW, color: pal.borderStrong }}
                          shadow={pal.shadowLg}
                        >
                          <Row width={280} height={26} paddingX={10} gap={6} alignItems="center" fill={pal.winChrome}>
                            <Box width={6} height={6} radius={3} fill="#10b981" />
                            <Text font="monospace" size={9.5} weight="bold" color={pal.textSub}>
                              {`PIP · ${appMeta(focusedWin).name}`}
                            </Text>
                          </Row>
                          <Box width={280} height={154} clip>
                            <AspectMirror win={focusedWin} boxW={280} boxH={154} fit="cover" />
                          </Box>
                        </Box>
                      )}
                    </Group>
                  )}

                  {/* Live Split-Pane Resize Handle */}
                  {stageMode === "tile" && winCount >= 2 && (
                    <Box
                      x={stagePad + leftW + 1}
                      y={stageTop}
                      width={splitGap - 2}
                      height={stageH}
                      alignItems="center"
                      justifyContent="center"
                      onPointerDown={(e: StagePointerEvent) => {
                        e.stopPropagation();
                        splitDragRef.current = { sx: e.screenX, sr: splitRatio };
                        setSplitDragging(true);
                      }}
                      onPointerMove={(e: StagePointerEvent) => {
                        const d = splitDragRef.current;
                        if (!d) return;
                        e.stopPropagation();
                        setSplitRatio(Number(Math.max(0.28, Math.min(0.72, d.sr + (e.screenX - d.sx) / Math.max(400, stageW))).toFixed(3)));
                      }}
                      onPointerUp={() => {
                        splitDragRef.current = null;
                        setSplitDragging(false);
                      }}
                    >
                      <Box width={splitDragging ? 5 : 4} height={splitDragging ? 96 : 48} radius={3} fill={splitDragging ? accent : pal.borderStrong} transition={snappySpring} />
                    </Box>
                  )}

                  {/* Apple Liquid Glass Floating Compositor Dock */}
                  <WaylandFloatingBar
                    mainW={mainW}
                    mainH={mainH}
                    uiRadius={uiRadius}
                    accent={accent}
                    pal={pal}
                    stageMode={stageMode}
                    onSelectStageMode={(m) => {
                      setStageMode(m);
                      if (m === "desk") setDeskCam({ x: 0, y: 0, zoom: 0.72 });
                    }}
                    liveWinFx={liveWinFx}
                    onSelectLiveWinFx={(fx) => {
                      setLiveWinFx(fx);
                      pushToast(`Window Shader · ${fx.toUpperCase()}`, fx === "off" ? "Native pass-through" : "Live GLSL effectShader on Wayland clients", accent);
                    }}
                    spawnFxMode={spawnFxMode}
                    onSelectFx={(fx) => {
                      setSpawnFxMode(fx);
                      pushToast(`Optical FX · ${getSpawnEffect(fx).label}`, "Armed for next Wayland open / close", accent);
                    }}
                    onSpawn={spawnNextGuiApp}
                    onSwapMaster={() => {
                      setMasterOffset((m) => m + 1);
                      setActiveWinIdx((i) => (winCount > 0 ? (i + 1) % winCount : 0));
                    }}
                  />
                </Group>
              );
            })()}

            {/* ==================== VIEW 2A: 10,032-NODE INFINITE SPATIAL CANVAS + SEMANTIC ZOOM (LOD) ==================== */}
            {view === "stress" && stressTab === "canvas" && (() => {
              const fieldY = 58;
              const fieldW = mainW;
              const fieldH = mainH - fieldY;
              const { cx, cy, zoom } = canvasCam;
              const tx = fieldW / 2 - cx * zoom;
              const ty = fieldH / 2 - cy * zoom;
              const picked = pickedInstance !== null && pickedInstance >= 0 && pickedInstance < CANVAS_META.length ? CANVAS_META[pickedInstance]! : null;
              const sec1 = CANVAS_SECTORS[1]!;
              const heroCx = sec1.x + sec1.w / 2; // 4733
              const heroCy = sec1.y + sec1.h / 2; // 1021

              const jumpPreset = (p: "macro" | "sector" | "micro") => {
                setCanvasPreset(p);
                if (p === "macro") {
                  setCanvasCam({ cx: CANVAS_WORLD_W / 2, cy: CANVAS_WORLD_H / 2, zoom: 0.185 });
                  pushToast("Semantic LOD 0 · Macro (10,032)", "All 10,032 GPU-instanced nodes in 1 draw call", accent);
                } else if (p === "sector") {
                  setCanvasCam({ cx: heroCx, cy: heroCy, zoom: 0.62 });
                  pushToast("Semantic LOD 1 · Sector Zoom", "C-side frustum culling + mid-tier LOD fade-in", "#0ea5e9");
                } else {
                  setCanvasCam({ cx: heroCx, cy: heroCy, zoom: 1.85 });
                  pushToast("Semantic LOD 2 · Micro Detail", "~96% offscreen culled · live Wayland <Mirror> revealed", "#10b981");
                }
              };

              return (
                <Group>
                  {/* Floating Control Strip: Sub-Views + Semantic Zoom Presets + Live GPU Telemetry */}
                  <Row x={0} y={0} width={fieldW} height={44} alignItems="center" gap={10}>
                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(
                        [
                          { id: "canvas", label: "10K Spatial Canvas" },
                          { id: "nodes", label: "144 Spring Nodes" },
                          { id: "table", label: "300-Row Data Grid" },
                        ] as const
                      ).map((st) => {
                        const on = stressTab === st.id;
                        return (
                          <Pressable
                            key={st.id}
                            clearHoverOnPress
                            onPress={() => setStressTab(st.id)}
                            style={{
                              height: 30,
                              paddingX: 12,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? accent : "#00000000",
                            }}
                          >
                            <Text size={11} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                              {st.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>

                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(
                        [
                          { id: "macro", label: "0.18× Macro (10K)" },
                          { id: "sector", label: "0.62× Sector LOD" },
                          { id: "micro", label: "1.85× Micro + Live" },
                        ] as const
                      ).map((pr) => {
                        const on = canvasPreset === pr.id;
                        return (
                          <Pressable
                            key={pr.id}
                            clearHoverOnPress
                            onPress={() => jumpPreset(pr.id)}
                            style={{
                              height: 30,
                              paddingX: 12,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? pal.pillBg : "#00000000",
                              border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                            }}
                          >
                            <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                              {pr.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>

                    <Spacer />

                    <Box paddingX={13} height={36} radius={uiRadius === 0 ? 0 : 999} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} alignItems="center" justifyContent="center">
                      <Text font="monospace" size={10.5} weight="bold" color={picked ? picked.sector.accent : accent}>
                        {picked
                          ? `PICKED #${pickedInstance!.toString().padStart(5, "0")} · ${picked.sector.name} (${picked.col},${picked.row}) · ${zoom.toFixed(2)}×`
                          : `${CANVAS_NODE_COUNT.toLocaleString()} GPU INSTANCES · 1 DRAW CALL · 0.06ms · ${zoom.toFixed(2)}×`}
                      </Text>
                    </Box>
                  </Row>

                  {/* Clipped Infinite Spatial Canvas Viewport */}
                  <Box
                    x={0}
                    y={fieldY}
                    width={fieldW}
                    height={fieldH}
                    radius={uiRadius}
                    clip
                    fill={pal.isLight ? "#0e121b" : "#07090f"}
                    border={{ width: pal.borderW, color: pal.border }}
                    shadow={pal.shadow}
                    onPointerDown={(e: StagePointerEvent) => {
                      canvasDragRef.current = { sx: e.screenX, sy: e.screenY, cx: canvasCam.cx, cy: canvasCam.cy };
                      setCanvasDragging(true);
                    }}
                    onPointerMove={(e: StagePointerEvent) => {
                      const d = canvasDragRef.current;
                      if (!d) return;
                      setCanvasCam((prev) => ({
                        ...prev,
                        cx: d.cx - (e.screenX - d.sx) / prev.zoom,
                        cy: d.cy - (e.screenY - d.sy) / prev.zoom,
                      }));
                    }}
                    onPointerUp={() => {
                      canvasDragRef.current = null;
                      setCanvasDragging(false);
                    }}
                    onWheel={(e: StageWheelEvent) => {
                      const factor = e.delta < 0 ? 1.18 : 1 / 1.18;
                      setCanvasCam((prev) => ({ ...prev, zoom: Math.max(0.12, Math.min(3.5, prev.zoom * factor)) }));
                    }}
                  >
                    <Group>
                      {/* World-Space Camera Transform Container (Animated in C at 60 FPS!) */}
                      <Group
                        x={0}
                        y={0}
                        originX={0}
                        originY={0}
                        transform={[translate(tx, ty), scale(zoom)]}
                        transition={canvasDragging ? undefined : CANVAS_CAMERA_SPRING}
                      >
                        {/* 10,032 Hardware-Instanced GPU Nodes (Single Persistent VBO + 16×16 Spatial Frustum Culling!) */}
                        <Instances
                          data={CANVAS_10K_B64}
                          width={CANVAS_WORLD_W}
                          height={CANVAS_WORLD_H}
                          borderColor="#ffffff24"
                          pulse={1.45}
                          onPointerMove={(e: StagePointerEvent) => {
                            if (canvasDragRef.current) return;
                            if (typeof e.instance === "number" && e.instance >= 0) {
                              setPickedInstance((cur) => (cur === e.instance ? cur : e.instance!));
                            }
                          }}
                          onPointerDown={(e: StagePointerEvent) => {
                            if (typeof e.instance === "number" && e.instance >= 0) {
                              setPickedInstance(e.instance);
                            }
                          }}
                        />

                        {/* Selection Reticle over O(1) Spatial-Picked Instance */}
                        {picked && (
                          <Box
                            x={picked.x - 5}
                            y={picked.y - 5}
                            width={INST_W + 10}
                            height={INST_H + 10}
                            radius={12}
                            border={{ width: 4, color: "#ffffff" }}
                            fill={`${picked.sector.accent}44`}
                            interactive={false}
                            transition={snappySpring}
                          />
                        )}

                        {/* ===== SEMANTIC ZOOM LEVEL 0 (Macro Overview: maxZoom 0.44) — Evaluated purely in C! ===== */}
                        <Group maxZoom={0.44} lodFade={0.35}>
                          {CANVAS_SECTORS.map((sec) => (
                            <Box
                              key={`macro-${sec.id}`}
                              x={sec.x + 220}
                              y={sec.y + Math.round(sec.h / 2) - 240}
                              width={sec.w - 440}
                              height={480}
                              padding={64}
                              gap={28}
                              radius={64}
                              cull
                              interactive={false}
                              flexDirection="column"
                              justifyContent="center"
                              fill="#080b12e2"
                              border={{ width: 10, color: sec.accent }}
                            >
                              <Row alignItems="center" gap={36}>
                                <Box width={44} height={44} radius={22} fill={sec.accent} />
                                <Text size={136} weight="bold" color="#f8fafc">
                                  {sec.name}
                                </Text>
                              </Row>
                              <Text font="monospace" size={76} weight="bold" color={sec.accent}>
                                {`${sec.tag} · 1,672 GPU INSTANCES`}
                              </Text>
                            </Box>
                          ))}
                        </Group>

                        {/* ===== SEMANTIC ZOOM LEVEL 1 (Sector Mid-LOD: minZoom 0.36 .. maxZoom 1.32) — Evaluated purely in C! ===== */}
                        <Group minZoom={0.36} maxZoom={1.32} lodFade={0.35}>
                          {[
                            { x: sec1.x + 120, y: sec1.y + 390, title: "GLES3 INSTANCED VBO", sub: "10,032 nodes · 48B stride · 1 draw call", col: "#38bdf8" },
                            { x: sec1.x + sec1.w - 1340, y: sec1.y + 390, title: "16×16 SPATIAL CHUNKS", sub: "CPU AABB frustum cull in 0.01ms", col: "#10b981" },
                            { x: sec1.x + 120, y: sec1.y + 1330, title: "C-SIDE SEMANTIC LOD", sub: "Hermite smoothstep fade · 0 JS re-renders", col: "#a78bfa" },
                            { x: sec1.x + sec1.w - 1340, y: sec1.y + 1330, title: "O(1) SPATIAL PICKING", sub: "Hover or click any of 10,032 live tiles", col: "#fbbf24" },
                          ].map((card) => (
                            <Box
                              key={card.title}
                              x={card.x}
                              y={card.y}
                              width={1220}
                              height={310}
                              padding={44}
                              gap={18}
                              radius={30}
                              cull
                              interactive={false}
                              flexDirection="column"
                              justifyContent="center"
                              fill="#0a0e18e8"
                              border={{ width: 4, color: card.col }}
                            >
                              <Row alignItems="center" gap={20}>
                                <Box width={22} height={22} radius={11} fill={card.col} />
                                <Text size={44} weight="bold" color="#f8fafc">
                                  {card.title}
                                </Text>
                              </Row>
                              <Text font="monospace" size={28} color="#94a3b8">
                                {card.sub}
                              </Text>
                            </Box>
                          ))}
                        </Group>

                        {/* ===== SEMANTIC ZOOM LEVEL 2 (Micro Detail + Live Wayland <Mirror>: minZoom 1.08) — Pure C LOD! ===== */}
                        <Group minZoom={1.08} lodFade={0.35}>
                          <Box
                            x={heroCx - 470}
                            y={heroCy - 210}
                            width={940}
                            height={420}
                            padding={18}
                            gap={16}
                            radius={16}
                            cull
                            flexDirection="row"
                            fill="#090d16f2"
                            border={{ width: 1.5, color: "#38bdf8" }}
                            shadow={{ y: 18, blur: 40, color: "#00000099" }}
                          >
                            {/* Left Micro Card: Real GPU Telemetry */}
                            <Column width={214} height="100%" padding={14} gap={10} radius={10} fill="#111827" border={{ width: 1, color: "#1e293b" }}>
                              <Row alignItems="center" gap={6}>
                                <Box width={7} height={7} radius={4} fill="#10b981" />
                                <Text font="monospace" size={8.5} weight="bold" color="#10b981">
                                  SEMANTIC LOD 2
                                </Text>
                              </Row>
                              <Text size={14} weight="bold" color="#f8fafc">
                                GPU Spatial Engine
                              </Text>
                              <Text size={9.5} color="#94a3b8">
                                96% of offscreen tiles culled in C before touching GLES.
                              </Text>
                              <Spacer />
                              {[
                                { k: "TOTAL NODES", v: "10,032", c: "#38bdf8" },
                                { k: "GPU DRAW", v: "0.06 ms", c: "#10b981" },
                                { k: "DRAW CALLS", v: "1 instanced", c: "#f59e0b" },
                                { k: "CULLED AT 1.85×", v: "~96.4%", c: "#a78bfa" },
                              ].map((m) => (
                                <Row key={m.k} width="100%" alignItems="center" paddingY={4} border={{ width: 0, color: "#00000000" }}>
                                  <Text font="monospace" size={8} color="#64748b">{m.k}</Text>
                                  <Spacer />
                                  <Text font="monospace" size={9.5} weight="bold" color={m.c}>{m.v}</Text>
                                </Row>
                              ))}
                            </Column>

                            {/* Center Micro Card: Live 60 FPS Wayland <Mirror> inside the 10K Spatial Canvas! */}
                            <Column flexGrow={1} height="100%" gap={8}>
                              <Row width="100%" alignItems="center" gap={8}>
                                <Box width={8} height={8} radius={4} fill="#38bdf8" />
                                <Text size={11.5} weight="bold" color="#f8fafc">
                                  Live Wayland Surface Embedded in 10K Canvas
                                </Text>
                                <Spacer />
                                <Text font="monospace" size={8.5} color="#38bdf8">
                                  DMA-BUF · 60 FPS
                                </Text>
                              </Row>
                              {focusedWin ? (
                                <Box flexGrow={1} width="100%" radius={10} clip fill="#0f172a" border={{ width: 1, color: "#334155" }}>
                                  <AspectMirror win={focusedWin} boxW={452} boxH={352} fit="cover" />
                                </Box>
                              ) : (
                                <Box flexGrow={1} width="100%" radius={10} fill="#0f172a" alignItems="center" justifyContent="center">
                                  <Text font="monospace" size={10} color="#64748b">Live Wayland Surface</Text>
                                </Box>
                              )}
                            </Column>

                            {/* Right Micro Card: Spatial Picker Readout */}
                            <Column width={202} height="100%" padding={14} gap={10} radius={10} fill="#111827" border={{ width: 1, color: "#1e293b" }}>
                              <Text font="monospace" size={8.5} weight="bold" color="#fbbf24">
                                O(1) SPATIAL PICKER
                              </Text>
                              <Text size={13} weight="bold" color="#f8fafc">
                                {picked ? `Node #${pickedInstance!.toString().padStart(5, "0")}` : "Node #04821"}
                              </Text>
                              <Text font="monospace" size={9} color={picked ? picked.sector.accent : "#38bdf8"}>
                                {picked ? picked.sector.name : "WAYLAND COMPOSITOR"}
                              </Text>
                              <Text size={9.5} color="#94a3b8">
                                Every one of the 10,032 GPU instances is individually pickable via C's 16×16 spatial cell lookup.
                              </Text>
                              <Spacer />
                              <Box width="100%" padding={10} radius={8} fill="#0f172a" border={{ width: 1, color: "#1e293b" }} flexDirection="column" gap={4}>
                                <Text font="monospace" size={8} color="#64748b">WORLD COORDS</Text>
                                <Text font="monospace" size={10} weight="bold" color="#f8fafc">
                                  {picked ? `(${picked.x}, ${picked.y})` : "(4733, 1021)"}
                                </Text>
                              </Box>
                            </Column>
                          </Box>
                        </Group>
                      </Group>

                      {/* Bottom-Left Subtle Spatial Canvas Legend Pill */}
                      <Row
                        x={16}
                        y={fieldH - 46}
                        height={32}
                        paddingX={12}
                        gap={10}
                        radius={uiRadius === 0 ? 0 : 999}
                        alignItems="center"
                        fill="#0b0f19dd"
                        border={{ width: 1, color: "#ffffff24" }}
                      >
                        <Box width={7} height={7} radius={4} fill="#10b981" />
                        <Text font="monospace" size={9.5} weight="bold" color="#e2e8f0">
                          {`DRAG TO PAN · WHEEL TO ZOOM · LOD ${zoom < 0.40 ? "0 MACRO" : zoom < 1.15 ? "1 SECTOR" : "2 MICRO"}`}
                        </Text>
                      </Row>
                    </Group>
                  </Box>
                </Group>
              );
            })()}

            {/* ==================== VIEW 2B: 144-NODE MANY-ELEMENT STRESS TEST ==================== */}
            {view === "stress" && stressTab === "nodes" && (() => {
              const ctrlY = 0;
              const fieldX = 0;
              const fieldY = 58;
              const fieldW = mainW;
              const fieldH = mainH - fieldY;

              const visibleNodes = stressFilter === "All" ? STRESS_NODES : STRESS_NODES.filter((n) => n.group === stressFilter);
              const sortedIds =
                stressLayout === "spectrum"
                  ? [...visibleNodes].sort((a, b) => a.hueOrder - b.hueOrder || a.id - b.id).map((n) => n.id)
                  : stressLayout === "cluster"
                    ? [...visibleNodes].sort((a, b) => a.group.localeCompare(b.group) || a.ms - b.ms).map((n) => n.id)
                    : visibleNodes.map((n) => n.id);
              const rankMap = new Map(sortedIds.map((id, idx) => [id, idx]));

              const cols = stressFilter === "All" ? 16 : 9;
              const rows = Math.ceil(Math.max(1, visibleNodes.length) / cols);
              const tileGap = 10;
              const tileW = Math.min(108, Math.floor((fieldW - 36 - (cols - 1) * tileGap) / cols));
              const tileH = Math.min(86, Math.floor((fieldH - 36 - (rows - 1) * tileGap) / Math.max(1, rows)));
              const gridTotalW = cols * tileW + (cols - 1) * tileGap;
              const gridTotalH = rows * tileH + (rows - 1) * tileGap;
              const originX = Math.round((fieldW - gridTotalW) / 2);
              const originY = Math.round((fieldH - gridTotalH) / 2);

              return (
                <Group>
                  {/* Open Floating Control Strip: Sub-View + Layout Morphs + Group Filter + Live Node Counter */}
                  <Row x={0} y={ctrlY} width={fieldW} height={44} alignItems="center" gap={10}>
                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(
                        [
                          { id: "canvas", label: "10K Spatial Canvas" },
                          { id: "nodes", label: "144 Spring Nodes" },
                          { id: "table", label: "300-Row Data Grid" },
                        ] as const
                      ).map((st) => {
                        const on = stressTab === st.id;
                        return (
                          <Pressable
                            key={st.id}
                            clearHoverOnPress
                            onPress={() => setStressTab(st.id)}
                            style={{
                              height: 30,
                              paddingX: 12,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? accent : "#00000000",
                            }}
                          >
                            <Text size={11} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                              {st.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>

                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(
                        [
                          { id: "grid", label: "16×9 Matrix" },
                          { id: "spectrum", label: "Sort by Hue" },
                          { id: "cluster", label: "Group Clusters" },
                        ] as const
                      ).map((l) => {
                        const on = stressLayout === l.id;
                        return (
                          <Pressable
                            key={l.id}
                            clearHoverOnPress
                            onPress={() => {
                              setStressLayout(l.id);
                              pushToast(`144-Node Morph · ${l.label}`, "All 144 spring elements reflowing at 60 FPS", accent);
                            }}
                            style={{
                              height: 30,
                              paddingX: 12,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? pal.pillBg : "#00000000",
                              border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                            }}
                          >
                            <Text size={11} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                              {l.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>

                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(["All", "GPU", "Shaders", "Wayland", "Motion"] as const).map((g) => {
                        const on = stressFilter === g;
                        return (
                          <Pressable
                            key={g}
                            clearHoverOnPress
                            onPress={() => setStressFilter(g)}
                            style={{
                              height: 30,
                              paddingX: 10,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? accent : "#00000000",
                            }}
                          >
                            <Text font="monospace" size={10} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                              {g}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>

                    <Spacer />
                    <Box paddingX={13} height={36} radius={uiRadius === 0 ? 0 : 999} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} alignItems="center" justifyContent="center">
                      <Text font="monospace" size={10.5} weight="bold" color={accent}>
                        {`${visibleNodes.length} INDEPENDENT C-ANIMATED NODES · 60 FPS`}
                      </Text>
                    </Box>
                  </Row>

                  {/* 144 Independently Color-Shifting C-Thread Animated Cards (ZERO Stroke, ZERO JS Re-renders!) */}
                  <Box
                    x={fieldX}
                    y={fieldY}
                    width={fieldW}
                    height={fieldH}
                    radius={uiRadius}
                    clip
                    fill={pal.surface}
                    border={{ width: pal.borderW, color: pal.border }}
                    shadow={pal.shadow}
                  >
                    <Group>
                      {STRESS_NODES.map((node) => {
                        const rank = rankMap.get(node.id);
                        const isVisible = rank !== undefined;
                        let nx = Math.round(fieldW / 2 - tileW / 2);
                        let ny = Math.round(fieldH / 2 - tileH / 2);
                        if (isVisible) {
                          const c = rank % cols;
                          const r = Math.floor(rank / cols);
                          nx = originX + c * (tileW + tileGap);
                          ny = originY + r * (tileH + tileGap);
                        }
                        const colorB = STRESS_COLORS[(node.hueOrder + 5) % STRESS_COLORS.length]!;
                        return (
                          <StressTile
                            key={node.id}
                            id={node.id}
                            x={nx}
                            y={ny}
                            w={tileW}
                            h={tileH}
                            radius={Math.min(10, uiRadius)}
                            opacity={isVisible ? 1 : 0}
                            surface={pal.surface}
                            borderColor={pal.border}
                            colorA={node.color}
                            colorB={colorB}
                            textColor={pal.text}
                            mutedColor={pal.textMuted}
                            code={node.code}
                            msText={`${node.ms.toFixed(2)}ms`}
                            hovered={hoveredNodeId === node.id}
                            isLight={pal.isLight}
                            onHover={setHoveredNodeId}
                          />
                        );
                      })}
                    </Group>
                  </Box>
                </Group>
              );
            })()}

            {/* VIEW 2B: 300-ROW INTERACTIVE VIRTUAL DATA GRID WITH BULK ACTION BAR */}
            {view === "stress" && stressTab === "table" && (() => {
              const tblW = mainW;
              const filtered = gridFilter === "All" ? DATA_GRID_ROWS : DATA_GRID_ROWS.filter((r) => r.tag === gridFilter);
              const sorted = gridSort === "ms" ? [...filtered].sort((a, b) => a.ms - b.ms) : filtered;
              const perPage = 14;
              const maxPage = Math.max(0, Math.floor((sorted.length - 1) / perPage));
              const safePage = Math.min(gridPage, maxPage);
              const slice = sorted.slice(safePage * perPage, safePage * perPage + perPage);

              return (
                <Group>
                  <Row x={0} y={0} width={tblW} height={44} alignItems="center" gap={10}>
                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(
                        [
                          { id: "canvas", label: "10K Spatial Canvas" },
                          { id: "nodes", label: "144 Spring Nodes" },
                          { id: "table", label: "300-Row Data Grid" },
                        ] as const
                      ).map((st) => {
                        const on = stressTab === st.id;
                        return (
                          <Pressable
                            key={st.id}
                            clearHoverOnPress
                            onPress={() => setStressTab(st.id)}
                            style={{
                              height: 30,
                              paddingX: 12,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? accent : "#00000000",
                            }}
                          >
                            <Text size={11} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                              {st.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>
                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(["All", "GPU", "Shaders", "Wayland", "Motion"] as const).map((g) => (
                        <Pressable
                          key={g}
                          clearHoverOnPress
                          onPress={() => { setGridFilter(g); setGridPage(0); }}
                          style={{ height: 30, paddingX: 11, radius: Math.max(0, Math.min(7, uiRadius - 2)), alignItems: "center", justifyContent: "center", fill: gridFilter === g ? accent : "#00000000" }}
                        >
                          <Text font="monospace" size={10} weight="bold" color={gridFilter === g ? pal.accentInk : pal.textSub}>
                            {g}
                          </Text>
                        </Pressable>
                      ))}
                    </Row>
                    <Pressable
                      clearHoverOnPress
                      onPress={() => setGridSort((s) => (s === "id" ? "ms" : "id"))}
                      style={{ height: 36, paddingX: 13, radius: Math.min(9, uiRadius), alignItems: "center", justifyContent: "center", fill: pal.surface, border: { width: pal.borderW, color: pal.border }, shadow: pal.shadow }}
                    >
                      <Text font="monospace" size={10.5} weight="bold" color={pal.text}>
                        {gridSort === "ms" ? "Sorted: Latency ▲" : "Sort by Latency"}
                      </Text>
                    </Pressable>
                    <Spacer />
                    <Text font="monospace" size={10.5} color={pal.textMuted}>
                      {`Rows ${safePage * perPage + 1}–${Math.min(sorted.length, (safePage + 1) * perPage)} of ${sorted.length}`}
                    </Text>
                    <Pressable
                      clearHoverOnPress
                      onPress={() => setGridPage((p) => (p + 1) % (maxPage + 1))}
                      style={{ height: 36, paddingX: 13, radius: Math.min(9, uiRadius), alignItems: "center", justifyContent: "center", fill: pal.surface, border: { width: pal.borderW, color: pal.border }, shadow: pal.shadow }}
                    >
                      <Text font="monospace" size={10.5} weight="bold" color={pal.text}>
                        Next Page ↓
                      </Text>
                    </Pressable>
                  </Row>

                  <Box
                    x={0}
                    y={58}
                    width={tblW}
                    height={mainH - 58}
                    padding={16}
                    gap={6}
                    radius={uiRadius}
                    flexDirection="column"
                    fill={pal.surface}
                    border={{ width: pal.borderW, color: pal.border }}
                    shadow={pal.shadow}
                  >
                    {slice.map((row) => {
                      const sel = selectedRows.includes(row.id);
                      return (
                        <Pressable
                          key={row.id}
                          clearHoverOnPress
                          onPress={() => setSelectedRows((prev) => (prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]))}
                          style={{
                            width: "100%",
                            height: 52,
                            paddingX: 16,
                            radius: Math.min(10, uiRadius),
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 16,
                            fill: sel ? pal.accentSoft : pal.surface,
                            border: { width: 1, color: sel ? accent : pal.border },
                            transition: snappySpring,
                          }}
                        >
                          <Box width={16} height={16} radius={4} fill={sel ? accent : "#00000000"} border={{ width: 1.5, color: sel ? accent : pal.borderStrong }} alignItems="center" justifyContent="center">
                            {sel && <Icon src={checkIcon} size={11} tint={pal.accentInk} />}
                          </Box>
                          <Text font="monospace" size={10.5} color={pal.textMuted}>{`#${row.id.toString().padStart(3, "0")}`}</Text>
                          <Text size={12.5} weight="bold" color={pal.text} width={280}>{row.name}</Text>
                          <Box paddingX={9} paddingY={3} radius={999} fill={`${row.color}22`}>
                            <Text font="monospace" size={9.5} weight="bold" color={row.color}>{row.tag}</Text>
                          </Box>
                          <Spacer />
                          <Box width={160} height={6} radius={3} fill={pal.pillBg} clip>
                            <Box width={Math.round(160 * row.pct)} height={6} radius={3} fill={row.color} />
                          </Box>
                          <Text font="monospace" size={10.5} color={pal.textSub} width={72}>{row.mem}</Text>
                          <Text font="monospace" size={11} weight="bold" color={pal.text} width={64}>{`${row.ms.toFixed(2)}ms`}</Text>
                        </Pressable>
                      );
                    })}
                  </Box>

                  {/* Spring Floating Bulk Action Bar */}
                  {selectedRows.length > 0 && (
                    <Row
                      x={Math.round(mainW / 2 - 210)}
                      y={mainH - 76}
                      width={420}
                      height={50}
                      paddingX={16}
                      gap={12}
                      radius={999}
                      alignItems="center"
                      fill={pal.isLight ? "#111827" : "#1e2433"}
                      border={{ width: 1, color: "#ffffff24" }}
                      shadow={pal.shadowLg}
                      transition={snappySpring}
                    >
                      <Box width={8} height={8} radius={4} fill={accent} />
                      <Text size={12} weight="bold" color="#f8fafc">
                        {`${selectedRows.length} rows selected`}
                      </Text>
                      <Spacer />
                      <Pressable
                        clearHoverOnPress
                        onPress={() => { pushToast("Batch Profiled", `${selectedRows.length} GPU nodes benchmarked`, "#10b981"); setSelectedRows([]); }}
                        style={{ paddingX: 12, paddingY: 6, radius: 999, fill: accent }}
                      >
                        <Text size={11} weight="bold" color={pal.accentInk}>
                          Run Batch
                        </Text>
                      </Pressable>
                    </Row>
                  )}
                </Group>
              );
            })()}

            {/* ==================== VIEW 3: SHADER & MOTION CRAFT (3D Foil Tilt Card + Morphing Pill + Fluted Glass) ==================== */}
            {view === "craft" && (() => {
              const gGap = 20;
              const colW = Math.round((mainW - gGap) / 2);
              const row1H = 472;
              const row2H = mainH - row1H - gGap;
              const card1X = 0;
              const card2X = colW + gGap;
              const row1Y = 0;
              const row2Y = row1H + gGap;

              const pillW = pillStage === "idle" ? 196 : pillStage === "working" ? 274 : Math.min(396, colW - 84);
              const pillH = pillStage === "idle" ? 46 : pillStage === "working" ? 52 : 148;
              const pillR = pillStage === "expanded" ? Math.min(18, uiRadius + 2) : 26;
              const stageW = colW - 48;
              const stageH = 182;
              const pillX = Math.round((stageW - pillW) / 2);
              const pillY = Math.round((stageH - pillH) / 2);

              return (
                <Group>
                  {/* CARD 1: Interactive Pure-2D Pointer-Reactive Fluid & Topographic Field */}
                  <FluidSurfacePanel x={card1X} y={row1Y} colW={colW} row1H={row1H} uiRadius={uiRadius} pal={pal} />

                  {/* CARD 2: Pixel-Balanced Morphing Dynamic Surface + Radius + Radio Accordion (24+26+14+182+14+42+14+132+24 = 472px exact!) */}
                  <Box
                    x={card2X}
                    y={row1Y}
                    width={colW}
                    height={row1H}
                    padding={24}
                    gap={14}
                    radius={uiRadius}
                    flexDirection="column"
                    fill={pal.surface}
                    border={{ width: pal.borderW, color: pal.border }}
                    shadow={pal.shadow}
                    transition={shellSpring}
                  >
                    {/* Header Row (26px) */}
                    <Row width="100%" height={26} alignItems="center" gap={8}>
                      <Text size={14} weight="bold" color={pal.text}>
                        Morphing Surface & Accordion
                      </Text>
                      <Spacer />
                      <Row gap={5} alignItems="center">
                        {(["idle", "working", "expanded"] as const).map((st) => (
                          <Box
                            key={st}
                            width={pillStage === st ? 18 : 6}
                            height={5}
                            radius={3}
                            fill={pillStage === st ? accent : pal.borderStrong}
                            transition={snappySpring}
                          />
                        ))}
                      </Row>
                    </Row>

                    {/* Framed Inset Playground Stage (182px — pill centered with zero dead whitespace!) */}
                    <Box
                      width={stageW}
                      height={stageH}
                      radius={Math.min(12, uiRadius)}
                      clip
                      fill={pal.surfaceSubtle}
                      border={{ width: pal.borderW, color: pal.border }}
                      transition={shellSpring}
                    >
                      <Group>
                        <Box
                          x={pillX}
                          y={pillY}
                          width={pillW}
                          height={pillH}
                          radius={pillR}
                          clip
                          fill={pal.isLight ? "#111827" : "#1c2230"}
                          border={{ width: 1, color: "#ffffff24" }}
                          shadow={{ y: 12, blur: 28, color: "#00000032" }}
                          transition={spring({ stiffness: 360, damping: 30 })}
                          onPointerDown={() => setPillStage((s) => (s === "idle" ? "working" : s === "working" ? "expanded" : "idle"))}
                        >
                          <Group>
                            <Box x={0} y={0} width={196} height={46} paddingX={18} flexDirection="row" alignItems="center" gap={10} opacity={pillStage === "idle" ? 1 : 0} transition={pillStage === "idle" ? tween(0.16, "ease-out", { delay: 0.1 }) : tween(0.08, "ease-out")}>
                              <Box width={8} height={8} radius={4} fill="#10b981" />
                              <Text size={12.5} weight="bold" color="#f8fafc">Deploy Build</Text>
                              <Spacer />
                              <Icon src={arrowRightIcon} size={13} tint="#94a3b8" />
                            </Box>
                            <Box x={0} y={0} width={274} height={52} paddingX={18} flexDirection="row" alignItems="center" gap={10} opacity={pillStage === "working" ? 1 : 0} transition={pillStage === "working" ? tween(0.16, "ease-out", { delay: 0.1 }) : tween(0.08, "ease-out")}>
                              <Box width={9} height={9} radius={5} fill="#38bdf8" />
                              <Text size={12.5} weight="bold" color="#f8fafc">Compiling GLES3 Shaders…</Text>
                              <Spacer />
                              <Text font="monospace" size={10.5} color="#38bdf8">0.4ms</Text>
                            </Box>
                            <Box
                              x={0}
                              y={0}
                              width={Math.min(396, colW - 84)}
                              height={148}
                              padding={16}
                              flexDirection="column"
                              justifyContent="space-between"
                              opacity={pillStage === "expanded" ? 1 : 0}
                              transform={scale(pillStage === "expanded" ? 1 : 0.96)}
                              transition={pillStage === "expanded" ? { opacity: tween(0.18, "ease-out", { delay: 0.12 }), transform: snappySpring } : tween(0.08, "ease-out")}
                            >
                              <Row width="100%" alignItems="center" gap={8}>
                                <Box width={9} height={9} radius={5} fill="#10b981" />
                                <Text size={13.5} weight="bold" color="#f8fafc">Build Live on Wayland</Text>
                                <Spacer />
                                <Text font="monospace" size={10} color="#10b981">60 FPS</Text>
                              </Row>
                              <Text size={11} color="#9ca3af">
                                Symmetric clipped bounds + staggered C-side cross-fade with zero text pop-in.
                              </Text>
                              <Row width="100%" gap={8}>
                                <Box flexGrow={1} height={32} radius={8} fill="#ffffff14" alignItems="center" justifyContent="center">
                                  <Text size={11} color="#e5e7eb">Inspect</Text>
                                </Box>
                                <Box flexGrow={1} height={32} radius={8} fill={accent} alignItems="center" justifyContent="center">
                                  <Text size={11} weight="bold" color={pal.accentInk}>Done</Text>
                                </Box>
                              </Row>
                            </Box>
                          </Group>
                        </Box>
                      </Group>
                    </Box>

                    {/* Global Corner Radius Scrubber (42px) */}
                    <HairlineSlider label="Global Corner Radius" valueText={`${uiRadius}px`} value={radiusNorm} onChange={setRadiusNorm} accent={accent} pal={pal} radius={uiRadius} width={stageW} />

                    {/* Flush Radio Accordion Stack (80 + 10 + 42 = 132px — exact 0px dead bottom space!) */}
                    <Column width={stageW} gap={10}>
                      {ACCORDION_ROWS.slice(0, 2).map((row) => {
                        const open = openAccId === row.id;
                        return (
                          <Pressable
                            key={row.id}
                            clearHoverOnPress
                            onPress={() => setOpenAccId(row.id)}
                            style={{
                              width: stageW,
                              height: open ? 80 : 42,
                              paddingX: 16,
                              paddingY: 11,
                              radius: Math.min(10, uiRadius),
                              clip: true,
                              flexDirection: "column",
                              gap: 6,
                              fill: pal.surfaceSubtle,
                              border: { width: pal.borderW, color: open ? accent : pal.border },
                              transition: shellSpring,
                            }}
                          >
                            <Row width="100%" alignItems="center">
                              <Text size={12.5} weight="bold" color={pal.text}>{row.title}</Text>
                              <Spacer />
                              <Text font="monospace" size={9.5} color={open ? accent : pal.textMuted}>{row.badge}</Text>
                            </Row>
                            <Box opacity={open ? 1 : 0} transition={tween(0.16, "ease-out")}>
                              <Text size={11} color={pal.textSub}>{row.summary}</Text>
                            </Box>
                          </Pressable>
                        );
                      })}
                    </Column>
                  </Box>

                  {/* CARD 3 (Bottom): Apple-Grade Crystal Liquid Glass SDF + Architectural Fluted Glass Lab */}
                  {(() => {
                    const mirrorX = Math.round(mainW * 0.41);
                    const mirrorW = mainW - mirrorX - 24;
                    const mirrorH = row2H - 48;
                    const midY = Math.round(row2H * 0.52);
                    const glassMirrorWin = liveWindows.find((w) => w.appId === "org.gnome.Loupe") ?? focusedWin;

                    const lgShapes =
                      lgLayout === "unified"
                        ? {
                            box0: [mirrorX + 250, midY, 188, 44] as [number, number, number, number],
                            box1: [mirrorX + 425, midY, 128, 44] as [number, number, number, number],
                            box2: [mirrorX + 555, midY, 46, 46] as [number, number, number, number],
                            radii: [44, 44, 46, 62] as [number, number, number, number],
                          }
                        : lgLayout === "cluster"
                          ? {
                              box0: [mirrorX + 185, midY - 76, 128, 38] as [number, number, number, number],
                              box1: [mirrorX + 495, midY + 76, 134, 40] as [number, number, number, number],
                              box2: [mirrorX + 665, midY - 70, 54, 54] as [number, number, number, number],
                              radii: [38, 40, 54, 62] as [number, number, number, number],
                            }
                          : {
                              box0: [mirrorX + 185, midY, 134, 40] as [number, number, number, number],
                              box1: [mirrorX + 495, midY, 128, 40] as [number, number, number, number],
                              box2: [mirrorX + 715, midY, 48, 48] as [number, number, number, number],
                              radii: [40, 40, 48, 62] as [number, number, number, number],
                            };
                    const meltPx = 14 + lgMeltNorm * 38;
                    const orbR = 62;

                    return (
                      <Box x={card1X} y={row2Y} width={mainW} height={row2H} radius={uiRadius} clip fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} transition={shellSpring}>
                        <Group>
                          {/* Layer 1: Pure Editorial Monochrome Specimen + Aspect-Correct Live Wayland <AspectMirror> */}
                          <Box x={36} y={78} width={mirrorX - 60} height={row2H - 156}>
                            <Column gap={14} justifyContent="center">
                              <Text font="monospace" size={10} weight="bold" color={pal.textMuted}>
                                OPTICAL REFRACTION · IOR 1.52
                              </Text>
                              <Text size={46} weight="bold" color={pal.text}>
                                Liquid Glass
                              </Text>
                              <Text size={13.5} color={pal.textSub}>
                                {craftGlassMode === "liquid"
                                  ? "Real-time Snell bevel refraction and sminPoly SDF union over live Wayland surfaces."
                                  : "Drag the reeded fluted glass loupe across editorial type and live Wayland windows."}
                              </Text>
                              <Row gap={12} marginTop={6} alignItems="center">
                                <Text font="monospace" size={22} weight="bold" color={pal.text}>
                                  Aa
                                </Text>
                                <Rect width={1} height={22} fill={pal.borderStrong} />
                                <Column gap={3}>
                                  <Rect width={120} height={2} fill={pal.textSub} />
                                  <Rect width={88} height={1.5} fill={pal.textMuted} />
                                  <Rect width={144} height={1} fill={pal.borderStrong} />
                                </Column>
                              </Row>
                            </Column>
                          </Box>

                          {glassMirrorWin && (
                            <Box
                              x={mirrorX}
                              y={24}
                              width={mirrorW}
                              height={mirrorH}
                              radius={Math.min(14, uiRadius)}
                              clip
                              fill={pal.winBg}
                              border={{ width: pal.borderW, color: pal.borderStrong }}
                              shadow={pal.shadow}
                            >
                              <AspectMirror win={glassMirrorWin} boxW={mirrorW} boxH={mirrorH} fit="cover" />
                            </Box>
                          )}

                          {/* Layer 2A: Apple-Grade Crystal Liquid Glass SDF Surface Overlay */}
                          {craftGlassMode === "liquid" && (
                            <Box
                              x={0}
                              y={0}
                              width={mainW}
                              height={row2H}
                              interactive={false}
                              shaders={[
                                {
                                  id: "craft-liquid-glass",
                                  shader: liquidGlassSurfaceShader,
                                  uniforms: {
                                    box0: lgShapes.box0,
                                    box1: lgShapes.box1,
                                    box2: lgShapes.box2,
                                    box3: [lgOrbPos.x, lgOrbPos.y, orbR, orbR],
                                    radii: lgShapes.radii,
                                    melt: meltPx,
                                    refract: 24,
                                    dispersion: 0.16,
                                    frost: 0.22,
                                    cursorRad: lgCursorOrb ? 48 : 0,
                                    lightMode: pal.isLight ? 1 : 0,
                                    tint: pal.isLight ? "#ffffff12" : "#e8f2ff10",
                                  },
                                  transition: lgOrbDragging
                                    ? {
                                        box0: spring({ stiffness: 250, damping: 24 }),
                                        box1: spring({ stiffness: 250, damping: 24 }),
                                        box2: spring({ stiffness: 250, damping: 24 }),
                                        radii: spring({ stiffness: 250, damping: 24 }),
                                        melt: tween(0.16, "ease-out"),
                                        cursorRad: spring({ stiffness: 320, damping: 26 }),
                                      }
                                    : spring({ stiffness: 260, damping: 24 }),
                                },
                              ]}
                            />
                          )}

                          {/* Layer 2B: Architectural Fluted Glass Loupe (Brutalist-safe shadow) */}
                          {craftGlassMode === "fluted" && (
                            <Box
                              x={loupePos.x}
                              y={loupePos.y}
                              width={260}
                              height={196}
                              radius={Math.min(18, uiRadius)}
                              clip
                              border={{ width: themeId === "brutalist" ? 2 : 1.5, color: themeId === "brutalist" ? "#18181b" : pal.isLight ? "#ffffffdd" : "#ffffff3c" }}
                              shadow={{ y: 14, blur: 32, color: "#00000028" }}
                              transform={scale(loupeDragging ? 1.03 : 1)}
                              transition={{ transform: snappySpring, x: loupeDragging ? undefined : shellSpring, y: loupeDragging ? undefined : shellSpring }}
                              shaders={[{ id: "craft-loupe", shader: flutedGlassLoupeShader, uniforms: { ribs: 2 + glassBlurNorm * 10, light: pal.isLight ? 1 : 0 }, transition: tween(0.24, "ease-out") }]}
                              onPointerDown={(e: StagePointerEvent) => {
                                e.stopPropagation();
                                loupeDragRef.current = { sx: e.screenX, sy: e.screenY, lx: loupePos.x, ly: loupePos.y };
                                setLoupeDragging(true);
                              }}
                              onPointerMove={(e: StagePointerEvent) => {
                                const d = loupeDragRef.current;
                                if (!d) return;
                                e.stopPropagation();
                                setLoupePos({
                                  x: Math.max(12, Math.min(mainW - 272, Math.round(d.lx + (e.screenX - d.sx)))),
                                  y: Math.max(12, Math.min(row2H - 208, Math.round(d.ly + (e.screenY - d.sy)))),
                                });
                              }}
                              onPointerUp={() => { loupeDragRef.current = null; setLoupeDragging(false); }}
                            >
                              <Group>
                                <Box x={14} y={158} height={24} paddingX={10} radius={999} alignItems="center" justifyContent="center" fill="#111827d4">
                                  <Text font="monospace" size={9.5} weight="bold" color="#f8fafc">FLUTED GLASS</Text>
                                </Box>
                              </Group>
                            </Box>
                          )}

                          {/* Layer 3: Invisible Drag Hit-Handle Directly Over the Crystal Liquid Glass Orb */}
                          {craftGlassMode === "liquid" && (
                            <Box
                              x={lgOrbPos.x - orbR - 8}
                              y={lgOrbPos.y - orbR - 8}
                              width={(orbR + 8) * 2}
                              height={(orbR + 8) * 2}
                              radius={orbR + 8}
                              onPointerDown={(e: StagePointerEvent) => {
                                e.stopPropagation();
                                lgOrbDragRef.current = { sx: e.screenX, sy: e.screenY, ox: lgOrbPos.x, oy: lgOrbPos.y };
                                setLgOrbDragging(true);
                              }}
                              onPointerMove={(e: StagePointerEvent) => {
                                const d = lgOrbDragRef.current;
                                if (!d) return;
                                e.stopPropagation();
                                setLgOrbPos({
                                  x: Math.max(orbR + 18, Math.min(mainW - orbR - 18, Math.round(d.ox + (e.screenX - d.sx)))),
                                  y: Math.max(orbR + 68, Math.min(row2H - orbR - 18, Math.round(d.oy + (e.screenY - d.sy)))),
                                });
                              }}
                              onPointerUp={() => {
                                lgOrbDragRef.current = null;
                                setLgOrbDragging(false);
                              }}
                            />
                          )}

                          {/* Top-Left Optical Controls Bar (Always Crisp Above Glass) */}
                          <Row x={36} y={20} gap={8} alignItems="center">
                            <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
                              {(
                                [
                                  { id: "liquid", label: "Liquid Glass SDF" },
                                  { id: "fluted", label: "Fluted Glass" },
                                ] as const
                              ).map((m) => {
                                const on = craftGlassMode === m.id;
                                return (
                                  <Pressable
                                    key={m.id}
                                    clearHoverOnPress
                                    onPress={() => setCraftGlassMode(m.id)}
                                    style={{
                                      height: 28,
                                      paddingX: 11,
                                      radius: Math.max(0, Math.min(7, uiRadius - 2)),
                                      flexDirection: "row",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      gap: 5,
                                      fill: on ? accent : "#00000000",
                                    }}
                                  >
                                    <Icon src={m.id === "liquid" ? dropletIcon : splitIcon} size={12} tint={on ? pal.accentInk : pal.textSub} />
                                    <Text size={11} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                                      {m.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </Row>

                            {craftGlassMode === "liquid" && (
                              <>
                                <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.pillBg} border={{ width: 1, color: pal.border }}>
                                  {(["split", "unified", "cluster"] as const).map((lay) => {
                                    const on = lgLayout === lay;
                                    return (
                                      <Pressable
                                        key={lay}
                                        clearHoverOnPress
                                        onPress={() => setLgLayout(lay)}
                                        style={{
                                          height: 28,
                                          paddingX: 10,
                                          radius: Math.max(0, Math.min(7, uiRadius - 2)),
                                          alignItems: "center",
                                          justifyContent: "center",
                                          fill: on ? pal.surface : "#00000000",
                                          border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                                        }}
                                      >
                                        <Text size={10.5} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                                          {lay === "split" ? "Split" : lay === "unified" ? "Merge" : "Cluster"}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </Row>

                                <Pressable
                                  clearHoverOnPress
                                  onPress={() => {
                                    setLgCursorOrb((on) => !on);
                                    pushToast(lgCursorOrb ? "Cursor Droplet Off" : "0-Lag Cursor Droplet On", "C-tracked pointer uniform melts into glass", accent);
                                  }}
                                  style={{
                                    height: 34,
                                    paddingX: 11,
                                    radius: Math.min(10, uiRadius),
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 6,
                                    fill: lgCursorOrb ? pal.accentSoft : pal.surfaceSubtle,
                                    border: { width: 1, color: lgCursorOrb ? accent : pal.border },
                                  }}
                                >
                                  <Icon src={sparklesIcon} size={12} tint={lgCursorOrb ? accent : pal.textSub} />
                                  <Text font="monospace" size={10} weight="bold" color={lgCursorOrb ? accent : pal.textSub}>
                                    Cursor Orb
                                  </Text>
                                </Pressable>
                              </>
                            )}
                          </Row>

                          {/* Bottom-Left Slider (Melt Viscosity in Liquid mode, Frost in Fluted mode) */}
                          <Box x={36} y={row2H - 68} width={290} height={48}>
                            {craftGlassMode === "liquid" ? (
                              <HairlineSlider label="SDF Melt Viscosity" valueText={`${Math.round(meltPx)}px`} value={lgMeltNorm} onChange={setLgMeltNorm} accent={accent} pal={pal} radius={uiRadius} width={290} />
                            ) : (
                              <HairlineSlider label="Glass Frost" valueText={`${Math.round(glassBlurNorm * 100)}%`} value={glassBlurNorm} onChange={setGlassBlurNorm} accent={accent} pal={pal} radius={uiRadius} width={290} />
                            )}
                          </Box>
                        </Group>
                      </Box>
                    );
                  })()}
                </Group>
              );
            })()}

            {/* ==================== VIEW 4: LINEAR TASKS (Velocity-Tilt Drag + Filter + Board <-> List Morph) ==================== */}
            {view === "tasks" && (() => {
              const tGap = 20;
              const lanes: ReadonlyArray<{ id: TaskLane; label: string; dot: string }> = [
                { id: "backlog", label: "Backlog", dot: "#f97316" },
                { id: "progress", label: "In Progress", dot: "#0ea5e9" },
                { id: "done", label: "Shipped", dot: "#10b981" },
              ];
              const visibleTasks = taskFilter === "All" ? tasks : tasks.filter((t) => t.tag === taskFilter);
              const laneW = Math.round((mainW - tGap * 2) / 3);
              const listW = Math.min(1080, mainW);
              const listX = Math.round((mainW - listW) / 2);

              return (
                <Group>
                  {/* Floating Top Filter & Board/List Controls */}
                  <Row x={0} y={0} width={mainW} height={44} alignItems="center" gap={8}>
                    {(["All", "Motion", "Shaders", "Wayland", "GLES3"] as const).map((tag) => {
                      const on = taskFilter === tag;
                      return (
                        <Pressable
                          key={tag}
                          clearHoverOnPress
                          onPress={() => setTaskFilter(tag)}
                          style={{
                            height: 34,
                            paddingX: 13,
                            radius: uiRadius === 0 ? 0 : 999,
                            alignItems: "center",
                            justifyContent: "center",
                            fill: on ? accent : pal.surface,
                            border: { width: pal.borderW, color: on ? accent : pal.border },
                            shadow: pal.shadow,
                          }}
                        >
                          <Text font="monospace" size={10} weight="bold" color={on ? pal.accentInk : pal.textSub}>
                            {tag}
                          </Text>
                        </Pressable>
                      );
                    })}
                    <Spacer />
                    <Text font="monospace" size={10.5} color={pal.textMuted} marginRight={8}>
                      {`${visibleTasks.length} tasks · drag cards across columns`}
                    </Text>
                    <Pressable
                      clearHoverOnPress
                      onPress={() => {
                        const n = taskSeqRef.current++;
                        setTasks((prev) => [
                          { id: `t-${n}`, key: `PRO-${n}`, title: `Spring layout pass #${n}`, tag: "Motion", lane: "progress", metric: "0.15ms", dot: accent },
                          ...prev,
                        ]);
                        pushToast(`Added PRO-${n}`, "Inserted into In Progress with spring reflow", accent);
                      }}
                      style={{ height: 36, paddingX: 13, radius: Math.min(9, uiRadius), flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", fill: accent }}
                    >
                      <Icon src={plusIcon} size={13} tint={pal.accentInk} />
                      <Text size={11.5} weight="bold" color={pal.accentInk}>
                        Add Task
                      </Text>
                    </Pressable>
                    <Row padding={3} gap={3} radius={Math.min(10, uiRadius)} fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow}>
                      {(["board", "list"] as const).map((m) => {
                        const on = taskView === m;
                        return (
                          <Pressable
                            key={m}
                            clearHoverOnPress
                            onPress={() => setTaskView(m)}
                            style={{
                              height: 30,
                              paddingX: 14,
                              radius: Math.max(0, Math.min(7, uiRadius - 2)),
                              alignItems: "center",
                              justifyContent: "center",
                              fill: on ? pal.pillBg : "#00000000",
                              border: { width: on && pal.borderW > 1 ? 1.5 : 0, color: pal.borderStrong },
                            }}
                          >
                            <Text size={11.5} weight={on ? "bold" : 500} color={on ? pal.text : pal.textSub}>
                              {m === "board" ? "Board" : "List"}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </Row>
                  </Row>

                  {/* Lane Backdrops */}
                  {lanes.map((lane, li) => {
                    const lx = li * (laneW + tGap);
                    const isDrop = dragTask?.targetLane === lane.id;
                    const count = visibleTasks.filter((t) => t.lane === lane.id).length;
                    return (
                      <Box
                        key={lane.id}
                        x={lx}
                        y={58}
                        width={laneW}
                        height={mainH - 58}
                        padding={20}
                        flexDirection="column"
                        radius={uiRadius}
                        opacity={taskView === "board" ? 1 : 0}
                        fill={isDrop ? pal.accentSoft : pal.surface}
                        border={{ width: pal.borderW, color: isDrop ? accent : pal.border }}
                        shadow={pal.shadow}
                        transition={shellSpring}
                      >
                        <Row width="100%" height={24} alignItems="center" gap={8}>
                          <Box width={8} height={8} radius={4} fill={lane.dot} />
                          <Text size={13.5} weight="bold" color={pal.text}>{lane.label}</Text>
                          <Text font="monospace" size={11} color={pal.textMuted}>{`${count}`}</Text>
                        </Row>
                      </Box>
                    );
                  })}

                  {/* Shared-Element Spring Task Cards (dragged card rendered last so it always floats on top) */}
                  {visibleTasks
                    .map((task, globalIdx) => ({ task, globalIdx }))
                    .sort((a, b) => (a.task.id === dragTask?.id ? 1 : b.task.id === dragTask?.id ? -1 : 0))
                    .map(({ task, globalIdx }) => {
                    const laneIdx = task.lane === "backlog" ? 0 : task.lane === "progress" ? 1 : 2;
                    const rowInLane = visibleTasks.filter((t) => t.lane === task.lane).findIndex((t) => t.id === task.id);
                    const isDragging = dragTask?.id === task.id;

                    const baseX = taskView === "board" ? laneIdx * (laneW + tGap) + 16 : listX;
                    const baseY = taskView === "board" ? 114 + rowInLane * 116 : 64 + globalIdx * 74;
                    const cardW = taskView === "board" ? laneW - 32 : listW;
                    const cardH = taskView === "board" ? 102 : 62;

                    return (
                      <Box
                        key={task.id}
                        x={isDragging ? baseX + dragTask.dx : baseX}
                        y={isDragging ? baseY + dragTask.dy : baseY}
                        width={cardW}
                        height={cardH}
                        paddingX={16}
                        paddingY={taskView === "board" ? 13 : 0}
                        radius={Math.min(12, uiRadius)}
                        flexDirection={taskView === "board" ? "column" : "row"}
                        alignItems={taskView === "board" ? "flex-start" : "center"}
                        justifyContent={taskView === "board" ? "space-between" : "flex-start"}
                        gap={taskView === "board" ? 6 : 14}
                        fill={taskView === "board" ? pal.surfaceSubtle : pal.surface}
                        border={{ width: pal.borderW, color: isDragging ? accent : pal.borderStrong }}
                        shadow={isDragging ? pal.shadowLg : pal.shadow}
                        transform={[rotate(isDragging ? dragTask.tilt : 0), scale(isDragging ? 1.03 : 1)]}
                        transition={isDragging ? { transform: snappySpring } : shellSpring}
                        onPointerDown={(e: StagePointerEvent) => {
                          if (taskView !== "board") return;
                          e.stopPropagation();
                          dragTaskRef.current = { id: task.id, sx: e.screenX, sy: e.screenY, lastX: e.screenX, originLane: task.lane };
                          setDragTask({ id: task.id, dx: 0, dy: 0, tilt: 0, targetLane: task.lane });
                        }}
                        onPointerMove={(e: StagePointerEvent) => {
                          const d = dragTaskRef.current;
                          if (!d || d.id !== task.id) return;
                          e.stopPropagation();
                          const vx = e.screenX - d.lastX;
                          d.lastX = e.screenX;
                          const colIdx = Math.max(0, Math.min(2, Math.floor((e.screenX - mainX) / (laneW + tGap))));
                          setDragTask({
                            id: task.id,
                            dx: e.screenX - d.sx,
                            dy: e.screenY - d.sy,
                            tilt: Math.max(-5, Math.min(5, vx * 0.25)),
                            targetLane: colIdx === 0 ? "backlog" : colIdx === 1 ? "progress" : "done",
                          });
                        }}
                        onPointerUp={() => {
                          const d = dragTaskRef.current;
                          if (!d || d.id !== task.id) return;
                          if (dragTask && dragTask.targetLane !== d.originLane) {
                            setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, lane: dragTask.targetLane } : t)));
                            pushToast(`Moved ${task.key}`, `${task.title} -> ${dragTask.targetLane}`, task.dot);
                          }
                          dragTaskRef.current = null;
                          setDragTask(null);
                        }}
                      >
                        <Row alignItems="center" gap={8}>
                          <Box width={8} height={8} radius={4} fill={task.dot} />
                          <Text font="monospace" size={10} color={pal.textMuted}>{task.key}</Text>
                        </Row>
                        <Text size={13} weight="bold" color={pal.text}>{task.title}</Text>
                        {taskView === "list" && <Spacer />}
                        <Row width={taskView === "board" ? "100%" : undefined} alignItems="center" gap={10}>
                          <Box paddingX={8} paddingY={3} radius={999} fill={`${task.dot}22`}>
                            <Text font="monospace" size={9.5} weight="bold" color={task.dot}>{task.tag}</Text>
                          </Box>
                          {taskView === "board" && <Spacer />}
                          <Text font="monospace" size={10} color={pal.textMuted}>{task.metric}</Text>
                        </Row>
                      </Box>
                    );
                  })}
                </Group>
              );
            })()}

            {/* ==================== VIEW 5: TACTILE SYNTH DESK (32-Pad Sequencer + VU + GLSL Scope + XY Pad) ==================== */}
            {view === "synth" && (() => {
              const sGap = 20;
              const topY = 0;
              const topH = 490;
              const botY = topH + sGap;
              const botH = mainH - botY;
              const leftW = Math.round((mainW - sGap) * 0.58);
              const rightW = mainW - sGap - leftW;

              return (
                <Group>
                  {/* Top-Left: 32-Pad Tactile Step Sequencer */}
                  <Box x={0} y={topY} width={leftW} height={topH} padding={24} gap={18} radius={uiRadius} flexDirection="column" fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} transition={shellSpring}>
                    <Row width="100%" alignItems="center" gap={10}>
                      <Column gap={2}>
                        <Text size={14.5} weight="bold" color={pal.text}>32-Pad Tactile Step Sequencer</Text>
                        <Text size={11.5} color={pal.textMuted}>Click pads or switch presets — drives spring VU & GLSL oscilloscope at 60 FPS</Text>
                      </Column>
                      <Spacer />
                      {(["Pulse", "Drive", "Polyrhythm"] as const).map((pr) => (
                        <Pressable
                          key={pr}
                          clearHoverOnPress
                          onPress={() => { setSeqPreset(pr); setSeqGrid(SEQ_PATTERNS[pr]!.map((r) => [...r])); }}
                          style={{ height: 30, paddingX: 11, radius: Math.min(8, uiRadius), alignItems: "center", justifyContent: "center", fill: seqPreset === pr ? accent : pal.surface, border: { width: 1, color: seqPreset === pr ? accent : pal.border } }}
                        >
                          <Text font="monospace" size={10} weight="bold" color={seqPreset === pr ? pal.accentInk : pal.textSub}>{pr}</Text>
                        </Pressable>
                      ))}
                      <Pressable
                        clearHoverOnPress
                        onPress={() => setSeqPlaying((p) => !p)}
                        style={{ height: 30, paddingX: 11, radius: Math.min(8, uiRadius), alignItems: "center", justifyContent: "center", fill: pal.surface, border: { width: 1, color: pal.border } }}
                      >
                        <Text font="monospace" size={10} weight="bold" color={pal.text}>{`${bpm} BPM`}</Text>
                      </Pressable>
                    </Row>

                    <Column width="100%" gap={12} flexGrow={1} justifyContent="center">
                      {SEQ_TRACKS.map((tr, ri) => (
                        <Row key={tr.name} width="100%" alignItems="center" gap={10}>
                          <Text font="monospace" size={10} weight="bold" color={tr.color} width={58}>{tr.name}</Text>
                          {seqGrid[ri]!.map((active, ci) => {
                            const isPlayhead = ci === seqStep;
                            return (
                              <Pressable
                                key={ci}
                                clearHoverOnPress
                                onPress={() => setSeqGrid((prev) => prev.map((r, rIdx) => (rIdx === ri ? r.map((v, cIdx) => (cIdx === ci ? !v : v)) : r)))}
                                style={{
                                  flexGrow: 1,
                                  flexBasis: 0,
                                  height: 62,
                                  radius: Math.min(11, uiRadius),
                                  alignItems: "center",
                                  justifyContent: "center",
                                  fill: active ? tr.color : pal.surface,
                                  border: { width: isPlayhead ? 2 : 1, color: isPlayhead ? pal.text : active ? tr.color : pal.border },
                                  transform: scale(isPlayhead && active ? 1.06 : 1),
                                  transition: spring({ stiffness: 460, damping: 24 }),
                                }}
                              >
                                <Box width={7} height={7} radius={4} fill={active ? "#ffffffcc" : isPlayhead ? tr.color : pal.borderStrong} />
                              </Pressable>
                            );
                          })}
                        </Row>
                      ))}
                    </Column>
                  </Box>

                  {/* Top-Right: Live Dual-Trace GLSL Oscilloscope + 12-Band Spring VU Equalizer */}
                  <Box x={leftW + sGap} y={topY} width={rightW} height={topH} padding={24} gap={16} radius={uiRadius} flexDirection="column" fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} transition={shellSpring}>
                    <Row width="100%" alignItems="center">
                      <Text size={14.5} weight="bold" color={pal.text}>Harmonic Phosphor & Spectral Scope</Text>
                      <Spacer />
                      <Text font="monospace" size={10} weight="bold" color="#10b981">● REALTIME</Text>
                    </Row>

                    <Box
                      width={rightW - 48}
                      height={186}
                      radius={Math.min(12, uiRadius)}
                      clip
                      border={{ width: 1, color: pal.borderStrong }}
                      shaders={[{ id: "synth-scope", shader: scopeShader, uniforms: { energy: beatEnergy * xyPad.y + 0.25, freq: xyPad.x, accent } }]}
                    />

                    {/* 12-Band Spring VU Bars */}
                    <Row width="100%" flexGrow={1} alignItems="flex-end" gap={8} paddingTop={8}>
                      {vuBars.map((val, i) => {
                        const barColor = i < 4 ? "#ff4f00" : i < 8 ? "#0ea5e9" : "#10b981";
                        const barH = Math.max(14, Math.round(val * 138));
                        return (
                          <Box
                            key={i}
                            flexGrow={1}
                            flexBasis={0}
                            height={barH}
                            radius={Math.min(6, uiRadius)}
                            fill={barColor}
                            transition={spring({ stiffness: 360, damping: 22 })}
                          />
                        );
                      })}
                    </Row>
                  </Box>

                  {/* Bottom: Draggable 2D XY Shader Touchpad + Beat Telemetry */}
                  <Box x={0} y={botY} width={mainW} height={botH} padding={24} gap={24} radius={uiRadius} flexDirection="row" alignItems="center" fill={pal.surface} border={{ width: pal.borderW, color: pal.border }} shadow={pal.shadow} transition={shellSpring}>
                    {/* 2D XY Touchpad */}
                    {(() => {
                      const padW = 420;
                      const padH = botH - 48;
                      const padScreenX = mainX + 24;
                      const padScreenY = mainY + botY + 24;
                      const usableW = Math.max(1, padW - 28);
                      const usableH = Math.max(1, padH - 28);
                      const px = Math.round(xyPad.x * usableW);
                      const py = Math.round((1 - xyPad.y) * usableH);
                      const updateXY = (e: StagePointerEvent) => {
                        const lx = Math.max(14, Math.min(padW - 14, e.screenX - padScreenX));
                        const ly = Math.max(14, Math.min(padH - 14, e.screenY - padScreenY));
                        setXyPad({
                          x: (lx - 14) / usableW,
                          y: 1 - (ly - 14) / usableH,
                        });
                      };
                      return (
                        <Box
                          width={padW}
                          height={padH}
                          radius={Math.min(14, uiRadius)}
                          clip
                          fill={pal.surface}
                          border={{ width: 1, color: pal.borderStrong }}
                          onPointerDown={(e: StagePointerEvent) => { e.stopPropagation(); xyDragRef.current = true; setXyDragging(true); updateXY(e); }}
                          onPointerMove={(e: StagePointerEvent) => { if (!xyDragRef.current) return; e.stopPropagation(); updateXY(e); }}
                          onPointerUp={() => { xyDragRef.current = false; setXyDragging(false); }}
                        >
                          <Group>
                            <Rect x={px + 14} y={0} width={1} height={padH} interactive={false} fill={`${accent}55`} />
                            <Rect x={0} y={py + 14} width={padW} height={1} interactive={false} fill={`${accent}55`} />
                            <Box
                              x={px}
                              y={py}
                              width={28}
                              height={28}
                              radius={14}
                              interactive={false}
                              fill={accent}
                              border={{ width: 3, color: "#ffffff" }}
                              shadow={{ y: 4, blur: 16, color: `${accent}88` }}
                              transition={xyDragging ? undefined : spring({ stiffness: 460, damping: 28 })}
                            />
                            <Box x={14} y={12} interactive={false}>
                              <Text font="monospace" size={10} weight="bold" color={pal.textMuted}>
                                {`2D XY MODULATOR · X:${Math.round(xyPad.x * 100)}% Y:${Math.round(xyPad.y * 100)}%`}
                              </Text>
                            </Box>
                          </Group>
                        </Box>
                      );
                    })()}

                    <Column flexGrow={1} gap={12}>
                      <Text size={18} weight="bold" color={pal.text}>
                        Direct GPU Uniform Modulation
                      </Text>
                      <Text size={13} color={pal.textSub}>
                        Drag inside the 2D XY pad to modulate sequencer tempo (X) and GLSL oscilloscope frequency & gain (Y) in real time at 60 FPS.
                      </Text>
                      <Row gap={14} marginTop={6}>
                        {[
                          { label: "TEMPO", val: `${bpm} BPM`, col: "#ff4f00" },
                          { label: "GAIN", val: `${Math.round(xyPad.y * 100)}%`, col: "#0ea5e9" },
                          { label: "ENERGY", val: `${Math.round(beatEnergy * 100)}%`, col: "#10b981" },
                        ].map((m) => (
                          <Box key={m.label} flexGrow={1} padding={14} radius={Math.min(11, uiRadius)} flexDirection="column" gap={4} fill={pal.surface} border={{ width: 1, color: pal.border }}>
                            <Text font="monospace" size={9.5} color={pal.textMuted}>{m.label}</Text>
                            <Text font="monospace" size={18} weight="bold" color={m.col}>{m.val}</Text>
                          </Box>
                        ))}
                      </Row>
                    </Column>
                  </Box>
                </Group>
              );
            })()}
          </Group>
        </Box>

        {/* ==================== 3. SMOOTH SLIDE-IN RIGHT OPTICAL INSPECTOR (0px <-> 332px) ==================== */}
        <Box
          x={inspectorOpen ? inspectorX : screenW + 16}
          y={mainY}
          width={332}
          height={mainH}
          radius={uiRadius}
          clip
          opacity={inspectorOpen ? 1 : 0}
          fill={pal.sidebarBg}
          border={{ width: pal.borderW, color: pal.border }}
          shadow={pal.shadowLg}
          transition={shellSpring}
        >
          <Column width={332} height={mainH} padding={20} gap={18}>
            <Row width="100%" alignItems="center">
              <Column gap={2}>
                <Text size={14} weight="bold" color={pal.text}>Optical Inspector</Text>
                <Text size={11} color={pal.textMuted}>Live &lt;Mirror&gt; & window transition FX</Text>
              </Column>
              <Spacer />
              <Pressable clearHoverOnPress onPress={() => setInspectorOpen(false)} style={{ width: 28, height: 28, radius: 8, alignItems: "center", justifyContent: "center", fill: pal.surfaceSubtle }}>
                <Icon src={closeIcon} size={13} tint={pal.textSub} />
              </Pressable>
            </Row>

            <Rect width="100%" height={1} fill={pal.border} />

            {focusedWin && (
              <Column width="100%" gap={8}>
                <Row width="100%" alignItems="center">
                  <Text font="monospace" size={9.5} weight="bold" color={pal.textMuted}>ZERO-COPY &lt;MIRROR&gt;</Text>
                  <Spacer />
                  <Text font="monospace" size={9.5} color="#10b981">● 60 FPS</Text>
                </Row>
                <Box width={292} height={164} radius={Math.min(12, uiRadius)} clip fill={pal.winBg} border={{ width: 1, color: pal.borderStrong }}>
                  <AspectMirror win={focusedWin} boxW={292} boxH={164} fit="contain" />
                </Box>
              </Column>
            )}

            <Column width="100%" gap={8}>
              <Text font="monospace" size={9.5} weight="bold" color={pal.textMuted}>OPTICAL SPAWN / CLOSE SHADER</Text>
              {SPAWN_EFFECTS.map((fx) => {
                const on = spawnFxMode === fx.id;
                return (
                  <Pressable
                    key={`insp-${fx.id}`}
                    clearHoverOnPress
                    onPress={() => { setSpawnFxMode(fx.id); pushToast(`Shader · ${fx.label}`, "Optical backdrop-refraction armed", accent); }}
                    style={{
                      width: 292,
                      height: 40,
                      paddingX: 12,
                      radius: Math.min(10, uiRadius),
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      fill: on ? pal.accentSoft : pal.surface,
                      border: { width: 1, color: on ? accent : pal.border },
                    }}
                  >
                    <Box width={7} height={7} radius={4} fill={on ? accent : pal.borderStrong} />
                    <Text size={12} weight={on ? "bold" : 500} color={pal.text}>{fx.label}</Text>
                    <Spacer />
                    <Text font="monospace" size={9.5} color={pal.textMuted}>{`${fx.duration.toFixed(2)}s`}</Text>
                  </Pressable>
                );
              })}
            </Column>

            <HairlineSlider label="Corner Radius" valueText={`${uiRadius}px`} value={radiusNorm} onChange={setRadiusNorm} accent={accent} pal={pal} radius={uiRadius} width={292} />

            <Spacer />

            <Pressable clearHoverOnPress onPress={spawnNextGuiApp} style={{ width: 292, height: 42, radius: Math.min(10, uiRadius), alignItems: "center", justifyContent: "center", fill: accent }}>
              <Text size={12.5} weight="bold" color={pal.accentInk}>+ Spawn Native Linux App</Text>
            </Pressable>
          </Column>
        </Box>

        {/* ==================== 4. SONNER STACKED SPRING TOAST DECK ==================== */}
        <Box
          x={screenW - 336 - (inspectorOpen ? 356 : 20)}
          y={toastsHovered ? screenH - (toasts.length * 64 + 28) : screenH - 86}
          width={316}
          height={toastsHovered ? toasts.length * 64 + 16 : 74}
          onPointerEnter={() => setToastsHovered(true)}
          onPointerLeave={() => setToastsHovered(false)}
          transition={shellSpring}
        >
          <Group>
            {[...toasts].reverse().map((t, revIdx) => {
              const i = toasts.length - 1 - revIdx; // i=0 is newest -> rendered LAST so it sits cleanly ON TOP!
              const stackH = toastsHovered ? toasts.length * 64 + 16 : 74;
              const ty = toastsHovered ? stackH - 58 - i * 64 : 14 - i * 8;
              const sc = toastsHovered ? 1.0 : Math.max(0.88, 1.0 - i * 0.045);
              const op = toastsHovered ? 1.0 : i === 0 ? 1.0 : Math.max(0.55, 0.92 - i * 0.16);
              return (
                <Pressable
                  key={t.id}
                  clearHoverOnPress
                  onPress={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                  style={{
                    x: 0,
                    y: ty,
                    width: 316,
                    height: 54,
                    paddingX: 14,
                    radius: Math.min(12, uiRadius),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    opacity: op,
                    transform: scale(sc),
                    fill: pal.surface,
                    border: { width: pal.borderW, color: pal.borderStrong },
                    shadow: i === 0 || toastsHovered ? pal.shadowLg : pal.shadow,
                    transition: snappySpring,
                  }}
                >
                  <Box width={8} height={8} radius={uiRadius === 0 ? 0 : 4} fill={t.dot} />
                  <Column gap={2} flexGrow={1} opacity={i === 0 || toastsHovered ? 1 : 0}>
                    <Text size={11.5} weight="bold" color={pal.text}>{t.title}</Text>
                    <Text size={10} color={pal.textMuted}>{t.sub}</Text>
                  </Column>
                </Pressable>
              );
            })}
          </Group>
        </Box>

        {/* ==================== 5. FROSTED GLASS ⌘K COMMAND PALETTE ==================== */}
        {paletteOpen && (
          <Group>
            <Box x={0} y={0} width={screenW} height={screenH} fill={pal.isLight ? "#00000024" : "#00000058"} onPointerDown={() => setPaletteOpen(false)} />
            <Box
              x={Math.round(screenW / 2 - 280)}
              y={190}
              width={560}
              padding={16}
              gap={8}
              radius={Math.min(18, uiRadius + 4)}
              flexDirection="column"
              blur={28}
              fill={pal.isLight ? "#fffffff2" : "#12151ef2"}
              border={{ width: 1, color: pal.borderStrong }}
              shadow={pal.shadowLg}
              transition={snappySpring}
            >
              <Row width="100%" paddingX={10} paddingY={8} alignItems="center" gap={10}>
                <Icon src={commandIcon} size={14} tint={accent} />
                <Text size={13.5} color={pal.textMuted}>Jump to view, stress test, or optical window shader…</Text>
                <Spacer />
                <Text font="monospace" size={10} color={pal.textMuted}>ESC</Text>
              </Row>
              <Rect width="100%" height={1} fill={pal.border} />
              {[
                { title: "10K GPU-Instanced Spatial Canvas", sub: "10,032 instanced nodes + C-side Semantic Zoom LOD", icon: gridIcon, fn: () => { setView("stress"); setPaletteOpen(false); } },
                { title: "Wayland Niri Horizontal Strip", sub: "Real Linux GUI apps gliding in Niri columns", icon: splitIcon, fn: () => { setView("studio"); setStageMode("niri"); setPaletteOpen(false); } },
                { title: "Fluid Field & Liquid Glass SDF", sub: "Pointer-reactive vorticity GLSL + Snell optics", icon: sparklesIcon, fn: () => { setView("craft"); setPaletteOpen(false); } },
                { title: "Tactile 32-Pad Synth & Oscilloscope", sub: "Live GLSL waveform + 2D XY modulator", icon: slidersIcon, fn: () => { setView("synth"); setPaletteOpen(false); } },
              ].map((cmd) => (
                <Pressable
                  key={cmd.title}
                  clearHoverOnPress
                  onPress={cmd.fn}
                  style={{ width: "100%", height: 46, paddingX: 12, radius: Math.min(10, uiRadius), flexDirection: "row", alignItems: "center", gap: 12, fill: pal.surfaceSubtle, border: { width: 1, color: pal.border } }}
                >
                  <Column gap={1} flexGrow={1}>
                    <Text size={12.5} weight="bold" color={pal.text}>{cmd.title}</Text>
                    <Text size={10.5} color={pal.textMuted}>{cmd.sub}</Text>
                  </Column>
                  <Box padding={6} radius={6} fill={pal.pillBg} alignItems="center" justifyContent="center">
                    <Icon src={cmd.icon} size={13} tint={pal.textSub} />
                  </Box>
                </Pressable>
              ))}
            </Box>
          </Group>
        )}
        {/* ==================== 6. LIVE 60 FPS MULTIPLAYER COLLABORATIVE CURSORS ==================== */}
        <MultiplayerCursorsOverlay screenW={screenW} screenH={screenH} />
      </Screen>
    </ThemeProvider>
  );
}
