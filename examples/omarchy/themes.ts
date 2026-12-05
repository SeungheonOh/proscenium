/**
 * Refined Hyprland & Omarchy Theme / Palette Engine for Proscenium
 *
 * 4 authentic, distinct Linux desktop shell architectures paired with:
 *   - 6 wallpaper-adaptive Material Design 3 tonal palettes (Caelestia / end-4 / HyprGlass)
 *   - 6 iconic Omarchy global developer themes (Tokyo Night, Catppuccin Mocha,
 *     Rose Pine, Gruvbox Dark, Nord, Matte Black)
 *   - Compositor-side `spring()` physics (0% idle GPU) + optical window spawn shader defaults
 *   - Whole-pixel typography & `proscenium/ui` `createTheme` integration
 */

import { spring, type Motion } from "proscenium";
import { createTheme, darkTheme, type Theme } from "proscenium/ui";
import type { SpawnEffectId } from "../spawn_effects.js";

export type RiceId = "caelestia" | "illogical" | "hyprglass" | "omarchy";
export type LayoutMode = "dwindle" | "master" | "niri" | "canvas";

export interface FootTheme {
  bg: string;
  fg: string;
  cursorBg: string;
  cursorFg: string;
  accent: string;
  dim: string;
  /** 8 ANSI normal colors (6-digit hex, no #) */
  ansi: readonly [string, string, string, string, string, string, string, string];
  /** 8 ANSI bright colors (6-digit hex, no #) */
  bright: readonly [string, string, string, string, string, string, string, string];
}

export interface MaterialPalette {
  id: string;
  label: string;
  subtitle: string;
  /** 4K wallpaper path (empty = Omarchy pure matte dot-grid surface) */
  src: string;
  /** Swatch preview color for matte/color-only themes */
  swatch: string;
  /** Solid bezel/frame color for Caelestia & end-4 concave corners (6-digit hex) */
  bezel: string;
  /** Dark scrim over wallpaper for legibility */
  scrim: string;
  surface: string;
  container: string;
  containerHigh: string;
  containerHighest: string;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  tertiary: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  success: string;
  warning: string;
  danger: string;
  activeBorder: { from: string; to: string; angle: number };
  inactiveBorder: string;
  foot: FootTheme;
}

export interface RiceArchitecture {
  id: RiceId;
  name: string;
  short: string;
  tag: string;
  description: string;
  defaultWallpaper: string;
  defaultOmarchyTheme: string;
  defaultLayout: LayoutMode;
  defaultSpawnEffect: SpawnEffectId;
  gap: number;
  windowRadius: number;
  borderWidth: number;
  usesLiquidGlass: boolean;
  adaptivePalette: boolean;
  motion: {
    workspace: Motion;
    window: Motion;
    drawer: Motion;
    popover: Motion;
    snappy: Motion;
    press: Motion;
  };
}

// ---------------------------------------------------------------------------
// 1. 6 Wallpaper-Adaptive Material Design 3 Palettes (Caelestia / end-4 / HyprGlass)
// ---------------------------------------------------------------------------

export const WALLPAPER_PALETTES: readonly MaterialPalette[] = [
  {
    id: "winter",
    label: "Night Sky",
    subtitle: "Periwinkle MD3",
    src: "/usr/share/backgrounds/mizuno-as-Winter_Grand_Triangle.jpg",
    swatch: "#b6c4ff",
    bezel: "#10131d",
    scrim: "#090c1438",
    surface: "#10131d",
    container: "#181d2b",
    containerHigh: "#22283a",
    containerHighest: "#2c344a",
    primary: "#b6c4ff",
    onPrimary: "#111c48",
    primaryContainer: "#2b3b75",
    onPrimaryContainer: "#dce2ff",
    secondary: "#c4c6df",
    tertiary: "#e4b9df",
    onSurface: "#e6e8f2",
    onSurfaceVariant: "#b8bdd2",
    outline: "#7c839d",
    outlineVariant: "#383f56",
    success: "#86e0b0",
    warning: "#f5c97a",
    danger: "#ffb4ab",
    activeBorder: { from: "#b6c4ff", to: "#e4b9df", angle: 45 },
    inactiveBorder: "#383f5699",
    foot: {
      bg: "0e111a",
      fg: "e4e7f2",
      cursorBg: "b6c4ff",
      cursorFg: "0e111a",
      accent: "b6c4ff",
      dim: "7c839d",
      ansi: ["181d2b", "f38ba8", "86e0b0", "f5c97a", "89b4fa", "d6b4fc", "89dceb", "c8cde0"],
      bright: ["444d6a", "ff9eb8", "a2ecc4", "f9d99a", "b6c4ff", "e4b9df", "a8e8f5", "ffffff"],
    },
  },
  {
    id: "acer",
    label: "Red Acer",
    subtitle: "Crimson Rose MD3",
    src: "/usr/share/backgrounds/mendhak-Red_Acer.jpg",
    swatch: "#ffb2bc",
    bezel: "#171113",
    scrim: "#100a0c42",
    surface: "#171113",
    container: "#23191d",
    containerHigh: "#2e2226",
    containerHighest: "#3b2c31",
    primary: "#ffb2bc",
    onPrimary: "#531320",
    primaryContainer: "#6f2535",
    onPrimaryContainer: "#ffd9de",
    secondary: "#e6bdc2",
    tertiary: "#f2c191",
    onSurface: "#f2e1e3",
    onSurfaceVariant: "#d2bbc0",
    outline: "#9c8589",
    outlineVariant: "#4c3c40",
    success: "#9cd6a8",
    warning: "#f2c191",
    danger: "#ff8a96",
    activeBorder: { from: "#ffb2bc", to: "#f2c191", angle: 45 },
    inactiveBorder: "#4c3c4099",
    foot: {
      bg: "140e10",
      fg: "f2e1e3",
      cursorBg: "ffb2bc",
      cursorFg: "140e10",
      accent: "ffb2bc",
      dim: "9c8589",
      ansi: ["23191d", "f28095", "9cd6a8", "f2c191", "a8b8f0", "e8a8d8", "8ad4d4", "d8c4c8"],
      bright: ["5a464b", "ffb2bc", "b6e4c0", "f7d5b0", "c4d0f8", "f4c2e6", "a8e4e4", "ffffff"],
    },
  },
  {
    id: "bluebells",
    label: "Bluebells",
    subtitle: "Violet Moss MD3",
    src: "/usr/share/backgrounds/mendhak-Bluebells_Suspended_In_Time.jpg",
    swatch: "#cbbdff",
    bezel: "#11121a",
    scrim: "#0a0c122e",
    surface: "#11121a",
    container: "#1b1d28",
    containerHigh: "#252836",
    containerHighest: "#313547",
    primary: "#cbbdff",
    onPrimary: "#2a1b5e",
    primaryContainer: "#443482",
    onPrimaryContainer: "#e8ddff",
    secondary: "#b8d9a8",
    tertiary: "#a8d4f0",
    onSurface: "#e9e7f2",
    onSurfaceVariant: "#c4c1d4",
    outline: "#8a879e",
    outlineVariant: "#414054",
    success: "#a6e3a1",
    warning: "#f2d28b",
    danger: "#ffb4ab",
    activeBorder: { from: "#cbbdff", to: "#b8d9a8", angle: 45 },
    inactiveBorder: "#41405499",
    foot: {
      bg: "0f1017",
      fg: "e9e7f2",
      cursorBg: "cbbdff",
      cursorFg: "0f1017",
      accent: "cbbdff",
      dim: "8a879e",
      ansi: ["1b1d28", "f38ba8", "a6e3a1", "f2d28b", "89b4fa", "cbbdff", "94e2d5", "cbc8dc"],
      bright: ["4d4c64", "ffa5be", "c0f0bc", "f8e1a8", "a8c8ff", "dfd4ff", "b4eee4", "ffffff"],
    },
  },
  {
    id: "anomaly",
    label: "Anomaly",
    subtitle: "Amber Solar MD3",
    src: "/usr/share/backgrounds/iryge-Anomaly.png",
    swatch: "#ffb77c",
    bezel: "#16110e",
    scrim: "#0d0a0844",
    surface: "#16110e",
    container: "#221b17",
    containerHigh: "#2d241f",
    containerHighest: "#3a2f29",
    primary: "#ffb77c",
    onPrimary: "#4d2600",
    primaryContainer: "#6f3a08",
    onPrimaryContainer: "#ffdcbe",
    secondary: "#e4c0a4",
    tertiary: "#c7cc91",
    onSurface: "#f0e3dc",
    onSurfaceVariant: "#d1bfb4",
    outline: "#9b897e",
    outlineVariant: "#4d3f37",
    success: "#a8d89c",
    warning: "#ffb77c",
    danger: "#ff9b8f",
    activeBorder: { from: "#ffb77c", to: "#e88b5a", angle: 45 },
    inactiveBorder: "#4d3f3799",
    foot: {
      bg: "130f0c",
      fg: "f0e3dc",
      cursorBg: "ffb77c",
      cursorFg: "130f0c",
      accent: "ffb77c",
      dim: "9b897e",
      ansi: ["221b17", "f07a6c", "a8d89c", "ffb77c", "8cb4e8", "d8a4d4", "86cfc6", "d8c8be"],
      bright: ["584940", "ff9b8f", "c0e6b6", "ffd0a4", "accaf2", "e8bee4", "a6e0d8", "ffffff"],
    },
  },
  {
    id: "dipper",
    label: "Big Dipper",
    subtitle: "Arctic Cyan MD3",
    src: "/usr/share/backgrounds/mizuno-as-Big_Dipper.jpg",
    swatch: "#88d8f7",
    bezel: "#0e1318",
    scrim: "#080c1038",
    surface: "#0e1318",
    container: "#161e26",
    containerHigh: "#1f2a35",
    containerHighest: "#293745",
    primary: "#88d8f7",
    onPrimary: "#063547",
    primaryContainer: "#154f68",
    onPrimaryContainer: "#c8eeff",
    secondary: "#b4cbd6",
    tertiary: "#c6c0ea",
    onSurface: "#e2eaf0",
    onSurfaceVariant: "#b2c2cc",
    outline: "#768a96",
    outlineVariant: "#344450",
    success: "#8ce0b8",
    warning: "#f2ce88",
    danger: "#ffb4ab",
    activeBorder: { from: "#88d8f7", to: "#c6c0ea", angle: 45 },
    inactiveBorder: "#34445099",
    foot: {
      bg: "0c1116",
      fg: "e2eaf0",
      cursorBg: "88d8f7",
      cursorFg: "0c1116",
      accent: "88d8f7",
      dim: "768a96",
      ansi: ["161e26", "f28498", "8ce0b8", "f2ce88", "88d8f7", "c6c0ea", "7de0dc", "c2d2dc"],
      bright: ["3f5260", "ffa2b4", "a8ecd0", "f8dea6", "a8e4fc", "dad6f4", "9eedeb", "ffffff"],
    },
  },
  {
    id: "obsidian",
    label: "Obsidian",
    subtitle: "Monochrome Slate",
    src: "/usr/share/backgrounds/Resolute_Raccoon_Wallpaper_Dimmed_3840x2160.png",
    swatch: "#d4d4dc",
    bezel: "#101014",
    scrim: "#08080a48",
    surface: "#101014",
    container: "#19191f",
    containerHigh: "#23232b",
    containerHighest: "#2e2e38",
    primary: "#e0e0e8",
    onPrimary: "#141418",
    primaryContainer: "#32323d",
    onPrimaryContainer: "#f4f4f8",
    secondary: "#b4b4c0",
    tertiary: "#98a8c8",
    onSurface: "#ececf0",
    onSurfaceVariant: "#b4b4c0",
    outline: "#787886",
    outlineVariant: "#383844",
    success: "#8ce0a8",
    warning: "#e8c882",
    danger: "#f28b82",
    activeBorder: { from: "#e0e0e8", to: "#8c8c9c", angle: 45 },
    inactiveBorder: "#38384499",
    foot: {
      bg: "0e0e12",
      fg: "ececf0",
      cursorBg: "e0e0e8",
      cursorFg: "0e0e12",
      accent: "e0e0e8",
      dim: "787886",
      ansi: ["19191f", "e87a7a", "8ce0a8", "e8c882", "8cb0e8", "c4a4e8", "82d4d4", "d0d0d8"],
      bright: ["484856", "f59a9a", "a8ecc0", "f2da9e", "a8c8f4", "d8c0f4", "a2e4e4", "ffffff"],
    },
  },
];

// ---------------------------------------------------------------------------
// 2. 6 Authentic Omarchy Global Developer Themes (Tokyo Night, Catppuccin,
//    Rose Pine, Gruvbox, Nord, Matte Black)
// ---------------------------------------------------------------------------

export const OMARCHY_THEMES: readonly MaterialPalette[] = [
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    subtitle: "Omarchy Default",
    src: "",
    swatch: "#7aa2f7",
    bezel: "#1a1b26",
    scrim: "#00000000",
    surface: "#16161e",
    container: "#1a1b26",
    containerHigh: "#24283b",
    containerHighest: "#2f3549",
    primary: "#7aa2f7",
    onPrimary: "#11131c",
    primaryContainer: "#283457",
    onPrimaryContainer: "#c0caf5",
    secondary: "#bb9af7",
    tertiary: "#7dcfff",
    onSurface: "#c0caf5",
    onSurfaceVariant: "#9aa5ce",
    outline: "#565f89",
    outlineVariant: "#2f3549",
    success: "#9ece6a",
    warning: "#e0af68",
    danger: "#f7768e",
    activeBorder: { from: "#7aa2f7", to: "#bb9af7", angle: 45 },
    inactiveBorder: "#292e42",
    foot: {
      bg: "1a1b26",
      fg: "c0caf5",
      cursorBg: "7aa2f7",
      cursorFg: "1a1b26",
      accent: "7aa2f7",
      dim: "565f89",
      ansi: ["15161e", "f7768e", "9ece6a", "e0af68", "7aa2f7", "bb9af7", "7dcfff", "a9b1d6"],
      bright: ["414868", "f7768e", "9ece6a", "e0af68", "7aa2f7", "bb9af7", "7dcfff", "c0caf5"],
    },
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    subtitle: "Mocha Mauve",
    src: "",
    swatch: "#cba6f7",
    bezel: "#1e1e2e",
    scrim: "#00000000",
    surface: "#181825",
    container: "#1e1e2e",
    containerHigh: "#28283c",
    containerHighest: "#313244",
    primary: "#cba6f7",
    onPrimary: "#11111b",
    primaryContainer: "#3d2f5a",
    onPrimaryContainer: "#f5e0dc",
    secondary: "#89b4fa",
    tertiary: "#94e2d5",
    onSurface: "#cdd6f4",
    onSurfaceVariant: "#a6adc8",
    outline: "#6c7086",
    outlineVariant: "#313244",
    success: "#a6e3a1",
    warning: "#f9e2af",
    danger: "#f38ba8",
    activeBorder: { from: "#cba6f7", to: "#89b4fa", angle: 45 },
    inactiveBorder: "#313244",
    foot: {
      bg: "1e1e2e",
      fg: "cdd6f4",
      cursorBg: "cba6f7",
      cursorFg: "1e1e2e",
      accent: "cba6f7",
      dim: "6c7086",
      ansi: ["45475a", "f38ba8", "a6e3a1", "f9e2af", "89b4fa", "f5c2e7", "94e2d5", "bac2de"],
      bright: ["585b70", "f38ba8", "a6e3a1", "f9e2af", "89b4fa", "cba6f7", "94e2d5", "cdd6f4"],
    },
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    subtitle: "Main Dawn",
    src: "",
    swatch: "#ebbcba",
    bezel: "#191724",
    scrim: "#00000000",
    surface: "#15131f",
    container: "#191724",
    containerHigh: "#26233a",
    containerHighest: "#322e4a",
    primary: "#ebbcba",
    onPrimary: "#191724",
    primaryContainer: "#4a333c",
    onPrimaryContainer: "#f8dedd",
    secondary: "#c4a7e7",
    tertiary: "#9ccfd8",
    onSurface: "#e0def4",
    onSurfaceVariant: "#908caa",
    outline: "#6e6a86",
    outlineVariant: "#2a273f",
    success: "#9ccfd8",
    warning: "#f6c177",
    danger: "#eb6f92",
    activeBorder: { from: "#ebbcba", to: "#c4a7e7", angle: 45 },
    inactiveBorder: "#2a273f",
    foot: {
      bg: "191724",
      fg: "e0def4",
      cursorBg: "ebbcba",
      cursorFg: "191724",
      accent: "ebbcba",
      dim: "6e6a86",
      ansi: ["26233a", "eb6f92", "31748f", "f6c177", "9ccfd8", "c4a7e7", "ebbcba", "e0def4"],
      bright: ["6e6a86", "eb6f92", "31748f", "f6c177", "9ccfd8", "c4a7e7", "ebbcba", "e0def4"],
    },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    subtitle: "Retro Warm",
    src: "",
    swatch: "#fe8019",
    bezel: "#1d2021",
    scrim: "#00000000",
    surface: "#181a1b",
    container: "#242424",
    containerHigh: "#32302f",
    containerHighest: "#3c3836",
    primary: "#fabd2f",
    onPrimary: "#1d2021",
    primaryContainer: "#4d3c15",
    onPrimaryContainer: "#fbf1c7",
    secondary: "#fe8019",
    tertiary: "#8ec07c",
    onSurface: "#ebdbb2",
    onSurfaceVariant: "#bdae93",
    outline: "#7c6f64",
    outlineVariant: "#3c3836",
    success: "#b8bb26",
    warning: "#fabd2f",
    danger: "#fb4934",
    activeBorder: { from: "#fabd2f", to: "#fe8019", angle: 45 },
    inactiveBorder: "#3c3836",
    foot: {
      bg: "1d2021",
      fg: "ebdbb2",
      cursorBg: "fabd2f",
      cursorFg: "1d2021",
      accent: "fabd2f",
      dim: "7c6f64",
      ansi: ["282828", "cc241d", "98971a", "d79921", "458588", "b16286", "689d6a", "a89984"],
      bright: ["928374", "fb4934", "b8bb26", "fabd2f", "83a598", "d3869b", "8ec07c", "ebdbb2"],
    },
  },
  {
    id: "nord",
    label: "Nord",
    subtitle: "Arctic Frost",
    src: "",
    swatch: "#88c0d0",
    bezel: "#242933",
    scrim: "#00000000",
    surface: "#1e222a",
    container: "#272c36",
    containerHigh: "#2e3440",
    containerHighest: "#3b4252",
    primary: "#88c0d0",
    onPrimary: "#1d222b",
    primaryContainer: "#2f4654",
    onPrimaryContainer: "#eceff4",
    secondary: "#81a1c1",
    tertiary: "#a3be8c",
    onSurface: "#eceff4",
    onSurfaceVariant: "#d8dee9",
    outline: "#616e88",
    outlineVariant: "#3b4252",
    success: "#a3be8c",
    warning: "#ebcb8b",
    danger: "#bf616a",
    activeBorder: { from: "#88c0d0", to: "#81a1c1", angle: 45 },
    inactiveBorder: "#3b4252",
    foot: {
      bg: "242933",
      fg: "eceff4",
      cursorBg: "88c0d0",
      cursorFg: "242933",
      accent: "88c0d0",
      dim: "616e88",
      ansi: ["3b4252", "bf616a", "a3be8c", "ebcb8b", "81a1c1", "b48ead", "88c0d0", "e5e9f0"],
      bright: ["4c566a", "bf616a", "a3be8c", "ebcb8b", "81a1c1", "b48ead", "8fbcbb", "eceff4"],
    },
  },
  {
    id: "matte-black",
    label: "Matte Black",
    subtitle: "OLED Stealth",
    src: "",
    swatch: "#ff5533",
    bezel: "#09090b",
    scrim: "#00000000",
    surface: "#070709",
    container: "#111114",
    containerHigh: "#18181d",
    containerHighest: "#222229",
    primary: "#ff5533",
    onPrimary: "#ffffff",
    primaryContainer: "#3b1710",
    onPrimaryContainer: "#ffd8cf",
    secondary: "#e4e4e7",
    tertiary: "#f59e0b",
    onSurface: "#f4f4f5",
    onSurfaceVariant: "#a1a1aa",
    outline: "#52525b",
    outlineVariant: "#27272a",
    success: "#34d399",
    warning: "#f59e0b",
    danger: "#ef4444",
    activeBorder: { from: "#ff5533", to: "#ff5533", angle: 0 },
    inactiveBorder: "#27272a",
    foot: {
      bg: "070709",
      fg: "f4f4f5",
      cursorBg: "ff5533",
      cursorFg: "070709",
      accent: "ff5533",
      dim: "52525b",
      ansi: ["18181b", "ef4444", "34d399", "f59e0b", "60a5fa", "c084fc", "22d3ee", "d4d4d8"],
      bright: ["52525b", "f87171", "6ee7b7", "fbbf24", "93c5fd", "d8b4fe", "67e8f9", "ffffff"],
    },
  },
];

// ---------------------------------------------------------------------------
// 3. 4 Iconic Shell Architectures with Compositor-Side Spring Physics
// ---------------------------------------------------------------------------

export const RICES: Record<RiceId, RiceArchitecture> = {
  caelestia: {
    id: "caelestia",
    name: "Caelestia Shell",
    short: "Caelestia",
    tag: "CONCAVE BEZEL · MD3",
    description: "Concave picture-frame bezel, vertical Material 3 rail, anchored flyouts & wallpaper sync",
    defaultWallpaper: "winter",
    defaultOmarchyTheme: "tokyo-night",
    defaultLayout: "dwindle",
    defaultSpawnEffect: "focus",
    gap: 10,
    windowRadius: 16,
    borderWidth: 1.5,
    usesLiquidGlass: false,
    adaptivePalette: true,
    motion: {
      workspace: spring({ duration: 0.36, bounce: 0.06 }),
      window: spring({ duration: 0.34, bounce: 0.1 }),
      drawer: spring({ duration: 0.3, bounce: 0.1 }),
      popover: spring({ duration: 0.24, bounce: 0.08 }),
      snappy: spring({ duration: 0.2, bounce: 0.06 }),
      press: spring({ duration: 0.14, bounce: 0 }),
    },
  },
  illogical: {
    id: "illogical",
    name: "Illogical Impulse",
    short: "end-4",
    tag: "CONCAVE BAR · DOCK",
    description: "end-4 concave-fillet top bar, floating pill dock, anchored flyouts & live Mirror overview",
    defaultWallpaper: "acer",
    defaultOmarchyTheme: "catppuccin",
    defaultLayout: "dwindle",
    defaultSpawnEffect: "fluted",
    gap: 12,
    windowRadius: 16,
    borderWidth: 1.5,
    usesLiquidGlass: false,
    adaptivePalette: true,
    motion: {
      workspace: spring({ duration: 0.34, bounce: 0.05 }),
      window: spring({ duration: 0.32, bounce: 0.08 }),
      drawer: spring({ duration: 0.28, bounce: 0.08 }),
      popover: spring({ duration: 0.22, bounce: 0.06 }),
      snappy: spring({ duration: 0.18, bounce: 0.05 }),
      press: spring({ duration: 0.14, bounce: 0 }),
    },
  },
  hyprglass: {
    id: "hyprglass",
    name: "HyprGlass",
    short: "Glass",
    tag: "LIQUID GLASS · DOCK",
    description: "Zero-idle-cost Crystal Optical Liquid Glass pills, dock & flyouts refracting 4K photography",
    defaultWallpaper: "bluebells",
    defaultOmarchyTheme: "nord",
    defaultLayout: "dwindle",
    defaultSpawnEffect: "ripple",
    gap: 14,
    windowRadius: 18,
    borderWidth: 1.5,
    usesLiquidGlass: true,
    adaptivePalette: true,
    motion: {
      workspace: spring({ duration: 0.38, bounce: 0.08 }),
      window: spring({ duration: 0.36, bounce: 0.12 }),
      drawer: spring({ duration: 0.32, bounce: 0.12 }),
      popover: spring({ duration: 0.25, bounce: 0.1 }),
      snappy: spring({ duration: 0.2, bounce: 0.08 }),
      press: spring({ duration: 0.14, bounce: 0 }),
    },
  },
  omarchy: {
    id: "omarchy",
    name: "Omarchy",
    short: "Omarchy",
    tag: "WAYBAR · WALKER",
    description: "Razor-clean 28px Waybar, 6 global Omarchy themes, Walker palette & Master-Stack tiling",
    defaultWallpaper: "obsidian",
    defaultOmarchyTheme: "tokyo-night",
    defaultLayout: "master",
    defaultSpawnEffect: "dissolve",
    gap: 6,
    windowRadius: 0,
    borderWidth: 1.5,
    usesLiquidGlass: false,
    adaptivePalette: false,
    motion: {
      workspace: spring({ duration: 0.24, bounce: 0 }),
      window: spring({ duration: 0.22, bounce: 0 }),
      drawer: spring({ duration: 0.2, bounce: 0 }),
      popover: spring({ duration: 0.18, bounce: 0 }),
      snappy: spring({ duration: 0.14, bounce: 0 }),
      press: spring({ duration: 0.12, bounce: 0 }),
    },
  },
};

export const RICE_ORDER: readonly RiceId[] = ["caelestia", "illogical", "hyprglass", "omarchy"];

export function resolvePalette(
  rice: RiceArchitecture,
  wallpaperId: string,
  omarchyThemeId: string,
): MaterialPalette {
  if (!rice.adaptivePalette) {
    return OMARCHY_THEMES.find((t) => t.id === omarchyThemeId) ?? OMARCHY_THEMES[0]!;
  }
  return WALLPAPER_PALETTES.find((w) => w.id === wallpaperId) ?? WALLPAPER_PALETTES[0]!;
}

// Memoized `proscenium/ui` Theme builder so ThemeProvider + makeStyles never churn
const uiThemeCache = new Map<string, Theme>();

export function getUiTheme(rice: RiceArchitecture, pal: MaterialPalette): Theme {
  const key = `${rice.id}:${pal.id}`;
  const cached = uiThemeCache.get(key);
  if (cached) return cached;

  const sharp = rice.windowRadius === 0;
  const built = createTheme(
    {
      density: sharp ? "compact" : "comfortable",
      surfaceBlur: sharp ? 0 : rice.usesLiquidGlass ? 26 : 22,
      radii: sharp ? { sm: 0, md: 0, lg: 0 } : { sm: 8, md: 12, lg: 16 },
      glassBorder: sharp
        ? { width: 1, color: pal.outlineVariant }
        : { width: 1, color: { from: "#ffffff2e", to: "#ffffff0d", angle: 90 } },
      shadows: sharp
        ? {
            pill: { color: "#00000050", blur: 6, y: 2 },
            card: { color: "#00000060", blur: 10, y: 4 },
            float: { color: "#00000078", blur: 16, y: 6 },
            knob: { color: "#00000048", blur: 3, y: 1 },
          }
        : {
            pill: { color: "#00000048", blur: 12, y: 3 },
            card: { color: "#00000040", blur: 20, y: 8 },
            float: { color: "#0000005c", blur: 34, y: 14 },
            knob: { color: "#00000048", blur: 4, y: 1 },
          },
      motion: {
        glide: rice.motion.workspace,
        pop: rice.motion.popover,
        press: rice.motion.press,
        rubber: rice.motion.window,
        menu: rice.motion.snappy,
        roll: rice.motion.drawer,
        arrive: rice.motion.window,
        slide: rice.motion.drawer,
        layout: rice.motion.window,
        scroll: spring({ duration: 0.26, bounce: 0 }),
      },
      colors: {
        ink: pal.onSurface,
        soft: pal.onSurfaceVariant,
        muted: pal.outline,
        faint: `${pal.outline}66`,
        inverse: pal.bezel,
        onAccent: pal.onPrimary,
        paper: pal.surface,
        accent: pal.primary,
        accentLight: pal.secondary,
        accentHover: pal.secondary,
        accentPress: pal.tertiary,
        accentSoft: `${pal.primary}22`,
        accentSoftHover: `${pal.primary}34`,
        accentSoftPress: `${pal.primary}48`,
        accentTint: `${pal.primary}2b`,
        accentLine: `${pal.primary}70`,
        accentClear: `${pal.primary}00`,
        focusRing: `${pal.primary}aa`,
        selection: `${pal.primary}3c`,
        scrim: "#04050a78",
        specular: "#ffffff28",
        danger: pal.danger,
        hover: `${pal.onSurface}12`,
        press: `${pal.onSurface}1f`,
        line: `${pal.outlineVariant}cc`,
        track: `${pal.outlineVariant}b0`,
        control: pal.containerHighest,
        controlHover: `${pal.outline}66`,
        knob: pal.onSurface,
        raised: pal.containerHigh,
        glass: sharp ? `${pal.bezel}fa` : `${pal.bezel}e2`,
        card: sharp ? `${pal.container}fa` : `${pal.container}eb`,
        cardLine: pal.outlineVariant,
        clear: "#00000000",
      },
    },
    darkTheme,
  );
  uiThemeCache.set(key, built);
  return built;
}
