// Pure per-workspace path normalization, ownership resolution, and switcher menu builders.

import { basename } from "node:path";
import type { WorkspaceOption } from "./runtime.js";

export function normalizeDir(dir: string): string {
  const clean = dir.trim().replace(/\/+$/, "");
  return clean || "/";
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
  detail?: string;
}

export function buildWorkspaceMenuItems(opts: {
  activeWorkspace: string;
  activeMainRoot: string | null;
  activeRepoWorktreePaths: ReadonlySet<string>;
  discovered: readonly WorkspaceOption[];
  recentWorkspaces: readonly string[];
  tabCounts: ReadonlyMap<string, number>;
  homeDir: string;
}): WorkspaceMenuItemSpec[] {
  const activeWs = normalizeDir(opts.activeWorkspace);
  const home = normalizeDir(opts.homeDir);
  const activeMain = opts.activeMainRoot ? normalizeDir(opts.activeMainRoot) : null;
  const linkedWorktrees = new Set<string>();
  for (const wt of opts.activeRepoWorktreePaths) {
    const norm = normalizeDir(wt);
    if (norm !== activeMain) {
      linkedWorktrees.add(norm);
    }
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
    const norm = normalizeDir(rawPath);
    if (seen.has(norm)) return;
    if (excludeLinked && linkedWorktrees.has(norm)) return;
    seen.add(norm);
    orderedPaths.push(norm);
  };

  // Show the current project (main root if inside a linked worktree, else active workspace) first,
  // followed by all discovered projects and recently visited standalone workspaces.
  push(activeMain ?? activeWs, false);
  for (const d of opts.discovered) {
    push(d.path, true);
  }
  for (const recent of opts.recentWorkspaces) {
    push(recent, true);
  }

  return orderedPaths.slice(0, 10).map((path) => {
    const label =
      path === home ? "~ Home" : (labelByPath.get(path) || basename(path) || path);
    const tabs = opts.tabCounts.get(path) ?? 0;
    const isCurrent = path === activeWs || (activeMain !== null && path === activeMain && linkedWorktrees.has(activeWs));
    return {
      path,
      label,
      checked: isCurrent,
      detail: tabs > 0 ? `${tabs} ${tabs === 1 ? "tab" : "tabs"}` : undefined,
    };
  });
}
