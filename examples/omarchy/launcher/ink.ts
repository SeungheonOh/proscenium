/**
 * The quiet inks of the centred surfaces. A theme's own dim foreground is too
 * faint to read on its background in most themes (2.3:1 in Catppuccin Latte),
 * so secondary text takes it only where it has the contrast text needs, and
 * otherwise draws it toward the text color as far as that contrast asks.
 */

import { mix, useLook, type Look } from "../style.js";
import type { Palette } from "../themes.js";

/** The relative luminance of an opaque "#rrggbb", as WCAG defines it. */
function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The contrast ratio of two opaque colors, 1 to 21. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** How far a selected row and a key cap on it tint the card toward the text. */
const tint = 0.12;

/**
 * The quietest ink with RATIO to 1 on the card and on a selected row of it:
 * the dim color, or the nearest to it on the way to the text color that has it.
 */
function quiet(look: Look, ratio: number): string {
  const { dim, text, background } = look.color;
  const ground = mix(background, text, tint);
  for (let toward = 0; toward < 1; toward += 0.05) {
    const ink = mix(dim, text, toward);
    if (contrast(ink, ground) >= ratio) return ink;
  }
  return text;
}

export interface Inks {
  /** Secondary text that has to be read: key names, headers, details, an empty list's note (4.5:1). */
  note: string;
  /** What only has to be made out: a placeholder, a glyph beside a label (3:1). */
  hint: string;
}

const known = new WeakMap<Palette, Inks>();

/** The quiet inks for the theme in effect. */
export function useInks(): Inks {
  const look = useLook();
  let inks = known.get(look.palette);
  if (!inks) known.set(look.palette, (inks = { note: quiet(look, 4.5), hint: quiet(look, 3) }));
  return inks;
}
