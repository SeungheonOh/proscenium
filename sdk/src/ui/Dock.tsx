import { useMemo, useState, type ReactNode } from "react";
import { Box, Rect } from "../components.js";
import type { StagePointerEvent } from "../events.js";
import type { Rectangle } from "../store.js";
import { type ActiveDrag, useDropZone } from "./Drag.js";
import { computeSplitRects, type SplitOrientation } from "./SplitPane.js";
import { type DockTabDragPayload, TabBar, type TabBarItem } from "./TabBar.js";
import { useTheme } from "./theme.js";

export type DockZone = "center" | "left" | "right" | "top" | "bottom";

export interface DockPaneNode {
  type: "pane";
  id: string;
  tabs: string[];
  activeTab: string | null;
}

export interface DockSplitNode {
  type: "split";
  id: string;
  orientation: SplitOrientation;
  ratio: number;
  first: DockNode;
  second: DockNode;
}

export type DockNode = DockPaneNode | DockSplitNode;

export interface LaidOutPane {
  pane: DockPaneNode;
  rect: Rectangle;
}

export interface LaidOutDivider {
  splitId: string;
  orientation: SplitOrientation;
  splitBounds: Rectangle;
  divider: Rectangle;
  ratio: number;
}

let dockUidSeq = 1;
function nextDockId(prefix: string): string {
  return `${prefix}-${(dockUidSeq++).toString(36)}`;
}

export function createPane(
  id: string,
  tabs: readonly string[],
  activeTab?: string | null,
): DockPaneNode {
  const unique = Array.from(new Set(tabs));
  const resolvedActive =
    activeTab && unique.includes(activeTab) ? activeTab : (unique[0] ?? null);
  return { type: "pane", id, tabs: unique, activeTab: resolvedActive };
}

export function listDockPanes(root: DockNode): DockPaneNode[] {
  if (root.type === "pane") return [root];
  return [...listDockPanes(root.first), ...listDockPanes(root.second)];
}

export function findDockPane(root: DockNode, paneId: string): DockPaneNode | null {
  if (root.type === "pane") return root.id === paneId ? root : null;
  return findDockPane(root.first, paneId) ?? findDockPane(root.second, paneId);
}

export function findTabPane(root: DockNode, tabId: string): DockPaneNode | null {
  if (root.type === "pane") return root.tabs.includes(tabId) ? root : null;
  return findTabPane(root.first, tabId) ?? findTabPane(root.second, tabId);
}

export function setDockSplitRatio(root: DockNode, splitId: string, ratio: number): DockNode {
  if (root.type === "pane") return root;
  if (root.id === splitId) {
    const clamped = Math.min(0.85, Math.max(0.15, ratio));
    return clamped === root.ratio ? root : { ...root, ratio: clamped };
  }
  const first = setDockSplitRatio(root.first, splitId, ratio);
  const second = setDockSplitRatio(root.second, splitId, ratio);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

export function setDockActiveTab(root: DockNode, paneId: string, tabId: string): DockNode {
  if (root.type === "pane") {
    if (root.id !== paneId || !root.tabs.includes(tabId) || root.activeTab === tabId) return root;
    return { ...root, activeTab: tabId };
  }
  const first = setDockActiveTab(root.first, paneId, tabId);
  const second = setDockActiveTab(root.second, paneId, tabId);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

export function reorderDockTab(
  root: DockNode,
  paneId: string,
  tabId: string,
  toIndex: number,
): DockNode {
  if (root.type === "pane") {
    if (root.id !== paneId) return root;
    const fromIdx = root.tabs.indexOf(tabId);
    if (fromIdx < 0) return root;
    const nextTabs = [...root.tabs];
    nextTabs.splice(fromIdx, 1);
    const bounded = Math.max(0, Math.min(toIndex > fromIdx ? toIndex - 1 : toIndex, nextTabs.length));
    nextTabs.splice(bounded, 0, tabId);
    return { ...root, tabs: nextTabs, activeTab: tabId };
  }
  const first = reorderDockTab(root.first, paneId, tabId, toIndex);
  const second = reorderDockTab(root.second, paneId, tabId, toIndex);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

function removeTabAndPrune(root: DockNode, tabId: string, isRoot = true): DockNode | null {
  if (root.type === "pane") {
    const idx = root.tabs.indexOf(tabId);
    if (idx < 0) return root;
    const nextTabs = root.tabs.filter((t) => t !== tabId);
    if (nextTabs.length === 0) {
      return isRoot ? { ...root, tabs: [], activeTab: null } : null;
    }
    const nextActive =
      root.activeTab === tabId
        ? (nextTabs[Math.min(idx, nextTabs.length - 1)] ?? nextTabs[0] ?? null)
        : root.activeTab;
    return { ...root, tabs: nextTabs, activeTab: nextActive };
  }

  const nextFirst = removeTabAndPrune(root.first, tabId, false);
  const nextSecond = removeTabAndPrune(root.second, tabId, false);
  if (nextFirst === null && nextSecond === null) {
    return isRoot ? createPane(root.id, [], null) : null;
  }
  if (nextFirst === null) return nextSecond;
  if (nextSecond === null) return nextFirst;
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

/** Removes `tabId` from the tree, collapsing any emptied split branch cleanly. */
export function removeDockTab(root: DockNode, tabId: string): DockNode {
  return removeTabAndPrune(root, tabId, true) ?? createPane("pane-main", [], null);
}

function insertTabIntoPane(
  root: DockNode,
  paneId: string,
  tabId: string,
  insertIndex?: number,
  activate = true,
): DockNode {
  if (root.type === "pane") {
    if (root.id !== paneId) return root;
    const nextTabs = [...root.tabs];
    const at =
      insertIndex === undefined
        ? nextTabs.length
        : Math.max(0, Math.min(insertIndex, nextTabs.length));
    nextTabs.splice(at, 0, tabId);
    return {
      ...root,
      tabs: nextTabs,
      activeTab: activate ? tabId : root.activeTab,
    };
  }
  const first = insertTabIntoPane(root.first, paneId, tabId, insertIndex, activate);
  const second = insertTabIntoPane(root.second, paneId, tabId, insertIndex, activate);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/** Adds or moves `tabId` into `targetPaneId` (or the last leaf pane) without duplication. */
export function addDockTab(
  root: DockNode,
  tabId: string,
  targetPaneId?: string,
  insertIndex?: number,
  activate = true,
): DockNode {
  const existing = findTabPane(root, tabId);
  if (existing && (!targetPaneId || existing.id === targetPaneId)) {
    return activate ? setDockActiveTab(root, existing.id, tabId) : root;
  }
  const cleaned = removeDockTab(root, tabId);
  const panes = listDockPanes(cleaned);
  const dest =
    (targetPaneId && panes.find((p) => p.id === targetPaneId)?.id) ??
    panes[panes.length - 1]?.id;
  if (!dest) return createPane("pane-main", [tabId], tabId);
  return insertTabIntoPane(cleaned, dest, tabId, insertIndex, activate);
}

function replacePaneNode(root: DockNode, paneId: string, nextNode: DockNode): DockNode {
  if (root.type === "pane") return root.id === paneId ? nextNode : root;
  const first = replacePaneNode(root.first, paneId, nextNode);
  const second = replacePaneNode(root.second, paneId, nextNode);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/**
 * Drops `tabId` onto `targetPaneId` in `zone` (`left | right | top | bottom | center`).
 * Handles tab-bar reordering, cross-pane merges, dynamic splitting, and empty-pane pruning.
 */
export function dropDockTab(
  root: DockNode,
  tabId: string,
  targetPaneId: string,
  zone: DockZone,
  insertIndex?: number,
): DockNode {
  const srcPane = findTabPane(root, tabId);
  const dstPane = findDockPane(root, targetPaneId);
  if (!dstPane) return addDockTab(root, tabId, undefined, insertIndex, true);

  if (srcPane?.id === targetPaneId && srcPane.tabs.length <= 1) {
    return setDockActiveTab(root, targetPaneId, tabId);
  }

  if (zone === "center") {
    if (srcPane?.id === targetPaneId) {
      return insertIndex !== undefined
        ? reorderDockTab(root, targetPaneId, tabId, insertIndex)
        : setDockActiveTab(root, targetPaneId, tabId);
    }
    const cleaned = removeDockTab(root, tabId);
    const stillExists = findDockPane(cleaned, targetPaneId);
    return stillExists
      ? insertTabIntoPane(cleaned, targetPaneId, tabId, insertIndex, true)
      : addDockTab(cleaned, tabId, undefined, insertIndex, true);
  }

  // Splitting edge: remove tab from source first (source might be dstPane with >=2 tabs)
  const cleaned = removeDockTab(root, tabId);
  const targetAfter = findDockPane(cleaned, targetPaneId);
  if (!targetAfter) {
    return addDockTab(cleaned, tabId, undefined, undefined, true);
  }
  if (targetAfter.tabs.length === 0) {
    return insertTabIntoPane(cleaned, targetPaneId, tabId, 0, true);
  }

  const orientation: SplitOrientation =
    zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const newPane = createPane(nextDockId("pane"), [tabId], tabId);
  const newFirst = zone === "left" || zone === "top";
  const splitNode: DockSplitNode = {
    type: "split",
    id: nextDockId("split"),
    orientation,
    ratio: 0.5,
    first: newFirst ? newPane : targetAfter,
    second: newFirst ? targetAfter : newPane,
  };
  return replacePaneNode(cleaned, targetPaneId, splitNode);
}

/**
 * Collapses any split tree into a single pane holding all tabs in tree order,
 * preserving the active tab of `preferredPaneId` (or the first non-empty pane).
 */
export function mergeAllDockPanes(
  root: DockNode,
  preferredPaneId?: string | null,
): DockPaneNode {
  const panes = listDockPanes(root);
  const preferred =
    (preferredPaneId && panes.find((p) => p.id === preferredPaneId)) ||
    panes.find((p) => p.activeTab !== null) ||
    panes[0];
  const tabs: string[] = [];
  for (const pane of panes) {
    for (const t of pane.tabs) {
      if (!tabs.includes(t)) tabs.push(t);
    }
  }
  const activeTab =
    (preferred?.activeTab && tabs.includes(preferred.activeTab) ? preferred.activeTab : null) ??
    tabs[0] ??
    null;
  return createPane(preferred?.id ?? "pane-main", tabs, activeTab);
}

/**
 * Toggles the orientation (`horizontal` <-> `vertical`) of a split node (defaults to root split).
 */
export function toggleDockSplitOrientation(root: DockNode, splitId?: string): DockNode {
  if (root.type === "pane") return root;
  if (!splitId || root.id === splitId) {
    return {
      ...root,
      orientation: root.orientation === "horizontal" ? "vertical" : "horizontal",
    };
  }
  const first = toggleDockSplitOrientation(root.first, splitId);
  const second = toggleDockSplitOrientation(root.second, splitId);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/**
 * Recursively computes pixel-snapped pane bounds and divider lines for a `DockNode` tree.
 */
export function layoutDockTree(
  root: DockNode,
  bounds: Rectangle,
  options: { minPaneSize?: number; dividerSize?: number; minHorizontalSplit?: number } = {},
): { panes: LaidOutPane[]; dividers: LaidOutDivider[] } {
  const panes: LaidOutPane[] = [];
  const dividers: LaidOutDivider[] = [];
  const minSize = options.minPaneSize ?? 140;
  const dividerSize = options.dividerSize ?? 1;
  // Respect the user's explicit split orientation; only fall back to vertical when a
  // horizontal split literally cannot fit two minimum-size panes side by side.
  const minHorizontalSplit = options.minHorizontalSplit ?? minSize * 2;

  const visit = (node: DockNode, rect: Rectangle) => {
    if (node.type === "pane") {
      panes.push({ pane: node, rect });
      return;
    }
    const effectiveOrientation: SplitOrientation =
      node.orientation === "horizontal" &&
      rect.width < minHorizontalSplit &&
      rect.height >= minSize * 2
        ? "vertical"
        : node.orientation;
    const split = computeSplitRects(rect, effectiveOrientation, node.ratio, {
      minFirst: minSize,
      minSecond: minSize,
      dividerSize,
    });
    dividers.push({
      splitId: node.id,
      orientation: effectiveOrientation,
      splitBounds: rect,
      divider: split.divider,
      ratio: split.ratio,
    });
    visit(node.first, split.first);
    visit(node.second, split.second);
  };

  visit(root, bounds);
  return { panes, dividers };
}

/**
 * Maps a pointer position inside `rect` to one of 5 dock drop zones (`left | right | top | bottom | center`)
 * and returns the translucent preview rectangle + user-facing hint.
 */
export function computeDockDropZone(
  rect: Rectangle,
  x: number,
  y: number,
  options?: { minSplitWidth?: number; minSplitHeight?: number },
): { zone: DockZone; previewRect: Rectangle; hint: string } {
  const allowHorizontal = rect.width >= (options?.minSplitWidth ?? 0);
  const allowVertical = rect.height >= (options?.minSplitHeight ?? 0);
  // Cap split edge bands in pixels so both vertical and landscape panes keep a crisp,
  // deliberate outer split border while preserving a large center merge zone.
  const edgeW = allowHorizontal ? Math.max(24, Math.min(rect.width * 0.18, 76)) : 0;
  const edgeH = allowVertical ? Math.max(24, Math.min(rect.height * 0.18, 72)) : 0;
  const dLeft = edgeW > 0 ? (x - rect.x) / edgeW : Infinity;
  const dRight = edgeW > 0 ? (rect.x + rect.width - x) / edgeW : Infinity;
  const dTop = edgeH > 0 ? (y - rect.y) / edgeH : Infinity;
  const dBottom = edgeH > 0 ? (rect.y + rect.height - y) / edgeH : Infinity;
  const minDist = Math.min(dLeft, dRight, dTop, dBottom);

  if (minDist <= 1) {
    if (minDist === dLeft) {
      return {
        zone: "left",
        previewRect: { x: rect.x, y: rect.y, width: Math.round(rect.width * 0.5), height: rect.height },
        hint: "Split Left",
      };
    }
    if (minDist === dRight) {
      const half = Math.round(rect.width * 0.5);
      return {
        zone: "right",
        previewRect: { x: rect.x + rect.width - half, y: rect.y, width: half, height: rect.height },
        hint: "Split Right",
      };
    }
    if (minDist === dTop) {
      return {
        zone: "top",
        previewRect: { x: rect.x, y: rect.y, width: rect.width, height: Math.round(rect.height * 0.5) },
        hint: "Split Top",
      };
    }
    const halfH = Math.round(rect.height * 0.5);
    return {
      zone: "bottom",
      previewRect: { x: rect.x, y: rect.y + rect.height - halfH, width: rect.width, height: halfH },
      hint: "Split Bottom",
    };
  }

  return {
    zone: "center",
    previewRect: rect,
    hint: "Move to Pane",
  };
}

export interface DockLayoutProps {
  root: DockNode;
  bounds: Rectangle;
  tabBarHeight?: number;
  minPaneSize?: number;
  dividerHitSize?: number;
  closeIcon?: string;
  activePaneId?: string | null;
  getTabItem: (tabId: string) => TabBarItem | null;
  renderPaneContent: (
    tabId: string | null,
    contentRect: Rectangle,
    pane: DockPaneNode,
    draggingSplit: boolean,
  ) => ReactNode;
  onChange: (next: DockNode, focusedPaneId?: string) => void;
  onLiveSplitChange?: (split: { id: string; ratio: number } | null) => void;
  onCloseTab?: (tabId: string, paneId: string) => void;
  onTabSecondaryPress?: (tabId: string, paneId: string, event: StagePointerEvent) => void;
  renderTabBarTrailing?: (pane: DockPaneNode) => ReactNode;
  onFocusPane?: (paneId: string) => void;
}

function extractDragTabId(drag: ActiveDrag): string | null {
  const payload = drag.payload as { tabId?: string } | undefined;
  return payload?.tabId ?? null;
}

/**
 * Interactive Zed / VS Code style recursive dock layout:
 * renders reorderable TabBars per pane, registers 5-zone pane drop areas,
 * and mounts all resizable split dividers after panes so pointer capture wins.
 */
export function DockLayout({
  root,
  bounds,
  tabBarHeight = 30,
  minPaneSize = 160,
  dividerHitSize = 9,
  closeIcon,
  activePaneId = null,
  getTabItem,
  renderPaneContent,
  onChange,
  onLiveSplitChange,
  onCloseTab,
  onTabSecondaryPress,
  renderTabBarTrailing,
  onFocusPane,
}: DockLayoutProps) {
  const theme = useTheme();
  const [dragSplit, setDragSplit] = useState<{ id: string; ratio: number } | null>(null);
  const [hoverSplitId, setHoverSplitId] = useState<string | null>(null);

  const liveRoot = useMemo(
    () => (dragSplit ? setDockSplitRatio(root, dragSplit.id, dragSplit.ratio) : root),
    [root, dragSplit],
  );

  const { panes, dividers } = useMemo(
    () => layoutDockTree(liveRoot, bounds, { minPaneSize, dividerSize: 1 }),
    [liveRoot, bounds.x, bounds.y, bounds.width, bounds.height, minPaneSize],
  );
  const splitConstraint = {
    minSplitWidth: Math.max(minPaneSize * 2, 360),
    minSplitHeight: Math.max(minPaneSize * 2, 260),
  };

  return (
    <>
      {panes.map(({ pane, rect }) => (
        <DockPaneShell
          key={pane.id}
          root={root}
          pane={pane}
          rect={rect}
          tabBarHeight={tabBarHeight}
          splitConstraint={splitConstraint}
          closeIcon={closeIcon}
          focused={activePaneId === pane.id}
          draggingSplit={dragSplit !== null}
          getTabItem={getTabItem}
          renderPaneContent={renderPaneContent}
          onChange={onChange}
          onCloseTab={onCloseTab}
          onTabSecondaryPress={onTabSecondaryPress}
          renderTabBarTrailing={renderTabBarTrailing}
          onFocusPane={onFocusPane}
        />
      ))}

      {dividers.map((div) => {
        const horizontal = div.orientation === "horizontal";
        const active = dragSplit?.id === div.splitId || hoverSplitId === div.splitId;
        const halfHit = Math.floor(dividerHitSize / 2);
        const touchDivider = dividerHitSize >= 14;

        const ratioFromPointer = (pos: { x: number; y: number }): number => {
          if (horizontal) {
            return (pos.x - div.splitBounds.x) / Math.max(1, div.splitBounds.width - 1);
          }
          return (pos.y - div.splitBounds.y) / Math.max(1, div.splitBounds.height - 1);
        };

        return (
          <Box key={`div-${div.splitId}`}>
            <Rect
              x={div.divider.x}
              y={div.divider.y}
              width={div.divider.width}
              height={div.divider.height}
              fill={active ? theme.colors.accent : theme.colors.line}
              interactive={false}
            />
            {(touchDivider || active) && (
              <Rect
                x={
                  horizontal
                    ? div.divider.x - 1
                    : Math.round(div.divider.x + (div.divider.width - 28) / 2)
                }
                y={
                  horizontal
                    ? Math.round(div.divider.y + (div.divider.height - 28) / 2)
                    : div.divider.y - 1
                }
                width={horizontal ? 3 : Math.min(28, Math.max(12, div.divider.width - 16))}
                height={horizontal ? Math.min(28, Math.max(12, div.divider.height - 16)) : 3}
                radius={2}
                fill={active ? theme.colors.accent : theme.colors.muted}
                opacity={active ? 1 : 0.72}
                interactive={false}
              />
            )}
            <Rect
              x={horizontal ? div.divider.x - halfHit : div.divider.x}
              y={horizontal ? div.divider.y : div.divider.y - Math.max(4, dividerHitSize - 4)}
              width={horizontal ? dividerHitSize : div.divider.width}
              height={horizontal ? div.divider.height : dividerHitSize}
              fill="#ffffff01"
              cursor={horizontal ? "ew-resize" : "ns-resize"}
              draggable
              onPointerEnter={() => setHoverSplitId(div.splitId)}
              onPointerLeave={() => {
                if (dragSplit?.id !== div.splitId) {
                  setHoverSplitId((cur) => (cur === div.splitId ? null : cur));
                }
              }}
              onDrag={(pos) => {
                const next = { id: div.splitId, ratio: ratioFromPointer(pos) };
                setDragSplit(next);
                onLiveSplitChange?.(next);
              }}
              onDragEnd={(pos) => {
                const finalRatio = ratioFromPointer(pos);
                setDragSplit(null);
                setHoverSplitId(null);
                onLiveSplitChange?.(null);
                onChange(setDockSplitRatio(root, div.splitId, finalRatio));
              }}
            />
          </Box>
        );
      })}
    </>
  );
}

function DockPaneShell({
  root,
  pane,
  rect,
  tabBarHeight,
  splitConstraint,
  closeIcon,
  focused,
  draggingSplit,
  getTabItem,
  renderPaneContent,
  onChange,
  onCloseTab,
  onTabSecondaryPress,
  renderTabBarTrailing,
  onFocusPane,
}: {
  root: DockNode;
  pane: DockPaneNode;
  rect: Rectangle;
  tabBarHeight: number;
  splitConstraint: { minSplitWidth: number; minSplitHeight: number };
  closeIcon?: string;
  focused: boolean;
  draggingSplit: boolean;
  getTabItem: (tabId: string) => TabBarItem | null;
  renderPaneContent: DockLayoutProps["renderPaneContent"];
  onChange: (next: DockNode, focusedPaneId?: string) => void;
  onCloseTab?: (tabId: string, paneId: string) => void;
  onTabSecondaryPress?: (tabId: string, paneId: string, event: StagePointerEvent) => void;
  renderTabBarTrailing?: (pane: DockPaneNode) => ReactNode;
  onFocusPane?: (paneId: string) => void;
}) {
  const barH = Math.min(tabBarHeight, Math.max(0, rect.height));
  const tabBounds: Rectangle = { x: rect.x, y: rect.y, width: rect.width, height: barH };
  const contentRect: Rectangle = {
    x: rect.x,
    y: rect.y + barH,
    width: rect.width,
    height: Math.max(0, rect.height - barH),
  };

  useDropZone({
    id: `dock-pane:${pane.id}`,
    rect: contentRect,
    priority: 10,
    accepts: (drag) => {
      if (drag.kind !== "dock-tab" && drag.kind !== "sidebar-tab") return false;
      const tabId = extractDragTabId(drag);
      if (!tabId) return false;
      const payload = drag.payload as Partial<DockTabDragPayload> | undefined;
      if (payload?.paneId === pane.id && pane.tabs.length <= 1) return false;
      return true;
    },
    evaluate: (drag, x, y, box) => {
      if (pane.tabs.length === 0) {
        return { previewRect: box, hint: "Move to Pane" };
      }
      const result = computeDockDropZone(box, x, y, splitConstraint);
      const payload = drag.payload as Partial<DockTabDragPayload> | undefined;
      if (result.zone === "center" && payload?.paneId === pane.id) return null;
      return { previewRect: result.previewRect, hint: result.hint };
    },
    onDrop: (drag, match) => {
      const tabId = extractDragTabId(drag);
      if (!tabId) return;
      const zone: DockZone =
        pane.tabs.length === 0
          ? "center"
          : computeDockDropZone(
              match.rect,
              match.rect.x + match.relX,
              match.rect.y + match.relY,
              splitConstraint,
            ).zone;
      const next = dropDockTab(root, tabId, pane.id, zone);
      const destPaneId = findTabPane(next, tabId)?.id ?? pane.id;
      onChange(next, destPaneId);
    },
  });

  const tabItems: TabBarItem[] = [];
  for (const id of pane.tabs) {
    const item = getTabItem(id);
    if (item) tabItems.push(item);
  }

  return (
    <>
      <Box x={tabBounds.x} y={tabBounds.y} width={tabBounds.width} height={tabBounds.height}>
        <TabBar
          paneId={pane.id}
          bounds={tabBounds}
          tabs={tabItems}
          activeId={pane.activeTab}
          focused={focused}
          height={barH}
          closeIcon={closeIcon}
          onSelect={(tabId) => {
            const next = setDockActiveTab(root, pane.id, tabId);
            if (next === root) {
              onFocusPane?.(pane.id);
            } else {
              onChange(next, pane.id);
            }
          }}
          onClose={
            onCloseTab
              ? (tabId) => onCloseTab(tabId, pane.id)
              : (tabId) => onChange(removeDockTab(root, tabId))
          }
          onReorder={(tabId, toIndex) => {
            onChange(reorderDockTab(root, pane.id, tabId, toIndex), pane.id);
          }}
          onDropExternal={(drag, toIndex) => {
            const tabId = extractDragTabId(drag);
            if (!tabId) return;
            const next = dropDockTab(root, tabId, pane.id, "center", toIndex);
            const destPaneId = findTabPane(next, tabId)?.id ?? pane.id;
            onChange(next, destPaneId);
          }}
          onSecondaryPress={
            onTabSecondaryPress ? (tab, e) => onTabSecondaryPress(tab.id, pane.id, e) : undefined
          }
          trailing={renderTabBarTrailing?.(pane)}
        />
      </Box>
      {renderPaneContent(pane.activeTab, contentRect, pane, draggingSplit)}
    </>
  );
}
