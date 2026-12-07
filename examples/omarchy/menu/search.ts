import { menus, placed, type Entry, type Placed } from "./catalog.js";

/** A row of the menu: an entry, the path breadcrumb under it, and whether it came from a deeper submenu. */
export interface MenuRow {
  entry: Entry;
  detail: string;
  deeper: boolean;
}

const token = (value: string) => value.replace(/[._-]+/g, " ");
const leafOf = (id: string) => id.split(".").pop() ?? id;

/** Searchable names for ENTRY: its label, final id token, and aliases. */
function nameText(entry: Entry): string {
  return [entry.label, token(leafOf(entry.id)), ...(entry.aliases ?? []).map(token)].join(" ").toLowerCase();
}

const words = (text: string) => text.toLowerCase().split(/\s+/);

/** True if every word of QUERY matches ENTRY's names or whole words of its description. */
function matches(entry: Entry, query: string): boolean {
  const names = nameText(entry);
  const described = words(entry.description ?? "");
  return words(query.trim()).every((term) => !term || names.includes(term) || described.includes(term));
}

/**
 * Search relevance score (lower sorts first), mirroring Omarchy's MenuModel.js.
 */
function scoreOf(entry: Entry, at: Placed, query: string): number {
  const needle = query.trim().toLowerCase();
  const label = entry.label.toLowerCase();
  const app = entry.application !== undefined;
  let score = 80;
  if (label === needle) score = at.parent === "root" ? 2 : 0;
  else if (app && label.split(/\s+/).includes(needle)) score = 0;
  else if (label.startsWith(needle)) score = 10;
  else if (app && label.split(/\s+/).some((word) => word.startsWith(needle))) score = 12;
  else if (label.includes(needle)) score = 30;
  else if (nameText(entry).includes(needle)) score = 40;
  else if (words(needle).every((term) => words(entry.description ?? "").includes(term))) score = 60;
  if (app) score -= 5;
  return score * 10_000_000 + at.depth * 100_000 + (entry.children ? 0 : 50_000) + at.order;
}

/** Breadcrumb path above ID for search results. */
function pathOf(id: string): string {
  const labels: string[] = [];
  for (let at = placed.get(placed.get(id)?.parent ?? ""); at; at = placed.get(at.parent)) labels.unshift(at.entry.label);
  return labels.join(" › ");
}

/** Returns all visible entries and apps matching QUERY under menu ID, sorted by relevance. */
export function searchMenu(
  id: string,
  query: string,
  visible: (entry: Entry) => boolean,
  apps: readonly Entry[],
): MenuRow[] {
  const current: { row: MenuRow; score: number }[] = [];
  const deeper: { row: MenuRow; score: number }[] = [];
  const visit = (menu: Entry) => {
    for (const child of menu.children ?? []) {
      if (!visible(child)) continue;
      const at = placed.get(child.id)!;
      if (matches(child, query)) {
        const row = { entry: child, detail: pathOf(child.id), deeper: menu.id !== id };
        (menu.id === id ? current : deeper).push({ row, score: scoreOf(child, at, query) });
      }
      if (child.alt && visible(child.alt) && matches(child.alt, query)) {
        const row = { entry: child.alt, detail: pathOf(child.alt.id), deeper: menu.id !== id };
        (menu.id === id ? current : deeper).push({ row, score: scoreOf(child.alt, placed.get(child.alt.id)!, query) });
      }
      if (child.children) visit(child);
    }
    if (menu.id === "root") {
      const at: Placed = { entry: menu, parent: "apps", depth: 1, order: 0 };
      for (const app of apps) {
        if (!matches(app, query)) continue;
        const row = { entry: app, detail: "Apps", deeper: id === "root" };
        (id === "root" ? deeper : current).push({ row, score: scoreOf(app, at, query) });
      }
    }
  };
  visit(menus.get(id)!);
  const order = (a: { row: MenuRow; score: number }, b: { row: MenuRow; score: number }) =>
    a.score - b.score || a.row.detail.localeCompare(b.row.detail);
  const here = current.sort(order).map((each) => ({ ...each.row, deeper: false }));
  const below = deeper.sort(order).map((each) => each.row);
  return [...here, ...below];
}
