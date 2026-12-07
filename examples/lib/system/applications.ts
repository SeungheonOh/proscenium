import { existsSync, watch, type FSWatcher } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { useSyncExternalStore } from "react";
import { launch } from "proscenium";
import { debounced, Source } from "./source.js";

/** An installed application, from its desktop entry. */
export interface ApplicationInfo {
  /** The desktop file id, e.g. "org.gnome.Nautilus". */
  id: string;
  name: string;
  /** Its generic name or comment. */
  detail: string;
  /** Its icon: a theme icon name or a file path, or "". */
  icon: string;
  path: string;
  /** The entry's own fields, for searching and for matching windows to it (the dock's). */
  genericName?: string;
  comment?: string;
  keywords?: readonly string[];
  categories?: readonly string[];
  /** StartupWMClass: the app id its windows carry, where that is not the entry's id. */
  wmClass?: string;
  exec?: string;
  /** Whether it runs in a terminal. */
  terminal?: boolean;
  /** X-Omarchy-Dock-Click: how a dock click on the running app answers ("new", "workspace"), or "". */
  dockClick?: string;
}

function applicationDirectories(): string[] {
  const home = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
  const data = process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share";
  const roots = [home, ...data.split(":")].filter((root) => root.startsWith("/"));
  return [...new Set(roots)].map((root) => join(root, "applications"));
}

/** The [Desktop Entry] group of a desktop file. */
function desktopEntry(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  let inside = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("[")) {
      if (inside) break;
      inside = line.trim() === "[Desktop Entry]";
    } else if (inside && line.includes("=")) {
      const equals = line.indexOf("=");
      fields.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
    }
  }
  return fields;
}

/** A desktop entry's list field, "a;b;" as ["a", "b"]. */
const list = (value: string | undefined) => (value ?? "").split(";").map((each) => each.trim()).filter(Boolean);

async function scanApplications(): Promise<ApplicationInfo[]> {
  // Earlier directories win: a user's entry hides, or replaces, a system one with the same id.
  const seen = new Set<string>();
  const applications: ApplicationInfo[] = [];
  for (const directory of applicationDirectories()) {
    const files = await readdir(directory).catch(() => [] as string[]);
    for (const file of files.filter((name) => name.endsWith(".desktop")).sort()) {
      const id = file.slice(0, -".desktop".length);
      if (seen.has(id)) continue;
      seen.add(id);
      const path = join(directory, file);
      const entry = desktopEntry(await readFile(path, "utf8").catch(() => ""));
      const name = entry.get("Name");
      if (entry.get("Type") !== "Application" || !name || !entry.get("Exec")) continue;
      if (entry.get("Hidden") === "true" || entry.get("NoDisplay") === "true") continue;
      applications.push({
        id,
        name,
        detail: entry.get("GenericName") ?? entry.get("Comment") ?? "",
        icon: entry.get("Icon") ?? "",
        path,
        genericName: entry.get("GenericName") ?? "",
        comment: entry.get("Comment") ?? "",
        keywords: list(entry.get("Keywords")),
        categories: list(entry.get("Categories")),
        wmClass: entry.get("StartupWMClass") ?? "",
        exec: entry.get("Exec") ?? "",
        terminal: entry.get("Terminal") === "true",
        dockClick: entry.get("X-Omarchy-Dock-Click") ?? "",
      });
    }
  }
  return applications.sort((left, right) => left.name.localeCompare(right.name));
}

const applications = new Source<ApplicationInfo[]>([], (source) => {
  const refresh = debounced(() => void scanApplications().then((found) => source.set(found)), 300);
  refresh();
  // Installing or removing an application changes its directory.
  const watchers: FSWatcher[] = [];
  for (const directory of applicationDirectories()) {
    try {
      watchers.push(watch(directory, refresh).on("error", () => undefined));
    } catch {
      // A directory that does not exist has nothing to watch.
    }
  }
  return () => watchers.forEach((watcher) => watcher.close());
});

/** Installed applications by name, kept current while anything reads them. */
export function useApplications(): readonly ApplicationInfo[] {
  return useSyncExternalStore(applications.subscribe, applications.read);
}

const iconRoots = () => {
  const data = [
    process.env.XDG_DATA_HOME || join(homedir(), ".local/share"),
    ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
  ];
  return { themes: [join(homedir(), ".icons"), ...data.map((directory) => join(directory, "icons"))], data };
};
/** Applications install their icons into hicolor; a few only into a desktop's theme. */
const iconThemes = ["hicolor", "Adwaita"];
const iconSizes = ["48x48", "64x64", "128x128", "256x256", "scalable", "32x32"];
const iconFiles = new Map<string, string | null>();
/** The sizes to try for an icon shown large: a vector first, then the biggest pictures. */
const largeIconSizes = ["scalable", "256x256", "512x512", "128x128", "96x96", "64x64", "48x48", "32x32"];
const largeIconFiles = new Map<string, string | null>();

/** The file of ICON, a theme icon name or a path, as applications name them; null if none. */
export function iconFile(icon: string): string | null {
  return findIcon(icon, iconSizes, iconFiles);
}

/**
 * The file of ICON for drawing it large (a dock's, an app grid's): a vector, or
 * the largest picture there is, so it stays sharp at 56 pixels and magnified.
 */
export function largeIconFile(icon: string): string | null {
  return findIcon(icon, largeIconSizes, largeIconFiles);
}

function findIcon(icon: string, sizes: readonly string[], cache: Map<string, string | null>): string | null {
  if (!icon) return null;
  const known = cache.get(icon);
  if (known !== undefined) return known;
  let found: string | null = null;
  if (icon.startsWith("/")) found = existsSync(icon) ? icon : null;
  else {
    const { themes, data } = iconRoots();
    search: for (const root of themes) {
      for (const theme of iconThemes) {
        for (const size of sizes) {
          for (const extension of [".png", ".svg"]) {
            const path = join(root, theme, size, "apps", icon + extension);
            if (existsSync(path)) {
              found = path;
              break search;
            }
          }
        }
      }
    }
    for (const directory of data) {
      if (found) break;
      for (const extension of [".png", ".svg"]) {
        const path = join(directory, "pixmaps", icon + extension);
        if (existsSync(path)) {
          found = path;
          break;
        }
      }
    }
  }
  cache.set(icon, found);
  return found;
}

/** Launch an installed application by its id, as its desktop entry says. */
export function launchApplication(id: string): void {
  const application = applications.value.find((candidate) => candidate.id === id);
  if (application) launch(["gio", "launch", application.path]);
}
