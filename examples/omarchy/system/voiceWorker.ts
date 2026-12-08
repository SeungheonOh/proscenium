/**
 * Asynchronous background worker manager delegating multi-step computer control,
 * browser automation, coding, and web research to Codex (`gpt-6-luna` fast mode)
 * or `agy` while keeping Gemini Live responsive for continuous voice conversation.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { startVoiceDesktopServer } from "./voiceTools.js";
import voiceDesktopPath from "./voiceDesktop.mjs?url";

export type WorkerBackend = "codex" | "agy";

const workerBackend: WorkerBackend = process.env.OMARCHY_VOICE_WORKER_BACKEND === "agy" ? "agy" : "codex";
const defaultWorkerModel =
  process.env.OMARCHY_VOICE_WORKER_MODEL ?? (workerBackend === "codex" ? "gpt-6-luna" : "gemini-4-carbon-medium");
const workerFastMode = process.env.OMARCHY_VOICE_WORKER_FAST !== "0";
const workerEffort = process.env.OMARCHY_VOICE_WORKER_EFFORT?.trim() || "";

export type WorkerStatus = "running" | "done" | "error" | "cancelled";

export interface WorkerStep {
  id: number;
  label: string;
  detail: string;
  output?: string;
  state: "active" | "done" | "error";
  at: number;
}

export interface WorkerSnapshot {
  id: number;
  goal: string;
  model: string;
  step: string;
  latestMessage: string;
  reasoning: string;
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

function formatModelTag(model: string, fast: boolean): string {
  const luna = model.match(/^gpt-(\d+(?:\.\d+)?)-luna$/i);
  const pretty = luna ? `GPT-${luna[1]} Luna` : model;
  return fast && workerBackend === "codex" ? `${pretty} · Fast` : pretty;
}

function resolveWorkerBinary(backend: WorkerBackend): string | null {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    const candidate = dir ? join(dir, backend) : "";
    if (candidate && existsSync(candidate)) return candidate;
  }
  const fallbacks =
    backend === "codex"
      ? [
          join(homedir(), ".local/state/omarchy/agent-accounts/bin/codex"),
          "/usr/local/bin/codex",
          "/usr/bin/codex",
        ]
      : ["/usr/bin/agy", "/usr/local/bin/agy"];
  for (const path of fallbacks) {
    if (existsSync(path)) return path;
  }
  return null;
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
  math: "Rendering math",
  ui: "Updating UI",
};

function clipDetail(text: string, max = 60): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function clipStepOutput(raw: unknown, max = 280): string {
  if (raw == null) return "";
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  const clean = text
    .replace(/\u001b\[[0-9;]*[a-zA-Z]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!clean) return "";
  const lines = clean.split("\n").slice(0, 3).join("\n").trim();
  return lines.length > max ? `${lines.slice(0, max - 1)}…` : lines;
}

/** Strips outer `/bin/bash -lc '...'` shell wrappers so desktop commands remain legible. */
function unwrapShellCommand(raw: string): string {
  let cmd = raw.trim();
  const wrapper = cmd.match(/^(?:\/usr\/bin\/|\/bin\/)?(?:ba|z)?sh\s+-[a-z]*c\s+([\s\S]+)$/);
  if (wrapper?.[1]) {
    const inner = wrapper[1].trim();
    if (inner.startsWith("'") && inner.endsWith("'") && inner.length >= 2) {
      cmd = inner.slice(1, -1).replaceAll("'\\''", "'");
    } else if (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2) {
      cmd = inner.slice(1, -1).replaceAll('\\"', '"');
    } else {
      cmd = inner;
    }
  }
  return cmd.trim();
}

function splitShellChain(cmd: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < cmd.length) {
        cur += ch + cmd[++i]!;
        continue;
      }
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "\n" || ch === ";") {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
      continue;
    }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Formats shell / voiceDesktop commands into crisp UI step labels + details. */
function describeCommand(rawCmd: string, summary?: string): { label: string; detail: string } {
  const cmd = unwrapShellCommand(rawCmd);
  const segments = splitShellChain(cmd);
  const desktopSeg = segments.find((seg) => /voiceDesktop\.mjs\s+[a-z-]+/.test(seg));
  if (desktopSeg) {
    const cleanSeg = desktopSeg.replace(/\s+(?:\d?>&?\d*|\|).*$/, "").trim();
    const match = cleanSeg.match(/voiceDesktop\.mjs\s+([a-z-]+)(?:\s+([\s\S]*))?$/);
    if (match) {
      const sub = match[1] ?? "";
      const rest = (match[2] ?? "").replace(/^["']|["']$/g, "");
      return {
        label: desktopSubLabels[sub] ?? "Desktop action",
        detail: clipDetail(rest.replace(/^https?:\/\/(www\.)?/, "")),
      };
    }
  }
  return {
    label: summary?.trim() || "Running command",
    detail: clipDetail(cmd),
  };
}

/** Formats structured voiceDesktop bridge tool calls (fired live over the Unix socket) for AgentStrip. */
function describeDesktopBridgeTool(name: string, args: Record<string, unknown>): { label: string; detail: string } {
  switch (name) {
    case "open_url":
      return {
        label: "Opening URL",
        detail: clipDetail(String(args.url ?? "").replace(/^https?:\/\/(www\.)?/, "")),
      };
    case "take_screenshot_file":
      return { label: "Capturing screen", detail: "" };
    case "mouse_click":
      return { label: "Clicking screen", detail: `(${Math.round(Number(args.x ?? 0))}, ${Math.round(Number(args.y ?? 0))})` };
    case "mouse_move":
      return { label: "Moving pointer", detail: `(${Math.round(Number(args.x ?? 0))}, ${Math.round(Number(args.y ?? 0))})` };
    case "mouse_drag":
      return { label: "Dragging", detail: "" };
    case "mouse_scroll":
      return { label: "Scrolling", detail: "" };
    case "type_text":
      return { label: "Typing text", detail: clipDetail(String(args.text ?? ""), 40) };
    case "press_keys":
      return { label: "Pressing keys", detail: clipDetail(String(args.keys ?? ""), 36) };
    case "launch_app":
      return { label: "Launching app", detail: clipDetail(String(args.command ?? ""), 40) };
    case "manage_window":
      return {
        label: "Managing windows",
        detail: clipDetail([args.action, args.query ?? args.id].filter((v) => v != null && v !== "").join(" "), 40),
      };
    case "switch_workspace":
      return {
        label: "Switching workspace",
        detail: args.canvas ? "canvas" : String(args.workspace ?? ""),
      };
    case "control_system":
      return { label: "Adjusting system", detail: "" };
    case "clipboard":
      return { label: "Clipboard", detail: String(args.action ?? "read") };
    case "push_ui":
      return {
        label: args.kind === "math" ? "Rendering math" : "Updating UI",
        detail: clipDetail(String(args.title ?? ""), 40),
      };
    default:
      return { label: formatToolStep(name), detail: "" };
  }
}

/** Formats raw worker tool calls into crisp human-readable activity rows. */
function describeToolCall(toolName: string, params?: Record<string, unknown>): { label: string; detail: string } {
  if (toolName === "run_command" || toolName === "command_execution") {
    const cmd = typeof params?.CommandLine === "string" ? params.CommandLine : "";
    const summary = typeof params?.toolSummary === "string" ? params.toolSummary : "";
    return describeCommand(cmd, summary);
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
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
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
    return `${goalBlock}\n\nKeep your final response concise, readable, and concrete.`;
  }
  return `You are Omarchy's autonomous desktop worker running behind the live voice assistant on Proscenium Wayland. Complete the task reliably and give a clear, readable final response.

Important environment note:
- This desktop runs the Proscenium Wayland compositor (NOT Hyprland — NEVER call \`hyprctl\`).

Use your built-in tools (shell commands, file editing, web search) AND control the live desktop via \`node ${voiceDesktopPath}\`:
- \`node ${voiceDesktopPath} open-url <url> [browser]\` -> opens a URL directly in Google Chrome / browser (or focuses existing browser window)
- \`node ${voiceDesktopPath} window <list|focus|close> [id_or_query]\` -> lists all live mapped windows with workspace/bounds, or focuses/closes a window
- \`node ${voiceDesktopPath} launch <chrome|terminal|files|command>\` -> launches apps smoothly (resolves chrome -> google-chrome-stable, terminal, etc.)
- \`node ${voiceDesktopPath} screenshot\` -> saves a live screen PNG with a 0..1000 coordinate grid overlay and prints normalized window bounds JSON (inspect it via view_file/read_file)
- \`node ${voiceDesktopPath} click <x> <y> [left|right|middle] [double]\` -> normalized 0..1000 coordinates (0..1000 across screen width & height, matching the screenshot grid)
- \`node ${voiceDesktopPath} move <x> <y>\` -> normalized 0..1000 coordinates
- \`node ${voiceDesktopPath} drag <fx> <fy> <tx> <ty>\` -> normalized 0..1000 coordinates
- \`node ${voiceDesktopPath} scroll <x> <y> <steps>\` -> normalized 0..1000 coordinates
- \`node ${voiceDesktopPath} type [--enter] <text>\`
- \`node ${voiceDesktopPath} keys <chord>\` (e.g. ctrl+l, Return, super+Return)
- \`node ${voiceDesktopPath} workspace <1..10|canvas>\`
- \`node ${voiceDesktopPath} system '{"volume":50,"brightness":70,"night_light":true,"theme":"tokyo-night"}'\`
- \`node ${voiceDesktopPath} clipboard <read|write> [text]\`
- \`node ${voiceDesktopPath} math '<latex>' [title]\` -> renders a crisp KaTeX math formula directly inside the user's transcript UI
- \`node ${voiceDesktopPath} ui '{"kind":"markdown|math|code|html","title":"...","content":"...","caption":"...","mode":"replace|append"}'\` -> pushes rich Markdown (with \`$...$\` / \`$$...$$\` LaTeX, tables, \`\\\`\\\`\\\`mermaid\` diagrams), code, or SVG/HTML UI into the transcript card (or \`ui clear\` to dismiss)

Give a clear, concrete final answer describing what you did and what you found.

${goalBlock}`;
}

export class VoiceWorkerManager {
  private readonly callbacks: WorkerCallbacks;
  private ctl: { socketPath: string; stop: () => void } | null = null;
  private proc: ChildProcess | null = null;
  private conversationId: string | null = null;
  private latest: WorkerSnapshot | null = null;
  private taskSeq = 0;
  private bridgeStepSeq = 10000;
  private readonly pendingBridgeSteps = new Map<number, number>();
  private closed = false;
  private exitHookRegistered = false;
  private readonly exitCleanup = () => this.stopAll();

  constructor(callbacks: WorkerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private upsertTaskStep(taskId: number, stepId: number, next: Omit<WorkerStep, "id" | "at">, activeLabel?: string): void {
    if (!this.latest || this.latest.id !== taskId || !this.latest.running) return;
    const existingIdx = this.latest.steps.findIndex((s) => s.id === stepId);
    const entry: WorkerStep = {
      id: stepId,
      label: next.label,
      detail: next.detail,
      ...(next.output ? { output: next.output } : {}),
      state: next.state,
      at: existingIdx >= 0 ? this.latest.steps[existingIdx]!.at : Date.now(),
    };
    const nextSteps =
      existingIdx >= 0
        ? this.latest.steps.map((s, idx) => (idx === existingIdx ? entry : s))
        : [...this.latest.steps, entry].slice(-20);
    this.latest = {
      ...this.latest,
      step: activeLabel ?? (next.state === "active" ? next.label : this.latest.step),
      steps: nextSteps,
    };
    this.emitUpdate();
  }

  private ensureSocket(): string {
    if (!this.exitHookRegistered) {
      this.exitHookRegistered = true;
      process.once("exit", this.exitCleanup);
    }
    if (!this.ctl) {
      this.ctl = startVoiceDesktopServer({
        onToolCall: (callId, name, args, phase, result) => {
          const cur = this.latest;
          if (!cur || !cur.running) return;
          if (phase === "start") {
            const desc = describeDesktopBridgeTool(name, args);
            const stepId = ++this.bridgeStepSeq;
            this.pendingBridgeSteps.set(callId, stepId);
            this.upsertTaskStep(cur.id, stepId, { label: desc.label, detail: desc.detail, state: "active" }, desc.label);
            return;
          }
          const stepId = this.pendingBridgeSteps.get(callId);
          if (stepId === undefined) return;
          this.pendingBridgeSteps.delete(callId);
          const existing = cur.steps.find((s) => s.id === stepId);
          if (!existing) return;
          const ok = result?.ok !== false;
          this.upsertTaskStep(cur.id, stepId, {
            label: existing.label,
            detail: existing.detail,
            output: existing.output,
            state: ok ? "done" : "error",
          });
        },
      });
    }
    return this.ctl.socketPath;
  }

  private emitUpdate(): void {
    if (this.latest) this.callbacks.onUpdate?.({ ...this.latest });
  }

  startTask(goal: string, opts: { context?: string; newSession?: boolean; replace?: boolean } = {}): Record<string, unknown> {
    if (this.closed) {
      return { ok: false, error: "Worker manager is stopped." };
    }
    const binPath = resolveWorkerBinary(workerBackend);
    if (!binPath) {
      return { ok: false, error: `${workerBackend} CLI is not installed on PATH.` };
    }
    let replacedTaskId: number | undefined;
    if (this.latest?.running && this.proc && this.proc.exitCode === null) {
      if (this.latest.goal.trim().toLowerCase() === goal.trim().toLowerCase() && Date.now() - this.latest.startedAt < 10_000) {
        return {
          ok: true,
          taskId: this.latest.id,
          status: "already_running",
          backend: workerBackend,
          model: defaultWorkerModel,
          fast: workerFastMode,
        };
      }
      if (opts.replace === false) {
        return {
          ok: false,
          error: `Task #${this.latest.id} is already running (${this.latest.step}). Wait or call cancel_agent_task first.`,
          activeTask: { id: this.latest.id, goal: this.latest.goal, step: this.latest.step },
        };
      }
      replacedTaskId = this.latest.id;
      const prevChild = this.proc;
      this.proc = null;
      terminateChild(prevChild);
      this.conversationId = null;
      console.log("[voice] worker: replacing task", replacedTaskId, "with:", goal.slice(0, 80));
    }

    if (opts.newSession) this.conversationId = null;
    this.pendingBridgeSteps.clear();
    const sockPath = this.ensureSocket();
    const id = ++this.taskSeq;
    const modelTag = formatModelTag(defaultWorkerModel, workerFastMode);
    const snap: WorkerSnapshot = {
      id,
      goal,
      model: modelTag,
      step: "Starting agent…",
      latestMessage: "",
      reasoning: "",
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

    let lineBuf = "";
    let stderr = "";
    let accText = "";
    let streamError: string | null = null;
    let nextStepId = 1;
    const stepKeyToId = new Map<string, number>();
    const messageOrder: string[] = [];
    const messageText = new Map<string, string>();
    const authRequiredRe = /Authentication required|Please visit the URL to log in|Not logged in|run ['"]?codex login['"]?|401 Unauthorized/i;

    const allocStepId = (key: string): number => {
      const existing = stepKeyToId.get(key);
      if (existing !== undefined) return existing;
      const allocated = nextStepId++;
      stepKeyToId.set(key, allocated);
      return allocated;
    };

    const upsertStep = (stepId: number, next: Omit<WorkerStep, "id" | "at">, activeLabel?: string) => {
      this.upsertTaskStep(id, stepId, next, activeLabel);
    };

    const rebuildOutput = (stepLabel?: string, latestMsg?: string) => {
      const combined = messageOrder
        .map((k) => messageText.get(k)?.trim() ?? "")
        .filter((s) => s.length > 0)
        .join("\n\n")
        .slice(0, 8000);
      accText = combined;
      if (this.latest?.id === id && this.latest.running) {
        this.latest = {
          ...this.latest,
          ...(stepLabel ? { step: stepLabel } : {}),
          ...(latestMsg !== undefined ? { latestMessage: latestMsg } : {}),
          output: combined,
        };
        this.emitUpdate();
      }
    };

    const finishRun = (status: "done" | "error", step: string, errText: string | null) => {
      if (!this.latest || this.latest.id !== id || !this.latest.running) return;
      if (status === "error") {
        this.conversationId = null;
        console.error(`[voice] worker #${id} error:`, errText);
      } else {
        console.log(`[voice] worker #${id} done`);
      }
      const done: WorkerSnapshot = {
        ...this.latest,
        steps: finalizeSteps(this.latest.steps, status === "done" ? "done" : "error"),
        running: false,
        status,
        step,
        output: accText.trim().slice(0, 8000),
        error: errText,
        finishedAt: Date.now(),
      };
      this.latest = done;
      this.emitUpdate();
      if (!this.closed) this.callbacks.onComplete?.({ ...done });
    };

    const handleCodexEvent = (evt: Record<string, any>) => {
      if (evt.type === "thread.started" && typeof evt.thread_id === "string") {
        this.conversationId = evt.thread_id;
        return;
      }
      if ((evt.type === "turn.failed" || evt.type === "error") && !streamError) {
        streamError = String(evt.error?.message ?? evt.message ?? "Turn failed").trim() || "Turn failed";
        return;
      }
      if ((evt.type === "item.started" || evt.type === "item.updated" || evt.type === "item.completed") && evt.item) {
        const item = evt.item as Record<string, any>;
        const key = String(item.id ?? `item_${nextStepId}`);
        const isDoneEvent = evt.type === "item.completed";

        if (item.type === "command_execution") {
          const stepId = allocStepId(key);
          const desc = describeCommand(String(item.command ?? ""));
          const exitCode = typeof item.exit_code === "number" ? item.exit_code : null;
          const state: WorkerStep["state"] =
            item.status === "in_progress"
              ? "active"
              : item.status === "failed" || (exitCode !== null && exitCode !== 0)
                ? "error"
                : "done";
          const output = clipStepOutput(item.aggregated_output);
          upsertStep(stepId, { label: desc.label, detail: desc.detail, output, state }, state === "active" ? desc.label : undefined);
          return;
        }
        if (item.type === "web_search") {
          const stepId = allocStepId(key);
          const query = String(item.query ?? item.action?.query ?? "");
          upsertStep(stepId, {
            label: "Searching web",
            detail: clipDetail(query),
            state: isDoneEvent ? "done" : "active",
          });
          return;
        }
        if (item.type === "file_change") {
          const stepId = allocStepId(key);
          const changes = Array.isArray(item.changes) ? item.changes : [];
          const files = changes
            .map((c: any) => basename(String(c?.path ?? "")))
            .filter(Boolean)
            .slice(0, 3)
            .join(", ");
          upsertStep(stepId, {
            label: "Editing files",
            detail: clipDetail(files),
            state: isDoneEvent ? "done" : "active",
          });
          return;
        }
        if (item.type === "mcp_tool_call") {
          const stepId = allocStepId(key);
          const tool = String(item.tool ?? item.server ?? "tool");
          const detail = String(item.server ?? "");
          const state: WorkerStep["state"] =
            item.status === "in_progress" ? "active" : item.status === "failed" ? "error" : "done";
          upsertStep(stepId, {
            label: formatToolStep(tool),
            detail: clipDetail(detail),
            output: clipStepOutput(item.error ?? item.result),
            state,
          });
          return;
        }
        if (item.type === "reasoning") {
          const text = String(item.text ?? "").trim().slice(0, 400);
          if (this.latest?.id === id && this.latest.running && text) {
            const hasActiveTool = this.latest.steps.some((s) => s.state === "active");
            this.latest = {
              ...this.latest,
              reasoning: text,
              ...(hasActiveTool ? {} : { step: "Reasoning…" }),
            };
            this.emitUpdate();
          }
          return;
        }
        if (item.type === "agent_message" && typeof item.text === "string") {
          if (!messageText.has(key)) messageOrder.push(key);
          messageText.set(key, item.text);
          const snippet = item.text.replace(/\s+/g, " ").trim().slice(0, 240);
          rebuildOutput(isDoneEvent ? "Responding" : "Writing response…", snippet);
          return;
        }
        if (item.type === "error") {
          const msg = String(item.message ?? item.text ?? "").trim();
          if (msg) streamError = msg;
          return;
        }
        const fallbackStepId = allocStepId(key);
        const detail = clipDetail(String(item.query ?? item.url ?? item.command ?? item.name ?? ""));
        upsertStep(fallbackStepId, {
          label: formatToolStep(String(item.type ?? "tool")),
          detail,
          state: isDoneEvent ? "done" : "active",
        });
      }
    };

    const handleAgyEvent = (evt: Record<string, any>) => {
      if (typeof evt.conversation_id === "string") {
        this.conversationId = evt.conversation_id;
      }
      if (evt.event === "step_update" && evt.step_update) {
        const su = evt.step_update as Record<string, any>;
        if (typeof su.conversation_id === "string") this.conversationId = su.conversation_id;
        if (su.step_type === "tool" && this.latest?.id === id && this.latest.running) {
          const key = typeof su.step_index === "number" ? `agy_${su.step_index}` : `agy_${nextStepId}`;
          const params = (su.tool_info?.parameters ?? undefined) as Record<string, unknown> | undefined;
          if (su.state === "ACTIVE") {
            const stepId = allocStepId(key);
            const desc = describeToolCall(String(su.tool_name ?? ""), params);
            upsertStep(stepId, { label: desc.label, detail: desc.detail, state: "active" });
          } else if (su.state === "DONE") {
            const stepId = stepKeyToId.get(key);
            if (stepId !== undefined) {
              const existing = this.latest.steps.find((s) => s.id === stepId);
              if (existing) upsertStep(stepId, { label: existing.label, detail: existing.detail, output: existing.output, state: "done" });
            }
          }
        } else if (su.step_type === "agent_response" && typeof su.text_delta === "string") {
          accText += su.text_delta;
          if (this.latest?.id === id && this.latest.running) {
            const clean = accText.trim();
            this.latest = {
              ...this.latest,
              output: clean.slice(0, 8000),
              latestMessage: clean.replace(/\s+/g, " ").slice(-240),
            };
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
    };

    const handleLine = (rawLine: string): boolean => {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith("{")) {
        return trimmed.length > 0 && authRequiredRe.test(trimmed);
      }
      try {
        const evt = JSON.parse(trimmed) as Record<string, any>;
        if (typeof evt.type === "string") handleCodexEvent(evt);
        else handleAgyEvent(evt);
      } catch {
        // ignore non-JSON progress lines
      }
      return Boolean(streamError && authRequiredRe.test(streamError));
    };

    const spawnAttempt = (useResume: boolean) => {
      const continuing = useResume && Boolean(this.conversationId);
      const prompt = buildWorkerPrompt(goal, opts.context, continuing);
      let args: string[];
      if (workerBackend === "codex") {
        args = continuing
          ? [
              "exec",
              "resume",
              "--json",
              "-m",
              defaultWorkerModel,
              "--dangerously-bypass-approvals-and-sandbox",
              "--skip-git-repo-check",
            ]
          : [
              "exec",
              "--json",
              "-m",
              defaultWorkerModel,
              "--dangerously-bypass-approvals-and-sandbox",
              "--skip-git-repo-check",
            ];
        if (workerFastMode) {
          args.push("--enable", "fast_mode", "-c", 'service_tier="fast"');
        }
        if (workerEffort) {
          args.push("-c", `model_reasoning_effort="${workerEffort}"`);
        }
        if (continuing && this.conversationId) {
          args.push(this.conversationId, prompt);
        } else {
          args.push(prompt);
        }
      } else {
        args = [
          "--model",
          defaultWorkerModel,
          "--dangerously-skip-permissions",
          "--disable-slash-commands",
          "--output-format",
          "stream-json",
        ];
        if (continuing && this.conversationId) {
          args.push("--conversation", this.conversationId);
        }
        args.push(`--print=${prompt}`);
      }

      const child = spawn(binPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, OMARCHY_VOICE_WORKER_SOCK: sockPath },
      });
      this.proc = child;
      child.stdout?.on("error", () => {});
      child.stderr?.on("error", () => {});

      const failAuthRequired = () => {
        if (this.proc !== child) return;
        this.proc = null;
        terminateChild(child);
        const hint =
          workerBackend === "codex"
            ? "codex login required — run 'codex login' in a terminal"
            : "agy login required — run 'agy' in a terminal to sign in";
        finishRun("error", "Login required", hint);
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        if (this.proc !== child) return;
        lineBuf += chunk.toString("utf8");
        let nl = lineBuf.indexOf("\n");
        while (nl !== -1) {
          if (handleLine(lineBuf.slice(0, nl))) {
            failAuthRequired();
            return;
          }
          lineBuf = lineBuf.slice(nl + 1);
          nl = lineBuf.indexOf("\n");
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        if (this.proc !== child) return;
        const text = chunk.toString("utf8");
        if (authRequiredRe.test(text)) {
          failAuthRequired();
          return;
        }
        if (stderr.length < 4096) stderr += text;
      });

      const resetForFreshRetry = (stepText: string) => {
        this.conversationId = null;
        lineBuf = "";
        stderr = "";
        streamError = null;
        stepKeyToId.clear();
        messageOrder.length = 0;
        messageText.clear();
        this.pendingBridgeSteps.clear();
        if (this.latest?.id === id && this.latest.running) {
          this.latest = { ...this.latest, step: stepText };
          this.emitUpdate();
        }
      };

      child.on("error", (err) => {
        if (this.proc !== child) return;
        this.proc = null;
        if (workerBackend === "codex" && continuing && !accText.trim()) {
          console.error("[voice] worker: resume error, retrying fresh thread:", err.message);
          resetForFreshRetry("Retrying fresh session…");
          spawnAttempt(false);
          return;
        }
        finishRun("error", "Failed", err.message);
      });

      child.on("close", (code) => {
        if (this.proc !== child) return;
        this.proc = null;
        if (!this.latest || this.latest.id !== id || !this.latest.running) return;
        if (lineBuf.trim() && handleLine(lineBuf)) {
          failAuthRequired();
          return;
        }
        const ok = code === 0 && !streamError;
        if (!ok && workerBackend === "codex" && continuing && !accText.trim()) {
          const errReason = streamError || stderr.trim().split("\n").pop() || `exit code ${code}`;
          console.error("[voice] worker: resume failed, retrying fresh thread:", errReason);
          resetForFreshRetry("Retrying fresh session…");
          spawnAttempt(false);
          return;
        }
        const errText = ok ? null : streamError || stderr.trim().split("\n").pop() || `Worker exited with code ${code}`;
        finishRun(ok ? "done" : "error", ok ? "Completed" : "Failed", errText);
      });
    };

    console.log(`[voice] worker start #${id}:`, goal.slice(0, 100), this.conversationId ? "(resume)" : "(new)");
    spawnAttempt(true);

    return {
      ok: true,
      taskId: id,
      status: "started",
      ...(replacedTaskId !== undefined ? { replacedTaskId } : {}),
      backend: workerBackend,
      model: defaultWorkerModel,
      fast: workerFastMode,
    };
  }

  getStatus(): Record<string, unknown> {
    if (!this.latest) return { ok: true, running: false, status: "idle" };
    return {
      ok: true,
      id: this.latest.id,
      goal: this.latest.goal,
      model: this.latest.model,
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
    this.conversationId = null;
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
    if (this.exitHookRegistered) {
      this.exitHookRegistered = false;
      process.removeListener("exit", this.exitCleanup);
    }
    this.cancelTask();
    this.conversationId = null;
    this.pendingBridgeSteps.clear();
    this.ctl?.stop();
    this.ctl = null;
  }
}
