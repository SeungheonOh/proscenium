export type AgentKind = "claude" | "codex" | "antigravity" | "opencode" | "shell" | "app";

export type AgentUiVariant =
  | "approval-studio"
  | "diff-runner"
  | "research-canvas"
  | "command-deck"
  | "terminal-ops"
  | "window-app";

export interface AgentQuickAction {
  label: string;
  kind: "prompt" | "key";
  value: string;
  tone?: "accent" | "danger" | "default";
}

export interface AgentPersona {
  id: AgentKind;
  name: string;
  shortName: string;
  glyph: string;
  tagline: string;
  modeLabel: string;
  uiVariant: AgentUiVariant;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  accentGlow: string;
  command: string;
  launchable: boolean;
  promptPlaceholder: string;
  quickActions: readonly AgentQuickAction[];
  footPalette: (isDark: boolean) => string[];
}

export function buildFootPalette(
  isDark: boolean,
  darkSelBgHex: string,
  darkAccentHex: string,
  lightSelBgHex: string,
  lightAccentHex: string,
): string[] {
  const darkColors = {
    background: "0c0e13",
    foreground: "eceff4",
    "selection-background": darkSelBgHex,
    "selection-foreground": "eceff4",
    regular0: "1c212b",
    regular1: "f36c6c",
    regular2: "56d38b",
    regular3: "f2b866",
    regular4: darkAccentHex,
    regular5: "c084fc",
    regular6: "38bdf8",
    regular7: "cdd6e5",
    bright0: "5b6578",
    bright1: "ff8a8a",
    bright2: "7ce8ab",
    bright3: "ffd089",
    bright4: darkAccentHex,
    bright5: "d8b4fe",
    bright6: "7dd3fc",
    bright7: "ffffff",
  };
  const lightColors = {
    background: "ffffff",
    foreground: "141821",
    "selection-background": lightSelBgHex,
    "selection-foreground": "141821",
    regular0: "24292f",
    regular1: "cf222e",
    regular2: "116329",
    regular3: "9a6700",
    regular4: lightAccentHex,
    regular5: "8250df",
    regular6: "0550ae",
    regular7: "57606a",
    bright0: "6e7781",
    bright1: "a40e26",
    bright2: "1a7f37",
    bright3: "7d4e00",
    bright4: lightAccentHex,
    bright5: "a475f9",
    bright6: "1b7c83",
    bright7: "141821",
  };

  return [
    ...Object.entries(darkColors).flatMap(([k, v]) => ["-o", `colors.${k}=${v}`]),
    ...Object.entries(lightColors).flatMap(([k, v]) => ["-o", `colors2.${k}=${v}`]),
    "-o",
    `main.initial-color-theme=${isDark ? "1" : "2"}`,
    "-o",
    "main.pad=10x8",
    "-o",
    "main.font=Ubuntu Sans Mono:size=10.5:antialias=true:rgba=none:hintstyle=hintslight",
    "-o",
    "main.dpi-aware=yes",
    "-o",
    "csd.preferred=none",
    "-o",
    "csd.size=0",
    "-o",
    "csd.border-width=0",
  ];
}

export const AGENT_PERSONAS: Record<AgentKind, AgentPersona> = {
  claude: {
    id: "claude",
    name: "Claude Code",
    shortName: "Claude",
    glyph: "✦",
    tagline: "Deep reasoning & tool approvals",
    modeLabel: "Approval Studio",
    uiVariant: "approval-studio",
    accent: "#e07a5f",
    accentSoft: "#e07a5f2b",
    accentBorder: "#e07a5f99",
    accentGlow: "#e07a5f24",
    command: "/home/sho/.local/bin/claude",
    launchable: true,
    promptPlaceholder: "Message Claude Code...",
    quickActions: [
      { label: "/diff", kind: "prompt", value: "/diff" },
      { label: "/compact", kind: "prompt", value: "/compact" },
      { label: "/clear", kind: "prompt", value: "/clear" },
      { label: "Esc", kind: "key", value: "Escape" },
      { label: "^C", kind: "key", value: "C-c" },
    ],
    footPalette: (isDark) => buildFootPalette(isDark, "3b2826", "e07a5f", "f7dfd7", "c4553a"),
  },
  codex: {
    id: "codex",
    name: "Codex",
    shortName: "Codex",
    glyph: "◈",
    tagline: "Fast patches & repo verification",
    modeLabel: "Diff Runner",
    uiVariant: "diff-runner",
    accent: "#10b981",
    accentSoft: "#10b98129",
    accentBorder: "#10b98199",
    accentGlow: "#10b98122",
    command: "/home/sho/.local/bin/codex",
    launchable: true,
    promptPlaceholder: "Give Codex a task...",
    quickActions: [
      { label: "/diff", kind: "prompt", value: "/diff" },
      { label: "/status", kind: "prompt", value: "/status" },
      { label: "/model", kind: "prompt", value: "/model" },
      { label: "Esc", kind: "key", value: "Escape" },
      { label: "^C", kind: "key", value: "C-c" },
    ],
    footPalette: (isDark) => buildFootPalette(isDark, "16382f", "10b981", "d2f2e5", "059669"),
  },
  antigravity: {
    id: "antigravity",
    name: "Antigravity",
    shortName: "Antigravity",
    glyph: "✧",
    tagline: "Agentic coding & multi-tool CLI",
    modeLabel: "Antigravity CLI",
    uiVariant: "research-canvas",
    accent: "#7c8aff",
    accentSoft: "#7c8aff2c",
    accentBorder: "#7c8aff99",
    accentGlow: "#7c8aff24",
    command: "/home/sho/.local/bin/agy",
    launchable: true,
    promptPlaceholder: "Ask Antigravity CLI...",
    quickActions: [
      { label: "/plan", kind: "prompt", value: "/plan" },
      { label: "/compact", kind: "prompt", value: "/compact" },
      { label: "/clear", kind: "prompt", value: "/clear" },
      { label: "Esc", kind: "key", value: "Escape" },
      { label: "^C", kind: "key", value: "C-c" },
    ],
    footPalette: (isDark) => buildFootPalette(isDark, "252a48", "7c8aff", "dfe3ff", "4f46e5"),
  },
  opencode: {
    id: "opencode",
    name: "OpenCode",
    shortName: "OpenCode",
    glyph: "⌘",
    tagline: "Multi-provider TUI coding deck",
    modeLabel: "Command Deck",
    uiVariant: "command-deck",
    accent: "#06b6d4",
    accentSoft: "#06b6d429",
    accentBorder: "#06b6d499",
    accentGlow: "#06b6d422",
    command: "/home/sho/.vite-plus/bin/opencode",
    launchable: true,
    promptPlaceholder: "Prompt OpenCode...",
    quickActions: [
      { label: "/models", kind: "prompt", value: "/models" },
      { label: "/sessions", kind: "prompt", value: "/sessions" },
      { label: "/compact", kind: "prompt", value: "/compact" },
      { label: "Esc", kind: "key", value: "Escape" },
      { label: "^C", kind: "key", value: "C-c" },
    ],
    footPalette: (isDark) => buildFootPalette(isDark, "153642", "22d3ee", "d2f1f7", "0891b2"),
  },
  shell: {
    id: "shell",
    name: "Shell",
    shortName: "Shell",
    glyph: ">_",
    tagline: "Direct bash & build telemetry",
    modeLabel: "Terminal Ops",
    uiVariant: "terminal-ops",
    accent: "#60a5fa",
    accentSoft: "#60a5fa29",
    accentBorder: "#60a5fa99",
    accentGlow: "#60a5fa22",
    command: "${SHELL:-/bin/bash} -l",
    launchable: true,
    promptPlaceholder: "Run shell command...",
    quickActions: [
      { label: "git status", kind: "prompt", value: "git status" },
      { label: "git diff", kind: "prompt", value: "git diff --stat" },
      { label: "clear", kind: "prompt", value: "clear" },
      { label: "^C", kind: "key", value: "C-c" },
    ],
    footPalette: (isDark) => buildFootPalette(isDark, "1d2d4a", "60a5fa", "dbe7ff", "2563eb"),
  },
  app: {
    id: "app",
    name: "Application",
    shortName: "App",
    glyph: "◻",
    tagline: "External Wayland window",
    modeLabel: "Wayland App",
    uiVariant: "window-app",
    accent: "#8b5cf6",
    accentSoft: "#8b5cf629",
    accentBorder: "#8b5cf699",
    accentGlow: "#8b5cf620",
    command: "",
    launchable: false,
    promptPlaceholder: "",
    quickActions: [],
    footPalette: () => [],
  },
};

export const LAUNCHABLE_PERSONAS: readonly AgentPersona[] = [
  AGENT_PERSONAS.claude,
  AGENT_PERSONAS.codex,
  AGENT_PERSONAS.antigravity,
  AGENT_PERSONAS.opencode,
  AGENT_PERSONAS.shell,
];

const AGENT_PREFIX = "proscenium.agent/";

const TERMINAL_APP_IDS = new Set([
  "foot",
  "footclient",
  "alacritty",
  "kitty",
  "org.wezfurlong.wezterm",
  "wezterm",
  "com.mitchellh.ghostty",
  "ghostty",
  "org.gnome.terminal",
  "gnome-terminal",
  "org.kde.konsole",
  "konsole",
  "xterm",
  "urxvt",
  "st",
  "rio",
  "tilix",
  "terminator",
  "xfce4-terminal",
]);

/** Returns true only when `appId` belongs to a managed Proscenium agent terminal or terminal emulator. */
export function isTerminalAppId(appId: string): boolean {
  if (!appId) return false;
  if (appId.startsWith(AGENT_PREFIX)) return true;
  const lower = appId.trim().toLowerCase();
  if (TERMINAL_APP_IDS.has(lower)) return true;
  return lower.includes("terminal") || lower.endsWith(".foot") || lower.endsWith(".kitty") || lower.endsWith(".alacritty");
}

export function isAgentKind(value: string): value is AgentKind {
  return value in AGENT_PERSONAS;
}

export function agentAppId(kind: AgentKind, sessionId: string): string {
  return `${AGENT_PREFIX}${kind}/${sessionId}`;
}

export function parseAgentAppId(appId: string, title = ""): {
  kind: AgentKind;
  sessionId: string | null;
} {
  if (appId.startsWith(AGENT_PREFIX)) {
    const rest = appId.slice(AGENT_PREFIX.length);
    const slash = rest.indexOf("/");
    const rawKind = slash >= 0 ? rest.slice(0, slash) : rest;
    const kindPart = rawKind === "gemini" ? "antigravity" : rawKind;
    const sessionPart = slash >= 0 ? rest.slice(slash + 1) : null;
    if (isAgentKind(kindPart)) {
      return { kind: kindPart, sessionId: sessionPart || null };
    }
  }
  // Never misclassify non-terminal GUI apps (e.g. browsers titled "Claude") as terminal agents.
  if (!isTerminalAppId(appId)) {
    return { kind: "app", sessionId: null };
  }
  const lower = `${appId} ${title}`.toLowerCase();
  if (lower.includes("claude")) return { kind: "claude", sessionId: null };
  if (lower.includes("codex")) return { kind: "codex", sessionId: null };
  if (lower.includes("antigravity") || lower.includes("agy") || lower.includes("gemini")) {
    return { kind: "antigravity", sessionId: null };
  }
  if (lower.includes("opencode")) return { kind: "opencode", sessionId: null };
  return { kind: "shell", sessionId: null };
}

/**
 * Pure detector that identifies which CLI agent harness and exact transcript/session UUID
 * are running inside a terminal pane's process tree, from its command lines and open FDs.
 */
export function detectProcessAgentAndSession(
  commands: readonly string[],
  fdTargets: readonly string[],
): { detectedAgentKind: AgentKind | null; pinnedTranscriptId: string | null } {
  let detectedAgentKind: AgentKind | null = null;
  let pinnedTranscriptId: string | null = null;

  for (const rawCmd of commands) {
    const cmd = rawCmd.trim();
    if (!cmd) continue;
    const rawFirst = cmd.split(/\s+/)[0] ?? "";
    const firstTok = (rawFirst.split("/").pop() ?? rawFirst).toLowerCase();
    const lower = cmd.toLowerCase();

    if (firstTok === "agy" || firstTok === "antigravity" || lower.includes("antigravity-cli")) {
      detectedAgentKind = "antigravity";
    } else if (firstTok === "claude" || /(?:^|\/|\s)claude(?:\s|$)/.test(lower)) {
      detectedAgentKind = "claude";
    } else if (firstTok === "codex" || /(?:^|\/|\s)codex(?:\s|$)/.test(lower)) {
      detectedAgentKind = "codex";
    } else if (firstTok === "opencode" || /(?:^|\/|\s)opencode(?:\s|$)/.test(lower)) {
      detectedAgentKind = "opencode";
    }

    if (!pinnedTranscriptId) {
      const flagMatch = /(?:--resume|--session|-r|-s)\s+([a-zA-Z0-9_-]{8,64})\b/.exec(cmd);
      if (flagMatch?.[1]) pinnedTranscriptId = flagMatch[1];
    }
  }

  for (const target of fdTargets) {
    const agyConv = /antigravity-cli\/conversations\/([0-9a-f-]{8,64})\.db(?:-wal|-shm)?$/i.exec(target);
    if (agyConv?.[1]) {
      detectedAgentKind = "antigravity";
      pinnedTranscriptId = agyConv[1];
      break;
    }
    const agyBrain = /antigravity-cli\/brain\/([0-9a-f-]{8,64})\//i.exec(target);
    if (agyBrain?.[1]) {
      detectedAgentKind = "antigravity";
      pinnedTranscriptId = agyBrain[1];
      break;
    }
    const claudeFile = /\.claude\/projects\/[^/]+\/([0-9a-f-]{8,64})\.jsonl$/i.exec(target);
    if (claudeFile?.[1]) {
      detectedAgentKind = "claude";
      pinnedTranscriptId = claudeFile[1];
      break;
    }
    const codexFile = /\.codex\/sessions\/.*?(?:rollout-[^/]*?-)?([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(target);
    if (codexFile?.[1]) {
      detectedAgentKind = "codex";
      pinnedTranscriptId = codexFile[1];
      break;
    }
  }

  return { detectedAgentKind, pinnedTranscriptId };
}
