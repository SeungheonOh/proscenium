/**
 * Where the shell font's ink is, for what has to sit exactly: text and icons
 * centered on a line to the device pixel, and icons centered on what is seen
 * of them. Nerd Font icons are drawn wider than the cell the font advances by,
 * starting at its left edge, so an icon centered by its cell sits right of
 * center by up to a fifth of its size; each glyph's outline box and advance
 * are read from the font file itself (TrueType: cmap, loca, glyf, hmtx).
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
  return Math.round((height * scale) / 2 - (baseline - mathAxis * size * scale)) / scale;
}

/** The middle of the font's capitals and digits, in ems above the baseline: where a mark beside text centres its ink. */
export const mathAxis = 0.3625;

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
  /** The line's ascent, as the horizontal header gives it, in font units. */
  ascender: number;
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
    // The icons live beyond the basic plane, which only a format 12 subtable maps; a font of a few
    // glyphs (Omarchy's mark) has only a format 4 one, whose segments are read here as groups of one.
    const groups: [number, number, number][] = [];
    const subtables = Array.from({ length: data.readUInt16BE(cmap! + 2) }, (_, index) => cmap! + data.readUInt32BE(cmap! + 4 + index * 8 + 4));
    const long = subtables.find((subtable) => data.readUInt16BE(subtable) === 12);
    const short = subtables.find((subtable) => data.readUInt16BE(subtable) === 4);
    if (long !== undefined) {
      for (let group = 0; group < data.readUInt32BE(long + 12); group++) {
        const at = long + 16 + group * 12;
        groups.push([data.readUInt32BE(at), data.readUInt32BE(at + 4), data.readUInt32BE(at + 8)]);
      }
    } else if (short !== undefined) {
      const segments = data.readUInt16BE(short + 6) / 2;
      const [ends, starts, deltas, ranges] = [14, 16 + segments * 2, 16 + segments * 4, 16 + segments * 6].map((at) => short + at);
      for (let segment = 0; segment < segments; segment++) {
        const [first, last] = [data.readUInt16BE(starts! + segment * 2), data.readUInt16BE(ends! + segment * 2)];
        const [delta, range] = [data.readInt16BE(deltas! + segment * 2), data.readUInt16BE(ranges! + segment * 2)];
        if (first === 0xffff) continue;
        for (let code = first; code <= last; code++) {
          const glyph = range === 0 ? (code + delta) & 0xffff : data.readUInt16BE(ranges! + segment * 2 + range + (code - first) * 2);
          if (glyph !== 0) groups.push([code, code, range === 0 ? glyph : (glyph + delta) & 0xffff]);
        }
      }
    }
    return {
      data,
      unitsPerEm: data.readUInt16BE(head! + 18),
      ascender: data.readInt16BE(hhea! + 4),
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

/**
 * The file FAMILY is drawn from: FILE among the world's assets as
 * scripts/fetch-omarchy installs it, or else the one fontconfig picks for it,
 * which is what Pango draws with.
 */
function fontFile(file: string, family: string): string | null {
  const asset = join(dirname(logoPath), "fonts", file);
  if (existsSync(asset)) return asset;
  try {
    // fontconfig answers with its default font for a family it lacks: that one says nothing of FAMILY's ink.
    const [found = "", path = ""] = execFileSync("fc-match", ["-f", "%{family}\\n%{file}", family], { encoding: "utf8", timeout: 2000 }).split("\n");
    return found.split(",").includes(family) && path ? path : null;
  } catch {
    return null;
  }
}

function loadFont(file: string, family: string): FontTables | null {
  const path = fontFile(file, family);
  return path ? readFont(path) : null;
}

/** The font the shell's icons come from; null without it. */
const font = loadFont("JetBrainsMonoNerdFont-Regular.ttf", "JetBrainsMono Nerd Font");
/** Omarchy's one-glyph font, its mark. */
const markFont = loadFont("omarchy.ttf", "omarchy");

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

/** A glyph's ink box in ems, from its pen position on the baseline: x rightward, y upward. */
export interface InkBox {
  left: number;
  right: number;
  bottom: number;
  top: number;
  /** How far the pen moves past it. */
  advance: number;
}

const boxes = new Map<string, InkBox | null>();

/** CHARACTER's ink box in TABLES, or null where the font does not have it or there is no font. */
function boxIn(tables: FontTables | null, character: string): InkBox | null {
  const code = character.codePointAt(0);
  const group = tables && code !== undefined ? tables.groups.find(([first, last]) => code >= first && code <= last) : undefined;
  if (!tables || !group || code === undefined) return null;
  const { data, unitsPerEm } = tables;
  const glyph = group[2] + code - group[0];
  const offset = (index: number) =>
    tables.longLoca ? data.readUInt32BE(tables.loca + index * 4) : data.readUInt16BE(tables.loca + index * 2) * 2;
  if (offset(glyph + 1) <= offset(glyph)) return null;
  const box = tables.glyf + offset(glyph);
  const em = (units: number) => units / unitsPerEm;
  return {
    left: em(data.readInt16BE(box + 2)),
    bottom: em(data.readInt16BE(box + 4)),
    right: em(data.readInt16BE(box + 6)),
    top: em(data.readInt16BE(box + 8)),
    advance: em(data.readUInt16BE(tables.hmtx + Math.min(glyph, tables.hMetrics - 1) * 4)),
  };
}

/** The ink box of CHARACTER in the shell's font, or in Omarchy's mark font with MARK; null where unknown. */
export function inkBox(character: string, mark = false): InkBox | null {
  const key = (mark ? "mark:" : "") + character;
  if (!boxes.has(key)) boxes.set(key, boxIn(mark ? markFont : font, character));
  return boxes.get(key)!;
}

/** A glyph fitted to a square: the font size to draw it at and where its text box goes. */
export interface Fitted {
  size: number;
  /** The text box's left and top, from the square's left and the strip's top. */
  x: number;
  y: number;
}

/**
 * CHARACTER drawn as Omarchy's OpticalGlyph draws a bar icon: scaled so the
 * larger side of its ink is INK pixels, and its ink centered at CENTER (from
 * the left) in a strip HEIGHT tall, rather than its cell. Every icon then
 * reads as the same size and sits on the same middle, however its designer
 * drew it in its em square. The ink's left edge lands on a whole device pixel,
 * so upright strokes stay crisp, and so does the baseline, as Pango has it;
 * the font hints its rows. MARK draws from Omarchy's mark font.
 */
export function fitGlyph(character: string, ink: number, center: number, height: number, scale: number, mark = false): Fitted {
  const box = inkBox(character, mark);
  // Without the font: the cell, at the ink's size, centered by its advance.
  if (!box) {
    const size = ink;
    return { size, x: Math.round((center - (advance * size) / 2) * scale) / scale, y: inkTop(height, size, scale) };
  }
  const tables = mark ? markFont : font;
  const width = box.right - box.left;
  const tall = box.top - box.bottom;
  const size = ink / Math.max(width, tall, 0.01);
  const left = Math.round((center - (width * size) / 2) * scale) / scale;
  // Pango puts the baseline the font's ascent below the box's top, on a whole device pixel.
  const ascent = Math.round(((tables ? tables.ascender / tables.unitsPerEm : 1.02) * size) * scale) / scale;
  const baseline = Math.round((height / 2 + ((box.top + box.bottom) / 2) * size) * scale) / scale;
  return { size, x: left - box.left * size, y: baseline - ascent };
}
