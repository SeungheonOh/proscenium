/**
 * Zero-Idle-Cost Signature Hyprland Shell Shaders (NO `time: true`, NO `pointer: true`):
 *
 *   1. `caelestiaFrameShader` — Caelestia Shell's iconic physical screen bezel with
 *      true inverted/concave rounded corners carving out the inner desktop viewport,
 *      plus subtle recessed inner rim shadow. Uses Proscenium's `hole` optimization
 *      so the inner desktop pixels are completely skipped by the GPU.
 *   2. `end4BarFrameShader`   — end-4 illogical-impulse's top Material 3 bar with
 *      smooth downward concave quarter-circle corner fillets hugging the screen edges.
 *   3. `crystalGlassShader`   — Zero-idle-cost Apple/HyprGlass optical Liquid Glass
 *      with `extent: { pad: 28 }`, circular-arc Snell bevel, RGB dispersion, and
 *      dual-corner diamond specular rims.
 */

import { paintShader } from "proscenium";

/** Caelestia Shell inverted-corner concave picture-frame screen bezel. */
export const caelestiaFrameShader = paintShader({
  uniforms: {
    insetL: 1,
    insetT: 1,
    insetR: 1,
    insetB: 1,
    cornerR: 1,
    bezelCol: 4,
    rimCol: 4,
  },
  // Hollow ring optimization: GPU skips shading the inner desktop area completely!
  hole: {
    inset: {
      uniforms: {
        insetL: [1, 0, 0, 0],
        insetT: [0, 1, 0, 0],
        insetR: [0, 0, 1, 0],
        insetB: [0, 0, 0, 1],
        cornerR: [1.1, 1.1, 1.1, 1.1],
      },
      pad: 8,
    },
  },
  source: `
float sdRoundedBox(vec2 p, vec2 hs, float r) {
  float rad = min(r, min(hs.x, hs.y));
  vec2 q = abs(p) - hs + vec2(rad);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - rad;
}

vec4 paint(vec2 position) {
  vec2 innerSize = max(vec2(size.x - insetL - insetR, size.y - insetT - insetB), vec2(2.0));
  vec2 center = vec2(insetL + innerSize.x * 0.5, insetT + innerSize.y * 0.5);
  vec2 hs = innerSize * 0.5;
  float r = min(cornerR, min(hs.x, hs.y));
  // d < 0 inside the desktop viewport; d > 0 on the physical bezel & concave corners
  float d = sdRoundedBox(position - center, hs, r);
  float aa = max(pixel, 0.8);

  float bezelMask = clamp(0.5 + d / aa, 0.0, 1.0);
  // Subtle recessed inner drop-shadow just inside the concave frame lip
  float innerSh = exp(-max(-d, 0.0) * 0.34) * (1.0 - bezelMask) * 0.38;
  // Razor-thin tonal inner lip highlight right along the concave bevel
  float lip = exp(-abs(d) * 1.15) * rimCol.a;

  vec3 col = mix(bezelCol.rgb, rimCol.rgb, clamp(lip * 0.85, 0.0, 1.0));
  vec4 bezelPremul = vec4(col * bezelCol.a, bezelCol.a) * bezelMask;
  vec4 shadowPremul = vec4(0.0, 0.0, 0.0, innerSh);
  return bezelPremul + shadowPremul * (1.0 - bezelMask);
}
`,
});

/** end-4 illogical-impulse top Material 3 bar with concave downward corner fillets. */
export const end4BarFrameShader = paintShader({
  uniforms: {
    barH: 1,
    cornerR: 1,
    barCol: 4,
    rimCol: 4,
  },
  source: `
vec4 paint(vec2 position) {
  float aa = max(pixel, 0.8);
  // Solid top bar strip
  if (position.y <= barH - aa) {
    return vec4(barCol.rgb * barCol.a, barCol.a);
  }
  float r = max(cornerR, 1.0);
  if (position.y > barH + r + 2.0) return vec4(0.0);

  // Subtle horizontal bottom hairline along bar
  float barEdge = clamp(0.5 + (barH - position.y) / aa, 0.0, 1.0);

  // Left & right concave quarter-circle fillets curving cleanly into the screen sides
  float dLeft = length(position - vec2(r, barH + r)) - r;
  float leftMask = step(position.x, r + 1.0) * clamp(0.5 + dLeft / aa, 0.0, 1.0);

  float dRight = length(position - vec2(size.x - r, barH + r)) - r;
  float rightMask = step(size.x - r - 1.0, position.x) * clamp(0.5 + dRight / aa, 0.0, 1.0);

  float mask = max(barEdge, max(leftMask, rightMask));
  if (mask <= 0.001) return vec4(0.0);

  // Delicate 1px lip along the curved bottom contour
  float lipDist = position.x < r
    ? abs(dLeft)
    : (position.x > size.x - r ? abs(dRight) : abs(position.y - barH));
  float lip = exp(-lipDist * 1.35) * rimCol.a;
  vec3 col = mix(barCol.rgb, rimCol.rgb, clamp(lip * 0.7, 0.0, 1.0));
  return vec4(col * barCol.a, barCol.a) * mask;
}
`,
});

/** Zero-idle-cost Crystal Optical Liquid Glass with unclipped `extent: { pad: 28 }`. */
export const crystalGlassShader = paintShader({
  uniforms: {
    refract: 1,
    dispersion: 1,
    frost: 1,
    tint: 4,
  },
  reads: {
    backdrop: true,
  },
  extent: { pad: 28 },
  gate: "refract",
  source: `
float sdRoundedBox(vec2 p, vec2 hs, float r) {
  float rad = min(r, min(hs.x, hs.y));
  vec2 q = abs(p) - hs + vec2(rad);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - rad;
}

vec3 sampleCrystal(vec2 pos, float f) {
  vec3 c = backdrop(pos).rgb;
  if (f <= 0.05) return c;
  vec3 s = c * 0.44;
  s += backdrop(pos + vec2( f,  0.0)).rgb * 0.14;
  s += backdrop(pos + vec2(-f,  0.0)).rgb * 0.14;
  s += backdrop(pos + vec2( 0.0,  f)).rgb * 0.14;
  s += backdrop(pos + vec2( 0.0, -f)).rgb * 0.14;
  return s;
}

vec3 boostVibrance(vec3 rgb, float amt) {
  float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(luma), rgb, amt), 0.0, 1.0);
}

vec4 paint(vec2 position) {
  vec2 hs = size * 0.5;
  vec2 local = position - hs;
  float r = min(radius, min(hs.x, hs.y));
  float d = sdRoundedBox(local, hs, r);
  float aa = max(pixel, 0.75);

  if (d > 28.0) return vec4(0.0);

  float ds = sdRoundedBox(local - vec2(0.0, 7.0), hs, r);
  float softSh = exp(-max(ds, 0.0) * 0.13) * 0.34;
  float contactSh = exp(-max(d, 0.0) * 0.42) * 0.18;
  vec4 shadowCol = vec4(0.0, 0.0, 0.0, clamp(softSh + contactSh, 0.0, 0.46));

  float inside = clamp(0.5 - d / aa, 0.0, 1.0);
  if (inside <= 0.001) return shadowCol;

  float eps = max(1.1, aa);
  vec2 grad = vec2(
    sdRoundedBox(local + vec2(eps, 0.0), hs, r) - sdRoundedBox(local - vec2(eps, 0.0), hs, r),
    sdRoundedBox(local + vec2(0.0, eps), hs, r) - sdRoundedBox(local - vec2(0.0, eps), hs, r)
  );
  vec2 n2 = grad / max(length(grad), 1e-4);

  float depth = max(-d, 0.0);
  float bevelW = 16.0;
  float u = clamp(depth / bevelW, 0.0, 1.0);
  float invU = 1.0 - u;
  float domeH = sqrt(max(0.0, 1.0 - invU * invU));
  float snellSlope = clamp((invU / max(domeH, 0.24)) * 0.38, 0.0, 1.3);
  float microDome = (1.0 - smoothstep(0.0, 72.0, depth)) * 0.06;
  float shiftMag = (snellSlope + microDome) * refract;

  vec2 baseShift = -n2 * shiftMag;
  float disp = dispersion * clamp(snellSlope * 1.2, 0.0, 1.4);
  vec2 rPos = position + baseShift * (1.0 + disp);
  vec2 gPos = position + baseShift;
  vec2 bPos = position + baseShift * (1.0 - disp);

  float f = frost * smoothstep(0.25, 1.0, u);
  vec3 refracted = f > 0.05
    ? vec3(sampleCrystal(rPos, f).r, sampleCrystal(gPos, f).g, sampleCrystal(bPos, f).b)
    : vec3(backdrop(rPos).r, backdrop(gPos).g, backdrop(bPos).b);

  vec3 glassCol = boostVibrance(refracted, 1.18);
  glassCol = mix(glassCol, tint.rgb, tint.a * (0.45 + 0.35 * u));

  vec2 dirTL = normalize(vec2(-0.62, -0.78));
  vec2 dirBR = normalize(vec2( 0.62,  0.78));
  float angTL = pow(max(dot(n2, dirTL), 0.0), 2.4);
  float angBR = pow(max(dot(n2, dirBR), 0.0), 3.0);
  float sideQuiet = clamp(angTL + angBR * 0.72, 0.0, 1.0);

  float razorRim = exp(-depth * 0.82);
  float innerCaustic = exp(-abs(depth - 3.6) * 0.50);
  float fresnel = pow(invU, 4.2);

  float anglePhase = atan(n2.y, n2.x) * 2.0;
  vec3 irid = 0.5 + 0.5 * cos(anglePhase + vec3(0.0, 2.094, 4.188));
  vec3 specTint = mix(vec3(0.96, 0.99, 1.0), mix(vec3(1.0), irid, 0.26), fresnel * 0.85);

  float specIntensity =
    razorRim * (0.24 + 0.90 * angTL + 0.58 * angBR) +
    innerCaustic * (0.06 + 0.24 * angTL + 0.14 * angBR) +
    fresnel * (0.08 + 0.18 * sideQuiet);

  glassCol = clamp(glassCol + specTint * specIntensity, 0.0, 1.0);
  vec4 glassPremul = vec4(glassCol, 1.0);
  return glassPremul * inside + shadowCol * (1.0 - inside);
}
`,
});

export function crystalGlass(
  id: string,
  tint: string,
  opts: { refract?: number; dispersion?: number; frost?: number } = {},
) {
  return [
    {
      id,
      shader: crystalGlassShader,
      uniforms: {
        refract: opts.refract ?? 20,
        dispersion: opts.dispersion ?? 0.13,
        frost: opts.frost ?? 1.25,
        tint,
      },
    },
  ] as const;
}
