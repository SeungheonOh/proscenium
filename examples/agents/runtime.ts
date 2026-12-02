import { execFile } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { launch } from "proscenium";
import {
  AGENT_PERSONAS,
  agentAppId,
  buildFootPalette,
  isAgentKind,
  type AgentKind,
} from "./personas.js";
import { herdr, sessionArgs, type Agent, type Pane, type Session } from "../herdr/client.js";
import { PLANNOTATOR_OPENER_BIN } from "./plannotator.js";

export type AgentStatus = "working" | "needs_input" | "ready" | "exited";

export interface AgentSessionMeta {
  sessionId: string;
  kind: AgentKind;
  cwd: string;
  startedAt: number;
  label: string;
}

export interface AgentTelemetry {
  status: AgentStatus;
  preview: string;
  attentionLine: string | null;
  cwd: string | null;
  hash: string;
  updatedAt: number;
}

export interface OrphanTmuxSession {
  sessionId: string;
  kind: AgentKind;
  cwd: string;
}

export interface WorkspaceOption {
  path: string;
  label: string;
}

export interface GitChangedFile {
  code: string;
  path: string;
}

export interface WorkspaceGitInfo {
  cwd: string;
  branch: string | null;
  files: GitChangedFile[];
  isRepo: boolean;
}

let sessionSeq = 0;

function runCmd(cmd: string, args: string[], timeout = 4000): Promise<string | null> {
  return new Promise((done) => {
    execFile(cmd, args, { timeout, maxBuffer: 2 << 20 }, (err, stdout) => {
      done(err ? null : String(stdout));
    });
  });
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function compactPath(path: string): string {
  const home = homedir();
  if (path === home) return "~";
  if (path.startsWith(home + "/")) return "~/" + path.slice(home.length + 1);
  return path;
}

export function createAgentSessionId(kind: AgentKind): string {
  sessionSeq += 1;
  const stamp = Date.now().toString(36).slice(-4);
  return `ag_${kind}_${stamp}${sessionSeq}`;
}

export function spawnAgent(kind: AgentKind, cwd: string, isDark: boolean): AgentSessionMeta {
  const persona = AGENT_PERSONAS[kind];
  const targetDir = cwd.trim() || homedir();
  const sessionId = createAgentSessionId(kind);
  const label = basename(targetDir) || targetDir;

  const extraPath = "/home/sho/.local/bin:/home/sho/.vite-plus/bin";
  const waylandEnv =
    `export XDG_SESSION_TYPE=wayland MOZ_ENABLE_WAYLAND=1 ELECTRON_OZONE_PLATFORM_HINT=auto` +
    ` PLANNOTATOR_BROWSER=${shellQuote(PLANNOTATOR_OPENER_BIN)} PLANNOTATOR_GIT_REMOTE_CHECK=0` +
    ` PATH=${shellQuote(extraPath)}:"$PATH"`;
  const agentRun = persona.launchable
    ? `${waylandEnv}; cd ${shellQuote(targetDir)} && ${persona.command}; echo ""; echo "[Session ended — press Enter to restart or close window]"; read -r _; exec ${shellQuote("/bin/bash")} -l`
    : `${waylandEnv}; exec /bin/bash -l`;

  const tmuxCreateArgs = [
    "new-session",
    "-d",
    "-s",
    sessionId,
    "-c",
    targetDir,
    "sh",
    "-lc",
    agentRun,
    ";",
    "set-option",
    "-t",
    sessionId,
    "mouse",
    "on",
    ";",
    "set-option",
    "-t",
    sessionId,
    "status",
    "off",
  ];

  // Create the tmux session (and server daemon, if not running yet) in an isolated user systemd
  // scope outside proscenium.service so compositor restarts never kill running agent harnesses.
  void (async () => {
    const scoped = await runCmd(
      "systemd-run",
      [
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        `--description=Proscenium Agent (${sessionId})`,
        "--",
        "tmux",
        ...tmuxCreateArgs,
      ],
      4000,
    );
    if (scoped === null) {
      await runCmd("tmux", tmuxCreateArgs, 4000);
    }
    reattachTmuxSession(sessionId, kind, targetDir, isDark);
  })();

  return {
    sessionId,
    kind,
    cwd: targetDir,
    startedAt: Date.now(),
    label,
  };
}

export function reattachTmuxSession(
  sessionId: string,
  kind: AgentKind,
  cwd: string,
  isDark: boolean,
): void {
  const persona = AGENT_PERSONAS[kind];
  const targetDir = cwd.trim() || homedir();
  const label = basename(targetDir) || targetDir;

  launch([
    "foot",
    "-a",
    agentAppId(kind, sessionId),
    "-D",
    targetDir,
    "-T",
    `${persona.name} · ${label}`,
    ...persona.footPalette(isDark),
    "--",
    "tmux",
    "set-option",
    "-t",
    sessionId,
    "status",
    "off",
    ";",
    "set-option",
    "-t",
    sessionId,
    "mouse",
    "on",
    ";",
    "attach-session",
    "-t",
    sessionId,
  ]);
}

export async function listOrphanTmuxSessions(
  activeSessionIds: ReadonlySet<string>,
): Promise<OrphanTmuxSession[]> {
  const raw = await runCmd("tmux", [
    "list-sessions",
    "-F",
    "#{session_name}\t#{pane_current_path}",
  ]);
  if (!raw) return [];
  const results: OrphanTmuxSession[] = [];
  for (const line of raw.split("\n")) {
    if (!line) continue;
    const [sessionId, cwd] = line.split("\t");
    if (!sessionId || !sessionId.startsWith("ag_") || activeSessionIds.has(sessionId)) continue;
    const parts = sessionId.split("_");
    const maybeKind = parts[1] ?? "shell";
    const kind: AgentKind = isAgentKind(maybeKind) ? maybeKind : "shell";
    results.push({
      sessionId,
      kind,
      cwd: cwd || homedir(),
    });
  }
  return results;
}

export async function sendAgentPrompt(sessionId: string, text: string): Promise<void> {
  const cleaned = text.replace(/\r/g, "");
  if (!cleaned) return;
  await runCmd("tmux", ["send-keys", "-t", sessionId, "-l", "--", cleaned]);
  await runCmd("tmux", ["send-keys", "-t", sessionId, "Enter"]);
}

export async function sendAgentKey(sessionId: string, key: string): Promise<void> {
  if (key === "y" || key === "n") {
    await runCmd("tmux", ["send-keys", "-t", sessionId, key, "Enter"]);
    return;
  }
  await runCmd("tmux", ["send-keys", "-t", sessionId, key]);
}

export async function killAgentSession(sessionId: string): Promise<void> {
  await runCmd("tmux", ["kill-session", "-t", sessionId]);
}

const ATTACHED_SESSIONS_FILE = join(tmpdir(), `proscenium-attached-${process.getuid?.() ?? "user"}.json`);

export async function saveAttachedSessions(sessionIds: readonly string[]): Promise<void> {
  try {
    await writeFile(ATTACHED_SESSIONS_FILE, JSON.stringify([...new Set(sessionIds)]), "utf8");
  } catch {
    // Ignore transient fs errors.
  }
}

export async function loadPreviouslyAttachedSessions(): Promise<Set<string>> {
  try {
    const raw = await readFile(ATTACHED_SESSIONS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((s): s is string => typeof s === "string"));
    }
  } catch {
    // No saved session list yet.
  }
  return new Set();
}

const ATTENTION_RE =
  /Allow\b|Do you want to|\[y\/n\]|\(y\/n\)|\(Y\/n\)|\(y\/N\)|Approve\b|Confirm\b|Proceed\?|Yes, allow|Press Enter|Select an option|Allow once|Allow for this session/i;

const WORKING_RE =
  /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]|Thinking\b|Working\b|Running\b|Searching\b|Editing\b|Reading\b|Executing\b|Generating\b|Esc to interrupt|esc to cancel|ctrl\+c to interrupt/i;

const IDLE_RE =
  /^\s*(?:[❯›>$]|>\s+Try\b)|Try "|auto mode on|shift\+tab to cycle|Type a message|Ask anything|Press Enter to/i;

export async function captureAgentTelemetry(
  sessionId: string,
  prevHash?: string,
): Promise<AgentTelemetry> {
  const [raw, panePath] = await Promise.all([
    runCmd("tmux", ["capture-pane", "-p", "-t", sessionId, "-S", "-20"], 2000),
    runCmd("tmux", ["display-message", "-p", "-t", sessionId, "#{pane_current_path}"], 1500),
  ]);
  const cwd = panePath?.trim() || null;
  const now = Date.now();
  if (raw === null) {
    return {
      status: "exited",
      preview: "Tmux session detached or ended",
      attentionLine: null,
      cwd,
      hash: "exited",
      updatedAt: now,
    };
  }

  const lines = raw
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  const tail = lines.slice(-6);
  const preview = tail.slice(-2).join("\n").slice(0, 180) || "Session ready";
  const hash = hashString(tail.join("\n"));

  if (tail.some((l) => l.includes("[Session ended"))) {
    return {
      status: "exited",
      preview: "Session ended — press Enter in console to restart",
      attentionLine: null,
      cwd,
      hash,
      updatedAt: now,
    };
  }

  const attentionMatch = [...tail].reverse().find((l) => ATTENTION_RE.test(l)) ?? null;
  if (attentionMatch) {
    return {
      status: "needs_input",
      preview,
      attentionLine: attentionMatch.trim().slice(0, 110),
      cwd,
      hash,
      updatedAt: now,
    };
  }

  const hasSpinner = tail.some((l) => WORKING_RE.test(l));
  const atIdlePrompt = !hasSpinner && tail.slice(-4).some((l) => IDLE_RE.test(l));
  const changed = prevHash !== undefined && prevHash !== hash;

  if (hasSpinner || (changed && !atIdlePrompt)) {
    return {
      status: "working",
      preview,
      attentionLine: null,
      cwd,
      hash,
      updatedAt: now,
    };
  }

  return {
    status: "ready",
    preview,
    attentionLine: null,
    cwd,
    hash,
    updatedAt: now,
  };
}

export async function discoverWorkspaces(): Promise<WorkspaceOption[]> {
  const home = homedir();
  const candidates: WorkspaceOption[] = [];
  const seen = new Set<string>();

  const addIfDir = async (dirPath: string, customLabel?: string) => {
    const abs = resolve(dirPath);
    if (seen.has(abs)) return;
    try {
      const info = await stat(abs);
      if (info.isDirectory()) {
        seen.add(abs);
        candidates.push({ path: abs, label: customLabel ?? (basename(abs) || abs) });
      }
    } catch {
      // Ignore missing directories.
    }
  };

  await addIfDir("/home/sho/fun/proscenium", "proscenium");
  const funDir = join(home, "fun");
  try {
    const entries = await readdir(funDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (candidates.length >= 10) break;
      const fullPath = join(funDir, entry.name);
      // Skip linked git worktrees (where `.git` is a file pointing back to the main repo).
      try {
        const gitMeta = await stat(join(fullPath, ".git"));
        if (gitMeta.isFile()) continue;
      } catch {
        // Non-git directory is still a valid project workspace.
      }
      await addIfDir(fullPath, entry.name);
    }
  } catch {
    // Ignore missing ~/fun.
  }
  await addIfDir(home, "~ Home");
  return candidates;
}

export async function inspectGitWorkspace(cwd: string): Promise<WorkspaceGitInfo> {
  const branchRaw = await runCmd("git", ["-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"]);
  if (branchRaw === null) {
    return { cwd, branch: null, files: [], isRepo: false };
  }
  const statusRaw = await runCmd("git", [
    "-C",
    cwd,
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
  ]);
  const files: GitChangedFile[] = [];
  if (statusRaw) {
    for (const line of statusRaw.split("\n")) {
      if (line.length < 4) continue;
      const rawCode = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const path = rawPath.includes(" -> ") ? rawPath.split(" -> ").pop() ?? rawPath : rawPath;
      const code = rawCode === "??" ? "?" : rawCode.trim().charAt(0) || "M";
      files.push({ code, path });
      if (files.length >= 40) break;
    }
  }
  return {
    cwd,
    branch: branchRaw.trim() || "HEAD",
    files,
    isRepo: true,
  };
}

export async function readWorkspaceFileDiff(
  cwd: string,
  relPath: string,
  code: string,
): Promise<string[]> {
  if (code === "?") {
    const absRoot = resolve(cwd);
    const full = resolve(absRoot, relPath);
    if (full !== absRoot && !full.startsWith(absRoot.endsWith(sep) ? absRoot : absRoot + sep)) {
      return ["Path outside workspace"];
    }
    try {
      const content = await readFile(full, "utf8");
      const lines = content.split("\n").slice(0, 120).map((line) => `+ ${line}`);
      return [`@@ untracked ${relPath} @@`, ...lines];
    } catch (err) {
      return [`Unable to read ${relPath}: ${String(err)}`];
    }
  }

  let diff = await runCmd("git", ["-C", cwd, "diff", "--no-color", "--", relPath]);
  if (!diff || !diff.trim()) {
    diff = await runCmd("git", ["-C", cwd, "diff", "--cached", "--no-color", "--", relPath]);
  }
  if (!diff || !diff.trim()) {
    return ["No textual diff available"];
  }
  const all = diff.split("\n");
  return all.length > 140 ? [...all.slice(0, 140), "… (diff truncated)"] : all;
}

export function syncFootThemes(isDark: boolean): void {
  const sig = isDark ? "-USR1" : "-USR2";
  execFile("pkill", [sig, "-f", "foot -a (proscenium\\.agent/|herdr\\.console/)"], () => {});
}

export function spawnHerdrConsole(
  session: Pick<Session, "name" | "default">,
  pane: Pane,
  agent: Agent | undefined,
  isDark: boolean,
): void {
  const cwd = pane.foreground_cwd || pane.cwd || homedir();
  const display = (agent?.display_agent || agent?.agent || "").toLowerCase();
  const kind: AgentKind = display.includes("claude")
    ? "claude"
    : display.includes("codex")
      ? "codex"
      : display.includes("antigravity") || display.includes("agy") || display.includes("gemini")
        ? "antigravity"
        : display.includes("opencode")
          ? "opencode"
          : "shell";
  const persona = AGENT_PERSONAS[kind];
  const herdrCmd = [herdr, ...sessionArgs(session)].map(shellQuote).join(" ");
  const termId = shellQuote(pane.terminal_id);
  const script = [
    `e=$(mktemp)`,
    `${herdrCmd} terminal attach ${termId} 2>"$e"; s=$?`,
    `if grep -q "already has an attached client" "$e"; then`,
    `  rm -f "$e"; printf '\\n%s\\n' "Pane is attached elsewhere. Press Enter to take over; Ctrl+C closes."`,
    `  read -r _ && exec ${herdrCmd} terminal attach --takeover ${termId}`,
    `fi`,
    `[ "$s" = 0 ] || { cat "$e"; printf '\\n%s' "Could not attach console. Press Enter to close."; read -r _; }`,
    `rm -f "$e"`,
  ].join("\n");

  const palette = persona.launchable
    ? persona.footPalette(isDark)
    : buildFootPalette(isDark, "1d2d4a", "60a5fa", "dbe7ff", "2563eb");

  launch([
    "foot",
    "-a",
    `herdr.console/${session.name}/${pane.pane_id}`,
    "-D",
    cwd,
    "-T",
    `herdr · ${agent?.name || agent?.agent || pane.pane_id}`,
    ...palette,
    "sh",
    "-c",
    script,
  ]);
}

export async function listWorkspaceFiles(cwd: string): Promise<string[]> {
  const tracked = await runCmd("git", [
    "-C",
    cwd,
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
  ]);
  if (tracked !== null) {
    return tracked
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean)
      .slice(0, 250);
  }
  const out: string[] = [];
  const skip = new Set(["node_modules", "target", "dist", "build"]);
  const walk = async (dir: string, prefix = "") => {
    if (out.length >= 250) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (out.length >= 250) break;
      if (entry.name.startsWith(".") || skip.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(join(dir, entry.name), rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  await walk(cwd);
  return out.sort();
}

export async function readWorkspaceFileText(
  cwd: string,
  relPath: string,
): Promise<{ lines: string[]; truncated: boolean; binary: boolean }> {
  const absRoot = resolve(cwd);
  const full = resolve(absRoot, relPath);
  if (full !== absRoot && !full.startsWith(absRoot.endsWith(sep) ? absRoot : absRoot + sep)) {
    return { lines: ["Path outside workspace"], truncated: false, binary: true };
  }
  try {
    const raw = await readFile(full);
    if (raw.subarray(0, 4096).includes(0)) {
      return { lines: ["Binary file preview unavailable"], truncated: false, binary: true };
    }
    const all = raw.toString("utf8").split("\n");
    const truncated = all.length > 200;
    return { lines: truncated ? all.slice(0, 200) : all, truncated, binary: false };
  } catch (err) {
    return { lines: [`Unable to read ${relPath}: ${String(err)}`], truncated: false, binary: true };
  }
}
