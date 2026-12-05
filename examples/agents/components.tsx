import { useEffect, useState } from "react";
import {
  Box,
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
  blurTextFields,
  useTheme,
} from "proscenium/ui";
import { icons, PERSONA_ICONS } from "./icons.js";
import { paneName, type Session } from "../herdr/client.js";
import type { TabKey } from "../herdr/Sidebar.js";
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
  tone?: "default" | "urgent";
  onPress: () => void;
}) {
  const p = getShellPalette(themePreset ?? isDark);
  const theme = useTheme();
  const baseFg =
    tone === "urgent" ? "#090b10" : active ? theme.colors.accentLight : p.soft;

  return (
    <Pressable
      clearHoverOnPress
      onPress={onPress}
      style={({ hovered, pressed }) => ({
        height: 28,
        width: label ? undefined : 28,
        paddingX: label ? 9 : 0,
        gap: 6,
        radius: 6,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        fill:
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
                  : "#00000000",
        border: active && tone !== "urgent" ? { width: 1, color: theme.colors.accentLine } : undefined,
      })}
    >
      {({ hovered, pressed }) => {
        const fg =
          tone === "urgent"
            ? "#090b10"
            : active
              ? theme.colors.accentLight
              : hovered || pressed
                ? p.ink
                : baseFg;
        return (
          <>
            <Icon src={icon} size={14} tint={fg} />
            {label !== undefined && label !== "" && (
              <Text size={12} weight={600} color={fg} maxLines={1} flexShrink={0}>
                {label}
              </Text>
            )}
          </>
        );
      }}
    </Pressable>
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
  return (
    <Pressable
      clearHoverOnPress
      onPress={onPress}
      style={({ hovered, pressed }) => ({
        width: size,
        height: size,
        radius: 6,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        fill: active ? theme.colors.accentSoft : pressed ? p.selected : hovered ? p.hover : "#00000000",
      })}
    >
      {({ hovered, pressed }) => (
        <Icon
          src={icon}
          size={iconSize}
          tint={tint ?? (active ? theme.colors.accentLight : hovered || pressed ? p.ink : p.muted)}
        />
      )}
    </Pressable>
  );
}

export function AttentionBanner({
  line,
  busy,
  compact,
  isDark = true,
  onApprove,
  onDeny,
  onStop,
}: {
  line: string;
  busy: boolean;
  compact: boolean;
  isDark?: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onStop: () => void;
}) {
  return (
    <Box
      width="100%"
      height={40}
      flexDirection="column"
      fill={isDark ? "#f59e0b1e" : "#fef3c7"}
    >
      <Row flexGrow={1} paddingX={12} gap={8} alignItems="center">
        <StatusDot color="#f59e0b" pulse size={8} />
        <Text size={11.5} weight="bold" color={isDark ? "#fbbf24" : "#b45309"} flexShrink={0}>
          Waiting:
        </Text>
        <Text size={11.5} color={isDark ? "#fde68a" : "#78350f"} flexGrow={1} flexShrink={1} maxLines={1}>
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
                  style={{ flexGrow: 1, flexShrink: 1 }}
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
        <Text size={11} color={isDark ? "#fde68a" : "#92400e"} maxLines={2}>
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
