import { execFile, spawn } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { chmod, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";

export interface PlannotatorSession {
  id: string;
  mode: "plan" | "review" | "annotate" | "inbox" | string;
  label: string;
  url: string;
  port: number;
  pid: number | null;
  project: string;
  target: string;
  startedAt: string;
  ephemeral: boolean;
}

export interface PlannotatorOpenRequest {
  url: string;
  cwd: string;
  ts: number;
}

export interface PlannotatorDecision {
  decision: "approved" | "annotated" | "dismissed" | string;
  message: string;
}

export interface PlannotatorInboxStatus {
  running: boolean;
  url: string | null;
  port: number | null;
  pid: number | null;
}

export const PLANNOTATOR_BIN = join(homedir(), ".local", "bin", "plannotator");
export const PLANNOTATOR_OPENER_BIN = join(homedir(), ".local", "bin", "proscenium-plannotator-open");

export function getPlannotatorRequestDir(): string {
  const runtime = process.env.XDG_RUNTIME_DIR?.trim();
  if (runtime) return join(runtime, "proscenium-plannotator");
  return join(tmpdir(), `proscenium-plannotator-${process.getuid?.() ?? "user"}`);
}

export function plannotatorTabId(sessionId: string): string {
  return `plan:${sessionId}`;
}

export function isPlannotatorTabId(tabId: string): boolean {
  return tabId.startsWith("plan:") && tabId.length > 5;
}

export function parsePlannotatorTabId(tabId: string): string | null {
  return isPlannotatorTabId(tabId) ? tabId.slice(5) : null;
}

export function isLocalPlannotatorUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function sessionIdFromUrl(url: string, fallbackMode = "review"): string {
  try {
    const parsed = new URL(url.trim());
    if (parsed.port) return `port-${parsed.port}`;
    return `${fallbackMode}-${parsed.pathname.replace(/[^a-zA-Z0-9_-]/g, "") || "local"}`;
  } catch {
    return `${fallbackMode}-local`;
  }
}

export function formatPlannotatorLabel(
  mode: string,
  project: string,
  target: string,
  rawLabel?: string,
): string {
  if (mode === "inbox") return "Review Inbox";
  const shortTarget = target ? basename(target.replace(/\/+$/, "")) : "";
  const subject = shortTarget || project || rawLabel || "";
  if (mode === "plan") return subject ? `Plan · ${subject}` : "Plan Review";
  if (mode === "annotate") return subject ? `Annotate · ${subject}` : "Annotate";
  if (mode === "review") return subject ? `Diff · ${subject}` : "Diff Review";
  return subject ? `Review · ${subject}` : "Plannotator";
}

export function parsePlannotatorSessionsJson(raw: string): PlannotatorSession[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const sessions: PlannotatorSession[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url.trim() : "";
    if (!url || !isLocalPlannotatorUrl(url)) continue;
    const mode = typeof rec.mode === "string" && rec.mode ? rec.mode : "review";
    const port =
      typeof rec.port === "number" && Number.isFinite(rec.port)
        ? rec.port
        : Number(new URL(url).port) || 0;
    const id = port > 0 ? `port-${port}` : sessionIdFromUrl(url, mode);
    if (seen.has(id)) continue;
    seen.add(id);
    const project = typeof rec.project === "string" ? rec.project : "";
    const target = typeof rec.target === "string" ? rec.target : "";
    const rawLabel = typeof rec.label === "string" ? rec.label : "";
    const pid = typeof rec.pid === "number" && Number.isFinite(rec.pid) ? rec.pid : null;
    const startedAt = typeof rec.startedAt === "string" ? rec.startedAt : "";
    sessions.push({
      id,
      mode,
      label: formatPlannotatorLabel(mode, project, target, rawLabel),
      url,
      port,
      pid,
      project,
      target,
      startedAt,
      ephemeral: mode !== "inbox",
    });
  }
  return sessions;
}

export function parsePlannotatorInboxStatusJson(raw: string): PlannotatorInboxStatus {
  try {
    const rec = JSON.parse(raw.trim()) as Record<string, unknown>;
    const running = Boolean(rec.running);
    const url = typeof rec.url === "string" && isLocalPlannotatorUrl(rec.url) ? rec.url : null;
    const port = typeof rec.port === "number" && Number.isFinite(rec.port) ? rec.port : null;
    const pid = typeof rec.pid === "number" && Number.isFinite(rec.pid) ? rec.pid : null;
    return { running: running && Boolean(url), url, port, pid };
  } catch {
    return { running: false, url: null, port: null, pid: null };
  }
}

export function parsePlannotatorDecisionJson(raw: string): PlannotatorDecision | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const tryParse = (candidate: string): PlannotatorDecision | null => {
    try {
      const obj = JSON.parse(candidate) as Record<string, unknown>;
      if (!obj || typeof obj !== "object") return null;
      const decision = typeof obj.decision === "string" ? obj.decision : "";
      const message =
        typeof obj.message === "string"
          ? obj.message
          : typeof obj.feedback === "string"
            ? obj.feedback
            : "";
      if (!decision && !message) return null;
      return { decision: decision || "annotated", message };
    } catch {
      return null;
    }
  };
  const direct = tryParse(trimmed);
  if (direct) return direct;
  // Scan lines from the bottom in case CLI emitted notice lines before final JSON.
  const lines = trimmed.split("\n").reverse();
  for (const line of lines) {
    const found = tryParse(line.trim());
    if (found) return found;
  }
  return null;
}

export function mergePlannotatorSessions(opts: {
  polled: readonly PlannotatorSession[];
  pendingOpens: readonly PlannotatorOpenRequest[];
  inboxSession: PlannotatorSession | null;
  now?: number;
  pendingGraceMs?: number;
}): PlannotatorSession[] {
  const now = opts.now ?? Date.now();
  const graceMs = opts.pendingGraceMs ?? 6000;
  const byId = new Map<string, PlannotatorSession>();

  for (const s of opts.polled) {
    byId.set(s.id, s);
  }

  for (const req of opts.pendingOpens) {
    if (!isLocalPlannotatorUrl(req.url)) continue;
    if (now - req.ts > graceMs) continue;
    if (opts.inboxSession && req.url.startsWith(opts.inboxSession.url)) continue;
    const id = sessionIdFromUrl(req.url, "plan");
    if (byId.has(id)) continue;
    let port = 0;
    try {
      port = Number(new URL(req.url).port) || 0;
    } catch {}
    const project = req.cwd ? basename(req.cwd.replace(/\/+$/, "")) : "";
    byId.set(id, {
      id,
      mode: "plan",
      label: formatPlannotatorLabel("plan", project, req.cwd),
      url: req.url,
      port,
      pid: null,
      project,
      target: req.cwd,
      startedAt: new Date(req.ts).toISOString(),
      ephemeral: true,
    });
  }

  const list = [...byId.values()];
  if (opts.inboxSession && !byId.has(opts.inboxSession.id)) {
    list.push(opts.inboxSession);
  }
  return list;
}

function runCmd(
  cmd: string,
  args: string[],
  timeout = 4000,
  env?: NodeJS.ProcessEnv,
): Promise<string | null> {
  return new Promise((done) => {
    execFile(cmd, args, { timeout, maxBuffer: 2 << 20, env }, (err, stdout) => {
      done(err ? null : String(stdout));
    });
  });
}

export function buildPlannotatorEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const extraPath = `${join(homedir(), ".local", "bin")}:${join(homedir(), ".vite-plus", "bin")}`;
  return {
    ...base,
    PATH: base.PATH ? `${extraPath}:${base.PATH}` : extraPath,
    PLANNOTATOR_BROWSER: PLANNOTATOR_OPENER_BIN,
    PLANNOTATOR_GIT_REMOTE_CHECK: "0",
  };
}

export async function ensurePlannotatorOpener(): Promise<string> {
  const dir = getPlannotatorRequestDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await mkdir(join(homedir(), ".local", "bin"), { recursive: true });
  const script = `#!/bin/sh
set -eu
URL="\${1:-}"
[ -n "$URL" ] || exit 0
DIR="${dir}"
mkdir -p "$DIR"
TMP="$DIR/.open-$$-$(date +%s%N 2>/dev/null || date +%s).tmp"
OUT="$DIR/open-$$-$(date +%s%N 2>/dev/null || date +%s).json"
CWD="$(pwd 2>/dev/null || echo "")"
esc() { printf '%s' "$1" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g'; }
printf '{"url":"%s","cwd":"%s","ts":%s000}\\n' "$(esc "$URL")" "$(esc "$CWD")" "$(date +%s)" > "$TMP"
mv -f "$TMP" "$OUT"
`;
  await writeFile(PLANNOTATOR_OPENER_BIN, script, "utf8");
  await chmod(PLANNOTATOR_OPENER_BIN, 0o755);
  // Propagate to the running tmux server so already-open shells/agents pick it up too.
  await runCmd("tmux", ["set-environment", "-g", "PLANNOTATOR_BROWSER", PLANNOTATOR_OPENER_BIN], 1500);
  await runCmd("tmux", ["set-environment", "-g", "PLANNOTATOR_GIT_REMOTE_CHECK", "0"], 1500);
  return PLANNOTATOR_OPENER_BIN;
}

export function watchPlannotatorRequests(
  onOpen: (req: PlannotatorOpenRequest) => void,
): () => void {
  const dir = getPlannotatorRequestDir();
  let stopped = false;
  let watcher: FSWatcher | null = null;
  let draining = false;

  const drain = async () => {
    if (stopped || draining) return;
    draining = true;
    try {
      const files = await readdir(dir);
      for (const file of files) {
        if (!file.startsWith("open-") || !file.endsWith(".json")) continue;
        const full = join(dir, file);
        try {
          const raw = await readFile(full, "utf8");
          await unlink(full).catch(() => {});
          const parsed = JSON.parse(raw.trim()) as Record<string, unknown>;
          const url = typeof parsed.url === "string" ? parsed.url.trim() : "";
          const cwd = typeof parsed.cwd === "string" ? parsed.cwd : "";
          const ts = typeof parsed.ts === "number" && Number.isFinite(parsed.ts) ? parsed.ts : Date.now();
          if (url && isLocalPlannotatorUrl(url)) {
            onOpen({ url, cwd, ts });
          }
        } catch {
          await unlink(full).catch(() => {});
        }
      }
    } catch {
      // Directory not created yet.
    } finally {
      draining = false;
    }
  };

  void mkdir(dir, { recursive: true, mode: 0o700 }).then(() => {
    if (stopped) return;
    void drain();
    try {
      watcher = watch(dir, () => {
        void drain();
      });
    } catch {
      // Fallback polling below still handles events.
    }
  });

  const timer = setInterval(() => {
    void drain();
  }, 400);

  return () => {
    stopped = true;
    clearInterval(timer);
    watcher?.close();
    watcher = null;
  };
}

export async function listPlannotatorSessions(): Promise<PlannotatorSession[]> {
  const out = await runCmd(PLANNOTATOR_BIN, ["sessions", "--json"], 2500, buildPlannotatorEnv());
  return out ? parsePlannotatorSessionsJson(out) : [];
}

export async function getPlannotatorInboxStatus(): Promise<PlannotatorInboxStatus> {
  const out = await runCmd(PLANNOTATOR_BIN, ["inbox", "status", "--json"], 2500, buildPlannotatorEnv());
  return out ? parsePlannotatorInboxStatusJson(out) : { running: false, url: null, port: null, pid: null };
}

export async function ensurePlannotatorInbox(): Promise<PlannotatorSession | null> {
  let status = await getPlannotatorInboxStatus();
  if (!status.running || !status.url) {
    // `--open` enables and starts the Inbox daemon even on first run; `PLANNOTATOR_BROWSER=none`
    // prevents it from spawning an external browser or a duplicate opener request.
    const env = { ...buildPlannotatorEnv(), PLANNOTATOR_BROWSER: "none" };
    // Run inside an isolated user scope so the inbox daemon survives Proscenium restarts cleanly.
    const started = await runCmd(
      "systemd-run",
      [
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        "--description=Plannotator Inbox",
        "--",
        PLANNOTATOR_BIN,
        "inbox",
        "--open",
      ],
      6000,
      env,
    );
    if (started === null) {
      await runCmd(PLANNOTATOR_BIN, ["inbox", "--open"], 6000, env);
    }
    status = await getPlannotatorInboxStatus();
  }
  if (!status.running || !status.url) return null;
  return {
    id: "inbox",
    mode: "inbox",
    label: "Review Inbox",
    url: status.url,
    port: status.port ?? 0,
    pid: status.pid,
    project: "",
    target: "",
    startedAt: "",
    ephemeral: false,
  };
}

export function launchPlannotatorReview(
  directory: string,
  onDecision?: (decision: PlannotatorDecision) => void,
  onError?: (err: string) => void,
): { kill: () => void } {
  const child = spawn(
    PLANNOTATOR_BIN,
    ["review", "--no-git-remote-check", "--json", directory],
    {
      cwd: directory,
      env: buildPlannotatorEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  child.on("error", (err) => {
    onError?.(err.message);
  });
  child.on("close", (code) => {
    const parsed = parsePlannotatorDecisionJson(stdout);
    if (parsed) {
      onDecision?.(parsed);
    } else if (code && code !== 0 && code !== 143 && stderr.trim()) {
      onError?.(stderr.trim().split("\n").pop() ?? `plannotator exited (${code})`);
    }
  });
  return {
    kill: () => {
      try {
        child.kill("SIGTERM");
      } catch {}
    },
  };
}

export function launchPlannotatorAnnotate(
  filePath: string,
  cwd: string,
  onDecision?: (decision: PlannotatorDecision) => void,
  onError?: (err: string) => void,
): { kill: () => void } {
  const child = spawn(
    PLANNOTATOR_BIN,
    ["annotate", "--gate", "--json", filePath],
    {
      cwd,
      env: buildPlannotatorEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  child.on("error", (err) => {
    onError?.(err.message);
  });
  child.on("close", (code) => {
    const parsed = parsePlannotatorDecisionJson(stdout);
    if (parsed) {
      onDecision?.(parsed);
    } else if (code && code !== 0 && code !== 143 && stderr.trim()) {
      onError?.(stderr.trim().split("\n").pop() ?? `plannotator exited (${code})`);
    }
  });
  return {
    kill: () => {
      try {
        child.kill("SIGTERM");
      } catch {}
    },
  };
}

export async function stopPlannotatorSession(session: PlannotatorSession): Promise<void> {
  if (!session.ephemeral) return;
  if (session.pid && session.pid > 1) {
    try {
      process.kill(session.pid, "SIGTERM");
    } catch {
      // Process already exited.
    }
  }
  await runCmd(PLANNOTATOR_BIN, ["sessions", "--clean"], 2000, buildPlannotatorEnv());
}
