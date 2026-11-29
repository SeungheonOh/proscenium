// Themes: the colors, type, sizes, shadows and motion every control is drawn with.
//
// A theme is a plain object. Components build their styles from it once per
// theme with makeStyles, so a theme costs nothing per render; switching theme
// renders what reads it once. Without a ThemeProvider everything uses lightTheme,
// whose values are also exported on their own (`colors`, `type`, …).

import { createContext, createElement, useContext, type ReactNode } from "react";
import type { Color } from "../color.js";
import type { Animation } from "../animation.js";
import type { Border, Shadow, TextProps } from "../props.js";
import type { Motion } from "../motion.js";
import { spring } from "../motion.js";

export interface ThemeColors {
  /** Text and icons at full strength, and the ink surface. */
  ink: Color;
  /** Body text: a little softer than ink. */
  soft: Color;
  /** Secondary text. */
  muted: Color;
  /** Hints, off states and disabled text. */
  faint: Color;
  /** Text and icons on the ink surface. */
  inverse: Color;
  /** Text and icons on the accent. */
  onAccent: Color;
  paper: Color;
  accent: Color;
  /** A lighter accent, where a gradient starts: a slider's fill. */
  accentLight: Color;
  /** A filled accent control under the pointer, and held down. */
  accentHover: Color;
  accentPress: Color;
  /** The accent as a soft tint at rest, under the pointer and held down: tinted controls. */
  accentSoft: Color;
  accentSoftHover: Color;
  accentSoftPress: Color;
  /** Behind a selected control, and the line around it. */
  accentTint: Color;
  accentLine: Color;
  /** The accent with no alpha: what accent lines fade out to without darkening on the way. */
  accentClear: Color;
  /** Keyboard focus ring around focused controls. */
  focusRing: Color;
  /** Selection highlight behind selected text. */
  selection: Color;
  /** Backdrop scrim behind modal dialogs. */
  scrim: Color;
  /** Specular rim highlight on elevated surfaces and filled controls. */
  specular: Color;
  danger: Color;
  /** Under a plain control the pointer is over, and one held down. */
  hover: Color;
  press: Color;
  /** Hairlines: dividers and the edges of cards. */
  line: Color;
  /** An empty slider track. */
  track: Color;
  /** An off switch, and one under the pointer. */
  control: Color;
  controlHover: Color;
  /** Switch knobs and slider thumbs. */
  knob: Color;
  /** The chosen segment's card: raised above its track. */
  raised: Color;
  /** Surfaces: frosted glass, and plain cards for over moving content (glass would re-blur it every frame). */
  glass: Color;
  card: Color;
  cardLine: Color;
  /** No color, for states a fill fades out to. */
  clear: Color;
}

export type TextRole = "body" | "strong" | "caption" | "title";
export type Density = "compact" | "comfortable";

export interface Theme {
  colors: ThemeColors;
  font: string;
  density: Density;
  /**
   * Text styles by role, in pixels; a Label's `variant`. Each role's `lineHeight` puts
   * its lines a whole number of pixels apart, so no line of wrapped text sits between pixels.
   */
  type: Record<TextRole, Pick<TextProps, "font" | "size" | "weight" | "lineHeight">>;
  /** Space between and inside things, in pixels: `label` is a label's distance from its control. */
  space: { xs: number; sm: number; label: number; md: number; lg: number; xl: number };
  /** Corner radii, in pixels; a pill's radius is half its height. */
  radii: { sm: number; md: number; lg: number };
  /** Shadows by how far a surface floats: a pill on content, a card, a floating panel, a knob. */
  shadows: { pill: Shadow; card: Shadow; float: Shadow; knob: Shadow };
  /** Backdrop blur radius in local pixels for `glass` surfaces (`0` for crisp opaque panels). */
  surfaceBlur: number;
  /** The edge of frosted glass. */
  glassBorder: Border;
  /**
   * One-shot springs. Nothing loops, so a still interface costs nothing to show. `layout`
   * moves things a change of content pushes about, and the frames around them, together and
   * without overshoot; `scroll` follows a wheel's notches.
   */
  motion: {
    glide: Motion;
    pop: Motion;
    press: Motion;
    rubber: Motion;
    menu: Motion;
    roll: Motion;
    arrive: Motion;
    slide: Motion;
    layout: Motion;
    scroll: Motion;
  };
  /** The one loop for something under way: typing dots, an active step, work of unknown length. */
  breathe: Animation;
}

const font = "Ubuntu Sans, Noto Sans, sans-serif";

export const lightTheme: Theme = {
  colors: {
    ink: "#17171a",
    soft: "#17171acc",
    muted: "#17171a99",
    faint: "#17171a40",
    inverse: "#ffffff",
    onAccent: "#ffffff",
    paper: "#ecebe6",
    accent: "#2f6fed",
    accentLight: "#5b8cff",
    accentHover: "#2a64d8",
    accentPress: "#2559c2",
    accentSoft: "#2f6fed1f",
    accentSoftHover: "#2f6fed2e",
    accentSoftPress: "#2f6fed40",
    accentTint: "#2f6fed26",
    accentLine: "#2f6fed59",
    accentClear: "#2f6fed00",
    focusRing: "#2f6fed99",
    selection: "#2f6fed38",
    scrim: "#00000040",
    specular: "#ffffff59",
    danger: "#e0443e",
    hover: "#0000000f",
    press: "#0000001c",
    line: "#00000017",
    track: "#17171a17",
    control: "#17171a29",
    controlHover: "#17171a3d",
    knob: "#ffffff",
    raised: "#ffffff",
    glass: "#ffffffd9",
    card: "#ffffffe6",
    cardLine: "#00000018",
    clear: "#00000000",
  },
  font,
  density: "comfortable",
  type: {
    body: { font, size: 13, weight: 400, lineHeight: 18 / 13 },
    strong: { font, size: 13, weight: 600, lineHeight: 18 / 13 },
    caption: { font, size: 12, weight: 500, lineHeight: 16 / 12 },
    title: { font, size: 15, weight: 600, lineHeight: 20 / 15 },
  },
  space: { xs: 2, sm: 4, label: 6, md: 8, lg: 14, xl: 20 },
  radii: { sm: 7, md: 10, lg: 16 },
  surfaceBlur: 24,
  shadows: {
    pill: { color: "#00000038", blur: 10, y: 2 },
    card: { color: "#0000001f", blur: 18, y: 6 },
    float: { color: "#0000002e", blur: 32, y: 12 },
    knob: { color: "#0000003d", blur: 4, y: 1 },
  },
  glassBorder: { width: 1, color: { from: "#ffffffff", to: "#0000001a", angle: 90 } },
  motion: {
    glide: spring({ duration: 0.34, bounce: 0.14 }),
    pop: spring({ duration: 0.26, bounce: 0.08 }),
    press: spring({ duration: 0.16, bounce: 0 }),
    rubber: spring({ duration: 0.42, bounce: 0.08 }),
    menu: spring({ duration: 0.22, bounce: 0.06 }),
    roll: spring({ duration: 0.42, bounce: 0.06 }),
    arrive: spring({ duration: 0.7, bounce: 0.16 }),
    slide: spring({ duration: 0.42, bounce: 0.04 }),
    layout: spring({ duration: 0.3, bounce: 0 }),
    scroll: spring({ duration: 0.28, bounce: 0 }),
  },
  breathe: { opacity: [0.3, 1], duration: 0.7, direction: "alternate", ease: "ease-in-out", iterations: Infinity },
};

/** Light text on deep obsidian frosted glass and cards. */
export const darkTheme: Theme = createTheme({
  density: "comfortable",
  surfaceBlur: 26,
  colors: {
    ink: "#f2f2f5",
    soft: "#f2f2f5cc",
    muted: "#f2f2f599",
    faint: "#f2f2f547",
    inverse: "#17171a",
    paper: "#16171d",
    accent: "#4c8bf5",
    accentLight: "#7daeff",
    accentHover: "#5e98fa",
    accentPress: "#3c7be6",
    accentSoft: "#4c8bf52e",
    accentSoftHover: "#4c8bf540",
    accentSoftPress: "#4c8bf552",
    accentTint: "#4c8bf533",
    accentLine: "#4c8bf580",
    accentClear: "#4c8bf500",
    focusRing: "#66a3ffbf",
    selection: "#4c8bf54d",
    scrim: "#00000066",
    specular: "#ffffff26",
    danger: "#ff5a54",
    hover: "#ffffff14",
    press: "#ffffff24",
    line: "#ffffff1a",
    track: "#ffffff1f",
    control: "#ffffff2e",
    controlHover: "#ffffff42",
    knob: "#f2f2f5",
    raised: "#3c3e48",
    glass: "#202229d4",
    card: "#24262ef2",
    cardLine: "#ffffff1c",
    clear: "#ffffff00",
  },
  shadows: {
    pill: { color: "#00000080", blur: 8, y: 2 },
    card: { color: "#00000066", blur: 18, y: 6 },
    float: { color: "#00000073", blur: 28, y: 10 },
    knob: { color: "#00000066", blur: 3, y: 1 },
  },
  glassBorder: { width: 1, color: { from: "#ffffff38", to: "#ffffff0d", angle: 90 } },
});

/** GPUI-inspired developer slate theme: crisp opaque surfaces, sharp precision radii, cyan accents, fast zero-bounce springs. */
export const slateTheme: Theme = createTheme({
  density: "compact",
  surfaceBlur: 0,
  radii: { sm: 4, md: 6, lg: 8 },
  colors: {
    ink: "#e6edf5",
    soft: "#b9c4d4",
    muted: "#7e8ca3",
    faint: "#515d73",
    inverse: "#0b121c",
    onAccent: "#0b121c",
    paper: "#12151c",
    accent: "#38bdf8",
    accentLight: "#7dd3fc",
    accentHover: "#5cc9fa",
    accentPress: "#1ea6e8",
    accentSoft: "#38bdf824",
    accentSoftHover: "#38bdf836",
    accentSoftPress: "#38bdf847",
    accentTint: "#38bdf82e",
    accentLine: "#38bdf873",
    accentClear: "#38bdf800",
    focusRing: "#38bdf8cc",
    selection: "#38bdf840",
    scrim: "#090b0f80",
    specular: "#ffffff29",
    danger: "#f87171",
    hover: "#ffffff12",
    press: "#ffffff1f",
    line: "#2d3442",
    track: "#2b3240",
    control: "#3a4354",
    controlHover: "#4d586e",
    knob: "#f1f5f9",
    raised: "#2c3340",
    glass: "#1b1f27fa",
    card: "#222731",
    cardLine: "#363e4f",
    clear: "#00000000",
  },
  shadows: {
    pill: { color: "#00000066", blur: 6, y: 2 },
    card: { color: "#00000055", blur: 12, y: 4 },
    float: { color: "#00000080", blur: 20, y: 8 },
    knob: { color: "#0000004d", blur: 2, y: 1 },
  },
  glassBorder: { width: 1, color: "#363e4f" },
  motion: {
    glide: spring({ duration: 0.2, bounce: 0 }),
    pop: spring({ duration: 0.16, bounce: 0 }),
    press: spring({ duration: 0.12, bounce: 0 }),
    rubber: spring({ duration: 0.28, bounce: 0 }),
    menu: spring({ duration: 0.14, bounce: 0 }),
    roll: spring({ duration: 0.28, bounce: 0 }),
    arrive: spring({ duration: 0.36, bounce: 0 }),
    slide: spring({ duration: 0.24, bounce: 0 }),
    layout: spring({ duration: 0.18, bounce: 0 }),
    scroll: spring({ duration: 0.18, bounce: 0 }),
  },
});

/** Warm Paper editorial theme: warm ivory surfaces, soft organic radii, terracotta accents, sepia hairlines. */
export const paperTheme: Theme = createTheme({
  density: "comfortable",
  surfaceBlur: 12,
  radii: { sm: 8, md: 12, lg: 18 },
  colors: {
    ink: "#241e18",
    soft: "#241e18d4",
    muted: "#241e1899",
    faint: "#241e184d",
    inverse: "#fbf7ef",
    onAccent: "#fbf7ef",
    paper: "#efe8d8",
    accent: "#c84b31",
    accentLight: "#e06d52",
    accentHover: "#b5422a",
    accentPress: "#9e3823",
    accentSoft: "#c84b311f",
    accentSoftHover: "#c84b312e",
    accentSoftPress: "#c84b3140",
    accentTint: "#c84b3126",
    accentLine: "#c84b3159",
    accentClear: "#c84b3100",
    focusRing: "#c84b3199",
    selection: "#c84b3133",
    scrim: "#241e1840",
    specular: "#ffffff59",
    danger: "#c93b2b",
    hover: "#241e180d",
    press: "#241e181a",
    line: "#241e1817",
    track: "#241e181a",
    control: "#241e182e",
    controlHover: "#241e1845",
    knob: "#fffdf8",
    raised: "#fffdf8",
    glass: "#fbf7efeb",
    card: "#f6f0e3f5",
    cardLine: "#241e181c",
    clear: "#00000000",
  },
  shadows: {
    pill: { color: "#241e182e", blur: 10, y: 2 },
    card: { color: "#241e181a", blur: 18, y: 6 },
    float: { color: "#241e1826", blur: 30, y: 10 },
    knob: { color: "#241e182e", blur: 4, y: 1 },
  },
  glassBorder: { width: 1, color: { from: "#fffdf8ff", to: "#241e181a", angle: 90 } },
});

/** GPUI/Rune-grade Obsidian developer theme: opaque zinc surfaces, razor hairlines, indigo-violet accent, fast zero-bounce springs. */
export const obsidianTheme: Theme = createTheme({
  density: "compact",
  surfaceBlur: 0,
  radii: { sm: 4, md: 6, lg: 8 },
  colors: {
    ink: "#eceff4",
    soft: "#c2cbd9",
    muted: "#7e889b",
    faint: "#525c70",
    inverse: "#0c0e13",
    onAccent: "#ffffff",
    paper: "#0c0e13",
    accent: "#7c8aff",
    accentLight: "#9aa5ff",
    accentHover: "#8c98ff",
    accentPress: "#6674ee",
    accentSoft: "#7c8aff24",
    accentSoftHover: "#7c8aff38",
    accentSoftPress: "#7c8aff4d",
    accentTint: "#7c8aff22",
    accentLine: "#7c8aff66",
    accentClear: "#7c8aff00",
    focusRing: "#7c8affb3",
    selection: "#7c8aff3d",
    scrim: "#05070bcc",
    specular: "#ffffff26",
    danger: "#f87171",
    hover: "#ffffff0e",
    press: "#ffffff1a",
    line: "#ffffff14",
    track: "#262b38",
    control: "#353c4d",
    controlHover: "#485168",
    knob: "#eceff4",
    raised: "#181c26",
    glass: "#11141bf5",
    card: "#151922",
    cardLine: "#ffffff16",
    clear: "#00000000",
  },
  shadows: {
    pill: { color: "#00000073", blur: 6, y: 2 },
    card: { color: "#0000005c", blur: 12, y: 4 },
    float: { color: "#00000088", blur: 20, y: 8 },
    knob: { color: "#00000055", blur: 2, y: 1 },
  },
  glassBorder: { width: 1, color: "#ffffff1c" },
  motion: slateTheme.motion,
}, darkTheme);

/** Crisp Light developer theme: opaque white/slate surfaces, sharp precision radii, fast zero-bounce springs. */
export const crispLightTheme: Theme = createTheme({
  density: "compact",
  surfaceBlur: 0,
  radii: { sm: 4, md: 6, lg: 8 },
  colors: {
    ink: "#141821",
    soft: "#334155",
    muted: "#596375",
    faint: "#8b95a6",
    inverse: "#ffffff",
    onAccent: "#ffffff",
    paper: "#ffffff",
    line: "#0f172a16",
    hover: "#0f172a0a",
    press: "#0f172a16",
    raised: "#ffffff",
    glass: "#f5f7fafa",
    card: "#f5f7fa",
    cardLine: "#0f172a18",
  },
  glassBorder: { width: 1, color: "#0f172a1e" },
  motion: slateTheme.motion,
}, lightTheme);

const densityCache = new WeakMap<Theme, Partial<Record<Density, Theme>>>();
const compactSpace: Theme["space"] = { xs: 2, sm: 3, label: 5, md: 6, lg: 10, xl: 16 };
const comfortableSpace: Theme["space"] = { xs: 2, sm: 4, label: 6, md: 8, lg: 14, xl: 20 };
const compactType: Theme["type"] = {
  body: { font, size: 12.5, weight: 400, lineHeight: 17 / 12.5 },
  strong: { font, size: 12.5, weight: 600, lineHeight: 17 / 12.5 },
  caption: { font, size: 11.5, weight: 500, lineHeight: 15 / 11.5 },
  title: { font, size: 14, weight: 600, lineHeight: 19 / 14 },
};
const comfortableType: Theme["type"] = {
  body: { font, size: 13, weight: 400, lineHeight: 18 / 13 },
  strong: { font, size: 13, weight: 600, lineHeight: 18 / 13 },
  caption: { font, size: 12, weight: 500, lineHeight: 16 / 12 },
  title: { font, size: 15, weight: 600, lineHeight: 20 / 15 },
};

/**
 * Returns a stable Theme instance adjusted for `density` ("compact" | "comfortable"),
 * cached per (theme, density) so `makeStyles` WeakMap caching stays intact.
 */
export function withDensity(theme: Theme, density: Density): Theme {
  if (theme.density === density) return theme;
  let byDensity = densityCache.get(theme);
  if (!byDensity) {
    byDensity = {};
    densityCache.set(theme, byDensity);
  }
  const cached = byDensity[density];
  if (cached) return cached;
  const next = createTheme(
    {
      density,
      space: density === "compact" ? compactSpace : comfortableSpace,
      type: density === "compact" ? compactType : comfortableType,
    },
    theme,
  );
  byDensity[density] = next;
  return next;
}

/** Changes to a theme: any group, and within it any entry. */
export type ThemeOverrides = { [K in keyof Theme]?: Theme[K] extends string ? Theme[K] : Partial<Theme[K]> };

/**
 * A theme from BASE (the light theme by default) with OVERRIDES on top, group
 * by group: `createTheme({ colors: { accent: "#e5484d" }, radii: { md: 4 } })`.
 * Make themes once, at module level: each new object builds every style anew.
 */
export function createTheme(overrides: ThemeOverrides, base: Theme = lightTheme): Theme {
  const theme = { ...base } as Record<string, unknown>;
  for (const [group, values] of Object.entries(overrides)) {
    if (values === undefined) continue;
    const current = theme[group];
    theme[group] = typeof values === "object" && typeof current === "object" ? { ...current, ...values } : values;
  }
  return theme as unknown as Theme;
}

const ThemeContext = createContext<Theme>(lightTheme);

/** Children drawn with THEME: `<ThemeProvider theme={darkTheme}>`. */
export function ThemeProvider({ theme, children }: { theme: Theme; children?: ReactNode }) {
  return createElement(ThemeContext.Provider, { value: theme }, children);
}

/** The theme in effect here. */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/**
 * A hook giving the styles BUILD makes from the theme in effect, made once per
 * theme and kept, as React Native's StyleSheet styles are made once:
 *
 *     const useStyles = makeStyles((theme) => StyleSheet.create({
 *       card: { fill: theme.colors.card, radius: theme.radii.lg },
 *     }));
 *     function Card() { const styles = useStyles(); return <Box style={styles.card} />; }
 */
export function makeStyles<T>(build: (theme: Theme) => T): () => T {
  const made = new WeakMap<Theme, T>();
  return () => {
    const theme = useTheme();
    let styles = made.get(theme);
    if (styles === undefined) made.set(theme, (styles = build(theme)));
    return styles;
  };
}

// The light theme's values on their own, for styles that need no theming.
export const colors = lightTheme.colors;
export const type = lightTheme.type;
export const space = lightTheme.space;
export const radii = lightTheme.radii;
export const shadows = lightTheme.shadows;
export const glassBorder = lightTheme.glassBorder;
export const motion = lightTheme.motion;
export const breathe = lightTheme.breathe;
export { font };
