import { execFile } from "node:child_process";
import { watch as fsWatch, type FSWatcher } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { AgentKind } from "./personas.js";

export type HarnessSource = "claude" | "codex" | "opencode" | "antigravity" | "tmux";

export interface ToolDiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
}

export interface ToolDiffSummary {
  added: number;
  removed: number;
  lines: ToolDiffLine[];
  truncated?: boolean;
}

export interface ToolCallBlock {
  kind: "tool";
  id: string;
  name: string;
  summary: string;
  filePath?: string;
  diff?: ToolDiffSummary;
  input?: string;
  output?: string;
  status: "running" | "done" | "error";
}

export interface ThinkingBlock {
  kind: "thinking";
  id: string;
  text: string;
}

export interface TextBlock {
  kind: "text";
  id: string;
  text: string;
}

export type TranscriptBlock = TextBlock | ThinkingBlock | ToolCallBlock;

export interface TranscriptTurn {
  id: string;
  role: "user" | "assistant" | "system";
  timestamp?: number;
  model?: string;
  blocks: TranscriptBlock[];
}

export interface TranscriptSessionSummary {
  source: HarnessSource;
  sessionId: string;
  title: string;
  cwd: string;
  updatedAt: number;
  sourcePath?: string;
  model?: string;
}

export interface TranscriptSession extends TranscriptSessionSummary {
  turns: TranscriptTurn[];
  costUsd?: number;
  tokens?: { input: number; output: number };
}

function runCmd(cmd: string, args: string[], timeout = 2500): Promise<string | null> {
  return new Promise((done) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout) => {
      done(err ? null : String(stdout));
    });
  });
}

function trimPath(p: string): string {
  return p.replace(/\/+$/, "") || "/";
}

function clipText(raw: string, maxChars = 4000): string {
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, maxChars)}\n… (${raw.length - maxChars} chars truncated)`;
}

function stringifyCompact(value: unknown, maxChars = 1600): string {
  if (typeof value === "string") return clipText(value.trim(), maxChars);
  if (value === null || value === undefined) return "";
  try {
    return clipText(JSON.stringify(value, null, 2), maxChars);
  } catch {
    return clipText(String(value), maxChars);
  }
}

/** Encodes a workspace path into Claude Code's `~/.claude/projects/<dir>` folder name. */
export function encodeClaudeProjectDir(cwd: string): string {
  return trimPath(cwd).replace(/[/.]/g, "-");
}

export function humanizeToolName(raw: string): string {
  const clean = raw.replace(/^default_api:/, "").trim();
  const map: Record<string, string> = {
    read_file: "Read",
    edit_file: "Edit",
    write_file: "Write",
    replace_file_content: "Edit",
    multi_replace_file_content: "Edit",
    run_command: "Run",
    exec_command: "Run",
    Bash: "Run",
    bash: "Run",
    grep_search: "Search",
    find_by_name: "Find",
    update_steps: "Steps",
    search_web: "Web",
  };
  return map[clean] ?? clean;
}

/**
 * Extracts a compact line diff from structured file-edit tool inputs (Claude Edit/Write,
 * Antigravity edit_file/write_file, OpenCode edit/write).
 */
export function extractToolDiff(
  name: string,
  inputObj: Record<string, unknown> | null,
): ToolDiffSummary | undefined {
  if (!inputObj) return undefined;
  const pairs: { oldText: string; newText: string }[] = [];

  if (typeof inputObj.old_string === "string" && typeof inputObj.new_string === "string") {
    pairs.push({ oldText: inputObj.old_string, newText: inputObj.new_string });
  } else if (typeof inputObj.Target === "string" && typeof inputObj.Replacement === "string") {
    pairs.push({ oldText: inputObj.Target, newText: inputObj.Replacement });
  } else if (Array.isArray(inputObj.Edits)) {
    for (const e of inputObj.Edits) {
      if (e && typeof e === "object") {
        const rec = e as Record<string, unknown>;
        if (typeof rec.Target === "string" && typeof rec.Replacement === "string") {
          pairs.push({ oldText: rec.Target, newText: rec.Replacement });
        }
      }
    }
  } else if (
    /write/i.test(name) &&
    (typeof inputObj.Content === "string" || typeof inputObj.content === "string")
  ) {
    const content = String(inputObj.Content ?? inputObj.content);
    pairs.push({ oldText: "", newText: content });
  }

  if (pairs.length === 0) return undefined;

  const lines: ToolDiffLine[] = [];
  let added = 0;
  let removed = 0;
  const maxLines = 48;

  for (const { oldText, newText } of pairs) {
    const oldLines = oldText ? oldText.replace(/\r\n?/g, "\n").split("\n") : [];
    const newLines = newText ? newText.replace(/\r\n?/g, "\n").split("\n") : [];

    // Trim shared prefix/suffix context lines so the diff stays tight and focused.
    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix++;
    }

    const delSlice = oldLines.slice(prefix, oldLines.length - suffix);
    const addSlice = newLines.slice(prefix, newLines.length - suffix);
    removed += delSlice.length;
    added += addSlice.length;

    if (prefix > 0 && lines.length < maxLines) {
      lines.push({ kind: "ctx", text: oldLines[prefix - 1]! });
    }
    for (const l of delSlice) {
      if (lines.length < maxLines) lines.push({ kind: "del", text: l });
    }
    for (const l of addSlice) {
      if (lines.length < maxLines) lines.push({ kind: "add", text: l });
    }
    if (suffix > 0 && lines.length < maxLines) {
      lines.push({ kind: "ctx", text: oldLines[oldLines.length - suffix]! });
    }
  }

  if (added === 0 && removed === 0) return undefined;
  return { added, removed, lines, truncated: added + removed > lines.length };
}

function stripWrappingQuotes(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      return s.slice(1, -1).trim();
    }
  }
  return s;
}

function extractToolSummary(
  name: string,
  inputObj: Record<string, unknown> | null,
): { summary: string; filePath?: string; diff?: ToolDiffSummary } {
  if (!inputObj) return { summary: "" };
  const diff = extractToolDiff(name, inputObj);
  const rawFilePath =
    (typeof inputObj.file_path === "string" && inputObj.file_path) ||
    (typeof inputObj.path === "string" && inputObj.path) ||
    (typeof inputObj.Path === "string" && inputObj.Path) ||
    (typeof inputObj.notebook_path === "string" && inputObj.notebook_path) ||
    undefined;
  const filePath = rawFilePath ? stripWrappingQuotes(rawFilePath) : undefined;

  const rawToolSummary =
    (typeof inputObj.toolSummary === "string" && inputObj.toolSummary.trim()) ||
    (typeof inputObj.description === "string" && inputObj.description.trim()) ||
    undefined;
  const toolSummary = rawToolSummary ? stripWrappingQuotes(rawToolSummary) : undefined;

  const rawCommand =
    (typeof inputObj.command === "string" && inputObj.command) ||
    (typeof inputObj.cmd === "string" && inputObj.cmd) ||
    (typeof inputObj.CommandLine === "string" && inputObj.CommandLine) ||
    undefined;
  const command = rawCommand ? stripWrappingQuotes(rawCommand) : undefined;

  const rawPattern =
    (typeof inputObj.pattern === "string" && inputObj.pattern) ||
    (typeof inputObj.query === "string" && inputObj.query) ||
    (typeof inputObj.url === "string" && inputObj.url) ||
    undefined;
  const pattern = rawPattern ? stripWrappingQuotes(rawPattern) : undefined;

  if (filePath) {
    const short = filePath.split("/").slice(-2).join("/");
    return { summary: short, filePath, diff };
  }
  if (toolSummary) {
    return { summary: toolSummary.length > 64 ? `${toolSummary.slice(0, 63)}…` : toolSummary, diff };
  }
  if (command) {
    const firstLine = command.trim().replace(/\s+/g, " ");
    return { summary: firstLine.length > 64 ? `${firstLine.slice(0, 63)}…` : firstLine, diff };
  }
  if (pattern) {
    const clean = pattern.trim();
    return { summary: clean.length > 60 ? `${clean.slice(0, 59)}…` : clean, diff };
  }
  if (name.toLowerCase().includes("todo") && Array.isArray(inputObj.todos)) {
    return { summary: `${inputObj.todos.length} tasks` };
  }
  if (Array.isArray(inputObj.steps)) {
    const done = inputObj.steps.filter((s) => s && typeof s === "object" && (s as Record<string, unknown>).status === "done").length;
    return { summary: `${done}/${inputObj.steps.length} done` };
  }
  return { summary: "", diff };
}

function parseMaybeJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }
  return null;
}

function extractToolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") parts.push(item);
      else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        if (typeof rec.text === "string") parts.push(rec.text);
      }
    }
    return parts.join("\n");
  }
  return stringifyCompact(content);
}

export interface JsonlAccumulator {
  feedLine(line: string): boolean;
  snapshot(updatedAt?: number): TranscriptSession;
}

/**
 * Incremental line-by-line accumulator for Claude Code `.jsonl` transcripts.
 */
export function createClaudeAccumulator(
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number } = {},
): JsonlAccumulator {
  const turns: TranscriptTurn[] = [];
  const toolsById = new Map<string, ToolCallBlock>();
  let detectedCwd = meta.cwd ?? "";
  let detectedModel: string | undefined;
  let title = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let lastTs = meta.updatedAt ?? Date.now();
  let seq = 0;

  const pushTurn = (
    role: "user" | "assistant",
    blocks: TranscriptBlock[],
    opts: { id?: string; ts?: number; model?: string },
  ): boolean => {
    if (blocks.length === 0) return false;
    const prev = turns[turns.length - 1];
    // Coalesce consecutive assistant messages from the same agentic step into one clean turn.
    if (role === "assistant" && prev && prev.role === "assistant") {
      prev.blocks.push(...blocks);
      if (opts.model) prev.model = opts.model;
      if (opts.ts) prev.timestamp = opts.ts;
      return true;
    }
    turns.push({
      id: opts.id ?? `turn-${++seq}`,
      role,
      timestamp: opts.ts,
      model: opts.model,
      blocks,
    });
    return true;
  };

  const feedLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return false;
    }

    let changed = false;
    if (!detectedCwd && typeof rec.cwd === "string" && rec.cwd) {
      detectedCwd = rec.cwd;
      changed = true;
    }
    const ts =
      typeof rec.timestamp === "string"
        ? Date.parse(rec.timestamp) || undefined
        : typeof rec.timestamp === "number"
          ? rec.timestamp
          : undefined;
    if (ts && ts > lastTs) lastTs = ts;

    if (rec.type === "last-prompt" && typeof rec.lastPrompt === "string" && !title) {
      title = rec.lastPrompt.trim().slice(0, 80);
      changed = true;
    }

    if (rec.type !== "user" && rec.type !== "assistant") return changed;
    if (rec.isMeta === true) return changed;

    const message = rec.message as Record<string, unknown> | undefined;
    if (!message) return changed;

    const model = typeof message.model === "string" ? message.model : undefined;
    if (model) detectedModel = model;

    const usage = message.usage as Record<string, unknown> | undefined;
    if (usage) {
      if (typeof usage.input_tokens === "number") inputTokens += usage.input_tokens;
      if (typeof usage.output_tokens === "number") outputTokens += usage.output_tokens;
    }

    const content = message.content;
    const blocks: TranscriptBlock[] = [];

    if (typeof content === "string") {
      const cleaned = content.trim();
      if (cleaned && !cleaned.startsWith("<local-command-")) {
        if (rec.type === "user" && !title) title = cleaned.split("\n")[0]!.slice(0, 80);
        blocks.push({ kind: "text", id: `b-${++seq}`, text: cleaned });
      }
    } else if (Array.isArray(content)) {
      for (const item of content) {
        if (!item || typeof item !== "object") continue;
        const c = item as Record<string, unknown>;
        const cType = c.type;
        if (cType === "text" && typeof c.text === "string") {
          const text = c.text.trim();
          if (text) {
            if (rec.type === "user" && !title) title = text.split("\n")[0]!.slice(0, 80);
            blocks.push({ kind: "text", id: `b-${++seq}`, text });
          }
        } else if (cType === "thinking" && typeof c.thinking === "string") {
          const text = c.thinking.trim();
          if (text) blocks.push({ kind: "thinking", id: `b-${++seq}`, text });
        } else if (cType === "tool_use") {
          const id = typeof c.id === "string" ? c.id : `tool-${++seq}`;
          const name = typeof c.name === "string" ? c.name : "Tool";
          const inputObj = parseMaybeJsonObject(c.input);
          const { summary, filePath, diff } = extractToolSummary(name, inputObj);
          const block: ToolCallBlock = {
            kind: "tool",
            id,
            name,
            summary,
            filePath,
            diff,
            input: stringifyCompact(c.input, 1200),
            status: "running",
          };
          toolsById.set(id, block);
          blocks.push(block);
        } else if (cType === "tool_result") {
          const targetId = typeof c.tool_use_id === "string" ? c.tool_use_id : "";
          const outText = clipText(extractToolResultText(c.content).trim(), 3200);
          const isErr = Boolean(c.is_error);
          const existing = targetId ? toolsById.get(targetId) : undefined;
          if (existing) {
            existing.output = outText;
            existing.status = isErr ? "error" : "done";
            changed = true;
          }
        }
      }
    }

    if (
      pushTurn(rec.type, blocks, {
        id: typeof rec.uuid === "string" ? rec.uuid : undefined,
        ts,
        model,
      })
    ) {
      changed = true;
    }
    return changed;
  };

  const snapshot = (updatedAt?: number): TranscriptSession => ({
    source: "claude",
    sessionId: meta.sessionId ?? (meta.sourcePath ? basename(meta.sourcePath, ".jsonl") : "claude"),
    title: title || (detectedCwd ? `Claude · ${basename(detectedCwd)}` : "Claude Session"),
    cwd: detectedCwd,
    model: detectedModel,
    updatedAt: Math.max(lastTs, updatedAt ?? 0),
    sourcePath: meta.sourcePath,
    turns: turns.map((t) => ({ ...t, blocks: t.blocks.map((b) => ({ ...b })) })),
    tokens: inputTokens || outputTokens ? { input: inputTokens, output: outputTokens } : undefined,
  });

  return { feedLine, snapshot };
}

/**
 * Parses a Claude Code `~/.claude/projects/<project>/<id>.jsonl` transcript into
 * structured conversation turns, pairing `tool_result` outputs onto their `tool_use` blocks.
 */
export function parseClaudeJsonl(
  raw: string,
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number } = {},
): TranscriptSession {
  const acc = createClaudeAccumulator(meta);
  for (const line of raw.split("\n")) acc.feedLine(line);
  return acc.snapshot(meta.updatedAt);
}

/**
 * Incremental line-by-line accumulator for Codex CLI rollout `.jsonl` transcripts.
 */
export function createCodexAccumulator(
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number; title?: string } = {},
): JsonlAccumulator {
  const turns: TranscriptTurn[] = [];
  const toolsById = new Map<string, ToolCallBlock>();
  let detectedCwd = meta.cwd ?? "";
  let detectedModel: string | undefined;
  let title = meta.title ?? "";
  let lastTs = meta.updatedAt ?? Date.now();
  let seq = 0;

  const pushTurn = (role: "user" | "assistant", blocks: TranscriptBlock[], ts?: number): boolean => {
    if (blocks.length === 0) return false;
    const prev = turns[turns.length - 1];
    if (role === "assistant" && prev && prev.role === "assistant") {
      prev.blocks.push(...blocks);
      if (ts) prev.timestamp = ts;
      return true;
    }
    turns.push({ id: `cx-${++seq}`, role, timestamp: ts, model: detectedModel, blocks });
    return true;
  };

  const feedLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return false;
    }

    const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) || undefined : undefined;
    if (ts && ts > lastTs) lastTs = ts;
    const payload = rec.payload as Record<string, unknown> | undefined;
    if (!payload) return false;

    if (rec.type === "session_meta") {
      let changed = false;
      if (!detectedCwd && typeof payload.cwd === "string") {
        detectedCwd = payload.cwd;
        changed = true;
      }
      if (typeof payload.model === "string") {
        detectedModel = payload.model;
        changed = true;
      }
      return changed;
    }

    if (rec.type === "turn_context" && typeof payload.model === "string") {
      detectedModel = payload.model;
      return true;
    }

    if (rec.type === "response_item") {
      const pType = payload.type;
      if (pType === "message") {
        const role = payload.role === "user" ? "user" : payload.role === "assistant" ? "assistant" : null;
        if (!role) return false;
        const content = Array.isArray(payload.content) ? payload.content : [];
        const blocks: TranscriptBlock[] = [];
        for (const item of content) {
          if (!item || typeof item !== "object") continue;
          const c = item as Record<string, unknown>;
          const text = typeof c.text === "string" ? c.text.trim() : "";
          if (!text) continue;
          if (role === "user" && (text.startsWith("# AGENTS.md") || text.startsWith("<environment_context>"))) {
            continue;
          }
          if (role === "user" && !title) title = text.split("\n")[0]!.slice(0, 80);
          blocks.push({ kind: "text", id: `cxb-${++seq}`, text });
        }
        return pushTurn(role, blocks, ts);
      }
      if (pType === "reasoning") {
        const summaries = Array.isArray(payload.summary) ? payload.summary : [];
        const parts: string[] = [];
        for (const s of summaries) {
          if (s && typeof s === "object" && typeof (s as Record<string, unknown>).text === "string") {
            parts.push(String((s as Record<string, unknown>).text).trim());
          }
        }
        const joined = parts.filter(Boolean).join("\n");
        if (joined) {
          return pushTurn("assistant", [{ kind: "thinking", id: `cxr-${++seq}`, text: joined }], ts);
        }
        return false;
      }
      if (pType === "function_call" || pType === "custom_tool_call") {
        const id = typeof payload.call_id === "string" ? payload.call_id : `cxt-${++seq}`;
        const name = typeof payload.name === "string" ? payload.name : "Tool";
        const rawArgs = payload.arguments ?? payload.input;
        const inputObj = parseMaybeJsonObject(rawArgs);
        const { summary, filePath, diff } = extractToolSummary(name, inputObj);
        const block: ToolCallBlock = {
          kind: "tool",
          id,
          name,
          summary,
          filePath,
          diff,
          input: stringifyCompact(inputObj ?? rawArgs, 1200),
          status: "running",
        };
        toolsById.set(id, block);
        return pushTurn("assistant", [block], ts);
      }
      if (pType === "function_call_output" || pType === "custom_tool_call_output") {
        const id = typeof payload.call_id === "string" ? payload.call_id : "";
        const existing = id ? toolsById.get(id) : undefined;
        if (existing) {
          const outText = clipText(stringifyCompact(payload.output, 3200), 3200);
          existing.output = outText;
          existing.status = /exit code: [1-9]|"exit_code":[1-9]/i.test(outText) ? "error" : "done";
          return true;
        }
        return false;
      }
    } else if (rec.type === "event_msg" && turns.length === 0) {
      if (payload.type === "user_message" && typeof payload.message === "string" && payload.message.trim()) {
        const text = payload.message.trim();
        if (!title) title = text.split("\n")[0]!.slice(0, 80);
        return pushTurn("user", [{ kind: "text", id: `cxe-${++seq}`, text }], ts);
      }
      if (payload.type === "agent_message" && typeof payload.message === "string" && payload.message.trim()) {
        return pushTurn("assistant", [{ kind: "text", id: `cxe-${++seq}`, text: payload.message.trim() }], ts);
      }
    }
    return false;
  };

  const snapshot = (updatedAt?: number): TranscriptSession => ({
    source: "codex",
    sessionId: meta.sessionId ?? (meta.sourcePath ? basename(meta.sourcePath, ".jsonl") : "codex"),
    title: title || (detectedCwd ? `Codex · ${basename(detectedCwd)}` : "Codex Session"),
    cwd: detectedCwd,
    model: detectedModel,
    updatedAt: Math.max(lastTs, updatedAt ?? 0),
    sourcePath: meta.sourcePath,
    turns: turns.map((t) => ({ ...t, blocks: t.blocks.map((b) => ({ ...b })) })),
  });

  return { feedLine, snapshot };
}

/**
 * Parses a Codex CLI rollout `.jsonl` transcript into structured conversation turns.
 */
export function parseCodexJsonl(
  raw: string,
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number; title?: string } = {},
): TranscriptSession {
  const acc = createCodexAccumulator(meta);
  for (const line of raw.split("\n")) acc.feedLine(line);
  return acc.snapshot(meta.updatedAt);
}

function cleanUserRequestXml(raw: string): string {
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  if (m && m[1]) return m[1].trim();
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .trim();
}

/**
 * Incremental line-by-line accumulator for Antigravity CLI (`agy`) `.jsonl` transcripts.
 */
export function createAntigravityAccumulator(
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number } = {},
): JsonlAccumulator {
  const turns: TranscriptTurn[] = [];
  let pendingTools: ToolCallBlock[] = [];
  let detectedModel: string | undefined;
  let title = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let lastTs = meta.updatedAt ?? Date.now();
  let seq = 0;

  const pushTurn = (
    role: "user" | "assistant",
    blocks: TranscriptBlock[],
    ts?: number,
    model?: string,
  ): boolean => {
    if (blocks.length === 0) return false;
    const prev = turns[turns.length - 1];
    if (role === "assistant" && prev && prev.role === "assistant") {
      prev.blocks.push(...blocks);
      if (ts) prev.timestamp = ts;
      if (model) prev.model = model;
      return true;
    }
    turns.push({ id: `ag-${++seq}`, role, timestamp: ts, model, blocks });
    return true;
  };

  const feedLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return false;
    }
    const ts = typeof rec.created_at === "string" ? Date.parse(rec.created_at) || undefined : undefined;
    if (ts && ts > lastTs) lastTs = ts;

    if (rec.type === "USER_INPUT" && typeof rec.content === "string") {
      const cleaned = cleanUserRequestXml(rec.content);
      if (cleaned) {
        if (!title) title = cleaned.split("\n")[0]!.slice(0, 72);
        pendingTools = [];
        return pushTurn("user", [{ kind: "text", id: `agu-${++seq}`, text: cleaned }], ts);
      }
      return false;
    }

    if (rec.type === "PLANNER_RESPONSE") {
      const model = typeof rec.model === "string" ? rec.model : undefined;
      if (model) detectedModel = model;
      if (typeof rec.input_tokens === "number") inputTokens += rec.input_tokens;
      if (typeof rec.output_tokens === "number") outputTokens += rec.output_tokens;
      const blocks: TranscriptBlock[] = [];
      if (typeof rec.thinking === "string" && rec.thinking.trim()) {
        blocks.push({ kind: "thinking", id: `agt-${++seq}`, text: rec.thinking.trim() });
      }
      if (Array.isArray(rec.tool_calls)) {
        pendingTools = [];
        for (const call of rec.tool_calls) {
          if (!call || typeof call !== "object") continue;
          const c = call as Record<string, unknown>;
          const name = typeof c.name === "string" ? c.name : "tool";
          const argsObj = parseMaybeJsonObject(c.arguments ?? c.args);
          const { summary, filePath, diff } = extractToolSummary(name, argsObj);
          const toolBlock: ToolCallBlock = {
            kind: "tool",
            id: `agc-${++seq}`,
            name,
            summary:
              summary ||
              (typeof argsObj?.toolSummary === "string" ? argsObj.toolSummary : ""),
            filePath,
            diff,
            input: stringifyCompact(argsObj ?? c.arguments, 1000),
            status: "running",
          };
          pendingTools.push(toolBlock);
          blocks.push(toolBlock);
        }
      }
      if (typeof rec.content === "string" && rec.content.trim()) {
        blocks.push({ kind: "text", id: `agr-${++seq}`, text: rec.content.trim() });
      }
      return pushTurn("assistant", blocks, ts, model);
    }

    if (rec.type === "GENERIC" && pendingTools.length > 0) {
      const target = pendingTools.shift()!;
      const text = typeof rec.content === "string" ? rec.content.trim() : "";
      if (text) target.output = clipText(text, 2400);
      target.status = /Command exited with code [1-9]|Encountered error/i.test(text) ? "error" : "done";
      return true;
    }
    return false;
  };

  const snapshot = (updatedAt?: number): TranscriptSession => ({
    source: "antigravity",
    sessionId: meta.sessionId ?? "antigravity",
    title: title || "Antigravity Session",
    cwd: meta.cwd ?? "",
    model: detectedModel,
    updatedAt: Math.max(lastTs, updatedAt ?? 0),
    sourcePath: meta.sourcePath,
    turns: turns.map((t) => ({ ...t, blocks: t.blocks.map((b) => ({ ...b })) })),
    tokens: inputTokens || outputTokens ? { input: inputTokens, output: outputTokens } : undefined,
  });

  return { feedLine, snapshot };
}

/**
 * Parses an Antigravity CLI (`agy`) `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`
 * into structured conversation turns with thoughts, tool calls, and assistant responses.
 */
export function parseAntigravityJsonl(
  raw: string,
  meta: { sessionId?: string; cwd?: string; sourcePath?: string; updatedAt?: number } = {},
): TranscriptSession {
  const acc = createAntigravityAccumulator(meta);
  for (const line of raw.split("\n")) acc.feedLine(line);
  return acc.snapshot(meta.updatedAt);
}

/**
 * Converts a live tmux pane capture into clean transcript turns as a universal fallback
 * when no structured JSONL/SQLite transcript exists yet.
 */
export function parseTmuxCapture(
  raw: string,
  meta: { sessionId: string; cwd: string; label?: string },
): TranscriptSession {
  const cleaned = raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r/g, "")
    .trimEnd();
  const lines = cleaned.split("\n");
  const trimmedLines = lines.slice(-260).join("\n").trim();
  const turns: TranscriptTurn[] = trimmedLines
    ? [
        {
          id: "tmux-live",
          role: "system",
          timestamp: Date.now(),
          blocks: [{ kind: "text", id: "tmux-body", text: trimmedLines }],
        },
      ]
    : [];
  return {
    source: "tmux",
    sessionId: meta.sessionId,
    title: meta.label ? `${meta.label} · Live CLI` : "Live CLI Output",
    cwd: meta.cwd,
    updatedAt: Date.now(),
    turns,
  };
}

async function listClaudeSessions(cwd: string): Promise<TranscriptSessionSummary[]> {
  const projectDir = join(homedir(), ".claude", "projects", encodeClaudeProjectDir(cwd));
  try {
    const entries = await readdir(projectDir);
    const results: TranscriptSessionSummary[] = [];
    for (const file of entries) {
      if (!file.endsWith(".jsonl") || file.startsWith("agent-")) continue;
      const full = join(projectDir, file);
      try {
        const st = await stat(full);
        if (!st.isFile() || st.size < 40) continue;
        results.push({
          source: "claude",
          sessionId: basename(file, ".jsonl"),
          title: `Claude · ${basename(file, ".jsonl").slice(0, 8)}`,
          cwd,
          updatedAt: st.mtimeMs,
          sourcePath: full,
        });
      } catch {}
    }
    results.sort((a, b) => b.updatedAt - a.updatedAt);
    return results.slice(0, 12);
  } catch {
    return [];
  }
}

async function listCodexSessions(cwd: string): Promise<TranscriptSessionSummary[]> {
  const dbPath = join(homedir(), ".codex", "state_5.sqlite");
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const target = trimPath(cwd);
      const rows = db
        .prepare(
          `SELECT id, rollout_path, cwd, title, updated_at FROM threads
           WHERE cwd = ? OR cwd LIKE ?
           ORDER BY updated_at DESC LIMIT 12`,
        )
        .all(target, `${target}/%`) as {
        id: string;
        rollout_path: string;
        cwd: string;
        title: string;
        updated_at: number;
      }[];
      const out: TranscriptSessionSummary[] = [];
      for (const r of rows) {
        if (!r.rollout_path || !r.rollout_path.endsWith(".jsonl")) continue;
        out.push({
          source: "codex",
          sessionId: r.id,
          title: (r.title || `Codex · ${r.id.slice(0, 8)}`).replace(/\s+/g, " ").trim().slice(0, 64),
          cwd: r.cwd || cwd,
          updatedAt: r.updated_at > 1e12 ? r.updated_at : r.updated_at * 1000,
          sourcePath: r.rollout_path,
        });
      }
      return out;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

async function listOpenCodeSessions(cwd: string): Promise<TranscriptSessionSummary[]> {
  const dbPath = join(homedir(), ".local", "share", "opencode", "opencode.db");
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const target = trimPath(cwd);
      const rows = db
        .prepare(
          `SELECT id, directory, title, model, time_updated FROM session
           WHERE directory = ? OR directory LIKE ?
           ORDER BY time_updated DESC LIMIT 12`,
        )
        .all(target, `${target}/%`) as {
        id: string;
        directory: string;
        title: string;
        model: string | null;
        time_updated: number;
      }[];
      return rows.map((r) => ({
        source: "opencode" as const,
        sessionId: r.id,
        title: (r.title || `OpenCode · ${r.id.slice(-8)}`).trim().slice(0, 64),
        cwd: r.directory || cwd,
        model: r.model ?? undefined,
        updatedAt: r.time_updated,
        sourcePath: dbPath,
      }));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

async function readOpenCodeSession(
  summary: TranscriptSessionSummary,
): Promise<TranscriptSession | null> {
  const dbPath = summary.sourcePath ?? join(homedir(), ".local", "share", "opencode", "opencode.db");
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const sRow = db
        .prepare(
          `SELECT id, directory, title, model, cost, tokens_input, tokens_output, time_updated
           FROM session WHERE id = ?`,
        )
        .get(summary.sessionId) as
        | {
            id: string;
            directory: string;
            title: string;
            model: string | null;
            cost: number | null;
            tokens_input: number | null;
            tokens_output: number | null;
            time_updated: number;
          }
        | undefined;
      if (!sRow) return null;

      const messages = db
        .prepare(
          `SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created ASC`,
        )
        .all(summary.sessionId) as { id: string; time_created: number; data: string }[];

      const parts = db
        .prepare(
          `SELECT id, message_id, time_created, data FROM part WHERE session_id = ? ORDER BY time_created ASC`,
        )
        .all(summary.sessionId) as {
        id: string;
        message_id: string;
        time_created: number;
        data: string;
      }[];

      const partsByMsg = new Map<string, { id: string; data: Record<string, unknown> }[]>();
      for (const p of parts) {
        try {
          const parsed = JSON.parse(p.data) as Record<string, unknown>;
          const list = partsByMsg.get(p.message_id) ?? [];
          list.push({ id: p.id, data: parsed });
          partsByMsg.set(p.message_id, list);
        } catch {}
      }

      const turns: TranscriptTurn[] = [];
      let detectedModel = sRow.model ?? undefined;

      for (const m of messages) {
        let mData: Record<string, unknown> = {};
        try {
          mData = JSON.parse(m.data) as Record<string, unknown>;
        } catch {}
        const role = mData.role === "user" ? "user" : "assistant";
        const model =
          typeof mData.modelID === "string"
            ? mData.modelID
            : typeof (mData.model as Record<string, unknown> | undefined)?.modelID === "string"
              ? String((mData.model as Record<string, unknown>).modelID)
              : detectedModel;
        if (model) detectedModel = model;

        const mParts = partsByMsg.get(m.id) ?? [];
        const blocks: TranscriptBlock[] = [];
        for (const p of mParts) {
          const pType = p.data.type;
          if (pType === "text" && typeof p.data.text === "string" && p.data.text.trim()) {
            blocks.push({ kind: "text", id: p.id, text: p.data.text.trim() });
          } else if (
            pType === "reasoning" &&
            typeof p.data.text === "string" &&
            p.data.text.trim()
          ) {
            blocks.push({ kind: "thinking", id: p.id, text: p.data.text.trim() });
          } else if (pType === "tool") {
            const toolName = typeof p.data.tool === "string" ? p.data.tool : "tool";
            const state = (p.data.state as Record<string, unknown> | undefined) ?? {};
            const inputObj = parseMaybeJsonObject(state.input);
            const { summary: autoSummary, filePath, diff } = extractToolSummary(toolName, inputObj);
            const titleStr = typeof state.title === "string" && state.title ? state.title : autoSummary;
            const rawStatus = typeof state.status === "string" ? state.status : "completed";
            const status: ToolCallBlock["status"] =
              rawStatus === "error"
                ? "error"
                : rawStatus === "running" || rawStatus === "pending"
                  ? "running"
                  : "done";
            blocks.push({
              kind: "tool",
              id: p.id,
              name: toolName,
              summary: titleStr,
              filePath,
              diff,
              input: stringifyCompact(state.input, 1200),
              output:
                typeof state.output === "string"
                  ? clipText(state.output.trim(), 3200)
                  : typeof state.error === "string"
                    ? clipText(state.error.trim(), 3200)
                    : undefined,
              status,
            });
          }
        }
        if (blocks.length === 0) continue;
        const prev = turns[turns.length - 1];
        if (role === "assistant" && prev && prev.role === "assistant") {
          prev.blocks.push(...blocks);
          prev.timestamp = m.time_created;
          if (model) prev.model = model;
        } else {
          turns.push({ id: m.id, role, timestamp: m.time_created, model, blocks });
        }
      }

      return {
        source: "opencode",
        sessionId: sRow.id,
        title: sRow.title || summary.title,
        cwd: sRow.directory || summary.cwd,
        model: detectedModel,
        updatedAt: sRow.time_updated,
        sourcePath: dbPath,
        turns,
        costUsd: typeof sRow.cost === "number" && sRow.cost > 0 ? sRow.cost : undefined,
        tokens:
          sRow.tokens_input || sRow.tokens_output
            ? { input: sRow.tokens_input ?? 0, output: sRow.tokens_output ?? 0 }
            : undefined,
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function listAntigravitySessions(cwd: string): Promise<TranscriptSessionSummary[]> {
  const brainDir = join(homedir(), ".gemini", "antigravity-cli", "brain");
  try {
    const entries = await readdir(brainDir);
    const out: TranscriptSessionSummary[] = [];
    for (const convId of entries) {
      const full = join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
      try {
        const st = await stat(full);
        if (!st.isFile() || st.size < 40) continue;
        out.push({
          source: "antigravity",
          sessionId: convId,
          title: `Antigravity · ${convId.slice(0, 8)}`,
          cwd,
          updatedAt: st.mtimeMs,
          sourcePath: full,
        });
      } catch {}
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return out.slice(0, 8);
  } catch {
    return [];
  }
}

/**
 * Lists recent structured transcript sessions available for an attached CLI agent + workspace.
 */
export async function listTranscriptSessions(
  kind: AgentKind,
  cwd: string,
): Promise<TranscriptSessionSummary[]> {
  if (kind === "claude") return listClaudeSessions(cwd);
  if (kind === "codex") return listCodexSessions(cwd);
  if (kind === "opencode") return listOpenCodeSessions(cwd);
  if (kind === "antigravity") return listAntigravitySessions(cwd);
  // For shells or generic harnesses, surface recent sessions across all installed harnesses in this cwd.
  const [c, x, o, a] = await Promise.all([
    listClaudeSessions(cwd),
    listCodexSessions(cwd),
    listOpenCodeSessions(cwd),
    listAntigravitySessions(cwd),
  ]);
  return [...c, ...x, ...o, ...a].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 14);
}

export type TranscriptTransport = "stream" | "poll";

export interface TranscriptWatchUpdate {
  session: TranscriptSession;
  transport: TranscriptTransport;
}

function createAccumulatorForSource(
  summary: TranscriptSessionSummary,
): JsonlAccumulator | null {
  if (summary.source === "claude") {
    return createClaudeAccumulator({
      sessionId: summary.sessionId,
      cwd: summary.cwd,
      sourcePath: summary.sourcePath,
      updatedAt: summary.updatedAt,
    });
  }
  if (summary.source === "codex") {
    return createCodexAccumulator({
      sessionId: summary.sessionId,
      cwd: summary.cwd,
      sourcePath: summary.sourcePath,
      updatedAt: summary.updatedAt,
      title: summary.title,
    });
  }
  if (summary.source === "antigravity") {
    return createAntigravityAccumulator({
      sessionId: summary.sessionId,
      cwd: summary.cwd,
      sourcePath: summary.sourcePath,
      updatedAt: summary.updatedAt,
    });
  }
  return null;
}

/**
 * Watches an active transcript in real time using kernel `inotify` (`fs.watch`) and
 * incremental byte-offset JSONL tailing (`O(delta)` reads per write).
 *
 * - Claude Code / Codex / Antigravity: `fs.watch` + incremental byte-offset tailing
 * - OpenCode: `fs.watch` on `opencode.db` / `opencode.db-wal`
 * - tmux fallback: adaptive capture-pane polling when no structured log exists
 */
export function watchTranscriptSession(
  opts: {
    summary: TranscriptSessionSummary | null;
    tmuxSessionId?: string | null;
    cwd: string;
    label?: string;
    active?: boolean;
  },
  onUpdate: (update: TranscriptWatchUpdate) => void,
): () => void {
  const { summary, tmuxSessionId, cwd, label, active } = opts;
  let closed = false;
  const watchers: FSWatcher[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const intervals = new Set<ReturnType<typeof setInterval>>();

  const addWatcher = (targetPath: string, listener: (eventType: string, filename: string | null) => void): boolean => {
    try {
      const w = fsWatch(targetPath, { persistent: false }, (eventType, filename) => {
        if (!closed) listener(eventType, filename ? String(filename) : null);
      });
      w.on("error", () => {
        try { w.close(); } catch {}
      });
      watchers.push(w);
      return true;
    } catch {
      return false;
    }
  };

  const cleanup = () => {
    closed = true;
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
    watchers.length = 0;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const iv of intervals) clearInterval(iv);
    intervals.clear();
  };

  // 1. JSONL harnesses: real-time inotify + incremental byte-offset tailing
  if (
    summary &&
    summary.sourcePath &&
    (summary.source === "claude" || summary.source === "codex" || summary.source === "antigravity")
  ) {
    const filePath = summary.sourcePath;
    const fileName = basename(filePath);
    let acc = createAccumulatorForSource(summary)!;
    let byteOffset = 0;
    let remainder = "";
    let decoder = new StringDecoder("utf8");
    let hasEmittedInitial = false;
    let draining = false;
    let pendingDrain = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const resetState = () => {
      acc = createAccumulatorForSource(summary)!;
      byteOffset = 0;
      remainder = "";
      decoder = new StringDecoder("utf8");
    };

    const drain = async () => {
      if (closed) return;
      if (draining) {
        pendingDrain = true;
        return;
      }
      draining = true;
      try {
        const st = await stat(filePath);
        if (closed) return;

        // Handle truncation / atomic rewrite cleanly
        if (st.size < byteOffset) {
          resetState();
        }

        const delta = st.size - byteOffset;
        let changed = false;

        if (delta > 0) {
          const fh = await open(filePath, "r");
          try {
            let pos = byteOffset;
            let remaining = delta;
            const chunkSize = Math.min(remaining, 256 * 1024);
            const buf = Buffer.allocUnsafe(chunkSize);
            while (remaining > 0 && !closed) {
              const toRead = Math.min(remaining, buf.length);
              const { bytesRead } = await fh.read(buf, 0, toRead, pos);
              if (bytesRead <= 0) break;
              pos += bytesRead;
              remaining -= bytesRead;
              const text = remainder + decoder.write(buf.subarray(0, bytesRead));
              const lines = text.split("\n");
              remainder = lines.pop() ?? "";
              for (const line of lines) {
                if (acc.feedLine(line)) changed = true;
              }
            }
            byteOffset = pos;
          } finally {
            await fh.close();
          }

          // If the trailing fragment is already a complete JSON line without a trailing newline, parse it once safe.
          if (remainder.trim().startsWith("{") && remainder.trim().endsWith("}")) {
            try {
              JSON.parse(remainder.trim());
              if (acc.feedLine(remainder)) changed = true;
              remainder = "";
            } catch {
              // Incomplete line — keep buffered for the next write.
            }
          }
        }

        if (!closed && (!hasEmittedInitial || changed)) {
          hasEmittedInitial = true;
          onUpdate({
            session: acc.snapshot(st.mtimeMs),
            transport: watching ? "stream" : "poll",
          });
        }
      } catch {
        // File might be mid-rename; safety timer or next dir event will pick it up.
      } finally {
        draining = false;
        if (pendingDrain && !closed) {
          pendingDrain = false;
          void drain();
        }
      }
    };

    const scheduleDrain = (delayMs = 25) => {
      if (closed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (debounceTimer) timers.delete(debounceTimer);
        debounceTimer = null;
        void drain();
      }, delayMs);
      timers.add(debounceTimer);
    };

    const watchedFile = addWatcher(filePath, () => scheduleDrain(20));
    const watchedDir = addWatcher(dirname(filePath), (_ev, fn) => {
      if (!fn || fn === fileName) scheduleDrain(25);
    });
    const watching = watchedFile || watchedDir;

    void drain();
    // Lightweight stat-only safety net (reads 0 bytes if unchanged)
    const safety = setInterval(() => void drain(), watching ? 5000 : 1200);
    intervals.add(safety);

    return cleanup;
  }

  // 2. OpenCode SQLite: watch DB + WAL journal via inotify
  if (summary && summary.source === "opencode") {
    const dbPath = summary.sourcePath ?? join(homedir(), ".local", "share", "opencode", "opencode.db");
    const dbBase = basename(dbPath);
    let lastUpdatedAt = -1;
    let lastTurnSig = "";
    let busy = false;
    let pending = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const refresh = async () => {
      if (closed) return;
      if (busy) {
        pending = true;
        return;
      }
      busy = true;
      try {
        const loaded = await readOpenCodeSession(summary);
        if (!loaded || closed) return;
        const lastTurn = loaded.turns[loaded.turns.length - 1];
        const lastBlock = lastTurn?.blocks[lastTurn.blocks.length - 1];
        const tailLen =
          lastBlock?.kind === "text" || lastBlock?.kind === "thinking"
            ? lastBlock.text.length
            : lastBlock?.kind === "tool"
              ? `${lastBlock.status}:${lastBlock.output?.length ?? 0}`
              : 0;
        const sig = `${loaded.turns.length}|${lastTurn?.blocks.length ?? 0}|${tailLen}`;
        if (loaded.updatedAt !== lastUpdatedAt || sig !== lastTurnSig) {
          lastUpdatedAt = loaded.updatedAt;
          lastTurnSig = sig;
          onUpdate({ session: loaded, transport: watching ? "stream" : "poll" });
        }
      } finally {
        busy = false;
        if (pending && !closed) {
          pending = false;
          void refresh();
        }
      }
    };

    const scheduleRefresh = () => {
      if (closed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (debounceTimer) timers.delete(debounceTimer);
        debounceTimer = null;
        void refresh();
      }, 45);
      timers.add(debounceTimer);
    };

    const watching = addWatcher(dirname(dbPath), (_ev, fn) => {
      if (!fn || fn.startsWith(dbBase)) scheduleRefresh();
    });

    void refresh();
    const safety = setInterval(() => void refresh(), watching ? 4000 : 1200);
    intervals.add(safety);

    return cleanup;
  }

  // 3. Universal tmux live capture fallback (adaptive cadence)
  let lastRaw: string | null = null;
  let busy = false;
  const pollTmux = async () => {
    if (closed || busy) return;
    busy = true;
    try {
      if (tmuxSessionId) {
        const captured = await runCmd("tmux", ["capture-pane", "-p", "-S", "-400", "-t", tmuxSessionId], 2000);
        if (closed) return;
        if (captured !== null && captured !== lastRaw) {
          lastRaw = captured;
          onUpdate({
            session: parseTmuxCapture(captured, { sessionId: tmuxSessionId, cwd, label }),
            transport: "poll",
          });
        }
      } else if (lastRaw === null) {
        lastRaw = "";
        onUpdate({
          session: {
            source: "tmux",
            sessionId: "live",
            title: label ? `${label} · Live` : "Waiting for transcript…",
            cwd,
            updatedAt: Date.now(),
            turns: [],
          },
          transport: "poll",
        });
      }
    } finally {
      busy = false;
    }
  };

  void pollTmux();
  const iv = setInterval(() => void pollTmux(), active ? 450 : 1800);
  intervals.add(iv);
  return cleanup;
}

/**
 * Watches harness session directories via `fs.watch` so newly launched CLI sessions
 * attach automatically without waiting for slow discovery polls.
 */
export function watchTranscriptSessions(
  kind: AgentKind,
  cwd: string,
  onSessions: (sessions: TranscriptSessionSummary[]) => void,
): () => void {
  let closed = false;
  let prevSig = "";
  const watchers: FSWatcher[] = [];
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const refresh = async () => {
    if (closed) return;
    const list = await listTranscriptSessions(kind, cwd);
    if (closed) return;
    const sig = list.map((s) => `${s.source}:${s.sessionId}:${Math.floor(s.updatedAt / 1000)}`).join("|");
    if (sig !== prevSig) {
      prevSig = sig;
      onSessions(list);
    }
  };

  const schedule = () => {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void refresh();
    }, 220);
  };

  const dirsToWatch: string[] = [];
  if (kind === "claude" || kind === "shell") {
    dirsToWatch.push(join(homedir(), ".claude", "projects", encodeClaudeProjectDir(cwd)));
  }
  if (kind === "codex" || kind === "shell") {
    dirsToWatch.push(join(homedir(), ".codex"));
  }
  if (kind === "opencode" || kind === "shell") {
    dirsToWatch.push(join(homedir(), ".local", "share", "opencode"));
  }
  if (kind === "antigravity" || kind === "shell") {
    dirsToWatch.push(join(homedir(), ".gemini", "antigravity-cli", "brain"));
  }

  for (const dir of dirsToWatch) {
    try {
      const w = fsWatch(dir, { persistent: false }, () => schedule());
      w.on("error", () => {
        try { w.close(); } catch {}
      });
      watchers.push(w);
    } catch {}
  }

  void refresh();
  const safety = setInterval(() => void refresh(), 6000);

  return () => {
    closed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    clearInterval(safety);
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
  };
}

/**
 * Extracts the cleanest most-recent meaningful status/output line from a raw tmux pane
 * capture, stripping ANSI sequences, TUI border chrome, and static shortcut hints.
 */
export function extractLiveCliPeek(raw: string): string | null {
  const clean = raw
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
  const lines = clean.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line.length < 3) continue;
    // Skip pure border/rule lines
    if (/^[─━═┄┅┈┉╭╮╰╯│┃┌┐└┘├┤┬┴┼\-_=~•·\s]+$/.test(line)) continue;
    // Strip leading box-drawing borders if wrapped in a panel
    const inner = line.replace(/^[│┃]\s*/, "").replace(/\s*[│┃]$/, "").trim();
    if (inner.length < 3) continue;
    // Skip static CLI bottom-bar chrome / prompt hints
    if (/^[❯›>$]\s*$/.test(inner)) continue;
    if (/^\?\s*for shortcuts|shift\+tab|ctrl\+[a-z]\s+to|esc\s+to\s+(?:interrupt|cancel)|bypass permissions|accept edits|auto-accept/i.test(inner)) {
      continue;
    }
    return inner.length > 96 ? `${inner.slice(0, 95)}…` : inner;
  }
  return null;
}

/**
 * Captures a lightweight 1-line live peek from an active tmux session while the agent is working.
 */
export async function captureLiveCliPeek(tmuxSessionId: string): Promise<string | null> {
  const captured = await runCmd("tmux", ["capture-pane", "-p", "-S", "-20", "-t", tmuxSessionId], 1200);
  if (!captured) return null;
  return extractLiveCliPeek(captured);
}
