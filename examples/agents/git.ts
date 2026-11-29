// Zed-style Git repository, worktree, branch, ahead/behind, and operation state detection.

import { execFile } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { basename, join, resolve } from "node:path";

export type GitOperationState =
  | "rebasing"
  | "merging"
  | "cherry-picking"
  | "reverting"
  | "bisecting"
  | null;

export interface GitWorktreeInfo {
  path: string;
  head: string;
  shortHead: string;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
  isMain: boolean;
  isCurrent: boolean;
  name: string;
}

export interface GitBranchInfo {
  name: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  isCurrent: boolean;
  worktreePath: string | null;
  committerDate: number;
}

export interface RepoSnapshot {
  cwd: string;
  isRepo: boolean;
  root: string;
  mainRoot: string;
  gitDir: string | null;
  commonDir: string | null;
  repoName: string;
  worktreeName: string;
  linkedLabel: string;
  isLinkedWorktree: boolean;
  branch: string | null;
  shortHead: string | null;
  headLabel: string | null;
  detached: boolean;
  operation: GitOperationState;
  ahead: number;
  behind: number;
  upstream: string | null;
  worktrees: GitWorktreeInfo[];
  branches: GitBranchInfo[];
}

interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function execGit(cwd: string, args: string[], timeout = 5000): Promise<ExecResult> {
  return new Promise((done) => {
    execFile("git", ["-C", cwd, ...args], { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      done({
        ok: !err,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
      });
    });
  });
}

async function gitOut(cwd: string, args: string[]): Promise<string | null> {
  const res = await execGit(cwd, args);
  return res.ok ? res.stdout : null;
}

export function parseWorktreePorcelain(raw: string, currentRoot: string): GitWorktreeInfo[] {
  if (!raw.trim()) return [];
  const normalizedCurrent = resolve(currentRoot);
  const blocks = raw.trim().split(/\r?\n\r?\n+/);
  const items: GitWorktreeInfo[] = [];
  let mainAssigned = false;

  for (const block of blocks) {
    let path = "";
    let head = "";
    let branch: string | null = null;
    let detached = false;
    let bare = false;
    let locked = false;
    let prunable = false;

    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trimEnd();
      if (line.startsWith("worktree ")) {
        path = line.slice("worktree ".length).trim();
      } else if (line.startsWith("HEAD ")) {
        head = line.slice("HEAD ".length).trim();
      } else if (line.startsWith("branch ")) {
        const ref = line.slice("branch ".length).trim();
        branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
      } else if (line === "detached") {
        detached = true;
      } else if (line === "bare") {
        bare = true;
      } else if (line === "locked" || line.startsWith("locked ")) {
        locked = true;
      } else if (line === "prunable" || line.startsWith("prunable ")) {
        prunable = true;
      }
    }

    if (!path) continue;
    const absPath = resolve(path);
    const isMain = !bare && !mainAssigned;
    if (isMain) mainAssigned = true;

    items.push({
      path: absPath,
      head,
      shortHead: head.slice(0, 7),
      branch,
      detached,
      bare,
      locked,
      prunable,
      isMain,
      isCurrent: absPath === normalizedCurrent,
      name: basename(absPath) || absPath,
    });
  }

  return items;
}

export function parseAheadBehind(raw: string | null): { ahead: number; behind: number } {
  if (!raw) return { ahead: 0, behind: 0 };
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 2) return { ahead: 0, behind: 0 };
  const behind = Number(parts[0]);
  const ahead = Number(parts[1]);
  return {
    ahead: Number.isFinite(ahead) && ahead > 0 ? ahead : 0,
    behind: Number.isFinite(behind) && behind > 0 ? behind : 0,
  };
}

export function parseUpstreamTrack(track: string): { ahead: number; behind: number } {
  if (!track) return { ahead: 0, behind: 0 };
  const aheadMatch = track.match(/\bahead\s+(\d+)/);
  const behindMatch = track.match(/\bbehind\s+(\d+)/);
  return {
    ahead: aheadMatch ? Number(aheadMatch[1]) || 0 : 0,
    behind: behindMatch ? Number(behindMatch[1]) || 0 : 0,
  };
}

export function parseBranchesOutput(
  raw: string,
  worktrees: readonly GitWorktreeInfo[],
  currentBranch: string | null,
): GitBranchInfo[] {
  if (!raw.trim()) return [];
  const wtByBranch = new Map<string, string>();
  for (const wt of worktrees) {
    if (wt.branch && !wtByBranch.has(wt.branch)) {
      wtByBranch.set(wt.branch, wt.path);
    }
  }

  const branches: GitBranchInfo[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [nameRaw, upstreamRaw = "", trackRaw = "", dateRaw = "0"] = line.split("\t");
    const name = nameRaw?.trim();
    if (!name) continue;
    const { ahead, behind } = parseUpstreamTrack(trackRaw);
    branches.push({
      name,
      upstream: upstreamRaw.trim() || null,
      ahead,
      behind,
      isCurrent: currentBranch !== null && name === currentBranch,
      worktreePath: wtByBranch.get(name) ?? null,
      committerDate: Number(dateRaw) || 0,
    });
  }

  branches.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    const aHasWt = a.worktreePath !== null;
    const bHasWt = b.worktreePath !== null;
    if (aHasWt !== bHasWt) return aHasWt ? -1 : 1;
    return b.committerDate - a.committerDate;
  });

  return branches;
}

export function formatHeadLabel(opts: {
  branch: string | null;
  shortHead: string | null;
  detached: boolean;
  operation: GitOperationState;
}): string | null {
  const base = opts.branch ?? (opts.shortHead ? `@${opts.shortHead}` : null);
  if (!base) return opts.operation ? `(${opts.operation})` : null;
  return opts.operation ? `${base} (${opts.operation})` : base;
}

export function formatSyncBadge(ahead: number, behind: number): string | null {
  if (ahead <= 0 && behind <= 0) return null;
  const parts: string[] = [];
  if (ahead > 0) parts.push(`↑${ahead}`);
  if (behind > 0) parts.push(`↓${behind}`);
  return parts.join(" ");
}

export function formatLinkedWorktreeLabel(repoName: string, worktreeName: string): string {
  if (worktreeName.startsWith(`${repoName}-`) && worktreeName.length > repoName.length + 1) {
    return worktreeName.slice(repoName.length + 1);
  }
  if (worktreeName.startsWith(`${repoName}_`) && worktreeName.length > repoName.length + 1) {
    return worktreeName.slice(repoName.length + 1);
  }
  return worktreeName;
}

export function detectGitOperation(gitDir: string): GitOperationState {
  try {
    if (existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"))) {
      return "rebasing";
    }
    if (existsSync(join(gitDir, "MERGE_HEAD"))) return "merging";
    if (existsSync(join(gitDir, "CHERRY_PICK_HEAD"))) return "cherry-picking";
    if (existsSync(join(gitDir, "REVERT_HEAD"))) return "reverting";
    if (existsSync(join(gitDir, "BISECT_LOG"))) return "bisecting";
  } catch {
    // Ignore inaccessible git metadata.
  }
  return null;
}

export async function inspectRepo(cwd: string): Promise<RepoSnapshot> {
  const cleanCwd = cwd.trim() || "/";
  const fallbackName = basename(resolve(cleanCwd)) || cleanCwd;
  const metaRaw = await gitOut(cleanCwd, [
    "rev-parse",
    "--show-toplevel",
    "--git-dir",
    "--git-common-dir",
  ]);
  if (!metaRaw) {
    return {
      cwd: cleanCwd,
      isRepo: false,
      root: cleanCwd,
      mainRoot: cleanCwd,
      gitDir: null,
      commonDir: null,
      repoName: fallbackName,
      worktreeName: fallbackName,
      linkedLabel: fallbackName,
      isLinkedWorktree: false,
      branch: null,
      shortHead: null,
      headLabel: null,
      detached: false,
      operation: null,
      ahead: 0,
      behind: 0,
      upstream: null,
      worktrees: [],
      branches: [],
    };
  }

  const lines = metaRaw.trim().split(/\r?\n/);
  const root = resolve(lines[0] ?? cleanCwd);
  const rawGitDir = lines[1] ?? ".git";
  const rawCommonDir = lines[2] ?? rawGitDir;
  const gitDir = resolve(cleanCwd, rawGitDir);
  const commonDir = resolve(cleanCwd, rawCommonDir);
  const isLinkedWorktree = gitDir !== commonDir;
  const operation = detectGitOperation(gitDir);

  const [branchRaw, shortHeadRaw, worktreeRaw, branchesRaw, upstreamRaw, countsRaw] =
    await Promise.all([
      gitOut(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
      gitOut(root, ["rev-parse", "--short", "HEAD"]),
      gitOut(root, ["worktree", "list", "--porcelain"]),
      gitOut(root, [
        "for-each-ref",
        "--sort=-committerdate",
        "--format=%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket)%09%(committerdate:unix)",
        "refs/heads",
      ]),
      gitOut(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
      gitOut(root, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
    ]);

  const branch = branchRaw?.trim() || null;
  const shortHead = shortHeadRaw?.trim() || null;
  const detached = !branch && Boolean(shortHead);
  const worktrees = parseWorktreePorcelain(worktreeRaw ?? "", root);
  const branches = parseBranchesOutput(branchesRaw ?? "", worktrees, branch);
  const mainRoot = worktrees.find((w) => w.isMain)?.path ?? root;
  const repoName = basename(mainRoot) || mainRoot;
  const worktreeName = basename(root) || root;
  const linkedLabel = isLinkedWorktree
    ? formatLinkedWorktreeLabel(repoName, worktreeName)
    : worktreeName;
  const { ahead, behind } = parseAheadBehind(countsRaw);

  return {
    cwd: cleanCwd,
    isRepo: true,
    root,
    mainRoot,
    gitDir,
    commonDir,
    repoName,
    worktreeName,
    linkedLabel,
    isLinkedWorktree,
    branch,
    shortHead,
    headLabel: formatHeadLabel({ branch, shortHead, detached, operation }),
    detached,
    operation,
    ahead,
    behind,
    upstream: upstreamRaw?.trim() || null,
    worktrees,
    branches,
  };
}

export async function checkoutBranch(
  root: string,
  branchName: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await execGit(root, ["checkout", branchName], 8000);
  if (res.ok) return { ok: true };
  const firstErr = res.stderr.trim().split(/\r?\n/)[0] || res.stdout.trim();
  return { ok: false, error: firstErr || `Unable to checkout ${branchName}` };
}

export function watchRepoGitState(
  gitDir: string | null,
  commonDir: string | null,
  onChange: () => void,
): () => void {
  const dirs = new Set<string>();
  const addDir = (dir: string | null) => {
    if (!dir) return;
    const abs = resolve(dir);
    try {
      if (existsSync(abs)) dirs.add(abs);
    } catch {
      // Ignore watch candidate errors.
    }
  };

  addDir(gitDir);
  addDir(commonDir);
  if (commonDir) {
    addDir(join(commonDir, "worktrees"));
    addDir(join(commonDir, "refs", "heads"));
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, 150);
  };

  const watchers: FSWatcher[] = [];
  for (const dir of dirs) {
    try {
      const w = watch(dir, { persistent: false }, () => trigger());
      w.on("error", () => {});
      watchers.push(w);
    } catch {
      // Fall back gracefully when watch limits or permissions prevent watching.
    }
  }

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    for (const w of watchers) {
      try {
        w.close();
      } catch {}
    }
  };
}
