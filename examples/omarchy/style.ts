/**
 * What every surface of the shell is drawn with: Omarchy's sizes and type scale
 * (default/themed/shell.toml.tpl), and the colors each surface takes from the
 * theme in effect. Read it with useLook(); nothing here is a color literal.
 */

import { createContext, useContext } from "react";
import { spring, tween, type Motion, type Paint } from "proscenium";
import { config } from "./config.js";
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
  panelGap: 14,
  /** A bar popup's usual width. */
  popupWidth: 300,
} as const;

type Scaled<T> = { readonly [K in keyof T]: number };

export interface Look {
  palette: Palette;
  /** Whether a finger drives the shell: a phone or tablet is watching. Everything is larger. */
  touch: boolean;
  /** Pixels for a length given at font size 12. */
  px: (length: number) => number;
  space: Scaled<typeof spacing>;
  type: Scaled<typeof typeScale>;
  size: Scaled<typeof parts>;
  font: string;
  /** Corner radius of windows and panels. */
  radius: number;
  barHeight: number;
  color: {
    background: string;
    /** Wells and insets: a step darker than the background. */
    sunken: string;
    /** Raised strips, e.g. a header: a step lighter. */
    raised: string;
    text: string;
    /** Headings and values that should stand out. */
    bright: string;
    /** Secondary text, hints, off states. */
    dim: string;
    /** Hairlines and disabled text. */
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
    /** The dim layer behind a menu or the launcher. */
    scrim: string;
    /** Control chrome by state (shell.toml [controls]). */
    fill: string;
    fillHover: string;
    fillSelected: string;
    fillPressed: string;
    line: string;
    lineHover: string;
    /** A hairline between sections. */
    divider: string;
    /** Window borders. */
    activeBorder: Paint;
    inactiveBorder: Paint;
    /** The edge of bar popups and notifications (the active border), and of menus (the text color). */
    popupBorder: Paint;
    menuBorder: string;
    shadow: string;
  };
  /** Motion: short eased fades for what appears, springs where things are moved, an eased flight for the camera. */
  motion: {
    /** Windows and tiles finding their place. */
    window: Motion;
    /** A window fading in as it opens and out as it closes: Hyprland's fadeIn and fadeOut. */
    fade: Motion;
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
  };
}

/** Eases for what appears and for what travels: out for a short fade, in and out for a flight. */
const easeOutCubic: [number, number, number, number] = [0.33, 1, 0.68, 1];
const flight: [number, number, number, number] = [0.3, 0, 0.1, 1];
const cameraSeconds = 0.46;

/** The camera's flight at SPEED of its own. The effects of a change play over it, so it keeps their time (config.ts's `effectSpeed`). */
export function flightAt(look: Look, speed: number): Motion {
  return speed === 1 ? look.motion.camera : tween(cameraSeconds / speed, flight);
}

/** Seconds a theme takes to change: the desk's fade, and the crossfade of what recolors itself. */
export const themeFade = 0.28;

export function makeLook(palette: Palette, touch: boolean): Look {
  const scale = (config.fontSize / 12) * (touch ? 1.35 : 1);
  const px = (length: number) => Math.round(length * scale);
  const scaled = <T extends Record<string, number>>(values: T) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, px(value)])) as Scaled<T>;
  const p = palette;
  const dark = p.mode === "dark";
  return {
    palette,
    touch,
    px,
    space: scaled(spacing),
    type: scaled(typeScale),
    size: scaled(parts),
    font: config.font,
    radius: config.rounding,
    barHeight: px(config.barHeight) + (touch ? 6 : 0),
    color: {
      background: p.background,
      sunken: p.darkBackground,
      raised: p.lighterBackground,
      text: p.foreground,
      bright: p.brightForeground,
      dim: p.darkForeground,
      faint: p.muted,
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
      fill: alpha(p.foreground, 0.04),
      fillHover: alpha(p.foreground, 0.08),
      fillSelected: alpha(p.foreground, 0.18),
      fillPressed: alpha(p.foreground, 0.22),
      line: alpha(p.foreground, 0.4),
      lineHover: alpha(p.foreground, 0.25),
      divider: alpha(p.foreground, 0.12),
      activeBorder: p.activeBorder ?? p.accent,
      inactiveBorder: p.inactiveBorder ?? "#595959aa",
      popupBorder: p.activeBorder ?? p.accent,
      menuBorder: p.foreground,
      shadow: dark ? "#00000066" : "#00000026",
    },
    motion: {
      window: spring({ duration: 0.36, bounce: 0.1 }),
      fade: tween(0.16, [0.5, 0.5, 0.75, 1]),
      popup: tween(0.18, easeOutCubic),
      quick: tween(0.12, "ease-out"),
      theme: tween(themeFade, easeOutCubic),
      camera: tween(cameraSeconds, flight),
      layout: spring({ duration: 0.3, bounce: 0 }),
    },
  };
}

export const LookContext = createContext<Look | null>(null);

/** The look in effect: the theme's colors and the sizes to draw with. */
export function useLook(): Look {
  const look = useContext(LookContext);
  if (!look) throw new Error("useLook must be used inside <Session>.");
  return look;
}
