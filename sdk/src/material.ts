import { toWireColor, type Color } from "./color.js";
import { BOX_GLSL, boxShadow, paintShader, type Shading } from "./shader.js";

export type Material = "glass" | "acrylic" | "metal" | "paper";
export interface MaterialOptions {
  id?: string;
  /** Polarity of the surface. Use light ink on dark surfaces and vice versa. */
  mode?: "dark" | "light";
  tint?: Color;
  /** Opacity of the sheet, leaving its children unaffected. */
  opacity?: number;
  /** Softness of the backdrop in local pixels, for glass and acrylic. */
  blur?: number;
  /** Local width of a flute in reeded glass. Zero leaves the sheet smooth. */
  flute?: number;
  /** Light position in fractions of the output, shared across surfaces. */
  light?: readonly [number, number];
  /** Also catch the light of the seat pointer. Costs a redraw as it moves. */
  pointer?: boolean;
}

const presets = {
  glass:   { dark: "#0e1222", light: "#fbfcff", blur: 18, refraction: 12, roughness: .04, grain: .006 },
  acrylic: { dark: "#141826", light: "#fafbff", blur: 34, refraction: 3, roughness: .51, grain: .038 },
  metal:   { dark: "#373a40", light: "#cacdd2", blur: 0, refraction: 0, roughness: .16, grain: .047 },
  paper:   { dark: "#272624", light: "#f6f4ec", blur: 0, refraction: 0, roughness: .93, grain: .051 },
};

// Use one blurred copy, bending the sample near the bevel. Limit highlights
// behind the controls independently of the specular light on the rim.
const GLASS = `
  float bend = 0.;
  float crest = 0.;
  if (flute > 1.) {
    float theta = p.x * 6.28318531 / flute;
    bend = sin(theta) * .2 * flute;
    crest = pow(max(0., cos(theta - .62)), 16.) * .08;
  }
  vec2 sample_at = p - normal * edge * refraction - vec2(bend, 0.);
  vec3 scene = backdrop(clamp(sample_at, vec2(0.), size)).rgb;
  float luma = dot(scene, weights);
  vec3 dark = mix(scene, vec3(luma), .06) * (.89 - .55 * smoothstep(.15, .87, luma));
  dark = mix(dark + tint.rgb * .65, tint.rgb, roughness);
  dark += vec3(.047, .05, .064) * (1. - uv.y) * (1. - uv.y);
  float power = dot(dark * dark, weights);
  float excess = max(power - .105, 0.);
  dark *= sqrt(max(0., 1. - excess * excess / ((.022 + excess) * max(power, .0001))));
  vec3 bright = mix(scene, tint.rgb, .71 + .22 * roughness);
  vec3 col = mix(dark, bright, polarity) + crest;
`;

const SOLID = `
  float sweep = dot(uv - .5, vec2(.38, 1.)) - light_dir.x * .35;
  float sheen = exp(-abs(sweep) * 7.) * .26 - exp(-abs(sweep - .21) * 6.) * .085;
  vec3 col = tint.rgb + (1. - roughness) * sheen + .026 * (.5 - uv.y);
  grain_noise = mix(noise(floor(vec2(p.x * .07, p.y) / pixel)), grain_noise, roughness);
`;

function sheet(translucent: boolean, pointer: boolean) {
  return paintShader({
    uniforms: { tint: 4, light: 2, polarity: 1, roughness: 1, grain: 1,
      ...translucent ? { blur: 1, refraction: 1, flute: 1 } : {} },
    reads: { output: true, pointer, ...translucent ? { backdrop: { blur: "blur" } } : {} },
    extent: { pixel: 1 }, gate: { uniform: "tint", component: 3 },
    source: `${BOX_GLSL}
float noise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5;
}
vec4 paint(vec2 p) {
  vec2 hs = size * .5, q = p - hs, uv = clamp(p / max(size, vec2(.001)), 0., 1.);
  vec3 edge_info = stage_box_edge(q, hs, radius);
  vec2 normal = edge_info.xy;
  float d = edge_info.z;
  float cov = stage_box_coverage(q, hs, radius, pixel);
  vec2 screen = to_output(p);
  vec2 n = normalize(screen - to_output(p - normal) + vec2(.0001));
  vec2 light_dir = normalize(light * output_size - screen + vec2(.0001));
  float edge = clamp(1. + d / max(1., min(9., .2 * min(hs.x, hs.y))), 0., 1.);
  edge *= edge;
  vec3 weights = vec3(.2126, .7152, .0722);
  float grain_noise = noise(gl_FragCoord.xy);
  ${translucent ? GLASS : SOLID}
  float side = dot(n, light_dir);
  float shine = .085 + .49 * pow(max(0., side), 2.) + .24 * pow(max(0., -side), 4.);
  ${pointer ? `vec2 delta = pointer - p;
  float spot = exp(-dot(delta, delta) / 18500.);
  shine += spot * .32;
  col += spot * .042;` : ""}
  float rim = clamp(1.45 + d / pixel, 0., 1.);
  col = mix(col, vec3(.96, .975, 1.), clamp(shine * rim, 0., 1.));
  col += vec3(1., .976, .946) * edge * (.065 + .12 * max(0., side)) * (1. - roughness);
  return vec4(clamp(col + grain_noise * grain, 0., 1.), 1.) * (cov * clamp(tint.a, 0., 1.));
}`,
  });
}

// No backdrop read for a solid surface, no pointer subscription by default.
const sheets = [sheet(false, false), sheet(true, false), sheet(false, true), sheet(true, true)];

/** A surface paint. Node children, text and real windows remain separate content. */
export function material(kind: Material, options: MaterialOptions = {}): Shading {
  const preset = presets[kind], mode = options.mode ?? "dark";
  const { id = "material", light = [.18, -.35], blur = preset.blur, flute = 0 } = options;
  const translucent = kind === "glass" || kind === "acrylic";
  if (!light.every(Number.isFinite) || !Number.isFinite(blur) || !Number.isFinite(flute) || blur < 0 || flute < 0) {
    throw new RangeError("Expected a finite light position and nonnegative blur and flute width");
  }
  const opacity = options.opacity ?? 1;
  if (!(opacity >= 0 && opacity <= 1)) throw new RangeError("Expected opacity in 0..1");
  const [r, g, b, a] = toWireColor(options.tint ?? preset[mode]);
  return {
    id, shader: sheets[Number(translucent) + (options.pointer ? 2 : 0)],
    uniforms: {
      tint: [r, g, b, a * opacity], light, polarity: mode === "light" ? 1 : 0,
      roughness: preset.roughness, grain: preset.grain,
      ...translucent ? { blur, refraction: preset.refraction, flute } : {},
    },
  };
}

/** Ambient and contact shadows for a height in logical pixels. */
export function elevation(height: number, color: Color = "#060916"): Shading[] {
  if (!Number.isFinite(height) || height < 0) throw new RangeError("Expected a nonnegative height");
  const [r, g, b, a] = toWireColor(color);
  const opacity = a * (1 - Math.exp(-height / 3));
  function shadow(id: string, alpha: number, blur: number, y: number, spread: number): Shading {
    return { id, shader: boxShadow, uniforms: { color: [r, g, b, alpha * opacity], blur, y, spread, x: 0 } };
  }
  return [
    shadow("ambient", .34, 2.1 * height, .72 * height, -.21 * height),
    shadow("contact", .29 / (1 + height / 28), 2 + height * .48, height * .19, -height * .08),
  ];
}
