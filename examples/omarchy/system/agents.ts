/**
 * Omarchy 4.6 AI coding agents & model usage reader/actions: reads usage records
 * written by `omarchy-agent-usage-update` under ~/.local/state/omarchy/agents/usage/,
 * detects installed agent harnesses on PATH, and launches harnesses / sets defaults /
 * triggers updates without shell interpolation.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { useEffect } from "react";
import { launch } from "proscenium";
import { onPath } from "../launcher/actions.js";
import { hasCommand, omarchyPath, runInTerminal } from "../launcher/omarchy.js";
import type { SessionValue } from "../session.js";
import { openTerminal } from "../terminal.js";
import type { Palette } from "../themes.js";
import { createProcessStore } from "./store.js";

export type MakeKind = "theme" | "plugin" | "app" | "game";

export interface AgentLimit {
  label: string;
  title?: string;
  /** 0..1 ratio of allowance used. */
  percent: number;
  resetsAt?: string;
}

export interface AgentAccount {
  id: string;
  label?: string;
  email?: string;
  plan?: string;
  active?: boolean;
  limits?: AgentLimit[];
  usageStatusText?: string;
  authHelpText?: string;
  limitsStale?: boolean;
}

export interface AgentBalance {
  remaining?: number;
  spent?: number;
  total?: number;
  currency?: string;
}

export interface AgentLine {
  key: string;
  providerId: string;
  harness: string | null;
  keyProvider: boolean;
  name: string;
  account?: AgentAccount;
  accountName: string;
  plan: string;
  ready: boolean;
  installed: boolean;
  defaultId: string;
  limits: readonly AgentLimit[];
  balance?: AgentBalance;
  todayTokens: number;
  weekTokens: number;
  todayPrompts: number;
  todaySessions: number;
  usageStatusText: string;
  authHelpText: string;
  stale: boolean;
  alarming: boolean;
}

export interface AgentsSnapshot {
  lines: readonly AgentLine[];
  defaultAgent: string;
  phrases: readonly string[];
  refreshing: boolean;
  alarming: boolean;
}

const stateDir = process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state");
const configDir = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const usageDir = join(stateDir, "omarchy/agents/usage");
const orderFile = join(stateDir, "omarchy/agents/order.json");
const defaultsDir = join(configDir, "omarchy/defaults");
const defaultAgentFile = join(defaultsDir, "agent");

const harnessByProvider: Record<string, string> = {
  agy: "agy",
  claude: "claude",
  codex: "codex",
  copilot: "copilot",
  cursor: "cursor-agent",
  deepseek: "dsh",
  devin: "devin",
  grok: "grok",
  hermes: "hermes",
  kimi: "kimi",
  muse: "muse",
  opencode: "opencode",
  qwen: "qwen",
};

const keyProviders = new Set(["fireworks", "openrouter", "deepseek", "minimax", "synthetic", "zai"]);

const displayNames: Record<string, string> = {
  agy: "Gemini",
  claude: "Claude",
  codex: "Codex",
  copilot: "Copilot",
  cursor: "Cursor",
  deepseek: "DeepSeek",
  devin: "Devin",
  fireworks: "Fireworks",
  grok: "Grok",
  grokbot: "Grok Bot",
  hermes: "Hermes",
  kimchi: "Kimchi",
  kimi: "Kimi",
  local: "Local",
  minimax: "MiniMax",
  muse: "Muse",
  ollama: "Ollama Cloud",
  opencode: "OpenCode",
  openrouter: "OpenRouter",
  qwen: "Qwen",
  synthetic: "Synthetic",
  vibe: "Mistral Vibe",
  zai: "Z.ai",
};

export const addableProviders: readonly { id: string; name: string }[] = [
  { id: "claude", name: "Claude" },
  { id: "agy", name: "Gemini" },
  { id: "codex", name: "Codex" },
  { id: "grok", name: "Grok" },
  { id: "cursor", name: "Cursor" },
  { id: "copilot", name: "Copilot" },
  { id: "opencode", name: "OpenCode" },
  { id: "kimi", name: "Kimi" },
];

function omarchyEnv(): NodeJS.ProcessEnv {
  if (!omarchyPath) return process.env;
  return { ...process.env, OMARCHY_PATH: omarchyPath, PATH: `${join(omarchyPath, "bin")}:${process.env.PATH ?? ""}` };
}

function omarchyArgv(command: string, args: readonly string[]): string[] {
  if (!omarchyPath) return [command, ...args];
  return ["env", `OMARCHY_PATH=${omarchyPath}`, `PATH=${join(omarchyPath, "bin")}:${process.env.PATH ?? ""}`, command, ...args];
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function readDefaultAgent(): string {
  try {
    return readFileSync(defaultAgentFile, "utf8").trim();
  } catch {
    return "";
  }
}

function formatTokens(count: number): string {
  if (count >= 1e9) return `${(count / 1e9).toFixed(1)}B`;
  if (count >= 1e6) return `${(count / 1e6).toFixed(1)}M`;
  if (count >= 1e3) return `${Math.round(count / 1e3)}K`;
  return String(Math.round(count));
}

export function shortLimitLabel(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes("session") || lower.includes("5-hour") || lower.includes("5h")) return "Session";
  if (lower.includes("week") || lower.includes("7-day")) return "Weekly";
  if (lower.includes("month") || lower.includes("30-day")) return "Monthly";
  if (lower.includes("daily")) return "Daily";
  return label.length > 16 ? `${label.slice(0, 15)}…` : label;
}

export function formatReset(resetsAt?: string): string {
  if (!resetsAt) return "";
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return "";
  const ms = at - Date.now();
  if (ms <= 0) return "now";
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

interface RawRecord {
  id?: string;
  name?: string;
  ready?: boolean;
  tierLabel?: string;
  accountName?: string;
  usageStatusText?: string;
  authHelpText?: string;
  limitsStale?: boolean;
  limits?: { label?: string; title?: string; percent?: number; resetsAt?: string }[];
  accounts?: {
    id?: string;
    label?: string;
    email?: string;
    plan?: string;
    active?: boolean;
    limits?: { label?: string; title?: string; percent?: number; resetsAt?: string }[];
    usageStatusText?: string;
    authHelpText?: string;
    limitsStale?: boolean;
  }[];
  balance?: AgentBalance;
  todayTotalTokens?: number;
  todayPrompts?: number;
  todaySessions?: number;
  totalPrompts?: number;
  totalSessions?: number;
  recentDays?: { date?: string; messageCount?: number }[];
  modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }>;
}

function normalizeLimits(raw: RawRecord["limits"], now: number): AgentLimit[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentLimit[] = [];
  for (const item of raw) {
    const label = typeof item?.title === "string" && item.title ? item.title : typeof item?.label === "string" ? item.label : "";
    if (!label) continue;
    const rawPercent = Number(item?.percent ?? -1);
    if (!Number.isFinite(rawPercent) || rawPercent < 0) continue;
    const resetsAt = typeof item?.resetsAt === "string" ? item.resetsAt : undefined;
    const expired = resetsAt ? Date.parse(resetsAt) <= now : false;
    out.push({ label, title: item?.title, percent: expired ? 0 : Math.min(1, rawPercent), resetsAt });
  }
  return out;
}

function modelTokenSum(entry: NonNullable<RawRecord["modelUsage"]>[string]): number {
  return (
    (Number(entry.inputTokens) || 0) +
    (Number(entry.outputTokens) || 0) +
    (Number(entry.cacheReadInputTokens) || 0) +
    (Number(entry.cacheCreationInputTokens) || 0)
  );
}

function isLineAlarming(line: Pick<AgentLine, "defaultId" | "account" | "ready" | "limits">, defaultAgent: string): boolean {
  if (!line.ready) return false;
  if (defaultAgent && line.defaultId !== defaultAgent) return false;
  if (line.account && line.account.active === false) return false;
  return line.limits.some((limit) => limit.percent >= 0.9);
}

function buildSnapshot(refreshing: boolean, defaultOverride?: string): AgentsSnapshot {
  const now = Date.now();
  const defaultAgent = defaultOverride ?? readDefaultAgent();
  const savedOrder = readJson<unknown>(orderFile);
  const order = Array.isArray(savedOrder) ? savedOrder.map(String) : [];

  const records = new Map<string, RawRecord>();
  if (existsSync(usageDir)) {
    try {
      for (const file of readdirSync(usageDir)) {
        if (!file.endsWith(".json")) continue;
        const parsed = readJson<RawRecord>(join(usageDir, file));
        if (!parsed || typeof parsed !== "object") continue;
        const id = typeof parsed.id === "string" && parsed.id ? parsed.id : file.slice(0, -5);
        records.set(id, parsed);
      }
    } catch {
      // Directory vanished mid-scan.
    }
  }

  let todayTokensTotal = 0;
  let weekTokensTotal = 0;
  let todayPromptsTotal = 0;
  let todaySessionsTotal = 0;
  const modelTotals = new Map<string, number>();

  const lines: AgentLine[] = [];
  const seenProviders = new Set<string>();

  for (const [providerId, rec] of records) {
    seenProviders.add(providerId);
    const harness = harnessByProvider[providerId] ?? null;
    const isKey = keyProviders.has(providerId);
    const cliInstalled = harness !== null && onPath(harness);
    const defaultId = isKey ? "opencode" : (harness ?? "");
    const baseName = typeof rec.name === "string" && rec.name ? rec.name : (displayNames[providerId] ?? providerId);

    const todayTokens = Number(rec.todayTotalTokens) || 0;
    const weekTokens = Array.isArray(rec.recentDays)
      ? rec.recentDays.reduce((sum, day) => sum + (Number(day?.messageCount) || 0), 0)
      : 0;
    const todayPrompts = Number(rec.todayPrompts) || 0;
    const todaySessions = Number(rec.todaySessions) || 0;
    todayTokensTotal += todayTokens;
    weekTokensTotal += weekTokens;
    todayPromptsTotal += todayPrompts;
    todaySessionsTotal += todaySessions;
    if (rec.modelUsage && typeof rec.modelUsage === "object") {
      for (const [model, counts] of Object.entries(rec.modelUsage)) {
        if (counts && typeof counts === "object") {
          modelTotals.set(model, (modelTotals.get(model) ?? 0) + modelTokenSum(counts));
        }
      }
    }

    const accounts = Array.isArray(rec.accounts) ? rec.accounts : [];
    const hasLimits = Array.isArray(rec.limits) && rec.limits.length > 0;
    const hasStats =
      todayTokens > 0 ||
      weekTokens > 0 ||
      (Number(rec.totalPrompts) || 0) > 0 ||
      (Number(rec.totalSessions) || 0) > 0 ||
      Boolean(rec.balance) ||
      hasLimits ||
      accounts.length > 0 ||
      (rec.ready === true && Boolean(rec.tierLabel));

    if (!hasStats && !cliInstalled) continue;

    if (accounts.length > 0) {
      for (const acc of accounts) {
        const id = String(acc.id ?? "");
        const account: AgentAccount = {
          id,
          label: acc.label,
          email: acc.email,
          plan: acc.plan,
          active: acc.active,
        };
        const limits = normalizeLimits(acc.limits, now);
        const partial: AgentLine = {
          key: `${providerId}:${id}`,
          providerId,
          harness,
          keyProvider: isKey,
          name: baseName,
          account,
          accountName: acc.label || acc.email || "",
          plan: acc.plan || rec.tierLabel || "",
          ready: Boolean(rec.ready) && !acc.authHelpText,
          installed: cliInstalled,
          defaultId,
          limits,
          balance: rec.balance,
          todayTokens,
          weekTokens,
          todayPrompts,
          todaySessions,
          usageStatusText: acc.usageStatusText ?? rec.usageStatusText ?? "",
          authHelpText: acc.authHelpText ?? rec.authHelpText ?? "",
          stale: Boolean(acc.limitsStale ?? rec.limitsStale),
          alarming: false,
        };
        partial.alarming = isLineAlarming(partial, defaultAgent);
        lines.push(partial);
      }
    } else {
      const limits = normalizeLimits(rec.limits, now);
      const partial: AgentLine = {
        key: providerId,
        providerId,
        harness,
        keyProvider: isKey,
        name: baseName,
        accountName: rec.accountName ?? "",
        plan: rec.tierLabel ?? "",
        ready: Boolean(rec.ready),
        installed: cliInstalled,
        defaultId,
        limits,
        balance: rec.balance,
        todayTokens,
        weekTokens,
        todayPrompts,
        todaySessions,
        usageStatusText: rec.usageStatusText ?? "",
        authHelpText: rec.authHelpText ?? "",
        stale: Boolean(rec.limitsStale),
        alarming: false,
      };
      partial.alarming = isLineAlarming(partial, defaultAgent);
      lines.push(partial);
    }
  }

  // Include installed CLIs that do not have a usage JSON record yet so users can still launch them.
  for (const [providerId, harness] of Object.entries(harnessByProvider)) {
    if (seenProviders.has(providerId) || !onPath(harness)) continue;
    lines.push({
      key: providerId,
      providerId,
      harness,
      keyProvider: keyProviders.has(providerId),
      name: displayNames[providerId] ?? providerId,
      accountName: "",
      plan: "",
      ready: true,
      installed: true,
      defaultId: harness,
      limits: [],
      todayTokens: 0,
      weekTokens: 0,
      todayPrompts: 0,
      todaySessions: 0,
      usageStatusText: "",
      authHelpText: "",
      stale: false,
      alarming: false,
    });
  }

  const orderIndex = new Map(order.map((key, idx) => [key, idx]));
  lines.sort((a, b) => {
    const oa = orderIndex.get(a.key) ?? orderIndex.get(a.providerId);
    const ob = orderIndex.get(b.key) ?? orderIndex.get(b.providerId);
    if (oa !== undefined && ob !== undefined) return oa - ob;
    if (oa !== undefined) return -1;
    if (ob !== undefined) return 1;
    const aDef = a.defaultId !== "" && a.defaultId === defaultAgent && (!a.account || a.account.active);
    const bDef = b.defaultId !== "" && b.defaultId === defaultAgent && (!b.account || b.account.active);
    if (aDef !== bDef) return aDef ? -1 : 1;
    if (a.limits.length !== b.limits.length) return b.limits.length - a.limits.length;
    if (a.ready !== b.ready) return a.ready ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const phrases: string[] = [];
  if (todayTokensTotal > 0) phrases.push(`${formatTokens(todayTokensTotal)} tokens today`);
  if (weekTokensTotal > 0) phrases.push(`${formatTokens(weekTokensTotal)} tokens this week`);
  if (modelTotals.size > 0) {
    const [topModel] = [...modelTotals.entries()].sort((a, b) => b[1] - a[1])[0]!;
    phrases.push(`Top model · ${topModel}`);
  }
  if (todayPromptsTotal > 0 || todaySessionsTotal > 0) {
    phrases.push(`${todayPromptsTotal} prompts · ${todaySessionsTotal} sessions today`);
  }
  if (phrases.length === 0) {
    phrases.push(lines.length > 0 ? `${lines.length} ${lines.length === 1 ? "agent" : "agents"} ready` : "No agent usage yet");
  }

  return {
    lines,
    defaultAgent,
    phrases,
    refreshing,
    alarming: lines.some((line) => line.alarming),
  };
}

const agentsStore = createProcessStore<AgentsSnapshot>("omarchyAgents", buildSnapshot(false));

const watcherState = {
  users: 0,
  watchers: [] as FSWatcher[],
  debounce: null as ReturnType<typeof setTimeout> | null,
};

function scheduleReload(overrideDefault?: string): void {
  if (watcherState.debounce) clearTimeout(watcherState.debounce);
  watcherState.debounce = setTimeout(() => {
    watcherState.debounce = null;
    agentsStore.set(buildSnapshot(agentsStore.get().refreshing, overrideDefault));
  }, 120);
}

function attachWatchers(): () => void {
  watcherState.users++;
  if (watcherState.users === 1) {
    for (const dir of [usageDir, defaultsDir]) {
      if (!existsSync(dir)) continue;
      try {
        const w = watch(dir, () => scheduleReload());
        w.on("error", () => undefined);
        watcherState.watchers.push(w);
      } catch {
        // Ignore unwatched directory.
      }
    }
    agentsStore.set(buildSnapshot(agentsStore.get().refreshing));
  }
  return () => {
    watcherState.users--;
    if (watcherState.users > 0) return;
    if (watcherState.debounce) {
      clearTimeout(watcherState.debounce);
      watcherState.debounce = null;
    }
    for (const w of watcherState.watchers) w.close();
    watcherState.watchers = [];
  };
}

/** Reactive AI coding agent usage, defaults, and summary phrases. */
export function useAgents(): AgentsSnapshot {
  useEffect(attachWatchers, []);
  return agentsStore.useStore();
}

export function canEditInstructions(): boolean {
  return hasCommand("omarchy-agent-instructions");
}

export function canAddAgent(): boolean {
  return hasCommand("omarchy-agent-account-add");
}

export function canMake(): boolean {
  return hasCommand("omarchy-agent-make");
}

export function isLineLaunchable(line: AgentLine): boolean {
  return line.keyProvider || line.harness !== null;
}

export function refreshAgents(force = false): void {
  if (!hasCommand("omarchy-agent-usage-update") || agentsStore.get().refreshing) {
    agentsStore.set(buildSnapshot(false));
    return;
  }
  agentsStore.update({ refreshing: true });
  execFile(
    "omarchy-agent-usage-update",
    force ? ["--force"] : [],
    { env: omarchyEnv(), timeout: 30_000 },
    () => {
      agentsStore.set(buildSnapshot(false));
    },
  );
}

export function launchAgentLine(line: AgentLine, theme: Palette, makeKind?: MakeKind): void {
  if (!isLineLaunchable(line)) return;
  const targetArgs = line.keyProvider
    ? ["--provider", line.providerId]
    : ["--agent", line.harness!];

  if (makeKind && hasCommand("omarchy-agent-make")) {
    const argv = omarchyArgv("omarchy-agent-make", [...targetArgs, makeKind]);
    if (!line.keyProvider && line.account && !line.account.active && hasCommand("omarchy-agent-account-use")) {
      execFile("omarchy-agent-account-use", [line.providerId, String(line.account.id)], { env: omarchyEnv() }, () => {
        launch(argv);
      });
    } else {
      launch(argv);
    }
    return;
  }

  if (hasCommand("omarchy-agent")) {
    const argv = omarchyArgv("omarchy-agent", targetArgs);
    if (!line.keyProvider && line.account && !line.account.active && hasCommand("omarchy-agent-account-use")) {
      execFile("omarchy-agent-account-use", [line.providerId, String(line.account.id)], { env: omarchyEnv() }, () => {
        launch(argv);
      });
    } else {
      launch(argv);
    }
    return;
  }

  if (line.harness) {
    openTerminal(theme, { run: line.harness, title: line.name });
  }
}

export function launchDefaultAgent(theme: Palette): void {
  if (hasCommand("omarchy-agent")) {
    launch(omarchyArgv("omarchy-agent", ["--pick"]));
    return;
  }
  const snap = agentsStore.get();
  const preferred =
    snap.lines.find((line) => line.defaultId && line.defaultId === snap.defaultAgent && line.harness) ??
    snap.lines.find((line) => line.harness && line.installed);
  if (preferred?.harness) openTerminal(theme, { run: preferred.harness, title: preferred.name });
  else openTerminal(theme);
}

export function setDefaultAgent(line: AgentLine): void {
  if (!line.defaultId) return;
  if (line.account && !line.account.active && hasCommand("omarchy-agent-account-use")) {
    execFile("omarchy-agent-account-use", [line.providerId, String(line.account.id)], { env: omarchyEnv() }, () => {
      scheduleReload(line.defaultId);
    });
  }
  if (hasCommand("omarchy-default-agent")) {
    execFile("omarchy-default-agent", ["--select", line.defaultId], { env: omarchyEnv() }, () => {
      scheduleReload(line.defaultId);
    });
  }
  agentsStore.set(buildSnapshot(agentsStore.get().refreshing, line.defaultId));
}

export function openAgentInstructions(): void {
  if (hasCommand("omarchy-agent-instructions")) {
    launch(omarchyArgv("omarchy-agent-instructions", ["--edit"]));
  }
}

export function addAgent(providerId: string, session: SessionValue): void {
  if (!/^[a-z0-9-]+$/.test(providerId) || !hasCommand("omarchy-agent-account-add")) return;
  runInTerminal(session, `omarchy-agent-account-add ${providerId}`, `Add ${displayNames[providerId] ?? providerId}`);
}

export function makeWithDefault(kind: MakeKind): void {
  if (hasCommand("omarchy-agent-make")) {
    launch(omarchyArgv("omarchy-agent-make", [kind]));
  }
}
