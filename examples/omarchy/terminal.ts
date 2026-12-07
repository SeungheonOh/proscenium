/**
 * Terminals in the theme's colors. foot reads its colors when it starts, so a
 * new terminal is started with the theme's; running ones are recolored the way
 * Omarchy's theme switch does it, by writing the color escape sequences to each
 * terminal's tty.
 */

import { mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFile } from "node:fs";
import { dirname, join } from "node:path";
import { launch } from "proscenium";
import aboutPath from "./about/fastfetch.jsonc?url";
import { config } from "./config.js";
import type { Palette } from "./themes.js";

/** Where each terminal's shell notes its tty, by its process id. */
const runtime = process.env.XDG_RUNTIME_DIR ?? "/tmp";
const ttys = join(runtime, "proscenium-omarchy-ttys");

/** Where the current theme's name is noted, for the About screen to print. */
const themeNote = join(runtime, "proscenium-omarchy-theme");

/** Commands the shell adds to its terminals: `fastfetch` as Omarchy's About screen. */
const commands = join(dirname(aboutPath), "bin");

/** The application id of terminals that open floating and centered, as Omarchy's About does. */
export const floatingAppId = "org.omarchy.floating";

/** Whether a window with this application id is one of the shell's terminals. */
export const isTerminal = (appId: string) => appId === config.terminal || appId === floatingAppId;

const hex = (color: string) => color.replace("#", "").slice(0, 6);

/** foot's sixteen colors from a theme, as Omarchy's foot.ini template maps them. */
function sixteen(theme: Palette): string[] {
  return [
    theme.background, theme.red, theme.green, theme.yellow, theme.blue, theme.magenta, theme.cyan, theme.foreground,
    theme.muted, theme.brightRed, theme.brightGreen, theme.brightYellow, theme.brightBlue, theme.brightMagenta,
    theme.brightCyan, theme.brightForeground,
  ];
}

function footOptions(theme: Palette): string[] {
  const colors = sixteen(theme);
  const set = (key: string, value: string) => ["-o", `colors-dark.${key}=${value}`];
  return [
    "-o", `main.font=${config.font}:size=${config.terminalFontSize}`,
    "-o", "main.pad=14x14",
    "-o", "main.initial-color-theme=dark",
    "-o", "csd.preferred=none",
    "-o", "cursor.style=block",
    // As Omarchy's foot.ini: Shift+Insert pastes the clipboard, as the pickers press it to paste, and never the selection.
    "-o", "key-bindings.primary-paste=none",
    "-o", "key-bindings.clipboard-paste=Shift+Insert Control+Shift+v XF86Paste",
    ...set("alpha", String(config.terminalOpacity)),
    ...set("background", hex(theme.background)),
    ...set("foreground", hex(theme.foreground)),
    ...set("selection-background", hex(theme.selection)),
    ...set("selection-foreground", hex(theme.brightForeground)),
    ...colors.slice(0, 8).flatMap((color, index) => set(`regular${index}`, hex(color))),
    ...colors.slice(8).flatMap((color, index) => set(`bright${index}`, hex(color))),
  ];
}

export interface TerminalOptions {
  /** A command to run instead of the shell; the terminal closes when it ends unless `hold`. */
  run?: string;
  /** Keep the terminal open after `run` ends, until a key is pressed. */
  hold?: boolean;
  /** Open floating and centered instead of tiled. */
  floating?: boolean;
  title?: string;
  /** Where it starts; the home directory by default. */
  directory?: string;
}

/** Opens a terminal in THEME's colors. */
export function openTerminal(theme: Palette, { run, hold, floating, title, directory }: TerminalOptions = {}): void {
  mkdirSync(ttys, { recursive: true });
  noteTheme(theme);
  const shell = process.env.OMARCHY_SHELL ?? process.env.SHELL ?? "bash";
  const body = run ? (hold ? `${run}; read -rsn1` : run) : `exec ${shell}`;
  // The shell notes its tty first, so a theme change can find it.
  // (exec keeps the process id, so the note stays the shell's.)
  const script = `tty > "${ttys}/$$" 2>/dev/null; ${body}`;
  launch([
    "env",
    `PATH=${commands}:${process.env.PATH ?? ""}`,
    // For the About screen: foot is given its font on the command line, where fastfetch cannot read it.
    `OMARCHY_TERMINAL_FONT=${config.font} (${config.terminalFontSize}pt)`,
    config.terminal,
    "-D", directory ?? process.env.HOME ?? "/",
    ...(floating ? ["-a", floatingAppId] : []),
    ...(title ? ["-T", title] : []),
    ...footOptions(theme),
    // bash, for `read -n1` (a held command waits for any key).
    "bash", "-c", script,
  ]);
}

/**
 * The directory a terminal opened over the window of process PID starts in, as
 * omarchy-cmd-terminal-cwd finds it: Files' own, the folder it shows; else the
 * newest child of PID, if it is a shell (one /etc/shells names) leading its
 * own session on a terminal, as a terminal's shell does, where that shell is
 * now. Anything else (a browser's helper, no window) opens in the home directory.
 */
export function directoryOf(pid: number | undefined): string {
  const home = process.env.HOME ?? "/";
  if (!pid) return home;
  const proc = `/proc/${pid}`;
  try {
    if (readlinkSync(`${proc}/exe`).endsWith("/folio")) return directory(realpathSync(`${proc}/cwd`)) ?? home;
    // The newest child, from the kernel's lists of each thread's children.
    let shell = 0;
    for (const task of readdirSync(`${proc}/task`)) {
      for (const child of readFileSync(`${proc}/task/${task}/children`, "utf8").split(" ")) shell = Math.max(shell, Number(child) || 0);
    }
    if (shell === 0) return home;
    const stat = readFileSync(`/proc/${shell}/stat`, "utf8");
    const [, , , session, tty] = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
    if (Number(session) !== shell || Number(tty) === 0) return home;
    const program = realpathSync(`/proc/${shell}/exe`);
    if (!readFileSync("/etc/shells", "utf8").split("\n").includes(program)) return home;
    return directory(realpathSync(`/proc/${shell}/cwd`)) ?? home;
  } catch {
    return home;
  }
}

function directory(path: string): string | null {
  try {
    return statSync(path).isDirectory() ? path : null;
  } catch {
    return null;
  }
}

function noteTheme(theme: Palette): void {
  writeFile(themeNote, theme.name + "\n", () => {});
}

/** Recolors every running terminal to THEME. */
export function recolorTerminals(theme: Palette): void {
  noteTheme(theme);
  let names: string[];
  try {
    names = readdirSync(ttys);
  } catch {
    return;
  }
  const osc = (code: string) => `\x1b]${code}\x1b\\`;
  const sequence = [
    ...sixteen(theme).map((color, index) => osc(`4;${index};#${hex(color)}`)),
    osc(`10;#${hex(theme.foreground)}`),
    osc(`11;#${hex(theme.background)}`),
    osc(`12;#${hex(theme.brightForeground)}`),
    osc(`17;#${hex(theme.selection)}`),
    osc(`19;#${hex(theme.brightForeground)}`),
  ].join("");
  for (const name of names) {
    const note = join(ttys, name);
    let tty = "";
    try {
      tty = readFileSync(note, "utf8").trim();
    } catch {
      continue;
    }
    // A terminal that has closed leaves its note behind; its tty may since be another's, so check the process.
    let alive = false;
    try {
      alive = readFileSync(`/proc/${name}/stat`, "utf8").length > 0;
    } catch {
      alive = false;
    }
    if (!alive || !tty.startsWith("/dev/pts/")) {
      rmSync(note, { force: true });
      continue;
    }
    writeFile(tty, sequence, () => {});
  }
}
