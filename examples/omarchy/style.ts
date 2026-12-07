/**
 * What every surface of the shell is drawn with: Omarchy's sizes and type scale
 * (default/themed/shell.toml.tpl), and the colors each surface takes from the
 * theme in effect. Read it with useLook(); nothing here is a color literal.
 */

import { createContext, useContext } from "react";
import { instant, spring, tween, type Motion, type Paint, type Shadow } from "proscenium";
import { config } from "./config.js";
import { advance } from "./system/glyphs.js";
import type { Palette } from "./themes.js";

/** A color with ALPHA (0..1) in place of its own: "#7aa2f7" at 0.25 is "#7aa2f740". */
export function alpha(color: string, value: number): string {
  const hex = color.replace("#", "").slice(0, 6);
  const a = Math.round(Math.max(0, Math.min(1, value)) * 255);
  return `#${hex}${a.toString(16).padStart(2, "0")}`;
}

/** A color AMOUNT (0..1) of the way from A to B. */
export function mix(a: string, b: string, amount: number): string {
  const parse = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** COLOR made darker as Qt's darker(COLOR, FACTOR) does: 1.25 takes a fifth of its light away. */
export function darker(color: string, factor: number): string {
  return mix(color, "#000000", 1 - 1 / factor);
}

/** The relative luminance of a "#rrggbb" color, as WCAG defines it. */
function luminance(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

/** The WCAG contrast ratio of two "#rrggbb" colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** The least contrast a role's ink keeps with the surface under it: captions and labels 4.5, placeholders and what is disabled 3. */
export const legibility = { label: 4.5, quiet: 3 } as const;

/**
 * How much of the theme's background a frosted card keeps over what is behind it, and how far that blurs (shaders.ts
 * `frosted`, which every card uses). The bar's glass keeps less (Bar.tsx): it is a strip over the wallpaper, not a
 * card over windows, and its ink has a shadow of its own to stand on.
 */
export const frost = { tint: 0.8, blur: 22 } as const;

/**
 * The surfaces secondary text sits on in a theme of BACKGROUND: the flat card, and the frosted one over a mid-grey
 * desktop, which is as far as an ordinary wallpaper pulls the card's color.
 */
function surfaces(background: string): string[] {
  return [background, mix("#808080", background, frost.tint)];
}

/**
 * INK, moved toward TOWARD (the text color) only as far as it must go to keep RATIO against every surface a card of
 * BACKGROUND can be: a theme whose quiet colors already read keeps them as they are.
 */
export function legible(ink: string, toward: string, background: string, ratio: number): string {
  // Asked on every render of what uses faint(): remembered, as the answer only changes with the theme.
  const key = `${ink}${toward}${background}${ratio}`;
  const known = legibleCache.get(key);
  if (known !== undefined) return known;
  const under = surfaces(background);
  let found = toward;
  for (let step = 0; step <= 64; step++) {
    const color = mix(ink, toward, step / 64);
    if (under.every((surface) => contrast(color, surface) >= ratio)) {
      found = color;
      break;
    }
  }
  legibleCache.set(key, found);
  return found;
}
const legibleCache = new Map<string, string>();

/**
 * The text color a step quieter, as Omarchy dims its labels with Qt.darker
 * (1.4 a section's title, 1.5 a hint, 2.2 a day outside the month), but
 * toward the theme's background rather than black: on a light theme a darker
 * text would be louder, not quieter. Never quieter than its role can be read:
 * up to 1.6 it is a label (4.5:1 on the card), past that a hint or what is
 * disabled (3:1).
 */
export function faint(look: Look, factor: number): string {
  const { text, background } = look.color;
  const key = `${text}${background}${factor}`;
  const known = faintCache.get(key);
  if (known !== undefined) return known;
  const color = legible(mix(text, background, 1 - 1 / factor), text, background, factor <= 1.6 ? legibility.label : legibility.quiet);
  faintCache.set(key, color);
  return color;
}
const faintCache = new Map<string, string>();

/** Spacing, in pixels at font size 12 (shell.toml [spacing]). */
const spacing = { xxs: 2, xs: 3, sm: 4, md: 6, lg: 8, xl: 10, xxl: 12, xxxl: 14, huge: 18 } as const;
/** Type sizes, in pixels at font size 12 (shell.toml [font]). */
const typeScale = {
  caption: 10,
  small: 11,
  body: 12,
  subtitle: 13,
  title: 14,
  heading: 16,
  display: 24,
  displayLarge: 28,
  iconSmall: 11,
  icon: 14,
  iconLarge: 18,
} as const;
/** Sizes of shared parts, in pixels at font size 12. */
const parts = {
  /** A button, a field, a dropdown. */
  control: 28,
  /** A row of a menu or a popup's list. */
  row: 28,
  rowPadX: 12,
  controlPadX: 10,
  controlGap: 8,
  /** Around a bar popup's content, and around a panel's. */
  popupPad: 14,
  panelPad: 18,
  /** Between top-level sections of a bar popup, and between two-column info pairs. */
  popupSectionGap: 14,
  infoGridGap: 20,
  /** Contextual floating toolbars (capture, paper, grouping). */
  toolbarPad: 8,
  toolbarGap: 6,
  /** A bar popup's usual width. */
  popupWidth: 300,
  // The rest after Omarchy's Commons/Style.qml.
  /** Inside a control, above and below its text; and a text field's. */
  controlPadY: 6,
  inputPadY: 7,
  /** Between rows of a list, and between a label and what it labels. */
  rowGap: 8,
  labelGap: 4,
  /** Compact popup/center rows and two-line detail rows. */
  rowCompact: 28,
  rowDetail: 40,
  /** A row of the menu, the clipboard and the key list; the menu's search line. */
  menuRow: 50,
  menuHeader: 34,
  /** A menu row's icon slot and how far in from the row's edge it sits; the menu's edge. */
  menuIconSlot: 36,
  menuIconInset: 8,
  menuBorder: 2,
  /** A bar panel's (audio, Bluetooth, network, power) and the clock's width. */
  panelWidth: 380,
  clockPanelWidth: 560,
  /** The room a panel header's display-size icon takes before its title. */
  heroIconSlot: 28,
  /** An on/off switch: its track and the knob that slides in it. */
  toggleWidth: 42,
  toggleHeight: 22,
  toggleKnob: 16,
  /** A slider: the height it takes, its track, its round knob. */
  sliderHeight: 22,
  sliderTrack: 4,
  sliderKnob: 14,
  /**
   * The bar: from the screen's sides to its first and last items, an icon's slot, an indicator's, a workspace's. An
   * indicator's slot is an icon's, so the icons left of the clock and right of it stand to one rhythm.
   */
  barEdge: 8,
  barSlot: 27,
  barIndicatorSlot: 27,
  barWorkspace: 20,
  /** A bar icon's ink: its larger side, and the square it is centered in. */
  barIcon: 12,
  barIconCanvas: 16,
  /** A tooltip: inside it across and down, and from what it tells of. */
  tooltipPadX: 10,
  tooltipPadY: 7,
  tooltipGap: 6,
  /**
   * How far every card that hangs off an edge keeps from it: a bar panel from the bar and the screen's side,
   * notifications, the control centre, the capture card and toolbar. At 10 a card's 2-pixel edge lands on a
   * window's border rather than drawing a second line beside it.
   */
  edgeMargin: 10,
} as const;

/**
 * Icon sizes, in pixels at font size 12, for `<Glyph size>`: the scale every icon is on. 12 beside small text and on
 * the bar, 14 in a row or a button, 18 in a keyboard overlay's row or a panel's header, 24 a hero or an empty state.
 */
export const iconSize = { small: 12, body: 14, large: 18, hero: 24 } as const;

/** Wayland Linux evdev mouse button codes shared across pointer handlers. */
export const mouseButton = { left: 272, right: 273, middle: 274 } as const;

/** Unscaled border widths drawn by Card and bar status chips. */
export const cardBorderSize = { card: 2, tooltip: 1, barChip: 1 } as const;

/** Codepoint-safe width estimate for monospace shell text at font SIZE. */
export function measureMonospace(text: string, size: number): number {
  return Math.ceil([...text].length * size * advance);
}

type Scaled<T> = { readonly [K in keyof T]: number };

export interface Look {
  palette: Palette;
  /** Whether a finger drives the shell: a phone or tablet is watching. Everything is larger. */
  touch: boolean;
  /** Output device pixel scale for snapping glyphs and strokes to device pixels. */
  scale: number;
  /** Pixels for a length given at font size 12. */
  px: (length: number) => number;
  space: Scaled<typeof spacing>;
  type: Scaled<typeof typeScale>;
  size: Scaled<typeof parts> & { readonly cardBorder: number; readonly barChipBorder: number };
  font: string;
  /** Corner radius of windows and panels. */
  radius: number;
  barHeight: number;
  /** Whether floating surfaces are frosted glass (config.glass), or Omarchy's flat opaque cards. */
  glass: boolean;
  /** Whether motion is off (config.reducedMotion): every motion below is then instant. */
  reduced: boolean;
  /**
   * The soft shadow under what floats (config.depth): a card, and a tooltip,
   * which sits closer. Undefined where there is none.
   */
  elevation: { card: Shadow | undefined; tooltip: Shadow | undefined };
  color: {
    background: string;
    /** Wells and insets: a step darker than the background. */
    sunken: string;
    /** Raised strips, e.g. a header: a step lighter. */
    raised: string;
    text: string;
    /** Headings and values that should stand out. */
    bright: string;
    /** Secondary text, captions, labels, off states: the theme's dark foreground, raised to 4.5:1 on the card where it is fainter. */
    dim: string;
    /** Disabled text and marks: the theme's muted color, raised to 3:1 on the card where it is fainter. */
    faint: string;
    accent: string;
    /** Text and icons on the accent. */
    onAccent: string;
    red: string;
    yellow: string;
    green: string;
    cyan: string;
    blue: string;
    magenta: string;
    orange: string;
    /** The dim layer behind a menu or the launcher: the one scrim, for anything that dims the desktop (with `scrimBlur`). */
    scrim: string;
    /** The one hairline: a divider, a rule between sections, a card's inner line. */
    hairline: string;
    // Roles (the lead's): the accent marks focus, the selection and what is current; values and what is on are in
    // the text's ink; what is urgent is the theme's red.
    /** A value or an on-state: a slider's fill, a progress or level bar, a switch or a tile that is on. */
    value: string;
    /** The focused, selected or current thing: a selected row's text, the current workspace, an armed state. */
    current: string;
    /** What is critical or urgent. */
    urgent: string;
    /** A placeholder, a hint, what is disabled: 3:1 on the card. */
    quiet: string;
    /** Control chrome by state (shell.toml [controls]). */
    fill: string;
    fillHover: string;
    fillSelected: string;
    fillActiveHover: string;
    fillPressed: string;
    line: string;
    lineHover: string;
    /** Progress, slider and meter tracks. */
    track: string;
    /** A hairline between sections (alias of hairline). */
    divider: string;
    /** Window borders. */
    activeBorder: Paint;
    inactiveBorder: Paint;
    /** The edge of bar popups and notifications (the active border), and of menus (the text color). */
    popupBorder: Paint;
    menuBorder: string;
    /**
     * Omarchy's active-border-foreground: the window border where the theme
     * draws one of its own, the text color otherwise. The edge of menus, the
     * launcher and tooltips.
     */
    foregroundBorder: Paint;
    /** Selected text, and a slider's wash: the text color at 35%. */
    selection: string;
    /** What sits on the bar and calls for attention (recording, a limited network): Omarchy's bar.active, the red. */
    barActive: string;
    shadow: string;
  };
  /** Motion: short eased fades for what appears, springs where things are moved, an eased flight for the camera. */
  motion: {
    /** Windows and tiles finding their place: Hyprland's windows, 303 ms on easeOutQuint. */
    window: Motion;
    /** A window fading in as it opens: Hyprland's fadeIn, 138 ms. */
    fade: Motion;
    /** A window fading out as it closes: Hyprland's fadeOut, 117 ms. */
    fadeOut: Motion;
    /** A window's border changing color with focus: Hyprland's border, 431 ms on easeOutQuint. */
    border: Motion;
    /** Popups, menus, the launcher appearing. */
    popup: Motion;
    /** Hover and press. */
    quick: Motion;
    /** Colors changing with the theme. */
    theme: Motion;
    /** The camera flying between workspaces. */
    camera: Motion;
    /** A layout change inside a surface: rows appearing, a highlight sliding. */
    layout: Motion;
    // Omarchy's own, on its ease-out (`easeOut`) unless said otherwise.
    /**
     * A card opening: a bar panel, a popup card, a keyboard overlay, a dialog, and the scrim under it: 180 ms on
     * easeOut. The one card entrance: opacity from 0 and scale from 0.97, the scrim's opacity from 0.
     */
    popupIn: Motion;
    /** And closing: 140 ms on easeExit, opacity and scale in step, the scrim with it, so it never holds up what comes next. */
    popupOut: Motion;
    /** A press giving under the pointer (a button's 0.97, a bar item's 0.9) and coming back: 160 ms. */
    press: Motion;
    /** A control's state: a switch's knob and wash, a row's fill: 120 ms. */
    control: Motion;
    /** A slider's fill and knob following a value set from elsewhere: 140 ms. */
    slider: Motion;
    /** A hover reveal: dimmed bar icons, an indicator coming into view: 140 ms. */
    dim: Motion;
    /** The open-panel mark under a bar item: 120 ms. */
    mark: Motion;
    /** A notification dropping in from above: 250 ms; and leaving, rising: 160 ms. */
    notifyIn: Motion;
    notifyOut: Motion;
    /** A panel's height following its content: 200 ms. */
    resize: Motion;
    /** A bar panel switching to its neighbour, gliding to the new one's place and size: 220 ms. */
    morph: Motion;
    /** The new panel's content fading in over the morph, done before the card lands: 140 ms. */
    contentFade: Motion;
    /** The old panel's content fading out as the morph starts, gone before the new content shows: 80 ms. */
    contentOut: Motion;
    /** A tooltip showing (after its delay) and going: 140 ms in, 100 ms out. */
    tipIn: Motion;
    tipOut: Motion;
    /** Revealed content inside a growing box: non-front-loaded S-curve so words fade in after the frame opens. */
    revealIn: Motion;
    /** Selection highlight gliding between rows. */
    glide: Motion;
    /** Scrollable list row fade / scroll settle. */
    scroll: Motion;
    /** Capture / grouping shutter flash. */
    shutter: Motion;
    /** What Omarchy shows and hides at once. */
    instant: Motion;
  };
}

/**
 * Omarchy's ease-out (Commons/Style.qml `easeOut`, Hyprland's easeOutQuint):
 * it starts at once and settles without a bounce. Everything that appears in
 * answer to the pointer or a key eases on it.
 */
export const easeOut: [number, number, number, number] = [0.23, 1, 0.32, 1];

/** A bar panel switching to its neighbour: the card glides to the new one's place and size (Omarchy's 220 ms morph). */
export const morphMotion = tween(0.22, easeOut);
/** The new panel's content fading in over the morph, done well before the card lands (Omarchy's opacity = morph × 1.6). */
export const contentFade = tween(0.14, easeOut);

/**
 * How what leaves eases: away gently at first and gone without a last-frame drop. An exit on easeOut would lose
 * nine tenths of its opacity in its first third and read as a pop followed by a ghost of the rest.
 */
export const easeExit: [number, number, number, number] = [0.4, 0, 0.6, 1];
/** Smooth non-front-loaded curve for text/content revealed inside an expanding container. */
export const easeReveal: [number, number, number, number] = [0.4, 0, 0.2, 1];

/** MOTION delayed by DELAY seconds; instant motions stay instant. */
export function after(motion: Motion, delay: number): Motion {
  return delay <= 0 || motion.type === "instant" ? motion : { ...motion, delay: (motion.delay ?? 0) + delay };
}

/** Approximate wall duration of MOTION in seconds, used to stagger dependent reveals. */
export function motionSeconds(motion: Motion): number {
  if (motion.type === "instant") return 0;
  if (motion.type === "spring") {
    const settle = motion.stiffness > 0 ? Math.min(0.6, 4 * Math.sqrt(motion.mass / motion.stiffness)) : 0.25;
    return settle + (motion.delay ?? 0);
  }
  return motion.duration + (motion.delay ?? 0);
}

/** Content reveal fade timed to follow a container resizing on BOX-MOTION. */
export function revealAfter(look: Look, boxMotion: Motion, share = 0.42): Motion {
  if (look.reduced) return instant;
  return after(look.motion.revealIn, motionSeconds(boxMotion) * share);
}

/** How far the desktop under the scrim goes out of focus. */
export const scrimBlur = 6;

/** How much of the text color a placeholder or an empty state's line keeps (Omarchy's Style.qml). */
export const placeholderOpacity = 0.58;

/** Eases for what appears and for what travels: out for a short fade, in and out for a flight. */
const easeOutCubic: [number, number, number, number] = [0.33, 1, 0.68, 1];
/**
 * The camera's flight: it leaves at once, peaks a quarter of the way in, and
 * spends the second half settling, so the eye can follow it and the landing
 * is soft. At its fastest it crosses a screen in about 0.21 s of its 0.5; a
 * sharper curve over less time reads as a jolt of panning rather than a move.
 */
const flight: [number, number, number, number] = [0.3, 0, 0.25, 1];
const cameraSeconds = 0.5;

/**
 * The camera's flight at SPEED of its own. The effects of a change play over it, so it keeps their time
 * (config.ts's `effectSpeed`); with motion off it is there at once, whatever the speed.
 */
export function flightAt(look: Look, speed: number): Motion {
  if (look.reduced) return instant;
  return speed === 1 ? look.motion.camera : tween(cameraSeconds / speed, flight);
}

/**
 * Seconds a flight over SCREENS (screen widths and heights, as the crow
 * flies) takes at SPEED: a quarter longer for each doubling past one, so two
 * screens over, or one across and one down, still read as one calm move
 * rather than a dash.
 */
export function flightSeconds(screens: number, speed: number): number {
  return (cameraSeconds * (1 + 0.25 * Math.log2(Math.max(screens, 1)))) / speed;
}

/** Where a cubic-bezier ease with its ends at (0, 0) and (1, 1) is at PROGRESS. */
export function bezierAt([x1, y1, x2, y2]: readonly [number, number, number, number], progress: number): number {
  const at = (a: number, b: number, t: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 32; step++) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < progress) low = middle;
    else high = middle;
  }
  return at(y1, y2, (low + high) / 2);
}

/** Where the camera's flight is at PROGRESS of its time, from 0 to 1. */
export function flightEase(progress: number): number {
  return bezierAt(flight, progress);
}

/** The flight over SECONDS, from rest. */
export function flightMotion(seconds: number): Motion {
  return tween(seconds, flight);
}

/**
 * How fast a flight that takes over from one still under way closes in, for one that would take SECONDS
 * from rest: a critically damped spring of this natural frequency, which the compositor starts at the
 * speed the camera has on each axis, so a turn mid-flight bends the way rather than stopping it dead.
 * From rest it is within half a percent of its way in SECONDS.
 */
export function turnRate(seconds: number): number {
  return 7.4 / seconds;
}

/** The spring of turnRate's RATE, critically damped. */
export function turnMotion(rate: number): Motion {
  return spring({ stiffness: rate * rate, damping: 2 * rate, mass: 1 });
}

/** Seconds a theme takes to change: the desk's fade, and the crossfade of what recolors itself. */
export const themeFade = 0.28;

/**
 * The look of PALETTE, made once per theme: stepping through the theme picker comes back to the same themes, and
 * every derived color (the legible inks above all) is then already worked out.
 */
export function makeLook(palette: Palette, touch: boolean, deviceScale = 1): Look {
  let made = looks.get(config);
  if (!made) looks.set(config, (made = new Map()));
  const key = `${palette.id}:${deviceScale}${touch ? " touch" : ""}`;
  const known = made.get(key);
  if (known && known.palette === palette) return known;
  const look = lookOf(palette, touch, deviceScale);
  made.set(key, look);
  return look;
}
const looks = new WeakMap<object, Map<string, Look>>();

function lookOf(palette: Palette, touch: boolean, deviceScale: number): Look {
  const scale = (config.fontSize / 12) * (touch ? 1.35 : 1);
  const px = (length: number) => Math.round(length * scale);
  const scaled = <T extends Record<string, number>>(values: T) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, px(value)])) as Scaled<T>;
  const p = palette;
  const dark = p.mode === "dark";
  const hairline = alpha(p.foreground, 0.12);
  const bright = contrast(p.brightForeground, p.background) >= contrast(p.foreground, p.background) ? p.brightForeground : p.foreground;
  return {
    palette,
    touch,
    scale: deviceScale,
    px,
    space: scaled(spacing),
    type: scaled(typeScale),
    size: { ...scaled(parts), cardBorder: cardBorderSize.card, barChipBorder: cardBorderSize.barChip },
    font: config.font,
    radius: config.rounding,
    barHeight: px(config.barHeight) + (touch ? 6 : 0),
    color: {
      background: p.background,
      sunken: p.darkBackground,
      raised: p.lighterBackground,
      text: p.foreground,
      bright,
      dim: legible(p.darkForeground, p.foreground, p.background, legibility.label),
      faint: legible(p.muted, p.foreground, p.background, legibility.quiet),
      accent: p.accent,
      onAccent: p.background,
      red: p.red,
      yellow: p.yellow,
      green: p.green,
      cyan: p.cyan,
      blue: p.blue,
      magenta: p.magenta,
      orange: p.orange,
      scrim: alpha(p.background, 0.5),
      hairline,
      value: p.foreground,
      current: p.accent,
      urgent: p.red,
      quiet: legible(mix(p.foreground, p.background, 1 - placeholderOpacity), p.foreground, p.background, legibility.quiet),
      fill: alpha(p.foreground, 0.04),
      fillHover: alpha(p.foreground, 0.08),
      fillSelected: alpha(p.foreground, 0.18),
      fillActiveHover: alpha(p.foreground, 0.24),
      fillPressed: alpha(p.foreground, 0.28),
      line: alpha(p.foreground, 0.22),
      lineHover: alpha(p.foreground, 0.42),
      track: alpha(p.foreground, 0.16),
      divider: hairline,
      activeBorder: p.activeBorder ?? p.accent,
      inactiveBorder: p.inactiveBorder ?? alpha(p.foreground, dark ? 0.28 : 0.22),
      popupBorder: (p.windowBordersOnly ? undefined : p.activeBorder) ?? p.accent,
      menuBorder: p.foreground,
      foregroundBorder: (p.windowBordersOnly ? undefined : p.activeBorder) ?? p.foreground,
      selection: alpha(p.foreground, 0.35),
      barActive: p.red,
      shadow: dark ? "#00000066" : "#00000026",
    },
    glass: config.glass,
    reduced: config.reducedMotion,
    elevation: elevation(dark),
    motion: still(config.reducedMotion, {
      window: tween(0.303, easeOut),
      fade: tween(0.138, [0.5, 0.5, 0.75, 1]),
      fadeOut: tween(0.117, [0.5, 0.5, 0.75, 1]),
      border: tween(0.431, easeOut),
      popup: tween(0.18, easeOut),
      quick: tween(0.12, easeOutCubic),
      theme: tween(themeFade, easeOutCubic),
      camera: tween(cameraSeconds, flight),
      layout: spring({ duration: 0.3, bounce: 0 }),
      popupIn: tween(0.18, easeOut),
      popupOut: tween(0.14, easeExit),
      press: tween(0.16, easeOut),
      control: tween(0.12, easeOutCubic),
      slider: tween(0.14, easeOutCubic),
      dim: tween(0.14, easeOutCubic),
      mark: tween(0.12, easeOutCubic),
      notifyIn: tween(0.25, easeOut),
      notifyOut: tween(0.16, easeExit),
      resize: tween(0.2, easeOut),
      morph: morphMotion,
      contentFade,
      contentOut: tween(0.08, easeExit),
      tipIn: tween(0.14, easeOut),
      tipOut: tween(0.1, easeExit),
      revealIn: tween(0.14, easeReveal),
      glide: tween(0.14, easeOut),
      scroll: tween(0.2, easeOut),
      shutter: tween(0.18, easeOut),
      instant,
    }),
  };
}

/** MOTION as it is, or with every entry instant where motion is off. */
function still<T extends Record<string, Motion>>(off: boolean, motion: T): T {
  return off ? (Object.fromEntries(Object.keys(motion).map((key) => [key, instant])) as T) : motion;
}

/**
 * The shadows under floating surfaces: one soft, low shadow, with the SDK's own
 * tighter contact shadow under it, rather than a large dark halo. A light theme
 * needs far less of it to read as the same height. None with config.depth off,
 * as on Omarchy, whose surfaces lie flat.
 */
function elevation(dark: boolean): Look["elevation"] {
  if (!config.depth) return { card: undefined, tooltip: undefined };
  return {
    card: { color: dark ? "#0000004d" : "#0000001c", blur: 28, y: 10 },
    tooltip: { color: dark ? "#00000040" : "#00000017", blur: 10, y: 3 },
  };
}

export const LookContext = createContext<Look | null>(null);

/** The look in effect: the theme's colors and the sizes to draw with. */
export function useLook(): Look {
  const look = useContext(LookContext);
  if (!look) throw new Error("useLook must be used inside <Session>.");
  return look;
}
