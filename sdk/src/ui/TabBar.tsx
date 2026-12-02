import { useRef, useState, type ReactNode } from "react";
import { Box, Group, Rect } from "../components.js";
import type { Color } from "../color.js";
import type { StagePointerEvent } from "../events.js";
import type { LayoutBox } from "../layout.js";
import type { BoxProps, Style } from "../props.js";
import type { Rectangle } from "../store.js";
import { type ActiveDrag, useDraggable, useDropZone } from "./Drag.js";
import { Pressable } from "./Pressable.js";
import { ScrollView } from "./ScrollView.js";
import { StyleSheet } from "./styles.js";
import { makeStyles, useTheme } from "./theme.js";
import { Column, Icon, Label, Row } from "./views.js";

export interface TabBarItem {
  id: string;
  label: string;
  icon?: string;
  iconTint?: Color;
  closable?: boolean;
  badge?: string;
  badgeColor?: Color;
}

export interface DockTabDragPayload {
  paneId: string;
  tabId: string;
}

export interface TabBarProps {
  paneId: string;
  bounds: Rectangle;
  tabs: readonly TabBarItem[];
  activeId: string | null;
  focused?: boolean;
  height?: number;
  closeIcon?: string;
  onSelect: (id: string) => void;
  onClose?: (id: string) => void;
  onReorder?: (tabId: string, toIndex: number) => void;
  onDropExternal?: (drag: ActiveDrag, toIndex: number) => void;
  onSecondaryPress?: (tab: TabBarItem, event: StagePointerEvent) => void;
  trailing?: ReactNode;
  style?: Style<BoxProps>;
}

const useStyles = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    bar: { width: "100%", flexDirection: "column", fill: colors.card, flexShrink: 0 },
    row: { flexGrow: 1, width: "100%", flexDirection: "row", alignItems: "center" },
    hairline: { width: "100%", height: 1, fill: colors.line, flexShrink: 0 },
    tabWrap: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 0,
      radius: Math.min(5, radii.sm),
      transition: motion.pop,
      clip: true,
    },
    tabActive: { fill: colors.raised },
    tabHover: { fill: colors.hover },
    accentLine: { position: "absolute", x: 0, y: 0, width: "100%", height: 2, fill: colors.accent },
    closeBtn: {
      width: 20,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      radius: Math.min(4, radii.sm),
    },
    trailing: { flexShrink: 0, paddingRight: 6, flexDirection: "row", alignItems: "center", gap: 2 },
  }),
  colors,
}));

/**
 * Reorderable horizontal tab strip with drop-zone insertion line, external tab drops,
 * close actions, and keyboard/right-click menu hooks.
 */
export function TabBar({
  paneId,
  bounds,
  tabs,
  activeId,
  focused = false,
  height = 30,
  closeIcon,
  onSelect,
  onClose,
  onReorder,
  onDropExternal,
  onSecondaryPress,
  trailing,
  style,
}: TabBarProps) {
  const styles = useStyles();
  const tabBoxesRef = useRef<Record<string, LayoutBox>>({});
  const scrollOffsetRef = useRef(0);

  const dropBounds: Rectangle = {
    x: bounds.x,
    y: bounds.y - 6,
    width: bounds.width,
    height: bounds.height + 20,
  };

  useDropZone({
    id: `tabbar:${paneId}`,
    rect: dropBounds,
    priority: 25,
    accepts: (drag) => drag.kind === "dock-tab" || drag.kind === "sidebar-tab",
    evaluate: (drag, x, y) => {
      const payload = drag.payload as Partial<DockTabDragPayload> | undefined;
      const samePane = drag.kind === "dock-tab" && payload?.paneId === paneId;
      // Keep same-pane reorder tight to the strip so pulling down splits cleanly,
      // while giving cross-pane drops a generous landing strip around the tab bar.
      if (samePane && (y < bounds.y - 4 || y > bounds.y + bounds.height + 2)) {
        return null;
      }
      const localX = x - bounds.x + scrollOffsetRef.current;
      let insertIndex = tabs.length;
      let insertX = bounds.x + 6;
      for (let i = 0; i < tabs.length; i++) {
        const box = tabBoxesRef.current[tabs[i]!.id];
        if (!box) continue;
        const mid = box.x + box.width / 2;
        if (localX < mid) {
          insertIndex = i;
          insertX = bounds.x + box.x - scrollOffsetRef.current - 2;
          break;
        }
        insertX = bounds.x + box.x + box.width - scrollOffsetRef.current + 2;
      }
      insertX = Math.max(bounds.x + 4, Math.min(insertX, bounds.x + bounds.width - 4));
      return {
        previewRect: samePane ? undefined : bounds,
        insertIndex,
        insertX,
        hint: samePane ? "Reorder" : "Move Here",
      };
    },
    onDrop: (drag, match) => {
      const toIndex = match.insertIndex ?? tabs.length;
      const payload = drag.payload as { paneId?: string; tabId?: string } | undefined;
      if (drag.kind === "dock-tab" && payload?.paneId === paneId && payload.tabId) {
        onReorder?.(payload.tabId, toIndex);
      } else {
        onDropExternal?.(drag, toIndex);
      }
    },
  });

  const barH = Math.max(24, height);
  const touchSized = barH >= 36;
  const tabH = Math.max(20, barH - (touchSized ? 6 : 7));

  return (
    <Column style={[styles.bar, style]} height={barH}>
      <Row style={styles.row} height={barH - 1}>
        <Box flexGrow={1} flexShrink={1} minWidth={0} height={barH - 1}>
          <ScrollView
            horizontal
            bounces={false}
            showsIndicator={false}
            width="100%"
            height={barH - 1}
            onScroll={(offset) => {
              scrollOffsetRef.current = offset;
            }}
            contentStyle={{
              flexDirection: "row",
              alignItems: "center",
              paddingX: touchSized ? 8 : 6,
              gap: touchSized ? 6 : 4,
              height: barH - 1,
            }}
          >
            {tabs.map((tab) => (
              <TabItemRow
                key={tab.id}
                paneId={paneId}
                tab={tab}
                active={tab.id === activeId}
                focused={focused}
                tabHeight={tabH}
                touchSized={touchSized}
                closeIcon={closeIcon}
                onLayoutBox={(box) => {
                  tabBoxesRef.current[tab.id] = box;
                }}
                onSelect={() => onSelect(tab.id)}
                onClose={onClose ? () => onClose(tab.id) : undefined}
                onSecondaryPress={onSecondaryPress ? (e) => onSecondaryPress(tab, e) : undefined}
              />
            ))}
          </ScrollView>
        </Box>
        {trailing && <Box style={styles.trailing}>{trailing}</Box>}
      </Row>
      <Rect style={styles.hairline} />
    </Column>
  );
}

function TabItemRow({
  paneId,
  tab,
  active,
  focused,
  tabHeight,
  touchSized,
  closeIcon,
  onLayoutBox,
  onSelect,
  onClose,
  onSecondaryPress,
}: {
  paneId: string;
  tab: TabBarItem;
  active: boolean;
  focused: boolean;
  tabHeight: number;
  touchSized: boolean;
  closeIcon?: string;
  onLayoutBox: (box: LayoutBox) => void;
  onSelect: () => void;
  onClose?: () => void;
  onSecondaryPress?: (event: StagePointerEvent) => void;
}) {
  const theme = useTheme();
  const styles = useStyles();
  const [hovered, setHovered] = useState(false);

  const { dragging, handlers } = useDraggable<DockTabDragPayload>({
    kind: "dock-tab",
    id: `dock-tab:${paneId}:${tab.id}`,
    label: tab.label,
    icon: tab.icon,
    iconTint: tab.iconTint,
    payload: { paneId, tabId: tab.id },
    threshold: 6,
    onPress: onSelect,
    onSecondaryPress,
  });

  return (
    <Box
      style={[
        styles.tabWrap,
        active ? styles.tabActive : hovered ? styles.tabHover : undefined,
      ]}
      height={tabHeight}
      opacity={dragging ? 0.42 : 1}
      border={
        active
          ? { width: 1, color: theme.colors.cardLine }
          : undefined
      }
      onLayout={onLayoutBox}
    >
      {active && (
        <Rect
          style={styles.accentLine}
          fill={focused ? theme.colors.accent : theme.colors.muted}
          opacity={focused ? 1 : 0.45}
          interactive={false}
        />
      )}
      <Box
        height={tabHeight}
        paddingLeft={touchSized ? 11 : 8}
        paddingRight={tab.closable && onClose ? (touchSized ? 2 : 4) : (touchSized ? 11 : 8)}
        gap={touchSized ? 7 : 6}
        flexDirection="row"
        alignItems="center"
        cursor="pointer"
      >
        {tab.icon && (
          <Icon
            src={tab.icon}
            size={touchSized ? 13.5 : 12}
            tint={tab.iconTint ?? (active ? theme.colors.accent : theme.colors.muted)}
          />
        )}
        <Label
          variant={active ? "strong" : "body"}
          tone={active ? "ink" : hovered ? "soft" : "muted"}
          style={{ size: touchSized ? 12.5 : 11.5 }}
          maxLines={1}
        >
          {tab.label}
        </Label>
        {tab.badge && (
          <Box
            width={6}
            height={6}
            radius={3}
            fill={tab.badgeColor ?? theme.colors.accent}
          />
        )}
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
      {tab.closable && onClose && (
        <Pressable
          clearHoverOnPress
          onPress={onClose}
          style={({ hovered: closeHover }) => [
            styles.closeBtn,
            {
              width: touchSized ? 28 : 20,
              height: tabHeight,
              opacity: active || hovered || touchSized || closeHover ? 1 : 0.45,
            },
            closeHover && { fill: theme.colors.hover },
          ]}
        >
          {({ hovered: closeHover }) =>
            closeIcon ? (
              <Icon
                src={closeIcon}
                size={touchSized ? 11 : 9}
                tint={closeHover ? theme.colors.danger : theme.colors.faint}
              />
            ) : (
              <Label
                variant="caption"
                tone={closeHover ? "danger" : "faint"}
                style={{ size: touchSized ? 13 : 11 }}
              >
                ×
              </Label>
            )
          }
        </Pressable>
      )}
    </Box>
  );
}
