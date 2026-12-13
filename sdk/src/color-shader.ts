import { effectShader, filterShader, type Shading } from "./shader.js";

export const ENCODE_SRGB = `
vec3 encode_srgb(vec3 rgb) {
  vec3 x = clamp(rgb, 0., 1.);
  return mix(x * 12.92, 1.055 * pow(x, vec3(1./2.4)) - 0.055, step(vec3(.0031308), x));
}
`;
export const FROM_LAB = `
vec3 from_lab(vec3 c) {
  vec3 lms = c.x + c.y * vec3(.3963377774, -.1055613458, -.0894841775)
                 + c.z * vec3(.2158037573, -.0638541728, -1.291485548);
  lms = lms * lms * lms;
  return lms.x * vec3(4.0767416621, -1.2684380046, -.0041960863)
       + lms.y * vec3(-3.3077115913, 2.6097574011, -.7034186147)
       + lms.z * vec3(.2309699292, -.3413193965, 1.707614701);
}

// In-gamut pixels (the common case) need only the inverse matrix.
// Reduce chroma along the original hue for excursions between OKLCH stops.
bool in_gamut(vec3 rgb) {
  return all(greaterThanEqual(rgb, vec3(-.00001))) && all(lessThanEqual(rgb, vec3(1.00001)));
}
vec3 map_lab(vec3 c) {
  vec3 rgb = from_lab(c);
  if (in_gamut(rgb)) return rgb;
  float a = 0., b = 1.;
  for (int i = 0; i < 9; i++) {
    float k = .5 * (a + b);
    if (in_gamut(from_lab(vec3(c.x, c.yz * k)))) a = k;
    else b = k;
  }
  return from_lab(vec3(c.x, c.yz * a));
}
`;

export const DECODE_SRGB = `
vec3 decode_srgb(vec3 x) {
  return mix(x / 12.92, pow((x + .055) / 1.055, vec3(2.4)), step(vec3(.04045), x));
}`;

const composite = effectShader({
  reads: { backdrop: true, local: true }, uniforms: { amount: 1 }, gate: "amount",
  source: `${ENCODE_SRGB}
${DECODE_SRGB}
vec4 effect(vec2 p) {
  vec4 f = content(p), b = backdrop(p);
  if (f.a <= 0. || f.a >= 1. || b.a <= 0.) return f;
  float back = b.a * (1. - f.a);
  vec3 light = decode_srgb(f.rgb / f.a) * f.a + decode_srgb(b.rgb / b.a) * back;
  vec3 combined = encode_srgb(light / (back + f.a)) * (back + f.a);
  // Hardware source-over will add this share of the backdrop once more.
  return vec4(mix(f.rgb, combined - b.rgb * (1. - f.a), clamp(amount, 0., 1.)), f.a);
}`,
});

/** Composite this subtree's rendered pixels over its backdrop in linear light.
 * Set translucency on the content. The group's own opacity applies afterward. */
export function linearBlend(): Shading {
  return { id: "linearBlend", shader: composite, uniforms: { amount: 1 } };
}

const P3 = `${DECODE_SRGB}
vec3 convert_source(vec3 c) {
  vec3 p = decode_srgb(c);
  return vec3(1.2249401763 * p.r - .2249401763 * p.g,
    1.0420569547 * p.g - .0420569547 * p.r,
    1.0982736002 * p.b - .0786360456 * p.g - .0196375546 * p.r);
}`;

// BT.2100 PQ EOTF (ST 2084), then D65 BT.2020 primaries to linear sRGB.
// The shoulder matches toneMap(). No changes to the output's physical mode.
const PQ = `
vec3 convert_source(vec3 c) {
  vec3 v = pow(c, vec3(32. / 2523.));
  vec3 ratio = max(v - 3424. / 4096., 0.) / ((2413. - 2392. * v) / 128.);
  vec3 p = (10000. / 203.) * pow(ratio, vec3(16384. / 2610.));
  vec3 rgb = p.r * vec3(1.660491, -.124550, -.018151)
           + p.g * vec3(-.587641, 1.132900, -.100579)
           + p.b * vec3(-.072850, -.008350, 1.118730);
  float peak = max(rgb.r, max(rgb.g, rgb.b));
  if (peak > .75) rgb *= (1. - .25 / (1. + 4. * (peak - .75))) / peak;
  return rgb;
}`;

function conversion(source: string) {
  return filterShader({
    opaque: true, gate: "amount", uniforms: { amount: 1 },
    source: `${ENCODE_SRGB}
${FROM_LAB}
${source}
vec4 filter(vec4 color, vec2 p) {
  if (color.a <= 0.) return color;
  vec3 rgb = convert_source(clamp(color.rgb / color.a, 0., 1.));
  if (!in_gamut(rgb)) {
    vec3 v = rgb.r * vec3(.4122214708, .2119034982, .0883024619)
           + rgb.g * vec3(.5363325363, .6806995451, .2817188376)
           + rgb.b * vec3(.0514459929, .1073969566, .6299787005);
    v = sign(v) * pow(abs(v), vec3(1./3.));
    vec3 lab = v.x * vec3(.2104542553, 1.9779984951, .0259040371)
             + v.y * vec3(.793617785, -2.428592205, .7827717662)
             + v.z * vec3(-.0040720468, .4505937099, -.808675766);
    rgb = map_lab(lab);
  }
  return vec4(mix(color.rgb, encode_srgb(rgb) * color.a, clamp(amount, 0., 1.)), color.a);
}`,
  });
}

const profiles = { "display-p3": conversion(P3), "rec2100-pq": conversion(PQ) };

/** For known encoded pixels only, e.g. a Mirror whose source is Display P3.
 * Converts its samples for the sRGB stage. Leave ordinary sRGB clients alone. */
export function sourceColor(profile: keyof typeof profiles): Shading {
  return { id: "sourceColor", shader: profiles[profile], uniforms: { amount: 1 } };
}
