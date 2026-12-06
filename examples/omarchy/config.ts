/**
 * Look and feel, as Omarchy's default/hypr/looknfeel.lua and shell.toml set it.
 * Save this file while the world runs and the desktop follows: windows glide to
 * the new gaps, borders and corners retune, the bar resizes.
 */
export const config = {
  /** The theme a fresh session starts in (OMARCHY_THEME overrides it); the one picked since is remembered. */
  theme: process.env.OMARCHY_THEME ?? "tokyo-night",

  /** Between tiles, and between tiles and the screen's edges. */
  gapsIn: 5,
  gapsOut: 10,
  /** Window borders, and the corners of windows and panels. */
  border: 2,
  rounding: 0,
  /** How much what is behind a see-through window blurs. */
  blur: 12,
  /**
   * How a window comes and goes. "pop" is Omarchy's own; "decode", "mosh",
   * "burn", "ember", "melt", "scan", "shatter", "drop", "vortex", "blinds"
   * and "genie" are shaders (effects.ts). Or write GLSL right here:
   * `vec4 effect(vec2 p)`, with `content(p)` the window at P, `size` its
   * size, and `t` how far gone it is, from 0, whole, to 1, nothing.
   * OMARCHY_OPEN_EFFECT and OMARCHY_CLOSE_EFFECT override them.
   */
  openEffect: "decode",
  closeEffect: "mosh",
  /**
   * How going to another workspace looks, and out to the canvas and back.
   * "slide" and "zoom" are the plain flight; "glitch", "pixel", "dither",
   * "warp", "dots", "ripple", "tape", "swirl", "slats", "prism", "tube" and
   * "facet" play over it (shaders.ts). Or GLSL here too:
   * `vec4 paint(vec2 p)`, with `backdrop(p)` the screen at P and `go` the
   * play from 0 to 1. OMARCHY_WORKSPACE_EFFECT and OMARCHY_CANVAS_EFFECT
   * override them.
   */
  workspaceEffect: "slide",
  canvasEffect: "zoom",
  /**
   * How fast all of those play, and the camera's flight with them: 1 as they
   * were made, 0.5 at half speed, to look at one. OMARCHY_EFFECT_SPEED
   * overrides it.
   */
  effectSpeed: 1,

  /** The bar's height at font size 12; it grows with the font. */
  barHeight: 26,
  /** The shell's font, and the size everything else is measured from. */
  font: "JetBrainsMono Nerd Font",
  fontSize: 12,

  /** Workspaces the bar always shows; more appear as they are used. Six make a 3 by 2 grid, the screen's own shape. */
  workspaces: 6,
  terminal: "foot",
  /** What Super+Shift+B and Super+Shift+F start: of each, the first that is installed. */
  browser: ["chromium", "google-chrome-stable"],
  files: ["folio", "nautilus"],
  /**
   * What "Send to Claude" on a selection of the canvas runs in a new terminal,
   * and where: {picture} is the picture of the selection, as it lies from
   * that directory.
   */
  claude: ["claude", "Look at {picture} and help with what it shows. If a note is written in it, do what the note says."],
  claudeDirectory: "~",
  terminalFontSize: 9,
  /** How see-through terminals are, as Omarchy's are. */
  terminalOpacity: 0.94,
};

export type Config = typeof config;
