// Native overlay primitives built on proscenium/ui:
// - Menu: vibrant frosted glass context/popover menu with keyboard navigation,
//   shortcut hints, icons, checkmarks, and in-place destructive confirmation.
// - Dialog: elevated modal dialog with backdrop scrim, spring entrance, FocusScope trap,
//   and automatic focus restoration on close.
// - Tooltip: delayed hover pill with shared warmup across adjacent controls.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Rect, Spacer } from "../components.js";
import { scale } from "../transform.js";
import type { Rectangle } from "../store.js";
import type { BoxProps, Style } from "../props.js";
import { Button, type ButtonProps } from "./controls.js";
import { FocusScope, useFocusable } from "./focus.js";
import { Pressable } from "./Pressable.js";
import { ScrollView } from "./ScrollView.js";
import { StyleSheet } from "./styles.js";
import { makeStyles } from "./theme.js";
import { Divider, Icon, Kbd, Label, Pill, Row, Surface } from "./views.js";

const shownScale = scale(1);
const menuEnterScale = scale(0.95);
const dialogEnterScale = scale(0.94);

const useMenuStyles = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    scrim: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%" },
    panel: { position: "absolute", flexDirection: "column", padding: 4, radius: radii.lg },
    title: { paddingX: 10, paddingY: 5 },
    item: {
      height: 28,
      paddingX: 10,
      gap: 8,
      radius: radii.sm,
      flexDirection: "row",
      alignItems: "center",
      transition: motion.pop,
    },
    itemHover: { fill: colors.hover },
    itemSelected: { fill: colors.accentTint },
    itemDangerConfirm: { fill: colors.danger },
    itemDisabled: { opacity: 0.4 },
    checkSlot: { width: 14, alignItems: "center", justifyContent: "center" },
    separator: { marginY: 3, marginX: 6 },
  }),
  colors,
  motion,
}));

export interface MenuItem {
  label: string;
  /** Optional muted secondary label shown on the right. */
  detail?: string;
  /** Optional shortcut hint shown on the right. */
  keys?: string;
  icon?: string;
  checked?: boolean;
  danger?: boolean;
  /** Destructive confirmation text: first click switches in-place to red confirm, second executes. */
  confirm?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuProps {
  open: boolean;
  /** Anchor position in the same coordinate space as `bounds`. */
  x: number;
  y: number;
  /** Container bounds to keep the menu inside. */
  bounds: Rectangle;
  title?: string;
  width?: number;
  items: readonly (MenuItem | "separator")[];
  onClose: () => void;
  style?: Style<BoxProps>;
}

const itemHeight = 28;
const separatorHeight = 7;

/** A native frosted-glass popup menu with keyboard navigation and focus trapping. */
export function Menu({
  open,
  x,
  y,
  bounds,
  title,
  width = 232,
  items,
  onClose,
  style,
}: MenuProps) {
  const styles = useMenuStyles();
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    open ? items.findIndex((item) => item !== "separator" && !item.disabled) : -1,
  );
  const [confirmingIndex, setConfirmingIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      setConfirmingIndex(null);
    } else {
      const first = items.findIndex((item) => item !== "separator" && !item.disabled);
      setActiveIndex(first);
      setConfirmingIndex(null);
    }
  }, [open, items]);

  const moveActive = (delta: 1 | -1) => {
    if (items.length === 0) return;
    let cursor = activeIndex < 0 ? (delta > 0 ? -1 : 0) : activeIndex;
    for (let step = 0; step < items.length; step++) {
      cursor = (cursor + delta + items.length) % items.length;
      const item = items[cursor];
      if (item && item !== "separator" && !item.disabled) {
        setActiveIndex(cursor);
        setConfirmingIndex(null);
        return;
      }
    }
  };

  const activate = (index: number) => {
    const item = items[index];
    if (!item || item === "separator" || item.disabled) return;
    if (item.confirm !== undefined && confirmingIndex !== index) {
      setConfirmingIndex(index);
      return;
    }
    onClose();
    item.onSelect();
  };

  if (!open) return null;

  const compact = bounds.width < 720;
  const rowH = compact ? 34 : itemHeight;
  const panelW = Math.min(width, Math.max(180, bounds.width - 16));
  const titleH = title ? 24 : 0;
  const separators = items.filter((item) => item === "separator").length;
  const listNaturalH = (items.length - separators) * rowH + separators * separatorHeight;
  const estHeight = titleH + listNaturalH + 10;
  const maxPanelH = Math.max(120, bounds.height - 16);
  const clampedH = Math.min(estHeight, maxPanelH);
  const scrollable = estHeight > maxPanelH;
  const scrollH = Math.max(60, maxPanelH - titleH - 10);
  const clampedX = Math.max(bounds.x + 8, Math.min(x, bounds.x + bounds.width - panelW - 8));
  const clampedY = Math.max(bounds.y + 8, Math.min(y, bounds.y + bounds.height - clampedH - 8));

  const renderedItems = items.map((item, index) => {
    if (item === "separator") {
      return <Divider key={`sep-${index}`} style={styles.separator} />;
    }
    const confirming = confirmingIndex === index;
    const active = activeIndex === index;
    const destructive = item.danger || item.confirm !== undefined;
    const tone = confirming
      ? "onAccent"
      : item.disabled
        ? "faint"
        : destructive
          ? "danger"
          : "ink";
    return (
      <Pressable
        key={`${index}-${item.label}`}
        disabled={item.disabled}
        onHoverChange={(hovered) => {
          if (hovered && !item.disabled) setActiveIndex(index);
        }}
        onPress={() => activate(index)}
        style={({ hovered }) => [
          styles.item,
          { height: rowH },
          confirming
            ? styles.itemDangerConfirm
            : (active || hovered) && !item.disabled
              ? styles.itemSelected
              : undefined,
          item.disabled && styles.itemDisabled,
        ]}
      >
        {(item.icon || items.some((entry) => entry !== "separator" && (entry.checked !== undefined || entry.icon))) && (
          <Box style={styles.checkSlot}>
            {item.icon ? (
              <Icon src={item.icon} size={14} tone={tone} />
            ) : item.checked ? (
              <Label variant="strong" tone={tone}>✓</Label>
            ) : null}
          </Box>
        )}
        <Label variant={confirming ? "strong" : "body"} tone={tone} flexShrink={1} maxLines={1}>
          {confirming ? item.confirm! : item.confirm !== undefined ? `${item.label}…` : item.label}
        </Label>
        <Spacer />
        {item.detail && !confirming && (
          <Label variant="caption" tone="muted" maxLines={1} flexShrink={0}>
            {item.detail}
          </Label>
        )}
        {item.checked && item.icon && !item.keys && !confirming && (
          <Label variant="strong" tone="accent">✓</Label>
        )}
        {item.keys && !confirming && !compact && <Kbd keys={item.keys} />}
      </Pressable>
    );
  });

  return (
    <FocusScope trap autoFocus onEscape={onClose}>
      <Box x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} position="absolute">
        <Rect style={styles.scrim} fill="#00000001" onPointerDown={onClose} />
        <MenuKeyBridge
          onUp={() => moveActive(-1)}
          onDown={() => moveActive(1)}
          onEnter={() => activeIndex >= 0 && activate(activeIndex)}
        />
        <Surface
          variant="glass"
          style={[styles.panel, style]}
          x={clampedX - bounds.x}
          y={clampedY - bounds.y}
          width={panelW}
          initial={{ opacity: 0, transform: menuEnterScale }}
          exit={{ opacity: 0, transform: menuEnterScale }}
          transition={styles.motion.menu}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {title && (
            <Box style={styles.title}>
              <Label variant="caption" tone="muted" maxLines={1}>{title}</Label>
            </Box>
          )}
          {scrollable ? (
            <ScrollView width="100%" height={scrollH} contentStyle={{ flexDirection: "column" }}>
              {renderedItems}
            </ScrollView>
          ) : (
            renderedItems
          )}
        </Surface>
      </Box>
    </FocusScope>
  );
}

/** Invisible focus anchor inside Menu so arrow/Enter keys navigate items cleanly. */
function MenuKeyBridge({ onUp, onDown, onEnter }: { onUp: () => void; onDown: () => void; onEnter: () => void }) {
  useFocusable({
    autoFocus: true,
    onKeyDown: (event) => {
      if (!event.pressed) return false;
      if (event.key === "Up") { onUp(); return true; }
      if (event.key === "Down") { onDown(); return true; }
      if (event.key === "Return" || event.key === "KP_Enter" || event.key === "space") { onEnter(); return true; }
      return false;
    },
  });
  return null;
}

const useDialogStyles = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    overlay: {
      position: "absolute",
      alignItems: "center",
      justifyContent: "center",
    },
    scrim: {
      position: "absolute",
      x: 0,
      y: 0,
      width: "100%",
      height: "100%",
      fill: colors.scrim,
      transition: motion.pop,
    },
    card: {
      flexDirection: "column",
      padding: 20,
      gap: 14,
      radius: radii.lg,
    },
    header: { flexDirection: "column", gap: 4 },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 4 },
  }),
  motion,
}));

export interface DialogAction {
  label: string;
  variant?: ButtonProps["variant"];
  onPress: () => void;
  disabled?: boolean;
}

export interface DialogProps {
  open: boolean;
  title?: string;
  description?: string;
  bounds: Rectangle;
  width?: number;
  onClose: () => void;
  actions?: readonly DialogAction[];
  children?: ReactNode;
  style?: Style<BoxProps>;
}

/** A modal dialog with backdrop scrim, FocusScope trap, and automatic focus restoration. */
export function Dialog({
  open,
  title,
  description,
  bounds,
  width = 400,
  onClose,
  actions,
  children,
  style,
}: DialogProps) {
  const styles = useDialogStyles();
  if (!open) return null;

  return (
    <FocusScope trap autoFocus restoreFocus onEscape={onClose}>
      <Box
        style={styles.overlay}
        x={bounds.x}
        y={bounds.y}
        width={bounds.width}
        height={bounds.height}
      >
        <Rect
          style={styles.scrim}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          onPointerDown={onClose}
        />
        <Surface
          variant="glass"
          style={[styles.card, style]}
          width={Math.min(width, bounds.width - 32)}
          initial={{ opacity: 0, transform: dialogEnterScale }}
          exit={{ opacity: 0, transform: dialogEnterScale }}
          transform={shownScale}
          transition={styles.motion.pop}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(title || description) && (
            <Box style={styles.header}>
              {title && <Label variant="title">{title}</Label>}
              {description && <Label tone="muted" maxLines={4}>{description}</Label>}
            </Box>
          )}
          {children}
          {actions && actions.length > 0 && (
            <Box style={styles.actions}>
              {actions.map((action, index) => (
                <Button
                  key={`${index}-${action.label}`}
                  label={action.label}
                  variant={action.variant ?? (index === actions.length - 1 ? "filled" : "plain")}
                  disabled={action.disabled}
                  onPress={action.onPress}
                />
              ))}
            </Box>
          )}
        </Surface>
      </Box>
    </FocusScope>
  );
}

let lastTooltipClosedAt = 0;

const useTooltipStyles = makeStyles(({ colors, motion }) => ({
  ...StyleSheet.create({
    wrap: { flexDirection: "column", alignItems: "center", flexShrink: 0 },
    wrapLeft: { alignItems: "flex-start" },
    wrapRight: { alignItems: "flex-end" },
    bubble: {
      position: "absolute",
      transition: motion.menu,
    },
    shortcutCap: {
      fill: colors.clear,
      border: { width: 1, color: colors.faint },
    },
    shortcutText: {
      color: colors.inverse,
      opacity: 0.78,
    },
  }),
  motion,
}));

export interface TooltipProps {
  label: string;
  /** Optional key combo badge inside the tooltip. */
  shortcut?: string;
  /** Delay before showing (ms); defaults to 450, skipped during 300ms warmup across neighbors. */
  delay?: number;
  placement?: "top" | "bottom";
  /** Horizontal alignment relative to child so edge buttons never clip off-screen. */
  align?: "center" | "left" | "right";
  children: ReactNode;
}

/** A compact dark pill label shown above or below a hovered control. */
export function Tooltip({ label, shortcut, delay = 450, placement = "bottom", align = "center", children }: TooltipProps) {
  const styles = useTooltipStyles();
  const [shown, setShown] = useState(false);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const enter = () => {
    clearTimeout(timer.current);
    const warm = performance.now() - lastTooltipClosedAt < 300;
    if (warm || delay <= 0) {
      setShown(true);
    } else {
      timer.current = setTimeout(() => setShown(true), delay);
    }
  };

  const leave = () => {
    clearTimeout(timer.current);
    setShown((was) => {
      if (was) lastTooltipClosedAt = performance.now();
      return false;
    });
  };

  return (
    <Box
      style={[
        styles.wrap,
        align === "left" && styles.wrapLeft,
        align === "right" && styles.wrapRight,
      ]}
      onLayout={(layout) => setBox({ width: layout.width, height: layout.height })}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onPointerDown={leave}
    >
      {children}
      {shown && box && (
        <Pill
          variant="ink"
          height={24}
          interactive={false}
          style={styles.bubble}
          y={placement === "top" ? -30 : box.height + 6}
          initial={{ opacity: 0, transform: menuEnterScale }}
          exit={{ opacity: 0, transform: menuEnterScale }}
          transition={styles.motion.menu}
        >
          {shortcut ? (
            <Row gap={6} alignItems="center">
              <Label variant="caption" tone="inverse">{label}</Label>
              <Kbd keys={shortcut} keyStyle={styles.shortcutCap} textStyle={styles.shortcutText} />
            </Row>
          ) : (
            <Label variant="caption" tone="inverse">{label}</Label>
          )}
        </Pill>
      )}
    </Box>
  );
}
