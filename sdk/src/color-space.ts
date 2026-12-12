// Keep the wire's straight-alpha sRGB contract. Do the conversions at the edge,
// before a color becomes a property or a gradient stop becomes a GPU uniform.
// D65 transforms from CSS Color 4 and Björn Ottosson's Oklab specification.
import { toWireColor, type Color } from "./color.js";
import type { WireColor } from "./protocol.js";

export type ColorSpace = "srgb" | "linear-srgb" | "oklab" | "oklch";
type Triple = [number, number, number];

const unit = (x: number) => Math.max(0, Math.min(1, x));
const decode = (x: number) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
const encode = (x: number) => x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
const inGamut = (rgb: Triple) => rgb.every(x => x >= -1e-7 && x <= 1.0000001);
const radians = Math.PI / 180;

function check(...values: number[]) {
  if (!values.every(Number.isFinite)) throw new TypeError("Color components must be finite");
}

function fromLinear([r, g, b]: Triple, alpha: number): WireColor {
  return [encode(unit(r)), encode(unit(g)), encode(unit(b)), unit(alpha)];
}

function toLab(r: number, g: number, b: number): Triple {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToLinear(lightness: number, a: number, b: number): Triple {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Lightness 0..1. Bring out-of-gamut colors in by reducing chroma at fixed lightness and hue. */
export function oklab(lightness: number, a: number, b: number, alpha = 1): WireColor {
  check(lightness, a, b, alpha);
  const L = unit(lightness);
  let rgb = labToLinear(L, a, b);
  if (!inGamut(rgb)) {
    let low = 0, high = Math.min(1, 0.5 / Math.hypot(a, b));
    for (let i = 0; i < 16; i++) {
      const k = (low + high) * 0.5;
      if (inGamut(labToLinear(L, a * k, b * k))) low = k;
      else high = k;
    }
    rgb = labToLinear(L, a * low, b * low);
  }
  return fromLinear(rgb, alpha);
}

/** Lightness 0..1, nonnegative chroma and hue in degrees. */
export function oklch(lightness: number, chroma: number, hue: number, alpha = 1): WireColor {
  return oklab(lightness, Math.max(0, chroma) * Math.cos(hue * radians),
    Math.max(0, chroma) * Math.sin(hue * radians), alpha);
}

/** Encoded Display P3 components in 0..1, gamut mapped for the sRGB stage. */
export function displayP3(red: number, green: number, blue: number, alpha = 1): WireColor {
  check(red, green, blue, alpha);
  const r = decode(unit(red)), g = decode(unit(green)), b = decode(unit(blue));
  const rgb: Triple = [
    1.2249401763 * r - 0.2249401763 * g,
    -0.0420569547 * r + 1.0420569547 * g,
    -0.0196375546 * r - 0.0786360456 * g + 1.0982736002 * b,
  ];
  return inGamut(rgb) ? fromLinear(rgb, alpha) : oklab(...toLab(...rgb), alpha);
}

/** Scene-linear RGB relative to SDR white. Roll highlights off above 0.75, preserving ratios. */
export function toneMap(red: number, green: number, blue: number, alpha = 1): WireColor {
  check(red, green, blue, alpha);
  const peak = Math.max(red, green, blue);
  const gain = peak > 0.75 ? (1 - 0.25 / (1 + 4 * (peak - 0.75))) / peak : 1;
  return fromLinear([red * gain, green * gain, blue * gain], alpha);
}

/** Straight channels for interpolation. Hue is in radians. */
export function components(color: Color, space: ColorSpace): WireColor {
  const [r, g, b, alpha] = toWireColor(color);
  check(r, g, b, alpha);
  if (space === "srgb") return [r, g, b, alpha];
  const linear: Triple = [decode(r), decode(g), decode(b)];
  if (space === "linear-srgb") return [...linear, alpha];
  const [L, a, c] = toLab(...linear);
  return space === "oklch" ? [L, Math.hypot(a, c), Math.atan2(c, a), alpha] : [L, a, c, alpha];
}

/** Interpolate with premultiplied alpha. OKLCH follows the shorter hue arc. */
export function mixColor(from: Color, to: Color, amount: number, space: ColorSpace = "oklab"): WireColor {
  check(amount);
  const a = components(from, space), b = components(to, space), t = unit(amount);
  const alpha = a[3] * (1 - t) + b[3] * t;
  if (!alpha) return [0, 0, 0, 0];
  const k = t * b[3] / alpha;
  const at = (i: number) => a[i] + (b[i] - a[i]) * k;
  if (space === "srgb") return [at(0), at(1), at(2), alpha];
  if (space === "linear-srgb") return fromLinear([at(0), at(1), at(2)], alpha);
  if (space === "oklab") return oklab(at(0), at(1), at(2), alpha);
  const h0 = a[1] < 1e-6 ? b[2] : a[2], h1 = b[1] < 1e-6 ? h0 : b[2];
  const d = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
  return oklch(at(0), at(1), (h0 + k * d) / radians, alpha);
}
