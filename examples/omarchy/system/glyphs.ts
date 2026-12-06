/**
 * Where the shell font's ink is, for what has to sit exactly: text and icons
 * centered on a line to the device pixel, and icons centered on what is seen
 * of them. Nerd Font icons are drawn wider than the cell the font advances by,
 * starting at its left edge, so an icon centered by its cell sits right of
 * center by up to a fifth of its size; each glyph's outline box and advance
 * are read from the font file itself (TrueType: cmap, loca, glyf, hmtx).
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { translate } from "proscenium";
import logoPath from "../assets/logo.svg?url";

/** JetBrains Mono's advance: every character is this fraction of the font size wide. */
export const advance = 0.6;

/**
 * Where the top of a line of text SIZE pixels tall goes in a strip HEIGHT tall,
 * so that the middle of its capitals and digits, which is also the middle of
 * the font's icons, is the middle of the strip to the device pixel. Centering
 * the line's box instead leaves text up to a pixel off, differently at each
 * size: Pango sets the baseline on a whole device pixel (the ascent, 1.02 em in
 * JetBrains Mono, rounded), and the ink's middle is 0.3625 em above it.
 */
export function inkTop(height: number, size: number, scale: number): number {
  const baseline = Math.round(1.02 * size * scale);
  return Math.round((height * scale) / 2 - (baseline - 0.3625 * size * scale)) / scale;
}

/**
 * A place from the top (and SHIFT sideways) as layout and transform: layout
 * keeps whole pixels, so the device pixels between them are moved by transform.
 */
export function placed(top: number, shift = 0) {
  return { marginTop: Math.floor(top), transform: translate(shift, top - Math.floor(top)) };
}

interface FontTables {
  data: Buffer;
  unitsPerEm: number;
  longLoca: boolean;
  hMetrics: number;
  /** Offsets of the tables used. */
  loca: number;
  glyf: number;
  hmtx: number;
  /** Start offsets of the cmap's segmented-coverage groups: [first, last, glyph] code points. */
  groups: [number, number, number][];
}

function readFont(path: string): FontTables | null {
  try {
    const data = readFileSync(path);
    const tables = new Map<string, number>();
    for (let index = 0; index < data.readUInt16BE(4); index++) {
      const record = 12 + index * 16;
      tables.set(data.toString("latin1", record, record + 4), data.readUInt32BE(record + 8));
    }
    const [head, hhea, cmap] = [tables.get("head"), tables.get("hhea"), tables.get("cmap")];
    const [loca, glyf, hmtx] = [tables.get("loca"), tables.get("glyf"), tables.get("hmtx")];
    if ([head, hhea, cmap, loca, glyf, hmtx].some((offset) => offset === undefined)) return null;
    // The icons live beyond the basic plane, which only a format 12 subtable maps.
    const groups: [number, number, number][] = [];
    for (let index = 0; index < data.readUInt16BE(cmap! + 2); index++) {
      const subtable = cmap! + data.readUInt32BE(cmap! + 4 + index * 8 + 4);
      if (data.readUInt16BE(subtable) !== 12) continue;
      for (let group = 0; group < data.readUInt32BE(subtable + 12); group++) {
        const at = subtable + 16 + group * 12;
        groups.push([data.readUInt32BE(at), data.readUInt32BE(at + 4), data.readUInt32BE(at + 8)]);
      }
      break;
    }
    return {
      data,
      unitsPerEm: data.readUInt16BE(head! + 18),
      longLoca: data.readInt16BE(head! + 50) === 1,
      hMetrics: data.readUInt16BE(hhea! + 34),
      loca: loca!,
      glyf: glyf!,
      hmtx: hmtx!,
      groups,
    };
  } catch {
    return null;
  }
}

/** The font the shell's icons come from, as scripts/fetch-omarchy installs it; null without it. */
const font = readFont(join(dirname(logoPath), "fonts", "JetBrainsMonoNerdFont-Regular.ttf"));

/** A glyph's ink sideways, in ems. */
interface Ink {
  /** From the middle of its cell to the middle of its ink; negative when the ink sits right of it. */
  shift: number;
  width: number;
}

const inks = new Map<string, Ink>();

function ink(character: string): Ink {
  const known = inks.get(character);
  if (known) return known;
  // A glyph the font does not have is taken as filling its cell; so is every glyph without the font.
  let measured: Ink = { shift: 0, width: advance };
  const code = character.codePointAt(0);
  const group = font && code !== undefined ? font.groups.find(([first, last]) => code >= first && code <= last) : undefined;
  if (font && group && code !== undefined) {
    const { data } = font;
    const glyph = group[2] + code - group[0];
    const offset = (index: number) =>
      font.longLoca ? data.readUInt32BE(font.loca + index * 4) : data.readUInt16BE(font.loca + index * 2) * 2;
    // A glyph with no outline (a space) has no box to center.
    if (offset(glyph + 1) > offset(glyph)) {
      const box = font.glyf + offset(glyph);
      const cell = data.readUInt16BE(font.hmtx + Math.min(glyph, font.hMetrics - 1) * 4);
      const [left, right] = [data.readInt16BE(box + 2), data.readInt16BE(box + 6)];
      measured = { shift: (cell / 2 - (left + right) / 2) / font.unitsPerEm, width: (right - left) / font.unitsPerEm };
    }
  }
  inks.set(character, measured);
  return measured;
}

/**
 * How far the middle of CHARACTER's ink is from the middle of its cell, in ems;
 * negative when the ink sits right of it.
 */
export function inkShift(character: string): number {
  return ink(character).shift;
}

/** How wide CHARACTER is drawn, in ems. */
export function inkWidth(character: string): number {
  return ink(character).width;
}
