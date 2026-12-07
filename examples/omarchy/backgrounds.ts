/**
 * Backgrounds: every theme's pictures, as Omarchy keeps them, and the change
 * from one to the next.
 *
 * A theme's backgrounds are the user's own, in ~/.config/omarchy/backgrounds/
 * THEME/, then the theme's, in the order Omarchy offers them (by name: they are
 * numbered). The theme's are read where Omarchy installed them (its themes in
 * /usr/share/omarchy/themes, from the omarchy-themes-backgrounds package, with
 * a theme of the user's own in ~/.config/omarchy/themes over them), and only
 * without Omarchy from what scripts/fetch-omarchy fetched into
 * assets/backgrounds/THEME/. Nothing is copied: the pictures are read in place.
 * Videos, which Omarchy also plays, are left out.
 *
 * The session remembers the one chosen for each theme (session.tsx), so a
 * theme comes back with the picture it was left with. `nextBackground` steps
 * through them, as Omarchy's `omarchy-theme-bg-next` does.
 *
 * A change of picture is Omarchy's: the new one opens over the old from a
 * slanted line through the middle of the screen out to both sides (`wipe`),
 * on every workspace at once. It waits until the new picture is read, so it
 * never opens on nothing, and the old one stays whole under it until it is
 * covered: no frame shows the bare background, nor the old picture again.
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { filterShader, tween } from "proscenium";
import logoPath from "./assets/logo.svg?url";
import { currentSurface, type SessionValue } from "./session.js";

/** What a background can be, of what Omarchy takes: the pictures. */
const pictures = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"]);

const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
/** Where Omarchy is (its themes), and where its packaged themes' pictures are installed: Omarchy's own names for both. */
const omarchyPath = process.env.OMARCHY_PATH || "/usr/share/omarchy";
const packagedThemes = process.env.OMARCHY_PACKAGED_THEMES_PATH || "/usr/share/omarchy/themes";
/** What scripts/fetch-omarchy fetched, for a machine without Omarchy. */
const fetched = join(dirname(logoPath), "backgrounds");

/** The pictures directly in DIRECTORY, by name. */
function picturesIn(directory: string): Map<string, string> {
  const found = new Map<string, string>();
  try {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      // A link to a picture counts, as `find -L` counts it.
      if ((entry.isFile() || entry.isSymbolicLink()) && pictures.has(extname(entry.name).toLowerCase())) found.set(entry.name, join(directory, entry.name));
    }
  } catch {
    // No such directory: none from there.
  }
  return found;
}

/** Names in the order `sort` gives them under Omarchy. */
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The pictures of THEME itself: Omarchy's installed copy with the user's theme over it, else the fetched ones. */
function themePictures(theme: string): string[] {
  const merged = new Map<string, string>();
  for (const directory of [join(omarchyPath, "themes", theme, "backgrounds"), join(packagedThemes, theme, "backgrounds"), join(configHome, "omarchy", "themes", theme, "backgrounds")]) {
    for (const [name, path] of picturesIn(directory)) merged.set(name, path);
  }
  if (merged.size === 0) for (const [name, path] of picturesIn(join(fetched, theme))) merged.set(name, path);
  // An older fetch kept one picture a theme, beside the others.
  if (merged.size === 0) {
    for (const suffix of [".webp", ".jpg", ".png"]) {
      const path = join(fetched, theme + suffix);
      if (existsSync(path)) return [path];
    }
  }
  return [...merged.keys()].sort(byName).map((name) => merged.get(name)!);
}

/** How long a theme's list is trusted before its directories are read again, in milliseconds. */
const listFresh = 2000;
const lists = new Map<string, { at: number; list: readonly string[] }>();

/** THEME's backgrounds, in the order Omarchy offers them: the user's own first. Empty for a theme with none. */
export function backgroundsOf(theme: string): readonly string[] {
  const known = lists.get(theme);
  const now = Date.now();
  if (known && now - known.at < listFresh) return known.list;
  const own = picturesIn(join(configHome, "omarchy", "backgrounds", theme));
  const list = [...[...own.keys()].sort(byName).map((name) => own.get(name)!), ...themePictures(theme)];
  // The same list as before is the same array, so what is drawn from it does not change.
  const same = known && known.list.length === list.length && known.list.every((path, index) => path === list[index]);
  const kept = same ? known.list : list;
  lists.set(theme, { at: now, list: kept });
  return kept;
}

/** The background THEME shows: the one chosen for it while that is still there, else its first. Null for a theme with none. */
export function backgroundOf(theme: string, chosen: Readonly<Record<string, string>>): string | null {
  const list = backgroundsOf(theme);
  const mine = chosen[theme];
  return mine && list.includes(mine) ? mine : (list[0] ?? null);
}

/** The background STEP along from the one shown, around the theme's list. */
export function backgroundAfter(theme: string, shown: string | null, step = 1): string | null {
  const list = backgroundsOf(theme);
  if (list.length === 0) return null;
  const at = shown ? list.indexOf(shown) : -1;
  // From one that is not in the list, cycling starts at the first, as Omarchy's does.
  if (at < 0) return list[0]!;
  return list[(((at + step) % list.length) + list.length) % list.length]!;
}

/** Shows PATH as the theme's background, and keeps it as the theme's choice. */
export function setBackground(session: SessionValue, path: string): void {
  session.setBackground(path);
}

/** The theme's next background (STEP -1: the one before), as Super+Ctrl+Space under Omarchy 3 and `omarchy-theme-bg-next`. */
export function nextBackground(session: SessionValue, step = 1): void {
  const next = backgroundAfter(session.theme.id, session.background, step);
  if (!next) {
    session.notify({ icon: "image", title: "No backgrounds for this theme" });
    return;
  }
  if (next !== session.background) session.setBackground(next);
}

/**
 * Omarchy's background picker (Super+Ctrl+Space, a double press on the desktop,
 * Appearance › Background): the launcher's list of the theme's backgrounds.
 * Again, it goes. A theme with none says so, as nextBackground does.
 */
export function pickBackground(session: SessionValue): void {
  const surface = currentSurface();
  if (surface?.kind === "launcher" && surface.mode === "backgrounds") return session.close();
  if (backgroundsOf(session.theme.id).length === 0) return nextBackground(session);
  session.open({ kind: "launcher", mode: "backgrounds" });
}

/** How long the new picture takes to open over the old: Omarchy's 840 ms on its OutCubic. */
export const wipeSeconds = 0.84;
export const wipeMotion = tween(wipeSeconds, [0.33, 1, 0.68, 1]);

/**
 * The new picture opening over the old: of the node's content only what lies
 * within a band about a slanted line through its middle shows. The line leans
 * as Omarchy's does (−0.18: across 0.18 of the height from its top to its
 * bottom), and the band is as wide as `closed` leaves it: nothing at 1, the
 * whole node at 0, where it is skipped. Its edges are a pixel and a half soft,
 * as a drawn edge is, so they glide rather than step.
 */
export const wipe = filterShader({
  uniforms: { closed: 1 },
  gate: "closed",
  source: `
const float slant = -0.18;
vec4 filter(vec4 color, vec2 position) {
  float reach = size.x * 0.5 + abs(slant) * size.y * 0.5 + 4.0 * pixel;
  float middle = size.x * 0.5 + slant * (position.y - size.y * 0.5);
  float spread = reach * (1.0 - clamp(closed, 0.0, 1.0));
  return color * clamp((spread - abs(position.x - middle)) / (1.5 * pixel), 0.0, 1.0);
}
`,
});

/** A picture in the stack a workspace draws its background from, the last on top. */
export interface Layer {
  src: string;
  /** Whether it has begun to open: once it has, it opens to the end. */
  open: boolean;
  /** Which one it is: the same picture chosen twice is two layers. */
  serial: number;
}

/**
 * The stack every workspace's background is drawn from, shared so that all of
 * them change in the same frame. Kept on the process: a reload of the world
 * finds the pictures as they were.
 */
interface Stack {
  layers: readonly Layer[];
  serial: number;
  listeners: Set<() => void>;
  timers: Map<number, ReturnType<typeof setTimeout>>;
}
const stack = ((globalThis as { omarchyBackgrounds?: Stack }).omarchyBackgrounds ??= {
  layers: [],
  serial: 0,
  listeners: new Set(),
  timers: new Map(),
});

function setLayers(layers: readonly Layer[]) {
  stack.layers = layers;
  for (const listener of stack.listeners) listener();
}

export function subscribeLayers(listener: () => void): () => void {
  stack.listeners.add(listener);
  return () => void stack.listeners.delete(listener);
}

export function currentLayers(): readonly Layer[] {
  return stack.layers;
}

/** The longest a new picture is waited for before it opens all the same, in milliseconds. */
const longestWait = 2500;
/** After it is read, a frame for it to be on the GPU before it moves, in milliseconds. */
const uploadFrame = 34;

/**
 * SRC is the background to show: a layer for it goes on top, closed, if it is
 * not already the top one. Shown from nothing, it is simply there. Null: none.
 */
export function wantBackground(src: string | null): void {
  const top = stack.layers.at(-1);
  if (!src) {
    if (stack.layers.length > 0) setLayers([]);
    return;
  }
  if (top?.src === src) return;
  const serial = ++stack.serial;
  const first = stack.layers.length === 0;
  setLayers([...stack.layers, { src, open: first, serial }]);
  if (!first) stack.timers.set(serial, setTimeout(() => openLayer(serial), longestWait));
}

/** The picture of layer SRC has been read, on some workspace: every workspace's opens together. */
export function backgroundRead(src: string): void {
  for (const layer of stack.layers) {
    if (layer.src !== src || layer.open) continue;
    clearTimeout(stack.timers.get(layer.serial));
    stack.timers.set(
      layer.serial,
      setTimeout(() => openLayer(layer.serial), uploadFrame),
    );
  }
}

/** The picture of SRC could not be read: its layers go, and what was shown stays. */
export function backgroundFailed(src: string): void {
  const kept = stack.layers.filter((layer, index) => layer.src !== src || index === 0);
  if (kept.length !== stack.layers.length) setLayers(kept);
}

function openLayer(serial: number) {
  const layer = stack.layers.find((each) => each.serial === serial);
  if (!layer || layer.open) return;
  setLayers(stack.layers.map((each) => (each.serial === serial ? { ...each, open: true } : each)));
  // Once it has covered everything, what is under it goes: it hides all of it already.
  stack.timers.set(
    serial,
    setTimeout(
      () => {
        stack.timers.delete(serial);
        const at = stack.layers.findIndex((each) => each.serial === serial);
        if (at > 0) setLayers(stack.layers.slice(at));
      },
      wipeSeconds * 1000 + 120,
    ),
  );
}
