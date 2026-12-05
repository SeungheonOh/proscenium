import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Box, Rect, Spacer, Text } from "proscenium";
import {
  Button,
  Column,
  Icon,
  Pressable,
  Row,
  ScrollView,
  SelectableText,
  TextField,
  type ScrollViewHandle,
} from "proscenium/ui";
import { getShellPalette, type ThemePresetId } from "./components.js";
import { icons, PERSONA_ICONS } from "./icons.js";
import type { AgentPersona } from "./personas.js";
import type { AgentStatus } from "./runtime.js";
import {
  captureLiveCliPeek,
  humanizeToolName,
  watchTranscriptSession,
  watchTranscriptSessions,
  type ThinkingBlock,
  type ToolCallBlock,
  type TranscriptBlock,
  type TranscriptSession,
  type TranscriptSessionSummary,
  type TranscriptTransport,
  type TranscriptTurn,
} from "./transcript.js";
import {
  computeTableColumnWeights,
  getMarkdownPalette,
  highlightCodeToPango,
  parseMarkdownBlocks,
  type AlertKind,
  type FileLinkRef,
} from "./markdown.js";

export interface AgentChatViewProps {
  x: number;
  y: number;
  width: number;
  height: number;
  persona: AgentPersona;
  cwd: string;
  tmuxSessionId?: string | null;
  /** Exact transcript/conversation UUID detected from the pane's live process FDs/cmdline. */
  pinnedSessionId?: string | null;
  /** When true (e.g. plain bash shell with no AI CLI running), default auto-attach to tmux live capture. */
  preferLiveCli?: boolean;
  /** Optional per-tab persisted transcript selector ("auto", "tmux", or "source:sessionId"). */
  selectedSourceKey?: string;
  onSelectSourceKey?: (next: string) => void;
  status: AgentStatus;
  attentionLine?: string | null;
  isDark: boolean;
  themePreset: ThemePresetId;
  compact: boolean;
  onOpenFile?: (filePath: string) => void;
  onCopyText?: (text: string) => void;
  onSendPrompt: (text: string) => Promise<void> | void;
  onSendKey: (key: string) => Promise<void> | void;
}

type GroupedItem =
  | { kind: "text"; block: Extract<TranscriptBlock, { kind: "text" }> }
  | { kind: "activity"; id: string; items: (ThinkingBlock | ToolCallBlock)[] };

function groupTurnBlocks(blocks: readonly TranscriptBlock[]): GroupedItem[] {
  const out: GroupedItem[] = [];
  let bucket: (ThinkingBlock | ToolCallBlock)[] = [];
  const flush = () => {
    if (bucket.length === 0) return;
    out.push({ kind: "activity", id: `act:${bucket[0]!.id}`, items: bucket });
    bucket = [];
  };
  for (const b of blocks) {
    if (b.kind === "text") {
      flush();
      out.push({ kind: "text", block: b });
    } else {
      bucket.push(b);
    }
  }
  flush();
  return out;
}

function summarizeActivity(items: readonly (ThinkingBlock | ToolCallBlock)[]): {
  label: string;
  detail: string;
  added: number;
  removed: number;
  status: "running" | "done" | "error";
} {
  const tools = items.filter((i): i is ToolCallBlock => i.kind === "tool");
  const thoughts = items.length - tools.length;
  const running = tools.find((t) => t.status === "running");
  const errored = tools.some((t) => t.status === "error");
  let added = 0;
  let removed = 0;
  for (const t of tools) {
    if (t.diff) {
      added += t.diff.added;
      removed += t.diff.removed;
    }
  }

  const label = running
    ? `${humanizeToolName(running.name)}${running.summary ? ` · ${running.summary}` : "…"}`
    : tools.length > 0
      ? `${tools.length} ${tools.length === 1 ? "action" : "actions"}${thoughts > 0 ? ` · ${thoughts} thought` : ""}`
      : `Thought · ${thoughts} ${thoughts === 1 ? "step" : "steps"}`;

  const previewNames = tools
    .slice(0, 3)
    .map((t) => {
      const shortName = humanizeToolName(t.name);
      const arg = t.filePath ? t.filePath.split("/").pop() : t.summary;
      return arg ? `${shortName} ${arg}` : shortName;
    });
  const detail =
    !running && previewNames.length > 0
      ? `${previewNames.join("  ·  ")}${tools.length > 3 ? `  +${tools.length - 3}` : ""}`
      : "";

  return {
    label,
    detail,
    added,
    removed,
    status: running ? "running" : errored ? "error" : "done",
  };
}

const ALERT_META: Record<AlertKind, { label: string; color: string; darkBg: string; lightBg: string }> = {
  note: { label: "NOTE", color: "#38bdf8", darkBg: "#0f1e2e", lightBg: "#eff6ff" },
  tip: { label: "TIP", color: "#34d399", darkBg: "#0d221c", lightBg: "#ecfdf5" },
  important: { label: "IMPORTANT", color: "#a855f7", darkBg: "#1e1530", lightBg: "#faf5ff" },
  warning: { label: "WARNING", color: "#f59e0b", darkBg: "#261c0c", lightBg: "#fffbeb" },
  caution: { label: "CAUTION", color: "#f87171", darkBg: "#2a1417", lightBg: "#fef2f2" },
};

function transcriptFingerprint(session: TranscriptSession): string {
  const lastTurn = session.turns[session.turns.length - 1];
  const lastBlock = lastTurn?.blocks[lastTurn.blocks.length - 1];
  const tailLen =
    lastBlock?.kind === "text" || lastBlock?.kind === "thinking"
      ? lastBlock.text.length
      : lastBlock?.kind === "tool"
        ? `${lastBlock.status}:${lastBlock.output?.length ?? 0}`
        : 0;
  return `${session.source}|${session.sessionId}|${session.updatedAt}|${session.turns.length}|${lastTurn?.blocks.length ?? 0}|${tailLen}`;
}

function formatTokens(tokens?: { input: number; output: number }): string | null {
  if (!tokens) return null;
  const total = tokens.input + tokens.output;
  if (total <= 0) return null;
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(2)}M tok`;
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k tok`;
  return `${total} tok`;
}

function shortTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  try {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

const pulseDotAnimation = {
  opacity: [1, 0.28, 1],
  duration: 1.25,
  iterations: Infinity,
} as const;

/**
 * Isolated memoized live Working footer so its 1s elapsed timer and optional CLI peek
 * never re-render the conversation turns above it.
 */
const WorkingFooter = memo(function WorkingFooter({
  active,
  personaName,
  accent,
  activeToolLabel,
  tmuxSessionId,
  isDark,
  themePreset,
  onStop,
}: {
  active: boolean;
  personaName: string;
  accent: string;
  activeToolLabel: string | null;
  tmuxSessionId?: string | null;
  isDark: boolean;
  themePreset: ThemePresetId;
  onStop: () => Promise<void> | void;
}) {
  const p = getShellPalette(themePreset);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cliPeek, setCliPeek] = useState<string | null>(null);

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      setCliPeek(null);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const tick = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }, 1000);
    return () => clearInterval(tick);
  }, [active]);

  useEffect(() => {
    if (!active || !tmuxSessionId) {
      setCliPeek(null);
      return;
    }
    let alive = true;
    const pollPeek = async () => {
      const line = await captureLiveCliPeek(tmuxSessionId);
      if (alive) setCliPeek(line);
    };
    void pollPeek();
    const iv = setInterval(() => void pollPeek(), 650);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [active, tmuxSessionId]);

  if (!active) return null;

  const surfaceFill = isDark ? "#121722" : "#f8fafc";
  const subtleBorder = isDark ? "#222b3d" : "#e2e8f0";
  const headline = activeToolLabel
    ? `${activeToolLabel}`
    : `${personaName} is working`;
  const showPeek = Boolean(cliPeek && (!activeToolLabel || !cliPeek.includes(activeToolLabel)));

  return (
    <Box
      width="100%"
      radius={10}
      fill={surfaceFill}
      border={{ width: 1, color: `${accent}40` }}
      paddingX={12}
      paddingY={9}
      flexDirection="column"
      gap={5}
    >
      <Row width="100%" alignItems="center" gap={8}>
        <Box
          width={7}
          height={7}
          radius={4}
          fill={accent}
          flexShrink={0}
          animate={pulseDotAnimation}
        />
        <Text size={12} weight={600} color={p.ink} maxLines={1} flexShrink={1}>
          {headline}
        </Text>
        <Text font="monospace" size={10.5} color={p.faint} flexShrink={0}>
          {`· ${elapsedSec}s`}
        </Text>
        <Spacer />
        <Pressable
          clearHoverOnPress
          onPress={() => void onStop()}
          style={({ hovered }) => ({
            height: 22,
            paddingX: 8,
            radius: 6,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            fill: hovered ? (isDark ? "#3b1d22" : "#fee2e2") : (isDark ? "#1c2333" : "#edf1f5"),
            border: { width: 1, color: hovered ? "#ef444466" : subtleBorder },
          })}
        >
          <Text size={10.5} weight={600} color={isDark ? "#fca5a5" : "#b91c1c"}>
            Stop
          </Text>
        </Pressable>
      </Row>
      {showPeek && cliPeek && (
        <Text font="monospace" size={11} color={p.muted} maxLines={1} width="100%">
          {cliPeek}
        </Text>
      )}
    </Box>
  );
});

const SLASH_COMMANDS: readonly { cmd: string; desc: string }[] = [
  { cmd: "/diff", desc: "Inspect uncommitted changes" },
  { cmd: "/compact", desc: "Summarize context to free tokens" },
  { cmd: "/clear", desc: "Start a fresh conversation" },
  { cmd: "/plan", desc: "Plan step-by-step before editing" },
  { cmd: "/review", desc: "Review current changes & diffs" },
  { cmd: "/model", desc: "Switch active model" },
  { cmd: "/status", desc: "Show session & token status" },
  { cmd: "/cost", desc: "Show session token/cost usage" },
];

/**
 * Isolated memoized flagship composer bar with elevation shadow, focus accent ring,
 * Up/Down prompt history recall, and `/` slash-command autocomplete popover.
 */
const ChatComposer = memo(function ChatComposer({
  maxWidth,
  padX,
  padBottom,
  showEsc,
  isDark,
  themePreset,
  personaName,
  accent,
  userHistory,
  onSendPrompt,
  onSendKey,
}: {
  maxWidth: number;
  padX: number;
  padBottom: number;
  showEsc: boolean;
  isDark: boolean;
  themePreset: ThemePresetId;
  personaName: string;
  accent: string;
  userHistory: readonly string[];
  onSendPrompt: (text: string) => Promise<void> | void;
  onSendKey: (key: string) => Promise<void> | void;
}) {
  const p = getShellPalette(themePreset);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState(false);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [slashIdx, setSlashIdx] = useState(0);
  const savedDraftRef = useRef("");

  const slashQuery = draft.startsWith("/") && !draft.includes(" ") && !draft.includes("\n")
    ? draft.toLowerCase()
    : null;
  const slashMatches = useMemo(() => {
    if (slashQuery === null) return [];
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery));
  }, [slashQuery]);
  const slashOpen = focused && slashMatches.length > 0;

  useEffect(() => {
    setSlashIdx(0);
  }, [slashQuery]);

  const submitText = async (raw: string) => {
    const clean = raw.trim();
    if (!clean || sending) return;
    setSending(true);
    setDraft("");
    setHistoryIdx(-1);
    savedDraftRef.current = "";
    try {
      await onSendPrompt(clean);
    } finally {
      setSending(false);
    }
  };

  const applySlash = (cmd: string) => {
    setDraft(`${cmd} `);
    setSlashIdx(0);
  };

  return (
    <Box
      width="100%"
      flexDirection="column"
      paddingX={padX}
      paddingTop={8}
      paddingBottom={padBottom}
      alignItems="center"
      fill={p.panel}
      flexShrink={0}
    >
      {/* Floating Slash-Command Popover above Composer */}
      {slashOpen && (
        <Box
          width="100%"
          maxWidth={maxWidth}
          paddingBottom={6}
        >
          <Column
            width="100%"
            radius={11}
            fill={isDark ? "#131926" : "#ffffff"}
            border={{ width: 1, color: isDark ? "#2a354b" : "#d8dee9" }}
            shadow={{ blur: 20, y: 6, color: isDark ? "#00000066" : "#0f172a18" }}
            padding={5}
            gap={2}
          >
            {slashMatches.slice(0, 6).map((item, idx) => {
              const active = idx === slashIdx;
              return (
                <Pressable
                  key={item.cmd}
                  clearHoverOnPress
                  onPress={() => applySlash(item.cmd)}
                  style={({ hovered }) => ({
                    width: "100%",
                    height: 30,
                    paddingX: 9,
                    gap: 10,
                    radius: 7,
                    flexDirection: "row",
                    alignItems: "center",
                    fill: active ? p.selected : hovered ? p.hover : "#00000000",
                  })}
                >
                  <Text font="monospace" size={12} weight="bold" color={accent} flexShrink={0}>
                    {item.cmd}
                  </Text>
                  <Text size={11.5} color={p.muted} maxLines={1} flexShrink={1}>
                    {item.desc}
                  </Text>
                </Pressable>
              );
            })}
          </Column>
        </Box>
      )}

      <Row
        width="100%"
        maxWidth={maxWidth}
        paddingX={11}
        paddingY={7}
        gap={8}
        radius={13}
        alignItems="center"
        fill={isDark ? "#131926" : "#ffffff"}
        border={{
          width: focused ? 1.5 : 1,
          color: focused ? accent : (isDark ? "#263044" : "#d8dee9"),
        }}
        shadow={{
          blur: focused ? 22 : 14,
          y: focused ? 4 : 2,
          color: focused
            ? (isDark ? "#00000077" : "#0f172a1a")
            : (isDark ? "#00000044" : "#0f172a0d"),
        }}
      >
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <TextField
            value={draft}
            onChangeText={(next) => {
              setDraft(next);
              if (historyIdx !== -1) setHistoryIdx(-1);
            }}
            onFocusChange={setFocused}
            placeholder={`Message ${personaName}… (/ for commands)`}
            multiline
            maxLines={5}
            onKey={(ev) => {
              if (!ev.pressed) return false;
              if (slashOpen) {
                if (ev.key === "Down") {
                  setSlashIdx((i) => (i + 1) % Math.min(6, slashMatches.length));
                  return true;
                }
                if (ev.key === "Up") {
                  const len = Math.min(6, slashMatches.length);
                  setSlashIdx((i) => (i - 1 + len) % len);
                  return true;
                }
                if (ev.key === "Tab") {
                  const picked = slashMatches[slashIdx];
                  if (picked) applySlash(picked.cmd);
                  return true;
                }
                if (ev.key === "Return" || ev.key === "KP_Enter") {
                  const picked = slashMatches[slashIdx];
                  if (picked && draft.trim() !== picked.cmd) {
                    applySlash(picked.cmd);
                    return true;
                  }
                }
                if (ev.key === "Escape") {
                  setDraft("");
                  return true;
                }
              }
              // Up/Down prompt history recall when empty or actively browsing history
              if (ev.key === "Up" && userHistory.length > 0 && (draft === "" || historyIdx !== -1)) {
                if (historyIdx === -1) savedDraftRef.current = draft;
                const nextIdx = Math.min(userHistory.length - 1, historyIdx + 1);
                setHistoryIdx(nextIdx);
                setDraft(userHistory[userHistory.length - 1 - nextIdx] ?? "");
                return true;
              }
              if (ev.key === "Down" && historyIdx !== -1) {
                const nextIdx = historyIdx - 1;
                setHistoryIdx(nextIdx);
                setDraft(nextIdx < 0 ? savedDraftRef.current : (userHistory[userHistory.length - 1 - nextIdx] ?? ""));
                return true;
              }
              return false;
            }}
            onSubmit={() => void submitText(draft)}
            width="100%"
            style={{
              fill: "#00000000",
              border: { width: 0, color: "#00000000" },
              paddingX: 4,
              paddingY: 5,
            }}
          />
        </Box>
        {showEsc && !draft && (
          <Text size={10} color={p.faint} flexShrink={0}>
            Shift+↵
          </Text>
        )}
        {showEsc && (
          <Pressable
            clearHoverOnPress
            onPress={() => void onSendKey("Escape")}
            style={({ hovered }) => ({
              height: 28,
              paddingX: 8,
              radius: 7,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              fill: hovered ? p.hover : "#00000000",
            })}
          >
            <Text size={11} weight={600} color={p.faint}>
              Esc
            </Text>
          </Pressable>
        )}
        <Button
          label={sending ? "…" : "Send"}
          variant="filled"
          size="small"
          disabled={!draft.trim() || sending}
          onPress={() => void submitText(draft)}
        />
      </Row>
    </Box>
  );
});

export function AgentChatView({
  x,
  y,
  width,
  height,
  persona,
  cwd,
  tmuxSessionId,
  pinnedSessionId,
  preferLiveCli = false,
  selectedSourceKey: controlledSourceKey,
  onSelectSourceKey,
  status,
  attentionLine,
  isDark,
  themePreset,
  compact,
  onOpenFile,
  onCopyText,
  onSendPrompt,
  onSendKey,
}: AgentChatViewProps) {
  const p = getShellPalette(themePreset);
  const scrollRef = useRef<ScrollViewHandle>(null);
  const lastFingerprintRef = useRef("");
  const atEndRef = useRef(true);
  const [scrollAreaH, setScrollAreaH] = useState(0);

  const [sessions, setSessions] = useState<TranscriptSessionSummary[]>([]);
  const [localSourceKey, setLocalSourceKey] = useState<string>("auto");
  const selectedSourceKey = controlledSourceKey ?? localSourceKey;
  const setSelectedSourceKey = (next: string) => {
    setLocalSourceKey(next);
    onSelectSourceKey?.(next);
  };
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [transcript, setTranscript] = useState<TranscriptSession | null>(null);
  const [transport, setTransport] = useState<TranscriptTransport>("stream");
  const [optimisticPrompts, setOptimisticPrompts] = useState<{ id: string; text: string; sentAt: number }[]>([]);
  const [atEnd, setAtEnd] = useState(true);
  const [unreadUpdates, setUnreadUpdates] = useState(0);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Continuous fluid layout geometry (no abrupt single-breakpoint jumps on resize)
  const padX = Math.round(Math.max(10, Math.min(28, width * 0.032)));
  const padY = Math.round(Math.max(12, Math.min(20, height * 0.022)));
  const composerPadBottom = Math.round(Math.max(8, Math.min(15, height * 0.016)));
  const colMaxW = width >= 1120 ? 820 : 760;
  const headerH = height < 320 ? 32 : 34;
  const showComposer = height >= 180;
  const showAttention = status === "needs_input" && height >= 240;
  const showModel = width >= 500 && !compact;
  const showTokens = width >= 660 && !compact;
  const showEsc = width >= 430;
  const tightIndent = width < 460 || compact;

  // Event-driven session discovery via fs.watch on harness transcript directories.
  useEffect(() => {
    return watchTranscriptSessions(persona.id, cwd, (list) => {
      setSessions(list);
    });
  }, [persona.id, cwd]);

  const activeSummary = useMemo<TranscriptSessionSummary | null>(() => {
    if (selectedSourceKey === "tmux") return null;
    if (selectedSourceKey !== "auto") {
      const found = sessions.find((s) => `${s.source}:${s.sessionId}` === selectedSourceKey);
      if (found) return found;
    }
    if (pinnedSessionId) {
      const exact = sessions.find(
        (s) => s.sessionId === pinnedSessionId || s.sourcePath?.includes(pinnedSessionId),
      );
      if (exact) return exact;
    }
    if (preferLiveCli) return null;
    return sessions[0] ?? null;
  }, [sessions, selectedSourceKey, pinnedSessionId, preferLiveCli]);

  // Event-driven real-time streaming via inotify + incremental byte-offset JSONL tailing.
  useEffect(() => {
    lastFingerprintRef.current = "";
    setUnreadUpdates(0);
    return watchTranscriptSession(
      {
        summary: activeSummary,
        tmuxSessionId,
        cwd,
        label: persona.name,
        active: status === "working",
      },
      ({ session, transport: nextTransport }) => {
        setTransport(nextTransport);
        const fp = transcriptFingerprint(session);
        if (fp !== lastFingerprintRef.current) {
          const hadInitial = lastFingerprintRef.current !== "";
          lastFingerprintRef.current = fp;
          setTranscript(session);
          if (hadInitial && !atEndRef.current) {
            setUnreadUpdates((n) => n + 1);
          }
        }
      },
    );
  }, [
    activeSummary?.source,
    activeSummary?.sessionId,
    activeSummary?.sourcePath,
    tmuxSessionId,
    cwd,
    persona.name,
    status === "working",
  ]);

  // Reconcile optimistic user bubbles once the real user turn arrives from the transcript stream.
  useEffect(() => {
    if (optimisticPrompts.length === 0) return;
    const recentUserTexts = (transcript?.turns ?? [])
      .slice(-8)
      .filter((t) => t.role === "user")
      .map((t) =>
        t.blocks
          .filter((b): b is Extract<TranscriptBlock, { kind: "text" }> => b.kind === "text")
          .map((b) => b.text)
          .join("\n\n")
          .trim(),
      );
    const now = Date.now();
    setOptimisticPrompts((prev) => {
      const next = prev.filter((item) => {
        if (now - item.sentAt > 30_000) return false;
        const norm = item.text.trim();
        return !recentUserTexts.some((u) => u === norm || u.endsWith(norm));
      });
      return next.length === prev.length ? prev : next;
    });
  }, [transcript, optimisticPrompts.length]);

  // Detect any currently running tool block in the latest assistant turn for the Working footer.
  const activeRunningToolLabel = useMemo(() => {
    const turns = transcript?.turns ?? [];
    for (let i = turns.length - 1; i >= Math.max(0, turns.length - 2); i--) {
      const t = turns[i]!;
      if (t.role !== "assistant") break;
      for (let j = t.blocks.length - 1; j >= 0; j--) {
        const b = t.blocks[j]!;
        if (b.kind === "tool" && b.status === "running") {
          const nice = humanizeToolName(b.name);
          return b.summary ? `${nice} · ${b.summary}` : `${nice}…`;
        }
      }
    }
    return null;
  }, [transcript]);

  const isAgentWorking = status === "working" || activeRunningToolLabel !== null;

  const allTurns = transcript?.turns ?? [];

  // Sent user prompts for Up/Down history recall in the composer
  const userHistory = useMemo(() => {
    const out: string[] = [];
    for (const t of allTurns) {
      if (t.role !== "user") continue;
      const text = t.blocks
        .filter((b): b is Extract<TranscriptBlock, { kind: "text" }> => b.kind === "text")
        .map((b) => b.text)
        .join("\n\n")
        .trim();
      if (text && out[out.length - 1] !== text) out.push(text);
    }
    return out;
  }, [allTurns]);

  // Unique files touched across the session with aggregated diff stats
  const sessionFiles = useMemo(() => {
    const map = new Map<
      string,
      { path: string; name: string; added: number; removed: number; edited: boolean; touches: number }
    >();
    for (const t of allTurns) {
      for (const b of t.blocks) {
        if (b.kind !== "tool" || !b.filePath) continue;
        const prev = map.get(b.filePath);
        const isEdit = Boolean(b.diff) || /^(edit|write|patch|create|delete|multi_edit|replace)/i.test(b.name);
        if (prev) {
          prev.added += b.diff?.added ?? 0;
          prev.removed += b.diff?.removed ?? 0;
          prev.edited = prev.edited || isEdit;
          prev.touches += 1;
        } else {
          const parts = b.filePath.split("/");
          map.set(b.filePath, {
            path: b.filePath,
            name: parts[parts.length - 1] || b.filePath,
            added: b.diff?.added ?? 0,
            removed: b.diff?.removed ?? 0,
            edited: isEdit,
            touches: 1,
          });
        }
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.edited !== b.edited) return a.edited ? -1 : 1;
      const dA = a.added + a.removed;
      const dB = b.added + b.removed;
      if (dA !== dB) return dB - dA;
      return b.touches - a.touches;
    });
  }, [allTurns]);

  const sessionDiffTotals = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const f of sessionFiles) {
      added += f.added;
      removed += f.removed;
    }
    return { added, removed };
  }, [sessionFiles]);

  const normalizedSearch = searchOpen ? searchQuery.trim().toLowerCase() : "";
  const matchedTurns = useMemo(() => {
    if (!normalizedSearch) return allTurns;
    return allTurns.filter((t) =>
      t.blocks.some((b) => {
        if (b.kind === "text" || b.kind === "thinking") {
          return b.text.toLowerCase().includes(normalizedSearch);
        }
        return (
          b.name.toLowerCase().includes(normalizedSearch) ||
          humanizeToolName(b.name).toLowerCase().includes(normalizedSearch) ||
          (b.summary?.toLowerCase().includes(normalizedSearch) ?? false) ||
          (b.filePath?.toLowerCase().includes(normalizedSearch) ?? false)
        );
      }),
    );
  }, [allTurns, normalizedSearch]);

  const hiddenCount = normalizedSearch ? 0 : Math.max(0, matchedTurns.length - visibleLimit);
  const visibleTurns = useMemo(
    () => (hiddenCount > 0 ? matchedTurns.slice(matchedTurns.length - visibleLimit) : matchedTurns),
    [matchedTurns, hiddenCount, visibleLimit],
  );

  const copySnippet = (id: string, text: string) => {
    onCopyText?.(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1100);
  };

  const statusDotColor =
    status === "working"
      ? "#38bdf8"
      : status === "needs_input"
        ? "#f59e0b"
        : status === "exited"
          ? "#94a3b8"
          : "#34d399";

  const headingAccent = isDark ? "#f8fafc" : "#0f172a";
  const userBubbleFill = isDark ? "#1a2233" : "#eef2f6";
  const userBubbleBorder = isDark ? "#28344d" : "#dce3ec";
  const activityFill = isDark ? "#121722" : "#f8fafc";
  const codeBlockFill = isDark ? "#0d111a" : "#f6f8fa";
  const codeHeaderFill = isDark ? "#151b28" : "#edf1f5";
  const subtleBorder = isDark ? "#222b3d" : "#e2e8f0";
  const diffAddColor = isDark ? "#34d399" : "#15803d";
  const diffDelColor = isDark ? "#f87171" : "#dc2626";
  const diffAddBg = isDark ? "#0f281c" : "#dcfce7";
  const diffDelBg = isDark ? "#2c1318" : "#fee2e2";
  const diffAddInk = isDark ? "#bbf7d0" : "#14532d";
  const diffDelInk = isDark ? "#fecaca" : "#7f1d1d";

  const tokenText = formatTokens(transcript?.tokens);
  const sourceBadge =
    transcript?.source === "claude"
      ? "Claude"
      : transcript?.source === "codex"
        ? "Codex"
        : transcript?.source === "opencode"
          ? "OpenCode"
          : transcript?.source === "antigravity"
            ? "Antigravity"
            : "Live CLI";

  const renderActivityGroup = (groupId: string, items: readonly (ThinkingBlock | ToolCallBlock)[]) => {
    const open = Boolean(expandedGroups[groupId]);
    const info = summarizeActivity(items);
    const dotCol =
      info.status === "error"
        ? "#f87171"
        : info.status === "running"
          ? "#f59e0b"
          : "#34d399";

    return (
      <Box
        key={groupId}
        width="100%"
        radius={10}
        fill={activityFill}
        border={{ width: 1, color: subtleBorder }}
        flexDirection="column"
        clip
      >
        <Pressable
          clearHoverOnPress
          onPress={() => setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))}
          style={({ hovered }) => ({
            width: "100%",
            minHeight: 34,
            paddingX: 12,
            paddingY: 6,
            gap: 8,
            flexDirection: "row",
            alignItems: "center",
            fill: hovered ? p.hover : "#00000000",
          })}
        >
          <Box width={7} height={7} radius={4} fill={dotCol} flexShrink={0} />
          <Text size={12} weight={600} color={p.ink} maxLines={1} flexShrink={0}>
            {info.label}
          </Text>
          {!tightIndent && info.detail && (
            <Text font="monospace" size={11} color={p.muted} maxLines={1} flexShrink={1}>
              {info.detail}
            </Text>
          )}
          <Spacer />
          {(info.added > 0 || info.removed > 0) && (
            <Row gap={5} alignItems="center" flexShrink={0}>
              {info.added > 0 && (
                <Text font="monospace" size={10.5} weight={600} color={diffAddColor}>
                  {`+${info.added}`}
                </Text>
              )}
              {info.removed > 0 && (
                <Text font="monospace" size={10.5} weight={600} color={diffDelColor}>
                  {`-${info.removed}`}
                </Text>
              )}
            </Row>
          )}
          <Text size={11} color={p.faint} flexShrink={0}>
            {open ? "▾" : "▸"}
          </Text>
        </Pressable>

        {open && (
          <Column width="100%" paddingX={10} paddingBottom={8} gap={4}>
            <Rect width="100%" height={1} fill={subtleBorder} />
            {items.map((item) => {
              const stepOpen = Boolean(expandedSteps[item.id]);
              if (item.kind === "thinking") {
                const lines = item.text.split("\n").length;
                return (
                  <Column key={item.id} width="100%" gap={3}>
                    <Pressable
                      clearHoverOnPress
                      onPress={() =>
                        setExpandedSteps((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      style={({ hovered }) => ({
                        width: "100%",
                        height: 26,
                        paddingX: 6,
                        gap: 6,
                        radius: 6,
                        flexDirection: "row",
                        alignItems: "center",
                        fill: hovered ? p.hover : "#00000000",
                      })}
                    >
                      <Text size={10.5} color={p.faint}>
                        {stepOpen ? "▾" : "▸"}
                      </Text>
                      <Text size={11.5} italic color={p.muted} maxLines={1}>
                        {`Thought · ${lines} ${lines === 1 ? "line" : "lines"}`}
                      </Text>
                    </Pressable>
                    {stepOpen && (
                      <Box
                        width="100%"
                        paddingLeft={16}
                        paddingRight={6}
                        paddingBottom={4}
                      >
                        <SelectableText
                          size={11.5}
                          lineHeight={1.48}
                          color={p.muted}
                          width="100%"
                          onCopy={onCopyText}
                        >
                          {item.text}
                        </SelectableText>
                      </Box>
                    )}
                  </Column>
                );
              }

              const tCol =
                item.status === "error"
                  ? "#f87171"
                  : item.status === "running"
                    ? "#f59e0b"
                    : "#34d399";
              return (
                <Column key={item.id} width="100%" gap={4}>
                  <Pressable
                    clearHoverOnPress
                    onPress={() =>
                      setExpandedSteps((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    style={({ hovered }) => ({
                      width: "100%",
                      minHeight: 28,
                      paddingX: 6,
                      paddingY: 3,
                      gap: 7,
                      radius: 6,
                      flexDirection: "row",
                      alignItems: "center",
                      fill: hovered ? p.hover : "#00000000",
                    })}
                  >
                    <Box width={6} height={6} radius={3} fill={tCol} flexShrink={0} />
                    <Text size={11.5} weight={600} color={p.soft} maxLines={1} flexShrink={0}>
                      {humanizeToolName(item.name)}
                    </Text>
                    {item.summary && (
                      <Text font="monospace" size={11} color={p.muted} maxLines={1} flexShrink={1}>
                        {item.summary}
                      </Text>
                    )}
                    <Spacer />
                    {item.diff && (item.diff.added > 0 || item.diff.removed > 0) && (
                      <Row gap={4} alignItems="center" flexShrink={0}>
                        {item.diff.added > 0 && (
                          <Text font="monospace" size={10} weight={600} color={diffAddColor}>
                            {`+${item.diff.added}`}
                          </Text>
                        )}
                        {item.diff.removed > 0 && (
                          <Text font="monospace" size={10} weight={600} color={diffDelColor}>
                            {`-${item.diff.removed}`}
                          </Text>
                        )}
                      </Row>
                    )}
                    {item.filePath && onOpenFile && (
                      <Pressable
                        clearHoverOnPress
                        onPress={() => onOpenFile(item.filePath!)}
                        style={({ hovered }) => ({
                          height: 20,
                          paddingX: 7,
                          radius: 5,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                          fill: hovered ? p.selected : codeHeaderFill,
                        })}
                      >
                        <Text size={10} weight={600} color={p.soft}>
                          Open
                        </Text>
                      </Pressable>
                    )}
                    <Text size={10} color={p.faint} flexShrink={0}>
                      {stepOpen ? "▾" : "▸"}
                    </Text>
                  </Pressable>
                  {stepOpen && item.diff && item.diff.lines.length > 0 && (
                    <Column
                      width="100%"
                      radius={7}
                      fill={codeBlockFill}
                      border={{ width: 1, color: subtleBorder }}
                      clip
                    >
                      <Column width="100%" paddingY={4}>
                        {item.diff.lines.map((dl, dlIdx) => {
                          const isAdd = dl.kind === "add";
                          const isDel = dl.kind === "del";
                          return (
                            <Row
                              key={`${item.id}:dl:${dlIdx}`}
                              width="100%"
                              paddingX={8}
                              paddingY={1}
                              gap={6}
                              fill={isAdd ? diffAddBg : isDel ? diffDelBg : "#00000000"}
                              alignItems="flex-start"
                            >
                              <Text
                                font="monospace"
                                size={10.5}
                                weight={600}
                                lineHeight={1.38}
                                color={isAdd ? diffAddColor : isDel ? diffDelColor : p.faint}
                                width={10}
                                flexShrink={0}
                              >
                                {isAdd ? "+" : isDel ? "-" : " "}
                              </Text>
                              <Text
                                font="monospace"
                                size={10.5}
                                lineHeight={1.38}
                                color={isAdd ? diffAddInk : isDel ? diffDelInk : p.muted}
                                flexGrow={1}
                                flexShrink={1}
                                minWidth={0}
                              >
                                {dl.text || " "}
                              </Text>
                            </Row>
                          );
                        })}
                        {item.diff.truncated && (
                          <Box width="100%" paddingX={10} paddingTop={4}>
                            <Text font="monospace" size={10} color={p.faint}>
                              … more diff lines truncated
                            </Text>
                          </Box>
                        )}
                      </Column>
                      {item.status === "error" && item.output && (
                        <Box width="100%" paddingX={9} paddingY={6} fill={diffDelBg}>
                          <SelectableText
                            font="monospace"
                            size={10.5}
                            lineHeight={1.4}
                            color={diffDelInk}
                            width="100%"
                            onCopy={onCopyText}
                          >
                            {item.output}
                          </SelectableText>
                        </Box>
                      )}
                    </Column>
                  )}
                  {stepOpen && (!item.diff || item.diff.lines.length === 0) && (item.input || item.output) && (
                    <Column
                      width="100%"
                      radius={7}
                      fill={codeBlockFill}
                      border={{ width: 1, color: subtleBorder }}
                      padding={9}
                      gap={6}
                    >
                      {item.input && (
                        <SelectableText
                          font="monospace"
                          size={10.5}
                          lineHeight={1.42}
                          color={p.soft}
                          width="100%"
                          onCopy={onCopyText}
                        >
                          {item.input}
                        </SelectableText>
                      )}
                      {item.output && (
                        <SelectableText
                          font="monospace"
                          size={10.5}
                          lineHeight={1.42}
                          color={item.status === "error" ? diffDelInk : p.muted}
                          width="100%"
                          onCopy={onCopyText}
                        >
                          {item.output}
                        </SelectableText>
                      )}
                    </Column>
                  )}
                </Column>
              );
            })}
          </Column>
        )}
      </Box>
    );
  };

  const mdPalette = useMemo(() => getMarkdownPalette(isDark), [isDark]);

  const renderMarkdownBlock = (blockId: string, text: string) => {
    const blocks = parseMarkdownBlocks(text, mdPalette);
    const seenPaths = new Set<string>();
    const turnLinks: FileLinkRef[] = [];
    const collectLinks = (refs?: readonly FileLinkRef[]) => {
      if (!refs) return;
      for (const ref of refs) {
        if (!seenPaths.has(ref.path)) {
          seenPaths.add(ref.path);
          turnLinks.push(ref);
        }
      }
    };
    for (const blk of blocks) {
      if (blk.kind === "heading" || blk.kind === "paragraph" || blk.kind === "quote" || blk.kind === "table") {
        collectLinks(blk.fileLinks);
      } else if (blk.kind === "list") {
        for (const it of blk.items) collectLinks(it.fileLinks);
      }
    }

    return (
      <Column key={blockId} gap={9} width="100%">
        {blocks.map((blk, i) => {
          const segId = `${blockId}:${i}`;

          if (blk.kind === "heading") {
            const hSize = blk.level === 1 ? 18 : blk.level === 2 ? 15.5 : blk.level === 3 ? 14 : 13.5;
            return (
              <Box key={segId} width="100%" paddingTop={i === 0 ? 0 : blk.level <= 2 ? 6 : 2}>
                <Text
                  markup
                  size={hSize}
                  weight="bold"
                  lineHeight={1.35}
                  color={headingAccent}
                  width="100%"
                >
                  {blk.markup}
                </Text>
              </Box>
            );
          }

          if (blk.kind === "rule") {
            return (
              <Box key={segId} width="100%" paddingY={4}>
                <Rect width="100%" height={1} fill={subtleBorder} />
              </Box>
            );
          }

          if (blk.kind === "quote") {
            const meta = blk.alert ? ALERT_META[blk.alert] : null;
            const barCol = meta ? meta.color : (isDark ? "#475569" : "#94a3b8");
            const bgCol = meta ? (isDark ? meta.darkBg : meta.lightBg) : activityFill;
            return (
              <Row
                key={segId}
                width="100%"
                radius={8}
                fill={bgCol}
                border={{ width: 1, color: meta ? `${meta.color}44` : subtleBorder }}
                clip
              >
                <Rect width={3} alignSelf="stretch" fill={barCol} flexShrink={0} />
                <Column flexGrow={1} flexShrink={1} minWidth={0} paddingX={11} paddingY={8} gap={4}>
                  {meta && (
                    <Text size={10.5} weight="bold" color={meta.color}>
                      {meta.label}
                    </Text>
                  )}
                  {blk.markup && (
                    <Text
                      markup
                      size={13}
                      lineHeight={1.52}
                      color={meta ? p.ink : p.soft}
                      width="100%"
                    >
                      {blk.markup}
                    </Text>
                  )}
                </Column>
              </Row>
            );
          }

          if (blk.kind === "list") {
            return (
              <Column key={segId} width="100%" gap={5}>
                {blk.items.map((item, idx) => (
                  <Row
                    key={`${segId}:li:${idx}`}
                    width="100%"
                    paddingLeft={item.depth * 16}
                    gap={6}
                    alignItems="flex-start"
                  >
                    <Text
                      size={item.checked !== undefined ? 13 : 12.5}
                      weight={item.checked !== undefined ? 600 : 500}
                      lineHeight={1.54}
                      color={item.checked ? "#34d399" : p.muted}
                      width={item.marker.length > 2 ? 22 : 15}
                      flexShrink={0}
                    >
                      {item.marker}
                    </Text>
                    <Text
                      markup
                      size={13.5}
                      lineHeight={1.54}
                      color={p.ink}
                      flexGrow={1}
                      flexShrink={1}
                      minWidth={0}
                    >
                      {item.markup}
                    </Text>
                  </Row>
                ))}
              </Column>
            );
          }

          if (blk.kind === "table") {
            const colWeights = computeTableColumnWeights(blk.headers, blk.rows);
            const dense = blk.headers.length >= 6;
            const cellPadX = dense ? 4 : 7;
            const hdrSize = dense ? 10.5 : 11.5;
            const cellSize = dense ? 11 : 12;

            return (
              <Box
                key={segId}
                width="100%"
                radius={10}
                fill={codeBlockFill}
                border={{ width: 1, color: subtleBorder }}
                flexDirection="column"
                clip
              >
                <Row
                  width="100%"
                  paddingX={6}
                  paddingY={7}
                  fill={codeHeaderFill}
                  alignItems="center"
                >
                  {blk.headers.map((hdr, c) => (
                    <Box
                      key={`${segId}:h:${c}`}
                      flexBasis={0}
                      flexGrow={colWeights[c] ?? 10}
                      flexShrink={1}
                      minWidth={0}
                      paddingX={cellPadX}
                    >
                      <Text
                        markup
                        size={hdrSize}
                        weight="bold"
                        lineHeight={1.32}
                        color={headingAccent}
                        align={blk.aligns[c] ?? "start"}
                        width="100%"
                      >
                        {hdr || " "}
                      </Text>
                    </Box>
                  ))}
                </Row>
                {blk.rows.map((row, r) => (
                  <Column key={`${segId}:r:${r}`} width="100%">
                    <Rect width="100%" height={1} fill={subtleBorder} />
                    <Row
                      width="100%"
                      paddingX={6}
                      paddingY={6}
                      fill={r % 2 === 1 ? activityFill : "#00000000"}
                      alignItems="flex-start"
                    >
                      {row.map((cell, c) => (
                        <Box
                          key={`${segId}:r:${r}:c:${c}`}
                          flexBasis={0}
                          flexGrow={colWeights[c] ?? 10}
                          flexShrink={1}
                          minWidth={0}
                          paddingX={cellPadX}
                        >
                          <Text
                            markup
                            size={cellSize}
                            lineHeight={1.4}
                            color={p.ink}
                            align={blk.aligns[c] ?? "start"}
                            width="100%"
                          >
                            {cell || " "}
                          </Text>
                        </Box>
                      ))}
                    </Row>
                  </Column>
                ))}
              </Box>
            );
          }

          if (blk.kind === "code") {
            const lineCount = blk.code ? blk.code.split("\n").length : 0;
            const highlighted = highlightCodeToPango(blk.code, blk.lang, mdPalette);
            return (
              <Box
                key={segId}
                width="100%"
                radius={10}
                fill={codeBlockFill}
                border={{ width: 1, color: subtleBorder }}
                flexDirection="column"
                clip
              >
                <Row
                  width="100%"
                  height={28}
                  paddingX={12}
                  gap={8}
                  alignItems="center"
                  fill={codeHeaderFill}
                >
                  <Text font="monospace" size={10.5} weight={600} color={p.soft}>
                    {blk.lang || "code"}
                  </Text>
                  {lineCount > 1 && (
                    <Text font="monospace" size={10} color={p.faint}>
                      {`${lineCount} lines`}
                    </Text>
                  )}
                  <Spacer />
                  {onCopyText && (
                    <Pressable
                      clearHoverOnPress
                      onPress={() => copySnippet(segId, blk.code)}
                      style={({ hovered }) => ({
                        height: 20,
                        paddingX: 7,
                        radius: 5,
                        alignItems: "center",
                        justifyContent: "center",
                        fill: hovered ? p.hover : "#00000000",
                      })}
                    >
                      <Text size={10.5} weight={600} color={p.soft}>
                        {copiedId === segId ? "Copied ✓" : "Copy"}
                      </Text>
                    </Pressable>
                  )}
                </Row>
                <Box width="100%" paddingX={12} paddingY={10}>
                  <Text
                    markup
                    font="monospace"
                    size={12}
                    lineHeight={1.48}
                    color={p.ink}
                    width="100%"
                  >
                    {highlighted || " "}
                  </Text>
                </Box>
              </Box>
            );
          }

          return (
            <Text
              key={segId}
              markup
              size={13.5}
              lineHeight={1.58}
              color={p.ink}
              width="100%"
            >
              {blk.markup}
            </Text>
          );
        })}

        {/* One-tap clickable file link chips extracted from markdown [label](file://...) */}
        {onOpenFile && turnLinks.length > 0 && (
          <Row width="100%" gap={6} flexWrap="wrap" paddingTop={2}>
            {turnLinks.slice(0, 6).map((ref) => (
              <Pressable
                key={`${blockId}:lnk:${ref.path}`}
                clearHoverOnPress
                onPress={() => onOpenFile(ref.path)}
                style={({ hovered }) => ({
                  height: 22,
                  paddingX: 8,
                  gap: 5,
                  radius: 6,
                  flexDirection: "row",
                  alignItems: "center",
                  fill: hovered ? p.selected : activityFill,
                  border: { width: 1, color: subtleBorder },
                })}
              >
                <Icon src={icons.code} size={10.5} tint={mdPalette.link} />
                <Text font="monospace" size={10.5} weight={600} color={mdPalette.link} maxLines={1}>
                  {ref.label}
                </Text>
              </Pressable>
            ))}
          </Row>
        )}
      </Column>
    );
  };

  const renderedTurns = useMemo(() => {
    const renderTurn = (turn: TranscriptTurn) => {
      const ts = shortTime(turn.timestamp);

      if (turn.role === "user") {
        const fullText = turn.blocks
          .filter((b): b is Extract<TranscriptBlock, { kind: "text" }> => b.kind === "text")
          .map((b) => b.text)
          .join("\n\n");
        return (
          <Row key={turn.id} width="100%" justifyContent="flex-end">
            <Box
              maxWidth="84%"
              radius={14}
              fill={userBubbleFill}
              border={{ width: 1, color: userBubbleBorder }}
              paddingX={14}
              paddingY={10}
              flexDirection="column"
              gap={4}
            >
              <SelectableText
                size={13.5}
                lineHeight={1.5}
                color={p.ink}
                onCopy={onCopyText}
              >
                {fullText}
              </SelectableText>
            </Box>
          </Row>
        );
      }

      if (turn.role === "system") {
        const rawText = turn.blocks
          .filter((b): b is Extract<TranscriptBlock, { kind: "text" }> => b.kind === "text")
          .map((b) => b.text)
          .join("\n");
        return (
          <Box
            key={turn.id}
            width="100%"
            radius={10}
            fill={codeBlockFill}
            border={{ width: 1, color: subtleBorder }}
            padding={12}
          >
            <SelectableText
              font="monospace"
              size={12}
              lineHeight={1.46}
              color={p.ink}
              width="100%"
              onCopy={onCopyText}
            >
              {rawText}
            </SelectableText>
          </Box>
        );
      }

      const grouped = groupTurnBlocks(turn.blocks);
      const turnCopyId = `turn:${turn.id}`;
      const turnPlainText = turn.blocks
        .filter((b): b is Extract<TranscriptBlock, { kind: "text" }> => b.kind === "text")
        .map((b) => b.text)
        .join("\n\n")
        .trim();
      return (
        <Column key={turn.id} width="100%" gap={10}>
          <Row width="100%" alignItems="center" gap={7}>
            <Box
              width={20}
              height={20}
              radius={6}
              fill={activityFill}
              border={{ width: 1, color: subtleBorder }}
              alignItems="center"
              justifyContent="center"
              flexShrink={0}
            >
              <Icon src={PERSONA_ICONS[persona.id]} size={11.5} tint={persona.accent} />
            </Box>
            <Text size={12} weight="bold" color={p.ink}>
              {persona.name}
            </Text>
            {turn.model && showModel && (
              <Text font="monospace" size={10.5} color={p.faint} maxLines={1}>
                {turn.model}
              </Text>
            )}
            <Spacer />
            {onCopyText && turnPlainText.length > 0 && (
              <Pressable
                clearHoverOnPress
                onPress={() => copySnippet(turnCopyId, turnPlainText)}
                style={({ hovered }) => ({
                  height: 20,
                  paddingX: 6,
                  radius: 5,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? p.hover : "#00000000",
                })}
              >
                <Text size={10} weight={600} color={copiedId === turnCopyId ? diffAddColor : p.faint}>
                  {copiedId === turnCopyId ? "Copied ✓" : "Copy"}
                </Text>
              </Pressable>
            )}
            {ts && (
              <Text size={10.5} color={p.faint}>
                {ts}
              </Text>
            )}
          </Row>
          <Column width="100%" gap={10} paddingLeft={tightIndent ? 0 : 27}>
            {grouped.map((g) =>
              g.kind === "activity"
                ? renderActivityGroup(g.id, g.items)
                : renderMarkdownBlock(g.block.id, g.block.text),
            )}
          </Column>
        </Column>
      );
    };

    return visibleTurns.map(renderTurn);
  }, [
    visibleTurns,
    expandedGroups,
    expandedSteps,
    copiedId,
    showModel,
    tightIndent,
    isDark,
    themePreset,
    persona.id,
    persona.name,
    persona.accent,
    onOpenFile,
    onCopyText,
  ]);

  return (
    <Box
      x={x}
      y={y}
      width={width}
      height={height}
      flexDirection="column"
      fill={p.panel}
      clip
    >
      {/* Minimal Lens Header */}
      <Row
        width="100%"
        height={headerH}
        paddingX={12}
        gap={7}
        alignItems="center"
        fill={p.bar}
        flexShrink={0}
      >
        <Box width={7} height={7} radius={4} fill={statusDotColor} flexShrink={0} />
        <Pressable
          clearHoverOnPress
          onPress={() => {
            setPickerOpen((v) => !v);
            setFilesOpen(false);
          }}
          style={({ hovered }) => ({
            height: 24,
            paddingX: 7,
            gap: 6,
            radius: 6,
            flexDirection: "row",
            alignItems: "center",
            flexShrink: 1,
            minWidth: 0,
            fill: pickerOpen ? p.selected : hovered ? p.hover : "#00000000",
          })}
        >
          <Icon src={PERSONA_ICONS[persona.id]} size={12.5} tint={persona.accent} />
          <Text size={12} weight={600} color={p.ink} maxLines={1} flexShrink={1}>
            {transcript?.title || `${sourceBadge} Session`}
          </Text>
          <Text size={10} color={p.faint} flexShrink={0}>
            {pickerOpen ? "▴" : "▾"}
          </Text>
        </Pressable>

        {showModel && transcript?.model && (
          <Text font="monospace" size={10.5} color={p.faint} maxLines={1} flexShrink={0}>
            {transcript.model}
          </Text>
        )}
        {showTokens && tokenText && (
          <Text font="monospace" size={10.5} color={p.faint} maxLines={1} flexShrink={0}>
            {`· ${tokenText}`}
          </Text>
        )}

        <Spacer />

        {/* Session Files Touched Pill */}
        {sessionFiles.length > 0 && width >= 380 && (
          <Pressable
            clearHoverOnPress
            onPress={() => {
              setFilesOpen((v) => !v);
              setPickerOpen(false);
            }}
            style={({ hovered }) => ({
              height: 24,
              paddingX: 8,
              gap: 5,
              radius: 6,
              flexDirection: "row",
              alignItems: "center",
              flexShrink: 0,
              fill: filesOpen ? p.selected : hovered ? p.hover : activityFill,
              border: { width: 1, color: filesOpen ? `${persona.accent}66` : subtleBorder },
            })}
          >
            <Icon src={icons.code} size={11} tint={filesOpen ? persona.accent : p.soft} />
            <Text size={10.5} weight={600} color={p.ink} maxLines={1}>
              {`${sessionFiles.length} ${sessionFiles.length === 1 ? "file" : "files"}`}
            </Text>
            {width >= 540 && sessionDiffTotals.added > 0 && (
              <Text font="monospace" size={10} weight={600} color={diffAddColor}>
                {`+${sessionDiffTotals.added}`}
              </Text>
            )}
            {width >= 540 && sessionDiffTotals.removed > 0 && (
              <Text font="monospace" size={10} weight={600} color={diffDelColor}>
                {`-${sessionDiffTotals.removed}`}
              </Text>
            )}
          </Pressable>
        )}

        {/* Inline Conversation Search Toggle */}
        <Pressable
          clearHoverOnPress
          onPress={() => {
            setSearchOpen((v) => {
              if (v) setSearchQuery("");
              return !v;
            });
          }}
          style={({ hovered }) => ({
            width: 24,
            height: 24,
            radius: 6,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            fill: searchOpen ? p.selected : hovered ? p.hover : "#00000000",
            border: searchOpen ? { width: 1, color: `${persona.accent}66` } : undefined,
          })}
        >
          <Icon src={icons.search} size={12} tint={searchOpen ? persona.accent : p.soft} />
        </Pressable>

        {width >= 480 && (
          <Row
            height={22}
            paddingX={7}
            gap={5}
            radius={11}
            alignItems="center"
            flexShrink={0}
            fill={activityFill}
            border={{ width: 1, color: subtleBorder }}
          >
            <Box
              width={5}
              height={5}
              radius={3}
              fill={transport === "stream" ? "#34d399" : "#94a3b8"}
            />
            <Text size={10} weight={600} color={p.muted}>
              {transport === "stream" ? "Live" : "Poll"}
            </Text>
          </Row>
        )}
      </Row>
      <Rect width="100%" height={1} fill={subtleBorder} flexShrink={0} />

      {/* Inline Conversation Search Bar */}
      {searchOpen && (
        <Column width="100%" flexShrink={0}>
          <Row
            width="100%"
            height={34}
            paddingX={12}
            gap={8}
            alignItems="center"
            fill={p.elevated}
          >
            <Icon src={icons.search} size={12} tint={persona.accent} />
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <TextField
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoFocus
                placeholder="Filter turns, files, or tool calls…"
                onKey={(ev) => {
                  if (ev.pressed && ev.key === "Escape") {
                    setSearchQuery("");
                    setSearchOpen(false);
                    return true;
                  }
                  return false;
                }}
                width="100%"
                style={{
                  fill: "#00000000",
                  border: { width: 0, color: "#00000000" },
                  paddingX: 2,
                  paddingY: 3,
                }}
              />
            </Box>
            {normalizedSearch && (
              <Text font="monospace" size={10.5} color={p.muted} flexShrink={0}>
                {`${matchedTurns.length}/${allTurns.length}`}
              </Text>
            )}
            <Pressable
              clearHoverOnPress
              onPress={() => {
                setSearchQuery("");
                setSearchOpen(false);
              }}
              style={({ hovered }) => ({
                width: 22,
                height: 22,
                radius: 5,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                fill: hovered ? p.hover : "#00000000",
              })}
            >
              <Icon src={icons.close} size={11} tint={p.muted} />
            </Pressable>
          </Row>
          <Rect width="100%" height={1} fill={subtleBorder} />
        </Column>
      )}

      {/* Session Files Touched Drawer (scroll-bounded so short/mobile/Canvas cards never crush messages) */}
      {filesOpen && sessionFiles.length > 0 && (() => {
        const cwdPrefix = cwd.endsWith("/") ? cwd : `${cwd}/`;
        const drawerH = Math.min(Math.max(84, Math.floor(height * 0.36)), 32 + Math.min(sessionFiles.length, 10) * 31);
        return (
          <Column
            width="100%"
            height={drawerH}
            fill={p.elevated}
            flexShrink={0}
          >
            <Row width="100%" height={28} paddingX={12} alignItems="center" flexShrink={0}>
              <Text size={10} weight="bold" color={p.muted}>
                {`FILES TOUCHED (${sessionFiles.length})`}
              </Text>
              <Spacer />
              <Pressable clearHoverOnPress onPress={() => setFilesOpen(false)}>
                <Text size={10.5} color={p.faint}>
                  Done
                </Text>
              </Pressable>
            </Row>
            <ScrollView
              width="100%"
              flexGrow={1}
              minHeight={0}
              contentStyle={{ flexDirection: "column", paddingX: 12, paddingBottom: 6, gap: 3 }}
            >
              {sessionFiles.slice(0, 16).map((f) => (
                <Pressable
                  key={f.path}
                  clearHoverOnPress
                  onPress={() => {
                    onOpenFile?.(f.path);
                    setFilesOpen(false);
                  }}
                  style={({ hovered }) => ({
                    width: "100%",
                    height: 28,
                    paddingX: 8,
                    gap: 8,
                    radius: 6,
                    flexDirection: "row",
                    alignItems: "center",
                    fill: hovered ? p.hover : "#00000000",
                  })}
                >
                  <Box
                    width={6}
                    height={6}
                    radius={3}
                    fill={f.edited ? persona.accent : p.faint}
                    flexShrink={0}
                  />
                  <Text font="monospace" size={11.5} weight={600} color={p.ink} maxLines={1} flexShrink={0}>
                    {f.name}
                  </Text>
                  <Text font="monospace" size={10.5} color={p.faint} maxLines={1} flexShrink={1}>
                    {f.path.startsWith(cwdPrefix) ? f.path.slice(cwdPrefix.length) : f.path}
                  </Text>
                  <Spacer />
                  {f.added > 0 && (
                    <Text font="monospace" size={10.5} weight={600} color={diffAddColor} flexShrink={0}>
                      {`+${f.added}`}
                    </Text>
                  )}
                  {f.removed > 0 && (
                    <Text font="monospace" size={10.5} weight={600} color={diffDelColor} flexShrink={0}>
                      {`-${f.removed}`}
                    </Text>
                  )}
                  {f.added === 0 && f.removed === 0 && (
                    <Text size={10} color={p.faint} flexShrink={0}>
                      {f.edited ? "edited" : "read"}
                    </Text>
                  )}
                </Pressable>
              ))}
            </ScrollView>
            <Rect width="100%" height={1} fill={subtleBorder} />
          </Column>
        );
      })()}

      {/* Session Switcher Drawer (scroll-bounded for short/Canvas viewports) */}
      {pickerOpen && (() => {
        const rowsCount = Math.min(sessions.length, 6) + (tmuxSessionId ? 1 : 0);
        const drawerH = Math.min(Math.max(84, Math.floor(height * 0.36)), 34 + rowsCount * 31);
        return (
          <Column
            width="100%"
            height={drawerH}
            fill={p.elevated}
            flexShrink={0}
          >
            <Row width="100%" height={28} paddingX={12} alignItems="center" flexShrink={0}>
              <Text size={10} weight="bold" color={p.muted}>
                ATTACHED TRANSCRIPT
              </Text>
              <Spacer />
              <Pressable clearHoverOnPress onPress={() => setPickerOpen(false)}>
                <Text size={10.5} color={p.faint}>
                  Done
                </Text>
              </Pressable>
            </Row>
            <ScrollView
              width="100%"
              flexGrow={1}
              minHeight={0}
              contentStyle={{ flexDirection: "column", paddingX: 12, paddingBottom: 6, gap: 3 }}
            >
              {sessions.slice(0, 8).map((s) => {
                const key = `${s.source}:${s.sessionId}`;
                const active =
                  activeSummary?.source === s.source && activeSummary?.sessionId === s.sessionId;
                return (
                  <Pressable
                    key={key}
                    clearHoverOnPress
                    onPress={() => {
                      setSelectedSourceKey(key);
                      setPickerOpen(false);
                    }}
                    style={({ hovered }) => ({
                      width: "100%",
                      height: 28,
                      paddingX: 8,
                      gap: 8,
                      radius: 6,
                      flexDirection: "row",
                      alignItems: "center",
                      fill: active ? p.selected : hovered ? p.hover : "#00000000",
                    })}
                  >
                    <Text size={10.5} weight="bold" color={persona.accent} flexShrink={0}>
                      {s.source}
                    </Text>
                    <Text size={12} color={p.ink} maxLines={1} flexShrink={1}>
                      {s.title}
                    </Text>
                    <Spacer />
                    <Text size={10.5} color={p.faint} flexShrink={0}>
                      {shortTime(s.updatedAt)}
                    </Text>
                  </Pressable>
                );
              })}
              {tmuxSessionId && (
                <Pressable
                  clearHoverOnPress
                  onPress={() => {
                    setSelectedSourceKey("tmux");
                    setPickerOpen(false);
                  }}
                  style={({ hovered }) => ({
                    width: "100%",
                    height: 28,
                    paddingX: 8,
                    gap: 8,
                    radius: 6,
                    flexDirection: "row",
                    alignItems: "center",
                    fill: selectedSourceKey === "tmux" ? p.selected : hovered ? p.hover : "#00000000",
                  })}
                >
                  <Icon src={icons.shell} size={11.5} tint={p.muted} />
                  <Text size={12} color={p.soft}>
                    Live CLI Capture (raw terminal pane)
                  </Text>
                </Pressable>
              )}
            </ScrollView>
            <Rect width="100%" height={1} fill={subtleBorder} />
          </Column>
        );
      })()}

      {/* Centered Editorial Conversation Stream + Floating Jump Pill */}
      <Box
        width="100%"
        flexGrow={1}
        flexShrink={1}
        minHeight={0}
        flexDirection="column"
        onLayout={(l) => {
          if (l.height > 0 && l.height !== scrollAreaH) setScrollAreaH(l.height);
        }}
      >
        <ScrollView
          ref={scrollRef}
          width="100%"
          flexGrow={1}
          flexShrink={1}
          minHeight={0}
          stickToEnd
          onAtEndChange={(nextAtEnd) => {
            atEndRef.current = nextAtEnd;
            setAtEnd(nextAtEnd);
            if (nextAtEnd) setUnreadUpdates(0);
          }}
          contentStyle={{
            width: "100%",
            paddingX: padX,
            paddingY: padY,
            alignItems: "center",
          }}
        >
          <Column width="100%" maxWidth={colMaxW} gap={20}>
            {hiddenCount > 0 && (
              <Pressable
                clearHoverOnPress
                onPress={() => setVisibleLimit((v) => v + 40)}
                style={({ hovered }) => ({
                  alignSelf: "center",
                  height: 28,
                  paddingX: 14,
                  radius: 14,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? p.selected : activityFill,
                  border: { width: 1, color: subtleBorder },
                })}
              >
                <Text size={11.5} weight={600} color={p.soft}>
                  {`Load earlier turns (+${hiddenCount})`}
                </Text>
              </Pressable>
            )}

            {renderedTurns.length === 0 && optimisticPrompts.length === 0 ? (
              <Column
                width="100%"
                paddingY={40}
                gap={10}
                alignItems="center"
                justifyContent="center"
              >
                <Icon
                  src={normalizedSearch ? icons.search : PERSONA_ICONS[persona.id]}
                  size={24}
                  tint={normalizedSearch ? p.muted : persona.accent}
                />
                <Text size={14} weight="bold" color={p.ink}>
                  {normalizedSearch ? `No matches for "${searchQuery.trim()}"` : `${persona.name} Native View`}
                </Text>
                <Text size={12.5} color={p.muted} align="center">
                  {normalizedSearch
                    ? "Try a different keyword, file name, or tool name."
                    : "Send a message below or pick an active transcript from the header."}
                </Text>
                {normalizedSearch && (
                  <Button
                    label="Clear filter"
                    variant="secondary"
                    size="small"
                    onPress={() => setSearchQuery("")}
                  />
                )}
              </Column>
            ) : (
              renderedTurns
            )}

            {/* Optimistic user bubbles shown immediately on Enter before JSONL flushes */}
            {optimisticPrompts.map((opt) => (
              <Column key={opt.id} width="100%" alignItems="flex-end" gap={4}>
                <Box
                  maxWidth="84%"
                  radius={14}
                  fill={userBubbleFill}
                  border={{ width: 1, color: userBubbleBorder }}
                  paddingX={14}
                  paddingY={10}
                  opacity={0.86}
                >
                  <Text size={13.5} lineHeight={1.5} color={p.ink}>
                    {opt.text}
                  </Text>
                </Box>
                <Box paddingRight={4}>
                  <Text size={10} color={p.faint}>
                    Sent to CLI…
                  </Text>
                </Box>
              </Column>
            ))}

            {/* Live Working Tail with elapsed timer, active tool, CLI peek, and Stop */}
            <WorkingFooter
              active={isAgentWorking}
              personaName={persona.name}
              accent={persona.accent}
              activeToolLabel={activeRunningToolLabel}
              tmuxSessionId={tmuxSessionId}
              isDark={isDark}
              themePreset={themePreset}
              onStop={() => onSendKey("Escape")}
            />
          </Column>
        </ScrollView>

        {/* Floating Jump-to-Latest Pill */}
        {!atEnd && scrollAreaH > 48 && (
          <Box
            position="absolute"
            x={0}
            y={scrollAreaH - 42}
            width="100%"
            flexDirection="column"
            alignItems="center"
          >
            <Pressable
              clearHoverOnPress
              onPress={() => {
                setUnreadUpdates(0);
                atEndRef.current = true;
                setAtEnd(true);
                scrollRef.current?.scrollToEnd({ animated: true });
              }}
              style={({ hovered }) => ({
                height: 30,
                paddingX: 13,
                gap: 6,
                radius: 15,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                fill: unreadUpdates > 0
                  ? (hovered ? (isDark ? "#1e3a5f" : "#dbeafe") : (isDark ? "#172c48" : "#eff6ff"))
                  : (hovered ? p.selected : (isDark ? "#151c2a" : "#ffffff")),
                border: {
                  width: 1,
                  color: unreadUpdates > 0
                    ? (isDark ? "#38bdf877" : "#3b82f688")
                    : subtleBorder,
                },
                shadow: {
                  blur: 18,
                  y: 4,
                  color: isDark ? "#00000066" : "#0f172a1c",
                },
              })}
            >
              {isAgentWorking && (
                <Box
                  width={6}
                  height={6}
                  radius={3}
                  fill={persona.accent}
                  animate={pulseDotAnimation}
                />
              )}
              <Text
                size={11.5}
                weight={600}
                color={unreadUpdates > 0 ? (isDark ? "#7dd3fc" : "#1d4ed8") : p.ink}
              >
                {unreadUpdates > 0
                  ? `↓ ${unreadUpdates} new ${unreadUpdates === 1 ? "update" : "updates"}`
                  : isAgentWorking
                    ? "↓ Working · Jump to latest"
                    : "↓ Jump to latest"}
              </Text>
            </Pressable>
          </Box>
        )}
      </Box>

      {/* Live Permission / Approval Banner */}
      {showAttention && (
        <Box
          width="100%"
          flexDirection="column"
          paddingX={padX}
          paddingTop={4}
          alignItems="center"
          flexShrink={0}
        >
          <Row
            width="100%"
            maxWidth={colMaxW}
            height={40}
            paddingX={12}
            gap={8}
            radius={10}
            alignItems="center"
            fill={isDark ? "#261c0c" : "#fffbeb"}
            border={{ width: 1, color: "#f59e0b55" }}
          >
            <Box width={7} height={7} radius={4} fill="#f59e0b" flexShrink={0} />
            <Text size={11.5} weight={600} color={p.ink} maxLines={1} flexShrink={1}>
              {attentionLine || `${persona.name} is awaiting confirmation`}
            </Text>
            <Spacer />
            <Button label="Approve" variant="filled" size="small" onPress={() => void onSendKey("y")} />
            <Button label="Deny" variant="secondary" size="small" onPress={() => void onSendKey("n")} />
          </Row>
        </Box>
      )}

      {/* Floating Isolated Composer Card */}
      {showComposer && (
        <ChatComposer
          maxWidth={colMaxW}
          padX={padX}
          padBottom={composerPadBottom}
          showEsc={showEsc}
          isDark={isDark}
          themePreset={themePreset}
          personaName={persona.shortName}
          accent={persona.accent}
          userHistory={userHistory}
          onSendPrompt={async (text) => {
            const optId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            setOptimisticPrompts((prev) => [...prev.slice(-3), { id: optId, text, sentAt: Date.now() }]);
            atEndRef.current = true;
            setAtEnd(true);
            setUnreadUpdates(0);
            scrollRef.current?.scrollToEnd({ animated: true });
            await onSendPrompt(text);
          }}
          onSendKey={onSendKey}
        />
      )}
    </Box>
  );
}
