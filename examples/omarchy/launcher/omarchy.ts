/**
 * Omarchy's own commands, where Omarchy is installed: what the menu runs for
 * the entries that do the same here as under Hyprland (updates, security
 * setup, DNS, power), and the shell conditions that say whether an entry
 * shows and whether it is checked. A condition is asked in the background
 * and remembered, so the menu opens with the last answer at once and is
 * corrected when the new one comes.
 */

import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { launch } from "proscenium";
import type { SessionValue } from "../session.js";
import { openTerminal } from "../terminal.js";

/** Where Omarchy is installed, or null on a machine without it. */
export const omarchyPath: string | null = (() => {
  const path = process.env.OMARCHY_PATH ?? "/usr/share/omarchy";
  return existsSync(join(path, "bin")) ? path : null;
})();

/** Whether Omarchy's command NAME is installed. */
export function hasCommand(name: string): boolean {
  if (!omarchyPath) return false;
  try {
    accessSync(join(omarchyPath, "bin", name), constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The environment Omarchy's commands expect: their directory on PATH, and OMARCHY_PATH. */
function environment(): NodeJS.ProcessEnv {
  if (!omarchyPath) return process.env;
  return { ...process.env, OMARCHY_PATH: omarchyPath, PATH: `${join(omarchyPath, "bin")}:${process.env.PATH ?? ""}` };
}

/** Runs the shell COMMAND (Omarchy's commands by name) in the background, as a menu entry does. */
export function run(command: string): void {
  if (!omarchyPath) return;
  launch(["env", `OMARCHY_PATH=${omarchyPath}`, `PATH=${join(omarchyPath, "bin")}:${process.env.PATH ?? ""}`, "bash", "-c", command]);
}

/**
 * Runs the shell COMMAND in a floating terminal that waits for a key when it
 * ends: what Omarchy's omarchy-launch-floating-terminal-with-presentation does
 * for setup and updates.
 */
export function runInTerminal(session: SessionValue, command: string, title: string): void {
  session.close();
  if (!omarchyPath) return;
  const path = `export OMARCHY_PATH='${omarchyPath}' PATH='${join(omarchyPath, "bin")}':"$PATH"`;
  openTerminal(session.theme, { run: `${path}; ${command}`, hold: true, floating: true, title });
}

/** Opens URL as a web app, as Omarchy's Learn entries do. */
export function openWebApp(session: SessionValue, url: string): void {
  session.close();
  if (hasCommand("omarchy-launch-webapp")) run(`omarchy-launch-webapp '${url}'`);
  else launch(["xdg-open", url]);
}

/** Answers to conditions asked before, by their command. */
const answers = new Map<string, string | null>();
const asking = new Set<string>();
const listeners = new Set<() => void>();

/** Subscribes to new answers. */
export function onAnswers(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Asks the shell conditions COMMANDS again in the background; listeners hear of answers that changed. */
export function refresh(commands: Iterable<string>): void {
  if (!omarchyPath) return;
  for (const command of commands) {
    if (asking.has(command)) continue;
    asking.add(command);
    execFile("bash", ["-c", command], { env: environment(), timeout: 5000 }, (error, stdout) => {
      asking.delete(command);
      const answer = error ? null : stdout.trim();
      if (answers.get(command) === answer) return;
      answers.set(command, answer);
      for (const listener of listeners) listener();
    });
  }
}

/** What the shell COMMAND printed when last asked, trimmed; null if it failed, undefined before it answered. */
export function answer(command: string): string | null | undefined {
  return answers.get(command);
}

/** Whether the shell condition COMMAND held when last asked; GUESS before it answered. */
export function holds(command: string, guess = false): boolean {
  const said = answers.get(command);
  return said === undefined ? guess : said !== null;
}
