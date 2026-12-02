import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Rect, Spacer } from "../components.js";
import type { Color } from "../color.js";
import type { StageKeyEvent } from "../events.js";
import type { Rectangle } from "../store.js";
import { scale } from "../transform.js";
import { FocusScope } from "./focus.js";
import { Pressable } from "./Pressable.js";
import { ScrollView, type ScrollViewHandle } from "./ScrollView.js";
import { StyleSheet } from "./styles.js";
import { TextField } from "./TextField.js";
import { makeStyles, useTheme } from "./theme.js";
import { Column, Divider, Icon, Kbd, Label, Row, Surface } from "./views.js";

export interface CommandItem {
  id: string;
  title: string;
  subtitle?: string;
  category?: string;
  icon?: string;
  iconTint?: Color;
  shortcut?: string;
  badge?: string;
  badgeColor?: Color;
  keywords?: readonly string[];
  danger?: boolean;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  bounds: Rectangle;
  commands: readonly CommandItem[];
  placeholder?: string;
  emptyText?: string;
  width?: number;
  onClose: () => void;
}

function scoreField(query: string, text: string, weight: number): number {
  if (!text) return -1;
  const hay = text.toLowerCase();
  if (hay === query) return 220 * weight;
  if (hay.startsWith(query)) return 170 * weight;
  const idx = hay.indexOf(query);
  if (idx >= 0) {
    const boundary = idx === 0 || /[\s/_.:-]/.test(hay[idx - 1]!);
    return (boundary ? 135 : 95) * weight - idx;
  }
  // Ordered character subsequence match
  let qi = 0;
  let gaps = 0;
  let last = -1;
  for (let i = 0; i < hay.length && qi < query.length; i++) {
    if (hay[i] === query[qi]) {
      if (last >= 0 && i - last > 1) gaps += i - last - 1;
      last = i;
      qi++;
    }
  }
  if (qi < query.length) return -1;
  return Math.max(10, Math.round((70 - gaps * 2) * weight));
}

/**
 * Scores a `CommandItem` against a search `query`.
 * Empty query returns `0` (preserve declared order); non-matching returns `-1`.
 */
export function fuzzyMatchCommand(query: string, item: CommandItem): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;

  const terms = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const term of terms) {
    let best = -1;
    best = Math.max(best, scoreField(term, item.title, 4));
    if (item.category) best = Math.max(best, scoreField(term, item.category, 2.5));
    if (item.subtitle) best = Math.max(best, scoreField(term, item.subtitle, 2));
    if (item.keywords) {
      for (const kw of item.keywords) {
        best = Math.max(best, scoreField(term, kw, 2.2));
      }
    }
    if (best < 0) return -1;
    total += best;
  }
  return total;
}

const enterScale = scale(0.97);
const shownScale = scale(1);
const ROW_H = 38;
const ROW_GAP = 2;
const LIST_PAD_Y = 6;

const useStyles = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    scrim: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", fill: colors.scrim },
    card: { position: "absolute", flexDirection: "column", radius: radii.lg, clip: true },
    inputRow: { width: "100%", paddingX: 12, paddingY: 8, gap: 8, flexDirection: "row", alignItems: "center" },
    inputField: {
      flexGrow: 1,
      paddingX: 0,
      paddingY: 4,
      fill: colors.clear,
      border: { width: 0, color: colors.clear },
    },
    row: {
      width: "100%",
      height: ROW_H,
      paddingX: 10,
      gap: 9,
      radius: radii.sm,
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 0,
      transition: motion.pop,
    },
    rowActive: { fill: colors.accentTint },
    rowHover: { fill: colors.hover },
    badge: {
      height: 18,
      paddingX: 6,
      radius: radii.sm,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      fill: colors.hover,
      border: { width: 1, color: colors.line },
    },
    footer: {
      width: "100%",
      height: 28,
      paddingX: 12,
      gap: 10,
      flexDirection: "row",
      alignItems: "center",
      fill: colors.card,
    },
    empty: { paddingY: 28, paddingX: 16, alignItems: "center", justifyContent: "center" },
  }),
  colors,
  motion,
}));

/**
 * Native GPUI/Rune-grade Command Palette with fuzzy matching, keyboard Up/Down/Return/Escape
 * navigation, automatic scroll tracking, category tags, and keycap hints.
 */
export function CommandPalette({
  open,
  bounds,
  commands,
  placeholder = "Type a command or switch session…",
  emptyText = "No matching commands",
  width = 560,
  onClose,
}: CommandPaletteProps) {
  const theme = useTheme();
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef<ScrollViewHandle>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return commands;
    const scored: { item: CommandItem; score: number; order: number }[] = [];
    for (let i = 0; i < commands.length; i++) {
      const item = commands[i]!;
      const score = fuzzyMatchCommand(q, item);
      if (score >= 0) scored.push({ item, score, order: i });
    }
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.map((entry) => entry.item);
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
    scrollRef.current?.scrollTo(0, { animated: false });
  }, [query]);

  const clampedIndex = filtered.length === 0 ? -1 : Math.min(Math.max(0, activeIndex), filtered.length - 1);

  const compact = bounds.width < 520 || bounds.height < 480;
  const cardW = Math.min(width, Math.max(240, bounds.width - (compact ? 16 : 24)));
  const cardX = Math.round((bounds.width - cardW) / 2);
  const cardY = compact
    ? Math.max(8, Math.round(bounds.height * 0.04))
    : Math.max(16, Math.round(bounds.height * 0.11));
  const showFooterHints = cardW >= 420 && bounds.height >= 360;
  const showRowShortcuts = cardW >= 440;
  const chromeH = showFooterHints ? 106 : 82;
  const maxListH = Math.max(84, Math.min(360, bounds.height - cardY - chromeH));
  const naturalListH = filtered.length === 0
    ? 80
    : LIST_PAD_Y * 2 + filtered.length * ROW_H + Math.max(0, filtered.length - 1) * ROW_GAP;
  const listH = Math.min(maxListH, naturalListH);

  const ensureVisible = (idx: number) => {
    if (idx < 0 || !scrollRef.current) return;
    const itemTop = LIST_PAD_Y + idx * (ROW_H + ROW_GAP);
    const itemBottom = itemTop + ROW_H;
    // Scroll near the middle/edge cleanly when navigating via keyboard.
    const centerTarget = Math.max(0, itemBottom - listH + LIST_PAD_Y);
    if (idx === 0) scrollRef.current.scrollTo(0, { animated: true });
    else scrollRef.current.scrollTo(Math.max(0, Math.min(itemTop - LIST_PAD_Y, centerTarget)), { animated: true });
  };

  const move = (delta: number) => {
    if (filtered.length === 0) return;
    const next = (clampedIndex + delta + filtered.length) % filtered.length;
    setActiveIndex(next);
    ensureVisible(next);
  };

  const runSelected = (index = clampedIndex) => {
    const item = filtered[index];
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const handleKey = (event: StageKeyEvent): boolean => {
    if (!event.pressed) return false;
    if (event.key === "Down" || event.key === "KP_Down") {
      move(1);
      return true;
    }
    if (event.key === "Up" || event.key === "KP_Up") {
      move(-1);
      return true;
    }
    if (event.key === "Page_Down") {
      move(5);
      return true;
    }
    if (event.key === "Page_Up") {
      move(-5);
      return true;
    }
    if (event.key === "Return" || event.key === "KP_Enter") {
      runSelected();
      return true;
    }
    return false;
  };

  if (!open) return null;

  return (
    <FocusScope trap autoFocus restoreFocus onEscape={onClose}>
      <Box x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} position="absolute">
        <Rect
          style={styles.scrim}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={styles.motion.pop}
          onPointerDown={onClose}
        />
        <Surface
          variant="glass"
          style={styles.card}
          x={cardX}
          y={cardY}
          width={cardW}
          initial={{ opacity: 0, transform: enterScale }}
          exit={{ opacity: 0, transform: enterScale }}
          transform={shownScale}
          transition={styles.motion.pop}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Row style={styles.inputRow}>
            <Label variant="strong" tone="accent">⌘</Label>
            <TextField
              value={query}
              onChangeText={setQuery}
              onKey={handleKey}
              onSubmit={() => runSelected()}
              placeholder={placeholder}
              autoFocus
              width="100%"
              style={styles.inputField}
            />
            {compact ? (
              <Pressable
                clearHoverOnPress
                onPress={onClose}
                style={({ hovered, pressed }) => ({
                  height: 26,
                  paddingX: 8,
                  radius: theme.radii.sm,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  fill: pressed || hovered ? theme.colors.hover : theme.colors.clear,
                })}
              >
                <Label variant="caption" tone="muted">Close</Label>
              </Pressable>
            ) : (
              query.length > 0 && <Kbd keys="Esc" />
            )}
          </Row>

          <Divider style={{ marginY: 0 }} />

          <ScrollView
            ref={scrollRef}
            width="100%"
            height={listH}
            contentStyle={{
              flexDirection: "column",
              paddingX: 6,
              paddingY: LIST_PAD_Y,
              gap: ROW_GAP,
            }}
          >
            {filtered.length === 0 ? (
              <Box style={styles.empty}>
                <Label tone="muted">{emptyText}</Label>
              </Box>
            ) : (
              filtered.map((item, idx) => {
                const active = idx === clampedIndex;
                return (
                  <Pressable
                    key={item.id}
                    clearHoverOnPress
                    onHoverChange={(hovered) => {
                      if (hovered) setActiveIndex(idx);
                    }}
                    onPress={() => runSelected(idx)}
                    style={({ hovered }) => [
                      styles.row,
                      active ? styles.rowActive : hovered ? styles.rowHover : undefined,
                    ]}
                  >
                    {item.icon && (
                      <Icon
                        src={item.icon}
                        size={14}
                        tint={item.iconTint ?? (active ? theme.colors.accent : theme.colors.muted)}
                      />
                    )}
                    <Column flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                      <Row gap={6} alignItems="center">
                        <Label
                          variant="strong"
                          tone={item.danger ? "danger" : active ? "ink" : "soft"}
                          maxLines={1}
                        >
                          {item.title}
                        </Label>
                        {item.category && (
                          <Label variant="caption" tone="faint" maxLines={1}>
                            {item.category}
                          </Label>
                        )}
                      </Row>
                      {item.subtitle && (
                        <Label variant="caption" tone="muted" maxLines={1}>
                          {item.subtitle}
                        </Label>
                      )}
                    </Column>
                    {item.badge && (
                      <Box style={styles.badge}>
                        <Label
                          variant="caption"
                          style={{ size: 10.5, color: item.badgeColor ?? theme.colors.muted }}
                        >
                          {item.badge}
                        </Label>
                      </Box>
                    )}
                    {showRowShortcuts && item.shortcut && <Kbd keys={item.shortcut} />}
                  </Pressable>
                );
              })
            )}
          </ScrollView>

          {showFooterHints && (
            <>
              <Divider style={{ marginY: 0 }} />
              <Row style={styles.footer}>
                <Row gap={4} alignItems="center">
                  <Kbd keys={["↑", "↓"]} />
                  <Label variant="caption" tone="faint">Move</Label>
                </Row>
                <Row gap={4} alignItems="center">
                  <Kbd keys="Return" />
                  <Label variant="caption" tone="faint">Run</Label>
                </Row>
                <Row gap={4} alignItems="center">
                  <Kbd keys="Escape" />
                  <Label variant="caption" tone="faint">Close</Label>
                </Row>
                <Spacer />
                <Label variant="caption" tone="faint">
                  {filtered.length} {filtered.length === 1 ? "command" : "commands"}
                </Label>
              </Row>
            </>
          )}
        </Surface>
      </Box>
    </FocusScope>
  );
}
