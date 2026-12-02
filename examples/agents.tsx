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
  type SplitOrientation,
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
  LeftPaneTabBar,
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
  buildWorkspaceMenuItems,
  expandWorkspacePath,
  mergeWorkspaceOptions,
  normalizeDir,
  resolveOwnerWorkspace,
} from "./agents/workspace.js";
import { AGENT_PERSONAS, parseAgentAppId, type AgentKind } from "./agents/personas.js";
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
import {
  ensurePlannotatorInbox,
  ensurePlannotatorOpener,
  launchPlannotatorAnnotate,
  launchPlannotatorReview,
  listPlannotatorSessions,
  mergePlannotatorSessions,
  parsePlannotatorTabId,
  plannotatorTabId,
  sessionIdFromUrl,
  stopPlannotatorSession,
  watchPlannotatorRequests,
  type PlannotatorDecision,
  type PlannotatorOpenRequest,
  type PlannotatorSession,
} from "./agents/plannotator.js";

type SplitMode = "code" | "split" | "console";
type OverlayKind = "none" | "studio" | "apps" | "inbox" | "mission";

const paneSpring = spring({ duration: 0.18, bounce: 0 });

function clampShare(s: number): number {
  return Math.min(0.75, Math.max(0.25, s));
}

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
  | { kind: "plannotator"; sessionId: string }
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
  const planId = parsePlannotatorTabId(tabId);
  if (planId) return { kind: "plannotator", sessionId: planId };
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
  const [splitMode, setSplitMode] = usePersistentState<SplitMode>("agents.splitMode", "split");
  const [splitOrientation, setSplitOrientation] = usePersistentState<SplitOrientation>(
    "agents.splitOrientation",
    "horizontal",
  );
  const [splitShare, setSplitShare] = usePersistentState("agents.splitShare", 0.48);
  const [dragShare, setDragShare] = useState<number | null>(null);
  const [liveDockSplit, setLiveDockSplit] = useState<{ id: string; ratio: number } | null>(null);
  const [dividerHover, setDividerHover] = useState(false);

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

  const [tabOrder, setTabOrder] = usePersistentState<number[]>("agents.tabOrder", []);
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
  const [activePaneByWs, setActivePaneByWs] = useState<Record<string, string>>({});
  const [selectionByWs, setSelectionByWs] = useState<Record<string, WorkbenchSelection | null>>({});
  const [leftWindowId, setLeftWindowId] = useState<number | null>(null);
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
  const [attentionBusy, setAttentionBusy] = useState(false);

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
  const [plannotatorPolled, setPlannotatorPolled] = useState<PlannotatorSession[]>([]);
  const [plannotatorPending, setPlannotatorPending] = useState<PlannotatorOpenRequest[]>([]);
  const [plannotatorInbox, setPlannotatorInbox] = useState<PlannotatorSession | null>(null);
  const seenPlannotatorIdsRef = useRef<Set<string>>(new Set());
  const plannotatorCleanupRef = useRef<Array<() => void>>([]);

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
  const effectiveSplit: SplitMode =
    compact && splitMode === "split" ? "console" : splitMode;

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

  const nonHerdrWindows = useMemo(() => {
    const raw = [...agentWindows, ...otherWindows];
    if (tabOrder.length === 0) return raw;
    const rank = new Map<number, number>();
    tabOrder.forEach((id, i) => rank.set(id, i));
    return [...raw].sort((a, b) => {
      const ra = rank.get(a.id);
      const rb = rank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return 0;
    });
  }, [agentWindows, otherWindows, tabOrder]);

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
    setSplitMode("split");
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

  const plannotatorSessions = useMemo(
    () =>
      mergePlannotatorSessions({
        polled: plannotatorPolled,
        pendingOpens: plannotatorPending,
        inboxSession: plannotatorInbox,
        now: nowTick,
      }),
    [plannotatorPolled, plannotatorPending, plannotatorInbox, nowTick],
  );

  const plannotatorById = useMemo(
    () => new Map(plannotatorSessions.map((s) => [s.id, s])),
    [plannotatorSessions],
  );

  const activeEphemeralReviews = useMemo(
    () => plannotatorSessions.filter((s) => s.ephemeral),
    [plannotatorSessions],
  );

  useEffect(() => {
    const validWinIds = new Set(nonHerdrWindows.map((w) => w.id));
    const validPlanIds = new Set(plannotatorSessions.map((s) => s.id));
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
        if (parsed.kind === "plannotator") return validPlanIds.has(parsed.sessionId);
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
    plannotatorSessions,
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

  // Clear left comparison tab if the window closed, changed workspace, or became active primary window.
  useEffect(() => {
    if (
      leftWindowId !== null &&
      (!workspaceWindows.some((w) => w.id === leftWindowId) || activeWindow?.id === leftWindowId)
    ) {
      setLeftWindowId(null);
    }
  }, [leftWindowId, workspaceWindows, activeWindow?.id]);

  const leftCompareWindow = useMemo(
    () => (leftWindowId !== null ? workspaceWindows.find((w) => w.id === leftWindowId) ?? null : null),
    [leftWindowId, workspaceWindows],
  );

  // Maintain valid bottom drawer window distinct from activeWindow and leftCompareWindow.
  useEffect(() => {
    if (
      bottomWindowId !== null &&
      (!workspaceWindows.some((w) => w.id === bottomWindowId) ||
        activeWindow?.id === bottomWindowId ||
        leftCompareWindow?.id === bottomWindowId)
    ) {
      setBottomWindowId(null);
    }
  }, [bottomWindowId, workspaceWindows, activeWindow?.id, leftCompareWindow?.id]);

  const drawerWindows = useMemo(
    () =>
      workspaceWindows.filter(
        (w) => w.id !== activeWindow?.id && w.id !== leftCompareWindow?.id,
      ),
    [workspaceWindows, activeWindow?.id, leftCompareWindow?.id],
  );

  const bottomWindow = useMemo(() => {
    if (compact || !bottomDrawerOpen) return null;
    if (bottomWindowId !== null) {
      const found = drawerWindows.find((w) => w.id === bottomWindowId);
      if (found) return found;
    }
    return drawerWindows[0] ?? null;
  }, [compact, bottomDrawerOpen, bottomWindowId, drawerWindows]);

  const reorderWindowTab = (windowId: number, delta: -1 | 1) => {
    const ids = nonHerdrWindows.map((w) => w.id);
    const idx = ids.indexOf(windowId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
    const copy = [...ids];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved!);
    setTabOrder(copy);
  };

  const compareTabs = useMemo<LeftTabOption[]>(() => {
    return workspaceWindows
      .filter((w) => w.id !== activeWindow?.id)
      .slice(0, 4)
      .map((w) => {
        const parsed = parseAgentAppId(w.appId, w.title);
        const pers = AGENT_PERSONAS[parsed.kind];
        return {
          id: w.id,
          icon: PERSONA_ICONS[parsed.kind],
          accent: pers.accent,
          label: parsed.kind !== "app" ? pers.shortName : shortText(w.title || w.appId || "Window", 14),
        };
      });
  }, [workspaceWindows, activeWindow?.id]);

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
    setLeftWindowId(null);
    if (effectiveSplit === "console") {
      setSplitMode(compact ? "code" : "split");
    }
  };

  const plannotatorCtxRef = useRef({
    activeWorkspaceKey,
    knownWorkspacePaths,
    compact,
    activeSessionId: activeSessionId as string | null,
    activePersonaName: activePersona.name,
  });
  plannotatorCtxRef.current = {
    activeWorkspaceKey,
    knownWorkspacePaths,
    compact,
    activeSessionId,
    activePersonaName: activePersona.name,
  };

  const openPlannotatorTab = (sessionId: string, targetPath?: string | null) => {
    const ctx = plannotatorCtxRef.current;
    const owner = targetPath
      ? resolveOwnerWorkspace(targetPath, ctx.knownWorkspacePaths, ctx.activeWorkspaceKey)
      : ctx.activeWorkspaceKey;
    if (owner !== ctx.activeWorkspaceKey) setWorkspacePath(owner);
    ensureTabInDock(plannotatorTabId(sessionId), ctx.compact ? "pane-mobile" : "pane-left", owner);
    if (!ctx.compact) setSplitMode("split");
  };

  const handlePlannotatorDecision = (label: string, decision: PlannotatorDecision) => {
    const feedback = decision.message.trim();
    if (decision.decision === "annotated" && feedback) {
      const targetSession = plannotatorCtxRef.current.activeSessionId;
      if (targetSession) {
        void sendAgentPrompt(targetSession, feedback);
        say({
          label: "Sent Review Feedback",
          detail: plannotatorCtxRef.current.activePersonaName,
          dot: "on",
        });
      } else {
        clipboard.set(feedback);
        say({ label: "Review Feedback Copied", detail: label, dot: "on" });
      }
    } else if (decision.decision === "approved") {
      say({ label: "Approved", detail: label, dot: "on" });
    }
  };

  const handleOpenPlannotatorReview = () => {
    setFinder(null);
    setOverlay("none");
    setContextMenu(null);
    const dir = activeRepoRoot;
    const handle = launchPlannotatorReview(
      dir,
      (d) => handlePlannotatorDecision("Diff Review", d),
      (err) => say({ label: "Plannotator Error", detail: shortText(err, 64), dot: "#f59e0b" }),
    );
    plannotatorCleanupRef.current.push(handle.kill);
    say({ label: "Opening Diff Review", detail: compactPath(dir), dot: "#34d399" });
  };

  const handleOpenPlannotatorAnnotate = () => {
    setFinder(null);
    setOverlay("none");
    setContextMenu(null);
    const rel = chosenFiles[activeRepoRoot];
    const target = rel ? insideProject(activeRepoRoot, rel) ?? activeRepoRoot : activeRepoRoot;
    const title = rel ? rel.split("/").pop() ?? rel : compactPath(activeRepoRoot);
    const handle = launchPlannotatorAnnotate(
      target,
      activeRepoRoot,
      (d) => handlePlannotatorDecision(`Annotate · ${title}`, d),
      (err) => say({ label: "Plannotator Error", detail: shortText(err, 64), dot: "#f59e0b" }),
    );
    plannotatorCleanupRef.current.push(handle.kill);
    say({ label: "Opening Annotator", detail: title, dot: "#34d399" });
  };

  const handleOpenPlannotatorInbox = () => {
    setFinder(null);
    setOverlay("none");
    setContextMenu(null);
    void ensurePlannotatorInbox().then((session) => {
      if (!session) {
        say({ label: "Plannotator Inbox Unavailable", detail: "Check ~/.local/bin/plannotator", dot: "#f59e0b" });
        return;
      }
      setPlannotatorInbox(session);
      openPlannotatorTab(session.id);
    });
  };

  const openReviewMenu = (x: number, y: number) => {
    const currentFile = chosenFiles[activeRepoRoot];
    const items: (MenuItem | "separator")[] = [
      {
        label: "Review Git Diff",
        icon: icons.check,
        shortcut: "Super+Shift+R",
        onSelect: handleOpenPlannotatorReview,
      },
      {
        label: currentFile ? `Annotate ${shortText(currentFile.split("/").pop() ?? currentFile, 22)}` : "Annotate Workspace Folder",
        icon: icons.code,
        onSelect: handleOpenPlannotatorAnnotate,
      },
      {
        label: "Open Review Inbox",
        icon: icons.inbox,
        onSelect: handleOpenPlannotatorInbox,
      },
    ];
    if (activeEphemeralReviews.length > 0) {
      items.push("separator");
      for (const s of activeEphemeralReviews) {
        items.push({
          label: `Focus: ${shortText(s.label, 24)}`,
          icon: s.mode === "plan" ? icons.inbox : icons.check,
          onSelect: () => openPlannotatorTab(s.id, s.target || null),
        });
      }
    }
    setContextMenu({ x, y, width: 256, title: "Plannotator", items });
  };

  useEffect(() => {
    let alive = true;
    void ensurePlannotatorOpener();

    const refreshSessions = async () => {
      const list = await listPlannotatorSessions();
      if (!alive) return;
      setPlannotatorPolled(list);
      for (const s of list) {
        if (!seenPlannotatorIdsRef.current.has(s.id)) {
          seenPlannotatorIdsRef.current.add(s.id);
          openPlannotatorTab(s.id, s.target || null);
        }
      }
      const liveIds = new Set(list.map((s) => s.id));
      for (const id of [...seenPlannotatorIdsRef.current]) {
        if (!liveIds.has(id)) seenPlannotatorIdsRef.current.delete(id);
      }
    };

    const stopWatch = watchPlannotatorRequests((req) => {
      if (!alive) return;
      const id = sessionIdFromUrl(req.url, "plan");
      seenPlannotatorIdsRef.current.add(id);
      setPlannotatorPending((prev) => [
        ...prev.filter((p) => p.url !== req.url && Date.now() - p.ts < 8000),
        req,
      ]);
      openPlannotatorTab(id, req.cwd || null);
      void refreshSessions();
    });

    void refreshSessions();
    const poll = setInterval(() => {
      void refreshSessions();
    }, 2000);

    return () => {
      alive = false;
      stopWatch();
      clearInterval(poll);
      for (const kill of plannotatorCleanupRef.current) kill();
      plannotatorCleanupRef.current = [];
    };
  }, []);

  const inboxItems = useMemo<InboxItem[]>(() => {
    const items: InboxItem[] = [];
    for (const s of activeEphemeralReviews) {
      items.push({
        id: `plan:${s.id}`,
        title: s.mode === "plan" ? `${s.label} awaiting approval` : s.label,
        detail: s.target ? compactPath(s.target) : s.url,
        tone: s.mode === "plan" ? "blocked" : "done",
        onJump: () => {
          openPlannotatorTab(s.id, s.target || null);
          setOverlay("none");
        },
      });
    }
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
  }, [agentWindows, telemetries, herdrState.sessions, activeWorkspaceKey, sessionWorkspaces, windowWorkspaces, knownWorkspacePaths, activeEphemeralReviews]);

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

  const handleQuickAction = async (act: { kind: "prompt" | "key"; value: string }) => {
    if (resolvedHerdr) {
      const err = await sendToPane(
        resolvedHerdr.session,
        resolvedHerdr.pane.pane_id,
        act.value,
        Boolean(resolvedHerdr.agent),
      );
      if (err) say({ label: "Pane Error", detail: err, dot: "#ef4444" });
      return;
    }
    if (!activeSessionId) return;
    setAttentionBusy(true);
    try {
      if (act.kind === "prompt") await sendAgentPrompt(activeSessionId, act.value);
      else await sendAgentKey(activeSessionId, act.value);
    } finally {
      setAttentionBusy(false);
    }
  };

  const handleSendPrompt = async (text: string) => {
    if (resolvedHerdr) {
      const err = await sendToPane(resolvedHerdr.session, resolvedHerdr.pane.pane_id, text, Boolean(resolvedHerdr.agent));
      if (err) say({ label: "Send Failed", detail: err, dot: "#ef4444" });
      return;
    }
    if (activeSessionId) {
      await sendAgentPrompt(activeSessionId, text);
    }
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

  const hasInteractiveControls = Boolean(activeSessionId || resolvedHerdr) && promptOpen;
  const controlFooterH = hasInteractiveControls ? 77 : 0;

  const showBottomDrawer = !compact && !shortHeight && bottomDrawerOpen && !showStartupStudio;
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

  const useDesktopDock = !showStartupStudio && (compact || effectiveSplit === "split");
  const dockTabBarH = compact ? 38 : foldUnfolded || portrait ? 36 : 30;
  const dockDividerHit = compact ? 22 : foldUnfolded || portrait ? 18 : 9;
  const legacySplitHit = compact ? 22 : foldUnfolded || portrait ? 18 : 11;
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

  const dockPlannotatorPanes = useMemo(() => {
    const map = new Map<string, (NonNullable<typeof dockLayout>["panes"])[number]>();
    if (!dockLayout) return map;
    for (const lp of dockLayout.panes) {
      if (!lp.pane.activeTab) continue;
      const planId = parsePlannotatorTabId(lp.pane.activeTab);
      if (planId) map.set(planId, lp);
    }
    return map;
  }, [dockLayout]);

  const openPlannotatorSessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pane of listDockPanes(activeDockTree)) {
      for (const tabId of pane.tabs) {
        const planId = parsePlannotatorTabId(tabId);
        if (planId) ids.add(planId);
      }
    }
    return ids;
  }, [activeDockTree]);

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
  const effectiveDrawerWindows = useDesktopDock ? dockDrawerWindows : drawerWindows;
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

  const liveShare = clampShare(dragShare ?? splitShare);
  const primarySplit =
    effectiveSplit === "split"
      ? computeSplitRects(topStageRect, splitOrientation, liveShare, {
          minFirst: splitOrientation === "horizontal" ? 200 : 160,
          minSecond: splitOrientation === "horizontal" ? 200 : 150,
        })
      : null;

  const codeRect =
    effectiveSplit === "code"
      ? topStageRect
      : primarySplit
        ? primarySplit.first
        : { x: topStageRect.x, y: topStageRect.y, width: 0, height: 0 };

  const consoleRect =
    effectiveSplit === "console"
      ? topStageRect
      : primarySplit
        ? primarySplit.second
        : { x: topStageRect.x, y: topStageRect.y, width: 0, height: 0 };

  const isAttentionActive =
    activeTelemetry?.status === "needs_input" ||
    resolvedHerdr?.pane.agent_status === "blocked";
  const attentionH = isAttentionActive ? 40 : 0;

  const showLeftPane = !showStartupStudio && effectiveSplit !== "console" && codeRect.width > 40 && codeRect.height > 40;
  const showLeftTabs = showLeftPane && (compareTabs.length > 0 || leftCompareWindow !== null);
  const leftTabsH = showLeftTabs ? 30 : 0;
  const showCodeViewer = showLeftPane && leftCompareWindow === null;
  const codeInteractive = showCodeViewer && !modalCoveringStage;
  const canMountLeftWindow = showLeftPane && leftCompareWindow !== null;

  const windowBox = {
    x: consoleRect.x,
    y: consoleRect.y + attentionH,
    width: Math.max(120, consoleRect.width),
    height: Math.max(100, consoleRect.height - attentionH - controlFooterH),
  };

  const canMountWindow =
    !showStartupStudio &&
    activeWindow !== null &&
    effectiveSplit !== "code" &&
    consoleRect.width > 40 &&
    consoleRect.height > 40;

  const drawerBarH = 28;
  const canMountBottomWindow =
    showBottomDrawer &&
    bottomDrawerRect !== null &&
    effectiveBottomWindow !== null &&
    bottomDrawerRect.height > drawerBarH + 40;

  const activeTransition =
    dragShare === null && bottomDragShare === null ? paneSpring : undefined;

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
        ...(!compact
          ? [
              {
                label: bottomDrawerOpen ? "Hide Bottom Drawer" : "Show Bottom Drawer",
                icon: icons.shell,
                onSelect: () => setBottomDrawerOpen((v) => !v),
              },
              {
                label:
                  effectiveSplit === "split"
                    ? "Maximize Active Pane"
                    : "Restore Split View",
                icon: icons.split,
                onSelect: () =>
                  setSplitMode((m) => (m === "split" ? "console" : "split")),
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
    const idx = workspaceWindows.findIndex((w) => w.id === windowId);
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
        {
          label: leftWindowId === windowId ? "Show Code Viewer in Left Pane" : "Compare in First Pane",
          icon: icons.split,
          onSelect: () => {
            if (leftWindowId === windowId) {
              setLeftWindowId(null);
            } else {
              setLeftWindowId(windowId);
              if (effectiveSplit === "console" && !compact) setSplitMode("split");
              focus(windowId);
            }
          },
        },
        ...(!compact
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
        ...(idx > 0
          ? [
              {
                label: "Move Tab Left",
                icon: icons.chevLeft,
                onSelect: () => reorderWindowTab(windowId, -1),
              },
            ]
          : []),
        ...(idx >= 0 && idx < workspaceWindows.length - 1
          ? [
              {
                label: "Move Tab Right",
                icon: icons.chevRight,
                onSelect: () => reorderWindowTab(windowId, 1),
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
        id: "plannotator-review",
        title: "Plannotator: Review Git Diff",
        subtitle: compactPath(activeRepoRoot),
        category: "Review",
        icon: icons.check,
        shortcut: "Super+Shift+R",
        onSelect: handleOpenPlannotatorReview,
      },
      {
        id: "plannotator-annotate",
        title: "Plannotator: Annotate Current File",
        subtitle: chosenFiles[activeRepoRoot] ?? compactPath(activeRepoRoot),
        category: "Review",
        icon: icons.code,
        onSelect: handleOpenPlannotatorAnnotate,
      },
      {
        id: "plannotator-inbox",
        title: "Plannotator: Open Review Inbox",
        subtitle: "Unified async plan, diff, and question inbox",
        category: "Review",
        icon: icons.inbox,
        onSelect: handleOpenPlannotatorInbox,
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
      {
        id: "toggle-bottom-drawer",
        title: bottomDrawerOpen ? "Hide Bottom Terminal Drawer" : "Show Bottom Terminal Drawer",
        category: "View",
        icon: icons.shell,
        shortcut: "Super+grave",
        onSelect: () => {
          if (compact) return;
          setOverlay("none");
          setBottomDrawerOpen((v) => !v);
        },
      },
      {
        id: "toggle-split-orientation",
        title: splitOrientation === "horizontal" ? "Split Vertically (Top / Bottom)" : "Split Horizontally (Side by Side)",
        category: "View",
        icon: icons.split,
        shortcut: "Super+Shift+V",
        onSelect: () => {
          setSplitMode("split");
          setSplitOrientation((o) => (o === "horizontal" ? "vertical" : "horizontal"));
        },
      },
      {
        id: "cycle-layout",
        title: "Cycle Split / Code / Console Layout",
        category: "View",
        icon: icons.split,
        shortcut: "Super+S",
        onSelect: () =>
          setSplitMode((m) =>
            compact
              ? m === "console"
                ? "code"
                : "console"
              : m === "split"
                ? "console"
                : m === "console"
                  ? "code"
                  : "split",
          ),
      },
      {
        id: "open-code-dock-tab",
        title: "Focus or Reopen Code Viewer Tab",
        category: "View",
        icon: icons.code,
        onSelect: () => {
          ensureTabInDock("code", compact ? "pane-mobile" : "pane-left");
          if (!compact) setSplitMode("split");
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
    activeRepoRoot,
    activeCwd,
    compact,
    density,
    urgentCount,
    themePreset,
    bottomDrawerOpen,
    splitOrientation,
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
      <Shortcut keys="Super+Shift+R" onPress={handleOpenPlannotatorReview} />
      <Shortcut keys="Super+1" onPress={() => handleLaunchAgent("claude", activeCwd)} />
      <Shortcut keys="Super+2" onPress={() => handleLaunchAgent("codex", activeCwd)} />
      <Shortcut keys="Super+3" onPress={() => handleLaunchAgent("antigravity", activeCwd)} />
      <Shortcut keys="Super+4" onPress={() => handleLaunchAgent("opencode", activeCwd)} />
      <Shortcut keys="Super+T" onPress={() => handleLaunchAgent("shell", activeCwd)} />
      <Shortcut keys="Super+N" onPress={() => { setFinder(null); setOverlay((o) => (o === "inbox" ? "none" : "inbox")); }} />
      <Shortcut keys="Super+G" onPress={() => { setFinder(null); setPaletteOpen(false); setContextMenu(null); setOverlay((o) => (o === "mission" ? "none" : "mission")); }} />
      <Shortcut keys="Super+grave" onPress={() => { if (!compact) { setOverlay("none"); setBottomDrawerOpen((v) => !v); } }} />
      <Shortcut keys="Super+Shift+V" onPress={() => { setSplitMode("split"); setSplitOrientation((o) => (o === "horizontal" ? "vertical" : "horizontal")); }} />
      <Shortcut
        keys="Super+S"
        onPress={() =>
          setSplitMode((m) =>
            compact ? (m === "console" ? "code" : "console") : m === "split" ? "console" : m === "console" ? "code" : "split",
          )
        }
      />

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
                  icon={icons.check}
                  label={activeEphemeralReviews.length > 0 ? String(activeEphemeralReviews.length) : undefined}
                  isDark={isDark}
                  themePreset={themePreset}
                  active={contextMenu?.title === "Plannotator" || dockPlannotatorPanes.size > 0}
                  onPress={() => {
                    if (contextMenu?.title === "Plannotator") setContextMenu(null);
                    else openReviewMenu(Math.max(10, output.width - 280), headerH + 6);
                  }}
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
                <ToolbarButton
                  icon={icons.check}
                  label={
                    output.width >= 680
                      ? activeEphemeralReviews.length > 0
                        ? `Review (${activeEphemeralReviews.length})`
                        : "Review"
                      : activeEphemeralReviews.length > 0
                        ? String(activeEphemeralReviews.length)
                        : undefined
                  }
                  isDark={isDark}
                  themePreset={themePreset}
                  active={contextMenu?.title === "Plannotator" || dockPlannotatorPanes.size > 0}
                  onPress={() => {
                    if (contextMenu?.title === "Plannotator") setContextMenu(null);
                    else openReviewMenu(Math.max(12, output.width - 280), headerH + 6);
                  }}
                />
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

      {/* Desktop Legacy Left Tabs (non-dock fallback only) */}
      {!useDesktopDock && showLeftTabs && (
        <Box x={codeRect.x} y={codeRect.y} width={codeRect.width} height={leftTabsH}>
          <LeftPaneTabBar
            isDark={isDark}
            themePreset={themePreset}
            selectedWindowId={leftCompareWindow?.id ?? null}
            compareTabs={compareTabs}
            onSelectCode={() => setLeftWindowId(null)}
            onSelectWindow={(id) => {
              setLeftWindowId(id);
              focus(id);
            }}
            onCloseWindow={handleCloseWindow}
            onContextMenuWindow={openWindowMenu}
          />
        </Box>
      )}

      {/* Persistent Real CodeMirror 6 <Web> Code & Diff Viewer */}
      {!showStartupStudio && (
        <Web
          src={codeViewerPage}
          x={
            useDesktopDock
              ? (dockCodePane ? dockCodePane.rect.x : topStageRect.x)
              : codeRect.x
          }
          y={
            useDesktopDock
              ? (dockCodePane ? dockCodePane.rect.y + dockTabBarH : topStageRect.y + dockTabBarH)
              : codeRect.y + leftTabsH
          }
          width={
            useDesktopDock
              ? Math.max(
                  80,
                  dockCodePane ? dockCodePane.rect.width : Math.round(topStageRect.width * 0.48),
                )
              : Math.max(
                  80,
                  codeRect.width > 0 ? codeRect.width : Math.round(topStageRect.width * liveShare),
                )
          }
          height={
            useDesktopDock
              ? Math.max(
                  80,
                  (dockCodePane ? dockCodePane.rect.height : topStageRect.height) - dockTabBarH,
                )
              : Math.max(
                  80,
                  (codeRect.height > 0 ? codeRect.height : topStageRect.height) - leftTabsH,
                )
          }
          opacity={useDesktopDock ? (dockCodePane !== null ? 1 : 0) : showCodeViewer ? 1 : 0}
          interactive={useDesktopDock ? dockCodePane !== null && !modalCoveringStage : codeInteractive}
          transition={liveDockSplit ? undefined : activeTransition}
          props={{
            root: activeRepoRoot,
            title: activeRepoRoot.split("/").pop() ?? "",
            seq: viewerSeq,
            path: chosenFiles[activeRepoRoot] ?? null,
            jump: jump && jump.root === activeRepoRoot ? jump : null,
            treeOpen,
            dark: isDark,
            themePreset,
            reply: channel.reply,
          }}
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
      )}

      {/* Persistent Plannotator <Web> Review / Plan / Inbox Tabs */}
      {!showStartupStudio &&
        useDesktopDock &&
        plannotatorSessions
          .filter((s) => openPlannotatorSessionIds.has(s.id))
          .map((s) => {
            const activePane = dockPlannotatorPanes.get(s.id) ?? null;
            const rx = activePane ? activePane.rect.x : topStageRect.x;
            const ry = activePane ? activePane.rect.y + dockTabBarH : topStageRect.y + dockTabBarH;
            const rw = Math.max(
              80,
              activePane ? activePane.rect.width : Math.round(topStageRect.width * 0.48),
            );
            const rh = Math.max(
              80,
              (activePane ? activePane.rect.height : topStageRect.height) - dockTabBarH,
            );
            return (
              <Web
                key={`plannotator:${s.id}`}
                src={s.url}
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                opacity={activePane !== null ? 1 : 0}
                interactive={activePane !== null && !modalCoveringStage}
                transition={liveDockSplit ? undefined : activeTransition}
              />
            );
          })}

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
            if (parsed.kind === "plannotator") {
              const session = plannotatorById.get(parsed.sessionId);
              if (!session) return null;
              return {
                id: tabId,
                label: shortText(session.label, 20),
                icon: session.mode === "inbox" ? icons.inbox : icons.check,
                iconTint:
                  session.mode === "plan"
                    ? "#f59e0b"
                    : session.mode === "inbox"
                      ? "#38bdf8"
                      : "#34d399",
                badge: session.mode === "plan" ? "!" : undefined,
                badgeColor: "#f59e0b",
                closable: true,
              };
            }
            if (parsed.kind === "window") {
              const win = workspaceWindows.find((w) => w.id === parsed.windowId);
              if (!win) return null;
              const info = parseAgentAppId(win.appId, win.title);
              const pers = AGENT_PERSONAS[info.kind];
              const tel = info.sessionId ? telemetries[info.sessionId] : undefined;
              return {
                id: tabId,
                label:
                  info.kind !== "app"
                    ? pers.shortName
                    : shortText(win.title || win.appId || "Window", 14),
                icon: PERSONA_ICONS[info.kind],
                iconTint: pers.accent,
                badge: tel?.status === "needs_input" ? "!" : undefined,
                badgeColor: "#f59e0b",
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
            } else if (parsed?.kind === "plannotator") {
              const session = plannotatorById.get(parsed.sessionId);
              setActiveDockTree((prev) => removeDockTab(prev, tabId));
              if (session?.ephemeral) {
                void stopPlannotatorSession(session);
                setPlannotatorPolled((prev) => prev.filter((s) => s.id !== session.id));
                setPlannotatorPending((prev) =>
                  prev.filter((req) => sessionIdFromUrl(req.url, "plan") !== session.id),
                );
              }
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
                    label: "Review Git Diff (Plannotator)",
                    icon: icons.check,
                    onSelect: handleOpenPlannotatorReview,
                  },
                  {
                    label: "Annotate Current File",
                    icon: icons.code,
                    onSelect: handleOpenPlannotatorAnnotate,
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
            if (onlyCode && !canMerge) return null;
            return (
              <>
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
            if (parsed?.kind === "code" || parsed?.kind === "plannotator") {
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
              const pers = AGENT_PERSONAS[info.kind];
              const tel = info.sessionId ? telemetries[info.sessionId] : undefined;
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
                        busy={attentionBusy}
                        compact={phoneNarrow}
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
                        compact={phoneNarrow}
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
                      busy={attentionBusy}
                      compact={phoneNarrow}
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
                      compact={phoneNarrow}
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

      {/* Left Side-by-Side Comparison Window (legacy single/mobile fallback) */}
      {!useDesktopDock && canMountLeftWindow && leftCompareWindow && (
        <Window
          window={leftCompareWindow.id}
          x={codeRect.x}
          y={codeRect.y + leftTabsH}
          width={codeRect.width}
          height={Math.max(120, codeRect.height - leftTabsH)}
          radius={0}
          tiled
          interactive={!modalCoveringStage}
          transition={activeTransition}
          onActivateRequest={() => focus(leftCompareWindow.id)}
        />
      )}

      {/* Console + Attention Banner + Per-Agent Action Strip (non-dock single/mobile modes) */}
      {!useDesktopDock && !showStartupStudio && effectiveSplit !== "code" && consoleRect.width > 40 && consoleRect.height > 40 && (
        <>
          {isAttentionActive && (
            <Box x={consoleRect.x} y={consoleRect.y} width={consoleRect.width} height={attentionH}>
              <AttentionBanner
                line={
                  activeTelemetry?.attentionLine ||
                  `Herdr pane "${paneName(resolvedHerdr!.pane, resolvedHerdr!.agent)}" needs confirmation`
                }
                busy={attentionBusy}
                compact={phoneNarrow}
                onApprove={() => void handleQuickAction({ kind: "key", value: "y" })}
                onDeny={() => void handleQuickAction({ kind: "key", value: "n" })}
                onStop={() => void handleQuickAction({ kind: "key", value: "Escape" })}
              />
            </Box>
          )}

          {canMountWindow && activeWindow ? (
            <Window
              window={activeWindow.id}
              {...windowBox}
              radius={0}
              tiled
              interactive={!modalCoveringStage}
              transition={activeTransition}
              onActivateRequest={() => {
                setSelection({ kind: "window", windowId: activeWindow.id });
                focus(activeWindow.id);
              }}
            />
          ) : (
            !activeWindow && (
              <Box
                {...windowBox}
                flexDirection="column"
                alignItems="center"
                justifyContent="center"
                gap={10}
                fill={p.panel}
              >
                <Text size={13} weight="bold" color={p.ink}>
                  {resolvedHerdr ? "Attaching Herdr Console…" : "No Active Console"}
                </Text>
                <Text size={11.5} color={p.muted}>
                  {resolvedHerdr
                    ? "Connecting borderless terminal to herdr pane"
                    : "Launch Claude Code, Codex, Antigravity, OpenCode, or Shell"}
                </Text>
                {!resolvedHerdr && (
                  <Button label="Open Studio" variant="filled" onPress={() => setOverlay("studio")} />
                )}
              </Box>
            )
          )}

          {hasInteractiveControls && (
            <Box
              x={consoleRect.x}
              y={consoleRect.y + consoleRect.height - controlFooterH}
              width={consoleRect.width}
              height={controlFooterH}
            >
              <AgentActionStrip
                persona={activePersona}
                targetLabel={resolvedHerdr ? paneName(resolvedHerdr.pane, resolvedHerdr.agent) : activePersona.name}
                canInteract={hasInteractiveControls}
                compact={phoneNarrow}
                isDark={isDark}
                themePreset={themePreset}
                promptOpen={promptOpen}
                onTogglePrompt={() => setPromptOpen((v) => !v)}
                onQuickAction={handleQuickAction}
                onSendPrompt={handleSendPrompt}
              />
            </Box>
          )}
        </>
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

      {/* Legacy Draggable Split Divider (non-dock mode only) */}
      {!useDesktopDock && !showStartupStudio && primarySplit && (
        <>
          <Rect
            x={primarySplit.divider.x}
            y={primarySplit.divider.y}
            width={primarySplit.divider.width}
            height={primarySplit.divider.height}
            fill={dragShare !== null || dividerHover ? "#7c8aff" : p.hairline}
            interactive={false}
          />
          <Rect
            x={
              splitOrientation === "horizontal"
                ? primarySplit.divider.x - Math.floor(legacySplitHit / 2)
                : primarySplit.divider.x
            }
            y={
              splitOrientation === "horizontal"
                ? primarySplit.divider.y
                : primarySplit.divider.y - Math.floor(legacySplitHit / 2)
            }
            width={
              splitOrientation === "horizontal"
                ? legacySplitHit
                : primarySplit.divider.width
            }
            height={
              splitOrientation === "horizontal"
                ? primarySplit.divider.height
                : legacySplitHit
            }
            fill="#ffffff01"
            cursor={splitOrientation === "horizontal" ? "ew-resize" : "ns-resize"}
            draggable
            onPointerEnter={() => setDividerHover(true)}
            onPointerLeave={() => {
              if (dragShare === null) setDividerHover(false);
            }}
            onDrag={({ x, y }) => {
              const next =
                splitOrientation === "horizontal"
                  ? (x - topStageRect.x) / Math.max(1, topStageRect.width)
                  : (y - topStageRect.y) / Math.max(1, topStageRect.height);
              setDragShare(clampShare(next));
            }}
            onDragEnd={({ x, y }) => {
              const next =
                splitOrientation === "horizontal"
                  ? (x - topStageRect.x) / Math.max(1, topStageRect.width)
                  : (y - topStageRect.y) / Math.max(1, topStageRect.height);
              setSplitShare(clampShare(next));
              setDragShare(null);
              setDividerHover(false);
            }}
          />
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
                  setSelection({
                    kind: "herdr",
                    key: paneKey(s.name, pid),
                    sessionName: s.name,
                    paneId: pid,
                  });
                  say({ label: "New Herdr Workspace", detail: label, dot: "on" });
                })
                .catch((err: Error) => say({ label: "Herdr Error", detail: err.message, dot: "#ef4444" }));
            }}
            onJumpHerdrPane={(sessionName, paneId) => {
              setSelection({
                kind: "herdr",
                key: paneKey(sessionName, paneId),
                sessionName,
                paneId,
              });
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

      {/* Studio / Apps Modal */}
      {(activeOverlay === "studio" || activeOverlay === "apps") && (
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
            initialTab={activeOverlay === "apps" ? "apps" : "studio"}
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
                setSelection({
                  kind: "herdr",
                  key: paneKey(s.name, pid),
                  sessionName: s.name,
                  paneId: pid,
                });
                setOverlay("none");
              });
            }}
            onJumpHerdrPane={(sessionName, paneId) => {
              setSelection({
                kind: "herdr",
                key: paneKey(sessionName, paneId),
                sessionName,
                paneId,
              });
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
            leftCompareWindowId={leftCompareWindow?.id ?? null}
            bottomWindowId={bottomWindow?.id ?? null}
            onFocusWindow={(id) => {
              setSelection({ kind: "window", windowId: id });
              focus(id);
              setOverlay("none");
            }}
            onCompareWindow={(id) => {
              setLeftWindowId((cur) => (cur === id ? null : id));
              if (!compact) setSplitMode("split");
              setOverlay("none");
            }}
            onDockBottomWindow={(id) => {
              if (compact) return;
              setBottomWindowId(id);
              setBottomDrawerOpen(true);
              setOverlay("none");
            }}
            onCloseWindow={handleCloseWindow}
            onApproveSession={(sid) => void sendAgentKey(sid, "y")}
            onDenySession={(sid) => void sendAgentKey(sid, "n")}
            onSelectHerdr={(sName, pid) => {
              setSelection({
                kind: "herdr",
                key: paneKey(sName, pid),
                sessionName: sName,
                paneId: pid,
              });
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
      {!compact && statusBarH > 0 && (
        <Box x={0} y={output.height - statusBarH} width={output.width} height={statusBarH}>
          <StatusBar
            height={statusBarH}
            left={
              <Row gap={4} alignItems="center">
                <StatusBarItem
                  dot={activeStatusCol}
                  dotPulse={
                    activeTelemetry?.status === "working" ||
                    activeTelemetry?.status === "needs_input" ||
                    resolvedHerdr?.pane.agent_status === "working"
                  }
                  icon={PERSONA_ICONS[activePersona.id]}
                  iconTint={activePersona.accent}
                  label={activePersona.shortName}
                  detail={
                    activeTelemetry?.status === "working" &&
                    activeSessionId &&
                    workingSince[activeSessionId]
                      ? `${activeStatusText} · ${formatElapsed(nowTick - workingSince[activeSessionId]!)}`
                      : activeStatusText
                  }
                  onPress={() => {
                    setFinder(null);
                    setOverlay("none");
                    setContextMenu(null);
                    setPaletteOpen(true);
                  }}
                />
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
                {(activeSessionId || resolvedHerdr) && (
                  <StatusBarItem
                    icon={icons.chevRight}
                    label="Prompt"
                    active={promptOpen}
                    onPress={() => setPromptOpen((v) => !v)}
                  />
                )}
                {(listDockPanes(activeDockTree).length > 2 || !findTabPane(activeDockTree, "code")) && (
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
      )}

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
