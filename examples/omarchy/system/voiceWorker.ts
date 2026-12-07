/**
 * Asynchronous background worker manager delegating multi-step computer control,
 * browser automation, coding, and web research to `agy` (Google AI Ultra) while
 * keeping Gemini Live responsive for continuous voice conversation.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startVoiceDesktopServer } from "./voiceTools.js";
import voiceDesktopPath from "./voiceDesktop.mjs?url";

const defaultWorkerModel = process.env.OMARCHY_VOICE_WORKER_MODEL ?? "gemini-4-carbon-medium";

export type WorkerStatus = "running" | "done" | "error" | "cancelled";

export interface WorkerSnapshot {
  id: number;
  goal: string;
  step: string;
  running: boolean;
  status: WorkerStatus;
  output: string;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface WorkerCallbacks {
  onUpdate?: (snapshot: WorkerSnapshot) => void;
  onComplete?: (snapshot: WorkerSnapshot) => void;
}

function hasAgyBinary(): boolean {
  if (existsSync("/usr/bin/agy")) return true;
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (dir && existsSync(join(dir, "agy"))) return true;
  }
  return false;
}

function formatToolStep(toolName: string): string {
  if (toolName.startsWith("browser_")) return "Controlling browser";
  switch (toolName) {
    case "run_command":
      return "Running command";
    case "view_file":
      return "Inspecting file";
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
      return "Editing file";
    case "write_file":
    case "write_to_file":
      return "Writing file";
    case "search_web":
      return "Searching web";
    case "grep_search":
    case "find_by_name":
    case "list_dir":
      return "Scanning files";
    default:
      return toolName.replaceAll("_", " ") || "Working";
  }
}

function terminateChild(child: ChildProcess | null): void {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  setTimeout(() => {
    if (!child.killed && child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }, 300).unref();
}

function buildWorkerPrompt(goal: string, context: string | undefined, continuing: boolean): string {
  const goalBlock = context && context.trim() !== "" ? `Goal: ${goal}\nContext: ${context.trim()}` : `Goal: ${goal}`;
  if (continuing) {
    return `${goalBlock}\n\nKeep your final response concise (max 4 sentences) so the voice assistant can summarize it cleanly to the user.`;
  }
  return `You are Omarchy's autonomous desktop worker running behind the live voice assistant on Proscenium Wayland. Complete the task reliably and concisely.

Important environment note:
- This desktop runs the Proscenium Wayland compositor (NOT Hyprland — NEVER call \`hyprctl\`).

Use your built-in tools (run_command, browser tools, file editing, search_web) AND control the live desktop via \`node ${voiceDesktopPath}\`:
- \`node ${voiceDesktopPath} open-url <url> [browser]\` -> opens a URL directly in Google Chrome / browser (or focuses existing browser window)
- \`node ${voiceDesktopPath} window <list|focus|close> [id_or_query]\` -> lists all live mapped windows with workspace/bounds, or focuses/closes a window
- \`node ${voiceDesktopPath} launch <chrome|terminal|files|command>\` -> launches apps smoothly (resolves chrome -> google-chrome-stable, terminal, etc.)
- \`node ${voiceDesktopPath} screenshot\` -> saves a live screen PNG and prints screen dimensions & windows JSON (inspect it via \`view_file\`)
- \`node ${voiceDesktopPath} click <x> <y> [left|right|middle] [double]\`
- \`node ${voiceDesktopPath} move <x> <y>\`
- \`node ${voiceDesktopPath} drag <fx> <fy> <tx> <ty>\`
- \`node ${voiceDesktopPath} scroll <x> <y> <steps>\`
- \`node ${voiceDesktopPath} type [--enter] <text>\`
- \`node ${voiceDesktopPath} keys <chord>\` (e.g. ctrl+l, Return, super+Return)
- \`node ${voiceDesktopPath} workspace <1..10|canvas>\`
- \`node ${voiceDesktopPath} system '{"volume":50,"brightness":70,"night_light":true,"theme":"tokyo-night"}'\`
- \`node ${voiceDesktopPath} clipboard <read|write> [text]\`

Keep your final answer short and concrete so the voice assistant can speak the outcome naturally.

${goalBlock}`;
}

export class VoiceWorkerManager {
  private readonly callbacks: WorkerCallbacks;
  private ctl: { socketPath: string; stop: () => void } | null = null;
  private proc: ChildProcess | null = null;
  private conversationId: string | null = null;
  private latest: WorkerSnapshot | null = null;
  private taskSeq = 0;
  private closed = false;

  constructor(callbacks: WorkerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private ensureSocket(): string {
    if (!this.ctl) {
      this.ctl = startVoiceDesktopServer();
    }
    return this.ctl.socketPath;
  }

  private emitUpdate(): void {
    if (this.latest) this.callbacks.onUpdate?.({ ...this.latest });
  }

  startTask(goal: string, opts: { context?: string; newSession?: boolean } = {}): Record<string, unknown> {
    if (this.closed) {
      return { ok: false, error: "Worker manager is stopped." };
    }
    if (!hasAgyBinary()) {
      return { ok: false, error: "agy CLI is not installed on PATH." };
    }
    if (this.latest?.running && this.proc && this.proc.exitCode === null) {
      return {
        ok: false,
        error: `Task #${this.latest.id} is already running (${this.latest.step}). Wait or call cancel_agent_task first.`,
        activeTask: { id: this.latest.id, goal: this.latest.goal, step: this.latest.step },
      };
    }

    if (opts.newSession) this.conversationId = null;
    const sockPath = this.ensureSocket();
    const id = ++this.taskSeq;
    const snap: WorkerSnapshot = {
      id,
      goal,
      step: "Starting agent…",
      running: true,
      status: "running",
      output: "",
      error: null,
      startedAt: Date.now(),
      finishedAt: null,
    };
    this.latest = snap;
    this.emitUpdate();

    const continuing = Boolean(this.conversationId);
    const prompt = buildWorkerPrompt(goal, opts.context, continuing);
    const args = [
      "--model",
      defaultWorkerModel,
      "--dangerously-skip-permissions",
      "--disable-slash-commands",
      "--output-format",
      "stream-json",
    ];
    if (this.conversationId) {
      args.push("--conversation", this.conversationId);
    }
    args.push(`--print=${prompt}`);

    const child = spawn("agy", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, OMARCHY_VOICE_WORKER_SOCK: sockPath },
    });
    this.proc = child;

    let lineBuf = "";
    let stderr = "";
    let accText = "";

    const handleLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const evt = JSON.parse(trimmed) as Record<string, any>;
        if (typeof evt.conversation_id === "string") {
          this.conversationId = evt.conversation_id;
        }
        if (evt.event === "step_update" && evt.step_update) {
          const su = evt.step_update as Record<string, any>;
          if (typeof su.conversation_id === "string") this.conversationId = su.conversation_id;
          if (su.step_type === "tool" && su.state === "ACTIVE") {
            const label = formatToolStep(String(su.tool_name ?? ""));
            if (this.latest?.id === id && this.latest.running && this.latest.step !== label) {
              this.latest = { ...this.latest, step: label };
              this.emitUpdate();
            }
          } else if (su.step_type === "agent_response" && typeof su.text_delta === "string") {
            accText += su.text_delta;
          }
        } else if (evt.event === "result" && evt.result) {
          const res = evt.result as Record<string, any>;
          if (typeof res.conversation_id === "string") this.conversationId = res.conversation_id;
          if (typeof res.response === "string" && res.response.trim()) {
            accText = res.response.trim();
          }
        }
      } catch {
        // ignore non-JSON progress lines
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      lineBuf += chunk.toString("utf8");
      let nl = lineBuf.indexOf("\n");
      while (nl !== -1) {
        handleLine(lineBuf.slice(0, nl));
        lineBuf = lineBuf.slice(nl + 1);
        nl = lineBuf.indexOf("\n");
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 2048) stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (this.proc === child) this.proc = null;
      if (!this.latest || this.latest.id !== id || !this.latest.running) return;
      const done: WorkerSnapshot = {
        ...this.latest,
        running: false,
        status: "error",
        step: "Failed",
        error: err.message,
        output: accText.trim().slice(0, 1200),
        finishedAt: Date.now(),
      };
      this.latest = done;
      this.emitUpdate();
      if (!this.closed) this.callbacks.onComplete?.({ ...done });
    });

    child.on("exit", (code) => {
      if (this.proc === child) this.proc = null;
      if (lineBuf.trim()) handleLine(lineBuf);
      if (!this.latest || this.latest.id !== id || !this.latest.running) return;
      const ok = code === 0;
      const output = accText.trim().slice(0, 1200);
      const errText = ok ? null : stderr.trim().split("\n").pop() || `Worker exited with code ${code}`;
      const done: WorkerSnapshot = {
        ...this.latest,
        running: false,
        status: ok ? "done" : "error",
        step: ok ? "Completed" : "Failed",
        output,
        error: errText,
        finishedAt: Date.now(),
      };
      this.latest = done;
      this.emitUpdate();
      if (!this.closed) this.callbacks.onComplete?.({ ...done });
    });

    return { ok: true, taskId: id, status: "started", model: defaultWorkerModel };
  }

  getStatus(): Record<string, unknown> {
    if (!this.latest) return { ok: true, running: false, status: "idle" };
    return {
      ok: true,
      id: this.latest.id,
      goal: this.latest.goal,
      step: this.latest.step,
      running: this.latest.running,
      status: this.latest.status,
      output: this.latest.output,
      error: this.latest.error,
    };
  }

  cancelTask(): Record<string, unknown> {
    const cur = this.latest;
    const child = this.proc;
    this.proc = null;
    terminateChild(child);
    if (cur && cur.running) {
      this.latest = {
        ...cur,
        running: false,
        status: "cancelled",
        step: "Cancelled",
        finishedAt: Date.now(),
      };
      this.emitUpdate();
      return { ok: true, cancelledTaskId: cur.id };
    }
    return { ok: true, cancelledTaskId: null };
  }

  stopAll(): void {
    this.closed = true;
    this.cancelTask();
    this.conversationId = null;
    this.ctl?.stop();
    this.ctl = null;
  }
}
