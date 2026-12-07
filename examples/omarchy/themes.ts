/**
 * Omarchy's themes: every colors.toml of github.com/basecamp/omarchy at e4d74ab5
 * (themes/<name>/colors.toml), as data. Generated; a theme's wallpaper is
 * assets/backgrounds/<name>.* once scripts/fetch-omarchy has run.
 */

import type { Paint } from "proscenium";

export interface Palette {
  /** The directory name Omarchy gives the theme. */
  id: string;
  name: string;
  mode: "dark" | "light";
  background: string;
  darkBackground: string;
  darkerBackground: string;
  lighterBackground: string;
  foreground: string;
  darkForeground: string;
  lightForeground: string;
  brightForeground: string;
  accent: string;
  selection: string;
  muted: string;
  red: string;
  yellow: string;
  green: string;
  cyan: string;
  blue: string;
  magenta: string;
  brightRed: string;
  brightYellow: string;
  brightGreen: string;
  brightCyan: string;
  brightBlue: string;
  brightMagenta: string;
  orange: string;
  /** Hyprland's window borders, where a theme sets them: the accent and a grey otherwise. */
  activeBorder?: Paint;
  inactiveBorder?: Paint;
  /**
   * Whether those borders are the windows' alone: set by the theme's
   * hyprland.lua rather than its colors.toml, which Omarchy's shell reads, so
   * popups keep the accent's edge and menus the text color's.
   */
  windowBordersOnly?: boolean;
}

export const themes: readonly Palette[] = [
  {
    id: "tokyo-night", name: "Tokyo Night", mode: "dark",
    background: "#1a1b26", darkBackground: "#13141c", darkerBackground: "#0e0e14",
    lighterBackground: "#24283b", foreground: "#a9b1d6", darkForeground: "#565f89",
    lightForeground: "#b4bee6", brightForeground: "#c0caf5", accent: "#7aa2f7", selection: "#292e42",
    muted: "#414868", red: "#f7768e", yellow: "#e0af68", green: "#9ece6a", cyan: "#449dab", blue: "#7aa2f7",
    magenta: "#ad8ee6", brightRed: "#ff7a93", brightYellow: "#ff9e64", brightGreen: "#b9f27c",
    brightCyan: "#0db9d7", brightBlue: "#7da6ff", brightMagenta: "#bb9af7",
    orange: "#eb927b",
  },
  {
    id: "catppuccin", name: "Catppuccin", mode: "dark",
    background: "#1e1e2e", darkBackground: "#161622", darkerBackground: "#101019",
    lighterBackground: "#313244", foreground: "#cdd6f4", darkForeground: "#6c7086",
    lightForeground: "#bac2de", brightForeground: "#cdd6f4", accent: "#89b4fa", selection: "#45475a",
    muted: "#585b70", red: "#f38ba8", yellow: "#f9e2af", green: "#a6e3a1", cyan: "#94e2d5", blue: "#89b4fa",
    magenta: "#f5c2e7", brightRed: "#f38ba8", brightYellow: "#f9e2af", brightGreen: "#a6e3a1",
    brightCyan: "#94e2d5", brightBlue: "#89b4fa", brightMagenta: "#f5c2e7",
    orange: "#f6b6ab",
  },
  {
    id: "gruvbox", name: "Gruvbox", mode: "dark",
    background: "#282828", darkBackground: "#1e1e1e", darkerBackground: "#161616",
    lighterBackground: "#3c3836", foreground: "#d4be98", darkForeground: "#7c6f64",
    lightForeground: "#bdae93", brightForeground: "#d4be98", accent: "#7daea3", selection: "#504945",
    muted: "#665c54", red: "#ea6962", yellow: "#d8a657", green: "#a9b665", cyan: "#89b482", blue: "#7daea3",
    magenta: "#d3869b", brightRed: "#ea6962", brightYellow: "#d8a657", brightGreen: "#a9b665",
    brightCyan: "#89b482", brightBlue: "#7daea3", brightMagenta: "#d3869b",
    orange: "#e1875c",
  },
  {
    id: "nord", name: "Nord", mode: "dark",
    background: "#2e3440", darkBackground: "#222730", darkerBackground: "#191c23",
    lighterBackground: "#3b4252", foreground: "#d8dee9", darkForeground: "#667080",
    lightForeground: "#adb5c4", brightForeground: "#d8dee9", accent: "#81a1c1", selection: "#434c5e",
    muted: "#4c566a", red: "#bf616a", yellow: "#ebcb8b", green: "#a3be8c", cyan: "#88c0d0", blue: "#81a1c1",
    magenta: "#b48ead", brightRed: "#bf616a", brightYellow: "#ebcb8b", brightGreen: "#a3be8c",
    brightCyan: "#8fbcbb", brightBlue: "#81a1c1", brightMagenta: "#b48ead",
    orange: "#d5967a",
  },
  {
    id: "kanagawa", name: "Kanagawa", mode: "dark",
    background: "#1f1f28", darkBackground: "#17171e", darkerBackground: "#111116",
    lighterBackground: "#223249", foreground: "#dcd7ba", darkForeground: "#727169",
    lightForeground: "#c8c093", brightForeground: "#dcd7ba", accent: "#dcd7ba", selection: "#363646",
    muted: "#54546d", red: "#c34043", yellow: "#c0a36e", green: "#76946a", cyan: "#6a9589", blue: "#7e9cd8",
    magenta: "#957fb8", brightRed: "#e82424", brightYellow: "#e6c384", brightGreen: "#98bb6c",
    brightCyan: "#7aa89f", brightBlue: "#7fb4ca", brightMagenta: "#938aa9",
    orange: "#c17158",
  },
  {
    id: "everforest", name: "Everforest", mode: "dark",
    background: "#2d353b", darkBackground: "#21272c", darkerBackground: "#181d20",
    lighterBackground: "#343f44", foreground: "#d3c6aa", darkForeground: "#4f585e",
    lightForeground: "#9da9a0", brightForeground: "#d3c6aa", accent: "#7fbbb3", selection: "#3d484d",
    muted: "#475258", red: "#e67e80", yellow: "#dbbc7f", green: "#a7c080", cyan: "#83c092", blue: "#7fbbb3",
    magenta: "#d699b6", brightRed: "#e67e80", brightYellow: "#dbbc7f", brightGreen: "#a7c080",
    brightCyan: "#83c092", brightBlue: "#7fbbb3", brightMagenta: "#d699b6",
    orange: "#e09d7f",
  },
  {
    id: "rose-pine", name: "Rosé Pine", mode: "light",
    background: "#faf4ed", darkBackground: "#ede7e1", darkerBackground: "#e1dbd5",
    lighterBackground: "#f2e9e1", foreground: "#575279", darkForeground: "#9893a5",
    lightForeground: "#6e6a86", brightForeground: "#575279", accent: "#56949f", selection: "#dfdad9",
    muted: "#cecacd", red: "#b4637a", yellow: "#ea9d34", green: "#286983", cyan: "#d7827e", blue: "#56949f",
    magenta: "#907aa9", brightRed: "#b4637a", brightYellow: "#ea9d34", brightGreen: "#286983",
    brightCyan: "#d7827e", brightBlue: "#56949f", brightMagenta: "#907aa9",
    orange: "#cf8057",
  },
  {
    id: "catppuccin-latte", name: "Catppuccin Latte", mode: "light",
    background: "#eff1f5", darkBackground: "#e3e4e8", darkerBackground: "#d7d8dc",
    lighterBackground: "#dce0e8", foreground: "#4c4f69", darkForeground: "#9ca0b0",
    lightForeground: "#5c5f77", brightForeground: "#4c4f69", accent: "#1e66f5", selection: "#ccd0da",
    muted: "#acb0be", red: "#d20f39", yellow: "#df8e1d", green: "#40a02b", cyan: "#179299", blue: "#1e66f5",
    magenta: "#ea76cb", brightRed: "#d20f39", brightYellow: "#df8e1d", brightGreen: "#40a02b",
    brightCyan: "#179299", brightBlue: "#1e66f5", brightMagenta: "#ea76cb",
    orange: "#d84e2b",
  },
  {
    id: "matte-black", name: "Matte Black", mode: "dark",
    background: "#121212", darkBackground: "#0d0d0d", darkerBackground: "#090909",
    lighterBackground: "#1e1e1e", foreground: "#bebebe", darkForeground: "#555555",
    lightForeground: "#8a8a8d", brightForeground: "#bebebe", accent: "#e68e0d", selection: "#2a2a2a",
    muted: "#333333", red: "#d35f5f", yellow: "#b91c1c", green: "#ffc107", cyan: "#bebebe", blue: "#e68e0d",
    magenta: "#d35f5f", brightRed: "#b91c1c", brightYellow: "#b90a0a", brightGreen: "#ffc107",
    brightCyan: "#eaeaea", brightBlue: "#f59e0b", brightMagenta: "#b91c1c",
    orange: "#c63d3d",
  },
  {
    id: "ristretto", name: "Ristretto", mode: "dark",
    background: "#2c2525", darkBackground: "#211b1b", darkerBackground: "#181414",
    lighterBackground: "#3d2f2a", foreground: "#e6d9db", darkForeground: "#72696a",
    lightForeground: "#c3b7b8", brightForeground: "#e6d9db", accent: "#f38d70", selection: "#403e41",
    muted: "#72696a", red: "#fd6883", yellow: "#f9cc6c", green: "#adda78", cyan: "#85dacc", blue: "#f38d70",
    magenta: "#a8a9eb", brightRed: "#ff8297", brightYellow: "#fcd675", brightGreen: "#c8e292",
    brightCyan: "#9bf1e1", brightBlue: "#f8a788", brightMagenta: "#bebffd",
    orange: "#fb9a77",
  },
  {
    id: "ethereal", name: "Ethereal", mode: "dark",
    background: "#060b1e", darkBackground: "#040816", darkerBackground: "#030610",
    lighterBackground: "#131a3a", foreground: "#ffcead", darkForeground: "#6d7db6",
    lightForeground: "#c9b8a6", brightForeground: "#ffcead", accent: "#7d82d9", selection: "#252e56",
    muted: "#6d7db6", red: "#ed5b5a", yellow: "#e9bb4f", green: "#92a593", cyan: "#a3bfd1", blue: "#7d82d9",
    magenta: "#c89dc1", brightRed: "#faaaa9", brightYellow: "#f7dc9c", brightGreen: "#c4cfc4",
    brightCyan: "#dfeaf0", brightBlue: "#c2c4f0", brightMagenta: "#ead7e7",
    orange: "#eb8b54",
  },
  {
    id: "hackerman", name: "Hackerman", mode: "dark",
    background: "#0b0c16", darkBackground: "#080910", darkerBackground: "#06060c",
    lighterBackground: "#151828", foreground: "#ddf7ff", darkForeground: "#6a6e95",
    lightForeground: "#b5c5db", brightForeground: "#ddf7ff", accent: "#82fb9c", selection: "#1f253a",
    muted: "#2d3450", red: "#50f872", yellow: "#50f7d4", green: "#4fe88f", cyan: "#7cf8f7", blue: "#829dd4",
    magenta: "#86a7df", brightRed: "#85ff9d", brightYellow: "#a4ffec", brightGreen: "#9cf7c2",
    brightCyan: "#d1fffe", brightBlue: "#c4d2ed", brightMagenta: "#cddbf4",
    orange: "#50f7a3", activeBorder: { from: "#26a269ee", to: "#2ec27eee", angle: 45 },
  },
  {
    id: "retro-82", name: "Retro 82", mode: "dark",
    background: "#05182e", darkBackground: "#031222", darkerBackground: "#020c17",
    lighterBackground: "#0a2540", foreground: "#f6dcac", darkForeground: "#3f8f8a",
    lightForeground: "#a7c9c6", brightForeground: "#f6dcac", accent: "#faa968", selection: "#134e5a",
    muted: "#2a6b78", red: "#f85525", yellow: "#e97b3c", green: "#028391", cyan: "#8cbfb8", blue: "#3f8f8a",
    magenta: "#3f8f8a", brightRed: "#f85525", brightYellow: "#e97b3c", brightGreen: "#028391",
    brightCyan: "#8cbfb8", brightBlue: "#faa968", brightMagenta: "#3f8f8a",
    orange: "#faa968",
  },
  {
    id: "lumon", name: "Lumon", mode: "dark",
    background: "#16242d", darkBackground: "#101b21", darkerBackground: "#0b1216",
    lighterBackground: "#1b2d40", foreground: "#d6e2ee", darkForeground: "#4d86b0",
    lightForeground: "#d6e2ee", brightForeground: "#f2fcff", accent: "#8bc9eb", selection: "#243d56",
    muted: "#304860", red: "#4d86b0", yellow: "#6fa4c9", green: "#5e95bc", cyan: "#b4e4f6", blue: "#6fb8e3",
    magenta: "#8bc9eb", brightRed: "#73a6cb", brightYellow: "#9dcae5", brightGreen: "#86b7d8",
    brightCyan: "#d1eef8", brightBlue: "#f2fcff", brightMagenta: "#b1d8ee",
    orange: "#8bc9eb", activeBorder: "#f2fcff", inactiveBorder: "#30486099", windowBordersOnly: true,
  },
  {
    id: "jade-horse", name: "Jade Horse", mode: "dark",
    background: "#142620", darkBackground: "#0f1e19", darkerBackground: "#0a1713",
    lighterBackground: "#203b31", foreground: "#dfede5", darkForeground: "#91ad9f",
    lightForeground: "#bed6c9", brightForeground: "#f0faf4", accent: "#8bcbb1", selection: "#2b5147",
    muted: "#64887b", red: "#d88d91", yellow: "#c5cc91", green: "#8bcbb1", cyan: "#86c7c5", blue: "#96b7d0",
    magenta: "#b7a1c8", brightRed: "#e6a6aa", brightYellow: "#dce1ac", brightGreen: "#a7dfc5",
    brightCyan: "#a2dcda", brightBlue: "#b0cde3", brightMagenta: "#cfbce0",
    orange: "#d2ab8d",
  },
  {
    id: "starship", name: "Starship", mode: "dark",
    background: "#1c1c1e", darkBackground: "#161618", darkerBackground: "#0e0e10",
    lighterBackground: "#2c2c2e", foreground: "#f5f5f7", darkForeground: "#98989d",
    lightForeground: "#fbfbfd", brightForeground: "#ffffff", accent: "#ff9f0a", selection: "#3a3a3c",
    muted: "#8e8e93", red: "#ff5f4a", yellow: "#ffc27a", green: "#ff9f0a", cyan: "#a6dcef", blue: "#8fb8de",
    magenta: "#ff8fa3", brightRed: "#ff8373", brightYellow: "#ffd8a8", brightGreen: "#ffb340",
    brightCyan: "#cdeefa", brightBlue: "#b5d0ea", brightMagenta: "#ffb3c1",
    orange: "#ff6a3d",
  },
  {
    id: "last-horizon", name: "Last Horizon", mode: "dark",
    background: "#0c0b0c", darkBackground: "#090809", darkerBackground: "#060606",
    lighterBackground: "#0c0b0c", foreground: "#fafcfb", darkForeground: "#584e51",
    lightForeground: "#cfd3cd", brightForeground: "#e2dddc", accent: "#b59790", selection: "#584e51",
    muted: "#584e51", red: "#c38b7b", yellow: "#6b5e73", green: "#87a9b0", cyan: "#a5a0b6", blue: "#b59790",
    magenta: "#c4d8e2", brightRed: "#c38b7b", brightYellow: "#6b5e73", brightGreen: "#87a9b0",
    brightCyan: "#a5a0b6", brightBlue: "#b59790", brightMagenta: "#c4d8e2",
    orange: "#6b5e73", activeBorder: { from: "#8a8588ee", to: "#e2dddcee", angle: 0 }, inactiveBorder: "#584e51aa",
  },
  {
    id: "solitude", name: "Solitude", mode: "dark",
    background: "#101315", darkBackground: "#0c0e10", darkerBackground: "#080a0b",
    lighterBackground: "#101315", foreground: "#cacccc", darkForeground: "#4b4e55",
    lightForeground: "#cbc2be", brightForeground: "#a5aeb4", accent: "#798186", selection: "#343d41",
    muted: "#4b4e55", red: "#565d60", yellow: "#d9dbdc", green: "#9fa5a9", cyan: "#707070", blue: "#798186",
    magenta: "#aeaeae", brightRed: "#de6145", brightYellow: "#c9c2b4", brightGreen: "#343d41",
    brightCyan: "#707070", brightBlue: "#5d6367", brightMagenta: "#9a9a9a",
    orange: "#d9dbdc", activeBorder: { from: "#798186ee", to: "#caccccee", angle: 0 }, inactiveBorder: "#1e1e1e",
  },
  {
    id: "anduril-bluechip", name: "Anduril Bluechip", mode: "dark",
    background: "#0a0b0c", darkBackground: "#060707", darkerBackground: "#020202",
    lighterBackground: "#1a1c1e", foreground: "#d6d4cd", darkForeground: "#77787a",
    lightForeground: "#e4e2dc", brightForeground: "#efeeea", accent: "#3d7bff", selection: "#12254d",
    muted: "#4d4f52", red: "#d8414f", yellow: "#ba9f80", green: "#8fa67a", cyan: "#3fa9d6", blue: "#3d7bff",
    magenta: "#8f8fc4", brightRed: "#f05d6b", brightYellow: "#dff140", brightGreen: "#a9c492",
    brightCyan: "#6fc6ec", brightBlue: "#7aa5ff", brightMagenta: "#ababde",
    orange: "#d08a55",
  },
  {
    id: "miasma", name: "Miasma", mode: "dark",
    background: "#222222", darkBackground: "#191919", darkerBackground: "#121212",
    lighterBackground: "#2c2c2c", foreground: "#c2c2b0", darkForeground: "#555555",
    lightForeground: "#8a8a7e", brightForeground: "#c2c2b0", accent: "#78824b", selection: "#383838",
    muted: "#666666", red: "#685742", yellow: "#b36d43", green: "#5f875f", cyan: "#c9a554", blue: "#78824b",
    magenta: "#bb7744", brightRed: "#685742", brightYellow: "#b36d43", brightGreen: "#5f875f",
    brightCyan: "#c9a554", brightBlue: "#78824b", brightMagenta: "#bb7744",
    orange: "#8d6242",
  },
  {
    id: "vantablack", name: "Vantablack", mode: "dark",
    background: "#000000", darkBackground: "#090909", darkerBackground: "#070707",
    lighterBackground: "#1a1a1a", foreground: "#ffffff", darkForeground: "#505050",
    lightForeground: "#ececec", brightForeground: "#ffffff", accent: "#8d8d8d", selection: "#1a1a1a",
    muted: "#7a7a7a", red: "#a4a4a4", yellow: "#cecece", green: "#b6b6b6", cyan: "#b0b0b0", blue: "#8d8d8d",
    magenta: "#9b9b9b", brightRed: "#a4a4a4", brightYellow: "#cecece", brightGreen: "#b6b6b6",
    brightCyan: "#b0b0b0", brightBlue: "#8d8d8d", brightMagenta: "#9b9b9b",
    orange: "#b9b9b9",
  },
  {
    id: "lupine", name: "Lupine", mode: "light",
    background: "#fafafa", darkBackground: "#ececec", darkerBackground: "#dedede",
    lighterBackground: "#f5f5f5", foreground: "#212121", darkForeground: "#757575",
    lightForeground: "#424242", brightForeground: "#000000", accent: "#3264eb", selection: "#d0d0d0",
    muted: "#9e9e9e", red: "#c900c4", yellow: "#026fde", green: "#4a2fd0", cyan: "#0c67de", blue: "#3264eb",
    magenta: "#8a4ad7", brightRed: "#f930fb", brightYellow: "#358fff", brightGreen: "#9f85e0",
    brightCyan: "#3986ff", brightBlue: "#5482ff", brightMagenta: "#b363ff",
    orange: "#026fde",
  },
  {
    id: "flexoki-light", name: "Flexoki Light", mode: "light",
    background: "#fffcf0", darkBackground: "#f2efe4", darkerBackground: "#e5e2d8",
    lighterBackground: "#e6e4d9", foreground: "#100f0f", darkForeground: "#878580",
    lightForeground: "#403e3c", brightForeground: "#100f0f", accent: "#205ea6", selection: "#cecdc3",
    muted: "#b7b5ac", red: "#d14d41", yellow: "#d0a215", green: "#879a39", cyan: "#3aa99f", blue: "#205ea6",
    magenta: "#ce5d97", brightRed: "#d14d41", brightYellow: "#d0a215", brightGreen: "#879a39",
    brightCyan: "#3aa99f", brightBlue: "#4385be", brightMagenta: "#ce5d97",
    orange: "#d0772b",
  },
  {
    id: "white", name: "White", mode: "light",
    background: "#ffffff", darkBackground: "#f5f5f5", darkerBackground: "#e8e8e8",
    lighterBackground: "#c0c0c0", foreground: "#000000", darkForeground: "#c0c0c0",
    lightForeground: "#000000", brightForeground: "#000000", accent: "#6e6e6e", selection: "#c0c0c0",
    muted: "#808080", red: "#2a2a2a", yellow: "#4a4a4a", green: "#3a3a3a", cyan: "#3e3e3e", blue: "#1a1a1a",
    magenta: "#2e2e2e", brightRed: "#2a2a2a", brightYellow: "#4a4a4a", brightGreen: "#3a3a3a",
    brightCyan: "#3e3e3e", brightBlue: "#1a1a1a", brightMagenta: "#2e2e2e",
    orange: "#4a4a4a",
  },
];

export function themeById(id: string): Palette {
  return themes.find((theme) => theme.id === id) ?? themes[0]!;
}
