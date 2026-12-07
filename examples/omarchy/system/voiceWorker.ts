/**
 * Asynchronous background worker manager delegating multi-step computer control,
 * browser automation, coding, and web research to `agy` (Google AI Ultra) while
 * keeping Gemini Live responsive for continuous voice conversation.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { startVoiceDesktopServer } from "./voiceTools.js";
import voiceDesktopPath from "./voiceDesktop.mjs?url";

const defaultWorkerModel = process.env.OMARCHY_VOICE_WORKER_MODEL ?? "gemini-4-carbon-medium";

export type WorkerStatus = "running" | "done" | "error" | "cancelled";

export interface WorkerStep {
  id: number;
  label: string;
  detail: string;
  state: "active" | "done" | "error";
  at: number;
}

export interface WorkerSnapshot {
  id: number;
  goal: string;
  step: string;
  steps: readonly WorkerStep[];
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

const desktopSubLabels: Record<string, string> = {
  "open-url": "Opening URL",
  screenshot: "Capturing screen",
  click: "Clicking screen",
  move: "Moving pointer",
  drag: "Dragging",
  scroll: "Scrolling",
  type: "Typing text",
  keys: "Pressing keys",
  launch: "Launching app",
  window: "Managing windows",
  workspace: "Switching workspace",
  system: "Adjusting system",
  clipboard: "Clipboard",
};

function clipDetail(text: string, max = 60): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Formats raw agy stream-json tool calls into crisp human-readable activity rows. */
export function describeToolCall(toolName: string, params?: Record<string, unknown>): { label: string; detail: string } {
  if (toolName === "run_command") {
    const cmd = typeof params?.CommandLine === "string" ? params.CommandLine.trim() : "";
    const desktopMatch = cmd.match(/voiceDesktop\.mjs\s+([a-z-]+)(?:\s+(.*))?$/);
    if (desktopMatch) {
      const sub = desktopMatch[1] ?? "";
      const rest = (desktopMatch[2] ?? "").replace(/^["']|["']$/g, "");
      return {
        label: desktopSubLabels[sub] ?? "Desktop action",
        detail: clipDetail(rest.replace(/^https?:\/\/(www\.)?/, "")),
      };
    }
    const summary = typeof params?.toolSummary === "string" ? params.toolSummary.trim() : "";
    return {
      label: summary || "Running command",
      detail: clipDetail(cmd),
    };
  }
  if (toolName === "search_web") {
    return { label: "Searching web", detail: clipDetail(String(params?.query ?? "")) };
  }
  if (toolName === "view_file") {
    const p = String(params?.AbsolutePath ?? params?.Path ?? "");
    return {
      label: p.endsWith(".png") ? "Inspecting screen" : "Reading file",
      detail: clipDetail(basename(p) || p),
    };
  }
  if (toolName.startsWith("browser_")) {
    const url = String(params?.Url ?? params?.url ?? "");
    return {
      label: "Controlling browser",
      detail: clipDetail(url ? url.replace(/^https?:\/\/(www\.)?/, "") : toolName.replace("browser_", "")),
    };
  }
  if (["edit_file", "replace_file_content", "multi_replace_file_content", "write_file", "write_to_file"].includes(toolName)) {
    const p = String(params?.TargetFile ?? params?.Path ?? "");
    return { label: "Editing file", detail: clipDetail(basename(p) || p) };
  }
  return { label: formatToolStep(toolName), detail: "" };
}

function finalizeSteps(steps: readonly WorkerStep[], endState: "done" | "error"): WorkerStep[] {
  return steps.map((s) => (s.state === "active" ? { ...s, state: endState } : s));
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
      steps: [],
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
    let fallbackStepSeq = 1000;
    const authRequiredRe = /Authentication required|Please visit the URL to log in/i;

    const failAuthRequired = () => {
      if (!this.latest || this.latest.id !== id || !this.latest.running) return;
      if (this.proc === child) this.proc = null;
      terminateChild(child);
      const done: WorkerSnapshot = {
        ...this.latest,
        steps: finalizeSteps(this.latest.steps, "error"),
        running: false,
        status: "error",
        step: "Login required",
        output: accText.trim().slice(0, 1200),
        error: "agy login required — run 'agy' in a terminal to sign in",
        finishedAt: Date.now(),
      };
      this.latest = done;
      this.emitUpdate();
      if (!this.closed) this.callbacks.onComplete?.({ ...done });
    };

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
          if (su.step_type === "tool" && this.latest?.id === id && this.latest.running) {
            const stepId = typeof su.step_index === "number" ? su.step_index : ++fallbackStepSeq;
            const params = (su.tool_info?.parameters ?? undefined) as Record<string, unknown> | undefined;
            if (su.state === "ACTIVE") {
              const desc = describeToolCall(String(su.tool_name ?? ""), params);
              const existing = this.latest.steps.findIndex((s) => s.id === stepId);
              const nextStep: WorkerStep = { id: stepId, label: desc.label, detail: desc.detail, state: "active", at: Date.now() };
              const nextSteps =
                existing >= 0
                  ? this.latest.steps.map((s, idx) => (idx === existing ? nextStep : s))
                  : [...this.latest.steps, nextStep].slice(-6);
              this.latest = { ...this.latest, step: desc.label, steps: nextSteps };
              this.emitUpdate();
            } else if (su.state === "DONE") {
              const nextSteps = this.latest.steps.map((s) => (s.id === stepId ? { ...s, state: "done" as const } : s));
              this.latest = { ...this.latest, steps: nextSteps };
              this.emitUpdate();
            }
          } else if (su.step_type === "agent_response" && typeof su.text_delta === "string") {
            accText += su.text_delta;
            if (this.latest?.id === id && this.latest.running) {
              this.latest = { ...this.latest, output: accText.trim().slice(0, 600) };
              this.emitUpdate();
            }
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
      const text = chunk.toString("utf8");
      if (authRequiredRe.test(text)) {
        failAuthRequired();
        return;
      }
      lineBuf += text;
      let nl = lineBuf.indexOf("\n");
      while (nl !== -1) {
        handleLine(lineBuf.slice(0, nl));
        lineBuf = lineBuf.slice(nl + 1);
        nl = lineBuf.indexOf("\n");
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (authRequiredRe.test(text)) {
        failAuthRequired();
        return;
      }
      if (stderr.length < 2048) stderr += text;
    });

    child.on("error", (err) => {
      if (this.proc === child) this.proc = null;
      if (!this.latest || this.latest.id !== id || !this.latest.running) return;
      const done: WorkerSnapshot = {
        ...this.latest,
        steps: finalizeSteps(this.latest.steps, "error"),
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
        steps: finalizeSteps(this.latest.steps, ok ? "done" : "error"),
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
        steps: finalizeSteps(cur.steps, "error"),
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
