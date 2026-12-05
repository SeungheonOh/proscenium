/**
 * Pure TypeScript + GLSL Apple-Grade Liquid Glass SDF Engine for Proscenium.
 *
 * Zero C engine changes required: runs on Proscenium's native `paintShader`
 * stage with `reads: { backdrop: true, pointer: true, time: true }`.
 *
 * Optical model (iOS 26 / macOS Tahoe Liquid Glass):
 *   - Polynomial smooth-min (`sminPoly`) SDF union across 4 spring-animated
 *     capsules + 1 optional 0-lag C-tracked cursor droplet (`pointer`)
 *   - True circular-arc Snell bevel profile -> crystal-clear flat interior with
 *     high-index refractive curl around the outer ~18px rim and liquid bridges
 *   - Subtle prismatic iridescent rim dispersion + edge-localized RGB split
 *   - Physical cast shadow + subtle focused caustic light exit glow beneath glass
 *   - Razor-thin (~1.3px) anisotropic dual-corner diamond specular rims with
 *     gentle ambient shimmer + luminance-adaptive contrast for Light & Dark UI
 */

import { paintShader } from "proscenium";

export const liquidGlassSurfaceShader = paintShader({
  uniforms: {
    // Each box is vec4(centerX, centerY, halfWidth, halfHeight) in node-local pixels.
    // Set halfWidth <= 0 to disable a shape.
    box0: 4,
    box1: 4,
    box2: 4,
    box3: 4,
    // Corner radius for box0..box3
    radii: 4,
    // Liquid viscosity (smooth-min blend radius k in local pixels, e.g. 20..56)
    melt: 1,
    // Optical lens refraction strength (local pixels, e.g. 16..34)
    refract: 1,
    // Chromatic dispersion split across R/G/B along the curved Snell bevel (e.g. 0.10..0.22)
    dispersion: 1,
    // Subtle micro-frost (0.0 = pure optical sapphire, 0.25 = ultra-clear crystal)
    frost: 1,
    // C-tracked cursor droplet radius (0 = off, >0 = live 0-lag liquid cursor orb)
    cursorRad: 1,
    // 1.0 for light editorial backdrops, 0.0 for dark/photography backdrops
    lightMode: 1,
    // Subtle crystal tint RGBA (straight alpha, keep alpha low ~0.04..0.10)
    tint: 4,
  },
  reads: {
    backdrop: true,
    pointer: true,
    time: true,
  },
  gate: "melt",
  source: `
    float sdRoundedBox(vec2 p, vec4 b, float r) {
      if (b.z <= 0.5 || b.w <= 0.5) return 1e5;
      vec2 hs = b.zw;
      float rad = min(r, min(hs.x, hs.y));
      vec2 q = abs(p - b.xy) - hs + vec2(rad);
      return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - rad;
    }

    float sminPoly(float a, float b, float k) {
      if (k <= 0.001) return min(a, b);
      float h = max(k - abs(a - b), 0.0) / k;
      return min(a, b) - h * h * h * k * (1.0 / 6.0);
    }

    float mapGlass(vec2 p) {
      float k = max(melt, 0.001);
      float d = sdRoundedBox(p, box0, radii.x);
      d = sminPoly(d, sdRoundedBox(p, box1, radii.y), k);
      d = sminPoly(d, sdRoundedBox(p, box2, radii.z), k);
      d = sminPoly(d, sdRoundedBox(p, box3, radii.w), k);
      if (cursorRad > 1.0 && pointer.x > -1e4 && pointer.y > -1e4) {
        float dc = length(p - pointer) - cursorRad;
        d = sminPoly(d, dc, k * 1.05);
      }
      return d;
    }

    vec3 sampleCrystal(vec2 pos, float f) {
      vec3 c = backdrop(pos).rgb;
      if (f <= 0.05) return c;
      vec3 s = c * 0.48;
      s += backdrop(pos + vec2( f,  0.0)).rgb * 0.13;
      s += backdrop(pos + vec2(-f,  0.0)).rgb * 0.13;
      s += backdrop(pos + vec2( 0.0,  f)).rgb * 0.13;
      s += backdrop(pos + vec2( 0.0, -f)).rgb * 0.13;
      return s;
    }

    vec3 boostVibrance(vec3 rgb, float amt) {
      float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
      return clamp(mix(vec3(luma), rgb, amt), 0.0, 1.0);
    }

    vec4 paint(vec2 position) {
      float d = mapGlass(position);
      float aa = max(pixel, 0.75);

      if (d > 46.0) return vec4(0.0);

      // Soft floating shadow + delicate physical caustic light focus exiting the lower rim
      float ds = mapGlass(position - vec2(0.0, 9.0));
      float dc = mapGlass(position - vec2(3.0, 5.0));
      float softSh = exp(-max(ds, 0.0) * 0.092) * (lightMode > 0.5 ? 0.11 : 0.34);
      float contactSh = exp(-max(d, 0.0) * 0.36) * (lightMode > 0.5 ? 0.065 : 0.18);
      float causticOut = exp(-max(dc, 0.0) * 0.22) * exp(-max(d, 0.0) * 0.10) * (lightMode > 0.5 ? 0.06 : 0.10);
      vec4 shadowCol = vec4(vec3(causticOut * 0.85, causticOut * 0.92, causticOut), clamp(softSh + contactSh, 0.0, 0.45));

      float inside = clamp(0.5 - d / aa, 0.0, 1.0);
      if (inside <= 0.001) {
        return shadowCol;
      }

      // Analytic 2D SDF outward normal
      float eps = max(1.2, aa * 1.1);
      vec2 grad = vec2(
        mapGlass(position + vec2(eps, 0.0)) - mapGlass(position - vec2(eps, 0.0)),
        mapGlass(position + vec2(0.0, eps)) - mapGlass(position - vec2(0.0, eps))
      );
      float gLen = max(length(grad), 1e-4);
      vec2 n2 = grad / gLen;

      // Circular-arc Snell bevel profile (tight 18px optical rim, pure crystal core)
      float depth = max(-d, 0.0);
      float bevelW = 18.0;
      float u = clamp(depth / bevelW, 0.0, 1.0);
      float invU = 1.0 - u;
      float domeH = sqrt(max(0.0, 1.0 - invU * invU));
      float snellSlope = clamp((invU / max(domeH, 0.22)) * 0.38, 0.0, 1.32);
      float microDome = (1.0 - smoothstep(0.0, 92.0, depth)) * 0.07;
      float shiftMag = (snellSlope + microDome) * refract;

      // Optical refraction + jewel-like RGB chromatic dispersion strictly on the curved Snell rim
      vec2 baseShift = -n2 * shiftMag;
      float disp = dispersion * clamp(snellSlope * 1.22, 0.0, 1.45);
      vec2 rPos = position + baseShift * (1.0 + disp);
      vec2 gPos = position + baseShift;
      vec2 bPos = position + baseShift * (1.0 - disp);

      float f = frost * smoothstep(0.30, 1.0, u);
      vec3 refracted;
      if (f > 0.05) {
        refracted = vec3(
          sampleCrystal(rPos, f).r,
          sampleCrystal(gPos, f).g,
          sampleCrystal(bPos, f).b
        );
      } else {
        refracted = vec3(backdrop(rPos).r, backdrop(gPos).g, backdrop(bPos).b);
      }

      // Crystal optical vibrance lift + subtle sheen
      vec3 glassCol = boostVibrance(refracted, 1.16);
      float bgLuma = dot(refracted, vec3(0.299, 0.587, 0.114));
      glassCol = mix(glassCol, tint.rgb, tint.a * (0.30 + 0.35 * u));

      // Subtle living ambient specular angle (gentle breathing light drift)
      float sweep = sin(time * 0.55) * 0.14;
      vec2 dirTL = normalize(vec2(-0.62 + sweep, -0.78));
      vec2 dirBR = normalize(vec2( 0.62 - sweep,  0.78));
      float angTL = pow(max(dot(n2, dirTL), 0.0), 2.5);
      float angBR = pow(max(dot(n2, dirBR), 0.0), 3.0);
      float sideQuiet = clamp(angTL + angBR * 0.74, 0.0, 1.0);

      // Razor-thin (~1.3px) diamond specular edge + secondary internal caustic ring
      float razorRim = exp(-depth * 0.78);
      float innerCaustic = exp(-abs(depth - 3.8) * 0.48);
      float fresnel = pow(invU, 4.4);

      // Thin-film spectral iridescence delicately tinting the grazing crystal bevel
      float anglePhase = atan(n2.y, n2.x) * 2.0 + time * 0.45;
      vec3 irid = 0.5 + 0.5 * cos(anglePhase + vec3(0.0, 2.094, 4.188));
      vec3 specTint = mix(vec3(0.97, 0.99, 1.0), mix(vec3(1.0), irid, 0.24), fresnel * 0.85);

      // Luminance-adaptive edge definition for crisp visibility on bright white AND deep dark
      float darkRimMask = exp(-depth * 0.98) * smoothstep(0.45, 0.92, bgLuma);
      glassCol = mix(glassCol, glassCol * 0.74, darkRimMask * (0.44 - sideQuiet * 0.28));

      float specIntensity =
        razorRim * (0.26 + 0.94 * angTL + 0.62 * angBR) +
        innerCaustic * (0.07 + 0.26 * angTL + 0.16 * angBR) +
        fresnel * (0.09 + 0.20 * sideQuiet);

      float specScale = mix(1.0, 0.74, smoothstep(0.60, 0.96, bgLuma));
      glassCol += specTint * (specIntensity * specScale);

      float silhouetteDark = smoothstep(1.7, 0.0, depth) * smoothstep(0.55, 0.95, bgLuma);
      glassCol = mix(glassCol, vec3(0.12, 0.16, 0.22), silhouetteDark * 0.17 * (1.0 - angTL * 0.72));

      glassCol = clamp(glassCol, 0.0, 1.0);
      vec4 glassPremul = vec4(glassCol, 1.0);

      return glassPremul * inside + shadowCol * (1.0 - inside);
    }
  `,
});
