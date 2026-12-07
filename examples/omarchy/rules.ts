/**
 * Omarchy's window rules, from /usr/share/omarchy/default/hypr/apps/*.lua and
 * windows.lua: which windows float, at what size and where, which are pinned,
 * see-through, or keep focus from following the mouse. As in Hyprland, a
 * class or title pattern matches the whole of it, rules tag windows first, and
 * of the rules that match, a later one wins.
 */

import type { WindowInfo } from "proscenium";
import type { WindowRule } from "../meta/worlds.js";
import { config } from "./config.js";
import { floatingAppId } from "./terminal.js";

interface Match {
  class?: string;
  title?: string;
  /** Hyprland's `initial_title`: the title the window first showed. */
  initialTitle?: string;
  /** A tag the window must carry. */
  tag?: string;
}

interface Effects {
  /** "+name" adds a tag, "-name" takes it away. */
  tag?: string;
  float?: boolean;
  tile?: boolean;
  center?: boolean;
  size?: (screen: Screen) => { width: number; height: number };
  /** Where its top left goes on the screen, given its size. */
  move?: (screen: Screen, size: { width: number; height: number }) => { x: number; y: number };
  pin?: boolean;
  /** Focus does not follow the mouse into it. */
  noFollowMouse?: boolean;
  /** Drawn without a border. */
  noBorder?: boolean;
  /** Its corners' radius. */
  rounding?: number;
  /** Omarchy's see-through windows: 0.985 focused, 0.96 not (helpers.lua `o.transparent_window`). */
  transparent?: boolean;
  /** Hyprland's `scroll_touchpad`: its touchpad scrolling, times this. */
  scrollTouchpad?: number;
}

interface Screen {
  width: number;
  height: number;
}

type Entry = Match & Effects;

const fixed = (width: number, height: number) => () => ({ width, height });
const chromium = "((google-)?[cC]hrom(e|ium)|[bB]rave-(browser|origin)|[mM]icrosoft-edge|Vivaldi-stable|helium)";
const localsend = "(org\\.localsend\\.)?localsend(_app)?";

const table: Entry[] = [
  // apps/1password.lua, bitwarden.lua
  { class: "^(1[pP]assword|com\\.onepassword\\.OnePassword)$", tag: "+floating-window" },
  { class: "^([bB]itwarden)$", tag: "+floating-window" },
  { class: ".*nngceckbapebfimnlniiiahkandclblb.*", float: true, center: true },
  // apps/browser.lua
  { class: chromium, tag: "+chromium-based-browser" },
  { class: "([fF]irefox|zen|librewolf)", tag: "+firefox-based-browser" },
  { class: "(^.+-youtube\\.com__.*$|^.+-www\\.bilibili\\.com__.*$|^.+-www\\.netflix\\.com__.*$|^.+-app\\.zoom\\.us__wc_home.*$)", tag: "-chromium-based-browser" },
  // apps/captive-portal.lua
  { class: "^chrome-ping\\.omacom\\.io__.*$", tag: "-chromium-based-browser" },
  { class: "^chrome-ping\\.omacom\\.io__.*$", float: true, center: true, size: fixed(900, 760) },
  // apps/davinci-resolve.lua
  { class: ".*[Rr]esolve.*", float: true, noFollowMouse: true },
  // apps/hermes.lua
  { class: "^Hermes$", title: "^Hermes HUD$", float: true, noBorder: true },
  // apps/inkscape.lua
  { class: "^org\\.inkscape\\.Inkscape$", title: "^Select file to (import|open|save to|save a copy to)$", tag: "+floating-window" },
  // apps/jetbrains.lua
  { class: "^(jetbrains-.*)$", noFollowMouse: true },
  // apps/localsend.lua
  { class: "Share", float: true, center: true },
  { class: localsend, float: true, center: true, size: fixed(1100, 700), transparent: true },
  // apps/pip.lua
  { title: "(Picture.?in.?[Pp]icture)", tag: "+pip" },
  // apps/steam.lua
  { class: "steam", float: true },
  { class: "steam", title: "^Steam$", tile: true },
  { class: "steam", title: "Friends List", size: fixed(460, 800) },
  { class: "^steam_app_\\d+$", float: true },
  // apps/system.lua
  {
    class: "(org.omarchy.btop|org.omarchy.terminal|org.omarchy.bash|org.codeberg.dnkl.foot|org.gnome.NautilusPreviewer|org.gnome.Papers|Omarchy|About|TUI.float)",
    tag: "+floating-window",
  },
  { class: "xdg-desktop-portal-gtk", tag: "+floating-window" },
  {
    class: "(sublime_text|DesktopEditors|org.gnome.Nautilus)",
    title: "^(Open.*Files?|Open [Ff]older.*|Save.*Files?|Save.*As|Save|All Files|.*wants to (?:open|save).*|[Cc]hoose.*)",
    tag: "+floating-window",
  },
  { class: "org.omarchy.about", float: true, center: true, size: fixed(920, 480) },
  { class: "folio-preview", float: true },
  { class: "folio-chooser", tag: "+floating-window" },
  { class: "omacalc", float: true },
  { class: "omaview", float: true, center: true },
  { tag: "pop", rounding: 8 },
  // Proscenium's own floating terminals (About, a quick command) are Omarchy's floating windows.
  { class: floatingAppId.replaceAll(".", "\\."), tag: "+floating-window" },
  // apps/terminals.lua
  { class: "(Alacritty|kitty|com.mitchellh.ghostty|foot|org\\.codeberg\\.dnkl\\.foot|wezterm|org\\.omarchy\\..*|TUI\\..*)", tag: "+terminal" },
  // apps/webcam-overlay.lua: the 8:9 portrait presets scale from the screen's height.
  ...(
    [
      ["small", 4 / 25, 9 / 50],
      ["medium", 2 / 9, 1 / 4],
      ["large", 3 / 10, 27 / 80],
    ] as const
  ).map(([name, w, h]): Entry => ({
    class: `^WebcamOverlay-${name}$`,
    size: (screen) => ({ width: Math.round(screen.height * w), height: Math.round(screen.height * h) }),
    move: (screen, size) => ({ x: screen.width - size.width - 40, y: screen.height - size.height - 40 }),
  })),
  { class: "^WebcamOverlay-(small|medium|large)$", title: "^WebcamOverlay$", float: true, pin: true },

  // apps/system.lua: the floating-window tag; then apps/browser.lua's tile, and apps/pip.lua's tags.
  { tag: "floating-window", float: true, center: true, size: fixed(875, 600) },
  { tag: "chromium-based-browser", tile: true },
  {
    tag: "pip",
    float: true,
    pin: true,
    size: fixed(600, 338),
    noBorder: true,
    move: (screen, size) => ({ x: screen.width - size.width - 40, y: Math.round(screen.height * 0.04) }),
  },
  {
    tag: "chromium-based-browser",
    title: "^Meet - .+",
    float: true,
    pin: true,
    size: fixed(600, 338),
    noBorder: true,
    move: (screen, size) => ({ x: screen.width - size.width - 40, y: screen.height - size.height - 40 }),
  },

  // windows.lua: terminals and these apps opt in to transparency, and so does a window the hotkey tags.
  { tag: "terminal", transparent: true },
  { class: "(omawrite|1[pP]assword|com\\.onepassword\\.OnePassword|org\\.gnome\\.Nautilus|folio)", transparent: true },
  { tag: "transparent", transparent: true },

  // input.lua: terminals scroll nicely with a touchpad; TUIs under their own app id still carry the terminal's
  // name as their first title, and scroll as it does. foot's own multiplier takes only wheel clicks.
  ...terminalScroll("(Alacritty|kitty)", "(Alacritty|kitty)", 1.5),
  ...terminalScroll("foot", "foot", 1.5),
  ...terminalScroll("com.mitchellh.ghostty", "Ghostty", 0.2),
];

/** input.lua's `terminal_scroll`: the terminal by its class, and TUIs launched from it by their first title. */
function terminalScroll(terminal: string, title: string, factor: number): Entry[] {
  return [
    { class: terminal, scrollTouchpad: factor },
    { class: "(org\\.omarchy\\..*|TUI\\..*)", initialTitle: title, scrollTouchpad: factor },
  ];
}

/** Each window's first title, which Hyprland's `initial_title` matches: kept from the first time its rules are asked. */
const initialTitles = new Map<number, string>();
function initialTitleOf(info: Pick<WindowInfo, "appId" | "title"> & { id?: number }): string {
  if (info.id === undefined) return info.title;
  let title = initialTitles.get(info.id);
  if (title === undefined) {
    title = info.title;
    initialTitles.set(info.id, title);
  }
  return title;
}

/** Drop cached initial titles for windows that are no longer open. */
export function pruneInitialTitles(present: ReadonlySet<number>): void {
  for (const id of initialTitles.keys()) {
    if (!present.has(id)) initialTitles.delete(id);
  }
}

const patterns = new Map<string, RegExp>();
/** Whether PATTERN matches the whole of TEXT, as Hyprland's rules match. */
function matches(pattern: string, text: string): boolean {
  let regex = patterns.get(pattern);
  if (!regex) {
    regex = new RegExp(`^(?:${pattern})$`);
    patterns.set(pattern, regex);
  }
  return regex.test(text);
}

/** What Omarchy's rules give a window: Effects merged, later rules winning, and its tags. */
export interface Resolved extends Omit<Effects, "tag"> {
  tags: string[];
}

/** The rules for INFO, with TAGS it carries besides (from the transparency hotkey, the pop-out). */
export function resolveRules(info: Pick<WindowInfo, "appId" | "title"> & { id?: number }, tags: readonly string[] = []): Resolved {
  const has = new Set(tags);
  const applies = (entry: Entry) =>
    (entry.class === undefined || matches(entry.class, info.appId)) &&
    (entry.title === undefined || matches(entry.title, info.title)) &&
    (entry.initialTitle === undefined || matches(entry.initialTitle, initialTitleOf(info))) &&
    (entry.tag === undefined || entry.tag.startsWith("+") || entry.tag.startsWith("-") || has.has(entry.tag));
  // Tags first, in order, so that a rule on a tag sees every rule that gives or takes it.
  for (const entry of table) {
    if (!entry.tag || !/^[+-]/.test(entry.tag) || !applies(entry)) continue;
    if (entry.tag.startsWith("+")) has.add(entry.tag.slice(1));
    else has.delete(entry.tag.slice(1));
  }
  const resolved: Resolved = { tags: [...has] };
  for (const entry of table) {
    if (!applies(entry)) continue;
    const { tag: _tag, class: _class, title: _title, initialTitle: _initial, ...effects } = entry;
    Object.assign(resolved, effects);
  }
  return resolved;
}

/** Omarchy's rules as the tiling sees them: whether a new window floats, at what size and where, and is pinned. */
export function windowRule(info: WindowInfo): WindowRule | null {
  const rule = resolveRules(info);
  if (!rule.float && !rule.tile && !rule.size && !rule.move && !rule.pin) return null;
  return {
    float: rule.float,
    tile: rule.tile,
    pin: rule.pin,
    size: rule.size,
    at: rule.move ? (size, _area, screen) => rule.move!(screen, size) : undefined,
  };
}

/** How opaque a window is drawn: Omarchy's see-through windows are 0.985 focused and 0.96 not; an `opaque` tag makes any whole. */
export function windowAlpha(info: Pick<WindowInfo, "appId" | "title">, tags: readonly string[], focused: boolean): number {
  if (tags.includes("opaque")) return 1;
  const clear = config.windowOpacity === "omarchy" ? resolveRules(info, tags).transparent : tags.includes("transparent");
  return clear ? (focused ? 0.985 : 0.96) : 1;
}
