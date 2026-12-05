// Proscenium Agent & Herdr Workbench:
// Edge-to-edge multi-agent desktop & touch workbench uniting Claude Code, Codex,
// Antigravity CLI, OpenCode, Shell, and live herdr sessions with Proscenium's real
// CodeMirror 6 <Web> code & unified diff viewer, dark fuzzy Finder, side-by-side
// multi-agent comparison tabs, draggable split divider, and Toast feedback.

import { useEffect, useMemo, useRef, useState } from "react";
import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve, sep } from "node:path";
import {
  Background,
  Box,
  Rect,
  Screen,
  Shortcut,
  Text,
  Web,
  Window,
  close,
  focus,
  launch,
  spring,
  useClipboard,
  useFocusedWindow,
  useOutputs,
  usePersistentState,
  useWindows,
  type OutputInfo,
  type WindowInfo,
} from "proscenium";
import {
  Button,
  CommandPalette,
  DockLayout,
  DragOverlay,
  DragProvider,
  Icon,
  Menu,
  Pressable,
  Row,
  Spacer,
  StatusBar,
  StatusBarItem,
  ThemeProvider,
  Toast,
  addDockTab,
  computeSplitRects,
  createPane,
  crispLightTheme,
  findDockPane,
  findTabPane,
  layoutDockTree,
  listDockPanes,
  mergeAllDockPanes,
  obsidianTheme,
  paperTheme,
  removeDockTab,
  setDockActiveTab,
  setDockSplitRatio,
  slateTheme,
  toggleDockSplitOrientation,
  useToast,
  withDensity,
  type CommandItem,
  type Density,
  type DockNode,
  type DockPaneNode,
  type MenuItem,
  type TabBarItem,
  type ToastMessage,
} from "proscenium/ui";
import { icons, PERSONA_ICONS } from "./agents/icons.js";
import codeViewerPage from "./pages/code-viewer/index.tsx?url";
import { usePageChannel } from "./herdr/channel.js";
import { FinderOverlay, type FinderMode, type FinderProject, type FinderTarget } from "./herdr/Finder.js";
import type { Jump } from "./herdr/PaneView.js";
import {
  fileGitState,
  gitDiffStat,
  listFiles,
  originalFile,
  readFile,
  readImage,
  revertFile,
  stageFile,
  unstageFile,
  type GitDiffStat,
} from "./herdr/files.js";
import {
  closePane,
  newTab,
  newWorkspace,
  paneName,
  sendToPane,
  startSession,
  useHerdr,
  type Session,
} from "./herdr/client.js";
import { paneKey } from "./herdr/Sidebar.js";
import { launchApplication, useApplications } from "./lib/system/applications.js";
import {
  AgentActionStrip,
  AttentionBanner,
  BottomDrawerBar,
  EmptyStageDeck,
  GlobalApprovalBanner,
  InboxDrawer,
  StatusDot,
  StudioOverlay,
  THEME_PRESETS,
  ToolbarButton,
  formatElapsed,
  formatHerdrPaneTitle,
  getShellPalette,
  shortText,
  statusColor,
  statusLabel,
  type InboxItem,
  type LeftTabOption,
  type ThemePresetId,
  type WorkbenchSelection,
} from "./agents/components.js";
import { BroadcastModal, type BroadcastTarget } from "./agents/BroadcastModal.js";
import { AddWorkspaceModal } from "./agents/AddWorkspaceModal.js";
import { AgentChatView } from "./agents/AgentChatView.js";
import {
  checkoutBranch,
  formatLinkedWorktreeLabel,
  formatSyncBadge,
  inspectRepo,
  watchRepoGitState,
  type RepoSnapshot,
} from "./agents/git.js";
import { MissionControlOverlay } from "./agents/MissionControl.js";
import {
  AgentCanvasStage,
  CANVAS_CARD_HEADER_H,
  computeFitCamera,
  computeTidyCanvasLayout,
  defaultCodeCardRect,
  placeNewCanvasCard,
  raiseCanvasCardZ,
  type CanvasCamera,
  type CanvasCardRect,
  type CanvasHerdrCardItem,
  type CanvasWindowMeta,
} from "./agents/AgentCanvasStage.js";
import {
  buildWorkspaceMenuItems,
  expandWorkspacePath,
  mergeWorkspaceOptions,
  normalizeDir,
  resolveOwnerWorkspace,
} from "./agents/workspace.js";
import { AGENT_PERSONAS, isTerminalAppId, parseAgentAppId, type AgentKind } from "./agents/personas.js";
import {
  captureAgentTelemetry,
  compactPath,
  discoverWorkspaces,
  killAgentSession,
  listOrphanTmuxSessions,
  loadPreviouslyAttachedSessions,
  reattachTmuxSession,
  saveAttachedSessions,
  sendAgentKey,
  sendAgentPrompt,
  spawnAgent,
  spawnHerdrConsole,
  syncFootThemes,
  type AgentTelemetry,
  type OrphanTmuxSession,
  type WorkspaceOption,
} from "./agents/runtime.js";

type ViewMode = "dock" | "canvas";
type OverlayKind = "none" | "studio" | "inbox" | "mission";

const paneSpring = spring({ duration: 0.18, bounce: 0 });

function clampDrawerShare(s: number): number {
  return Math.min(0.55, Math.max(0.18, s));
}

function insideProject(root: string, rel: string): string | null {
  const target = resolve(root, rel);
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep) ? target : null;
}

function herdrConsoleKey(window: WindowInfo): string | null {
  if (!window.appId.startsWith("herdr.console/")) return null;
  const rest = window.appId.slice("herdr.console/".length);
  const slash = rest.indexOf("/");
  if (slash < 0) return null;
  const session = rest.slice(0, slash);
  const pane = rest.slice(slash + 1);
  return session && pane ? paneKey(session, pane) : null;
}

function resolveHerdrSelection(sessions: readonly Session[], sessionName: string, paneId: string) {
  const session = sessions.find((s) => s.name === sessionName);
  const snap = session?.snapshot;
  const pane = snap?.panes.find((p) => p.pane_id === paneId);
  if (!session || !snap || !pane) return null;
  const agent = snap.agents.find((a) => a.pane_id === pane.pane_id);
  const workspace = snap.workspaces.find((w) => w.workspace_id === pane.workspace_id);
  return { session, snap, pane, agent, workspace };
}

function herdrAgentKind(agentName: string | undefined | null): AgentKind {
  const lower = (agentName ?? "").toLowerCase();
  if (lower.includes("claude")) return "claude";
  if (lower.includes("codex")) return "codex";
  if (lower.includes("antigravity") || lower.includes("agy") || lower.includes("gemini")) {
    return "antigravity";
  }
  if (lower.includes("opencode")) return "opencode";
  return "shell";
}

function defaultDockTree(): DockNode {
  return {
    type: "split",
    id: "root-split",
    orientation: "horizontal",
    ratio: 0.48,
    first: createPane("pane-left", ["code"], "code"),
    second: createPane("pane-right", [], null),
  };
}

function defaultMobileDockTree(): DockNode {
  return createPane("pane-mobile", ["code"], "code");
}

function windowTabId(windowId: number): string {
  return `win:${windowId}`;
}

function herdrTabId(key: string): string {
  return `herdr:${key}`;
}

function parseDockTabId(
  tabId: string,
):
  | { kind: "code" }
  | { kind: "window"; windowId: number }
  | { kind: "herdr"; key: string }
  | null {
  if (tabId === "code") return { kind: "code" };
  if (tabId.startsWith("win:")) {
    const id = Number(tabId.slice(4));
    return Number.isFinite(id) ? { kind: "window", windowId: id } : null;
  }
  if (tabId.startsWith("herdr:")) {
    const key = tabId.slice(6);
    return key ? { kind: "herdr", key } : null;
  }
  return null;
}

function resolveDockTargetPane(root: DockNode, preferredPaneId?: string | null): string {
  const panes = listDockPanes(root);
  if (preferredPaneId) {
    const found = findDockPane(root, preferredPaneId);
    if (found && !(found.tabs.length === 1 && found.tabs[0] === "code" && panes.length > 1)) {
      return found.id;
    }
  }
  const nonCodePane = panes.find((pane) => !(pane.tabs.length === 1 && pane.tabs[0] === "code"));
  return (nonCodePane ?? panes[0])?.id ?? "pane-right";
}

function filterDockTabs(node: DockNode, keep: (tabId: string) => boolean): DockNode {
  const panes = listDockPanes(node);
  let next = node;
  for (const pane of panes) {
    for (const tabId of pane.tabs) {
      if (!keep(tabId)) {
        next = removeDockTab(next, tabId);
      }
    }
  }
  return next;
}

function WorkbenchOutput({
  output,
  themePreset,
  isDark,
  density,
  onChangeThemePreset,
  onToggleDensity,
  say,
}: {
  output: OutputInfo;
  themePreset: ThemePresetId;
  isDark: boolean;
  density: Density;
  onChangeThemePreset: (preset: ThemePresetId) => void;
  onToggleDensity: () => void;
  say: (msg: ToastMessage) => void;
}) {
  const p = getShellPalette(themePreset);
  const windows = useWindows();
  const focusedId = useFocusedWindow();
  const apps = useApplications();
  const herdrState = useHerdr();
  const clipboard = useClipboard();

  const [selection, setSelection] = useState<WorkbenchSelection | null>(null);
  const [viewMode, setViewMode] = usePersistentState<ViewMode>("agents.viewMode.v1", "dock");
  const [canvasCamerasByWs, setCanvasCamerasByWs] = usePersistentState<Record<string, CanvasCamera>>(
    "agents.canvasCam.v1",
    {},
  );
  const [canvasCardsByWs, setCanvasCardsByWs] = usePersistentState<Record<string, Record<string, CanvasCardRect>>>(
    "agents.canvasCards.v1",
    {},
  );
  const pendingCanvasSpawnPosRef = useRef<{ x: number; y: number } | null>(null);
  const [liveDockSplit, setLiveDockSplit] = useState<{ id: string; ratio: number } | null>(null);

  const [bottomDrawerOpen, setBottomDrawerOpen] = usePersistentState(
    "agents.bottomDrawerOpen",
    false,
  );
  const [bottomDrawerShare, setBottomDrawerShare] = usePersistentState(
    "agents.bottomDrawerShare",
    0.3,
  );
  const [bottomDragShare, setBottomDragShare] = useState<number | null>(null);
  const [bottomDividerHover, setBottomDividerHover] = useState(false);
  const [bottomWindowId, setBottomWindowId] = useState<number | null>(null);

  const [dockTreesByWs, setDockTreesByWs] = usePersistentState<Record<string, DockNode>>(
    "agents.dockTreesByWs.v1",
    {},
  );
  const [mobileDockTreesByWs, setMobileDockTreesByWs] = usePersistentState<Record<string, DockNode>>(
    "agents.mobileDockTreesByWs.v1",
    {},
  );
  const [sessionWorkspaces, setSessionWorkspaces] = usePersistentState<Record<string, string>>(
    "agents.sessionWorkspaces.v1",
    {},
  );
  const [recentWorkspaces, setRecentWorkspaces] = usePersistentState<string[]>(
    "agents.recentWorkspaces.v1",
    [],
  );
  const [savedWorkspaces, setSavedWorkspaces] = usePersistentState<string[]>(
    "agents.savedWorkspaces.v1",
    [],
  );
  const [windowWorkspaces, setWindowWorkspaces] = useState<Record<number, string>>({});
  const [nativeChatTabs, setNativeChatTabs] = usePersistentState<Record<string, boolean>>(
    "agents.nativeChatTabs.v1",
    {},
  );
  const [chatSourceByTab, setChatSourceByTab] = usePersistentState<Record<string, string>>(
    "agents.chatSourceByTab.v1",
    {},
  );
  const [activePaneByWs, setActivePaneByWs] = useState<Record<string, string>>({});
  const [selectionByWs, setSelectionByWs] = useState<Record<string, WorkbenchSelection | null>>({});
  const [treeOpen, setTreeOpen] = usePersistentState("agents.codeTreeOpen", true);
  const [chosenFiles, setChosenFiles] = usePersistentState<Record<string, string>>(
    "agents.chosenFiles.v2",
    {},
  );
  const [recentFiles, setRecentFiles] = usePersistentState<Record<string, string[]>>(
    "agents.recentFiles",
    {},
  );
  const [jump, setJump] = useState<(Jump & { root: string }) | null>(null);
  const [finder, setFinder] = useState<{ mode: FinderMode; opened: number } | null>(null);

  const [promptOpen, setPromptOpen] = useState(false);
  const [workspacePath, setWorkspacePath] = usePersistentState(
    "agents.workspacePath",
    "/home/sho/fun/proscenium",
  );
  const [overlay, setOverlay] = useState<OverlayKind>("none");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [addWorkspaceOpen, setAddWorkspaceOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    width?: number;
    title?: string;
    items: readonly (MenuItem | "separator")[];
  } | null>(null);
  const [diffStat, setDiffStat] = useState<GitDiffStat>({ files: 0, insertions: 0, deletions: 0 });
  const [workingSince, setWorkingSince] = useState<Record<string, number>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dismissedApprovals, setDismissedApprovals] = useState<Record<string, boolean>>({});

  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([
    { path: "/home/sho/fun/proscenium", label: "proscenium" },
    { path: homedir(), label: "~ Home" },
  ]);
  const [sessionDirs, setSessionDirs] = useState<Record<string, string>>({});
  const [telemetries, setTelemetries] = useState<Record<string, AgentTelemetry>>({});
  const [orphans, setOrphans] = useState<OrphanTmuxSession[]>([]);
  const [repoSnap, setRepoSnap] = useState<RepoSnapshot | null>(null);
  const [repoRev, setRepoRev] = useState(0);
  const [manualSeq, setManualSeq] = useState(0);

  const prevWindowCount = useRef(windows.length);
  const knownWindowIdsRef = useRef<Set<number>>(new Set());
  const pendingSpawnPaneRef = useRef<string | null>(null);
  const pendingSpawnWorkspaceRef = useRef<string | null>(null);
  const herdrLaunchTimes = useRef(new Map<string, number>());

  const activeWorkspaceKey = normalizeDir(workspacePath || "/home/sho/fun/proscenium");
  const compact = output.width < 600;
  const phoneNarrow = output.width < 520;
  const portrait = output.height > output.width;
  const shortHeight = output.height < 560;

  const { herdrConsoles, agentWindows, otherWindows } = useMemo(() => {
    const hc = new Map<string, WindowInfo>();
    const agents: WindowInfo[] = [];
    const others: WindowInfo[] = [];
    for (const w of windows) {
      const hKey = herdrConsoleKey(w);
      if (hKey) {
        hc.set(hKey, w);
        continue;
      }
      if (w.parent !== null) continue;
      const parsed = parseAgentAppId(w.appId, w.title);
      if (parsed.kind !== "app") agents.push(w);
      else others.push(w);
    }
    return { herdrConsoles: hc, agentWindows: agents, otherWindows: others };
  }, [windows]);

  const nonHerdrWindows = useMemo(() => [...agentWindows, ...otherWindows], [agentWindows, otherWindows]);

  const knownWorkspacePaths = useMemo(() => {
    const home = homedir();
    const out = new Set<string>([activeWorkspaceKey]);
    for (const s of savedWorkspaces) {
      const p = expandWorkspacePath(s, home);
      if (p) out.add(p);
    }
    for (const w of workspaces) out.add(normalizeDir(w.path));
    for (const r of recentWorkspaces) {
      const p = expandWorkspacePath(r, home);
      if (p) out.add(p);
    }
    for (const wt of repoSnap?.worktrees ?? []) {
      if (!wt.bare) out.add(normalizeDir(wt.path));
    }
    return [...out];
  }, [activeWorkspaceKey, savedWorkspaces, workspaces, recentWorkspaces, repoSnap]);

  const mergedWorkspaces = useMemo(
    () =>
      mergeWorkspaceOptions({
        activeWorkspace: activeWorkspaceKey,
        savedWorkspaces,
        recentWorkspaces,
        discovered: workspaces,
        homeDir: homedir(),
        limit: 12,
      }),
    [activeWorkspaceKey, savedWorkspaces, recentWorkspaces, workspaces],
  );

  const ownerWorkspaceOfWindow = (w: WindowInfo): string => {
    const parsed = parseAgentAppId(w.appId, w.title);
    if (parsed.sessionId && sessionWorkspaces[parsed.sessionId]) {
      return normalizeDir(sessionWorkspaces[parsed.sessionId]!);
    }
    if (windowWorkspaces[w.id]) {
      return normalizeDir(windowWorkspaces[w.id]!);
    }
    const cwd = parsed.sessionId ? (telemetries[parsed.sessionId]?.cwd || sessionDirs[parsed.sessionId]) : undefined;
    return resolveOwnerWorkspace(cwd, knownWorkspacePaths, activeWorkspaceKey);
  };

  const ownerWorkspaceOfHerdr = (pane: { foreground_cwd?: string | null; cwd?: string | null }): string =>
    resolveOwnerWorkspace(pane.foreground_cwd || pane.cwd, knownWorkspacePaths, activeWorkspaceKey);

  const workspaceWindows = useMemo(
    () => nonHerdrWindows.filter((w) => ownerWorkspaceOfWindow(w) === activeWorkspaceKey),
    [nonHerdrWindows, activeWorkspaceKey, sessionWorkspaces, windowWorkspaces, telemetries, sessionDirs, knownWorkspacePaths],
  );

  const resolvedHerdr = useMemo(() => {
    if (selection?.kind !== "herdr") return null;
    return resolveHerdrSelection(herdrState.sessions, selection.sessionName, selection.paneId);
  }, [selection, herdrState.sessions]);

  const activeWindow: WindowInfo | null = useMemo(() => {
    if (selection?.kind === "herdr") {
      return herdrConsoles.get(selection.key) ?? null;
    }
    if (selection?.kind === "window") {
      return workspaceWindows.find((w) => w.id === selection.windowId) ?? null;
    }
    if (focusedId) {
      const fw = workspaceWindows.find((w) => w.id === focusedId);
      if (fw) return fw;
    }
    return workspaceWindows[workspaceWindows.length - 1] ?? null;
  }, [selection, herdrConsoles, workspaceWindows, focusedId]);

  const makeBaseDockTree = (isMobile: boolean): DockNode =>
    isMobile ? defaultMobileDockTree() : defaultDockTree();

  const activeDockTree =
    (compact ? mobileDockTreesByWs : dockTreesByWs)[activeWorkspaceKey] ?? makeBaseDockTree(compact);

  const setWorkspaceDockTree = (
    wsKey: string,
    isMobile: boolean,
    updater: DockNode | ((prev: DockNode) => DockNode),
  ) => {
    const key = normalizeDir(wsKey);
    const setter = isMobile ? setMobileDockTreesByWs : setDockTreesByWs;
    setter((map) => {
      const current = map[key] ?? makeBaseDockTree(isMobile);
      const next = typeof updater === "function" ? updater(current) : updater;
      if (next === current && map[key]) return map;
      return { ...map, [key]: next };
    });
  };

  const setActiveDockTree = (updater: DockNode | ((prev: DockNode) => DockNode)) => {
    setWorkspaceDockTree(activeWorkspaceKey, compact, updater);
  };

  const activePaneId = activePaneByWs[activeWorkspaceKey] ?? (compact ? "pane-mobile" : "pane-right");
  const setActivePaneId = (nextPaneId: string) => {
    setActivePaneByWs((prev) =>
      prev[activeWorkspaceKey] === nextPaneId ? prev : { ...prev, [activeWorkspaceKey]: nextPaneId },
    );
  };

  const ensureTabInDock = (
    tabId: string,
    preferredPaneId?: string | null,
    targetWorkspace?: string,
  ) => {
    const wsKey = normalizeDir(targetWorkspace ?? activeWorkspaceKey);
    const defaultPane = compact ? "pane-mobile" : "pane-right";
    let targetId = activePaneByWs[wsKey] ?? defaultPane;
    const apply = (isMobile: boolean) => {
      setWorkspaceDockTree(wsKey, isMobile, (prev) => {
        const existing = findTabPane(prev, tabId);
        if (existing) {
          if (isMobile === compact) targetId = existing.id;
          return setDockActiveTab(prev, existing.id, tabId);
        }
        const destPane = resolveDockTargetPane(prev, preferredPaneId ?? targetId);
        if (isMobile === compact) targetId = destPane;
        return addDockTab(prev, tabId, destPane);
      });
    };
    apply(false);
    apply(true);
    setActivePaneByWs((prev) => ({ ...prev, [wsKey]: targetId }));
  };

  const resetDockLayout = () => {
    const activeTab = activeWindow && !herdrConsoleKey(activeWindow)
      ? windowTabId(activeWindow.id)
      : selection?.kind === "herdr"
        ? herdrTabId(selection.key)
        : null;
    if (compact) {
      let next = defaultMobileDockTree();
      for (const w of workspaceWindows) {
        next = addDockTab(next, windowTabId(w.id), "pane-mobile");
      }
      if (activeTab && findTabPane(next, activeTab)) {
        next = setDockActiveTab(next, "pane-mobile", activeTab);
      } else {
        next = setDockActiveTab(next, "pane-mobile", "code");
      }
      setWorkspaceDockTree(activeWorkspaceKey, true, next);
      setActivePaneId("pane-mobile");
      return;
    }
    let next = defaultDockTree();
    for (const w of workspaceWindows) {
      next = addDockTab(next, windowTabId(w.id), "pane-right");
    }
    if (activeTab && findTabPane(next, activeTab)) {
      const pNode = findTabPane(next, activeTab)!;
      next = setDockActiveTab(next, pNode.id, activeTab);
    }
    setWorkspaceDockTree(activeWorkspaceKey, false, next);
    setActivePaneId("pane-right");
  };

  const mergeDockToSingleView = (preferredPaneId?: string | null) => {
    const merged = mergeAllDockPanes(activeDockTree, preferredPaneId ?? activePaneId);
    setActiveDockTree(merged);
    setActivePaneId(merged.id);
    if (merged.activeTab) {
      const parsed = parseDockTabId(merged.activeTab);
      if (parsed?.kind === "window") {
        setSelection({ kind: "window", windowId: parsed.windowId });
        focus(parsed.windowId);
      } else if (parsed?.kind === "herdr") {
        const bar = parsed.key.indexOf("|");
        if (parsed.key.startsWith("p:") && bar > 2) {
          setSelection({
            kind: "herdr",
            key: parsed.key as `p:${string}|${string}`,
            sessionName: parsed.key.slice(2, bar),
            paneId: parsed.key.slice(bar + 1),
          });
        }
      }
    }
    say({ label: "Single View", detail: `${merged.tabs.length} tabs merged`, dot: "on" });
  };

  const isTerminalWindow = (win: WindowInfo): boolean => {
    if (!isTerminalAppId(win.appId)) return false;
    return parseAgentAppId(win.appId, win.title).kind !== "app";
  };

  const isTabChatEligible = (tabId: string | null | undefined): boolean => {
    if (!tabId) return false;
    const parsed = parseDockTabId(tabId);
    if (!parsed) return false;
    if (parsed.kind === "herdr") return true;
    if (parsed.kind === "window") {
      const win = workspaceWindows.find((w) => w.id === parsed.windowId);
      return Boolean(win && isTerminalWindow(win));
    }
    return false;
  };

  const windowSessionDisplay = useMemo(() => {
    const raw = workspaceWindows.map((win) => {
      const info = parseAgentAppId(win.appId, win.title);
      const tel = info.sessionId ? telemetries[info.sessionId] : undefined;
      const effectiveKind: AgentKind =
        info.kind === "shell" && tel?.detectedAgentKind ? tel.detectedAgentKind : info.kind;
      const persona = AGENT_PERSONAS[effectiveKind];
      const fgCmd = tel?.foregroundCommand?.trim() || null;
      const isPlainShell =
        !fgCmd || /^(?:bash|zsh|sh|fish|dash|tmux|login)$/i.test(fgCmd);
      let baseLabel: string;
      if (info.kind === "app") {
        baseLabel = shortText(win.title || win.appId || "Window", 14);
      } else if (info.kind === "shell" && tel?.detectedAgentKind) {
        baseLabel = persona.shortName;
      } else if (info.kind === "shell" && fgCmd && !isPlainShell) {
        baseLabel = `Shell · ${shortText(fgCmd, 9)}`;
      } else {
        baseLabel = persona.shortName;
      }
      return { win, info, tel, effectiveKind, persona, baseLabel };
    });

    const totals = new Map<string, number>();
    for (const r of raw) totals.set(r.baseLabel, (totals.get(r.baseLabel) ?? 0) + 1);
    const seen = new Map<string, number>();
    const byId = new Map<
      number,
      {
        label: string;
        effectiveKind: AgentKind;
        persona: (typeof AGENT_PERSONAS)[AgentKind];
        sessionId: string | null;
        tel: AgentTelemetry | undefined;
        isTerminal: boolean;
      }
    >();
    for (const r of raw) {
      const count = totals.get(r.baseLabel) ?? 1;
      const idx = (seen.get(r.baseLabel) ?? 0) + 1;
      seen.set(r.baseLabel, idx);
      const label = count > 1 ? `${r.baseLabel} #${idx}` : r.baseLabel;
      byId.set(r.win.id, {
        label,
        effectiveKind: r.effectiveKind,
        persona: r.persona,
        sessionId: r.info.sessionId,
        tel: r.tel,
        isTerminal: isTerminalWindow(r.win),
      });
    }
    return byId;
  }, [workspaceWindows, telemetries]);

  const toggleNativeChatTab = (tabId: string) => {
    if (!isTabChatEligible(tabId)) {
      say({ label: "Terminal Only", detail: "Chat view is only available for terminal & agent sessions", dot: "#f59e0b" });
      return;
    }
    setNativeChatTabs((prev) => {
      const next = !prev[tabId];
      say({
        label: next ? "Native Chat View" : "Terminal CLI View",
        detail: next ? "Attached to running harness" : "Switched back to raw terminal",
        dot: "on",
      });
      return { ...prev, [tabId]: next };
    });
  };

  const openFileFromTranscript = (filePath: string, line?: number) => {
    const clean = filePath.trim();
    if (!clean) return;
    const prefix = activeRepoRoot.endsWith("/") ? activeRepoRoot : `${activeRepoRoot}/`;
    const rel = clean.startsWith(prefix) ? clean.slice(prefix.length) : clean;
    openFileInViewer(activeRepoRoot, rel);
    if (line && line > 0) {
      setJump({ path: rel, line, root: activeRepoRoot, seq: Date.now() });
    }
    if (isCanvasMode) {
      setSelection(null);
      setActiveCanvasCards((prev) => raiseCanvasCardZ(prev, "code"));
      const r = activeCanvasCardsRef.current.code ?? defaultCodeCardRect();
      setActiveCanvasCamera({
        cx: r.x + r.w * 0.5,
        cy: r.y + r.h * 0.5,
        zoom: Number(Math.max(0.25, Math.min(1.0, Math.min((stageBounds.width - 80) / r.w, (stageBounds.height - 120) / r.h))).toFixed(3)),
      });
    } else {
      ensureTabInDock("code", compact ? "pane-mobile" : "pane-left");
    }
  };

  useEffect(() => {
    const validWinIds = new Set(nonHerdrWindows.map((w) => w.id));
    const newlyOpened = nonHerdrWindows.filter((w) => !knownWindowIdsRef.current.has(w.id));
    knownWindowIdsRef.current = validWinIds;

    const assignedUpdates: Record<number, string> = {};
    for (const w of nonHerdrWindows) {
      if (!windowWorkspaces[w.id]) {
        const parsed = parseAgentAppId(w.appId, w.title);
        const explicitSessionWs = parsed.sessionId ? sessionWorkspaces[parsed.sessionId] : undefined;
        const owner = explicitSessionWs
          ? normalizeDir(explicitSessionWs)
          : newlyOpened.some((nw) => nw.id === w.id) && pendingSpawnWorkspaceRef.current
            ? normalizeDir(pendingSpawnWorkspaceRef.current)
            : ownerWorkspaceOfWindow(w);
        assignedUpdates[w.id] = owner;
      }
    }
    if (Object.keys(assignedUpdates).length > 0) {
      setWindowWorkspaces((prev) => ({ ...prev, ...assignedUpdates }));
    }

    const reconcileTree = (prev: DockNode, targetWs: string, isMobile: boolean): DockNode => {
      let next = filterDockTabs(prev, (tabId) => {
        const parsed = parseDockTabId(tabId);
        if (!parsed) return false;
        if (parsed.kind === "code") return true;
        if (parsed.kind === "window") {
          if (!validWinIds.has(parsed.windowId)) return false;
          const win = nonHerdrWindows.find((w) => w.id === parsed.windowId);
          if (!win) return false;
          const winOwner = assignedUpdates[win.id] ?? ownerWorkspaceOfWindow(win);
          return winOwner === targetWs;
        }
        if (parsed.kind === "herdr") {
          if (!herdrState.loaded) return true;
          const bar = parsed.key.indexOf("|");
          if (!parsed.key.startsWith("p:") || bar < 0) return false;
          const sName = parsed.key.slice(2, bar);
          const pId = parsed.key.slice(bar + 1);
          const sess = herdrState.sessions.find((s) => s.name === sName);
          if (!sess) return false;
          if (!sess.running || !sess.snapshot) return true;
          return sess.snapshot.panes.some((pane) => pane.pane_id === pId);
        }
        return false;
      });

      for (const w of nonHerdrWindows) {
        const winOwner = assignedUpdates[w.id] ?? ownerWorkspaceOfWindow(w);
        if (winOwner !== targetWs) continue;
        const tId = windowTabId(w.id);
        if (!findTabPane(next, tId)) {
          const fallbackPane = isMobile ? "pane-mobile" : "pane-right";
          const preferred =
            targetWs === activeWorkspaceKey
              ? (pendingSpawnPaneRef.current ?? activePaneId)
              : fallbackPane;
          const destPane = resolveDockTargetPane(next, preferred);
          next = addDockTab(next, tId, destPane);
        }
      }
      return next;
    };

    const reconcileMap = (
      map: Record<string, DockNode>,
      isMobile: boolean,
    ): Record<string, DockNode> => {
      const wsKeys = new Set<string>([activeWorkspaceKey, ...Object.keys(map)]);
      for (const w of nonHerdrWindows) {
        wsKeys.add(assignedUpdates[w.id] ?? ownerWorkspaceOfWindow(w));
      }
      const nextMap: Record<string, DockNode> = {};
      let changed = false;
      for (const wsKey of wsKeys) {
        const prevTree = map[wsKey] ?? makeBaseDockTree(isMobile);
        const nextTree = reconcileTree(prevTree, wsKey, isMobile);
        nextMap[wsKey] = nextTree;
        if (!map[wsKey] || nextTree !== prevTree) changed = true;
      }
      return changed ? nextMap : map;
    };

    setDockTreesByWs((map) => reconcileMap(map, false));
    setMobileDockTreesByWs((map) => reconcileMap(map, true));
    if (newlyOpened.length > 0) {
      pendingSpawnPaneRef.current = null;
      pendingSpawnWorkspaceRef.current = null;
    }
  }, [
    nonHerdrWindows,
    herdrState.loaded,
    herdrState.sessions,
    activeWorkspaceKey,
    sessionWorkspaces,
    telemetries,
    sessionDirs,
    knownWorkspacePaths,
  ]);

  useEffect(() => {
    for (const { pane } of listDockPanes(activeDockTree).map((pane) => ({ pane }))) {
      if (!pane.activeTab) continue;
      const parsed = parseDockTabId(pane.activeTab);
      if (parsed?.kind !== "herdr") continue;
      if (herdrConsoles.has(parsed.key)) continue;
      const bar = parsed.key.indexOf("|");
      if (!parsed.key.startsWith("p:") || bar < 0) continue;
      const sName = parsed.key.slice(2, bar);
      const pId = parsed.key.slice(bar + 1);
      const resolved = resolveHerdrSelection(herdrState.sessions, sName, pId);
      if (!resolved) continue;
      const last = herdrLaunchTimes.current.get(parsed.key) ?? 0;
      if (Date.now() - last < 4000) continue;
      herdrLaunchTimes.current.set(parsed.key, Date.now());
      spawnHerdrConsole(resolved.session, resolved.pane, resolved.agent, isDark);
    }
  }, [activeDockTree, herdrConsoles, herdrState.sessions, isDark]);

  // Maintain valid bottom drawer window distinct from activeWindow.
  useEffect(() => {
    if (
      bottomWindowId !== null &&
      (!workspaceWindows.some((w) => w.id === bottomWindowId) ||
        activeWindow?.id === bottomWindowId)
    ) {
      setBottomWindowId(null);
    }
  }, [bottomWindowId, workspaceWindows, activeWindow?.id]);

  useEffect(() => {
    if (windows.length > prevWindowCount.current) {
      const newest = windows[windows.length - 1];
      if (newest && !herdrConsoleKey(newest) && newest.parent === null) {
        const parsed = parseAgentAppId(newest.appId, newest.title);
        const explicitWs = parsed.sessionId ? sessionWorkspaces[parsed.sessionId] : undefined;
        const owner = explicitWs
          ? normalizeDir(explicitWs)
          : pendingSpawnWorkspaceRef.current
            ? normalizeDir(pendingSpawnWorkspaceRef.current)
            : ownerWorkspaceOfWindow(newest);
        if (owner === activeWorkspaceKey) {
          setSelection({ kind: "window", windowId: newest.id });
          focus(newest.id);
        }
        setOverlay("none");
      } else if (newest && herdrConsoleKey(newest)) {
        focus(newest.id);
      }
    }
    prevWindowCount.current = windows.length;
  }, [windows, activeWorkspaceKey, sessionWorkspaces]);

  useEffect(() => {
    if (selection?.kind === "window" && !workspaceWindows.some((w) => w.id === selection.windowId)) {
      const fallback = workspaceWindows[workspaceWindows.length - 1];
      setSelection(fallback ? { kind: "window", windowId: fallback.id } : null);
    } else if (selection?.kind === "herdr" && !resolvedHerdr && herdrState.loaded) {
      const fallback = workspaceWindows[workspaceWindows.length - 1];
      setSelection(fallback ? { kind: "window", windowId: fallback.id } : null);
    }
  }, [selection, workspaceWindows, resolvedHerdr, herdrState.loaded]);

  useEffect(() => {
    if (selection?.kind !== "herdr" || !resolvedHerdr) return;
    const existing = herdrConsoles.get(selection.key);
    if (existing) {
      focus(existing.id);
      return;
    }
    const last = herdrLaunchTimes.current.get(selection.key) ?? 0;
    if (Date.now() - last < 4000) return;
    herdrLaunchTimes.current.set(selection.key, Date.now());
    spawnHerdrConsole(resolvedHerdr.session, resolvedHerdr.pane, resolvedHerdr.agent, isDark);
  }, [selection, resolvedHerdr, herdrConsoles, isDark]);

  useEffect(() => {
    let alive = true;
    void discoverWorkspaces().then((list) => {
      if (alive && list.length > 0) setWorkspaces(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const activeManagedIds = useMemo(() => {
    const out: string[] = [];
    for (const w of agentWindows) {
      const parsed = parseAgentAppId(w.appId, w.title);
      if (parsed.sessionId) out.push(parsed.sessionId);
    }
    return out;
  }, [agentWindows]);

  const telemetryRef = useRef(telemetries);
  telemetryRef.current = telemetries;
  const orphansSigRef = useRef("");
  const autoReattachedRef = useRef(false);
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const activeSet = new Set(activeManagedIds);
      const updates: Record<string, AgentTelemetry> = {};
      await Promise.all(
        activeManagedIds.map(async (sid) => {
          updates[sid] = await captureAgentTelemetry(sid, telemetryRef.current[sid]?.hash);
        }),
      );
      const foundOrphans = await listOrphanTmuxSessions(activeSet);
      if (!alive) return;

      // On initial compositor startup, automatically reattach surviving agent tmux sessions
      // that were attached right before restart so running harnesses seamlessly return.
      if (!autoReattachedRef.current) {
        autoReattachedRef.current = true;
        const prevAttached = await loadPreviouslyAttachedSessions();
        const toReattach = foundOrphans.filter((o) => prevAttached.has(o.sessionId));
        if (toReattach.length > 0) {
          for (const orphan of toReattach) {
            reattachTmuxSession(orphan.sessionId, orphan.kind, orphan.cwd, isDarkRef.current);
          }
          setSessionDirs((prev) => {
            const next = { ...prev };
            for (const orphan of toReattach) next[orphan.sessionId] = orphan.cwd;
            return next;
          });
        }
      } else {
        void saveAttachedSessions(activeManagedIds);
      }

      const prevTel = telemetryRef.current;
      const prevKeys = Object.keys(prevTel);
      const nextKeys = Object.keys(updates);
      let telChanged = prevKeys.length !== nextKeys.length;
      if (!telChanged) {
        for (const k of nextKeys) {
          const a = prevTel[k];
          const b = updates[k];
          if (
            !a ||
            !b ||
            a.status !== b.status ||
            a.attentionLine !== b.attentionLine ||
            a.preview !== b.preview ||
            a.cwd !== b.cwd
          ) {
            telChanged = true;
            break;
          }
        }
      }
      if (telChanged) setTelemetries(updates);

      const sig = foundOrphans.map((o) => `${o.sessionId}:${o.cwd}`).join("|");
      if (sig !== orphansSigRef.current) {
        orphansSigRef.current = sig;
        setOrphans(foundOrphans);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1800);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeManagedIds]);

  const activeParsed = activeWindow
    ? parseAgentAppId(activeWindow.appId, activeWindow.title)
    : null;
  const activePersona = resolvedHerdr
    ? AGENT_PERSONAS[herdrAgentKind(resolvedHerdr.agent?.display_agent || resolvedHerdr.agent?.agent)]
    : activeParsed
      ? AGENT_PERSONAS[activeParsed.kind]
      : AGENT_PERSONAS.claude;

  const activeSessionId = resolvedHerdr ? null : activeParsed?.sessionId ?? null;
  const activeTelemetry = activeSessionId ? telemetries[activeSessionId] : undefined;

  const activeCwd = (() => {
    const liveDir =
      resolvedHerdr?.pane.foreground_cwd ||
      resolvedHerdr?.pane.cwd ||
      activeTelemetry?.cwd ||
      (activeSessionId ? sessionDirs[activeSessionId] : undefined);
    if (
      liveDir &&
      resolveOwnerWorkspace(liveDir, knownWorkspacePaths, activeWorkspaceKey) === activeWorkspaceKey
    ) {
      return liveDir;
    }
    return activeWorkspaceKey;
  })();

  const prevStatusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const st = activeTelemetry?.status;
    if (prevStatusRef.current === "working" && (st === "ready" || st === "needs_input")) {
      setManualSeq((s) => s + 1);
    }
    prevStatusRef.current = st;
  }, [activeTelemetry?.status]);

  const viewerSeq =
    manualSeq * 16 +
    (resolvedHerdr ? resolvedHerdr.pane.revision * 2 : 0);

  useEffect(() => {
    let alive = true;
    void inspectRepo(activeCwd).then((snap) => {
      if (alive) setRepoSnap(snap);
    });
    return () => {
      alive = false;
    };
  }, [activeCwd, viewerSeq, repoRev]);

  const watchedGitDir = repoSnap?.gitDir ?? null;
  const watchedCommonDir = repoSnap?.commonDir ?? null;
  useEffect(() => {
    if (!watchedGitDir && !watchedCommonDir) return;
    const stopWatch = watchRepoGitState(watchedGitDir, watchedCommonDir, () => {
      setRepoRev((r) => r + 1);
    });
    const poll = setInterval(() => setRepoRev((r) => r + 1), 12_000);
    return () => {
      stopWatch();
      clearInterval(poll);
    };
  }, [watchedGitDir, watchedCommonDir]);

  const activeRepoSnap = repoSnap?.cwd === activeCwd ? repoSnap : null;
  const activeRepoRoot = activeRepoSnap ? activeRepoSnap.root : activeCwd;
  const activeBranch = activeRepoSnap ? activeRepoSnap.headLabel : null;
  const activeSyncBadge = activeRepoSnap ? formatSyncBadge(activeRepoSnap.ahead, activeRepoSnap.behind) : null;

  useEffect(() => {
    setWorkingSince((prev) => {
      const next: Record<string, number> = {};
      const now = Date.now();
      let changed = false;
      for (const [sid, tel] of Object.entries(telemetries)) {
        if (tel.status === "working") {
          next[sid] = prev[sid] ?? now;
          if (!prev[sid]) changed = true;
        } else if (prev[sid] !== undefined) {
          changed = true;
        }
      }
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });
  }, [telemetries]);

  const hasWorkingAgents = Object.keys(workingSince).length > 0;
  useEffect(() => {
    if (!hasWorkingAgents) return;
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasWorkingAgents]);

  useEffect(() => {
    let alive = true;
    const refreshDiff = () => {
      if (!activeRepoRoot) return;
      void gitDiffStat(activeRepoRoot).then((activeNext) => {
        if (!alive) return;
        setDiffStat((prev) =>
          prev.files === activeNext.files &&
          prev.insertions === activeNext.insertions &&
          prev.deletions === activeNext.deletions
            ? prev
            : activeNext,
        );
      });
    };
    refreshDiff();
    const timer = setInterval(refreshDiff, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeRepoRoot, viewerSeq]);

  const channel = usePageChannel(async (action, args) => {
    const reqRoot = String(args.root ?? "");
    if (!activeRepoRoot || reqRoot !== activeRepoRoot) throw new Error("stale request");
    const relPath = String(args.path ?? "");
    if (action === "list") return listFiles(activeRepoRoot);
    if (action === "file") return readFile(activeRepoRoot, relPath);
    if (action === "original") return originalFile(activeRepoRoot, relPath);
    if (action === "image") return readImage(activeRepoRoot, relPath);
    if (action === "fileStatus") return fileGitState(activeRepoRoot, relPath);
    if (action === "stage") {
      await stageFile(activeRepoRoot, relPath);
      setManualSeq((s) => s + 1);
      say({ label: "Staged", detail: relPath.split("/").pop() ?? relPath, dot: "#10b981" });
      return true;
    }
    if (action === "unstage") {
      await unstageFile(activeRepoRoot, relPath);
      setManualSeq((s) => s + 1);
      say({ label: "Unstaged", detail: relPath.split("/").pop() ?? relPath, dot: "off" });
      return true;
    }
    if (action === "revert") {
      await revertFile(activeRepoRoot, relPath);
      setManualSeq((s) => s + 1);
      say({ label: "Reverted", detail: relPath.split("/").pop() ?? relPath, dot: "#f59e0b" });
      return true;
    }
    throw new Error(`unknown request ${action}`);
  });

  const openFileInViewer = (root: string, path: string) => {
    setChosenFiles((prev) => ({ ...prev, [root]: path }));
    setRecentFiles((prev) => ({
      ...prev,
      [root]: [path, ...(prev[root] ?? []).filter((p2) => p2 !== path)].slice(0, 30),
    }));
  };

  const finderProjects = useMemo<FinderProject[]>(() => {
    const out: FinderProject[] = [];
    for (const s of herdrState.sessions) {
      for (const pane of s.snapshot?.panes ?? []) {
        const ag = s.snapshot!.agents.find((a) => a.pane_id === pane.pane_id);
        out.push({
          key: paneKey(s.name, pane.pane_id),
          title: `${paneName(pane, ag)} · ${s.name}`,
          directory: pane.foreground_cwd || pane.cwd || "",
          status: pane.agent_status,
        });
      }
    }
    for (const w of nonHerdrWindows) {
      const parsed = parseAgentAppId(w.appId, w.title);
      const pers = AGENT_PERSONAS[parsed.kind];
      const tel = parsed.sessionId ? telemetries[parsed.sessionId] : undefined;
      out.push({
        key: `win:${w.id}`,
        title: parsed.kind !== "app" ? `${pers.name} · window` : (w.title || w.appId),
        directory: tel?.cwd || (parsed.sessionId ? sessionDirs[parsed.sessionId] : "") || "",
        status: tel?.status === "needs_input" ? "blocked" : tel?.status === "working" ? "working" : "done",
      });
    }
    return out;
  }, [herdrState.sessions, nonHerdrWindows, telemetries, sessionDirs]);

  const openFinder = (mode: FinderMode) => {
    setOverlay("none");
    setPaletteOpen(false);
    setBroadcastOpen(false);
    setAddWorkspaceOpen(false);
    setContextMenu(null);
    setFinder((cur) =>
      cur && cur.mode === mode ? null : { mode, opened: Date.now() },
    );
  };

  const handleFinderGo = (target: FinderTarget) => {
    setFinder(null);
    if ("pane" in target) {
      if (target.pane.startsWith("win:")) {
        const id = Number(target.pane.slice(4));
        const win = nonHerdrWindows.find((w) => w.id === id);
        const owner = win ? ownerWorkspaceOfWindow(win) : activeWorkspaceKey;
        if (owner !== activeWorkspaceKey) setWorkspacePath(owner);
        setSelection({ kind: "window", windowId: id });
        ensureTabInDock(windowTabId(id), undefined, owner);
        focus(id);
      } else if (target.pane.startsWith("p:")) {
        const [sName, pId] = target.pane.slice(2).split("|");
        if (sName && pId) {
          const key = target.pane as `p:${string}|${string}`;
          const resolved = resolveHerdrSelection(herdrState.sessions, sName, pId);
          const owner = resolved ? ownerWorkspaceOfHerdr(resolved.pane) : activeWorkspaceKey;
          if (owner !== activeWorkspaceKey) setWorkspacePath(owner);
          setSelection({ kind: "herdr", key, sessionName: sName, paneId: pId });
          ensureTabInDock(herdrTabId(key), undefined, owner);
        }
      }
      return;
    }
    if ("directory" in target) {
      void addWorkspace(target.directory, false);
      return;
    }
    openFileInViewer(activeRepoRoot, target.path);
    setJump({ ...target, root: activeRepoRoot, seq: Date.now() });
    ensureTabInDock("code", compact ? "pane-mobile" : "pane-left");
  };

  const inboxItems = useMemo<InboxItem[]>(() => {
    const items: InboxItem[] = [];
    for (const w of agentWindows) {
      const parsed = parseAgentAppId(w.appId, w.title);
      if (!parsed.sessionId) continue;
      const tel = telemetries[parsed.sessionId];
      if (tel?.status === "needs_input") {
        const pers = AGENT_PERSONAS[parsed.kind];
        const owner = ownerWorkspaceOfWindow(w);
        items.push({
          id: `ag:${parsed.sessionId}`,
          title: `${pers.name} awaiting input`,
          detail: tel.attentionLine || tel.preview,
          tone: "blocked",
          sessionId: parsed.sessionId,
          onJump: () => {
            if (owner !== activeWorkspaceKey) setWorkspacePath(owner);
            setSelection({ kind: "window", windowId: w.id });
            ensureTabInDock(windowTabId(w.id), undefined, owner);
            focus(w.id);
            setOverlay("none");
          },
        });
      }
    }
    for (const s of herdrState.sessions) {
      const snap = s.snapshot;
      if (!snap) continue;
      for (const pane of snap.panes) {
        if (pane.agent_status === "blocked" || pane.agent_status === "done") {
          const agent = snap.agents.find((a) => a.pane_id === pane.pane_id);
          const ws = snap.workspaces.find((w) => w.workspace_id === pane.workspace_id);
          const key = paneKey(s.name, pane.pane_id);
          const owner = ownerWorkspaceOfHerdr(pane);
          items.push({
            id: key,
            title: `${paneName(pane, agent)} ${pane.agent_status === "blocked" ? "needs you" : "finished"}`,
            detail: `${s.name} · ${ws?.label ?? pane.workspace_id}`,
            tone: pane.agent_status === "blocked" ? "blocked" : "done",
            onJump: () => {
              if (owner !== activeWorkspaceKey) setWorkspacePath(owner);
              setSelection({ kind: "herdr", key, sessionName: s.name, paneId: pane.pane_id });
              ensureTabInDock(herdrTabId(key), undefined, owner);
              setOverlay("none");
            },
          });
        }
      }
    }
    return items;
  }, [agentWindows, telemetries, herdrState.sessions, activeWorkspaceKey, sessionWorkspaces, windowWorkspaces, knownWorkspacePaths]);

  const urgentCount = inboxItems.filter((i) => i.tone === "blocked").length;

  const backgroundUrgent = useMemo(() => {
    for (const item of inboxItems) {
      if (item.tone !== "blocked") continue;
      if (item.sessionId && item.sessionId === activeSessionId) continue;
      if (!item.sessionId && selection?.kind === "herdr" && item.id === selection.key) continue;
      const dismissKey = `${item.id}:${item.detail}`;
      if (dismissedApprovals[dismissKey]) continue;
      return { item, dismissKey };
    }
    return null;
  }, [inboxItems, activeSessionId, selection, dismissedApprovals]);

  const broadcastTargets = useMemo<BroadcastTarget[]>(() => {
    const out: BroadcastTarget[] = [];
    for (const w of agentWindows) {
      const parsed = parseAgentAppId(w.appId, w.title);
      if (!parsed.sessionId) continue;
      const pers = AGENT_PERSONAS[parsed.kind];
      const tel = telemetries[parsed.sessionId];
      out.push({
        id: `ag:${parsed.sessionId}`,
        label: pers.name,
        detail: compactPath(tel?.cwd || sessionDirs[parsed.sessionId] || activeCwd),
        icon: PERSONA_ICONS[parsed.kind],
        accent: pers.accent,
        kind: "agent",
        sessionId: parsed.sessionId,
      });
    }
    for (const s of herdrState.sessions) {
      if (!s.running || !s.snapshot) continue;
      for (const pane of s.snapshot.panes) {
        const ag = s.snapshot.agents.find((a) => a.pane_id === pane.pane_id);
        const kind = herdrAgentKind(ag?.display_agent || ag?.agent);
        const pers = AGENT_PERSONAS[kind];
        out.push({
          id: `herdr:${s.name}:${pane.pane_id}`,
          label: `${formatHerdrPaneTitle(pane, ag)} (${s.name})`,
          detail: compactPath(pane.foreground_cwd || pane.cwd || ""),
          icon: PERSONA_ICONS[kind],
          accent: pers.accent,
          kind: "herdr",
          herdrSession: s,
          herdrPaneId: pane.pane_id,
        });
      }
    }
    return out;
  }, [agentWindows, telemetries, sessionDirs, activeCwd, herdrState.sessions]);

  const handleBroadcastSend = async (selected: readonly BroadcastTarget[], text: string) => {
    await Promise.all(
      selected.map(async (t) => {
        if (t.kind === "agent" && t.sessionId) {
          await sendAgentPrompt(t.sessionId, text);
        } else if (t.kind === "herdr" && t.herdrSession && t.herdrPaneId) {
          await sendToPane(t.herdrSession, t.herdrPaneId, text, true);
        }
      }),
    );
    say({
      label: "Broadcast Sent",
      detail: `Delivered to ${selected.length} ${selected.length === 1 ? "target" : "targets"}`,
      dot: "on",
    });
  };

  const launchTrackedAgent = (kind: AgentKind, cwd: string, targetPaneId?: string | null) => {
    const ownerWs = normalizeDir(cwd || activeWorkspaceKey);
    if (targetPaneId !== undefined) pendingSpawnPaneRef.current = targetPaneId;
    pendingSpawnWorkspaceRef.current = ownerWs;
    const meta = spawnAgent(kind, ownerWs, isDark);
    setSessionDirs((prev) => ({ ...prev, [meta.sessionId]: meta.cwd }));
    setSessionWorkspaces((prev) => ({ ...prev, [meta.sessionId]: ownerWs }));
    return meta;
  };

  const handleLaunchAgent = (kind: AgentKind, cwd: string) => {
    const meta = launchTrackedAgent(kind, cwd);
    const ownerWs = normalizeDir(meta.cwd);
    if (ownerWs !== activeWorkspaceKey) {
      switchWorkspace(ownerWs);
    }
    setOverlay("none");
    setFinder(null);
    say({ label: `Launched ${AGENT_PERSONAS[kind].shortName}`, detail: compactPath(meta.cwd), dot: AGENT_PERSONAS[kind].accent });
  };

  const handleCloseWindow = (windowId: number) => {
    const win = windows.find((w) => w.id === windowId);
    const parsed = win ? parseAgentAppId(win.appId, win.title) : null;
    if (parsed?.sessionId) {
      void killAgentSession(parsed.sessionId);
    }
    close(windowId);
  };

  const showStartupStudio = overlay === "none" && windows.length === 0 && !resolvedHerdr;
  const activeOverlay: OverlayKind = overlay;
  const modalCoveringStage =
    activeOverlay !== "none" ||
    finder !== null ||
    paletteOpen ||
    broadcastOpen ||
    addWorkspaceOpen ||
    contextMenu !== null;

  const foldUnfolded = !compact && output.width < 1040;
  const headerH = compact ? 44 : portrait ? 42 : density === "compact" ? 38 : 42;
  const statusBarH = compact || shortHeight ? 0 : density === "compact" ? 24 : 26;
  const bottomChromeH = statusBarH;
  const stageTop = headerH;
  const stageH = Math.max(200, output.height - headerH - bottomChromeH);

  const mainX = 0;
  const mainW = output.width;

  const isCanvasMode = viewMode === "canvas" && !showStartupStudio;
  const showBottomDrawer = !isCanvasMode && !compact && !shortHeight && bottomDrawerOpen && !showStartupStudio;
  const stageBounds = { x: mainX, y: stageTop, width: mainW, height: stageH };
  const drawerSplit = showBottomDrawer
    ? computeSplitRects(
        stageBounds,
        "vertical",
        1 - clampDrawerShare(bottomDragShare ?? bottomDrawerShare),
        { minFirst: 200, minSecond: 120 },
      )
    : null;
  const topStageRect = drawerSplit ? drawerSplit.first : stageBounds;
  const bottomDrawerRect = drawerSplit ? drawerSplit.second : null;

  const useDesktopDock = !isCanvasMode && !showStartupStudio;

  // Workspace-scoped Infinite Spatial Canvas state & auto-placement
  const activeCanvasCamera: CanvasCamera = canvasCamerasByWs[activeWorkspaceKey] ?? { cx: 0, cy: 0, zoom: 0.88 };
  const activeCanvasCards: Record<string, CanvasCardRect> = canvasCardsByWs[activeWorkspaceKey] ?? {
    code: defaultCodeCardRect(),
  };
  const canvasHerdrItems = useMemo<CanvasHerdrCardItem[]>(() => {
    const out: CanvasHerdrCardItem[] = [];
    for (const s of herdrState.sessions) {
      if (!s.running || !s.snapshot) continue;
      for (const pane of s.snapshot.panes) {
        if (ownerWorkspaceOfHerdr(pane) !== activeWorkspaceKey) continue;
        const key = paneKey(s.name, pane.pane_id);
        const attachedWin = herdrConsoles.get(key) ?? null;
        const openedInDock = findTabPane(activeDockTree, herdrTabId(key)) !== null;
        if (!attachedWin && !openedInDock) continue;
        const ag = s.snapshot.agents.find((a) => a.pane_id === pane.pane_id);
        out.push({
          key,
          session: s,
          paneId: pane.pane_id,
          title: formatHerdrPaneTitle(pane, ag),
          kind: herdrAgentKind(ag?.display_agent || ag?.agent),
          cwd: pane.foreground_cwd || pane.cwd || activeRepoRoot,
          status: pane.agent_status,
          window: attachedWin,
          hasAgent: Boolean(ag),
        });
      }
    }
    return out;
  }, [herdrState.sessions, activeWorkspaceKey, activeRepoRoot, herdrConsoles, activeDockTree, knownWorkspacePaths]);

  const liveCanvasCardIds = useMemo(() => {
    const ids: string[] = ["code"];
    for (const w of workspaceWindows) ids.push(windowTabId(w.id));
    for (const h of canvasHerdrItems) ids.push(herdrTabId(h.key));
    return ids;
  }, [workspaceWindows, canvasHerdrItems]);

  const canvasWindowMetaById = useMemo(() => {
    const map = new Map<number, CanvasWindowMeta>();
    for (const [id, disp] of windowSessionDisplay.entries()) {
      map.set(id, {
        label: disp.label,
        kind: disp.persona.id,
        accent: disp.persona.accent,
        sessionId: disp.sessionId,
      });
    }
    return map;
  }, [windowSessionDisplay]);

  const setActiveCanvasCamera = (
    next: CanvasCamera | ((prev: CanvasCamera) => CanvasCamera),
  ) => {
    setCanvasCamerasByWs((prev) => {
      const cur = prev[activeWorkspaceKey] ?? { cx: 0, cy: 0, zoom: 0.88 };
      const resolved = typeof next === "function" ? next(cur) : next;
      if (resolved === cur || (prev[activeWorkspaceKey] && resolved.cx === cur.cx && resolved.cy === cur.cy && resolved.zoom === cur.zoom)) {
        return prev;
      }
      return { ...prev, [activeWorkspaceKey]: resolved };
    });
  };

  const setActiveCanvasCards = (
    next: Record<string, CanvasCardRect> | ((prev: Record<string, CanvasCardRect>) => Record<string, CanvasCardRect>),
  ) => {
    setCanvasCardsByWs((prev) => {
      const cur = prev[activeWorkspaceKey] ?? { code: defaultCodeCardRect() };
      const resolved = typeof next === "function" ? next(cur) : next;
      if (resolved === cur && prev[activeWorkspaceKey]) return prev;
      return { ...prev, [activeWorkspaceKey]: resolved };
    });
  };

  const canvasCameraRef = useRef(activeCanvasCamera);
  canvasCameraRef.current = activeCanvasCamera;
  const activeCanvasCardsRef = useRef(activeCanvasCards);
  activeCanvasCardsRef.current = activeCanvasCards;
  const prevCanvasViewportRef = useRef<{ w: number; h: number } | null>(null);

  // Sync live workspace windows & herdr panes onto Canvas mode only when Canvas mode is active
  useEffect(() => {
    if (!isCanvasMode) return;
    const wantedSet = new Set(liveCanvasCardIds);
    setCanvasCardsByWs((prev) => {
      const cur = prev[activeWorkspaceKey];
      if (!cur) {
        return { ...prev, [activeWorkspaceKey]: computeTidyCanvasLayout(liveCanvasCardIds) };
      }
      let changed = false;
      const next: Record<string, CanvasCardRect> = {};
      for (const [k, v] of Object.entries(cur)) {
        if (wantedSet.has(k)) next[k] = v;
        else changed = true;
      }
      for (const id of liveCanvasCardIds) {
        if (!next[id]) {
          if (id.startsWith("win:") && pendingCanvasSpawnPosRef.current) {
            const spot = pendingCanvasSpawnPosRef.current;
            pendingCanvasSpawnPosRef.current = null;
            let maxZ = 1;
            for (const r of Object.values(next)) if (r.z > maxZ) maxZ = r.z;
            next[id] = { x: Math.round(spot.x - 290), y: Math.round(spot.y - 220), w: 580, h: 440, z: maxZ + 1 };
          } else {
            next[id] = placeNewCanvasCard(id, next, canvasCameraRef.current);
          }
          changed = true;
        }
      }
      if (!changed) return prev;
      return { ...prev, [activeWorkspaceKey]: next };
    });
  }, [isCanvasMode, activeWorkspaceKey, liveCanvasCardIds]);

  // Smoothly auto-refit Canvas camera when viewport size changes significantly (e.g. desktop <-> fold <-> phone)
  useEffect(() => {
    if (!isCanvasMode) return;
    const prev = prevCanvasViewportRef.current;
    prevCanvasViewportRef.current = { w: stageBounds.width, h: stageBounds.height };
    const hasSavedCam = Boolean(canvasCamerasByWs[activeWorkspaceKey]);
    const resized =
      prev !== null &&
      (Math.abs(stageBounds.width - prev.w) > 60 || Math.abs(stageBounds.height - prev.h) > 60);
    if (!hasSavedCam || resized) {
      const curMap = canvasCardsByWs[activeWorkspaceKey] ?? computeTidyCanvasLayout(liveCanvasCardIds);
      const rects = liveCanvasCardIds.map((id) => curMap[id] ?? defaultCodeCardRect());
      setActiveCanvasCamera(computeFitCamera(rects, stageBounds.width, stageBounds.height));
    }
  }, [isCanvasMode, activeWorkspaceKey, stageBounds.width, stageBounds.height]);

  const activeCanvasCardId =
    selection?.kind === "window"
      ? windowTabId(selection.windowId)
      : selection?.kind === "herdr"
        ? herdrTabId(selection.key)
        : "code";
  const canvasCodeCard = activeCanvasCards.code ?? defaultCodeCardRect();
  const activeChosenFile = chosenFiles[activeRepoRoot] ?? null;
  const activeJump = jump && jump.root === activeRepoRoot ? jump : null;
  const webViewerProps = useMemo(
    () => ({
      root: activeRepoRoot,
      title: activeRepoRoot.split("/").pop() ?? "",
      seq: viewerSeq,
      path: activeChosenFile,
      jump: activeJump,
      treeOpen,
      dark: isDark,
      themePreset,
      reply: channel.reply,
    }),
    [activeRepoRoot, viewerSeq, activeChosenFile, activeJump, treeOpen, isDark, themePreset, channel.reply],
  );

  const toggleViewMode = (target?: ViewMode) => {
    const next: ViewMode = target ?? (viewMode === "canvas" ? "dock" : "canvas");
    if (next === viewMode) return;
    if (next === "canvas") {
      setOverlay("none");
      const existing = canvasCardsByWs[activeWorkspaceKey];
      if (!existing) {
        const laid = computeTidyCanvasLayout(liveCanvasCardIds);
        setCanvasCardsByWs((prev) => ({ ...prev, [activeWorkspaceKey]: laid }));
        setCanvasCamerasByWs((prev) => ({
          ...prev,
          [activeWorkspaceKey]: computeFitCamera(Object.values(laid), stageBounds.width, stageBounds.height),
        }));
      } else if (!canvasCamerasByWs[activeWorkspaceKey]) {
        const rects = liveCanvasCardIds.map((id) => existing[id] ?? defaultCodeCardRect());
        setCanvasCamerasByWs((prev) => ({
          ...prev,
          [activeWorkspaceKey]: computeFitCamera(rects, stageBounds.width, stageBounds.height),
        }));
      }
    }
    setViewMode(next);
  };
  const dockTabBarH = compact ? 38 : foldUnfolded || portrait ? 36 : 30;
  const dockDividerHit = compact ? 22 : foldUnfolded || portrait ? 18 : 9;
  const drawerDividerHit = compact ? 22 : foldUnfolded || portrait ? 18 : 11;
  const dockMinPane = compact ? 140 : 160;
  const liveDockTree = useMemo(
    () =>
      liveDockSplit
        ? setDockSplitRatio(activeDockTree, liveDockSplit.id, liveDockSplit.ratio)
        : activeDockTree,
    [activeDockTree, liveDockSplit],
  );
  const dockLayout = useMemo(
    () =>
      useDesktopDock
        ? layoutDockTree(liveDockTree, topStageRect, { minPaneSize: dockMinPane, dividerSize: 1 })
        : null,
    [
      useDesktopDock,
      liveDockTree,
      dockMinPane,
      topStageRect.x,
      topStageRect.y,
      topStageRect.width,
      topStageRect.height,
    ],
  );

  const dockCodePane = useMemo(
    () => dockLayout?.panes.find((lp) => lp.pane.activeTab === "code") ?? null,
    [dockLayout],
  );

  const dockMountedWindowIds = useMemo(() => {
    const ids = new Set<number>();
    if (!dockLayout) return ids;
    for (const { pane } of dockLayout.panes) {
      if (!pane.activeTab) continue;
      const parsed = parseDockTabId(pane.activeTab);
      if (parsed?.kind === "window") ids.add(parsed.windowId);
      else if (parsed?.kind === "herdr") {
        const hw = herdrConsoles.get(parsed.key);
        if (hw) ids.add(hw.id);
      }
    }
    return ids;
  }, [dockLayout, herdrConsoles]);

  const dockDrawerWindows = useMemo(
    () => workspaceWindows.filter((w) => !dockMountedWindowIds.has(w.id)),
    [workspaceWindows, dockMountedWindowIds],
  );
  const effectiveDrawerWindows = dockDrawerWindows;
  const effectiveBottomWindow = useMemo(() => {
    if (compact || !bottomDrawerOpen) return null;
    if (bottomWindowId !== null) {
      const found = effectiveDrawerWindows.find((w) => w.id === bottomWindowId);
      if (found) return found;
    }
    return effectiveDrawerWindows[0] ?? null;
  }, [compact, bottomDrawerOpen, bottomWindowId, effectiveDrawerWindows]);
  const effectiveDrawerTabs = useMemo<LeftTabOption[]>(
    () =>
      effectiveDrawerWindows.map((w) => {
        const parsed = parseAgentAppId(w.appId, w.title);
        const pers = AGENT_PERSONAS[parsed.kind];
        return {
          id: w.id,
          icon: PERSONA_ICONS[parsed.kind],
          accent: pers.accent,
          label: parsed.kind !== "app" ? pers.shortName : shortText(w.title || w.appId || "Window", 14),
        };
      }),
    [effectiveDrawerWindows],
  );

  const drawerBarH = 28;
  const canMountBottomWindow =
    showBottomDrawer &&
    bottomDrawerRect !== null &&
    effectiveBottomWindow !== null &&
    bottomDrawerRect.height > drawerBarH + 40;

  const activeTransition = bottomDragShare === null ? paneSpring : undefined;

  const activeStatusCol = resolvedHerdr
    ? statusColor(resolvedHerdr.pane.agent_status)
    : activeTelemetry
      ? statusColor(activeTelemetry.status)
      : "#10b981";

  const activeStatusText = resolvedHerdr
    ? statusLabel(
        resolvedHerdr.pane.agent_status === "working"
          ? "working"
          : resolvedHerdr.pane.agent_status === "blocked"
            ? "needs_input"
            : "ready",
      )
    : activeTelemetry
      ? statusLabel(activeTelemetry.status)
      : "Live";

  const stepSelection = (delta: number) => {
    const items: WorkbenchSelection[] = [];
    for (const s of herdrState.sessions) {
      if (!s.running || !s.snapshot) continue;
      for (const pane of s.snapshot.panes) {
        if (ownerWorkspaceOfHerdr(pane) !== activeWorkspaceKey) continue;
        items.push({ kind: "herdr", key: paneKey(s.name, pane.pane_id), sessionName: s.name, paneId: pane.pane_id });
      }
    }
    for (const w of workspaceWindows) {
      items.push({ kind: "window", windowId: w.id });
    }
    if (items.length === 0) return;
    const idx = items.findIndex((item) =>
      selection?.kind === "herdr" && item.kind === "herdr"
        ? item.key === selection.key
        : selection?.kind === "window" && item.kind === "window"
          ? item.windowId === selection.windowId
          : activeWindow?.id !== undefined && item.kind === "window" && item.windowId === activeWindow.id,
    );
    const next = items[(idx + delta + items.length) % items.length]!;
    setSelection(next);
    if (next.kind === "window") focus(next.windowId);
  };

  const switchWorkspace = (dir: string) => {
    const home = homedir();
    const target = expandWorkspacePath(dir, home);
    if (!target || target === activeWorkspaceKey) return;

    setSelectionByWs((prev) => ({ ...prev, [activeWorkspaceKey]: selection }));
    setWorkspacePath(target);
    setRecentWorkspaces((prev) => [
      target,
      ...prev.filter((p) => expandWorkspacePath(p, home) !== target),
    ].slice(0, 16));
    setWorkspaces((prev) => {
      if (prev.some((w) => normalizeDir(w.path) === target)) return prev;
      const label = target === home ? "~ Home" : (target.split("/").filter(Boolean).pop() || target);
      return [{ path: target, label }, ...prev];
    });

    const targetWinList = nonHerdrWindows.filter((w) => ownerWorkspaceOfWindow(w) === target);
    const saved = selectionByWs[target] ?? null;
    if (saved?.kind === "window" && targetWinList.some((w) => w.id === saved.windowId)) {
      setSelection(saved);
      ensureTabInDock(windowTabId(saved.windowId), undefined, target);
      focus(saved.windowId);
      say({ label: "Workspace", detail: compactPath(target), dot: "on" });
      return;
    }
    if (saved?.kind === "herdr" && resolveHerdrSelection(herdrState.sessions, saved.sessionName, saved.paneId)) {
      setSelection(saved);
      ensureTabInDock(herdrTabId(saved.key), undefined, target);
      say({ label: "Workspace", detail: compactPath(target), dot: "on" });
      return;
    }

    const targetTree = (compact ? mobileDockTreesByWs : dockTreesByWs)[target];
    if (targetTree) {
      const targetPane =
        findDockPane(targetTree, activePaneByWs[target] ?? (compact ? "pane-mobile" : "pane-right")) ??
        listDockPanes(targetTree).find((pane) => pane.activeTab && pane.activeTab !== "code");
      const tab = targetPane?.activeTab ? parseDockTabId(targetPane.activeTab) : null;
      if (tab?.kind === "window" && targetWinList.some((w) => w.id === tab.windowId)) {
        setSelection({ kind: "window", windowId: tab.windowId });
        focus(tab.windowId);
        say({ label: "Workspace", detail: compactPath(target), dot: "on" });
        return;
      }
      if (tab?.kind === "herdr") {
        const bar = tab.key.indexOf("|");
        if (tab.key.startsWith("p:") && bar > 2) {
          setSelection({
            kind: "herdr",
            key: tab.key as `p:${string}|${string}`,
            sessionName: tab.key.slice(2, bar),
            paneId: tab.key.slice(bar + 1),
          });
          say({ label: "Workspace", detail: compactPath(target), dot: "on" });
          return;
        }
      }
    }

    if (targetWinList.length > 0) {
      const firstWin = targetWinList[targetWinList.length - 1]!;
      setSelection({ kind: "window", windowId: firstWin.id });
      ensureTabInDock(windowTabId(firstWin.id), undefined, target);
      focus(firstWin.id);
    } else {
      setSelection(null);
      ensureTabInDock("code", compact ? "pane-mobile" : "pane-left", target);
    }
    say({ label: "Workspace", detail: compactPath(target), dot: "on" });
  };

  const addWorkspace = async (rawPath: string, createIfMissing = false): Promise<void> => {
    const home = homedir();
    const target = expandWorkspacePath(rawPath, home);
    if (!target) return;
    try {
      const info = await stat(target);
      if (!info.isDirectory()) {
        say({ label: "Not a directory", detail: compactPath(target), dot: "#ef4444" });
        return;
      }
    } catch {
      if (!createIfMissing) {
        say({ label: "Folder not found", detail: compactPath(target), dot: "#ef4444" });
        return;
      }
      try {
        await mkdir(target, { recursive: true });
      } catch (err) {
        say({
          label: "Could not create folder",
          detail: err instanceof Error ? err.message : compactPath(target),
          dot: "#ef4444",
        });
        return;
      }
    }

    setSavedWorkspaces((prev) => [
      target,
      ...prev.filter((p) => expandWorkspacePath(p, home) !== target),
    ]);
    setRecentWorkspaces((prev) => [
      target,
      ...prev.filter((p) => expandWorkspacePath(p, home) !== target),
    ].slice(0, 16));
    setWorkspaces((prev) => {
      if (prev.some((w) => normalizeDir(w.path) === target)) return prev;
      const label = target === home ? "~ Home" : (target.split("/").filter(Boolean).pop() || target);
      return [{ path: target, label }, ...prev];
    });
    if (target !== activeWorkspaceKey) {
      switchWorkspace(target);
    } else {
      say({ label: "Workspace Added", detail: compactPath(target), dot: "on" });
    }
  };

  const removeSavedWorkspace = (rawPath: string) => {
    const home = homedir();
    const target = expandWorkspacePath(rawPath, home);
    setSavedWorkspaces((prev) => prev.filter((p) => expandWorkspacePath(p, home) !== target));
    setRecentWorkspaces((prev) => prev.filter((p) => expandWorkspacePath(p, home) !== target));
    if (target === activeWorkspaceKey) {
      const fallback = mergedWorkspaces.find((w) => normalizeDir(w.path) !== target);
      if (fallback) switchWorkspace(fallback.path);
    }
    say({ label: "Workspace Removed", detail: compactPath(target), dot: "off" });
  };

  const handleBranchPick = (branchName: string, worktreePath: string | null) => {
    if (worktreePath && worktreePath !== activeRepoRoot) {
      switchWorkspace(worktreePath);
      return;
    }
    if (branchName === activeRepoSnap?.branch) return;
    void checkoutBranch(activeRepoRoot, branchName).then((res) => {
      if (res.ok) {
        setRepoRev((r) => r + 1);
        setManualSeq((s) => s + 1);
        say({ label: "Branch", detail: branchName, dot: "#10b981" });
      } else {
        say({ label: "Checkout failed", detail: res.error ?? branchName, dot: "#ef4444" });
      }
    });
  };

  const openBranchMenu = (x: number, y: number) => {
    setFinder(null);
    setPaletteOpen(false);
    const snap = activeRepoSnap ?? repoSnap;
    if (!snap || !snap.isRepo) {
      say({ label: "Git", detail: "Not a Git repository", dot: "#64748b" });
      return;
    }

    const items: (MenuItem | "separator")[] = [];
    for (const b of snap.branches.slice(0, 14)) {
      const inOtherWorktree = b.worktreePath !== null && b.worktreePath !== snap.root;
      const sync = formatSyncBadge(b.ahead, b.behind);
      items.push({
        label: shortText(b.name, 24),
        detail: inOtherWorktree ? "worktree" : (sync ?? undefined),
        icon: icons.branch,
        checked: b.isCurrent,
        onSelect: () => handleBranchPick(b.name, b.worktreePath),
      });
    }

    const detachedWorktrees = snap.worktrees.filter((wt) => !wt.bare && wt.detached && !wt.isCurrent);
    if (detachedWorktrees.length > 0) {
      if (items.length > 0) items.push("separator");
      for (const wt of detachedWorktrees.slice(0, 6)) {
        items.push({
          label: shortText(formatLinkedWorktreeLabel(snap.repoName, wt.name), 22),
          detail: wt.shortHead ? `@${wt.shortHead}` : "detached",
          icon: icons.branch,
          onSelect: () => switchWorkspace(wt.path),
        });
      }
    }

    if (items.length > 0) items.push("separator");
    items.push({
      label: "Refresh Git State",
      icon: icons.branch,
      onSelect: () => setRepoRev((r) => r + 1),
    });

    setContextMenu({
      x,
      y,
      width: compact ? Math.min(288, output.width - 20) : 292,
      title: "Branches",
      items,
    });
  };

  const openWorktreeMenu = (x: number, y: number) => {
    setFinder(null);
    setPaletteOpen(false);
    const snap = activeRepoSnap ?? repoSnap;
    if (!snap || !snap.isRepo) return;

    const repoWorktrees = snap.worktrees.filter((wt) => !wt.bare);
    const items: (MenuItem | "separator")[] = repoWorktrees.slice(0, 12).map((wt) => {
      const wtLabel = wt.isMain
        ? "main"
        : formatLinkedWorktreeLabel(snap.repoName, wt.name);
      const wtDetail = wt.branch ?? (wt.shortHead ? `@${wt.shortHead}` : "detached");
      return {
        label: shortText(wtLabel, 22),
        detail: shortText(wtDetail, 20),
        icon: icons.worktree,
        checked: wt.isCurrent,
        onSelect: () => switchWorkspace(wt.path),
      };
    });

    if (items.length > 0) items.push("separator");
    items.push({
      label: "Refresh Worktrees",
      icon: icons.worktree,
      onSelect: () => setRepoRev((r) => r + 1),
    });

    setContextMenu({
      x,
      y,
      width: compact ? Math.min(288, output.width - 20) : 292,
      title: "Worktrees",
      items,
    });
  };

  const openWorkspaceMenu = (x: number, y: number) => {
    setFinder(null);
    setPaletteOpen(false);
    const items: (MenuItem | "separator")[] = [];

    const tabCounts = new Map<string, number>();
    for (const w of nonHerdrWindows) {
      const ws = ownerWorkspaceOfWindow(w);
      tabCounts.set(ws, (tabCounts.get(ws) ?? 0) + 1);
    }

    const snap = activeRepoSnap;
    const wtPaths = new Set<string>(
      snap?.isRepo ? snap.worktrees.filter((wt) => !wt.bare).map((wt) => wt.path) : [],
    );
    const wsItems = buildWorkspaceMenuItems({
      activeWorkspace: activeWorkspaceKey,
      activeMainRoot: snap?.isRepo ? snap.mainRoot : null,
      activeRepoWorktreePaths: wtPaths,
      discovered: workspaces,
      recentWorkspaces,
      savedWorkspaces,
      tabCounts,
      homeDir: homedir(),
    });

    for (const ws of wsItems) {
      items.push({
        label: shortText(ws.label, 24),
        detail: ws.detail,
        icon: icons.code,
        checked: ws.checked,
        onSelect: () => switchWorkspace(ws.path),
      });
    }

    const activeSavedItem = wsItems.find((w) => w.checked && w.saved);

    items.push(
      "separator",
      {
        label: "Add Workspace…",
        icon: icons.plus,
        onSelect: () => {
          setFinder(null);
          setPaletteOpen(false);
          setOverlay("none");
          setAddWorkspaceOpen(true);
        },
      },
      {
        label: "Browse Directories…",
        keys: compact ? undefined : "Super+Shift+T",
        icon: icons.search,
        onSelect: () => openFinder("workspace"),
      },
      ...(activeSavedItem
        ? [
            {
              label: `Remove "${shortText(activeSavedItem.label, 16)}"`,
              icon: icons.close,
              onSelect: () => removeSavedWorkspace(activeSavedItem.path),
            } as MenuItem,
          ]
        : []),
      {
        label: "New Session…",
        keys: compact ? undefined : "Super+Space",
        icon: icons.apps,
        onSelect: () => {
          setFinder(null);
          setOverlay("studio");
        },
      },
    );

    setContextMenu({
      x,
      y,
      width: compact ? Math.min(280, output.width - 20) : 276,
      title: "Workspaces",
      items,
    });
  };

  const openThemeMenu = (x: number, y: number) => {
    setFinder(null);
    setPaletteOpen(false);
    setContextMenu({
      x,
      y,
      title: "View & Appearance",
      items: [
        {
          label: "Mission Control",
          icon: icons.grid,
          onSelect: () => {
            setFinder(null);
            setOverlay((o) => (o === "mission" ? "none" : "mission"));
          },
        },
        {
          label: "Find Files in Repo",
          icon: icons.search,
          onSelect: () => openFinder("files"),
        },
        ...(broadcastTargets.length >= 2
          ? [
              {
                label: "Broadcast Prompt",
                icon: icons.command,
                onSelect: () => {
                  setOverlay("none");
                  setBroadcastOpen(true);
                },
              },
            ]
          : []),
        ...(isCanvasMode
          ? [
              {
                label: "Canvas: Fit All",
                icon: icons.grid,
                onSelect: () => {
                  const liveIds = ["code", ...workspaceWindows.map((w) => windowTabId(w.id)), ...canvasHerdrItems.map((h) => herdrTabId(h.key))];
                  const rects = liveIds.map((id) => activeCanvasCards[id] ?? defaultCodeCardRect());
                  setActiveCanvasCamera(computeFitCamera(rects, stageBounds.width, stageBounds.height));
                },
              },
              {
                label: "Canvas: Tidy Layout",
                icon: icons.split,
                onSelect: () => {
                  const liveIds = ["code", ...workspaceWindows.map((w) => windowTabId(w.id)), ...canvasHerdrItems.map((h) => herdrTabId(h.key))];
                  const laid = computeTidyCanvasLayout(liveIds);
                  setActiveCanvasCards(laid);
                  setActiveCanvasCamera(computeFitCamera(Object.values(laid), stageBounds.width, stageBounds.height));
                },
              },
              {
                label: "Switch to Dock Mode",
                icon: icons.split,
                onSelect: () => toggleViewMode("dock"),
              },
            ]
          : [
              {
                label: "Switch to Canvas Mode",
                icon: icons.grid,
                onSelect: () => toggleViewMode("canvas"),
              },
              ...(!compact && !shortHeight
                ? [
                    {
                      label: bottomDrawerOpen ? "Hide Bottom Drawer" : "Show Bottom Drawer",
                      icon: icons.shell,
                      onSelect: () => setBottomDrawerOpen((v) => !v),
                    },
                  ]
                : []),
              ...(activeDockTree.type === "split"
                ? [
                    {
                      label:
                        activeDockTree.orientation === "horizontal"
                          ? "Stack Split Top / Bottom"
                          : "Split Side-by-Side",
                      icon: icons.split,
                      onSelect: () => {
                        setActiveDockTree((prev) => toggleDockSplitOrientation(prev));
                      },
                    },
                  ]
                : []),
              ...(dockLayout && dockLayout.panes.length > 1
                ? [
                    {
                      label: "Merge All Panes (Single View)",
                      icon: icons.split,
                      onSelect: () => mergeDockToSingleView(activePaneId),
                    },
                  ]
                : []),
              {
                label: "Reset Dock Layout",
                icon: icons.apps,
                onSelect: () => {
                  resetDockLayout();
                  say({ label: "Dock Layout Reset", dot: "on" });
                },
              },
            ]),
        "separator" as const,
        ...THEME_PRESETS.map((preset) => ({
          label: preset.label,
          checked: themePreset === preset.id,
          onSelect: () => {
            onChangeThemePreset(preset.id);
            say({ label: "Theme", detail: preset.label, dot: "on" });
          },
        })),
        "separator" as const,
        {
          label: density === "compact" ? "Comfortable Density" : "Compact Density",
          onSelect: () => {
            onToggleDensity();
            say({
              label: "Density",
              detail: density === "compact" ? "Comfortable" : "Compact",
              dot: "on",
            });
          },
        },
      ],
    });
  };

  const openWindowMenu = (windowId: number, x: number, y: number) => {
    const win = workspaceWindows.find((w) => w.id === windowId);
    const parsed = win ? parseAgentAppId(win.appId, win.title) : null;
    const label = parsed && parsed.kind !== "app" ? AGENT_PERSONAS[parsed.kind].name : (win?.title || "Window");
    setContextMenu({
      x,
      y,
      title: shortText(label, 26),
      items: [
        {
          label: "Focus Console",
          icon: icons.shell,
          onSelect: () => {
            setSelection({ kind: "window", windowId });
            focus(windowId);
          },
        },
        ...(parsed && parsed.kind !== "app"
          ? [
              {
                label: nativeChatTabs[windowTabId(windowId)] ? "Switch to Raw Terminal" : "Switch to Native Chat View",
                icon: icons.code,
                onSelect: () => toggleNativeChatTab(windowTabId(windowId)),
              },
            ]
          : []),
        ...(!isCanvasMode && !compact && !shortHeight
          ? [
              {
                label: bottomWindowId === windowId && bottomDrawerOpen ? "Undock from Drawer" : "Dock in Bottom Drawer",
                icon: icons.code,
                onSelect: () => {
                  if (bottomWindowId === windowId && bottomDrawerOpen) {
                    setBottomDrawerOpen(false);
                  } else {
                    setBottomWindowId(windowId);
                    setBottomDrawerOpen(true);
                  }
                },
              },
            ]
          : []),
        "separator",
        {
          label: "Close Session",
          icon: icons.close,
          confirm: "Confirm Close",
          onSelect: () => handleCloseWindow(windowId),
        },
      ],
    });
  };

  const openHerdrMenu = (session: Session, paneId: string, x: number, y: number) => {
    const pane = session.snapshot?.panes.find((item) => item.pane_id === paneId);
    const agent = session.snapshot?.agents.find((a) => a.pane_id === paneId);
    const key = paneKey(session.name, paneId);
    setContextMenu({
      x,
      y,
      title: pane ? formatHerdrPaneTitle(pane, agent) : session.name,
      items: [
        {
          label: "Focus Pane",
          icon: icons.shell,
          onSelect: () =>
            setSelection({ kind: "herdr", key, sessionName: session.name, paneId }),
        },
        ...(pane
          ? [
              {
                label: "New Tab in Workspace",
                icon: icons.plus,
                onSelect: () => {
                  void newTab(session, pane.workspace_id, pane.foreground_cwd || pane.cwd || null).then((pid) => {
                    setSelection({
                      kind: "herdr",
                      key: paneKey(session.name, pid),
                      sessionName: session.name,
                      paneId: pid,
                    });
                  });
                },
              },
            ]
          : []),
        "separator",
        {
          label: "Close Pane",
          icon: icons.close,
          confirm: "Confirm Close",
          onSelect: () => void closePane(session, paneId),
        },
      ],
    });
  };

  const paletteCommands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: "finder-files",
        title: "Find Files in Repository",
        subtitle: compactPath(activeRepoRoot),
        category: "Navigate",
        icon: icons.search,
        shortcut: "Super+P",
        onSelect: () => openFinder("files"),
      },
      {
        id: "finder-grep",
        title: "Search Text in Codebase",
        subtitle: "Ripgrep across active repository",
        category: "Navigate",
        icon: icons.code,
        shortcut: "Super+F",
        onSelect: () => openFinder("grep"),
      },
      {
        id: "finder-projects",
        title: "Switch Running Session / Pane",
        category: "Navigate",
        icon: icons.apps,
        shortcut: "Super+O",
        onSelect: () => openFinder("projects"),
      },
      {
        id: "add-workspace",
        title: "Add Workspace…",
        subtitle: "Add an existing folder or create a new workspace directory",
        category: "Workspace",
        icon: icons.plus,
        onSelect: () => {
          setFinder(null);
          setOverlay("none");
          setAddWorkspaceOpen(true);
        },
      },
      {
        id: "finder-workspace",
        title: "Browse Workspace Directories",
        category: "Workspace",
        icon: icons.search,
        shortcut: "Super+Shift+T",
        onSelect: () => openFinder("workspace"),
      },
      {
        id: "switch-git-branch",
        title: "Switch Git Branch",
        subtitle: activeBranch ? `${activeRepoSnap?.repoName ?? "repo"} · ${activeBranch}` : undefined,
        category: "Git",
        icon: icons.branch,
        shortcut: "Super+B",
        onSelect: () => openBranchMenu(compact ? 10 : 180, headerH + 6),
      },
      {
        id: "open-mission-control",
        title: "Open Mission Control Overview",
        subtitle: "Live multi-agent grid preview & quick approvals",
        category: "View",
        icon: icons.grid,
        shortcut: "Super+G",
        onSelect: () => {
          setFinder(null);
          setOverlay((o) => (o === "mission" ? "none" : "mission"));
        },
      },
      ...(!isCanvasMode && !compact && !shortHeight
        ? [
            {
              id: "toggle-bottom-drawer",
              title: bottomDrawerOpen ? "Hide Bottom Terminal Drawer" : "Show Bottom Terminal Drawer",
              category: "View",
              icon: icons.shell,
              shortcut: "Super+grave",
              onSelect: () => {
                setOverlay("none");
                setBottomDrawerOpen((v) => !v);
              },
            },
          ]
        : []),
      {
        id: "open-code-dock-tab",
        title: "Focus or Reopen Code Viewer Tab",
        category: "View",
        icon: icons.code,
        onSelect: () => {
          if (isCanvasMode) {
            setSelection(null);
            setActiveCanvasCards((prev) => raiseCanvasCardZ(prev, "code"));
            const r = activeCanvasCardsRef.current.code ?? defaultCodeCardRect();
            setActiveCanvasCamera({
              cx: r.x + r.w * 0.5,
              cy: r.y + r.h * 0.5,
              zoom: Number(Math.max(0.25, Math.min(1.0, Math.min((stageBounds.width - 80) / r.w, (stageBounds.height - 120) / r.h))).toFixed(3)),
            });
          } else {
            ensureTabInDock("code", compact ? "pane-mobile" : "pane-left");
          }
        },
      },
      {
        id: "toggle-native-chat-view",
        title: "Toggle Native Chat View (Attach Lens)",
        subtitle: "Switch active terminal or agent tab between native chat UI and raw CLI",
        category: "View",
        icon: icons.code,
        shortcut: "Super+Shift+V",
        onSelect: () => {
          const tabId = isCanvasMode
            ? activeCanvasCardId
            : (findDockPane(activeDockTree, activePaneId) ?? listDockPanes(activeDockTree)[0])?.activeTab;
          if (tabId && isTabChatEligible(tabId)) {
            toggleNativeChatTab(tabId);
          } else {
            say({ label: "Terminal Tab Required", detail: "Chat view only attaches to terminal & agent tabs", dot: "#f59e0b" });
          }
        },
      },
      {
        id: "toggle-prompt-bar",
        title: promptOpen ? "Hide Agent Prompt Strip" : "Show Agent Prompt Strip",
        category: "Agents",
        icon: icons.chevRight,
        onSelect: () => setPromptOpen((v) => !v),
      },
      ...(activeDockTree.type === "split"
        ? [
            {
              id: "flip-dock-split-orientation",
              title:
                activeDockTree.orientation === "horizontal"
                  ? "Stack Split Panes Top / Bottom"
                  : "Arrange Split Panes Side-by-Side",
              subtitle: "Toggle root split between horizontal and vertical",
              category: "View",
              icon: icons.split,
              onSelect: () => setActiveDockTree((prev) => toggleDockSplitOrientation(prev)),
            },
          ]
        : []),
      ...(dockLayout && dockLayout.panes.length > 1
        ? [
            {
              id: "merge-dock-single-view",
              title: "Merge All Panes into Single View",
              subtitle: "Combine all split groups back into one tabbed pane",
              category: "View",
              icon: icons.split,
              onSelect: () => mergeDockToSingleView(activePaneId),
            },
          ]
        : []),
      {
        id: "toggle-canvas-mode",
        title: viewMode === "canvas" ? "Switch to Dock Split Mode" : "Switch to Infinite Canvas Mode",
        subtitle: "Toggle between tiled split panes and the infinite zoomable multi-agent spatial canvas",
        category: "View",
        icon: icons.grid,
        shortcut: "Super+Shift+C",
        onSelect: () => {
          toggleViewMode();
          say({
            label: viewMode === "canvas" ? "Dock Mode" : "Canvas Mode",
            detail: viewMode === "canvas" ? "Tiled split panes" : "Infinite zoomable agent canvas",
            dot: "on",
          });
        },
      },
      ...(isCanvasMode
        ? [
            {
              id: "canvas-fit-all",
              title: "Canvas: Fit All Cards in View",
              category: "View",
              icon: icons.grid,
              onSelect: () => {
                const rects = liveCanvasCardIds.map((id) => activeCanvasCardsRef.current[id] ?? defaultCodeCardRect());
                setActiveCanvasCamera(computeFitCamera(rects, stageBounds.width, stageBounds.height));
              },
            },
            {
              id: "canvas-tidy-layout",
              title: "Canvas: Tidy Spatial Layout",
              category: "View",
              icon: icons.split,
              onSelect: () => {
                const laid = computeTidyCanvasLayout(liveCanvasCardIds);
                setActiveCanvasCards(laid);
                setActiveCanvasCamera(computeFitCamera(Object.values(laid), stageBounds.width, stageBounds.height));
              },
            },
          ]
        : []),
      {
        id: "reset-dock-layout",
        title: "Reset Dock Layout",
        subtitle: "Restore default Code + Agent split panes",
        category: "View",
        icon: icons.grid,
        onSelect: () => {
          resetDockLayout();
          say({ label: "Dock Layout Reset", detail: "Code + Agent Split", dot: "on" });
        },
      },
      {
        id: "toggle-density",
        title: density === "compact" ? "Switch to Comfortable Density" : "Switch to Compact Density",
        category: "Appearance",
        icon: icons.sliders,
        onSelect: () => {
          onToggleDensity();
          say({
            label: "Density",
            detail: density === "compact" ? "Comfortable" : "Compact",
            dot: "on",
          });
        },
      },
      {
        id: "open-broadcast",
        title: "Broadcast Prompt to Multiple Agents",
        subtitle: "Send one instruction across open agents and Herdr panes",
        category: "Agents",
        icon: icons.command,
        shortcut: "Super+Shift+B",
        onSelect: () => {
          setFinder(null);
          setOverlay("none");
          setContextMenu(null);
          setBroadcastOpen(true);
        },
      },
      {
        id: "open-studio",
        title: "Open Agent Launch Studio",
        category: "Agents",
        icon: icons.plus,
        shortcut: "Super+Space",
        onSelect: () => {
          setFinder(null);
          setOverlay((o) => (o === "studio" ? "none" : "studio"));
        },
      },
      {
        id: "open-inbox",
        title: urgentCount > 0 ? `Open Inbox (${urgentCount} waiting)` : "Open Agent Inbox",
        category: "Agents",
        icon: icons.inbox,
        shortcut: "Super+N",
        badge: urgentCount > 0 ? String(urgentCount) : undefined,
        badgeColor: urgentCount > 0 ? "#f59e0b" : undefined,
        onSelect: () => {
          setFinder(null);
          setOverlay((o) => (o === "inbox" ? "none" : "inbox"));
        },
      },
      {
        id: "launch-claude",
        title: "Launch Claude Code",
        subtitle: compactPath(activeCwd),
        category: "Launch",
        icon: PERSONA_ICONS.claude,
        iconTint: AGENT_PERSONAS.claude.accent,
        shortcut: "Super+1",
        onSelect: () => handleLaunchAgent("claude", activeCwd),
      },
      {
        id: "launch-codex",
        title: "Launch Codex CLI",
        subtitle: compactPath(activeCwd),
        category: "Launch",
        icon: PERSONA_ICONS.codex,
        iconTint: AGENT_PERSONAS.codex.accent,
        shortcut: "Super+2",
        onSelect: () => handleLaunchAgent("codex", activeCwd),
      },
      {
        id: "launch-antigravity",
        title: "Launch Antigravity CLI",
        subtitle: compactPath(activeCwd),
        category: "Launch",
        icon: PERSONA_ICONS.antigravity,
        iconTint: AGENT_PERSONAS.antigravity.accent,
        shortcut: "Super+3",
        onSelect: () => handleLaunchAgent("antigravity", activeCwd),
      },
      {
        id: "launch-opencode",
        title: "Launch OpenCode",
        subtitle: compactPath(activeCwd),
        category: "Launch",
        icon: PERSONA_ICONS.opencode,
        iconTint: AGENT_PERSONAS.opencode.accent,
        shortcut: "Super+4",
        onSelect: () => handleLaunchAgent("opencode", activeCwd),
      },
      {
        id: "launch-shell",
        title: "Launch Terminal Shell",
        subtitle: compactPath(activeCwd),
        category: "Launch",
        icon: PERSONA_ICONS.shell,
        iconTint: AGENT_PERSONAS.shell.accent,
        shortcut: "Super+T",
        onSelect: () => handleLaunchAgent("shell", activeCwd),
      },
    ];

    if (activeRepoSnap?.isRepo) {
      for (const wt of activeRepoSnap.worktrees) {
        if (wt.bare) continue;
        const wtLabel = wt.isMain
          ? wt.name
          : formatLinkedWorktreeLabel(activeRepoSnap.repoName, wt.name);
        list.push({
          id: `wt-${wt.path}`,
          title: `Worktree: ${wtLabel}`,
          subtitle: `${wt.branch ?? (wt.shortHead ? `@${wt.shortHead}` : "detached")} · ${compactPath(wt.path)}`,
          category: "Worktree",
          icon: icons.branch,
          badge: wt.isCurrent ? "Active" : undefined,
          onSelect: () => switchWorkspace(wt.path),
        });
      }
      for (const b of activeRepoSnap.branches.slice(0, 12)) {
        const inOtherWt = b.worktreePath !== null && b.worktreePath !== activeRepoSnap.root;
        list.push({
          id: `br-${b.name}`,
          title: `Branch: ${b.name}`,
          subtitle: inOtherWt ? `Open in worktree · ${compactPath(b.worktreePath!)}` : undefined,
          category: "Git",
          icon: icons.branch,
          badge: b.isCurrent ? "Current" : (formatSyncBadge(b.ahead, b.behind) ?? undefined),
          onSelect: () => handleBranchPick(b.name, b.worktreePath),
        });
      }
    }

    for (const preset of THEME_PRESETS) {
      list.push({
        id: `theme-${preset.id}`,
        title: `Theme: ${preset.label}`,
        category: "Appearance",
        icon: icons.palette,
        badge: themePreset === preset.id ? "Active" : undefined,
        keywords: ["theme", "color", preset.isDark ? "dark" : "light", preset.id],
        onSelect: () => {
          onChangeThemePreset(preset.id);
          say({ label: "Theme", detail: preset.label, dot: "on" });
        },
      });
    }

    for (const w of nonHerdrWindows) {
      const parsed = parseAgentAppId(w.appId, w.title);
      const pers = AGENT_PERSONAS[parsed.kind];
      const tel = parsed.sessionId ? telemetries[parsed.sessionId] : undefined;
      const ownerWs = ownerWorkspaceOfWindow(w);
      list.push({
        id: `win-${w.id}`,
        title: parsed.kind !== "app" ? pers.name : (w.title || w.appId || "Window"),
        subtitle: compactPath(tel?.cwd || (parsed.sessionId ? sessionDirs[parsed.sessionId] : "") || ownerWs),
        category: "Session",
        icon: PERSONA_ICONS[parsed.kind],
        iconTint: pers.accent,
        badge: tel ? statusLabel(tel.status) : undefined,
        badgeColor: tel ? statusColor(tel.status) : undefined,
        onSelect: () => {
          if (ownerWs !== activeWorkspaceKey) setWorkspacePath(ownerWs);
          setSelection({ kind: "window", windowId: w.id });
          ensureTabInDock(windowTabId(w.id), undefined, ownerWs);
          focus(w.id);
        },
      });
    }

    for (const s of herdrState.sessions) {
      if (!s.running || !s.snapshot) continue;
      for (const pane of s.snapshot.panes) {
        const ag = s.snapshot.agents.find((a) => a.pane_id === pane.pane_id);
        const hKind = herdrAgentKind(ag?.display_agent || ag?.agent);
        const pers = AGENT_PERSONAS[hKind];
        const key = paneKey(s.name, pane.pane_id);
        const ownerWs = ownerWorkspaceOfHerdr(pane);
        list.push({
          id: `herdr-${key}`,
          title: formatHerdrPaneTitle(pane, ag),
          subtitle: `${s.name} · ${compactPath(pane.foreground_cwd || pane.cwd || "")}`,
          category: "Herdr",
          icon: PERSONA_ICONS[hKind],
          iconTint: pers.accent,
          badge: pane.agent_status,
          badgeColor: statusColor(pane.agent_status),
          onSelect: () => {
            if (ownerWs !== activeWorkspaceKey) setWorkspacePath(ownerWs);
            setSelection({ kind: "herdr", key, sessionName: s.name, paneId: pane.pane_id });
            ensureTabInDock(herdrTabId(key), undefined, ownerWs);
          },
        });
      }
    }

    return list;
  }, [
    viewMode,
    isCanvasMode,
    activeCanvasCardId,
    liveCanvasCardIds,
    workspaceWindows,
    activeRepoRoot,
    activeRepoSnap,
    activeBranch,
    activeCwd,
    compact,
    shortHeight,
    density,
    urgentCount,
    themePreset,
    bottomDrawerOpen,
    promptOpen,
    activeDockTree,
    dockLayout,
    activePaneId,
    stageBounds.width,
    stageBounds.height,
    nonHerdrWindows,
    telemetries,
    sessionDirs,
    herdrState.sessions,
  ]);

  return (
    <>
      <Screen output={output.name}>
      {/* Keyboard Shortcuts */}
      {(finder !== null || overlay !== "none" || paletteOpen || broadcastOpen || addWorkspaceOpen || contextMenu !== null) && (
        <Shortcut
          keys="Escape"
          onPress={() => {
            setFinder(null);
            setOverlay("none");
            setPaletteOpen(false);
            setBroadcastOpen(false);
            setAddWorkspaceOpen(false);
            setContextMenu(null);
          }}
        />
      )}
      <Shortcut
        keys="Super+Shift+B"
        onPress={() => {
          setFinder(null);
          setOverlay("none");
          setPaletteOpen(false);
          setContextMenu(null);
          setBroadcastOpen((v) => !v);
        }}
      />
      <Shortcut
        keys="Super+Shift+P"
        onPress={() => {
          setFinder(null);
          setOverlay("none");
          setContextMenu(null);
          setPaletteOpen((v) => !v);
        }}
      />
      <Shortcut
        keys="Control+K"
        onPress={() => {
          setFinder(null);
          setOverlay("none");
          setContextMenu(null);
          setPaletteOpen((v) => !v);
        }}
      />
      <Shortcut keys="Super+Space" onPress={() => { setFinder(null); setPaletteOpen(false); setOverlay((o) => (o === "studio" ? "none" : "studio")); }} />
      <Shortcut keys="Super+J" onPress={() => stepSelection(1)} />
      <Shortcut keys="Super+K" onPress={() => stepSelection(-1)} />
      <Shortcut keys="Super+P" onPress={() => openFinder("files")} />
      <Shortcut keys="Super+F" onPress={() => openFinder("grep")} />
      <Shortcut keys="Super+O" onPress={() => openFinder("projects")} />
      <Shortcut keys="Super+Shift+T" onPress={() => openFinder("workspace")} />
      <Shortcut keys="Super+B" onPress={() => openBranchMenu(compact ? 10 : 180, headerH + 6)} />
      <Shortcut
        keys="Super+Shift+V"
        onPress={() => {
          const tabId = isCanvasMode
            ? activeCanvasCardId
            : (findDockPane(activeDockTree, activePaneId) ?? listDockPanes(activeDockTree)[0])?.activeTab;
          if (tabId && isTabChatEligible(tabId)) {
            toggleNativeChatTab(tabId);
          }
        }}
      />
      <Shortcut keys="Super+1" onPress={() => handleLaunchAgent("claude", activeCwd)} />
      <Shortcut keys="Super+2" onPress={() => handleLaunchAgent("codex", activeCwd)} />
      <Shortcut keys="Super+3" onPress={() => handleLaunchAgent("antigravity", activeCwd)} />
      <Shortcut keys="Super+4" onPress={() => handleLaunchAgent("opencode", activeCwd)} />
      <Shortcut keys="Super+T" onPress={() => handleLaunchAgent("shell", activeCwd)} />
      <Shortcut keys="Super+N" onPress={() => { setFinder(null); setOverlay((o) => (o === "inbox" ? "none" : "inbox")); }} />
      <Shortcut keys="Super+G" onPress={() => { setFinder(null); setPaletteOpen(false); setContextMenu(null); setOverlay((o) => (o === "mission" ? "none" : "mission")); }} />
      <Shortcut keys="Super+Shift+C" onPress={() => { setFinder(null); setPaletteOpen(false); setContextMenu(null); toggleViewMode(); }} />
      <Shortcut keys="Super+grave" onPress={() => { if (!compact && !shortHeight && !isCanvasMode) { setOverlay("none"); setBottomDrawerOpen((v) => !v); } }} />

      {/* Stage Header Bar — Zed-style [Workspace] [Worktree / Branch] */}
      <Box x={mainX} y={0} width={mainW} height={headerH} flexDirection="column" fill={p.bar}>
        <Row flexGrow={1} paddingX={compact ? 8 : 10} gap={compact ? 3 : 4} alignItems="center">
          <Pressable
            clearHoverOnPress
            onPress={() => {
              if (contextMenu?.title === "Workspaces") setContextMenu(null);
              else openWorkspaceMenu(10, headerH + 6);
            }}
            style={({ hovered, pressed }) => ({
              height: compact ? 32 : 28,
              paddingX: 8,
              gap: 6,
              radius: 6,
              flexDirection: "row",
              alignItems: "center",
              flexShrink: 1,
              minWidth: 0,
              fill:
                contextMenu?.title === "Workspaces"
                  ? p.selected
                  : pressed
                    ? p.selected
                    : hovered
                      ? p.hover
                      : "#00000000",
            })}
          >
            {compact && (
              <StatusDot
                color={activeStatusCol}
                pulse={
                  activeTelemetry?.status === "working" ||
                  activeTelemetry?.status === "needs_input" ||
                  resolvedHerdr?.pane.agent_status === "working"
                }
                size={7}
              />
            )}
            <Text size={compact ? 13 : 12.5} weight="bold" color={p.ink} maxLines={1} flexShrink={1}>
              {activeRepoSnap?.isRepo
                ? activeRepoSnap.repoName
                : activeRepoRoot.split("/").filter(Boolean).pop() || "Workbench"}
            </Text>
          </Pressable>

          {activeRepoSnap?.isRepo && (activeRepoSnap.isLinkedWorktree || !phoneNarrow) && (
            <Pressable
              clearHoverOnPress
              onPress={() => {
                if (contextMenu?.title === "Worktrees") setContextMenu(null);
                else openWorktreeMenu(compact ? 10 : 120, headerH + 6);
              }}
              style={({ hovered, pressed }) => ({
                height: compact ? 30 : 26,
                paddingX: 6,
                gap: 5,
                radius: 6,
                flexDirection: "row",
                alignItems: "center",
                flexShrink: 1,
                minWidth: 0,
                fill:
                  contextMenu?.title === "Worktrees"
                    ? p.selected
                    : pressed
                      ? p.selected
                      : hovered
                        ? p.hover
                        : "#00000000",
              })}
            >
              <Icon src={icons.worktree} size={13} tint={p.muted} />
              <Text size={compact ? 12 : 12} color={p.soft} maxLines={1} flexShrink={1}>
                {activeRepoSnap.isLinkedWorktree
                  ? shortText(activeRepoSnap.linkedLabel, compact ? 10 : 16)
                  : "main"}
              </Text>
            </Pressable>
          )}

          {activeRepoSnap?.isRepo && activeBranch && (
            <>
              {(activeRepoSnap.isLinkedWorktree || !phoneNarrow) && (
                <Text size={12} color={p.faint} maxLines={1} flexShrink={0}>
                  /
                </Text>
              )}
              <Pressable
                clearHoverOnPress
                onPress={() => {
                  if (contextMenu?.title === "Branches") setContextMenu(null);
                  else openBranchMenu(compact ? 10 : 200, headerH + 6);
                }}
                style={({ hovered, pressed }) => ({
                  height: compact ? 30 : 26,
                  paddingX: 6,
                  gap: 5,
                  radius: 6,
                  flexDirection: "row",
                  alignItems: "center",
                  flexShrink: 1,
                  minWidth: 0,
                  fill:
                    contextMenu?.title === "Branches"
                      ? p.selected
                      : pressed
                        ? p.selected
                        : hovered
                          ? p.hover
                          : "#00000000",
                })}
              >
                <Icon src={icons.branch} size={12.5} tint={p.muted} />
                <Text size={compact ? 12 : 12} weight={600} color={p.soft} maxLines={1} flexShrink={1}>
                  {shortText(activeBranch, compact ? 12 : 20)}
                </Text>
                {activeSyncBadge && !compact && (
                  <Text size={11} color={p.muted} maxLines={1} flexShrink={0}>
                    {activeSyncBadge}
                  </Text>
                )}
              </Pressable>
            </>
          )}

          <Spacer />

          <Row gap={4} alignItems="center" flexShrink={0}>
            {urgentCount > 0 && (
              <ToolbarButton
                icon={icons.inbox}
                label={String(urgentCount)}
                isDark={isDark}
                themePreset={themePreset}
                active={activeOverlay === "inbox"}
                tone="urgent"
                onPress={() => {
                  setFinder(null);
                  setPaletteOpen(false);
                  setBroadcastOpen(false);
                  setAddWorkspaceOpen(false);
                  setContextMenu(null);
                  setOverlay((o) => (o === "inbox" ? "none" : "inbox"));
                }}
              />
            )}

            {compact ? (
              <>
                <ToolbarButton
                  icon={viewMode === "canvas" ? icons.split : icons.grid}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={viewMode === "canvas"}
                  onPress={() => toggleViewMode()}
                />
                <ToolbarButton
                  icon={icons.plus}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={activeOverlay === "studio"}
                  onPress={() => {
                    setFinder(null);
                    setPaletteOpen(false);
                    setBroadcastOpen(false);
                    setAddWorkspaceOpen(false);
                    setContextMenu(null);
                    setOverlay((o) => (o === "studio" ? "none" : "studio"));
                  }}
                />
                <ToolbarButton
                  icon={icons.command}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={paletteOpen}
                  onPress={() => {
                    setFinder(null);
                    setOverlay("none");
                    setBroadcastOpen(false);
                    setAddWorkspaceOpen(false);
                    setContextMenu(null);
                    setPaletteOpen((v) => !v);
                  }}
                />
                <ToolbarButton
                  icon={icons.sliders}
                  isDark={isDark}
                  themePreset={themePreset}
                  onPress={() => openThemeMenu(Math.max(10, output.width - 12), headerH + 6)}
                />
              </>
            ) : (
              <>
                {/* Crisp Dock | Canvas Mode Switcher */}
                <Row
                  padding={2}
                  gap={2}
                  radius={7}
                  alignItems="center"
                  fill={p.panel}
                  border={{ width: 1, color: p.hairline }}
                >
                  {(
                    [
                      { id: "dock" as const, label: "Dock", icon: icons.split },
                      { id: "canvas" as const, label: "Canvas", icon: icons.grid },
                    ]
                  ).map((m) => {
                    const on = viewMode === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        clearHoverOnPress
                        onPress={() => toggleViewMode(m.id)}
                        style={({ hovered }) => ({
                          height: 24,
                          paddingX: 8,
                          gap: 5,
                          radius: 5,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "center",
                          fill: on ? p.bar : hovered ? p.hover : "#00000000",
                          border: { width: on ? 1 : 0, color: p.hairline },
                        })}
                      >
                        <Icon src={m.icon} size={11.5} tint={on ? p.ink : p.muted} />
                        <Text size={11} weight={on ? 600 : 500} color={on ? p.ink : p.muted}>
                          {m.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </Row>

                <ToolbarButton
                  icon={icons.search}
                  label={output.width >= 820 ? "Search" : undefined}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={paletteOpen}
                  onPress={() => {
                    setFinder(null);
                    setOverlay("none");
                    setContextMenu(null);
                    setPaletteOpen((v) => !v);
                  }}
                />
                <ToolbarButton
                  icon={icons.plus}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={activeOverlay === "studio"}
                  onPress={() => {
                    setFinder(null);
                    setOverlay((o) => (o === "studio" ? "none" : "studio"));
                  }}
                />
                <ToolbarButton
                  icon={icons.sliders}
                  isDark={isDark}
                  themePreset={themePreset}
                  onPress={() => openThemeMenu(output.width - 12, headerH + 6)}
                />
              </>
            )}
          </Row>
        </Row>
        <Rect width="100%" height={1} fill={p.hairline} />
      </Box>

      {/* Unified Persistent Stage: Atomic World-Space Canvas (zero <Web> lag & reload!) & Persistent Dock <Web> Host */}
      {!showStartupStudio && (
        <AgentCanvasStage
          active={isCanvasMode}
          codeWeb={
            <Web
              key="code-web"
              src={codeViewerPage}
              x={
                isCanvasMode
                  ? 1
                  : (dockCodePane ? dockCodePane.rect.x : topStageRect.x) - stageBounds.x
              }
              y={
                isCanvasMode
                  ? CANVAS_CARD_HEADER_H + 1
                  : (dockCodePane ? dockCodePane.rect.y + dockTabBarH : topStageRect.y + dockTabBarH) - stageBounds.y
              }
              width={
                isCanvasMode
                  ? Math.max(200, canvasCodeCard.w - 2)
                  : Math.max(
                      80,
                      dockCodePane ? dockCodePane.rect.width : Math.round(topStageRect.width * 0.48),
                    )
              }
              height={
                isCanvasMode
                  ? Math.max(120, canvasCodeCard.h - CANVAS_CARD_HEADER_H - 2)
                  : Math.max(
                      80,
                      (dockCodePane ? dockCodePane.rect.height : topStageRect.height) - dockTabBarH,
                    )
              }
              radius={0}
              opacity={isCanvasMode ? 1 : dockCodePane !== null ? 1 : 0}
              interactive={
                isCanvasMode
                  ? !modalCoveringStage
                  : dockCodePane !== null && !modalCoveringStage
              }
              transition={isCanvasMode ? undefined : liveDockSplit ? undefined : activeTransition}
              onPointerDown={() => {
                if (!isCanvasMode) return;
                setSelection(null);
                setActiveCanvasCards((prev) => raiseCanvasCardZ(prev, "code"));
              }}
              props={webViewerProps}
              onMessage={(name, value) => {
                if (channel.onMessage(name, value)) return;
                if (name === "open" && activeRepoRoot) {
                  openFileInViewer(activeRepoRoot, String(value));
                } else if (name === "tree") {
                  setTreeOpen(Boolean(value));
                } else if (name === "finder") {
                  openFinder(value === "grep" ? "grep" : "files");
                } else if (name === "external" && activeRepoRoot) {
                  const { path, reveal } = value as { path: string; reveal?: boolean };
                  const target = insideProject(activeRepoRoot, String(path));
                  if (target) launch(["xdg-open", reveal ? dirname(target) : target]);
                } else if (name === "copy" && activeRepoRoot) {
                  const target = insideProject(activeRepoRoot, String(value));
                  if (target) {
                    clipboard.copy(target);
                    say({ label: "Copied Path", detail: compactPath(target), dot: "on" });
                  }
                }
              }}
            />
          }
          stageRect={stageBounds}
          compact={compact}
          isDark={isDark}
          themePreset={themePreset}
          accent={activePersona.accent}
          repoTitle={
            activeRepoSnap?.isRepo
              ? activeRepoSnap.repoName
              : activeRepoRoot.split("/").filter(Boolean).pop() || "Code"
          }
          branchLabel={activeBranch ?? null}
          activeFilePath={chosenFiles[activeRepoRoot] ?? null}
          activeRepoRoot={activeRepoRoot}
          windows={workspaceWindows}
          windowMetaById={canvasWindowMetaById}
          herdrCards={canvasHerdrItems}
          telemetries={telemetries}
          sessionDirs={sessionDirs}
          workingSince={workingSince}
          nowTick={nowTick}
          activeCardId={activeCanvasCardId}
          modalCoveringStage={modalCoveringStage}
          camera={activeCanvasCamera}
          cards={activeCanvasCards}
          nativeChatTabs={nativeChatTabs}
          chatSourceByTab={chatSourceByTab}
          onChangeCamera={setActiveCanvasCamera}
          onChangeCards={setActiveCanvasCards}
          onFocusCard={(cardId) => {
            if (cardId === "code") {
              setSelection(null);
              return;
            }
            const parsed = parseDockTabId(cardId);
            if (parsed?.kind === "window") {
              setSelection({ kind: "window", windowId: parsed.windowId });
              focus(parsed.windowId);
            } else if (parsed?.kind === "herdr") {
              const bar = parsed.key.indexOf("|");
              if (parsed.key.startsWith("p:") && bar > 0) {
                const sName = parsed.key.slice(2, bar);
                const pId = parsed.key.slice(bar + 1);
                setSelection({ kind: "herdr", key: parsed.key as `p:${string}|${string}`, sessionName: sName, paneId: pId });
                const hw = herdrConsoles.get(parsed.key);
                if (hw) focus(hw.id);
              }
            }
          }}
          onCloseWindow={handleCloseWindow}
          onToggleChatMode={toggleNativeChatTab}
          onSelectChatSource={(tabId, nextKey) =>
            setChatSourceByTab((prev) => ({ ...prev, [tabId]: nextKey }))
          }
          onOpenFileFromTranscript={openFileFromTranscript}
          onCopyText={(text) => {
            clipboard.copy(text);
            say({ label: "Copied", detail: `${text.length} chars`, dot: "on" });
          }}
          onSendAgentPrompt={sendAgentPrompt}
          onSendAgentKey={sendAgentKey}
          onSendHerdr={async (session, paneId, text, isAgent) => {
            await sendToPane(session, paneId, text, isAgent);
          }}
          onLaunchAgent={(kind, worldPos) => {
            if (worldPos) pendingCanvasSpawnPosRef.current = worldPos;
            handleLaunchAgent(kind, activeCwd);
          }}
          onOpenWindowMenu={openWindowMenu}
          onOpenCodeFinder={() => openFinder("files")}
        />
      )}

      {/* Interactive Recursive Split / Tab Dock (Desktop & Mobile Touch) */}
      {useDesktopDock && dockLayout && (
        <DockLayout
          root={activeDockTree}
          bounds={topStageRect}
          tabBarHeight={dockTabBarH}
          minPaneSize={dockMinPane}
          dividerHitSize={dockDividerHit}
          closeIcon={icons.close}
          activePaneId={activePaneId}
          onLiveSplitChange={setLiveDockSplit}
          onFocusPane={(paneId) => {
            setActivePaneId(paneId);
            const pane = findDockPane(activeDockTree, paneId);
            const tId = pane?.activeTab ?? null;
            if (tId) {
              const parsed = parseDockTabId(tId);
              if (parsed?.kind === "window") {
                setSelection({ kind: "window", windowId: parsed.windowId });
                focus(parsed.windowId);
              } else if (parsed?.kind === "herdr") {
                const bar = parsed.key.indexOf("|");
                if (parsed.key.startsWith("p:") && bar > 2) {
                  setSelection({
                    kind: "herdr",
                    key: parsed.key as `p:${string}|${string}`,
                    sessionName: parsed.key.slice(2, bar),
                    paneId: parsed.key.slice(bar + 1),
                  });
                }
              }
            }
          }}
          onChange={(nextTree, focusedPaneId) => {
            setActiveDockTree(nextTree);
            const targetPane =
              (focusedPaneId ? findDockPane(nextTree, focusedPaneId) : null) ??
              findDockPane(nextTree, activePaneId) ??
              listDockPanes(nextTree)[0];
            if (targetPane) {
              if (targetPane.id !== activePaneId) setActivePaneId(targetPane.id);
              const tId = targetPane.activeTab;
              if (tId) {
                const parsed = parseDockTabId(tId);
                if (parsed?.kind === "window") {
                  setSelection({ kind: "window", windowId: parsed.windowId });
                  focus(parsed.windowId);
                } else if (parsed?.kind === "herdr") {
                  const bar = parsed.key.indexOf("|");
                  if (parsed.key.startsWith("p:") && bar > 2) {
                    setSelection({
                      kind: "herdr",
                      key: parsed.key as `p:${string}|${string}`,
                      sessionName: parsed.key.slice(2, bar),
                      paneId: parsed.key.slice(bar + 1),
                    });
                  }
                }
              }
            }
          }}
          getTabItem={(tabId): TabBarItem | null => {
            const parsed = parseDockTabId(tabId);
            if (!parsed) return null;
            if (parsed.kind === "code") {
              return {
                id: "code",
                label: "Code",
                icon: icons.code,
                iconTint: "#7c8aff",
                closable: true,
              };
            }
            if (parsed.kind === "window") {
              const win = workspaceWindows.find((w) => w.id === parsed.windowId);
              if (!win) return null;
              const disp = windowSessionDisplay.get(win.id);
              const info = parseAgentAppId(win.appId, win.title);
              const pers = disp?.persona ?? AGENT_PERSONAS[info.kind];
              const tel = disp?.tel ?? (info.sessionId ? telemetries[info.sessionId] : undefined);
              return {
                id: tabId,
                label:
                  disp?.label ??
                  (info.kind !== "app"
                    ? pers.shortName
                    : shortText(win.title || win.appId || "Window", 14)),
                icon: PERSONA_ICONS[pers.id],
                iconTint: pers.accent,
                badge:
                  tel?.status === "needs_input"
                    ? "!"
                    : tel?.status === "working"
                      ? "•"
                      : undefined,
                badgeColor: tel?.status === "needs_input" ? "#f59e0b" : "#38bdf8",
                closable: true,
              };
            }
            const bar = parsed.key.indexOf("|");
            if (!parsed.key.startsWith("p:") || bar < 0) return null;
            const sName = parsed.key.slice(2, bar);
            const pId = parsed.key.slice(bar + 1);
            const resolved = resolveHerdrSelection(herdrState.sessions, sName, pId);
            if (!resolved) return null;
            const hKind = herdrAgentKind(resolved.agent?.display_agent || resolved.agent?.agent);
            const pers = AGENT_PERSONAS[hKind];
            return {
              id: tabId,
              label: shortText(formatHerdrPaneTitle(resolved.pane, resolved.agent), 16),
              icon: PERSONA_ICONS[hKind],
              iconTint: pers.accent,
              badge: resolved.pane.agent_status === "blocked" ? "!" : undefined,
              badgeColor: "#f59e0b",
              closable: true,
            };
          }}
          onCloseTab={(tabId, _paneId) => {
            const parsed = parseDockTabId(tabId);
            if (parsed?.kind === "window") {
              handleCloseWindow(parsed.windowId);
            } else {
              setActiveDockTree((prev) => removeDockTab(prev, tabId));
            }
          }}
          onTabSecondaryPress={(tabId, _paneId, event) => {
            const parsed = parseDockTabId(tabId);
            if (parsed?.kind === "window") {
              openWindowMenu(parsed.windowId, event.screenX, event.screenY);
            } else if (parsed?.kind === "herdr") {
              const bar = parsed.key.indexOf("|");
              if (parsed.key.startsWith("p:") && bar > 2) {
                const sName = parsed.key.slice(2, bar);
                const pId = parsed.key.slice(bar + 1);
                const sess = herdrState.sessions.find((s) => s.name === sName);
                if (sess) openHerdrMenu(sess, pId, event.screenX, event.screenY);
              }
            } else if (parsed?.kind === "code") {
              setContextMenu({
                x: event.screenX,
                y: event.screenY,
                title: "Code Viewer",
                items: [
                  {
                    label: "Find Files in Repository",
                    icon: icons.search,
                    onSelect: () => openFinder("files"),
                  },
                  {
                    label: "Reset Dock Layout",
                    icon: icons.grid,
                    onSelect: resetDockLayout,
                  },
                  "separator",
                  {
                    label: "Close Code Tab",
                    icon: icons.close,
                    onSelect: () => setActiveDockTree((prev) => removeDockTab(prev, "code")),
                  },
                ],
              });
            }
          }}
          renderTabBarTrailing={(pane: DockPaneNode) => {
            const onlyCode = pane.tabs.length === 1 && pane.tabs[0] === "code";
            const canMerge = dockLayout.panes.length > 1;
            const activeTab = pane.activeTab;
            const canAttachNative = isTabChatEligible(activeTab);
            const isNative = Boolean(activeTab && canAttachNative && nativeChatTabs[activeTab]);
            if (onlyCode && !canMerge && !canAttachNative) return null;
            return (
              <>
                {canAttachNative && activeTab && (
                  <ToolbarButton
                    icon={isNative ? icons.shell : icons.code}
                    label={isNative ? "CLI" : "Chat"}
                    isDark={isDark}
                    themePreset={themePreset}
                    active={isNative}
                    onPress={() => toggleNativeChatTab(activeTab)}
                  />
                )}
                {canMerge && (
                  <ToolbarButton
                    icon={icons.split}
                    isDark={isDark}
                    themePreset={themePreset}
                    onPress={() => mergeDockToSingleView(pane.id)}
                  />
                )}
                {!onlyCode && (
                  <ToolbarButton
                    icon={icons.plus}
                    isDark={isDark}
                    themePreset={themePreset}
                    onPress={() => {
                      setActivePaneId(pane.id);
                      const meta = launchTrackedAgent("shell", activeCwd, pane.id);
                      say({
                        label: "Launched Shell",
                        detail: compactPath(meta.cwd),
                        dot: AGENT_PERSONAS.shell.accent,
                      });
                    }}
                  />
                )}
              </>
            );
          }}
          renderPaneContent={(tabId, contentRect, pane, draggingSplit) => {
            const parsed = tabId ? parseDockTabId(tabId) : null;
            if (parsed?.kind === "code") {
              return null;
            }
            if (!parsed) {
              return (
                <Box
                  x={contentRect.x}
                  y={contentRect.y}
                  width={contentRect.width}
                  height={contentRect.height}
                  flexDirection="column"
                  alignItems="center"
                  justifyContent="center"
                  gap={10}
                  fill={p.panel}
                >
                  <Text size={13} weight="bold" color={p.ink}>
                    Empty Dock Pane
                  </Text>
                  <Text size={11.5} color={p.muted}>
                    Drag an agent or tab here, or launch a session
                  </Text>
                  <Row gap={8}>
                    <Button
                      icon={icons.plus}
                      label="Open Studio"
                      variant="filled"
                      size="small"
                      onPress={() => {
                        setActivePaneId(pane.id);
                        setOverlay("studio");
                      }}
                    />
                    <Button
                      icon={icons.shell}
                      label="New Shell"
                      variant="secondary"
                      size="small"
                      onPress={() => {
                        setActivePaneId(pane.id);
                        launchTrackedAgent("shell", activeCwd, pane.id);
                      }}
                    />
                  </Row>
                </Box>
              );
            }

            if (parsed.kind === "window") {
              const win = workspaceWindows.find((w) => w.id === parsed.windowId);
              if (!win) return null;
              const info = parseAgentAppId(win.appId, win.title);
              const disp = windowSessionDisplay.get(win.id);
              const pers = disp?.persona ?? AGENT_PERSONAS[info.kind];
              const tel = disp?.tel ?? (info.sessionId ? telemetries[info.sessionId] : undefined);
              const tabCwd =
                (info.sessionId ? tel?.cwd || sessionDirs[info.sessionId] : null) ||
                ownerWorkspaceOfWindow(win);

              if (tabId && nativeChatTabs[tabId] && isTerminalWindow(win)) {
                return (
                  <AgentChatView
                    key={tabId}
                    x={contentRect.x}
                    y={contentRect.y}
                    width={contentRect.width}
                    height={contentRect.height}
                    persona={pers}
                    cwd={tabCwd}
                    tmuxSessionId={info.sessionId}
                    pinnedSessionId={tel?.pinnedTranscriptId ?? null}
                    preferLiveCli={info.kind === "shell" && !tel?.detectedAgentKind}
                    selectedSourceKey={chatSourceByTab[tabId] ?? "auto"}
                    onSelectSourceKey={(nextKey) =>
                      setChatSourceByTab((prev) => ({ ...prev, [tabId]: nextKey }))
                    }
                    status={tel?.status ?? "ready"}
                    attentionLine={tel?.attentionLine}
                    isDark={isDark}
                    themePreset={themePreset}
                    compact={contentRect.width < 460}
                    onOpenFile={openFileFromTranscript}
                    onCopyText={(text) => {
                      clipboard.copy(text);
                      say({ label: "Copied", detail: `${text.length} chars`, dot: "on" });
                    }}
                    onSendPrompt={async (text) => {
                      if (info.sessionId) {
                        await sendAgentPrompt(info.sessionId, text);
                      } else {
                        clipboard.copy(text);
                        say({ label: "Copied Prompt", detail: "Not a tmux-backed window", dot: "#f59e0b" });
                      }
                    }}
                    onSendKey={async (key) => {
                      if (info.sessionId) await sendAgentKey(info.sessionId, key);
                    }}
                  />
                );
              }

              const attActive = tel?.status === "needs_input";
              const attH = attActive ? 40 : 0;
              const isFocusPane = pane.id === activePaneId || win.id === activeWindow?.id;
              const showStrip = Boolean(info.sessionId) && isFocusPane && promptOpen && contentRect.height >= 220;
              const stripH = showStrip ? 77 : 0;
              const winH = Math.max(80, contentRect.height - attH - stripH);

              return (
                <>
                  {attActive && (
                    <Box x={contentRect.x} y={contentRect.y} width={contentRect.width} height={attH}>
                      <AttentionBanner
                        line={tel?.attentionLine || `${pers.name} awaiting confirmation`}
                        busy={false}
                        compact={contentRect.width < 460}
                        isDark={isDark}
                        onApprove={() => void sendAgentKey(info.sessionId!, "y")}
                        onDeny={() => void sendAgentKey(info.sessionId!, "n")}
                        onStop={() => void sendAgentKey(info.sessionId!, "Escape")}
                      />
                    </Box>
                  )}
                  {contentRect.width > 40 && winH > 40 && (
                    <Window
                      window={win.id}
                      x={contentRect.x}
                      y={contentRect.y + attH}
                      width={contentRect.width}
                      height={winH}
                      radius={0}
                      tiled
                      interactive={!modalCoveringStage}
                      transition={draggingSplit ? undefined : activeTransition}
                      onActivateRequest={() => {
                        setActivePaneId(pane.id);
                        setSelection({ kind: "window", windowId: win.id });
                        focus(win.id);
                      }}
                    />
                  )}
                  {showStrip && info.sessionId && (
                    <Box
                      x={contentRect.x}
                      y={contentRect.y + contentRect.height - stripH}
                      width={contentRect.width}
                      height={stripH}
                    >
                      <AgentActionStrip
                        persona={pers}
                        targetLabel={pers.name}
                        canInteract
                        compact={contentRect.width < 460}
                        isDark={isDark}
                        themePreset={themePreset}
                        promptOpen={promptOpen}
                        onTogglePrompt={() => setPromptOpen((v) => !v)}
                        onQuickAction={async (act) => {
                          if (act.kind === "prompt") await sendAgentPrompt(info.sessionId!, act.value);
                          else await sendAgentKey(info.sessionId!, act.value);
                        }}
                        onSendPrompt={(text) => sendAgentPrompt(info.sessionId!, text)}
                      />
                    </Box>
                  )}
                </>
              );
            }

            const bar = parsed.key.indexOf("|");
            if (!parsed.key.startsWith("p:") || bar < 0) return null;
            const sName = parsed.key.slice(2, bar);
            const pId = parsed.key.slice(bar + 1);
            const resolved = resolveHerdrSelection(herdrState.sessions, sName, pId);
            if (!resolved) return null;
            const hWindow = herdrConsoles.get(parsed.key) ?? null;
            const hKind = herdrAgentKind(resolved.agent?.display_agent || resolved.agent?.agent);
            const hPers = AGENT_PERSONAS[hKind];
            const hCwd = resolved.pane.foreground_cwd || resolved.pane.cwd || activeRepoRoot;

            if (tabId && nativeChatTabs[tabId]) {
              return (
                <AgentChatView
                  key={tabId}
                  x={contentRect.x}
                  y={contentRect.y}
                  width={contentRect.width}
                  height={contentRect.height}
                  persona={hPers}
                  cwd={hCwd}
                  selectedSourceKey={chatSourceByTab[tabId] ?? "auto"}
                  onSelectSourceKey={(nextKey) =>
                    setChatSourceByTab((prev) => ({ ...prev, [tabId]: nextKey }))
                  }
                  status={
                    resolved.pane.agent_status === "blocked"
                      ? "needs_input"
                      : resolved.pane.agent_status === "working"
                        ? "working"
                        : "ready"
                  }
                  attentionLine={
                    resolved.pane.agent_status === "blocked"
                      ? `Herdr pane "${paneName(resolved.pane, resolved.agent)}" needs confirmation`
                      : null
                  }
                  isDark={isDark}
                  themePreset={themePreset}
                  compact={contentRect.width < 460}
                  onOpenFile={openFileFromTranscript}
                  onCopyText={(text) => {
                    clipboard.copy(text);
                    say({ label: "Copied", detail: `${text.length} chars`, dot: "on" });
                  }}
                  onSendPrompt={async (text) => {
                    await sendToPane(resolved.session, resolved.pane.pane_id, text, Boolean(resolved.agent));
                  }}
                  onSendKey={async (key) => {
                    await sendToPane(resolved.session, resolved.pane.pane_id, key, Boolean(resolved.agent));
                  }}
                />
              );
            }

            const attActive = resolved.pane.agent_status === "blocked";
            const attH = attActive ? 40 : 0;
            const isFocusPane =
              pane.id === activePaneId ||
              (selection?.kind === "herdr" && selection.key === parsed.key);
            const showHerdrStrip = isFocusPane && promptOpen && contentRect.height >= 220;
            const stripH = showHerdrStrip ? 77 : 0;
            const winH = Math.max(80, contentRect.height - attH - stripH);

            return (
              <>
                {attActive && (
                  <Box x={contentRect.x} y={contentRect.y} width={contentRect.width} height={attH}>
                    <AttentionBanner
                      line={`Herdr pane "${paneName(resolved.pane, resolved.agent)}" needs confirmation`}
                      busy={false}
                      compact={contentRect.width < 460}
                      isDark={isDark}
                      onApprove={() =>
                        void sendToPane(resolved.session, resolved.pane.pane_id, "y", Boolean(resolved.agent))
                      }
                      onDeny={() =>
                        void sendToPane(resolved.session, resolved.pane.pane_id, "n", Boolean(resolved.agent))
                      }
                      onStop={() =>
                        void sendToPane(resolved.session, resolved.pane.pane_id, "Escape", Boolean(resolved.agent))
                      }
                    />
                  </Box>
                )}
                {hWindow && contentRect.width > 40 && winH > 40 ? (
                  <Window
                    window={hWindow.id}
                    x={contentRect.x}
                    y={contentRect.y + attH}
                    width={contentRect.width}
                    height={winH}
                    radius={0}
                    tiled
                    interactive={!modalCoveringStage}
                    transition={draggingSplit ? undefined : activeTransition}
                    onActivateRequest={() => {
                      setActivePaneId(pane.id);
                      setSelection({
                        kind: "herdr",
                        key: parsed.key as `p:${string}|${string}`,
                        sessionName: sName,
                        paneId: pId,
                      });
                      focus(hWindow.id);
                    }}
                  />
                ) : (
                  <Box
                    x={contentRect.x}
                    y={contentRect.y + attH}
                    width={contentRect.width}
                    height={winH}
                    flexDirection="column"
                    alignItems="center"
                    justifyContent="center"
                    gap={8}
                    fill={p.panel}
                  >
                    <Text size={12.5} weight="bold" color={p.ink}>
                      Attaching Herdr Console…
                    </Text>
                    <Text size={11} color={p.muted}>
                      Connecting borderless terminal to herdr pane
                    </Text>
                  </Box>
                )}
                {showHerdrStrip && (
                  <Box
                    x={contentRect.x}
                    y={contentRect.y + contentRect.height - stripH}
                    width={contentRect.width}
                    height={stripH}
                  >
                    <AgentActionStrip
                      persona={hPers}
                      targetLabel={paneName(resolved.pane, resolved.agent)}
                      canInteract
                      compact={contentRect.width < 460}
                      isDark={isDark}
                      themePreset={themePreset}
                      promptOpen={promptOpen}
                      onTogglePrompt={() => setPromptOpen((v) => !v)}
                      onQuickAction={async (act) => {
                        await sendToPane(
                          resolved.session,
                          resolved.pane.pane_id,
                          act.value,
                          Boolean(resolved.agent),
                        );
                      }}
                      onSendPrompt={async (text) => {
                        await sendToPane(
                          resolved.session,
                          resolved.pane.pane_id,
                          text,
                          Boolean(resolved.agent),
                        );
                      }}
                    />
                  </Box>
                )}
              </>
            );
          }}
        />
      )}

      {/* Collapsible Bottom Terminal / Window Drawer */}
      {showBottomDrawer && bottomDrawerRect && (
        <>
          <Box
            x={bottomDrawerRect.x}
            y={bottomDrawerRect.y}
            width={bottomDrawerRect.width}
            height={drawerBarH}
          >
            <BottomDrawerBar
              isDark={isDark}
              themePreset={themePreset}
              selectedWindowId={effectiveBottomWindow?.id ?? null}
              options={effectiveDrawerTabs}
              onSelectWindow={(id) => {
                setBottomWindowId(id);
                focus(id);
              }}
              onNewShell={() => {
                const meta = launchTrackedAgent("shell", activeCwd);
                say({ label: "Launched Shell", detail: compactPath(meta.cwd), dot: AGENT_PERSONAS.shell.accent });
              }}
              onCloseDrawer={() => setBottomDrawerOpen(false)}
              onContextMenuWindow={openWindowMenu}
            />
          </Box>
          {canMountBottomWindow && effectiveBottomWindow ? (
            <Window
              window={effectiveBottomWindow.id}
              x={bottomDrawerRect.x}
              y={bottomDrawerRect.y + drawerBarH}
              width={bottomDrawerRect.width}
              height={Math.max(60, bottomDrawerRect.height - drawerBarH)}
              radius={0}
              tiled
              interactive={!modalCoveringStage}
              transition={activeTransition}
              onActivateRequest={() => {
                setBottomWindowId(effectiveBottomWindow.id);
                focus(effectiveBottomWindow.id);
              }}
            />
          ) : (
            <Box
              x={bottomDrawerRect.x}
              y={bottomDrawerRect.y + drawerBarH}
              width={bottomDrawerRect.width}
              height={Math.max(60, bottomDrawerRect.height - drawerBarH)}
              flexDirection="column"
              alignItems="center"
              justifyContent="center"
              gap={8}
              fill={p.panel}
            >
              <Text size={12} weight={600} color={p.soft}>
                {effectiveDrawerTabs.length === 0
                  ? "Open a secondary window or launch a Shell to dock here"
                  : "Drawer Paused"}
              </Text>
              {effectiveDrawerTabs.length === 0 && (
                <Button
                  icon={icons.plus}
                  label="Launch Shell"
                  size="small"
                  variant="secondary"
                  onPress={() => {
                    launchTrackedAgent("shell", activeCwd);
                  }}
                />
              )}
            </Box>
          )}
        </>
      )}

      {showBottomDrawer && drawerSplit && (
        <>
          <Rect
            x={drawerSplit.divider.x}
            y={drawerSplit.divider.y}
            width={drawerSplit.divider.width}
            height={drawerSplit.divider.height}
            fill={bottomDragShare !== null || bottomDividerHover ? "#7c8aff" : p.hairline}
            interactive={false}
          />
          <Rect
            x={drawerSplit.divider.x}
            y={drawerSplit.divider.y - Math.floor(drawerDividerHit / 2)}
            width={drawerSplit.divider.width}
            height={drawerDividerHit}
            fill="#ffffff01"
            cursor="ns-resize"
            draggable
            onPointerEnter={() => setBottomDividerHover(true)}
            onPointerLeave={() => {
              if (bottomDragShare === null) setBottomDividerHover(false);
            }}
            onDrag={({ y }) => {
              const topFrac = (y - stageBounds.y) / Math.max(1, stageBounds.height);
              setBottomDragShare(clampDrawerShare(1 - topFrac));
            }}
            onDragEnd={({ y }) => {
              const topFrac = (y - stageBounds.y) / Math.max(1, stageBounds.height);
              setBottomDrawerShare(clampDrawerShare(1 - topFrac));
              setBottomDragShare(null);
              setBottomDividerHover(false);
            }}
          />
        </>
      )}

      {/* Clean Non-Blocking Stage Launch Deck when Empty */}
      {showStartupStudio && (
        <Box x={mainX} y={stageTop} width={mainW} height={stageH}>
          <EmptyStageDeck
            initialTab="studio"
            compact={compact}
            isDark={isDark}
            themePreset={themePreset}
            hasActiveStage={false}
            workspacePath={workspacePath}
            workspaces={mergedWorkspaces}
            sessions={herdrState.sessions}
            orphans={orphans}
            windows={nonHerdrWindows}
            apps={apps}
            onChangeWorkspacePath={(dir) => switchWorkspace(dir)}
            onAddWorkspace={(dir) => void addWorkspace(dir, true)}
            onBrowseWorkspace={() => openFinder("workspace")}
            onLaunchAgent={handleLaunchAgent}
            onStartHerdrSession={(s) => {
              startSession(s);
              say({ label: "Starting Herdr", detail: s.name, dot: "on" });
            }}
            onNewHerdrWorkspace={(s, cwd) => {
              const label = cwd.split("/").filter(Boolean).pop() || "workspace";
              void newWorkspace(s, cwd, label)
                .then((pid) => {
                  const key = paneKey(s.name, pid);
                  setSelection({
                    kind: "herdr",
                    key,
                    sessionName: s.name,
                    paneId: pid,
                  });
                  ensureTabInDock(herdrTabId(key));
                  say({ label: "New Herdr Workspace", detail: label, dot: "on" });
                })
                .catch((err: Error) => say({ label: "Herdr Error", detail: err.message, dot: "#ef4444" }));
            }}
            onJumpHerdrPane={(sessionName, paneId) => {
              const key = paneKey(sessionName, paneId);
              setSelection({
                kind: "herdr",
                key,
                sessionName,
                paneId,
              });
              ensureTabInDock(herdrTabId(key));
            }}
            onReattachOrphan={(orphan) => {
              reattachTmuxSession(orphan.sessionId, orphan.kind, orphan.cwd, isDark);
              setSessionDirs((prev) => ({ ...prev, [orphan.sessionId]: orphan.cwd }));
              say({ label: `Reattached ${AGENT_PERSONAS[orphan.kind].shortName}`, detail: compactPath(orphan.cwd), dot: AGENT_PERSONAS[orphan.kind].accent });
            }}
            onKillOrphan={(sessionId) => {
              void killAgentSession(sessionId).then(() => {
                setOrphans((prev) => prev.filter((o) => o.sessionId !== sessionId));
              });
            }}
            onLaunchPinnedApp={(cmd) => launch(cmd)}
            onLaunchDesktopApp={(id) => launchApplication(id)}
            onFocusWindow={(id) => {
              setSelection({ kind: "window", windowId: id });
              focus(id);
            }}
            onCloseWindow={handleCloseWindow}
            onDismiss={() => setOverlay("none")}
          />
        </Box>
      )}

      {/* Studio Modal */}
      {activeOverlay === "studio" && (
        <Box x={0} y={stageTop} width={output.width} height={stageH}>
          <Rect
            position="absolute"
            x={0}
            y={0}
            width={output.width}
            height={stageH}
            fill={isDark ? "#05070bcc" : "#0f172a36"}
            onPointerDown={() => setOverlay("none")}
          />
          <StudioOverlay
            initialTab="studio"
            compact={compact}
            isDark={isDark}
            themePreset={themePreset}
            hasActiveStage={windows.length > 0 || resolvedHerdr !== null}
            workspacePath={workspacePath}
            workspaces={mergedWorkspaces}
            sessions={herdrState.sessions}
            orphans={orphans}
            windows={nonHerdrWindows}
            apps={apps}
            onChangeWorkspacePath={(dir) => switchWorkspace(dir)}
            onAddWorkspace={(dir) => void addWorkspace(dir, true)}
            onBrowseWorkspace={() => openFinder("workspace")}
            onLaunchAgent={handleLaunchAgent}
            onStartHerdrSession={(s) => {
              startSession(s);
              say({ label: "Starting Herdr", detail: s.name, dot: "on" });
            }}
            onNewHerdrWorkspace={(s, cwd) => {
              const label = cwd.split("/").filter(Boolean).pop() || "workspace";
              void newWorkspace(s, cwd, label).then((pid) => {
                const key = paneKey(s.name, pid);
                setSelection({
                  kind: "herdr",
                  key,
                  sessionName: s.name,
                  paneId: pid,
                });
                ensureTabInDock(herdrTabId(key));
                setOverlay("none");
              });
            }}
            onJumpHerdrPane={(sessionName, paneId) => {
              const key = paneKey(sessionName, paneId);
              setSelection({
                kind: "herdr",
                key,
                sessionName,
                paneId,
              });
              ensureTabInDock(herdrTabId(key));
              setOverlay("none");
            }}
            onReattachOrphan={(orphan) => {
              reattachTmuxSession(orphan.sessionId, orphan.kind, orphan.cwd, isDark);
              setSessionDirs((prev) => ({ ...prev, [orphan.sessionId]: orphan.cwd }));
              setOverlay("none");
              say({ label: `Reattached ${AGENT_PERSONAS[orphan.kind].shortName}`, detail: compactPath(orphan.cwd), dot: AGENT_PERSONAS[orphan.kind].accent });
            }}
            onKillOrphan={(sessionId) => {
              void killAgentSession(sessionId).then(() => {
                setOrphans((prev) => prev.filter((o) => o.sessionId !== sessionId));
              });
            }}
            onLaunchPinnedApp={(cmd) => {
              launch(cmd);
              setOverlay("none");
            }}
            onLaunchDesktopApp={(id) => {
              launchApplication(id);
              setOverlay("none");
            }}
            onFocusWindow={(id) => {
              setSelection({ kind: "window", windowId: id });
              focus(id);
              setOverlay("none");
            }}
            onCloseWindow={handleCloseWindow}
            onDismiss={() => setOverlay("none")}
          />
        </Box>
      )}

      {/* Inbox Drawer */}
      {activeOverlay === "inbox" && (
        <Box x={0} y={stageTop} width={output.width} height={stageH}>
          <Rect
            position="absolute"
            x={0}
            y={0}
            width={output.width}
            height={stageH}
            fill={isDark ? "#05070b99" : "#0f172a30"}
            onPointerDown={() => setOverlay("none")}
          />
          <InboxDrawer
            isDark={isDark}
            themePreset={themePreset}
            items={inboxItems}
            onApproveSession={(sid) => void sendAgentKey(sid, "y")}
            onDenySession={(sid) => void sendAgentKey(sid, "n")}
            onClose={() => setOverlay("none")}
          />
        </Box>
      )}

      {/* Live <Mirror> Mission Control Overview */}
      {activeOverlay === "mission" && (
        <Box x={mainX} y={stageTop} width={mainW} height={stageH}>
          <MissionControlOverlay
            compact={compact}
            isDark={isDark}
            themePreset={themePreset}
            agentWindows={agentWindows}
            otherWindows={otherWindows}
            sessions={herdrState.sessions}
            telemetries={telemetries}
            sessionDirs={sessionDirs}
            activeWindowId={activeWindow?.id ?? null}
            bottomWindowId={effectiveBottomWindow?.id ?? null}
            onFocusWindow={(id) => {
              setSelection({ kind: "window", windowId: id });
              ensureTabInDock(windowTabId(id));
              focus(id);
              setOverlay("none");
            }}
            onDockBottomWindow={(id) => {
              if (compact || isCanvasMode) return;
              setBottomWindowId(id);
              setBottomDrawerOpen(true);
              setOverlay("none");
            }}
            onCloseWindow={handleCloseWindow}
            onApproveSession={(sid) => void sendAgentKey(sid, "y")}
            onDenySession={(sid) => void sendAgentKey(sid, "n")}
            onSelectHerdr={(sName, pid) => {
              const key = paneKey(sName, pid);
              setSelection({
                kind: "herdr",
                key,
                sessionName: sName,
                paneId: pid,
              });
              ensureTabInDock(herdrTabId(key));
              setOverlay("none");
            }}
            onQuickLaunchAgent={(kind) => {
              handleLaunchAgent(kind, activeCwd);
            }}
            onClose={() => setOverlay("none")}
          />
        </Box>
      )}

      {/* Quiet Bottom StatusBar (Desktop / Fold Unfolded) */}
      {!compact && statusBarH > 0 && (() => {
        const focusedDockPane =
          findDockPane(activeDockTree, activePaneId) ?? listDockPanes(activeDockTree)[0] ?? null;
        const activeDockTabId = useDesktopDock ? (focusedDockPane?.activeTab ?? null) : null;
        const activeDockParsed = activeDockTabId ? parseDockTabId(activeDockTabId) : null;
        const activeDisp = activeWindow ? windowSessionDisplay.get(activeWindow.id) : undefined;
        const activeTabIsNonWindow = isCanvasMode
          ? activeCanvasCardId === "code"
          : activeDockParsed?.kind === "code";

        const primaryIcon = activeTabIsNonWindow
          ? icons.code
          : PERSONA_ICONS[activeDisp?.persona.id ?? activePersona.id];
        const primaryTint = activeTabIsNonWindow
          ? "#7c8aff"
          : (activeDisp?.persona.accent ?? activePersona.accent);
        const primaryLabel = activeTabIsNonWindow
          ? "Code"
          : resolvedHerdr
            ? shortText(formatHerdrPaneTitle(resolvedHerdr.pane, resolvedHerdr.agent), 18)
            : (activeDisp?.label ?? activePersona.shortName);
        const primaryDot = activeTabIsNonWindow ? "#94a3b8" : activeStatusCol;
        const primaryPulse =
          !activeTabIsNonWindow &&
          (activeTelemetry?.status === "working" ||
            activeTelemetry?.status === "needs_input" ||
            resolvedHerdr?.pane.agent_status === "working");
        const primaryDetail = activeTabIsNonWindow
          ? undefined
          : activeTelemetry?.status === "working" &&
              activeSessionId &&
              workingSince[activeSessionId]
            ? `${activeStatusText} · ${formatElapsed(nowTick - workingSince[activeSessionId]!)}`
            : activeStatusText;

        // Distinct working sessions (excluding whichever session is already shown in primary)
        const activePrimarySessionId = activeTabIsNonWindow ? null : activeSessionId;
        const otherWorking = workspaceWindows
          .map((w) => ({ win: w, disp: windowSessionDisplay.get(w.id) }))
          .filter(
            (x) =>
              x.disp?.sessionId &&
              x.disp.sessionId !== activePrimarySessionId &&
              x.disp.tel?.status === "working",
          );

        return (
        <Box x={0} y={output.height - statusBarH} width={output.width} height={statusBarH}>
          <StatusBar
            height={statusBarH}
            left={
              <Row gap={4} alignItems="center">
                <StatusBarItem
                  dot={primaryDot}
                  dotPulse={primaryPulse}
                  icon={primaryIcon}
                  iconTint={primaryTint}
                  label={primaryLabel}
                  detail={primaryDetail}
                  onPress={() => {
                    setFinder(null);
                    setOverlay("none");
                    setContextMenu(null);
                    setPaletteOpen(true);
                  }}
                />
                {otherWorking.slice(0, output.width >= 960 ? 2 : 1).map(({ win, disp }) => {
                  const sid = disp!.sessionId!;
                  const started = workingSince[sid];
                  return (
                    <StatusBarItem
                      key={`wrk:${sid}`}
                      dot="#38bdf8"
                      dotPulse
                      icon={PERSONA_ICONS[disp!.persona.id]}
                      iconTint={disp!.persona.accent}
                      label={disp!.label}
                      detail={
                        started
                          ? `Working · ${formatElapsed(nowTick - started)}`
                          : "Working"
                      }
                      onPress={() => {
                        const tId = windowTabId(win.id);
                        ensureTabInDock(tId, compact ? "pane-mobile" : "pane-right");
                        setSelection({ kind: "window", windowId: win.id });
                        focus(win.id);
                      }}
                    />
                  );
                })}
                {otherWorking.length > 2 && (
                  <StatusBarItem
                    dot="#38bdf8"
                    dotPulse
                    label={`+${otherWorking.length - 2} working`}
                    onPress={() => setOverlay("mission")}
                  />
                )}
                <StatusBarItem
                  icon={icons.branch}
                  label={activeBranch ?? "workspace"}
                  onPress={() =>
                    activeRepoSnap?.isRepo
                      ? openBranchMenu(140, output.height - statusBarH - 8)
                      : openFinder("files")
                  }
                >
                  {activeSyncBadge && (
                    <Text size={10.5} color={p.muted} maxLines={1}>
                      {activeSyncBadge}
                    </Text>
                  )}
                  {diffStat.files > 0 && (
                    <Row gap={4} alignItems="center">
                      {diffStat.insertions > 0 && (
                        <Text size={10.5} weight={600} color="#34d399" maxLines={1}>
                          {`+${diffStat.insertions}`}
                        </Text>
                      )}
                      {diffStat.deletions > 0 && (
                        <Text size={10.5} weight={600} color="#f87171" maxLines={1}>
                          {`-${diffStat.deletions}`}
                        </Text>
                      )}
                      <Text size={10.5} color={p.faint} maxLines={1}>
                        {`${diffStat.files}f`}
                      </Text>
                    </Row>
                  )}
                </StatusBarItem>
                {urgentCount > 0 && (
                  <StatusBarItem
                    dot="#f59e0b"
                    dotPulse
                    icon={icons.inbox}
                    iconTint="#f59e0b"
                    label={`${urgentCount} waiting`}
                    onPress={() => {
                      setFinder(null);
                      setOverlay("inbox");
                    }}
                  />
                )}
              </Row>
            }
            right={
              <Row gap={4} alignItems="center">
                {!isCanvasMode && (activeSessionId || resolvedHerdr) && (
                  <StatusBarItem
                    icon={icons.chevRight}
                    label="Prompt"
                    active={promptOpen}
                    onPress={() => setPromptOpen((v) => !v)}
                  />
                )}
                {!isCanvasMode && (listDockPanes(activeDockTree).length > 2 || !findTabPane(activeDockTree, "code")) && (
                  <StatusBarItem
                    icon={icons.grid}
                    label="Reset Layout"
                    onPress={resetDockLayout}
                  />
                )}
              </Row>
            }
          />
        </Box>
        );
      })()}

      </Screen>

      {/* Sibling Overlays rendered above <Web> and <Window> */}
      <Screen output={output.name}>
        {backgroundUrgent && !modalCoveringStage && (
          <Box
            x={compact ? 10 : output.width - 376}
            y={headerH + 10}
            width={compact ? Math.max(220, output.width - 20) : 364}
          >
            <GlobalApprovalBanner
              isDark={isDark}
              themePreset={themePreset}
              compact={compact}
              title={backgroundUrgent.item.title}
              detail={backgroundUrgent.item.detail}
              personaIcon={icons.inbox}
              personaAccent="#f59e0b"
              canQuickReply={Boolean(backgroundUrgent.item.sessionId)}
              onApprove={() => {
                if (backgroundUrgent.item.sessionId) {
                  void sendAgentKey(backgroundUrgent.item.sessionId, "y");
                }
              }}
              onDeny={() => {
                if (backgroundUrgent.item.sessionId) {
                  void sendAgentKey(backgroundUrgent.item.sessionId, "n");
                }
              }}
              onJump={backgroundUrgent.item.onJump}
              onDismiss={() =>
                setDismissedApprovals((prev) => ({
                  ...prev,
                  [backgroundUrgent.dismissKey]: true,
                }))
              }
            />
          </Box>
        )}
        <CommandPalette
          open={paletteOpen}
          bounds={{ x: 0, y: 0, width: output.width, height: output.height }}
          commands={paletteCommands}
          onClose={() => setPaletteOpen(false)}
        />
        <BroadcastModal
          open={broadcastOpen}
          bounds={{ x: 0, y: 0, width: output.width, height: output.height }}
          compact={compact}
          isDark={isDark}
          themePreset={themePreset}
          targets={broadcastTargets}
          onSend={handleBroadcastSend}
          onClose={() => setBroadcastOpen(false)}
        />
        <AddWorkspaceModal
          open={addWorkspaceOpen}
          bounds={{ x: 0, y: 0, width: output.width, height: output.height }}
          compact={compact}
          isDark={isDark}
          themePreset={themePreset}
          initialPath={activeWorkspaceKey}
          existingWorkspaces={knownWorkspacePaths}
          onAdd={addWorkspace}
          onBrowse={() => openFinder("workspace")}
          onClose={() => setAddWorkspaceOpen(false)}
        />
        <Menu
          open={contextMenu !== null}
          x={contextMenu?.x ?? 0}
          y={contextMenu?.y ?? 0}
          width={contextMenu?.width}
          bounds={{ x: 0, y: 0, width: output.width, height: output.height }}
          title={contextMenu?.title}
          items={contextMenu?.items ?? []}
          onClose={() => setContextMenu(null)}
        />
      </Screen>

      {/* Dark/Light Fuzzy Finder / Quick Switcher rendered on top in its own sibling Screen */}
      <FinderOverlay
        output={output}
        open={finder}
        root={activeRepoRoot}
        recent={recentFiles[activeRepoRoot] ?? []}
        projects={finderProjects}
        dark={isDark}
        onGo={handleFinderGo}
        onClose={() => setFinder(null)}
      />

      {/* Global Drag Ghost & Drop Previews floated in topmost sibling Screen */}
      <Screen output={output.name}>
        <DragOverlay bounds={{ x: 0, y: 0, width: output.width, height: output.height }} />
      </Screen>
    </>
  );
}

export default function AgentWorkbenchWorld() {
  const outputs = useOutputs();
  const [themePreset, setThemePreset] = usePersistentState<ThemePresetId>(
    "agents.themePreset",
    "obsidian",
  );
  const [density, setDensity] = usePersistentState<Density>("agents.density", "compact");
  const [toast, say] = useToast(2200);
  const isDark = themePreset === "obsidian" || themePreset === "slate";
  const activeTheme = useMemo(() => {
    const base =
      themePreset === "slate"
        ? slateTheme
        : themePreset === "light"
          ? crispLightTheme
          : themePreset === "paper"
            ? paperTheme
            : obsidianTheme;
    return withDensity(base, density);
  }, [themePreset, density]);
  const p = getShellPalette(themePreset);
  const mountedTheme = useRef(false);

  useEffect(() => {
    if (!mountedTheme.current) {
      mountedTheme.current = true;
      return;
    }
    syncFootThemes(isDark);
  }, [isDark]);

  return (
    <ThemeProvider theme={activeTheme}>
      <DragProvider>
        <Background fill={p.bg} />
        {outputs.map((output) => (
          <WorkbenchOutput
            key={output.name}
            output={output}
            themePreset={themePreset}
            isDark={isDark}
            density={density}
            onChangeThemePreset={setThemePreset}
            onToggleDensity={() => setDensity((d) => (d === "compact" ? "comfortable" : "compact"))}
            say={say}
          />
        ))}
        <Toast message={toast} />
      </DragProvider>
    </ThemeProvider>
  );
}
