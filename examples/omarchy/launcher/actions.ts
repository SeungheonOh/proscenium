/**
 * Things the menu and the launcher both do: take a screenshot, show the About
 * screen, open a bar popup, step to the next theme; and the keys they show
 * beside what has some.
 */

import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { launch } from "proscenium";
import { launchApplication } from "../../lib/system/applications.js";
import { config } from "../config.js";
import type { SessionValue } from "../session.js";
import { openTerminal } from "../terminal.js";
import { themes, type Palette } from "../themes.js";

/** Starts the app with desktop id ID: the shell's own terminal and browser for Omarchy's Terminal and Browser. */
export function launchApp(id: string, theme: Palette): void {
  if (id === "omarchy-terminal") openTerminal(theme);
  else if (id === "omarchy-browser") launch([installed(config.browser)]);
  else launchApplication(id);
}

/** Whether COMMAND is a program on PATH. */
export function onPath(command: string): boolean {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    try {
      accessSync(join(directory, command), constants.X_OK);
      return true;
    } catch {
      // Not in this directory.
    }
  }
  return false;
}

/** The first of PROGRAMS that is installed, as config.ts lists a browser or a file manager; the first where none is. */
export function installed(programs: readonly string[]): string {
  return programs.find(onPath) ?? programs[0];
}

/** Whether the About screen can be shown: it is fastfetch in a terminal. */
export const hasAbout = onPath("fastfetch");

/** Omarchy's About: fastfetch in a floating terminal, open until a key is pressed. */
export function showAbout(session: SessionValue): void {
  session.close();
  openTerminal(session.theme, { run: "fastfetch", hold: true, floating: true, title: "About" });
}

/** How long a closing surface takes to leave the screen, so it is not in the picture. */
export const surfaceGone = 320;

/**
 * How long a moving selection rests on a row before the whole desktop previews it (a theme, a background). A preview
 * redraws everything; the selection's own frame comes first, and a run of keys previews only the row it stops on.
 */
export const previewRest = 100;

/** Opens the chooser for a picture of the screen (Capture.tsx), in place of the surface that asked for it. */
export function takeScreenshot(session: SessionValue): void {
  session.open({ kind: "capture", mode: "picture" });
}

/** The theme after the current one, around the list. */
export function nextTheme(session: SessionValue): void {
  const index = themes.findIndex((each) => each.id === session.theme.id);
  session.setTheme(themes[(index + 1) % themes.length]!.id);
}
