/**
 * Full-Screen Overlays & HUDs built on `proscenium/ui`:
 *   1. LauncherPalette       — GPUI/Walker-grade Command & App Launcher with `VirtualList`,
 *                              `FocusScope`, fuzzy search, category badges, `<Kbd>` shortcuts
 *                              & live inline math calculator (`2560/2-48 = 1232`)
 *   2. LiveWorkspaceOverview — Spring-zoomed 5-workspace live `<Mirror>` grid with per-WS `+`
 *   3. RiceSwitcherModal     — Shell Architecture (`Alt+1..4`), Wallpaper/Omarchy Theme strip,
 *                              Spawn Shader & Tiling Mode studio
 *   4. SwayOsd               — Tactile floating OSD for volume, gaps, radius & layout changes
 *   5. ShellToast            — Clean top-anchored notification pill (never collides with docks)
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Group,
  Image,
  Mirror,
  Rect,
  Shortcut,
  Spacer,
  Text,
  scale,
  translate,
  useClipboard,
  type Rectangle,
  type WindowInfo,
} from "proscenium";
import {
  Button,
  Column,
  Divider,
  FocusScope,
  Icon,
  IconButton,
  Kbd,
  Label,
  Pressable,
  Row,
  SegmentedControl,
  Surface,
  TextField,
  VirtualList,
  fuzzyMatchCommand,
  type CommandItem,
  type TextFieldHandle,
  type VirtualListHandle,
} from "proscenium/ui";
import { iconFile, launchApplication, useApplications } from "../lib/system/applications.js";
import { useVolume } from "../lib/system/sound.js";
import { SPAWN_EFFECTS, type SpawnEffectId } from "../spawn_effects.js";
import { glassSurfaceProps } from "./Popovers.js";
import {
  OMARCHY_THEMES,
  RICES,
  RICE_ORDER,
  WALLPAPER_PALETTES,
  type LayoutMode,
  type MaterialPalette,
  type RiceArchitecture,
  type RiceId,
} from "./themes.js";

import closeIcon from "../agents/icons/close.svg";
import commandIcon from "../agents/icons/command.svg";
import paletteIcon from "../agents/icons/palette.svg";
import plusIcon from "../agents/icons/plus.svg";
import searchIcon from "../agents/icons/search.svg";
import shellIcon from "../agents/icons/shell.svg";
import splitIcon from "../agents/icons/split.svg";
import sparklesIcon from "../icons/sparkles.svg";
import volumeMutedIcon from "../icons/volume-muted.svg";
import volumeIcon from "../icons/volume.svg";

// ---------------------------------------------------------------------------
// Safe Pure Math Expression Evaluator (no eval)
// ---------------------------------------------------------------------------

function evalMath(expr: string): string | null {
  const s = expr.replace(/\s+/g, "");
  if (!/^[0-9+\-*/().^]+$/.test(s) || !/[+\-*/^]/.test(s)) return null;
  let pos = 0;
  const parseExpr = (): number => {
    let v = parseTerm();
    while (pos < s.length && (s[pos] === "+" || s[pos] === "-")) {
      const op = s[pos++];
      const rhs = parseTerm();
      v = op === "+" ? v + rhs : v - rhs;
    }
    return v;
  };
  const parseTerm = (): number => {
    let v = parsePow();
    while (pos < s.length && (s[pos] === "*" || s[pos] === "/")) {
      const op = s[pos++];
      const rhs = parsePow();
      v = op === "*" ? v * rhs : v / rhs;
    }
    return v;
  };
  const parsePow = (): number => {
    let v = parseUnary();
    if (pos < s.length && s[pos] === "^") {
      pos++;
      v = Math.pow(v, parsePow());
    }
    return v;
  };
  const parseUnary = (): number => {
    if (s[pos] === "-") {
      pos++;
      return -parseUnary();
    }
    if (s[pos] === "+") {
      pos++;
      return parseUnary();
    }
    return parseAtom();
  };
  const parseAtom = (): number => {
    if (s[pos] === "(") {
      pos++;
      const v = parseExpr();
      if (s[pos] !== ")") throw new Error("paren");
      pos++;
      return v;
    }
    const start = pos;
    while (pos < s.length && /[0-9.]/.test(s[pos]!)) pos++;
    if (pos === start) throw new Error("num");
    return Number(s.slice(start, pos));
  };
  try {
    const val = parseExpr();
    if (pos !== s.length || !Number.isFinite(val)) return null;
    return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. Live <Mirror> 5-Workspace Overview
// ---------------------------------------------------------------------------

export interface OverviewProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  workspace: number;
  windowsByWs: Record<number, readonly WindowInfo[]>;
  boxesByWs: Record<number, Map<number, Rectangle>>;
  workArea: Rectangle;
  onSelectWorkspace: (ws: number) => void;
  onSpawnOnWorkspace: (ws: number) => void;
  onClose: () => void;
}

export function LiveWorkspaceOverview({
  open,
  rice,
  pal,
  bounds,
  workspace,
  windowsByWs,
  boxesByWs,
  workArea,
  onSelectWorkspace,
  onSpawnOnWorkspace,
  onClose,
}: OverviewProps) {
  if (!open) return null;

  const sharp = rice.windowRadius === 0;
  const panelW = Math.min(1300, bounds.width - 64);
  const gap = 14;
  const cardW = Math.floor((panelW - 40 - gap * 4) / 5);
  const thumbH = Math.round(cardW * (bounds.height / Math.max(bounds.width, 1)));
  const cardH = thumbH + 34;
  const panelH = cardH + 86;
  const panelX = Math.round((bounds.width - panelW) / 2);
  const panelY = Math.round((bounds.height - panelH) / 2);
  const r = sharp ? 0 : 18;
  const sx = cardW / Math.max(bounds.width, 1);
  const sy = thumbH / Math.max(bounds.height, 1);

  return (
    <FocusScope trap restoreFocus onEscape={onClose}>
      <Group>
        <Shortcut keys="Escape" onPress={onClose} />
        <Shortcut keys="Super+o" onPress={onClose} />
        <Rect
          x={0}
          y={0}
          width={bounds.width}
          height={bounds.height}
          fill="#05060b88"
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={rice.motion.snappy}
          onPointerDown={onClose}
        />

        <Surface
          variant="glass"
          x={panelX}
          y={panelY}
          width={panelW}
          height={panelH}
          radius={r}
          {...glassSurfaceProps(rice, pal, "overview-glass", r)}
          flexDirection="column"
          padding={20}
          gap={14}
          initial={{ opacity: 0, transform: [translate(0, -14), scale(0.96)] }}
          exit={{ opacity: 0, transform: [translate(0, -10), scale(0.97)] }}
          transition={rice.motion.drawer}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Row width="100%" alignItems="center" gap={10}>
            <Column gap={2} flexGrow={1}>
              <Label variant="title">Workspaces Overview</Label>
              <Label variant="caption" tone="muted">
                Live compositor previews · click any workspace to switch, or + to launch a terminal there
              </Label>
            </Column>
            <Kbd keys="Esc" />
            <IconButton icon={closeIcon} size={26} iconSize={13} onPress={onClose} />
          </Row>

          <Row width="100%" gap={gap} alignItems="flex-start">
            {[1, 2, 3, 4, 5].map((ws) => {
              const active = ws === workspace;
              const wsWins = windowsByWs[ws] ?? [];
              const boxes = boxesByWs[ws] ?? new Map<number, Rectangle>();
              return (
                <Column key={ws} width={cardW} gap={8}>
                  <Pressable
                    onPress={() => {
                      onSelectWorkspace(ws);
                      onClose();
                    }}
                    style={({ hovered, pressed }) => ({
                      width: cardW,
                      height: thumbH,
                      radius: sharp ? 0 : 12,
                      clip: true,
                      fill: pal.surface,
                      border: {
                        width: active ? 2 : 1,
                        color: active ? pal.primary : hovered ? pal.onSurfaceVariant : pal.outlineVariant,
                      },
                      transform: scale(pressed ? 0.97 : hovered ? 1.02 : 1),
                      transition: rice.motion.popover,
                    })}
                  >
                    {pal.src ? (
                      <Image position="absolute" x={0} y={0} src={pal.src} width={cardW} height={thumbH} fit="cover" />
                    ) : (
                      <Rect position="absolute" x={0} y={0} width={cardW} height={thumbH} fill={pal.surface} />
                    )}
                    <Rect position="absolute" x={0} y={0} width={cardW} height={thumbH} fill={pal.scrim} interactive={false} />

                    {wsWins.map((w) => {
                      const b = boxes.get(w.id) ?? workArea;
                      const mw = Math.max(24, Math.round(b.width * sx));
                      const mh = Math.max(18, Math.round(b.height * sy));
                      return (
                        <Box
                          key={`ov-${w.id}`}
                          position="absolute"
                          x={Math.round(b.x * sx)}
                          y={Math.round(b.y * sy)}
                          width={mw}
                          height={mh}
                          radius={sharp ? 0 : 4}
                          clip
                          border={{ width: 1, color: active ? `${pal.primary}aa` : pal.outlineVariant }}
                          interactive={false}
                        >
                          <Mirror window={w.id} width={mw} height={mh} />
                        </Box>
                      );
                    })}
                  </Pressable>

                  <Row width={cardW} paddingX={2} alignItems="center" gap={6}>
                    <Pressable
                      onPress={() => {
                        onSelectWorkspace(ws);
                        onClose();
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                    >
                      <Rect
                        width={6}
                        height={6}
                        radius={sharp ? 0 : 3}
                        fill={active ? pal.primary : wsWins.length > 0 ? pal.secondary : pal.outlineVariant}
                      />
                      <Text
                        size={11.5}
                        weight={active ? "bold" : 500}
                        lineHeight={1.15}
                        maxLines={1}
                        color={active ? pal.primary : pal.onSurface}
                      >
                        {cardW < 210 ? `WS ${ws}` : `Workspace ${ws}`}
                      </Text>
                    </Pressable>
                    <Spacer />
                    <Row
                      height={18}
                      paddingX={7}
                      radius={sharp ? 0 : 9}
                      fill={active ? pal.primaryContainer : pal.containerHigh}
                      alignItems="center"
                      justifyContent="center"
                      flexShrink={0}
                    >
                      <Text
                        font="monospace"
                        size={9}
                        weight="bold"
                        lineHeight={1.1}
                        maxLines={1}
                        color={active ? pal.onPrimaryContainer : pal.outline}
                      >
                        {wsWins.length === 1 ? "1 win" : `${wsWins.length}`}
                      </Text>
                    </Row>
                    <Pressable
                      onPress={() => {
                        onClose();
                        onSpawnOnWorkspace(ws);
                      }}
                      style={({ hovered }) => ({
                        width: 20,
                        height: 20,
                        radius: sharp ? 0 : 10,
                        alignItems: "center",
                        justifyContent: "center",
                        fill: hovered ? pal.primaryContainer : pal.container,
                      })}
                    >
                      <Icon src={plusIcon} size={10} tint={pal.onSurfaceVariant} />
                    </Pressable>
                  </Row>
                </Column>
              );
            })}
          </Row>
        </Surface>
      </Group>
    </FocusScope>
  );
}

// ---------------------------------------------------------------------------
// 2. Walker / Caelestia Command & App Launcher (with VirtualList + Inline Math)
// ---------------------------------------------------------------------------

export interface LauncherProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  onSelectRice: (id: RiceId) => void;
  onSelectWallpaper: (id: string) => void;
  onSelectOmarchyTheme: (id: string) => void;
  onChangeLayout: (mode: LayoutMode) => void;
  onFitCanvas: () => void;
  onTidyCanvas: () => void;
  onToggleLatency: () => void;
  onChangeSpawnEffect: (id: SpawnEffectId) => void;
  onSpawnTerminal: () => void;
  onSpawnHtop: () => void;
  onToggleOverview: () => void;
  onNotify: (title: string, body?: string) => void;
  onClose: () => void;
}

const ROW_H = 42;
const ROW_GAP = 3;

export function LauncherPalette({
  open,
  rice,
  pal,
  bounds,
  onSelectRice,
  onSelectWallpaper,
  onSelectOmarchyTheme,
  onChangeLayout,
  onFitCanvas,
  onTidyCanvas,
  onToggleLatency,
  onChangeSpawnEffect,
  onSpawnTerminal,
  onSpawnHtop,
  onToggleOverview,
  onNotify,
  onClose,
}: LauncherProps) {
  const apps = useApplications();
  const clipboard = useClipboard();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<TextFieldHandle>(null);
  const listRef = useRef<VirtualListHandle>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
      setTimeout(() => inputRef.current?.focus(), 16);
    }
  }, [open]);

  const mathResult = useMemo(() => evalMath(query), [query]);

  const baseCommands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: "cmd-term",
        title: "Terminal (foot)",
        subtitle: `Synced to ${rice.name} · ${pal.label}`,
        category: "TERM",
        icon: shellIcon,
        shortcut: "Super+Return",
        keywords: ["shell", "bash", "foot", "terminal"],
        onSelect: onSpawnTerminal,
      },
      {
        id: "cmd-htop",
        title: "System Monitor (htop)",
        subtitle: "Interactive CPU, memory & process monitor",
        category: "SYS",
        icon: splitIcon,
        keywords: ["monitor", "cpu", "ram", "top", "htop"],
        onSelect: onSpawnHtop,
      },
      {
        id: "cmd-overview",
        title: "Live Workspaces Overview",
        subtitle: "5-workspace live compositor Mirror strip",
        category: "WM",
        icon: commandIcon,
        shortcut: "Super+O",
        keywords: ["expose", "workspaces", "overview"],
        onSelect: onToggleOverview,
      },
      {
        id: "cmd-latency",
        title: "Toggle 3D Latency Ridgeline",
        subtitle: "Show or hide the 60fps request latency terrain on Canvas (0% idle GPU when off)",
        category: "WM",
        icon: sparklesIcon,
        shortcut: "Super+X",
        keywords: ["latency", "ridgeline", "chart", "p99", "metrics"],
        onSelect: onToggleLatency,
      },
      {
        id: "cmd-canvas-mode",
        title: "Infinite Canvas Mode",
        subtitle: "Free pan & zoom spatial desktop with live Minimap & snap guides",
        category: "WM",
        icon: sparklesIcon,
        shortcut: "Super+I",
        keywords: ["canvas", "infinite", "zoom", "pan", "spatial", "minimap"],
        onSelect: () => onChangeLayout("canvas"),
      },
      {
        id: "cmd-canvas-fit",
        title: "Canvas: Fit All Windows",
        subtitle: "Zoom & pan camera smoothly to frame every window on the canvas",
        category: "WM",
        icon: commandIcon,
        shortcut: "Super+0",
        keywords: ["canvas", "fit", "zoom", "overview", "all"],
        onSelect: () => {
          onChangeLayout("canvas");
          onFitCanvas();
        },
      },
      {
        id: "cmd-canvas-tidy",
        title: "Canvas: Tidy Spatial Grid",
        subtitle: "Arrange all canvas windows into a balanced grid with spring motion",
        category: "WM",
        icon: splitIcon,
        shortcut: "Super+A",
        keywords: ["canvas", "tidy", "grid", "align", "arrange"],
        onSelect: () => {
          onChangeLayout("canvas");
          onTidyCanvas();
        },
      },
      ...RICE_ORDER.map((id, i): CommandItem => ({
        id: `rice-${id}`,
        title: `Switch Shell: ${RICES[id].name}`,
        subtitle: RICES[id].description,
        category: "RICE",
        icon: paletteIcon,
        shortcut: `Alt+${i + 1}`,
        keywords: ["theme", "rice", "shell", RICES[id].short],
        onSelect: () => onSelectRice(id),
      })),
      ...OMARCHY_THEMES.map((t): CommandItem => ({
        id: `omarchy-${t.id}`,
        title: `Omarchy Theme: ${t.label}`,
        subtitle: `${t.subtitle} · global Waybar, border & terminal palette`,
        category: "THEME",
        icon: paletteIcon,
        keywords: ["omarchy", "palette", "color", t.label],
        onSelect: () => {
          onSelectRice("omarchy");
          onSelectOmarchyTheme(t.id);
        },
      })),
      ...WALLPAPER_PALETTES.map((w): CommandItem => ({
        id: `wp-${w.id}`,
        title: `Wallpaper: ${w.label}`,
        subtitle: `${w.subtitle} · 4K backdrop & Material 3 color sync`,
        category: "WALL",
        icon: sparklesIcon,
        keywords: ["wallpaper", "background", "matugen", w.label],
        onSelect: () => onSelectWallpaper(w.id),
      })),
      ...SPAWN_EFFECTS.map((fx): CommandItem => ({
        id: `fx-${fx.id}`,
        title: `Spawn Shader: ${fx.label}`,
        subtitle: "Zero-idle-cost GPU optical window open/close transition",
        category: "FX",
        icon: sparklesIcon,
        keywords: ["shader", "animation", "effect", "spawn", fx.short],
        onSelect: () => onChangeSpawnEffect(fx.id),
      })),
    ];

    for (const app of apps) {
      const appIcon = iconFile(app.icon) ?? commandIcon;
      items.push({
        id: `app-${app.id}`,
        title: app.name,
        subtitle: app.detail || app.id,
        category: "APP",
        icon: appIcon,
        onSelect: () => launchApplication(app.id),
      });
    }
    return items;
  }, [
    apps,
    rice.name,
    pal.label,
    onSelectRice,
    onSelectWallpaper,
    onSelectOmarchyTheme,
    onChangeLayout,
    onFitCanvas,
    onTidyCanvas,
    onToggleLatency,
    onChangeSpawnEffect,
    onSpawnTerminal,
    onSpawnHtop,
    onToggleOverview,
  ]);

  const results = useMemo<CommandItem[]>(() => {
    const q = query.trim();
    const out: CommandItem[] = [];
    if (mathResult !== null) {
      out.push({
        id: "math-eval",
        title: `= ${mathResult}`,
        subtitle: `${q}  ·  Press Enter to copy result to clipboard`,
        category: "CALC",
        icon: sparklesIcon,
        shortcut: "Enter",
        onSelect: () => {
          clipboard.copy(mathResult);
          onNotify("Copied Result", mathResult);
        },
      });
    }
    if (!q) return [...out, ...baseCommands];
    const scored: { item: CommandItem; score: number; order: number }[] = [];
    for (let i = 0; i < baseCommands.length; i++) {
      const item = baseCommands[i]!;
      const score = fuzzyMatchCommand(q, item);
      if (score >= 0) scored.push({ item, score, order: i });
    }
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return [...out, ...scored.map((s) => s.item)];
  }, [baseCommands, query, mathResult, clipboard, onNotify]);

  useEffect(() => {
    setSelected(0);
    listRef.current?.scrollToOffset(0, { animated: false });
  }, [query]);

  if (!open) return null;

  const sharp = rice.windowRadius === 0;
  const boxW = Math.min(580, bounds.width - 36);
  const boxX = Math.round((bounds.width - boxW) / 2);
  const boxY = Math.round(bounds.height * 0.14);
  const r = sharp ? 0 : 16;
  const maxVisibleRows = Math.min(results.length, 8);
  const listH = Math.max(ROW_H, maxVisibleRows * (ROW_H + ROW_GAP));

  const move = (delta: 1 | -1) => {
    if (results.length === 0) return;
    setSelected((prev) => {
      const next = (prev + delta + results.length) % results.length;
      listRef.current?.scrollToIndex(next);
      return next;
    });
  };

  const execute = (idx: number) => {
    const item = results[idx];
    if (!item) return;
    onClose();
    item.onSelect();
  };

  return (
    <FocusScope trap restoreFocus onEscape={onClose}>
      <Group>
        <Shortcut keys="Escape" onPress={onClose} />
        <Shortcut keys="Down" onPress={() => move(1)} />
        <Shortcut keys="Up" onPress={() => move(-1)} />
        <Shortcut keys="Return" onPress={() => execute(selected)} />

        <Rect
          x={0}
          y={0}
          width={bounds.width}
          height={bounds.height}
          fill="#04050a78"
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={rice.motion.snappy}
          onPointerDown={onClose}
        />

        <Surface
          variant="glass"
          x={boxX}
          y={boxY}
          width={boxW}
          radius={r}
          {...glassSurfaceProps(rice, pal, "launcher-glass", r)}
          flexDirection="column"
          clip
          initial={{ opacity: 0, transform: [translate(0, -12), scale(0.97)] }}
          exit={{ opacity: 0, transform: [translate(0, -8), scale(0.98)] }}
          transition={rice.motion.popover}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Search Input Row */}
          <Row width="100%" paddingX={14} paddingY={10} gap={10} alignItems="center">
            <Icon src={searchIcon} size={15} tint={pal.primary} />
            <TextField
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onSubmit={() => execute(selected)}
              placeholder="Launch app, switch rice/theme, or compute (e.g. 2560/2-48)…"
              style={{
                flexGrow: 1,
                paddingX: 0,
                paddingY: 4,
                fill: "#00000000",
                border: { width: 0, color: "#00000000" },
              }}
            />
            {query.length > 0 && (
              <IconButton icon={closeIcon} size={24} iconSize={12} onPress={() => setQuery("")} />
            )}
          </Row>

          <Divider />

          {/* Virtualized Fuzzy Results */}
          {results.length === 0 ? (
            <Row width="100%" paddingY={28} justifyContent="center" alignItems="center">
              <Label variant="caption" tone="muted">
                {`No matching apps or commands for "${query}"`}
              </Label>
            </Row>
          ) : (
            <Box width="100%" paddingX={8} paddingY={6}>
              <VirtualList
                ref={listRef}
                items={results}
                width={boxW - 16}
                height={listH}
                itemHeight={ROW_H}
                gap={ROW_GAP}
                getKey={(item: CommandItem) => item.id}
                renderItem={(item: CommandItem, idx: number) => {
                  const isSel = idx === selected;
                  const isCalc = item.id === "math-eval";
                  return (
                    <Pressable
                      onHoverChange={(h) => {
                        if (h) setSelected(idx);
                      }}
                      onPress={() => execute(idx)}
                      style={({ hovered }) => ({
                        width: "100%",
                        height: ROW_H,
                        paddingX: 10,
                        radius: sharp ? 0 : 10,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        fill: isCalc
                          ? `${pal.primary}30`
                          : isSel
                            ? `${pal.primary}26`
                            : hovered
                              ? `${pal.onSurface}10`
                              : "#00000000",
                        border: {
                          width: 1,
                          color: isSel || isCalc ? `${pal.primary}70` : "#00000000",
                        },
                      })}
                    >
                      <Row
                        width={26}
                        height={26}
                        radius={sharp ? 0 : 8}
                        fill={isSel || isCalc ? pal.primaryContainer : pal.containerHigh}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon
                          src={item.icon ?? commandIcon}
                          size={13}
                          tint={isSel || isCalc ? pal.onPrimaryContainer : pal.onSurfaceVariant}
                        />
                      </Row>
                      <Column gap={1} flexGrow={1} minWidth={0}>
                        <Text
                          size={isCalc ? 13.5 : 12.5}
                          weight={isSel || isCalc ? "bold" : 500}
                          lineHeight={1.15}
                          color={isCalc ? pal.primary : pal.onSurface}
                          maxLines={1}
                        >
                          {item.title}
                        </Text>
                        {item.subtitle && (
                          <Text size={10} lineHeight={1.15} color={pal.outline} maxLines={1}>
                            {item.subtitle}
                          </Text>
                        )}
                      </Column>
                      {item.shortcut && <Kbd keys={item.shortcut} />}
                      {item.category && (
                        <Row
                          height={18}
                          paddingX={6}
                          radius={sharp ? 0 : 5}
                          fill={isSel || isCalc ? pal.primary : pal.containerHigh}
                          alignItems="center"
                          justifyContent="center"
                        >
                          <Text
                            font="monospace"
                            size={8.5}
                            weight="bold"
                            lineHeight={1.1}
                            maxLines={1}
                            color={isSel || isCalc ? pal.onPrimary : pal.outline}
                          >
                            {item.category}
                          </Text>
                        </Row>
                      )}
                    </Pressable>
                  );
                }}
              />
            </Box>
          )}

          {/* GPUI-style Footer Keycap Legend */}
          <Divider />
          <Row width="100%" height={30} paddingX={14} gap={12} alignItems="center" fill={`${pal.container}aa`}>
            <Row gap={5} alignItems="center">
              <Kbd keys="↑↓" />
              <Label variant="caption" tone="muted">Navigate</Label>
            </Row>
            <Row gap={5} alignItems="center">
              <Kbd keys="Enter" />
              <Label variant="caption" tone="muted">Run</Label>
            </Row>
            <Row gap={5} alignItems="center">
              <Kbd keys="Esc" />
              <Label variant="caption" tone="muted">Close</Label>
            </Row>
            <Spacer />
            <Text font="monospace" size={9.5} lineHeight={1.1} color={pal.outline} maxLines={1} style={{ flexShrink: 0 }}>
              {`${results.length} items`}
            </Text>
          </Row>
        </Surface>
      </Group>
    </FocusScope>
  );
}

// ---------------------------------------------------------------------------
// 3. Hyprland Shell & Omarchy Theme Studio Switcher
// ---------------------------------------------------------------------------

export interface RiceSwitcherProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  layout: LayoutMode;
  wallpaperId: string;
  omarchyThemeId: string;
  spawnEffect: SpawnEffectId;
  onSelectRice: (id: RiceId) => void;
  onSelectWallpaper: (id: string) => void;
  onSelectOmarchyTheme: (id: string) => void;
  onChangeLayout: (mode: LayoutMode) => void;
  onChangeSpawnEffect: (id: SpawnEffectId) => void;
  onToggleOverview: () => void;
  onToggleScratchpad: () => void;
  onSpawnTerminal: () => void;
  onOpenLauncher: () => void;
  onClose: () => void;
}

export function RiceSwitcherModal(p: RiceSwitcherProps) {
  if (!p.open) return null;
  const { rice, pal, bounds } = p;
  const sharp = rice.windowRadius === 0;
  const modalW = Math.min(780, bounds.width - 36);
  const modalX = Math.round((bounds.width - modalW) / 2);
  const modalY = Math.max(44, Math.round((bounds.height - 476) / 2));
  const cardW = Math.floor((modalW - 40 - 12) / 2);
  const r = sharp ? 0 : 18;

  return (
    <FocusScope trap restoreFocus onEscape={p.onClose}>
      <Group>
        <Shortcut keys="Escape" onPress={p.onClose} />
        <Shortcut keys="1" onPress={() => { p.onSelectRice("caelestia"); p.onClose(); }} />
        <Shortcut keys="2" onPress={() => { p.onSelectRice("illogical"); p.onClose(); }} />
        <Shortcut keys="3" onPress={() => { p.onSelectRice("hyprglass"); p.onClose(); }} />
        <Shortcut keys="4" onPress={() => { p.onSelectRice("omarchy"); p.onClose(); }} />

        <Rect
          x={0}
          y={0}
          width={bounds.width}
          height={bounds.height}
          fill="#05060b7c"
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={rice.motion.snappy}
          onPointerDown={p.onClose}
        />

        <Surface
          variant="glass"
          x={modalX}
          y={modalY}
          width={modalW}
          radius={r}
          {...glassSurfaceProps(rice, pal, "switcher-glass", r)}
          flexDirection="column"
          padding={20}
          gap={14}
          initial={{ opacity: 0, transform: [translate(0, -12), scale(0.97)] }}
          exit={{ opacity: 0, transform: [translate(0, -8), scale(0.98)] }}
          transition={rice.motion.drawer}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <Row width="100%" alignItems="center" gap={12}>
            <Row
              width={34}
              height={34}
              radius={sharp ? 0 : 11}
              fill={pal.primaryContainer}
              alignItems="center"
              justifyContent="center"
            >
              <Icon src={paletteIcon} size={16} tint={pal.onPrimaryContainer} />
            </Row>
            <Column gap={2} flexGrow={1}>
              <Label variant="title">Hyprland Shell & Theme Studio</Label>
              <Label variant="caption" tone="muted">
                Press 1–4 or click to switch shell architecture · live preview wallpapers, Omarchy themes & shaders
              </Label>
            </Column>
            <Kbd keys="Esc" />
            <IconButton icon={closeIcon} size={26} iconSize={13} onPress={p.onClose} />
          </Row>

          {/* 2x2 Shell Architecture Cards */}
          <Row width="100%" gap={12} flexWrap="wrap">
            {RICE_ORDER.map((id, idx) => {
              const spec = RICES[id];
              const active = id === rice.id;
              const previewPal = spec.adaptivePalette
                ? (WALLPAPER_PALETTES.find((w) => w.id === spec.defaultWallpaper) ?? WALLPAPER_PALETTES[0]!)
                : (OMARCHY_THEMES.find((t) => t.id === p.omarchyThemeId) ?? OMARCHY_THEMES[0]!);
              const accent = previewPal.primary;

              return (
                <Pressable
                  key={id}
                  onPress={() => p.onSelectRice(id)}
                  style={({ hovered, pressed }) => ({
                    width: cardW,
                    height: 92,
                    padding: 12,
                    radius: sharp ? 0 : 13,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    fill: active ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
                    border: {
                      width: active ? 1.5 : 1,
                      color: active ? pal.primary : hovered ? `${accent}88` : pal.outlineVariant,
                    },
                    transform: scale(pressed ? 0.985 : 1),
                    transition: rice.motion.press,
                  })}
                >
                  {/* Miniature Architectural Thumbnail */}
                  <Rect
                    width={92}
                    height={66}
                    radius={spec.windowRadius === 0 ? 0 : 10}
                    clip
                    fill={previewPal.surface}
                    border={{ width: 1, color: `${accent}55` }}
                  >
                    {previewPal.src ? (
                      <Image src={previewPal.src} width={92} height={66} fit="cover" />
                    ) : (
                      <Rect width={92} height={66} fill={previewPal.surface} />
                    )}
                    {id === "caelestia" && (
                      <>
                        <Rect x={0} y={0} width={14} height={66} fill={previewPal.bezel} />
                        <Rect x={14} y={0} width={78} height={5} fill={previewPal.bezel} />
                        <Rect x={14} y={61} width={78} height={5} fill={previewPal.bezel} />
                        <Rect x={87} y={0} width={5} height={66} fill={previewPal.bezel} />
                        <Rect x={4} y={14} width={6} height={12} radius={3} fill={accent} />
                      </>
                    )}
                    {id === "illogical" && (
                      <>
                        <Rect x={0} y={0} width={92} height={11} fill={previewPal.bezel} />
                        <Rect x={24} y={53} width={44} height={9} radius={4.5} fill={`${previewPal.bezel}e8`} border={{ width: 1, color: `${accent}66` }} />
                      </>
                    )}
                    {id === "hyprglass" && (
                      <>
                        <Rect x={6} y={5} width={28} height={8} radius={4} fill="#ffffff2c" border={{ width: 1, color: "#ffffffaa" }} />
                        <Rect x={58} y={5} width={28} height={8} radius={4} fill="#ffffff2c" border={{ width: 1, color: "#ffffffaa" }} />
                        <Rect x={24} y={53} width={44} height={8} radius={4} fill="#ffffff2c" border={{ width: 1, color: "#ffffffaa" }} />
                      </>
                    )}
                    {id === "omarchy" && (
                      <>
                        <Rect x={0} y={0} width={92} height={8} fill={previewPal.bezel} />
                        <Rect x={2} y={2} width={12} height={4} fill={accent} />
                        <Rect x={4} y={12} width={44} height={50} fill={previewPal.container} border={{ width: 1, color: accent }} />
                        <Rect x={51} y={12} width={37} height={50} fill={previewPal.container} border={{ width: 1, color: previewPal.outlineVariant }} />
                      </>
                    )}
                  </Rect>

                  {/* Card Copy */}
                  <Column gap={3} flexGrow={1} minWidth={0}>
                    <Row width="100%" alignItems="center" gap={6}>
                      <Text size={13} weight="bold" lineHeight={1.15} maxLines={1} color={active ? pal.onPrimaryContainer : pal.onSurface}>
                        {spec.name}
                      </Text>
                      <Spacer />
                      {active ? (
                        <Row height={18} paddingX={7} radius={sharp ? 0 : 9} fill={pal.primary} alignItems="center" justifyContent="center" flexShrink={0}>
                          <Text font="monospace" size={8.5} weight="bold" lineHeight={1.1} maxLines={1} color={pal.onPrimary}>
                            ACTIVE
                          </Text>
                        </Row>
                      ) : (
                        <Kbd keys={`Alt+${idx + 1}`} />
                      )}
                    </Row>
                    <Text font="monospace" size={9} lineHeight={1.15} maxLines={1} color={active ? pal.onPrimaryContainer : accent}>
                      {spec.tag}
                    </Text>
                    <Text size={10.5} lineHeight={1.25} color={active ? pal.onPrimaryContainer : pal.onSurfaceVariant} maxLines={2}>
                      {spec.description}
                    </Text>
                  </Column>
                </Pressable>
              );
            })}
          </Row>

          {/* Live Wallpaper / Omarchy Palette Strip */}
          <Column width="100%" gap={7}>
            <Row width="100%" alignItems="center">
              <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} maxLines={1} color={pal.primary}>
                {rice.adaptivePalette ? "LIVE 4K WALLPAPERS & ADAPTIVE MD3 PALETTES" : "OMARCHY GLOBAL THEMES (WAYBAR + BORDERS + FOOT)"}
              </Text>
              <Spacer />
              <Label variant="caption" tone="muted">{`${pal.label} · ${pal.subtitle}`}</Label>
            </Row>

            {rice.adaptivePalette ? (
              <Row width="100%" gap={8} alignItems="center">
                {WALLPAPER_PALETTES.map((wp) => {
                  const active = wp.id === p.wallpaperId;
                  return (
                    <Pressable
                      key={wp.id}
                      onPress={() => p.onSelectWallpaper(wp.id)}
                      style={({ hovered, pressed }) => ({
                        flexGrow: 1,
                        height: 48,
                        radius: sharp ? 0 : 10,
                        clip: true,
                        border: {
                          width: active ? 2 : 1,
                          color: active ? wp.primary : hovered ? pal.onSurface : pal.outlineVariant,
                        },
                        transform: scale(pressed ? 0.96 : 1),
                        transition: rice.motion.press,
                      })}
                    >
                      <Image position="absolute" x={0} y={0} src={wp.src} width="100%" height={48} fit="cover" />
                      <Rect
                        position="absolute"
                        x={0}
                        y={28}
                        width="100%"
                        height={20}
                        fill="#080a10b8"
                        interactive={false}
                      />
                      <Row
                        position="absolute"
                        x={0}
                        y={28}
                        width="100%"
                        height={20}
                        paddingX={7}
                        alignItems="center"
                        gap={5}
                        interactive={false}
                      >
                        <Rect width={6} height={6} radius={3} fill={wp.primary} />
                        <Text size={9.5} weight={active ? "bold" : 500} lineHeight={1.1} color="#ffffff" maxLines={1}>
                          {wp.label}
                        </Text>
                      </Row>
                    </Pressable>
                  );
                })}
              </Row>
            ) : (
              <Row width="100%" gap={8} alignItems="center">
                {OMARCHY_THEMES.map((t) => {
                  const active = t.id === p.omarchyThemeId;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => p.onSelectOmarchyTheme(t.id)}
                      style={({ hovered, pressed }) => ({
                        flexGrow: 1,
                        height: 44,
                        paddingX: 10,
                        gap: 8,
                        flexDirection: "row",
                        alignItems: "center",
                        fill: active ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
                        border: { width: active ? 1.5 : 1, color: active ? pal.primary : pal.outlineVariant },
                        transform: scale(pressed ? 0.97 : 1),
                        transition: rice.motion.press,
                      })}
                    >
                      <Rect width={12} height={12} fill={t.swatch} />
                      <Column gap={1} flexGrow={1} minWidth={0}>
                        <Text size={10.5} weight="bold" lineHeight={1.1} color={active ? pal.onPrimaryContainer : pal.onSurface} maxLines={1}>
                          {t.label}
                        </Text>
                        <Text size={9} lineHeight={1.1} color={active ? pal.onPrimaryContainer : pal.outline} maxLines={1}>
                          {t.subtitle}
                        </Text>
                      </Column>
                    </Pressable>
                  );
                })}
              </Row>
            )}
          </Column>

          <Divider />

          {/* Bottom Controls Row: Tiling + Spawn Effect + Quick Actions */}
          <Row width="100%" alignItems="center" gap={12}>
            <Row alignItems="center" gap={8}>
              <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} maxLines={1} color={pal.outline} style={{ flexShrink: 0 }}>
                TILING
              </Text>
              <SegmentedControl
                value={p.layout}
                onChange={(v) => p.onChangeLayout(v)}
                options={[
                  { value: "dwindle", label: "Dwindle" },
                  { value: "master", label: "Master" },
                  { value: "niri", label: "Niri" },
                  { value: "canvas", label: "Canvas" },
                ]}
              />
            </Row>
            <Spacer />
            <Row alignItems="center" gap={6}>
              <Button label="Overview" size="small" variant="secondary" onPress={() => { p.onClose(); p.onToggleOverview(); }} />
              <Button label="Scratchpad" size="small" variant="secondary" onPress={() => { p.onClose(); p.onToggleScratchpad(); }} />
              <Button label="Apps" size="small" variant="secondary" onPress={() => { p.onClose(); p.onOpenLauncher(); }} />
              <Button label="Terminal" icon={plusIcon} size="small" variant="filled" onPress={() => { p.onClose(); p.onSpawnTerminal(); }} />
            </Row>
          </Row>
        </Surface>
      </Group>
    </FocusScope>
  );
}

// ---------------------------------------------------------------------------
// 4. SwayOSD-style Floating OSD (Layout Segmented HUD + Volume/Metric Bar)
// ---------------------------------------------------------------------------

export interface SwayOsdState {
  kind: "volume" | "metric" | "layout";
  label: string;
  valueText: string;
  progress?: number;
  layoutMode?: LayoutMode;
}

export function SwayOsd({
  osd,
  rice,
  pal,
  bounds,
  liftUp = 0,
}: {
  osd: SwayOsdState | null;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  liftUp?: number;
}) {
  const volume = useVolume();
  if (!osd) return null;

  const sharp = rice.windowRadius === 0;
  const h = 42;
  const r = sharp ? 0 : 21;
  const y = bounds.height - (rice.id === "illogical" || rice.id === "hyprglass" ? 118 : 74) - liftUp;

  if (osd.kind === "layout") {
    const modes: readonly { id: LayoutMode; label: string }[] = [
      { id: "dwindle", label: "Dwindle" },
      { id: "master", label: "Master" },
      { id: "niri", label: "Niri" },
      { id: "canvas", label: "Canvas" },
    ];
    const w = 412;
    const x = Math.round((bounds.width - w) / 2);
    return (
      <Surface
        variant="glass"
        x={x}
        y={y}
        width={w}
        height={h}
        radius={r}
        paddingX={12}
        gap={8}
        flexDirection="row"
        alignItems="center"
        justifyContent="center"
        interactive={false}
        {...glassSurfaceProps(rice, pal, "osd-glass", r)}
        initial={{ opacity: 0, transform: [translate(0, 12), scale(0.95)] }}
        exit={{ opacity: 0, transform: [translate(0, 8), scale(0.96)] }}
        transition={rice.motion.popover}
      >
        <Text
          font="monospace"
          size={9.5}
          weight="bold"
          lineHeight={1.1}
          color={pal.outline}
          maxLines={1}
          style={{ flexShrink: 0 }}
        >
          TILING
        </Text>
        <Row gap={4} alignItems="center" flexGrow={1}>
          {modes.map((m) => {
            const active = osd.layoutMode === m.id;
            return (
              <Row
                key={m.id}
                flexGrow={1}
                height={28}
                paddingX={8}
                radius={sharp ? 0 : 14}
                fill={active ? pal.primary : pal.container}
                alignItems="center"
                justifyContent="center"
              >
                <Text
                  size={11}
                  weight={active ? "bold" : 500}
                  lineHeight={1.1}
                  color={active ? pal.onPrimary : pal.onSurfaceVariant}
                  maxLines={1}
                >
                  {m.label}
                </Text>
              </Row>
            );
          })}
        </Row>
      </Surface>
    );
  }

  const muted = volume?.muted ?? false;
  const progress = osd.kind === "volume" ? (volume?.volume ?? 0) : (osd.progress ?? 0);
  const valueText = osd.kind === "volume" ? (muted ? "MUTE" : `${Math.round(progress * 100)}%`) : osd.valueText;
  const w = 276;
  const x = Math.round((bounds.width - w) / 2);

  return (
    <Surface
      variant="glass"
      x={x}
      y={y}
      width={w}
      height={h}
      radius={r}
      paddingX={14}
      gap={10}
      flexDirection="row"
      alignItems="center"
      interactive={false}
      {...glassSurfaceProps(rice, pal, "osd-glass", r)}
      initial={{ opacity: 0, transform: [translate(0, 12), scale(0.95)] }}
      exit={{ opacity: 0, transform: [translate(0, 8), scale(0.96)] }}
      transition={rice.motion.popover}
    >
      {osd.kind === "volume" ? (
        <Icon src={muted ? volumeMutedIcon : volumeIcon} size={15} tint={muted ? pal.danger : pal.primary} />
      ) : (
        <Text
          font="monospace"
          size={9.5}
          weight="bold"
          lineHeight={1.1}
          color={pal.primary}
          width={52}
          maxLines={1}
        >
          {osd.label}
        </Text>
      )}
      <Box flexGrow={1} height={6} radius={sharp ? 0 : 3} fill={pal.containerHighest} clip>
        <Rect
          width={`${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`}
          height={6}
          radius={sharp ? 0 : 3}
          fill={osd.kind === "volume" && muted ? pal.danger : pal.primary}
        />
      </Box>
      <Text
        font="monospace"
        size={11}
        weight="bold"
        lineHeight={1.1}
        color={osd.kind === "volume" && muted ? pal.danger : pal.onSurface}
        width={44}
        align="end"
        maxLines={1}
      >
        {valueText}
      </Text>
    </Surface>
  );
}

// ---------------------------------------------------------------------------
// 5. Shell Toast (Top-Anchored, Zero Dock Collision)
// ---------------------------------------------------------------------------

export function ShellToast({
  title,
  body,
  rice,
  pal,
  bounds,
}: {
  title: string;
  body?: string;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
}) {
  const sharp = rice.windowRadius === 0;
  const topY = rice.id === "caelestia" ? 20 : rice.id === "hyprglass" ? 60 : rice.id === "omarchy" ? 36 : 48;
  const r = sharp ? 0 : 18;

  return (
    <Box
      position="absolute"
      x={0}
      y={topY}
      width={bounds.width}
      alignItems="center"
      justifyContent="center"
      interactive={false}
    >
      <Surface
        variant="glass"
        height={34}
        paddingX={14}
        gap={8}
        radius={r}
        flexDirection="row"
        alignItems="center"
        justifyContent="center"
        {...glassSurfaceProps(rice, pal, "toast-glass", r)}
        initial={{ opacity: 0, transform: [translate(0, -10), scale(0.96)] }}
        exit={{ opacity: 0, transform: [translate(0, -8), scale(0.96)] }}
        transition={rice.motion.popover}
      >
        <Rect width={6} height={6} radius={sharp ? 0 : 3} fill={pal.primary} />
        <Text size={11.5} weight="bold" lineHeight={1.15} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
          {title}
        </Text>
        {body && (
          <Text font="monospace" size={10} lineHeight={1.15} color={pal.outline} maxLines={1} style={{ flexShrink: 0 }}>
            {body}
          </Text>
        )}
      </Surface>
    </Box>
  );
}
