import { useEffect, useState } from "react";
import {
  Box,
  Group,
  Mirror,
  Rect,
  Spacer,
  Text,
  type WindowInfo,
} from "proscenium";
import {
  Button,
  Column,
  Icon,
  Label,
  Pressable,
  Row,
  ScrollView,
  SegmentedControl,
  Surface,
  TextField,
  Tooltip,
  blurTextFields,
  useDraggable,
  useTheme,
} from "proscenium/ui";
import { icons, PERSONA_ICONS } from "./icons.js";
import { looks, paneName, type Session } from "../herdr/client.js";
import type { GitDiffStat } from "../herdr/files.js";
import { paneKey, panesOf, type TabKey } from "../herdr/Sidebar.js";
import type { ApplicationInfo } from "../lib/system/applications.js";
import {
  AGENT_PERSONAS,
  LAUNCHABLE_PERSONAS,
  parseAgentAppId,
  type AgentKind,
  type AgentPersona,
} from "./personas.js";
import {
  compactPath,
  type AgentStatus,
  type AgentTelemetry,
  type OrphanTmuxSession,
  type WorkspaceOption,
} from "./runtime.js";

export type WorkbenchSelection =
  | { kind: "herdr"; key: TabKey; sessionName: string; paneId: string }
  | { kind: "window"; windowId: number };

export type ThemePresetId = "obsidian" | "slate" | "light" | "paper";

export const THEME_PRESETS: readonly { id: ThemePresetId; label: string; isDark: boolean }[] = [
  { id: "obsidian", label: "Obsidian", isDark: true },
  { id: "slate", label: "GPUI Slate", isDark: true },
  { id: "light", label: "Crisp Light", isDark: false },
  { id: "paper", label: "Warm Paper", isDark: false },
];

export interface ShellPalette {
  bg: string;
  bar: string;
  sidebar: string;
  panel: string;
  elevated: string;
  codeBg: string;
  hairline: string;
  hover: string;
  selected: string;
  ink: string;
  soft: string;
  muted: string;
  faint: string;
}

export function getShellPalette(presetOrDark: ThemePresetId | boolean): ShellPalette {
  const preset: ThemePresetId =
    typeof presetOrDark === "boolean" ? (presetOrDark ? "obsidian" : "light") : presetOrDark;
  switch (preset) {
    case "slate":
      return {
        bg: "#12151c",
        bar: "#171b23",
        sidebar: "#171b23",
        panel: "#12151c",
        elevated: "#222731",
        codeBg: "#12151c",
        hairline: "#2d3442",
        hover: "#ffffff0e",
        selected: "#38bdf81c",
        ink: "#e6edf5",
        soft: "#b9c4d4",
        muted: "#7e8ca3",
        faint: "#515d73",
      };
    case "paper":
      return {
        bg: "#fbf7ef",
        bar: "#f3ecde",
        sidebar: "#f3ecde",
        panel: "#fbf7ef",
        elevated: "#e8dec9",
        codeBg: "#fbf7ef",
        hairline: "#241e1818",
        hover: "#241e180a",
        selected: "#c84b3118",
        ink: "#241e18",
        soft: "#4b3e33",
        muted: "#756556",
        faint: "#a19182",
      };
    case "light":
      return {
        bg: "#ffffff",
        bar: "#f5f7fa",
        sidebar: "#f5f7fa",
        panel: "#ffffff",
        elevated: "#e8ecf2",
        codeBg: "#ffffff",
        hairline: "#0f172a16",
        hover: "#0f172a08",
        selected: "#0f172a10",
        ink: "#141821",
        soft: "#334155",
        muted: "#596375",
        faint: "#8b95a6",
      };
    case "obsidian":
    default:
      return {
        bg: "#0c0e13",
        bar: "#11141b",
        sidebar: "#11141b",
        panel: "#0c0e13",
        elevated: "#181c26",
        codeBg: "#0c0e13",
        hairline: "#ffffff14",
        hover: "#ffffff0a",
        selected: "#ffffff14",
        ink: "#eceff4",
        soft: "#c2cbd9",
        muted: "#7e889b",
        faint: "#525c70",
      };
  }
}

export function statusColor(status: AgentStatus | "blocked" | "done" | "idle" | "unknown"): string {
  switch (status) {
    case "working":
      return "#10b981";
    case "needs_input":
    case "blocked":
      return "#f59e0b";
    case "done":
      return "#38bdf8";
    case "exited":
      return "#ef4444";
    case "ready":
    case "idle":
    case "unknown":
    default:
      return "#64748b";
  }
}

export function statusLabel(status: AgentStatus): string {
  switch (status) {
    case "needs_input":
      return "Needs You";
    case "working":
      return "Working";
    case "exited":
      return "Ended";
    case "ready":
    default:
      return "Ready";
  }
}

export function shortText(text: string, max = 28): string {
  const clean = text.trim();
  return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

export function formatElapsed(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins < 60) return `${mins}m${String(rem).padStart(2, "0")}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h${String(mins % 60).padStart(2, "0")}m`;
}

export function herdrPaneAgentKind(
  agent: { display_agent?: string | null; agent?: string | null } | undefined | null,
): AgentKind {
  const lower = (agent?.display_agent || agent?.agent || "").toLowerCase();
  if (lower.includes("claude")) return "claude";
  if (lower.includes("codex")) return "codex";
  if (lower.includes("antigravity") || lower.includes("agy") || lower.includes("gemini")) {
    return "antigravity";
  }
  if (lower.includes("opencode")) return "opencode";
  return "shell";
}

export function formatHerdrPaneTitle(
  pane: Parameters<typeof paneName>[0],
  agent: Parameters<typeof paneName>[1],
): string {
  const raw = paneName(pane, agent).trim();
  if (!agent) {
    const match = raw.match(/^[^@\s]+@[^:\s]+:\s*(.+)$/);
    const dir = match?.[1]?.trim();
    if (dir) {
      if (dir === "~") return "~";
      return dir.replace(/\/+$/, "").split("/").filter(Boolean).pop() || dir;
    }
  }
  return raw;
}

export function StatusDot({
  color,
  pulse = false,
  size = 7,
}: {
  color: string;
  pulse?: boolean;
  size?: number;
}) {
  return (
    <Rect
      width={size}
      height={size}
      radius={size / 2}
      fill={color}
      flexShrink={0}
      animate={
        pulse
          ? { opacity: [1, 0.3, 1], duration: 1.4, iterations: Infinity, ease: "ease-in-out" }
          : undefined
      }
    />
  );
}

export function ToolbarButton({
  icon,
  label,
  isDark,
  themePreset,
  active = false,
  tone = "default",
  onPress,
}: {
  icon: string;
  label?: string;
  isDark: boolean;
  themePreset?: ThemePresetId;
  active?: boolean;
  tone?: "default" | "accent" | "urgent";
  onPress: () => void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    setHovered(false);
    setPressed(false);
  }, [active]);

  const fill =
    tone === "urgent"
      ? pressed
        ? "#d97706"
        : "#f59e0b"
      : active
        ? theme.colors.accentSoft
        : pressed
          ? p.selected
          : hovered
            ? p.hover
            : "#00000000";

  const fg =
    tone === "urgent"
      ? "#090b10"
      : active
        ? theme.colors.accentLight
        : hovered || pressed
          ? p.ink
          : p.soft;

  return (
    <Box
      height={28}
      width={label ? undefined : 28}
      paddingX={label ? 9 : 0}
      gap={6}
      radius={6}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      cursor="pointer"
      fill={fill}
      border={active && tone !== "urgent" ? { width: 1, color: theme.colors.accentLine } : undefined}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => {
        setPressed(false);
        setHovered(false);
        onPress();
      }}
    >
      <Icon src={icon} size={14} tint={fg} />
      {label !== undefined && label !== "" && (
        <Text size={12} weight={600} color={fg} maxLines={1} flexShrink={0}>
          {label}
        </Text>
      )}
    </Box>
  );
}

export function SmallIconButton({
  icon,
  isDark,
  themePreset,
  size = 26,
  iconSize = 14,
  active = false,
  tint,
  onPress,
}: {
  icon: string;
  isDark: boolean;
  themePreset?: ThemePresetId;
  size?: number;
  iconSize?: number;
  active?: boolean;
  tint?: string;
  onPress: () => void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    setHovered(false);
    setPressed(false);
  }, [active]);

  const fg = tint ?? (active ? theme.colors.accentLight : hovered || pressed ? p.ink : p.muted);
  return (
    <Box
      width={size}
      height={size}
      radius={6}
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      cursor="pointer"
      fill={active ? theme.colors.accentSoft : pressed ? p.selected : hovered ? p.hover : "#00000000"}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => {
        setPressed(false);
        setHovered(false);
        onPress();
      }}
    >
      <Icon src={icon} size={iconSize} tint={fg} />
    </Box>
  );
}

export function AttentionBanner({
  line,
  busy,
  compact,
  onApprove,
  onDeny,
  onStop,
}: {
  line: string;
  busy: boolean;
  compact: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onStop: () => void;
}) {
  return (
    <Box
      width="100%"
      height={40}
      flexDirection="column"
      fill="#f59e0b1e"
    >
      <Row flexGrow={1} paddingX={12} gap={8} alignItems="center">
        <StatusDot color="#f59e0b" pulse size={8} />
        <Text size={11.5} weight="bold" color="#fbbf24" flexShrink={0}>
          Waiting:
        </Text>
        <Text size={11.5} color="#fde68a" flexGrow={1} flexShrink={1} maxLines={1}>
          {line}
        </Text>
        <Button icon={icons.check} label="Yes" size="small" variant="filled" disabled={busy} onPress={onApprove} />
        <Button icon={icons.close} label="No" size="small" variant="secondary" disabled={busy} onPress={onDeny} />
        {!compact && (
          <Button icon={icons.stop} label="Stop" size="small" variant="plain" disabled={busy} onPress={onStop} />
        )}
      </Row>
      <Rect width="100%" height={1} fill="#f59e0b55" />
    </Box>
  );
}

export function AgentActionStrip({
  persona,
  targetLabel,
  canInteract,
  compact,
  isDark,
  themePreset,
  promptOpen,
  onTogglePrompt,
  onQuickAction,
  onSendPrompt,
}: {
  persona: AgentPersona;
  targetLabel: string;
  canInteract: boolean;
  compact: boolean;
  isDark: boolean;
  themePreset?: ThemePresetId;
  promptOpen: boolean;
  onTogglePrompt: () => void;
  onQuickAction: (action: { kind: "prompt" | "key"; value: string }) => Promise<void> | void;
  onSendPrompt: (text: string) => Promise<void> | void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);

  const submitPrompt = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || !canInteract || sending) return;
    setSending(true);
    try {
      await onSendPrompt(trimmed);
      setPrompt("");
      blurTextFields();
      if (promptOpen) onTogglePrompt();
    } finally {
      setSending(false);
    }
  };

  if (!canInteract) return null;

  return (
    <Column width="100%" fill={p.bg} clip>
      <Rect width="100%" height={1} fill={p.hairline} />

      {promptOpen && (
        <Column width="100%" fill={p.bar}>
          <Row height={42} paddingX={10} gap={8} alignItems="center">
            <Icon src={PERSONA_ICONS[persona.id]} size={14} tint={persona.accent} />
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <TextField
                value={prompt}
                onChangeText={setPrompt}
                placeholder={persona.promptPlaceholder || `Prompt ${targetLabel}...`}
                onSubmit={submitPrompt}
                autoFocus
                width="100%"
              />
            </Box>
            <Button
              label={sending ? "…" : compact ? "Send" : "Send"}
              size="small"
              variant="filled"
              disabled={sending || !prompt.trim()}
              onPress={() => void submitPrompt(prompt)}
            />
          </Row>
          <Rect width="100%" height={1} fill={p.hairline} />
        </Column>
      )}

      <Row height={33} paddingX={10} gap={8} alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0} height={24}>
          <ScrollView horizontal showsIndicator={false} width="100%" height={24} contentStyle={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {persona.quickActions.map((act) => (
              <Pressable
                key={act.label}
                onPress={() => void onQuickAction(act)}
                style={({ hovered, pressed }) => ({
                  height: 24,
                  paddingX: 7,
                  radius: 5,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  fill: pressed ? p.selected : hovered ? p.hover : "#00000000",
                })}
              >
                {({ hovered, pressed }) => (
                  <Text
                    size={11}
                    weight={500}
                    color={hovered || pressed ? p.ink : p.muted}
                    maxLines={1}
                    flexShrink={0}
                  >
                    {act.label}
                  </Text>
                )}
              </Pressable>
            ))}
          </ScrollView>
        </Box>
        <Pressable
          onPress={onTogglePrompt}
          style={({ hovered, pressed }) => ({
            height: 24,
            paddingX: 8,
            gap: 4,
            radius: 5,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            fill: promptOpen ? persona.accentSoft : pressed ? p.selected : hovered ? p.hover : "#00000000",
          })}
        >
          {({ hovered }) => (
            <>
              <Text
                size={11}
                weight={promptOpen ? "bold" : 500}
                color={promptOpen ? persona.accent : hovered ? p.ink : p.muted}
                maxLines={1}
                flexShrink={0}
              >
                Prompt
              </Text>
              <Icon
                src={promptOpen ? icons.chevDown : icons.chevUp}
                size={11}
                tint={promptOpen ? persona.accent : hovered ? p.ink : p.muted}
              />
            </>
          )}
        </Pressable>
      </Row>
    </Column>
  );
}

export function SidebarRail({
  isDark,
  themePreset,
  headerHeight = 37,
  sessions,
  agentWindows,
  otherWindows,
  selection,
  telemetries,
  onExpand,
  onSelect,
  onOpenStudio,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  headerHeight?: number;
  sessions: readonly Session[];
  agentWindows: readonly WindowInfo[];
  otherWindows: readonly WindowInfo[];
  selection: WorkbenchSelection | null;
  telemetries: Record<string, AgentTelemetry>;
  onExpand: () => void;
  onSelect: (sel: WorkbenchSelection) => void;
  onOpenStudio: () => void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  return (
    <Row width={44} height="100%" fill={p.sidebar}>
      <Column flexGrow={1} height="100%" alignItems="center">
        <Box height={headerHeight} width="100%" alignItems="center" justifyContent="center">
          <Tooltip label="Expand Sidebar" shortcut="Super+B" align="left">
            <SmallIconButton icon={icons.chevRight} isDark={isDark} themePreset={themePreset} onPress={onExpand} />
          </Tooltip>
        </Box>
        <Rect width="100%" height={1} fill={p.hairline} />

        <ScrollView
          flexGrow={1}
          minHeight={0}
          width="100%"
          showsIndicator={false}
          contentStyle={{ flexDirection: "column", alignItems: "center", paddingY: 8, gap: 6 }}
        >
          {sessions.flatMap((s) =>
            (s.snapshot?.panes ?? []).map((pane) => {
              const key = paneKey(s.name, pane.pane_id);
              const active = selection?.kind === "herdr" && selection.key === key;
              const ag = s.snapshot?.agents.find((a) => a.pane_id === pane.pane_id);
              const hKind = herdrPaneAgentKind(ag);
              const persona = AGENT_PERSONAS[hKind];
              const st = pane.agent_status;
              return (
                <Pressable
                  key={key}
                  onPress={() =>
                    onSelect({ kind: "herdr", key, sessionName: s.name, paneId: pane.pane_id })
                  }
                  style={({ hovered }) => ({
                    width: 30,
                    height: 30,
                    radius: 7,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: active ? persona.accentSoft : hovered ? p.hover : "#00000000",
                    border: active ? { width: 1, color: persona.accentBorder } : undefined,
                  })}
                >
                  <Icon
                    src={PERSONA_ICONS[hKind]}
                    size={15}
                    tint={hKind === "shell" && !ag ? (active ? persona.accent : p.muted) : persona.accent}
                  />
                  <Box position="absolute" x={21} y={21}>
                    <StatusDot
                      color={statusColor(st)}
                      pulse={st === "working" || st === "blocked"}
                      size={6}
                    />
                  </Box>
                </Pressable>
              );
            }),
          )}

          {agentWindows.map((w) => {
            const parsed = parseAgentAppId(w.appId, w.title);
            const persona = AGENT_PERSONAS[parsed.kind];
            const tel = parsed.sessionId ? telemetries[parsed.sessionId] : undefined;
            const active = selection?.kind === "window" && selection.windowId === w.id;
            return (
              <Pressable
                key={w.id}
                onPress={() => onSelect({ kind: "window", windowId: w.id })}
                style={({ hovered }) => ({
                  width: 30,
                  height: 30,
                  radius: 7,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: active ? persona.accentSoft : hovered ? p.hover : "#00000000",
                  border: active ? { width: 1, color: persona.accentBorder } : undefined,
                })}
              >
                <Icon src={PERSONA_ICONS[parsed.kind]} size={15} tint={persona.accent} />
                {tel && (
                  <Box position="absolute" x={21} y={21}>
                    <StatusDot
                      color={statusColor(tel.status)}
                      pulse={tel.status === "working" || tel.status === "needs_input"}
                      size={6}
                    />
                  </Box>
                )}
              </Pressable>
            );
          })}

          {otherWindows.map((w) => {
            const active = selection?.kind === "window" && selection.windowId === w.id;
            return (
              <Pressable
                key={w.id}
                onPress={() => onSelect({ kind: "window", windowId: w.id })}
                style={({ hovered }) => ({
                  width: 30,
                  height: 30,
                  radius: 7,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: active ? p.selected : hovered ? p.hover : "#00000000",
                })}
              >
                <Icon src={icons.app} size={14} tint={p.muted} />
              </Pressable>
            );
          })}
        </ScrollView>

        <Rect width="100%" height={1} fill={p.hairline} />
        <Box height={39} width="100%" alignItems="center" justifyContent="center">
          <Tooltip label="New Session" shortcut="Super+Space" placement="top" align="left">
            <SmallIconButton icon={icons.plus} isDark={isDark} themePreset={themePreset} onPress={onOpenStudio} />
          </Tooltip>
        </Box>
      </Column>
      <Rect width={1} height="100%" fill={p.hairline} />
    </Row>
  );
}

export function SidebarTree({
  width,
  headerHeight = 37,
  compact = false,
  isDark,
  themePreset,
  sessions,
  herdrLoaded,
  herdrError,
  agentWindows,
  otherWindows,
  selection,
  telemetries,
  sessionDirs,
  repoDiffStats,
  workingSince,
  nowTick,
  collapsedSessions,
  onToggleCollapseSession,
  onFold,
  onSelect,
  onQuickLaunchAgent,
  onStartSession,
  onNewHerdrTab,
  onCloseHerdrPane,
  onCloseWindow,
  onContextMenuWindow,
  onContextMenuHerdr,
  onOpenBroadcast,
  onOpenStudio,
  onOpenApps,
}: {
  width: number;
  headerHeight?: number;
  compact?: boolean;
  isDark: boolean;
  themePreset?: ThemePresetId;
  sessions: readonly Session[];
  herdrLoaded: boolean;
  herdrError: string | null;
  agentWindows: readonly WindowInfo[];
  otherWindows: readonly WindowInfo[];
  selection: WorkbenchSelection | null;
  telemetries: Record<string, AgentTelemetry>;
  sessionDirs: Record<string, string>;
  repoDiffStats?: Record<string, GitDiffStat>;
  workingSince?: Record<string, number>;
  nowTick?: number;
  collapsedSessions: Record<string, boolean>;
  onToggleCollapseSession: (name: string) => void;
  onFold: () => void;
  onSelect: (sel: WorkbenchSelection) => void;
  onQuickLaunchAgent?: (kind: AgentKind) => void;
  onStartSession: (session: Session) => void;
  onNewHerdrTab: (session: Session, workspaceId: string, cwd: string | null) => void;
  onCloseHerdrPane: (session: Session, paneId: string) => void;
  onCloseWindow: (windowId: number) => void;
  onContextMenuWindow?: (windowId: number, x: number, y: number) => void;
  onContextMenuHerdr?: (session: Session, paneId: string, x: number, y: number) => void;
  onOpenBroadcast?: () => void;
  onOpenStudio: () => void;
  onOpenApps?: () => void;
}) {
  void onQuickLaunchAgent;
  void onOpenBroadcast;
  void onOpenApps;
  void onOpenStudio;
  const p = getShellPalette(themePreset ?? isDark);
  const herdrPaneCount = sessions.reduce((n, s) => n + (s.snapshot?.panes.length ?? 0), 0);
  const totalOpen = agentWindows.length + otherWindows.length + herdrPaneCount;

  return (
    <Row width={width} height="100%" fill={p.sidebar}>
      <Column flexGrow={1} minWidth={0} height="100%">
        {/* Quiet Sidebar Header */}
        <Row height={headerHeight} paddingX={10} gap={6} alignItems="center">
          <Text size={12} weight="bold" color={p.ink} maxLines={1}>
            Sessions
          </Text>
          {totalOpen > 0 && (
            <Text size={11} color={p.faint} maxLines={1}>
              {String(totalOpen)}
            </Text>
          )}
          <Spacer />
          <SmallIconButton
            icon={icons.chevLeft}
            isDark={isDark}
            themePreset={themePreset}
            size={compact ? 32 : 26}
            onPress={onFold}
          />
        </Row>

        <Rect width="100%" height={1} fill={p.hairline} />

        {/* Scrollable Session Tree */}
        <ScrollView
          flexGrow={1}
          minHeight={0}
          width="100%"
          contentStyle={{ flexDirection: "column", paddingX: 10, paddingY: 10, gap: 16 }}
        >
          {/* Active Agents / Terminals */}
          <Column gap={4} width="100%">
            <Row paddingX={4} gap={4} alignItems="center" width="100%">
              <Text size={10.5} weight="bold" color={p.faint} maxLines={1}>
                AGENTS
              </Text>
            </Row>

            {agentWindows.length === 0 ? (
              <Box paddingX={8} paddingY={7} radius={6} fill={p.elevated} width="100%">
                <Text size={11.5} color={p.muted} maxLines={1}>
                  No active sessions
                </Text>
              </Box>
            ) : (
              agentWindows.map((w) => {
                const parsed = parseAgentAppId(w.appId, w.title);
                const persona = AGENT_PERSONAS[parsed.kind];
                const sid = parsed.sessionId;
                const tel = sid ? telemetries[sid] : undefined;
                const cwd = tel?.cwd || (sid ? sessionDirs[sid] : undefined);
                const active = selection?.kind === "window" && selection.windowId === w.id;
                const st = tel?.status ?? "ready";
                const col = statusColor(st);
                const startedAt = sid ? workingSince?.[sid] : undefined;
                const elapsed =
                  st === "working" && startedAt && nowTick
                    ? formatElapsed(nowTick - startedAt)
                    : null;
                const stat = cwd ? repoDiffStats?.[cwd] : undefined;
                const hasDiff = stat && (stat.insertions > 0 || stat.deletions > 0);
                const sub = tel?.attentionLine
                  ? `! ${tel.attentionLine}`
                  : cwd
                    ? compactPath(cwd)
                    : shortText(w.title || persona.tagline, 24);

                return (
                  <DraggableAgentRow
                    key={w.id}
                    windowId={w.id}
                    compact={compact}
                    label={persona.shortName}
                    icon={PERSONA_ICONS[parsed.kind]}
                    accent={persona.accent}
                    sub={sub}
                    attention={Boolean(tel?.attentionLine)}
                    elapsed={elapsed}
                    stat={hasDiff ? stat : undefined}
                    statusCol={col}
                    pulse={st === "working" || st === "needs_input"}
                    active={active}
                    p={p}
                    onSelect={() => onSelect({ kind: "window", windowId: w.id })}
                    onSecondaryPress={
                      onContextMenuWindow
                        ? (e) => onContextMenuWindow(w.id, e.screenX, e.screenY)
                        : undefined
                    }
                    onClose={() => onCloseWindow(w.id)}
                  />
                );
              })
            )}
          </Column>

          {/* Herdr Sessions (hidden when empty) */}
          {(sessions.length > 0 || herdrError) && (
            <Column gap={4} width="100%">
              <Row paddingX={4} alignItems="center" width="100%">
                <Text size={10.5} weight="bold" color={p.faint} maxLines={1}>
                  HERDR
                </Text>
                <Spacer />
                {!herdrLoaded && (
                  <Text size={10.5} color={p.faint}>
                    …
                  </Text>
                )}
              </Row>

              {herdrError && (
                <Box paddingX={8} paddingY={6} radius={6} fill="#ef44441a" width="100%">
                  <Text size={11} color="#f87171" maxLines={2}>
                    {herdrError}
                  </Text>
                </Box>
              )}

              {sessions.map((session) => {
                const collapsed = Boolean(collapsedSessions[session.name]);
                const snap = session.snapshot;
                return (
                  <Column key={session.name} gap={2} width="100%">
                    <Row
                      width="100%"
                      height={compact ? 34 : 28}
                      paddingX={4}
                      gap={4}
                      radius={6}
                      alignItems="center"
                    >
                      <Pressable
                        onPress={() => onToggleCollapseSession(session.name)}
                        style={({ hovered }) => ({
                          flexGrow: 1,
                          flexShrink: 1,
                          minWidth: 0,
                          height: compact ? 34 : 28,
                          paddingX: 4,
                          gap: 6,
                          radius: 5,
                          flexDirection: "row",
                          alignItems: "center",
                          fill: hovered ? p.hover : "#00000000",
                        })}
                      >
                        {({ hovered }) => (
                          <>
                            <Icon
                              src={collapsed ? icons.chevRight : icons.chevDown}
                              size={11}
                              tint={hovered ? p.ink : p.muted}
                            />
                            <StatusDot color={session.running ? "#10b981" : "#64748b"} size={6} />
                            <Text size={11.5} weight={600} color={hovered ? p.ink : p.soft} maxLines={1} flexShrink={1}>
                              {session.name}
                            </Text>
                          </>
                        )}
                      </Pressable>
                      {!session.running && (
                        <Pressable
                          onPress={() => onStartSession(session)}
                          style={({ hovered }) => ({
                            height: compact ? 28 : 22,
                            paddingX: 6,
                            radius: 4,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                            fill: hovered ? p.hover : "#00000000",
                          })}
                        >
                          {({ hovered }) => (
                            <Text size={10.5} weight={600} color={hovered ? p.ink : p.muted} maxLines={1} flexShrink={0}>
                              Start
                            </Text>
                          )}
                        </Pressable>
                      )}
                    </Row>

                    {!collapsed &&
                      session.running &&
                      snap &&
                      snap.workspaces.map((ws) => {
                        const tabs = snap.tabs.filter((t) => t.workspace_id === ws.workspace_id);
                        const firstPane = snap.panes.find((pane) => pane.workspace_id === ws.workspace_id);
                        const wsDir = firstPane?.foreground_cwd || firstPane?.cwd || null;
                        return (
                          <Column key={ws.workspace_id} gap={2} paddingLeft={8} width="100%">
                            <Row paddingX={4} paddingY={2} alignItems="center" width="100%">
                              <Text size={10.5} weight="bold" color={p.muted} maxLines={1} flexGrow={1} flexShrink={1}>
                                {ws.label}
                              </Text>
                              <Pressable
                                onPress={() => onNewHerdrTab(session, ws.workspace_id, wsDir)}
                                style={{ flexShrink: 0 }}
                              >
                                {({ hovered }) => (
                                  <Text size={10.5} color={hovered ? p.ink : p.faint} maxLines={1}>
                                    + Tab
                                  </Text>
                                )}
                              </Pressable>
                            </Row>

                            {tabs.flatMap((tab) =>
                              panesOf(snap, tab.tab_id).map((pane) => {
                                const agent = snap.agents.find((a) => a.pane_id === pane.pane_id);
                                const key = paneKey(session.name, pane.pane_id);
                                const active = selection?.kind === "herdr" && selection.key === key;
                                const look = looks(pane.agent_status);
                                const hKind = herdrPaneAgentKind(agent);
                                return (
                                  <DraggableHerdrRow
                                    key={key}
                                    tabKey={key}
                                    compact={compact}
                                    title={formatHerdrPaneTitle(pane, agent)}
                                    statusText={look.label}
                                    statusCol={statusColor(pane.agent_status)}
                                    pulse={pane.agent_status === "working" || pane.agent_status === "blocked"}
                                    icon={PERSONA_ICONS[hKind]}
                                    accent={AGENT_PERSONAS[hKind].accent}
                                    active={active}
                                    p={p}
                                    onSelect={() =>
                                      onSelect({
                                        kind: "herdr",
                                        key,
                                        sessionName: session.name,
                                        paneId: pane.pane_id,
                                      })
                                    }
                                    onSecondaryPress={
                                      onContextMenuHerdr
                                        ? (e) => onContextMenuHerdr(session, pane.pane_id, e.screenX, e.screenY)
                                        : undefined
                                    }
                                    onClose={() => onCloseHerdrPane(session, pane.pane_id)}
                                  />
                                );
                              }),
                            )}
                          </Column>
                        );
                      })}
                  </Column>
                );
              })}
            </Column>
          )}

          {/* Other Windows */}
          {otherWindows.length > 0 && (
            <Column gap={4} width="100%">
              <Box paddingX={4}>
                <Text size={10.5} weight="bold" color={p.faint}>
                  WINDOWS
                </Text>
              </Box>
              {otherWindows.map((w) => {
                const active = selection?.kind === "window" && selection.windowId === w.id;
                const rowH = compact ? 42 : 30;
                return (
                  <Row
                    key={w.id}
                    width="100%"
                    height={rowH}
                    radius={6}
                    alignItems="center"
                    fill={active ? p.selected : "#00000000"}
                  >
                    <Pressable
                      onPress={() => onSelect({ kind: "window", windowId: w.id })}
                      onSecondaryPress={
                        onContextMenuWindow
                          ? (e) => onContextMenuWindow(w.id, e.screenX, e.screenY)
                          : undefined
                      }
                      style={({ hovered }) => ({
                        flexGrow: 1,
                        flexShrink: 1,
                        minWidth: 0,
                        height: rowH,
                        paddingX: 8,
                        gap: 7,
                        flexDirection: "row",
                        alignItems: "center",
                        fill: !active && hovered ? p.hover : "#00000000",
                      })}
                    >
                      <Icon src={icons.app} size={13} tint={p.muted} />
                      <Text size={compact ? 12.5 : 11.5} color={p.ink} maxLines={1} flexShrink={1}>
                        {shortText(w.title || w.appId || "Window", 20)}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => onCloseWindow(w.id)}
                      style={{
                        width: compact ? 34 : 24,
                        height: rowH,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {({ hovered }) => (
                        <Icon src={icons.close} size={compact ? 12 : 10} tint={hovered ? "#f87171" : p.faint} />
                      )}
                    </Pressable>
                  </Row>
                );
              })}
            </Column>
          )}
        </ScrollView>
      </Column>
      <Rect width={1} height="100%" fill={p.hairline} />
    </Row>
  );
}

const PINNED_DESKTOP_APPS = [
  {
    label: "Terminal",
    cmd: "foot -o main.font='Ubuntu Sans Mono:size=10.5:antialias=true:rgba=none:hintstyle=hintslight' -o main.dpi-aware=yes -o csd.preferred=none -o csd.size=0 -o csd.border-width=0",
    badge: ">_",
  },
  { label: "Firefox", cmd: "firefox", badge: "FF" },
  { label: "Chromium", cmd: "chromium", badge: "CR" },
  { label: "Files", cmd: "nautilus", badge: "FS" },
] as const;

export interface StudioProps {
  initialTab: "studio" | "apps";
  compact: boolean;
  isDark: boolean;
  themePreset?: ThemePresetId;
  hasActiveStage: boolean;
  workspacePath: string;
  workspaces: readonly WorkspaceOption[];
  sessions: readonly Session[];
  orphans: readonly OrphanTmuxSession[];
  windows: readonly WindowInfo[];
  apps: readonly ApplicationInfo[];
  onChangeWorkspacePath: (path: string) => void;
  onAddWorkspace?: (path: string) => void;
  onBrowseWorkspace?: () => void;
  onLaunchAgent: (kind: AgentKind, cwd: string) => void;
  onStartHerdrSession: (session: Session) => void;
  onNewHerdrWorkspace: (session: Session, cwd: string) => void;
  onJumpHerdrPane?: (sessionName: string, paneId: string) => void;
  onReattachOrphan: (orphan: OrphanTmuxSession) => void;
  onKillOrphan?: (sessionId: string) => void;
  onLaunchPinnedApp: (cmd: string) => void;
  onLaunchDesktopApp: (id: string) => void;
  onFocusWindow: (id: number) => void;
  onCloseWindow: (id: number) => void;
  onDismiss: () => void;
}

function StudioInner({
  initialTab,
  compact,
  isDark,
  themePreset,
  hasActiveStage,
  workspacePath,
  workspaces,
  sessions,
  orphans,
  windows,
  apps,
  onChangeWorkspacePath,
  onAddWorkspace,
  onBrowseWorkspace,
  onLaunchAgent,
  onStartHerdrSession,
  onNewHerdrWorkspace,
  onJumpHerdrPane,
  onReattachOrphan,
  onKillOrphan,
  onLaunchPinnedApp,
  onLaunchDesktopApp,
  onFocusWindow,
  onCloseWindow,
  onDismiss,
}: StudioProps) {
  const theme = useTheme();
  const p = getShellPalette(themePreset ?? isDark);
  const [tab, setTab] = useState<"studio" | "apps">(initialTab);
  const [appQuery, setAppQuery] = useState("");
  const [wsDraft, setWsDraft] = useState(workspacePath);
  const [agentGridWidth, setAgentGridWidth] = useState(0);

  useEffect(() => {
    setWsDraft(workspacePath);
  }, [workspacePath]);

  const submitWorkspaceDraft = () => {
    const trimmed = wsDraft.trim();
    if (!trimmed) return;
    blurTextFields();
    if (onAddWorkspace) onAddWorkspace(trimmed);
    else onChangeWorkspacePath(trimmed);
  };

  const effectiveAgentW = agentGridWidth > 0 ? agentGridWidth : compact ? 340 : 660;
  const agentCols = effectiveAgentW >= 600 ? 5 : effectiveAgentW >= 390 ? 3 : 2;
  const agentRows: (typeof LAUNCHABLE_PERSONAS[number])[][] = [];
  for (let i = 0; i < LAUNCHABLE_PERSONAS.length; i += agentCols) {
    agentRows.push(LAUNCHABLE_PERSONAS.slice(i, i + agentCols));
  }

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const filteredApps = appQuery.trim()
    ? apps
        .filter((a) => {
          const q = appQuery.trim().toLowerCase();
          return (
            a.name.toLowerCase().includes(q) ||
            a.detail.toLowerCase().includes(q) ||
            a.id.toLowerCase().includes(q)
          );
        })
        .slice(0, 30)
    : apps.slice(0, 30);

  return (
    <Column width="100%" height="100%" fill={hasActiveStage ? p.bar : p.bg}>
      {hasActiveStage && (
        <>
          <Row paddingX={compact ? 14 : 18} height={42} gap={10} alignItems="center" fill={p.bar}>
            <Text size={13} weight="bold" color={p.ink}>
              New Session
            </Text>
            <Spacer />
            <SegmentedControl
              value={tab}
              onChange={setTab}
              segmentStyle={{ height: 24, paddingX: 10 }}
              labelStyle={{ size: 12 }}
              options={[
                { value: "studio", label: "Agents & Herdr" },
                { value: "apps", label: "Apps" },
              ]}
            />
            <SmallIconButton icon={icons.close} isDark={isDark} themePreset={themePreset} onPress={onDismiss} />
          </Row>
          <Rect width="100%" height={1} fill={p.hairline} />
        </>
      )}

      {tab === "studio" ? (
        <ScrollView
          flexGrow={1}
          minHeight={0}
          width="100%"
          contentStyle={{
            flexDirection: "column",
            alignItems: "center",
            paddingX: compact ? 14 : 28,
            paddingY: hasActiveStage ? (compact ? 14 : 18) : (compact ? 18 : 28),
          }}
        >
          <Column width="100%" maxWidth={720} gap={20}>
            {/* Workspace Selector */}
            <Column gap={8} width="100%">
              <Row gap={8} alignItems="center">
                <Text size={11.5} weight="bold" color={p.soft}>
                  Workspace
                </Text>
                <Spacer />
                <Text size={11} color={p.muted} maxLines={1}>
                  {compactPath(workspacePath)}
                </Text>
              </Row>
              <Box flexDirection="row" flexWrap="wrap" gap={6} width="100%">
                {workspaces.slice(0, 8).map((ws) => (
                  <Button
                    key={ws.path}
                    label={ws.label}
                    size="small"
                    variant={ws.path === workspacePath ? "filled" : "secondary"}
                    onPress={() => onChangeWorkspacePath(ws.path)}
                  />
                ))}
              </Box>
              <Row width="100%" gap={6} alignItems="center">
                <TextField
                  value={wsDraft}
                  onChangeText={setWsDraft}
                  onSubmit={submitWorkspaceDraft}
                  placeholder="~/fun/my-project"
                  flexGrow={1}
                  flexShrink={1}
                />
                <Button
                  label="Add"
                  size="small"
                  variant="filled"
                  onPress={submitWorkspaceDraft}
                />
                {onBrowseWorkspace && (
                  <Button
                    label="Browse…"
                    size="small"
                    variant="secondary"
                    onPress={() => {
                      blurTextFields();
                      onBrowseWorkspace();
                    }}
                  />
                )}
              </Row>
            </Column>

            {/* Launch Coding Agents */}
            <Column gap={8} width="100%">
              <Row alignItems="center">
                <Text size={11.5} weight="bold" color={p.soft}>
                  Launch Agent
                </Text>
                <Spacer />
                {!compact && (
                  <Text size={10.5} color={p.faint}>
                    Super+1..4, T
                  </Text>
                )}
              </Row>
              <Column
                width="100%"
                gap={8}
                onLayout={(box) =>
                  setAgentGridWidth((prev) => (Math.abs(prev - box.width) >= 2 ? box.width : prev))
                }
              >
                {agentRows.map((row, rowIdx) => (
                  <Row key={rowIdx} width="100%" gap={8} alignItems="stretch">
                    {row.map((persona) => (
                      <Pressable
                        key={persona.id}
                        onPress={() => {
                          blurTextFields();
                          onLaunchAgent(persona.id, workspacePath);
                        }}
                        style={({ hovered, pressed }) => ({
                          flexGrow: 1,
                          flexShrink: 1,
                          flexBasis: 0,
                          minWidth: 0,
                          height: 76,
                          flexDirection: "column",
                          justifyContent: "center",
                          paddingX: 11,
                          paddingY: 10,
                          gap: 4,
                          radius: 8,
                          clip: true,
                          fill: pressed ? persona.accentSoft : hovered ? p.elevated : p.bar,
                          border: {
                            width: 1,
                            color: hovered || pressed ? persona.accentBorder : p.hairline,
                          },
                        })}
                      >
                        <Row width="100%" minWidth={0} gap={7} alignItems="center">
                          <Icon src={PERSONA_ICONS[persona.id]} size={14} tint={persona.accent} />
                          <Text size={12.5} weight="bold" color={p.ink} maxLines={1} flexShrink={1}>
                            {persona.name}
                          </Text>
                        </Row>
                        <Text size={11} color={p.muted} maxLines={2} width="100%">
                          {persona.tagline}
                        </Text>
                      </Pressable>
                    ))}
                    {Array.from({ length: agentCols - row.length }).map((_, padIdx) => (
                      <Box
                        key={`pad-${rowIdx}-${padIdx}`}
                        flexGrow={1}
                        flexShrink={1}
                        flexBasis={0}
                        minWidth={0}
                        interactive={false}
                      />
                    ))}
                  </Row>
                ))}
              </Column>
            </Column>

            {/* Herdr Integration */}
            {sessions.length > 0 && (
              <Column gap={8} width="100%">
                <Text size={11.5} weight="bold" color={p.soft}>
                  Herdr Sessions
                </Text>
                <Box flexDirection="row" flexWrap="wrap" gap={8} width="100%">
                  {sessions.map((s) => {
                    const panes = s.snapshot?.panes ?? [];
                    return (
                      <Column
                        key={s.name}
                        padding={11}
                        gap={8}
                        radius={8}
                        fill={p.bar}
                        border={{ width: 1, color: p.hairline }}
                        flexGrow={1}
                        flexBasis={280}
                        minWidth={260}
                        clip
                      >
                        <Row width="100%" gap={8} alignItems="center">
                          <StatusDot color={s.running ? "#10b981" : "#64748b"} size={7} />
                          <Column flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                            <Text size={12.5} weight="bold" color={p.ink} maxLines={1}>
                              {s.name}
                            </Text>
                            <Text size={11} color={p.muted} maxLines={1}>
                              {s.running
                                ? `${s.snapshot?.workspaces.length ?? 0} workspaces · ${panes.length} panes`
                                : "Stopped"}
                            </Text>
                          </Column>
                          {s.running ? (
                            <Button
                              label="+ Workspace"
                              size="small"
                              variant="secondary"
                              onPress={() => onNewHerdrWorkspace(s, workspacePath)}
                            />
                          ) : (
                            <Button
                              label="Start"
                              size="small"
                              variant="filled"
                              onPress={() => onStartHerdrSession(s)}
                            />
                          )}
                        </Row>
                        {s.running && panes.length > 0 && onJumpHerdrPane && (
                          <Row gap={5} flexWrap="wrap">
                            {panes.slice(0, 6).map((pane) => {
                              const ag = s.snapshot?.agents.find((a) => a.pane_id === pane.pane_id);
                              return (
                                <Pressable
                                  key={pane.pane_id}
                                  onPress={() => onJumpHerdrPane(s.name, pane.pane_id)}
                                >
                                  {({ hovered }) => (
                                    <Row
                                      height={24}
                                      paddingX={8}
                                      gap={5}
                                      radius={5}
                                      alignItems="center"
                                      fill={hovered ? p.selected : p.elevated}
                                      border={{ width: 1, color: p.hairline }}
                                    >
                                      <StatusDot color={statusColor(pane.agent_status)} size={6} />
                                      <Text size={11} color={p.soft} maxLines={1}>
                                        {formatHerdrPaneTitle(pane, ag)}
                                      </Text>
                                    </Row>
                                  )}
                                </Pressable>
                              );
                            })}
                          </Row>
                        )}
                      </Column>
                    );
                  })}
                </Box>
              </Column>
            )}

            {/* Background Tmux Sessions (Reattach or Clean Up) */}
            {orphans.length > 0 && (
              <Column gap={8} width="100%">
                <Row alignItems="center">
                  <Text size={11.5} weight="bold" color={p.soft}>
                    Running in Background ({orphans.length})
                  </Text>
                  <Spacer />
                  {orphans.length > 1 && onKillOrphan && (
                    <Pressable
                      onPress={() => {
                        for (const o of orphans) onKillOrphan(o.sessionId);
                      }}
                    >
                      {({ hovered }) => (
                        <Text size={11} color={hovered ? "#f87171" : p.muted}>
                          Kill all
                        </Text>
                      )}
                    </Pressable>
                  )}
                </Row>
                <Row gap={6} flexWrap="wrap">
                  {orphans.map((o) => {
                    const pers = AGENT_PERSONAS[o.kind];
                    return (
                      <Row
                        key={o.sessionId}
                        height={28}
                        radius={6}
                        alignItems="center"
                        fill={p.bar}
                        border={{ width: 1, color: p.hairline }}
                        clip
                      >
                        <Pressable onPress={() => onReattachOrphan(o)}>
                          {({ hovered }) => (
                            <Row
                              height={28}
                              paddingLeft={9}
                              paddingRight={onKillOrphan ? 6 : 9}
                              gap={6}
                              alignItems="center"
                              fill={hovered ? p.hover : "#00000000"}
                            >
                              <Icon src={PERSONA_ICONS[o.kind]} size={13} tint={pers.accent} />
                              <Text size={11.5} color={p.ink} maxLines={1} flexShrink={0}>
                                {pers.shortName}
                              </Text>
                              <Text size={11} color={p.muted} maxLines={1}>
                                {compactPath(o.cwd)}
                              </Text>
                            </Row>
                          )}
                        </Pressable>
                        {onKillOrphan && (
                          <Pressable
                            onPress={() => onKillOrphan(o.sessionId)}
                            style={{ width: 24, height: 28, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
                          >
                            {({ hovered }) => (
                              <Icon src={icons.close} size={10} tint={hovered ? "#f87171" : p.faint} />
                            )}
                          </Pressable>
                        )}
                      </Row>
                    );
                  })}
                </Row>
              </Column>
            )}

            {/* Open Window Overview */}
            {windows.length > 0 && (
              <Column gap={8} width="100%">
                <Text size={11.5} weight="bold" color={p.soft}>
                  Open Windows ({windows.length})
                </Text>
                <Box flexDirection="row" flexWrap="wrap" gap={8} width="100%">
                  {windows.map((w) => {
                    const parsed = parseAgentAppId(w.appId, w.title);
                    const pers = AGENT_PERSONAS[parsed.kind];
                    return (
                      <Column
                        key={w.id}
                        width={compact ? 146 : 186}
                        padding={8}
                        gap={6}
                        radius={8}
                        fill={p.bar}
                        border={{ width: 1, color: p.hairline }}
                      >
                        <Row gap={6} alignItems="center">
                          <Icon src={PERSONA_ICONS[parsed.kind]} size={13} tint={pers.accent} />
                          <Text size={11.5} weight="bold" color={p.ink} flexGrow={1} maxLines={1}>
                            {shortText(w.title || pers.name, 14)}
                          </Text>
                          <SmallIconButton icon={icons.close} isDark={isDark} size={22} iconSize={10} onPress={() => onCloseWindow(w.id)} />
                        </Row>
                        <Box height={86} radius={6} clip fill="#000">
                          <Mirror window={w.id} width={compact ? 130 : 170} height={86} />
                        </Box>
                        <Button label="Focus" size="small" variant="secondary" onPress={() => onFocusWindow(w.id)} />
                      </Column>
                    );
                  })}
                </Box>
              </Column>
            )}
          </Column>
        </ScrollView>
      ) : (
          <Column flexGrow={1} minHeight={0} padding={compact ? 14 : 18} gap={10} width="100%">
            <Row gap={6} flexWrap="wrap">
              {PINNED_DESKTOP_APPS.map((app) => (
                <Button
                  key={app.label}
                  label={`${app.badge}  ${app.label}`}
                  size="small"
                  variant="secondary"
                  onPress={() => onLaunchPinnedApp(app.cmd)}
                />
              ))}
            </Row>

            <TextField
              value={appQuery}
              onChangeText={setAppQuery}
              placeholder="Search installed applications..."
              width="100%"
            />

            <Box flexGrow={1} minHeight={0} width="100%" radius={10} fill={p.elevated} border={{ width: 1, color: p.hairline }} clip>
              <ScrollView
                flexGrow={1}
                width="100%"
                contentStyle={{ flexDirection: "column", padding: 6, gap: 2 }}
              >
                {filteredApps.map((app) => (
                  <Pressable
                    key={app.id}
                    onPress={() => {
                      blurTextFields();
                      onLaunchDesktopApp(app.id);
                    }}
                    style={({ hovered, pressed }) => ({
                      width: "100%",
                      flexDirection: "row",
                      alignItems: "center",
                      paddingX: 10,
                      paddingY: 8,
                      gap: 10,
                      radius: 7,
                      fill: pressed || hovered ? p.hover : "#00000000",
                    })}
                  >
                    <Column flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                      <Text size={12.5} weight="bold" color={p.ink} maxLines={1}>
                        {app.name}
                      </Text>
                      {app.detail && (
                        <Text size={11} color={p.muted} maxLines={1}>
                          {app.detail}
                        </Text>
                      )}
                    </Column>
                    <Text size={11} weight="bold" color={theme.colors.accent} flexShrink={0}>
                      Open
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </Box>
          </Column>
        )}
    </Column>
  );
}

export interface LeftTabOption {
  id: number;
  label: string;
  icon: string;
  accent: string;
}

export function LeftPaneTabBar({
  isDark,
  themePreset,
  selectedWindowId,
  compareTabs,
  onSelectCode,
  onSelectWindow,
  onCloseWindow,
  onContextMenuWindow,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  selectedWindowId: number | null;
  compareTabs: readonly LeftTabOption[];
  onSelectCode: () => void;
  onSelectWindow: (id: number) => void;
  onCloseWindow: (id: number) => void;
  onContextMenuWindow?: (id: number, x: number, y: number) => void;
}) {
  const theme = useTheme();
  const p = getShellPalette(themePreset ?? isDark);
  const codeChosen = selectedWindowId === null;

  return (
    <Column width="100%" height={30} fill={p.bar}>
      <Box flexGrow={1} width="100%" height={29} minWidth={0}>
        <ScrollView
          horizontal
          showsIndicator={false}
          width="100%"
          height={29}
          contentStyle={{ flexDirection: "row", alignItems: "center", gap: 4, paddingX: 8 }}
        >
          <Pressable
            onPress={onSelectCode}
            style={({ hovered }) => ({
              flexDirection: "row",
              flexShrink: 0,
              height: 22,
              paddingX: 8,
              gap: 6,
              radius: 5,
              alignItems: "center",
              fill: codeChosen ? p.selected : hovered ? p.hover : "#00000000",
            })}
          >
            <Icon src={icons.code} size={12} tint={codeChosen ? theme.colors.accent : p.muted} />
            <Text
              size={11.5}
              weight={codeChosen ? "bold" : 500}
              color={codeChosen ? p.ink : p.muted}
              maxLines={1}
              flexShrink={0}
            >
              Code
            </Text>
          </Pressable>

          {compareTabs.map((tab) => {
            const chosen = selectedWindowId === tab.id;
            return (
              <Row
                key={tab.id}
                height={22}
                radius={5}
                flexShrink={0}
                alignItems="center"
                fill={chosen ? p.selected : "#00000000"}
              >
                <Pressable
                  onPress={() => onSelectWindow(tab.id)}
                  onSecondaryPress={
                    onContextMenuWindow
                      ? (e) => onContextMenuWindow(tab.id, e.screenX, e.screenY)
                      : undefined
                  }
                  style={({ hovered }) => ({
                    flexDirection: "row",
                    flexShrink: 0,
                    height: 22,
                    paddingLeft: 8,
                    paddingRight: 4,
                    gap: 5,
                    radius: 5,
                    alignItems: "center",
                    fill: !chosen && hovered ? p.hover : "#00000000",
                  })}
                >
                  <Icon src={tab.icon} size={12} tint={tab.accent} />
                  <Text
                    size={11.5}
                    weight={chosen ? "bold" : 500}
                    color={chosen ? p.ink : p.muted}
                    maxLines={1}
                    flexShrink={0}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => onCloseWindow(tab.id)}
                  style={{
                    width: 18,
                    height: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {({ hovered }) => (
                    <Icon src={icons.close} size={10} tint={hovered ? "#f87171" : p.faint} />
                  )}
                </Pressable>
              </Row>
            );
          })}
        </ScrollView>
      </Box>
      <Rect width="100%" height={1} fill={p.hairline} />
    </Column>
  );
}

export function BottomDrawerBar({
  isDark,
  themePreset,
  selectedWindowId,
  options,
  onSelectWindow,
  onNewShell,
  onCloseDrawer,
  onContextMenuWindow,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  selectedWindowId: number | null;
  options: readonly LeftTabOption[];
  onSelectWindow: (id: number) => void;
  onNewShell: () => void;
  onCloseDrawer: () => void;
  onContextMenuWindow?: (id: number, x: number, y: number) => void;
}) {
  const theme = useTheme();
  const p = getShellPalette(themePreset ?? isDark);

  return (
    <Column width="100%" height={28} fill={p.bar}>
      <Row flexGrow={1} width="100%" height={27} paddingX={8} gap={6} alignItems="center">
        <Row gap={5} alignItems="center" flexShrink={0}>
          <Icon src={icons.shell} size={12} tint={theme.colors.accent} />
          <Text size={11} weight="bold" color={p.soft} maxLines={1}>
            Drawer
          </Text>
        </Row>

        <Box flexGrow={1} flexShrink={1} minWidth={0} height={22}>
          <ScrollView
            horizontal
            showsIndicator={false}
            width="100%"
            height={22}
            contentStyle={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            {options.map((tab) => {
              const chosen = selectedWindowId === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => onSelectWindow(tab.id)}
                  onSecondaryPress={
                    onContextMenuWindow
                      ? (e) => onContextMenuWindow(tab.id, e.screenX, e.screenY)
                      : undefined
                  }
                  style={({ hovered }) => ({
                    flexDirection: "row",
                    flexShrink: 0,
                    height: 20,
                    paddingX: 7,
                    gap: 5,
                    radius: 4,
                    alignItems: "center",
                    fill: chosen ? p.selected : hovered ? p.hover : "#00000000",
                    border: chosen ? { width: 1, color: theme.colors.accentLine } : undefined,
                  })}
                >
                  <Icon src={tab.icon} size={11} tint={tab.accent} />
                  <Text
                    size={11}
                    weight={chosen ? "bold" : 500}
                    color={chosen ? p.ink : p.muted}
                    maxLines={1}
                    flexShrink={0}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </Box>

        <Pressable
          clearHoverOnPress
          onPress={onNewShell}
          style={({ hovered }) => ({
            height: 20,
            paddingX: 7,
            gap: 4,
            radius: 4,
            flexDirection: "row",
            alignItems: "center",
            flexShrink: 0,
            fill: hovered ? p.hover : "#00000000",
          })}
        >
          {({ hovered }) => (
            <>
              <Icon src={icons.plus} size={10} tint={hovered ? p.ink : p.muted} />
              <Text size={11} weight={600} color={hovered ? p.ink : p.muted} maxLines={1}>
                Shell
              </Text>
            </>
          )}
        </Pressable>

        <SmallIconButton
          icon={icons.close}
          isDark={isDark}
          themePreset={themePreset}
          size={20}
          iconSize={10}
          onPress={onCloseDrawer}
        />
      </Row>
      <Rect width="100%" height={1} fill={p.hairline} />
    </Column>
  );
}

/** Inline non-blocking Launch Studio shown directly on the main stage when empty. */
export function EmptyStageDeck(props: StudioProps) {
  return (
    <Box width="100%" height="100%">
      <StudioInner {...props} />
    </Box>
  );
}

/** Modal Studio Overlay used when launching additional agents or apps over an active session. */
export function StudioOverlay(props: StudioProps) {
  return (
    <Box
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
      padding={props.compact ? 10 : 24}
    >
      <Surface
        variant="glass"
        width="100%"
        maxWidth={820}
        height="100%"
        maxHeight={580}
        flexDirection="column"
        radius={14}
        clip
        onPointerDown={(e) => e.stopPropagation()}
      >
        <StudioInner {...props} />
      </Surface>
    </Box>
  );
}

export interface InboxItem {
  id: string;
  title: string;
  detail: string;
  tone: "blocked" | "done";
  sessionId?: string;
  onJump: () => void;
}

export function InboxDrawer({
  isDark,
  themePreset,
  items,
  onApproveSession,
  onDenySession,
  onClose,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  items: readonly InboxItem[];
  onApproveSession: (sessionId: string) => void;
  onDenySession: (sessionId: string) => void;
  onClose: () => void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  return (
    <Row width="100%" height="100%" justifyContent="flex-end">
      <Rect width={1} height="100%" fill={p.hairline} />
      <Column
        width={340}
        maxWidth="100%"
        height="100%"
        fill={p.sidebar}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Row height={44} paddingX={14} gap={8} alignItems="center" fill={p.bar}>
          <Text size={13} weight="bold" color={p.ink}>
            Inbox ({items.length})
          </Text>
          <Spacer />
          <Button label="Done" size="small" variant="secondary" onPress={onClose} />
        </Row>
        <Rect width="100%" height={1} fill={p.hairline} />
        <ScrollView
          flexGrow={1}
          minHeight={0}
          width="100%"
          contentStyle={{ flexDirection: "column", padding: 10, gap: 8 }}
        >
          {items.length === 0 ? (
            <Box padding={20} alignItems="center">
              <Label tone="muted">All agents running smoothly</Label>
            </Box>
          ) : (
            items.map((item) => (
              <Column
                key={item.id}
                padding={10}
                gap={8}
                radius={8}
                fill={item.tone === "blocked" ? "#f59e0b18" : p.elevated}
                border={{ width: 1, color: item.tone === "blocked" ? "#f59e0b66" : p.hairline }}
              >
                <Row gap={8} alignItems="center">
                  <StatusDot
                    color={item.tone === "blocked" ? "#f59e0b" : "#38bdf8"}
                    pulse={item.tone === "blocked"}
                    size={8}
                  />
                  <Column flexGrow={1} minWidth={0} gap={2}>
                    <Text size={12.5} weight="bold" color={p.ink} maxLines={1}>
                      {item.title}
                    </Text>
                    <Text size={11} color={p.muted} maxLines={2}>
                      {item.detail}
                    </Text>
                  </Column>
                </Row>
                <Row gap={6}>
                  <Button label="Jump" size="small" variant="tinted" onPress={item.onJump} />
                  {item.sessionId && (
                    <>
                      <Button
                        icon={icons.check}
                        label="Yes"
                        size="small"
                        variant="filled"
                        onPress={() => onApproveSession(item.sessionId!)}
                      />
                      <Button
                        icon={icons.close}
                        label="No"
                        size="small"
                        variant="secondary"
                        onPress={() => onDenySession(item.sessionId!)}
                      />
                    </>
                  )}
                </Row>
              </Column>
            ))
          )}
        </ScrollView>
      </Column>
    </Row>
  );
}

/**
 * Thumb-reachable bottom navigation dock shown on compact mobile / cover screens (<720px).
 */
export function MobileBottomDock({
  isDark,
  themePreset,
  sidebarOpen,
  splitMode,
  overlay,
  paletteOpen,
  urgentCount,
  onToggleSidebar,
  onSelectCode,
  onSelectConsole,
  onToggleMission,
  onTogglePalette,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  sidebarOpen: boolean;
  splitMode: "code" | "split" | "console";
  overlay: string;
  paletteOpen: boolean;
  urgentCount: number;
  onToggleSidebar: () => void;
  onSelectCode: () => void;
  onSelectConsole: () => void;
  onToggleMission: () => void;
  onTogglePalette: () => void;
}) {
  const theme = useTheme();
  const p = getShellPalette(themePreset ?? isDark);
  const idle = !sidebarOpen && overlay === "none" && !paletteOpen;

  const tabs = [
    { id: "spaces", label: "Spaces", icon: icons.menu, active: sidebarOpen, onPress: onToggleSidebar, badge: 0 },
    { id: "code", label: "Code", icon: icons.code, active: idle && splitMode === "code", onPress: onSelectCode, badge: 0 },
    { id: "console", label: "Console", icon: icons.shell, active: idle && splitMode !== "code", onPress: onSelectConsole, badge: 0 },
    { id: "grid", label: "Grid", icon: icons.grid, active: overlay === "mission", onPress: onToggleMission, badge: urgentCount },
    { id: "cmd", label: "Cmd", icon: icons.command, active: paletteOpen, onPress: onTogglePalette, badge: 0 },
  ] as const;

  return (
    <Column width="100%" height={48} fill={p.bar}>
      <Rect width="100%" height={1} fill={p.hairline} />
      <Row flexGrow={1} width="100%" paddingX={4} gap={2} alignItems="center">
        {tabs.map((tab) => {
          const fg = tab.active ? theme.colors.accent : p.muted;
          return (
            <Pressable
              key={tab.id}
              clearHoverOnPress
              onPress={tab.onPress}
              style={({ pressed }) => ({
                flexGrow: 1,
                flexBasis: 0,
                height: 44,
                radius: 7,
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 3,
                fill: tab.active ? theme.colors.accentSoft : pressed ? p.hover : "#00000000",
              })}
            >
              <Box alignItems="center" justifyContent="center">
                <Icon src={tab.icon} size={15} tint={fg} />
                {tab.badge > 0 && (
                  <Box position="absolute" x={11} y={-2}>
                    <StatusDot color="#f59e0b" pulse size={6} />
                  </Box>
                )}
              </Box>
              <Text size={10} weight={tab.active ? "bold" : 500} color={fg} maxLines={1}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </Row>
    </Column>
  );
}

/**
 * Floating cross-agent approval notification card so background agents awaiting permission
 * can be approved, denied, or jumped to without leaving the active workspace.
 */
export function GlobalApprovalBanner({
  isDark,
  themePreset,
  compact,
  title,
  detail,
  personaIcon,
  personaAccent,
  canQuickReply,
  onApprove,
  onDeny,
  onJump,
  onDismiss,
}: {
  isDark: boolean;
  themePreset?: ThemePresetId;
  compact: boolean;
  title: string;
  detail: string;
  personaIcon: string;
  personaAccent: string;
  canQuickReply: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onJump: () => void;
  onDismiss: () => void;
}) {
  const theme = useTheme();
  const p = getShellPalette(themePreset ?? isDark);
  return (
    <Column
      width={compact ? "100%" : 364}
      padding={10}
      gap={8}
      radius={8}
      fill={p.bar}
      border={{ width: 1, color: "#f59e0b88" }}
      shadow={theme.shadows.float}
    >
      <Row width="100%" gap={7} alignItems="center">
        <StatusDot color="#f59e0b" pulse size={7} />
        <Icon src={personaIcon} size={14} tint={personaAccent} />
        <Text size={12} weight="bold" color={p.ink} flexGrow={1} flexShrink={1} maxLines={1}>
          {title}
        </Text>
        <SmallIconButton
          icon={icons.close}
          isDark={isDark}
          themePreset={themePreset}
          size={20}
          iconSize={10}
          onPress={onDismiss}
        />
      </Row>
      {detail && (
        <Text size={11} color="#fde68a" maxLines={2}>
          {detail}
        </Text>
      )}
      <Row gap={6} alignItems="center">
        {canQuickReply && (
          <>
            <Button icon={icons.check} label="Yes" size="small" variant="filled" onPress={onApprove} />
            <Button icon={icons.close} label="No" size="small" variant="secondary" onPress={onDeny} />
          </>
        )}
        <Spacer />
        <Button label="Jump" size="small" variant="tinted" onPress={onJump} />
      </Row>
    </Column>
  );
}

function DraggableAgentRow({
  windowId,
  compact = false,
  label,
  icon,
  accent,
  sub,
  attention,
  elapsed,
  stat,
  statusCol,
  pulse,
  active,
  p,
  onSelect,
  onSecondaryPress,
  onClose,
}: {
  windowId: number;
  compact?: boolean;
  label: string;
  icon: string;
  accent: string;
  sub: string;
  attention: boolean;
  elapsed: string | null;
  stat?: GitDiffStat;
  statusCol: string;
  pulse: boolean;
  active: boolean;
  p: ShellPalette;
  onSelect: () => void;
  onSecondaryPress?: (e: Parameters<NonNullable<Parameters<typeof Group>[0]["onPointerDown"]>>[0]) => void;
  onClose: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const rowH = compact ? 48 : 42;
  const { dragging, handlers } = useDraggable<{ tabId: string }>({
    kind: "sidebar-tab",
    id: `sidebar:win:${windowId}`,
    label,
    icon,
    iconTint: accent,
    payload: { tabId: `win:${windowId}` },
    threshold: 6,
    onPress: onSelect,
    onSecondaryPress,
  });

  return (
    <Row
      width="100%"
      height={rowH}
      radius={7}
      alignItems="center"
      fill={active ? p.selected : "#00000000"}
      opacity={dragging ? 0.45 : 1}
      clip
    >
      <Rect width={2} height={rowH} fill={active ? accent : "#00000000"} flexShrink={0} />
      <Box
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        height={rowH}
        paddingX={compact ? 10 : 8}
        gap={8}
        flexDirection="row"
        alignItems="center"
        fill={!active && hovered ? p.hover : "#00000000"}
      >
        <Icon src={icon} size={compact ? 16 : 14} tint={accent} />
        <Column flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
          <Row gap={5} alignItems="center" minWidth={0}>
            <Text size={compact ? 13 : 12} weight={active ? "bold" : 500} color={p.ink} maxLines={1} flexShrink={1}>
              {label}
            </Text>
            {elapsed && (
              <Text size={10} weight={600} color="#34d399" maxLines={1} flexShrink={0}>
                {elapsed}
              </Text>
            )}
          </Row>
          <Row gap={5} alignItems="center" minWidth={0}>
            <Text size={compact ? 11 : 10.5} color={attention ? "#fbbf24" : p.muted} maxLines={1} flexShrink={1}>
              {sub}
            </Text>
            {!attention && stat && (
              <Row gap={3} alignItems="center" flexShrink={0}>
                {stat.insertions > 0 && (
                  <Text size={9.5} weight={600} color="#34d399" maxLines={1}>
                    {`+${stat.insertions}`}
                  </Text>
                )}
                {stat.deletions > 0 && (
                  <Text size={9.5} weight={600} color="#f87171" maxLines={1}>
                    {`-${stat.deletions}`}
                  </Text>
                )}
              </Row>
            )}
          </Row>
        </Column>
        <StatusDot color={statusCol} pulse={pulse} size={7} />
        <Group
          position="absolute"
          x={0}
          y={0}
          width="100%"
          height="100%"
          cursor="pointer"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          {...handlers}
        />
      </Box>
      <Pressable
        clearHoverOnPress
        onPress={onClose}
        style={{
          width: compact ? 34 : 24,
          height: rowH,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {({ hovered: ch }) => <Icon src={icons.close} size={compact ? 12 : 10} tint={ch ? "#f87171" : p.faint} />}
      </Pressable>
    </Row>
  );
}

function DraggableHerdrRow({
  tabKey,
  compact = false,
  title,
  statusText,
  statusCol,
  pulse,
  icon,
  accent,
  active,
  p,
  onSelect,
  onSecondaryPress,
  onClose,
}: {
  tabKey: TabKey;
  compact?: boolean;
  title: string;
  statusText: string;
  statusCol: string;
  pulse: boolean;
  icon: string;
  accent: string;
  active: boolean;
  p: ShellPalette;
  onSelect: () => void;
  onSecondaryPress?: (e: Parameters<NonNullable<Parameters<typeof Group>[0]["onPointerDown"]>>[0]) => void;
  onClose: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const rowH = compact ? 44 : 36;
  const { dragging, handlers } = useDraggable<{ tabId: string }>({
    kind: "sidebar-tab",
    id: `sidebar:herdr:${tabKey}`,
    label: title,
    icon,
    iconTint: accent,
    payload: { tabId: `herdr:${tabKey}` },
    threshold: 6,
    onPress: onSelect,
    onSecondaryPress,
  });

  return (
    <Row
      width="100%"
      height={rowH}
      radius={6}
      alignItems="center"
      fill={active ? p.selected : "#00000000"}
      opacity={dragging ? 0.45 : 1}
    >
      <Box
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        height={rowH}
        paddingX={compact ? 8 : 6}
        gap={7}
        flexDirection="row"
        alignItems="center"
        fill={!active && hovered ? p.hover : "#00000000"}
      >
        <StatusDot color={statusCol} pulse={pulse} size={6} />
        <Column flexGrow={1} minWidth={0} gap={1}>
          <Text size={compact ? 12.5 : 11.5} weight={active ? "bold" : 500} color={p.ink} maxLines={1}>
            {title}
          </Text>
          <Text size={10} color={p.faint} maxLines={1}>
            {statusText}
          </Text>
        </Column>
        <Group
          position="absolute"
          x={0}
          y={0}
          width="100%"
          height="100%"
          cursor="pointer"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          {...handlers}
        />
      </Box>
      <Pressable
        clearHoverOnPress
        onPress={onClose}
        style={{
          width: compact ? 34 : 22,
          height: rowH,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {({ hovered: ch }) => <Icon src={icons.close} size={compact ? 12 : 10} tint={ch ? "#f87171" : p.faint} />}
      </Pressable>
    </Row>
  );
}
