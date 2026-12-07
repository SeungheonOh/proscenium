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
  /**
   * Resizing with the pointer, as Hyprland's resize_on_border (which Omarchy
   * turns on): the gap between two tiles takes hold of the line between them,
   * where two lines meet both at once, and a floating window has a band this
   * many pixels past its border, Hyprland's extend_border_grab_area. A double
   * click on a line puts it back halfway, past Hyprland.
   */
  resizeOnBorder: true,
  borderGrabArea: 8,
  resetOnDoubleClick: true,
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
   * How the screen gets from one workspace to the next. "slide" flies the
   * camera across the workspaces, which lie side by side as a grid; "fade"
   * stays put and crossfades to the next in a fifth of a second; "none"
   * changes at once, as Omarchy's own Hyprland does. OMARCHY_WORKSPACE_MOTION
   * overrides it.
   */
  workspaceMotion: "slide",
  /**
   * What plays over that change, and over going out to the canvas and back.
   * "none" is nothing, and "zoom" the canvas's plain flight; "glitch",
   * "pixel", "dither", "warp", "dots", "ripple", "tape", "swirl", "slats",
   * "prism", "tube" and "facet" are shaders (shaders.ts). Over a fade or no
   * motion the workspace changes under the effect at its height. Or GLSL here
   * too: `vec4 paint(vec2 p)`, with `backdrop(p)` the screen at P and `go`
   * the play from 0 to 1. OMARCHY_WORKSPACE_EFFECT and OMARCHY_CANVAS_EFFECT
   * override them.
   */
  workspaceEffect: "none",
  canvasEffect: "zoom",
  /**
   * How fast all of those play, and the camera's flight with them: 1 as they
   * were made, 0.5 at half speed, to look at one. OMARCHY_EFFECT_SPEED
   * overrides it.
   */
  effectSpeed: 1,

  /** The bar's height at font size 12; it grows with the font. */
  barHeight: 26,
  /**
   * What is behind the bar's items: "glass", the theme's color over the
   * wallpaper blurred; "clear", nothing, Omarchy's own default; or "solid",
   * the theme's color. A double click on empty bar steps through them for the
   * session. OMARCHY_BAR_BACKGROUND overrides it.
   */
  barBackground: (process.env.OMARCHY_BAR_BACKGROUND ?? "glass") as "glass" | "clear" | "solid",
  /** The shell's font, and the size everything else is measured from. OMARCHY_FONT_SIZE overrides it. */
  font: "JetBrainsMono Nerd Font",
  fontSize: Number(process.env.OMARCHY_FONT_SIZE) || 12,
  /**
   * Whether popups, menus and the launcher are frosted glass, what is behind
   * them showing through as soft color; false draws them as Omarchy does,
   * flat and opaque. OMARCHY_GLASS=0 turns it off.
   */
  glass: process.env.OMARCHY_GLASS !== "0",
  /** Whether what floats casts a soft shadow; Omarchy's lie flat. OMARCHY_DEPTH=0 turns it off. */
  depth: process.env.OMARCHY_DEPTH !== "0",
  /**
   * Motion off: everything the shell animates happens at once, as with
   * `omarchy toggle animations` for a machine that draws on its processor.
   * OMARCHY_REDUCED_MOTION=1 turns it on.
   */
  reducedMotion: process.env.OMARCHY_REDUCED_MOTION === "1",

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
  /**
   * Which windows the compositor draws see-through. "own": only those
   * Super+Backspace makes so, terminals being see-through by their own
   * terminalOpacity above. "omarchy": as Omarchy's Hyprland, terminals and the
   * apps its rules name (rules.ts) at 0.985 focused and 0.96 not, and
   * Super+Backspace opts any other in or out; set terminalOpacity to 1 and
   * blur to 0 for its look.
   */
  windowOpacity: "own" as "own" | "omarchy",

  /**
   * Keys, the cursor and touchpads, as Omarchy's input.lua and looknfeel.lua
   * set them: a held key repeats 40 times a second after 250 ms, Num Lock
   * starts on, a key hides the cursor until the pointer moves, and a touchpad
   * taps to click, clicks right with two fingers and middle with three, and
   * scrolls at 0.4. Natural scrolling is on, as ~/.config/hypr/input.lua turns
   * it on over Omarchy's off. Saved while the world runs, they apply at once.
   * Scrolling is set per device, as Hyprland's input { touchpad { } } and
   * input { } are: `touchpad` and `mouse` each give naturalScroll and
   * scrollFactor. Omarchy sets only the touchpad's (input.lua:95-97, natural
   * off and 0.4; the user's input.lua:77 turns natural on), so a mouse keeps
   * Hyprland's own, wheel turned as it is and factor 1. The flat naturalScroll
   * and scrollFactor are the touchpad's too, for a compositor that cannot set
   * them apart, where a mouse then keeps its defaults.
   * The keyboard's layout and options (Caps Lock as Control) are the
   * session's XKB_DEFAULT_LAYOUT and XKB_DEFAULT_OPTIONS.
   */
  input: {
    repeatRate: 40,
    repeatDelay: 250,
    numlock: true,
    hideCursorOnKey: true,
    naturalScroll: true,
    scrollFactor: 0.4,
    touchpad: { naturalScroll: true, scrollFactor: 0.4 },
    mouse: { naturalScroll: false, scrollFactor: 1 },
    tapToClick: true,
    clickfinger: true,
  },
  /**
   * Seconds without input before the screen locks, as Omarchy's shell.json
   * idle.lock; 0 never. A window that asks to stay awake (a video playing)
   * holds it off, and so does Stay Awake (Super+Ctrl+I, or the mug by the
   * clock). OMARCHY_IDLE_LOCK overrides it.
   */
  idleLock: process.env.OMARCHY_IDLE_LOCK ? Number(process.env.OMARCHY_IDLE_LOCK) : 300,

  /**
   * Seconds into the lock, and after the last input under it, before the
   * displays go dark, as Omarchy's lock does (plugins/lock/Service.qml,
   * idleBlankTimer: 5); 0 never. Any input lights them. OMARCHY_IDLE_BLANK overrides it.
   */
  idleBlank: process.env.OMARCHY_IDLE_BLANK ? Number(process.env.OMARCHY_IDLE_BLANK) : 5,

  /**
   * The dock at the bottom of the screen (Omarchy's plugins/dock), as Omarchy
   * 4.0 ships it; a phone gets its own instead. What the apps button's menu
   * and the icons' menus change is remembered over these.
   */
  dock: {
    /**
     * When it is out. "first-app": on an empty workspace, hiding once the
     * workspace has a window, back while the pointer is at the screen's bottom;
     * "always"; "hidden": only while the pointer is there; "off". A maximized
     * window hides it either way, and a fullscreen one covers it.
     * OMARCHY_DOCK_VISIBILITY overrides it.
     */
    visibility: (process.env.OMARCHY_DOCK_VISIBILITY ?? "first-app") as DockVisibility,
    /** Its shelf: "auto", glassy once the workspace has a window; "glassy"; or "none", the icons bare. */
    background: "auto" as DockBackground,
    /** Its apps, by desktop id, in order; one not installed is left out until it is. */
    pinned: ["folio", "omarchy-browser", "omarchy-terminal", "omarchy-agent", "omacalc", "omawrite", "cliamp", "Game Vibes"] as readonly string[],
  },
};

export type DockVisibility = "always" | "first-app" | "hidden" | "off";
export type DockBackground = "auto" | "glassy" | "none";

export type Config = typeof config;
