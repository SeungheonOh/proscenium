/**
 * Omarchy's launch-or-focus keys (bindings/applications.lua and
 * bindings/regions/global.lua, the ones with `focus`): a window that is
 * already there is shown and focused, on whatever workspace it is, else the
 * app starts. Omarchy's omarchy-launch-or-focus asks Hyprland for the windows;
 * here the shell knows them, and matches the pattern as the script does, as a
 * whole word of the window's class or title, in any case.
 *
 * Each is bound where it can run: Obsidian where it is installed, the music
 * TUI and the web apps where Omarchy's launchers are.
 */

import { launch, Shortcut } from "proscenium";
import { useMeta, type MetaContextValue } from "../meta/MetaProvider.js";
import { hasCommand, run } from "./launcher/omarchy.js";
import { onPath } from "./launcher/actions.js";
import { useLocked } from "./Lock.js";

/** Shows and focuses the first window whose class or title has PATTERN as a word, else runs START. */
export function launchOrFocus(meta: MetaContextValue, pattern: string, start: () => void): void {
  let matches: RegExp;
  try {
    const anchored = pattern.startsWith("^") || pattern.endsWith("$");
    matches = new RegExp(anchored ? pattern : `\\b${pattern}\\b`, "i");
  } catch {
    return;
  }
  for (const [id, info] of meta.windows) {
    if (!meta.present.has(id) || !(matches.test(info.appId) || matches.test(info.title))) continue;
    meta.reveal(id);
    return;
  }
  start();
}

export interface AppKey {
  keys: string;
  label: string;
  /** The window pattern, as Omarchy's binding gives it. */
  pattern: string;
  start: () => void;
  /** Whether it can start here. */
  can: () => boolean;
}

const webApp = (keys: string, label: string, name: string, url: string): AppKey => ({
  keys,
  label,
  pattern: name,
  start: () => run(`omarchy-launch-webapp '${url}'`),
  can: () => hasCommand("omarchy-launch-webapp"),
});

const appKeys: readonly AppKey[] = [
  // { tui = "cliamp", focus = true }: omarchy-launch-or-focus-tui, its window named org.omarchy.cliamp.
  {
    keys: "Super+Shift+Alt+M",
    label: "cliamp, the music player; brought forward if open",
    pattern: "org\\.omarchy\\.cliamp",
    start: () => run("omarchy-launch-tui cliamp"),
    can: () => hasCommand("omarchy-launch-tui") && onPath("cliamp"),
  },
  { keys: "Super+Shift+O", label: "Obsidian; brought forward if open", pattern: "^obsidian$", start: () => launch(["obsidian"]), can: () => onPath("obsidian") },
  webApp("Super+Shift+Alt+G", "WhatsApp; brought forward if open", "WhatsApp", "https://web.whatsapp.com/"),
  webApp("Super+Shift+Ctrl+G", "Google Messages; brought forward if open", "Google Messages", "https://messages.google.com/web/conversations"),
  webApp("Super+Shift+P", "Google Photos; brought forward if open", "Google Photos", "https://photos.google.com/"),
  webApp("Super+Shift+S", "Google Maps; brought forward if open", "Google Maps", "https://maps.google.com/"),
];

/** Which of them can start on this machine: asked once, as Omarchy's config is read once. */
export const usableAppKeys = appKeys.filter((each) => each.can());

export function AppKeys() {
  const meta = useMeta();
  const locked = useLocked();
  if (locked) return null;
  return (
    <>
      {usableAppKeys.map((each) => (
        <Shortcut key={each.keys} keys={each.keys} onPress={() => launchOrFocus(meta, each.pattern, each.start)} />
      ))}
    </>
  );
}
