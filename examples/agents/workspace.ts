// Pure per-workspace path normalization, ownership resolution, and switcher menu builders.

import { basename } from "node:path";
import type { WorkspaceOption } from "./runtime.js";

export function normalizeDir(dir: string): string {
  const clean = dir.trim().replace(/\/+$/, "");
  return clean || "/";
}

export function expandWorkspacePath(raw: string, homeDir: string): string {
  const trimmed = raw.trim();
  const home = normalizeDir(homeDir);
  if (!trimmed) return "";
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/")) {
    return normalizeDir(`${home}/${trimmed.slice(2)}`);
  }
  return normalizeDir(trimmed);
}

function crossesNestedWorktree(relSuffix: string): boolean {
  return (
    relSuffix.startsWith(".claude/worktrees") ||
    relSuffix.startsWith(".worktrees") ||
    relSuffix.includes("/.claude/worktrees/") ||
    relSuffix.includes("/.worktrees/")
  );
}

export function resolveOwnerWorkspace(
  cwd: string | null | undefined,
  knownWorkspaces: readonly string[],
  fallbackWorkspace: string,
): string {
  const fallback = normalizeDir(fallbackWorkspace);
  if (!cwd || !cwd.trim()) return fallback;
  const cleanCwd = normalizeDir(cwd);

  const unique = new Set<string>();
  for (const ws of knownWorkspaces) {
    if (ws && ws.trim()) unique.add(normalizeDir(ws));
  }
  unique.add(fallback);

  for (const ws of unique) {
    if (cleanCwd === ws) return ws;
  }

  let bestWs: string | null = null;
  for (const ws of unique) {
    const prefix = ws === "/" ? "/" : `${ws}/`;
    if (!cleanCwd.startsWith(prefix)) continue;
    const rel = cleanCwd.slice(prefix.length);
    if (crossesNestedWorktree(rel)) continue;
    if (bestWs === null || ws.length > bestWs.length) {
      bestWs = ws;
    }
  }

  return bestWs ?? fallback;
}

export interface WorkspaceMenuItemSpec {
  path: string;
  label: string;
  checked: boolean;
  saved: boolean;
  detail?: string;
}

export function buildWorkspaceMenuItems(opts: {
  activeWorkspace: string;
  activeMainRoot: string | null;
  activeRepoWorktreePaths: ReadonlySet<string>;
  discovered: readonly WorkspaceOption[];
  recentWorkspaces: readonly string[];
  savedWorkspaces?: readonly string[];
  tabCounts: ReadonlyMap<string, number>;
  homeDir: string;
  maxItems?: number;
}): WorkspaceMenuItemSpec[] {
  const activeWs = normalizeDir(opts.activeWorkspace);
  const home = normalizeDir(opts.homeDir);
  const activeMain = opts.activeMainRoot ? normalizeDir(opts.activeMainRoot) : null;
  const maxItems = Math.max(4, opts.maxItems ?? 14);
  const linkedWorktrees = new Set<string>();
  for (const wt of opts.activeRepoWorktreePaths) {
    const norm = normalizeDir(wt);
    if (norm !== activeMain) {
      linkedWorktrees.add(norm);
    }
  }

  const savedSet = new Set<string>();
  for (const s of opts.savedWorkspaces ?? []) {
    if (s && s.trim()) savedSet.add(expandWorkspacePath(s, home));
  }

  const labelByPath = new Map<string, string>();
  for (const d of opts.discovered) {
    const norm = normalizeDir(d.path);
    if (!labelByPath.has(norm)) labelByPath.set(norm, d.label);
  }

  const orderedPaths: string[] = [];
  const seen = new Set<string>();
  const push = (rawPath: string | null | undefined, excludeLinked = true) => {
    if (!rawPath || !rawPath.trim()) return;
    const norm = expandWorkspacePath(rawPath, home);
    if (!norm || seen.has(norm)) return;
    if (excludeLinked && linkedWorktrees.has(norm)) return;
    seen.add(norm);
    orderedPaths.push(norm);
  };

  // 1. Always show the current project first (main root if inside a linked worktree).
  push(activeMain ?? activeWs, false);

  // 2. Always preserve ALL user-added/saved workspaces so switching away never drops them.
  for (const saved of opts.savedWorkspaces ?? []) {
    push(saved, true);
  }

  // 3. Collect remaining unique discovered and recent workspaces, reserving slots so
  //    recently-opened workspaces are never evicted by a large ~/fun discovered list.
  const remainingRecent: string[] = [];
  const recentSeen = new Set<string>(seen);
  for (const recent of opts.recentWorkspaces) {
    if (!recent || !recent.trim()) continue;
    const norm = expandWorkspacePath(recent, home);
    if (!norm || recentSeen.has(norm) || linkedWorktrees.has(norm)) continue;
    recentSeen.add(norm);
    remainingRecent.push(norm);
  }

  const remainingDiscovered: string[] = [];
  const discSeen = new Set<string>(seen);
  for (const d of opts.discovered) {
    if (!d.path || !d.path.trim()) continue;
    const norm = expandWorkspacePath(d.path, home);
    if (!norm || discSeen.has(norm) || linkedWorktrees.has(norm)) continue;
    discSeen.add(norm);
    remainingDiscovered.push(norm);
  }

  const remainingBudget = Math.max(0, maxItems - orderedPaths.length);
  const recentOnlyCount = remainingRecent.filter((p) => !discSeen.has(p)).length;
  const discoveredQuota = Math.max(0, remainingBudget - Math.min(remainingBudget, recentOnlyCount));

  let addedDiscovered = 0;
  for (const path of remainingDiscovered) {
    if (addedDiscovered >= discoveredQuota && !remainingRecent.includes(path)) continue;
    push(path, true);
    addedDiscovered++;
  }
  for (const path of remainingRecent) {
    if (orderedPaths.length >= maxItems && !savedSet.has(path)) break;
    push(path, true);
  }
  // Fill any leftover budget with remaining discovered entries.
  for (const path of remainingDiscovered) {
    if (orderedPaths.length >= maxItems) break;
    push(path, true);
  }

  return orderedPaths.map((path) => {
    const label =
      path === home ? "~ Home" : (labelByPath.get(path) || basename(path) || path);
    const tabs = opts.tabCounts.get(path) ?? 0;
    const isCurrent =
      path === activeWs || (activeMain !== null && path === activeMain && linkedWorktrees.has(activeWs));
    return {
      path,
      label,
      checked: isCurrent,
      saved: savedSet.has(path),
      detail: tabs > 0 ? `${tabs} ${tabs === 1 ? "tab" : "tabs"}` : undefined,
    };
  });
}

export function mergeWorkspaceOptions(opts: {
  activeWorkspace: string;
  savedWorkspaces: readonly string[];
  recentWorkspaces: readonly string[];
  discovered: readonly WorkspaceOption[];
  homeDir: string;
  limit?: number;
}): WorkspaceOption[] {
  const home = normalizeDir(opts.homeDir);
  const limit = opts.limit ?? 12;
  const labelByPath = new Map<string, string>();
  for (const d of opts.discovered) {
    const norm = expandWorkspacePath(d.path, home);
    if (norm && !labelByPath.has(norm)) labelByPath.set(norm, d.label);
  }

  const out: WorkspaceOption[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    if (!raw || !raw.trim()) return;
    const norm = expandWorkspacePath(raw, home);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    const label = norm === home ? "~ Home" : (labelByPath.get(norm) || basename(norm) || norm);
    out.push({ path: norm, label });
  };

  add(opts.activeWorkspace);
  for (const s of opts.savedWorkspaces) add(s);
  for (const r of opts.recentWorkspaces) add(r);
  for (const d of opts.discovered) add(d.path);
  return out.slice(0, Math.max(limit, opts.savedWorkspaces.length + 1));
}
