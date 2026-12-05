/**
 * 4 Authentic, Refined Hyprland Shell Chromes with Zero-Truncation Screen-Level
 * Tooltips, Fixed-Width Tiling Mode Pills, Anchored Popover Triggers, Window Menu
 * Triggers, Spring Hover/Press States, and Isolated `memo` Leaves:
 *
 *   1. Caelestia Shell   — Full-screen concave picture-frame bezel (`hole` ring) + vertical MD3 rail
 *   2. Illogical Impulse — end-4 top MD3 bar with concave corner fillets + floating bottom pill dock
 *   3. HyprGlass         — Zero-idle-cost Crystal Optical Liquid Glass top islands + floating glass dock
 *   4. Omarchy           — Razor-clean 28px Waybar synced to 6 global Omarchy themes
 */

import { execFile } from "node:child_process";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Box, Group, Rect, Spacer, Text, scale, translate } from "proscenium";
import { Column, Icon, Kbd, Pressable, Row, Surface } from "proscenium/ui";
import { useTime } from "../lib/system/clock.js";
import { useVolume } from "../lib/system/sound.js";
import { caelestiaFrameShader, crystalGlassShader, end4BarFrameShader } from "./glass.js";
import type { PopoverId } from "./Popovers.js";
import { useMetrics } from "./system.js";
import type { LayoutMode, MaterialPalette, RiceArchitecture, RiceId } from "./themes.js";

import codeIcon from "../agents/icons/code.svg";
import gridIcon from "../agents/icons/grid.svg";
import paletteIcon from "../agents/icons/palette.svg";
import searchIcon from "../agents/icons/search.svg";
import shellIcon from "../agents/icons/shell.svg";
import slidersIcon from "../agents/icons/sliders.svg";
import splitIcon from "../agents/icons/split.svg";
import volumeMutedIcon from "../icons/volume-muted.svg";
import volumeIcon from "../icons/volume.svg";

export interface ShellInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function getShellInsets(riceId: RiceId): ShellInsets {
  switch (riceId) {
    case "caelestia":
      return { left: 50, top: 10, right: 10, bottom: 10 };
    case "illogical":
      return { left: 0, top: 38, right: 0, bottom: 72 };
    case "hyprglass":
      return { left: 0, top: 60, right: 0, bottom: 78 };
    case "omarchy":
      return { left: 0, top: 28, right: 0, bottom: 0 };
  }
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Number.isFinite(r) ? r : 0.08, Number.isFinite(g) ? g : 0.09, Number.isFinite(b) ? b : 0.13];
}

export function changeVolume(delta: number): void {
  const step = `${Math.round(Math.abs(delta) * 100)}%${delta >= 0 ? "+" : "-"}`;
  execFile("wpctl", ["set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@", step], () => {});
}

// ---------------------------------------------------------------------------
// Screen-Level Zero-Truncation Bar Tooltip (never squished by narrow buttons!)
// ---------------------------------------------------------------------------

interface TipSpec {
  label: string;
  shortcut?: string;
  /** Screen-space anchor zone */
  zone: "top-left" | "top-center" | "top-right" | "dock" | "rail";
  /** Optional Y for Caelestia left rail buttons */
  railY?: number;
}

function useBarTip() {
  const [tip, setTip] = useState<TipSpec | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastClosedRef = useRef(0);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const show = useCallback((next: TipSpec) => {
    clearTimeout(timerRef.current);
    const warm = performance.now() - lastClosedRef.current < 320;
    if (warm) {
      setTip(next);
    } else {
      timerRef.current = setTimeout(() => setTip(next), 380);
    }
  }, []);

  const hide = useCallback(() => {
    clearTimeout(timerRef.current);
    setTip((cur) => {
      if (cur) lastClosedRef.current = performance.now();
      return null;
    });
  }, []);

  const bind = useCallback(
    (spec: TipSpec) => ({
      onHoverChange: (hovered: boolean) => {
        if (hovered) show(spec);
        else hide();
      },
    }),
    [show, hide],
  );

  return { tip, bind, hide };
}

function FloatingBarTip({
  tip,
  rice,
  pal,
  width,
  height,
}: {
  tip: TipSpec | null;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  width: number;
  height: number;
}) {
  if (!tip) return null;
  const sharp = rice.windowRadius === 0;
  const topY = rice.id === "hyprglass" ? 58 : rice.id === "omarchy" ? 34 : 44;

  const pill = (
    <Surface
      variant="glass"
      height={28}
      paddingX={10}
      gap={7}
      radius={sharp ? 0 : 14}
      fill={`${pal.bezel}f5`}
      border={{ width: 1, color: pal.outlineVariant }}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      interactive={false}
      initial={{ opacity: 0, transform: scale(0.95) }}
      exit={{ opacity: 0, transform: scale(0.95) }}
      transition={rice.motion.snappy}
    >
      <Text size={11} weight={600} lineHeight={1.15} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
        {tip.label}
      </Text>
      {tip.shortcut && <Kbd keys={tip.shortcut} />}
    </Surface>
  );

  if (tip.zone === "rail") {
    return (
      <Box
        position="absolute"
        x={58}
        y={Math.max(12, Math.min(height - 44, (tip.railY ?? 24) - 14))}
        interactive={false}
      >
        {pill}
      </Box>
    );
  }

  if (tip.zone === "dock") {
    return (
      <Row
        position="absolute"
        x={0}
        y={height - (rice.id === "hyprglass" ? 102 : 96)}
        width={width}
        alignItems="center"
        justifyContent="center"
        interactive={false}
      >
        {pill}
      </Row>
    );
  }

  return (
    <Row
      position="absolute"
      x={0}
      y={topY}
      width={width}
      paddingX={14}
      alignItems="center"
      justifyContent={
        tip.zone === "top-left"
          ? "flex-start"
          : tip.zone === "top-right"
            ? "flex-end"
            : "center"
      }
      interactive={false}
    >
      {pill}
    </Row>
  );
}

// ---------------------------------------------------------------------------
// Isolated `memo` Dynamic Leaves (0 root re-renders on clock/proc/audio ticks)
// ---------------------------------------------------------------------------

const ClockLeaf = memo(function ClockLeaf({
  mode,
  primary,
  secondary,
  size = 11.5,
}: {
  mode: "stacked" | "inline";
  primary: string;
  secondary: string;
  size?: number;
}) {
  const now = useTime();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const dateStr = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  if (mode === "stacked") {
    return (
      <Column alignItems="center" justifyContent="center" gap={2} flexShrink={0}>
        <Text font="monospace" size={13.5} weight="bold" color={primary} lineHeight={1.08} align="center" maxLines={1}>
          {hh}
        </Text>
        <Text font="monospace" size={13.5} weight="bold" color={secondary} lineHeight={1.08} align="center" maxLines={1}>
          {mm}
        </Text>
      </Column>
    );
  }
  return (
    <Row alignItems="center" gap={7} flexShrink={0}>
      <Text font="monospace" size={size} weight="bold" color={primary} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>
        {`${hh}:${mm}`}
      </Text>
      <Text size={size - 1} color={secondary} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>
        {dateStr}
      </Text>
    </Row>
  );
});

const MetricsLeaf = memo(function MetricsLeaf({
  compact,
  accent,
  muted,
  size = 10,
}: {
  compact?: boolean;
  accent: string;
  muted: string;
  size?: number;
}) {
  const m = useMetrics();
  if (compact) {
    return (
      <Column alignItems="center" justifyContent="center" gap={2} flexShrink={0}>
        <Text font="monospace" size={9} weight="bold" color={accent} lineHeight={1.1} align="center" maxLines={1}>
          {`${m.cpu}%`}
        </Text>
        <Text font="monospace" size={8.5} color={muted} lineHeight={1.1} align="center" maxLines={1}>
          {`${m.mem}%`}
        </Text>
      </Column>
    );
  }
  return (
    <Row alignItems="center" gap={8} flexShrink={0}>
      <Row alignItems="center" gap={3} flexShrink={0}>
        <Text font="monospace" size={size - 0.5} color={muted} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>CPU</Text>
        <Text font="monospace" size={size} weight={600} color={accent} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>{`${m.cpu}%`}</Text>
      </Row>
      <Row alignItems="center" gap={3} flexShrink={0}>
        <Text font="monospace" size={size - 0.5} color={muted} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>MEM</Text>
        <Text font="monospace" size={size} weight={600} color={accent} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>{`${m.mem}%`}</Text>
      </Row>
    </Row>
  );
});

const VolumeLeaf = memo(function VolumeLeaf({
  compact,
  tint,
  mutedTint,
  text,
  size = 10,
}: {
  compact?: boolean;
  tint: string;
  mutedTint: string;
  text: string;
  size?: number;
}) {
  const vol = useVolume();
  const muted = vol?.muted ?? false;
  const pct = vol ? Math.round(vol.volume * 100) : 0;
  return (
    <Row alignItems="center" justifyContent="center" gap={5} flexShrink={0}>
      <Icon src={muted ? volumeMutedIcon : volumeIcon} size={compact ? 14 : 13} tint={muted ? mutedTint : tint} />
      {!compact && (
        <Text font="monospace" size={size} weight={600} color={muted ? mutedTint : text} lineHeight={1.15} maxLines={1} style={{ flexShrink: 0 }}>
          {muted ? "MUTE" : `${pct}%`}
        </Text>
      )}
    </Row>
  );
});

export interface ShellChromeProps {
  rice: RiceArchitecture;
  pal: MaterialPalette;
  width: number;
  height: number;
  workspace: number;
  workspaceCounts: readonly number[];
  layout: LayoutMode;
  focusedTitle: string;
  activePopover: PopoverId;
  overviewOpen: boolean;
  onSelectWorkspace: (ws: number) => void;
  onStepWorkspace: (delta: number) => void;
  onCycleLayout: () => void;
  onTogglePopover: (id: Exclude<PopoverId, null>) => void;
  onOpenWindowMenu: (x: number, y: number) => void;
  onToggleOverview: () => void;
  onOpenLauncher: () => void;
  onOpenRiceSwitcher: () => void;
  onSpawnTerminal: () => void;
  onSpawnHtop: () => void;
  onToggleScratchpad: () => void;
  onVolumeScroll: (delta: number) => void;
}

// ---------------------------------------------------------------------------
// 1. CAELESTIA SHELL — Concave Picture-Frame Bezel + Vertical MD3 Rail
// ---------------------------------------------------------------------------

function CaelestiaChrome(p: ShellChromeProps & { bindTip: (s: TipSpec) => { onHoverChange: (h: boolean) => void }; hideTip: () => void }) {
  const { rice, pal, width, height, workspace, workspaceCounts, activePopover, bindTip, hideTip } = p;
  const [br, bg, bb] = hexToRgb01(pal.bezel);
  const [rr, rg, rb] = hexToRgb01(pal.outlineVariant);
  const railW = 50;
  const edge = 10;
  const innerR = 20;

  return (
    <Group>
      {/* Full-screen hollow concave bezel (inner desktop pixels completely skipped!) */}
      <Rect
        x={0}
        y={0}
        width={width}
        height={height}
        interactive={false}
        shaders={[
          {
            id: "caelestia-bezel",
            shader: caelestiaFrameShader,
            uniforms: {
              insetL: railW,
              insetT: edge,
              insetR: edge,
              insetB: edge,
              cornerR: innerR,
              bezelCol: [br, bg, bb, 1.0],
              rimCol: [rr, rg, rb, 0.55],
            },
          },
        ]}
      />

      {/* Left Vertical Material 3 Rail */}
      <Column x={0} y={0} width={railW} height={height} paddingY={12} alignItems="center" gap={10}>
        {/* Top Shell Switcher Orb */}
        <Pressable
          {...bindTip({ label: "Shell & Theme Studio", shortcut: "Alt+M", zone: "rail", railY: 29 })}
          onPress={() => { hideTip(); p.onOpenRiceSwitcher(); }}
          style={({ hovered, pressed }) => ({
            width: 34,
            height: 34,
            radius: 17,
            alignItems: "center",
            justifyContent: "center",
            fill: pressed ? pal.primary : hovered ? pal.primaryContainer : pal.containerHigh,
            transform: scale(pressed ? 0.92 : hovered ? 1.04 : 1),
            transition: rice.motion.popover,
          })}
        >
          {({ pressed }) => (
            <Icon src={paletteIcon} size={16} tint={pressed ? pal.onPrimary : pal.primary} />
          )}
        </Pressable>

        {/* Vertical Material 3 Workspace Pill Container */}
        <Column
          width={36}
          paddingY={6}
          gap={5}
          alignItems="center"
          radius={18}
          fill={pal.container}
          onWheel={({ delta, discrete }) => {
            const d = discrete || (Math.abs(delta) >= 8 ? delta : 0);
            if (d !== 0) p.onStepWorkspace(d > 0 ? 1 : -1);
          }}
        >
          {[1, 2, 3, 4, 5].map((ws) => {
            const active = ws === workspace;
            const occupied = (workspaceCounts[ws - 1] ?? 0) > 0;
            return (
              <Pressable
                key={ws}
                onPress={() => p.onSelectWorkspace(ws)}
                style={({ hovered, pressed }) => ({
                  width: 24,
                  height: active ? 32 : 22,
                  radius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: active
                    ? pal.primary
                    : hovered
                      ? pal.containerHighest
                      : occupied
                        ? pal.primaryContainer
                        : "#00000000",
                  transform: scale(pressed ? 0.92 : 1),
                  transition: rice.motion.drawer,
                })}
              >
                <Text
                  font="monospace"
                  size={10.5}
                  weight={active ? "bold" : 500}
                  lineHeight={1.1}
                  maxLines={1}
                  color={active ? pal.onPrimary : occupied ? pal.onPrimaryContainer : pal.outline}
                >
                  {ws}
                </Text>
              </Pressable>
            );
          })}
        </Column>

        <Spacer />

        {/* Center Stacked Clock -> Calendar Popover */}
        <Pressable
          {...bindTip({ label: "Calendar & Display Toggles", zone: "rail", railY: Math.round(height * 0.48) })}
          onPress={() => { hideTip(); p.onTogglePopover("calendar"); }}
          style={({ hovered, pressed }) => ({
            width: 36,
            paddingY: 8,
            radius: 14,
            alignItems: "center",
            justifyContent: "center",
            fill:
              activePopover === "calendar"
                ? pal.primaryContainer
                : hovered
                  ? pal.containerHighest
                  : pal.container,
            transform: scale(pressed ? 0.94 : 1),
            transition: rice.motion.popover,
          })}
        >
          <ClockLeaf
            mode="stacked"
            primary={activePopover === "calendar" ? pal.onPrimaryContainer : pal.onSurface}
            secondary={pal.primary}
          />
        </Pressable>

        <Spacer />

        {/* Tiling / Infinite Canvas Mode Badge -> Cycle Layout */}
        <Pressable
          {...bindTip({ label: `Layout: ${p.layout.toUpperCase()}`, shortcut: "Super+L", zone: "rail", railY: height - 252 })}
          onPress={() => { hideTip(); p.onCycleLayout(); }}
          style={({ hovered, pressed }) => ({
            width: 36,
            height: 24,
            radius: 12,
            alignItems: "center",
            justifyContent: "center",
            fill:
              p.layout === "canvas"
                ? pal.primaryContainer
                : hovered
                  ? pal.containerHighest
                  : pal.container,
            transform: scale(pressed ? 0.94 : 1),
            transition: rice.motion.press,
          })}
        >
          <Text
            font="monospace"
            size={p.layout === "canvas" ? 13 : 9.5}
            weight="bold"
            lineHeight={1.1}
            color={p.layout === "canvas" ? pal.onPrimaryContainer : pal.secondary}
            maxLines={1}
          >
            {p.layout === "dwindle" ? "DW" : p.layout === "master" ? "MS" : p.layout === "niri" ? "NR" : "∞"}
          </Text>
        </Pressable>

        {/* System Telemetry Pill -> System Monitor Sparkline Popover */}
        <Pressable
          {...bindTip({ label: "System Telemetry", zone: "rail", railY: height - 210 })}
          onPress={() => { hideTip(); p.onTogglePopover("system"); }}
          style={({ hovered, pressed }) => ({
            width: 36,
            paddingY: 7,
            radius: 14,
            alignItems: "center",
            justifyContent: "center",
            fill:
              activePopover === "system"
                ? pal.primaryContainer
                : hovered
                  ? pal.containerHighest
                  : pal.container,
            transform: scale(pressed ? 0.94 : 1),
            transition: rice.motion.popover,
          })}
        >
          <MetricsLeaf compact accent={pal.primary} muted={pal.onSurfaceVariant} />
        </Pressable>

        {/* Bottom Utility Stack */}
        <Column width={36} paddingY={5} gap={4} alignItems="center" radius={18} fill={pal.container}>
          <Pressable
            {...bindTip({ label: "Workspaces Overview", shortcut: "Super+O", zone: "rail", railY: height - 160 })}
            onPress={() => { hideTip(); p.onToggleOverview(); }}
            style={({ hovered, pressed }) => ({
              width: 28,
              height: 28,
              radius: 14,
              alignItems: "center",
              justifyContent: "center",
              fill: p.overviewOpen ? pal.primaryContainer : hovered ? pal.containerHighest : "#00000000",
              transform: scale(pressed ? 0.92 : 1),
              transition: rice.motion.press,
            })}
          >
            <Icon src={gridIcon} size={14} tint={p.overviewOpen ? pal.onPrimaryContainer : pal.onSurfaceVariant} />
          </Pressable>

          <Pressable
            {...bindTip({ label: "Apps & Math Launcher", shortcut: "Super+Space", zone: "rail", railY: height - 128 })}
            onPress={() => { hideTip(); p.onOpenLauncher(); }}
            style={({ hovered, pressed }) => ({
              width: 28,
              height: 28,
              radius: 14,
              alignItems: "center",
              justifyContent: "center",
              fill: hovered ? pal.containerHighest : "#00000000",
              transform: scale(pressed ? 0.92 : 1),
              transition: rice.motion.press,
            })}
          >
            <Icon src={searchIcon} size={14} tint={pal.onSurfaceVariant} />
          </Pressable>

          <Pressable
            {...bindTip({ label: "New Terminal", shortcut: "Super+Return", zone: "rail", railY: height - 96 })}
            onPress={() => { hideTip(); p.onSpawnTerminal(); }}
            style={({ hovered, pressed }) => ({
              width: 28,
              height: 28,
              radius: 14,
              alignItems: "center",
              justifyContent: "center",
              fill: hovered ? pal.containerHighest : "#00000000",
              transform: scale(pressed ? 0.92 : 1),
              transition: rice.motion.press,
            })}
          >
            <Icon src={shellIcon} size={14} tint={pal.onSurfaceVariant} />
          </Pressable>

          <Row onWheel={({ delta }) => p.onVolumeScroll(delta < 0 ? 0.05 : -0.05)} alignItems="center">
            <Pressable
              {...bindTip({ label: "PipeWire Audio (Scroll)", zone: "rail", railY: height - 64 })}
              onPress={() => { hideTip(); p.onTogglePopover("audio"); }}
              style={({ hovered, pressed }) => ({
                width: 28,
                height: 28,
                radius: 14,
                alignItems: "center",
                justifyContent: "center",
                fill: activePopover === "audio" ? pal.primaryContainer : hovered ? pal.containerHighest : "#00000000",
                transform: scale(pressed ? 0.92 : 1),
                transition: rice.motion.press,
              })}
            >
              <VolumeLeaf compact tint={pal.onSurfaceVariant} mutedTint={pal.danger} text={pal.onSurface} />
            </Pressable>
          </Row>

          <Pressable
            {...bindTip({ label: "Control Center", shortcut: "Super+N", zone: "rail", railY: height - 32 })}
            onPress={() => { hideTip(); p.onTogglePopover("control"); }}
            style={({ hovered, pressed }) => ({
              width: 28,
              height: 28,
              radius: 14,
              alignItems: "center",
              justifyContent: "center",
              fill: activePopover === "control" ? pal.primary : hovered ? pal.containerHighest : pal.containerHigh,
              transform: scale(pressed ? 0.92 : 1),
              transition: rice.motion.press,
            })}
          >
            <Icon src={slidersIcon} size={14} tint={activePopover === "control" ? pal.onPrimary : pal.primary} />
          </Pressable>
        </Column>
      </Column>
    </Group>
  );
}

// ---------------------------------------------------------------------------
// 2. ILLOGICAL IMPULSE (end-4) — Concave Top Bar + Floating Bottom Pill Dock
// ---------------------------------------------------------------------------

function End4Chrome(p: ShellChromeProps & { bindTip: (s: TipSpec) => { onHoverChange: (h: boolean) => void }; hideTip: () => void }) {
  const { rice, pal, width, height, workspace, workspaceCounts, layout, focusedTitle, activePopover, bindTip, hideTip } = p;
  const [br, bg, bb] = hexToRgb01(pal.bezel);
  const [rr, rg, rb] = hexToRgb01(pal.outlineVariant);
  const barH = 38;
  const filletR = 16;

  const dockItems = [
    { icon: paletteIcon, label: "Shell & Theme Studio", shortcut: "Alt+M", active: false, onPress: p.onOpenRiceSwitcher },
    { icon: shellIcon, label: "New Terminal", shortcut: "Super+Return", active: false, onPress: p.onSpawnTerminal },
    { icon: splitIcon, label: "System Monitor (htop)", shortcut: undefined, active: false, onPress: p.onSpawnHtop },
    { icon: codeIcon, label: "Scratchpad Terminal", shortcut: "Super+S", active: false, onPress: p.onToggleScratchpad },
    { icon: gridIcon, label: "Workspaces Overview", shortcut: "Super+O", active: p.overviewOpen, onPress: p.onToggleOverview },
    { icon: searchIcon, label: "Apps & Math Launcher", shortcut: "Super+Space", active: false, onPress: p.onOpenLauncher },
    { icon: slidersIcon, label: "Control Center", shortcut: "Super+N", active: activePopover === "control", onPress: () => p.onTogglePopover("control") },
  ];

  return (
    <Group>
      {/* Top Bar + Concave Downward Screen Corner Fillets */}
      <Rect
        x={0}
        y={0}
        width={width}
        height={barH + filletR}
        interactive={false}
        shaders={[
          {
            id: "end4-bar-frame",
            shader: end4BarFrameShader,
            uniforms: {
              barH,
              cornerR: filletR,
              barCol: [br, bg, bb, 0.97],
              rimCol: [rr, rg, rb, 0.55],
            },
          },
        ]}
      />

      {/* Top Bar Content */}
      <Row x={0} y={0} width={width} height={barH} paddingX={10} alignItems="center">
        {/* Left Group */}
        <Row alignItems="center" gap={8}>
          <Pressable
            {...bindTip({ label: "Shell & Theme Studio", shortcut: "Alt+M", zone: "top-left" })}
            onPress={() => { hideTip(); p.onOpenRiceSwitcher(); }}
            style={({ hovered, pressed }) => ({
              height: 26,
              paddingX: 10,
              radius: 13,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              fill: pressed ? pal.primary : hovered ? pal.primaryContainer : pal.container,
              transform: scale(pressed ? 0.96 : 1),
              transition: rice.motion.press,
            })}
          >
            {({ pressed }) => (
              <>
                <Icon src={paletteIcon} size={13} tint={pressed ? pal.onPrimary : pal.primary} />
                <Text size={11} weight="bold" lineHeight={1.15} color={pressed ? pal.onPrimary : pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
                  end-4
                </Text>
              </>
            )}
          </Pressable>

          {/* Workspaces Pill */}
          <Row
            height={26}
            paddingX={4}
            gap={3}
            alignItems="center"
            radius={13}
            fill={pal.container}
            onWheel={({ delta, discrete }) => {
              const d = discrete || (Math.abs(delta) >= 8 ? delta : 0);
              if (d !== 0) p.onStepWorkspace(d > 0 ? 1 : -1);
            }}
          >
            {[1, 2, 3, 4, 5].map((ws) => {
              const active = ws === workspace;
              const occupied = (workspaceCounts[ws - 1] ?? 0) > 0;
              return (
                <Pressable
                  key={ws}
                  onPress={() => p.onSelectWorkspace(ws)}
                  style={({ hovered, pressed }) => ({
                    width: active ? 32 : 22,
                    height: 19,
                    radius: 9.5,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: active
                      ? pal.primary
                      : hovered
                        ? pal.containerHighest
                        : occupied
                          ? pal.primaryContainer
                          : "#00000000",
                    transform: scale(pressed ? 0.94 : 1),
                    transition: rice.motion.drawer,
                  })}
                >
                  <Text
                    font="monospace"
                    size={10}
                    weight={active ? "bold" : 500}
                    lineHeight={1.1}
                    maxLines={1}
                    color={active ? pal.onPrimary : occupied ? pal.onPrimaryContainer : pal.outline}
                  >
                    {ws}
                  </Text>
                </Pressable>
              );
            })}
          </Row>

          {/* Active Window Pill -> Window Actions Menu (capped width so it never crowds bar!) */}
          {width >= 960 && (
            <Pressable
              {...bindTip({ label: "Window Actions Menu", zone: "top-left" })}
              onPress={() => { hideTip(); p.onOpenWindowMenu(246, barH + 6); }}
              style={({ hovered }) => ({
                height: 26,
                maxWidth: Math.min(220, Math.round(width * 0.16)),
                paddingX: 10,
                radius: 13,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : pal.container,
              })}
            >
              <Text size={10.5} lineHeight={1.15} color={pal.onSurfaceVariant} maxLines={1}>
                {focusedTitle}
              </Text>
            </Pressable>
          )}
        </Row>

        <Spacer />

        {/* Center Clock -> Calendar Popover */}
        <Pressable
          {...bindTip({ label: "Calendar & Display Toggles", zone: "top-center" })}
          onPress={() => { hideTip(); p.onTogglePopover("calendar"); }}
          style={({ hovered, pressed }) => ({
            height: 26,
            paddingX: 12,
            radius: 13,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            fill:
              activePopover === "calendar"
                ? pal.primaryContainer
                : hovered
                  ? pal.containerHighest
                  : pal.container,
            transform: scale(pressed ? 0.96 : 1),
            transition: rice.motion.press,
          })}
        >
          <ClockLeaf
            mode="inline"
            primary={activePopover === "calendar" ? pal.onPrimaryContainer : pal.onSurface}
            secondary={activePopover === "calendar" ? pal.onPrimaryContainer : pal.outline}
          />
        </Pressable>

        <Spacer />

        {/* Right Telemetry + Fixed-Width Layout Pill + Audio */}
        <Row alignItems="center" gap={6}>
          <Pressable
            {...bindTip({ label: "System Telemetry", zone: "top-right" })}
            onPress={() => { hideTip(); p.onTogglePopover("system"); }}
            style={({ hovered, pressed }) => ({
              height: 26,
              paddingX: 10,
              radius: 13,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              fill:
                activePopover === "system"
                  ? pal.primaryContainer
                  : hovered
                    ? pal.containerHighest
                    : pal.container,
              transform: scale(pressed ? 0.96 : 1),
              transition: rice.motion.press,
            })}
          >
            <MetricsLeaf
              accent={activePopover === "system" ? pal.onPrimaryContainer : pal.onSurface}
              muted={activePopover === "system" ? pal.onPrimaryContainer : pal.onSurfaceVariant}
            />
          </Pressable>

          <Pressable
            {...bindTip({ label: "Cycle Tiling Layout", shortcut: "Super+L", zone: "top-right" })}
            onPress={() => { hideTip(); p.onCycleLayout(); }}
            style={({ hovered, pressed }) => ({
              width: 66,
              height: 26,
              radius: 13,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              fill: hovered ? pal.containerHighest : pal.container,
              transform: scale(pressed ? 0.96 : 1),
              transition: rice.motion.press,
            })}
          >
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.15} color={pal.secondary} maxLines={1}>
              {layout.toUpperCase()}
            </Text>
          </Pressable>

          <Row onWheel={({ delta }) => p.onVolumeScroll(delta < 0 ? 0.05 : -0.05)} alignItems="center">
            <Pressable
              {...bindTip({ label: "PipeWire Audio (Scroll)", zone: "top-right" })}
              onPress={() => { hideTip(); p.onTogglePopover("audio"); }}
              style={({ hovered, pressed }) => ({
                height: 26,
                paddingX: 10,
                radius: 13,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                fill:
                  activePopover === "audio"
                    ? pal.primaryContainer
                    : hovered
                      ? pal.containerHighest
                      : pal.container,
                transform: scale(pressed ? 0.96 : 1),
                transition: rice.motion.press,
              })}
            >
              <VolumeLeaf tint={pal.primary} mutedTint={pal.danger} text={pal.onSurface} />
            </Pressable>
          </Row>
        </Row>
      </Row>

      {/* Bottom Floating Material 3 Pill Dock */}
      <Row
        x={0}
        y={height - 62}
        width={width}
        height={50}
        alignItems="center"
        justifyContent="center"
        interactive={false}
      >
        <Row
          height={48}
          paddingX={8}
          gap={6}
          alignItems="center"
          radius={24}
          fill={`${pal.bezel}ea`}
          blur={20}
          border={{ width: 1, color: pal.outlineVariant }}
          shadow={{ color: "#00000054", blur: 20, y: 8 }}
        >
          {dockItems.map((item) => (
            <Pressable
              key={item.label}
              {...bindTip({ label: item.label, shortcut: item.shortcut, zone: "dock" })}
              onPress={() => { hideTip(); item.onPress(); }}
              style={({ hovered, pressed }) => ({
                width: 36,
                height: 36,
                radius: 18,
                alignItems: "center",
                justifyContent: "center",
                fill: item.active
                  ? pal.primaryContainer
                  : hovered
                    ? pal.containerHighest
                    : pal.container,
                transform: pressed
                  ? scale(0.92)
                  : hovered
                    ? [translate(0, -4), scale(1.1)]
                    : scale(1),
                transition: rice.motion.popover,
              })}
            >
              <Icon src={item.icon} size={16} tint={item.active ? pal.onPrimaryContainer : pal.onSurface} />
            </Pressable>
          ))}
        </Row>
      </Row>
    </Group>
  );
}

// ---------------------------------------------------------------------------
// 3. HYPRGLASS — Zero-Idle-Cost Crystal Optical Liquid Glass Islands & Dock
// ---------------------------------------------------------------------------

function HyprGlassChrome(p: ShellChromeProps & { bindTip: (s: TipSpec) => { onHoverChange: (h: boolean) => void }; hideTip: () => void }) {
  const { rice, pal, width, height, workspace, workspaceCounts, layout, focusedTitle, activePopover, bindTip, hideTip } = p;
  const [tr, tg, tb] = hexToRgb01(pal.bezel);

  const glass = (id: string) => ({
    fill: `${pal.surface}74`,
    shaders: [
      {
        id,
        shader: crystalGlassShader,
        uniforms: {
          refract: 18,
          dispersion: 0.14,
          frost: 1.6,
          tint: [tr, tg, tb, 0.34] as [number, number, number, number],
        },
      },
    ],
  });

  const dockItems = [
    { icon: paletteIcon, label: "Shell & Theme Studio", shortcut: "Alt+M", active: false, onPress: p.onOpenRiceSwitcher },
    { icon: shellIcon, label: "New Terminal", shortcut: "Super+Return", active: false, onPress: p.onSpawnTerminal },
    { icon: splitIcon, label: "System Monitor (htop)", shortcut: undefined, active: false, onPress: p.onSpawnHtop },
    { icon: codeIcon, label: "Scratchpad Terminal", shortcut: "Super+S", active: false, onPress: p.onToggleScratchpad },
    { icon: gridIcon, label: "Workspaces Overview", shortcut: "Super+O", active: p.overviewOpen, onPress: p.onToggleOverview },
    { icon: searchIcon, label: "Apps & Math Launcher", shortcut: "Super+Space", active: false, onPress: p.onOpenLauncher },
    { icon: slidersIcon, label: "Control Center", shortcut: "Super+N", active: activePopover === "control", onPress: () => p.onTogglePopover("control") },
  ];

  return (
    <Group>
      {/* Top 3 Crystal Optical Liquid Glass Pills */}
      <Row x={16} y={12} width={width - 32} height={40} alignItems="center" interactive={false}>
        {/* Left Glass Pill */}
        <Row
          height={40}
          paddingX={10}
          gap={9}
          alignItems="center"
          radius={20}
          {...glass("hg-left")}
          onWheel={({ delta, discrete }) => {
            const d = discrete || (Math.abs(delta) >= 8 ? delta : 0);
            if (d !== 0) p.onStepWorkspace(d > 0 ? 1 : -1);
          }}
        >
          <Pressable
            {...bindTip({ label: "Shell & Theme Studio", shortcut: "Alt+M", zone: "top-left" })}
            onPress={() => { hideTip(); p.onOpenRiceSwitcher(); }}
            style={({ hovered, pressed }) => ({
              height: 26,
              paddingX: 10,
              radius: 13,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              fill: hovered ? "#ffffff36" : "#ffffff1e",
              transform: scale(pressed ? 0.95 : 1),
              transition: rice.motion.press,
            })}
          >
            <Icon src={paletteIcon} size={13} tint={pal.primary} />
            <Text size={11} weight="bold" lineHeight={1.15} color="#ffffff" maxLines={1} style={{ flexShrink: 0 }}>
              Glass
            </Text>
          </Pressable>

          <Row gap={5} alignItems="center">
            {[1, 2, 3, 4, 5].map((ws) => {
              const active = ws === workspace;
              const occupied = (workspaceCounts[ws - 1] ?? 0) > 0;
              return (
                <Pressable
                  key={ws}
                  onPress={() => p.onSelectWorkspace(ws)}
                  style={({ hovered }) => ({
                    width: active ? 26 : 9,
                    height: 9,
                    radius: 4.5,
                    fill: active
                      ? pal.primary
                      : hovered
                        ? "#ffffffcc"
                        : occupied
                          ? "#ffffff88"
                          : "#ffffff3c",
                    transition: rice.motion.drawer,
                  })}
                />
              );
            })}
          </Row>

          <Pressable
            {...bindTip({ label: "Cycle Tiling Layout", shortcut: "Super+L", zone: "top-left" })}
            onPress={() => { hideTip(); p.onCycleLayout(); }}
            style={({ hovered, pressed }) => ({
              width: 64,
              height: 24,
              radius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              fill: hovered ? "#ffffff2c" : "#ffffff16",
              transform: scale(pressed ? 0.95 : 1),
              transition: rice.motion.press,
            })}
          >
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.15} color="#f1f5f9" maxLines={1}>
              {layout.toUpperCase()}
            </Text>
          </Pressable>
        </Row>

        <Spacer />

        {/* Center Glass Pill -> Window Title + Clock */}
        <Row height={40} paddingX={10} gap={8} alignItems="center" radius={20} {...glass("hg-center")}>
          {width >= 980 && (
            <>
              <Pressable
                {...bindTip({ label: "Window Actions Menu", zone: "top-center" })}
                onPress={() => { hideTip(); p.onOpenWindowMenu(Math.round(width / 2 - 120), 58); }}
                style={({ hovered }) => ({
                  height: 26,
                  maxWidth: Math.min(200, Math.round(width * 0.15)),
                  paddingX: 8,
                  radius: 13,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? "#ffffff24" : "#00000000",
                })}
              >
                <Text size={11.5} weight={600} lineHeight={1.15} color="#ffffff" maxLines={1}>
                  {focusedTitle}
                </Text>
              </Pressable>
              <Rect width={1} height={14} fill="#ffffff40" />
            </>
          )}
          <Pressable
            {...bindTip({ label: "Calendar & Display Toggles", zone: "top-center" })}
            onPress={() => { hideTip(); p.onTogglePopover("calendar"); }}
            style={({ hovered }) => ({
              height: 26,
              paddingX: 8,
              radius: 13,
              alignItems: "center",
              justifyContent: "center",
              fill: activePopover === "calendar" ? `${pal.primary}55` : hovered ? "#ffffff24" : "#00000000",
            })}
          >
            <ClockLeaf mode="inline" primary="#ffffff" secondary="#e2e8f0" />
          </Pressable>
        </Row>

        <Spacer />

        {/* Right Glass Pill */}
        <Row height={40} paddingX={10} gap={8} alignItems="center" radius={20} {...glass("hg-right")}>
          <Pressable
            {...bindTip({ label: "System Telemetry", zone: "top-right" })}
            onPress={() => { hideTip(); p.onTogglePopover("system"); }}
            style={({ hovered }) => ({
              height: 26,
              paddingX: 8,
              radius: 13,
              flexDirection: "row",
              alignItems: "center",
              fill: activePopover === "system" ? `${pal.primary}55` : hovered ? "#ffffff2c" : "#00000000",
            })}
          >
            <MetricsLeaf accent="#ffffff" muted="#e2e8f0" />
          </Pressable>

          <Row onWheel={({ delta }) => p.onVolumeScroll(delta < 0 ? 0.05 : -0.05)} alignItems="center">
            <Pressable
              {...bindTip({ label: "PipeWire Audio (Scroll)", zone: "top-right" })}
              onPress={() => { hideTip(); p.onTogglePopover("audio"); }}
              style={({ hovered }) => ({
                height: 26,
                paddingX: 10,
                radius: 13,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                fill: activePopover === "audio" ? `${pal.primary}55` : hovered ? "#ffffff36" : "#ffffff1e",
              })}
            >
              <VolumeLeaf tint="#ffffff" mutedTint={pal.danger} text="#ffffff" />
            </Pressable>
          </Row>
        </Row>
      </Row>

      {/* Bottom Crystal Optical Liquid Glass Dock */}
      <Row
        x={0}
        y={height - 68}
        width={width}
        height={56}
        alignItems="center"
        justifyContent="center"
        interactive={false}
      >
        <Row height={54} paddingX={10} gap={8} alignItems="center" radius={27} {...glass("hg-dock")}>
          {dockItems.map((item) => (
            <Pressable
              key={item.label}
              {...bindTip({ label: item.label, shortcut: item.shortcut, zone: "dock" })}
              onPress={() => { hideTip(); item.onPress(); }}
              style={({ hovered, pressed }) => ({
                width: 38,
                height: 38,
                radius: 19,
                alignItems: "center",
                justifyContent: "center",
                fill: item.active
                  ? `${pal.primary}66`
                  : hovered
                    ? "#ffffff36"
                    : "#ffffff16",
                transform: pressed
                  ? scale(0.92)
                  : hovered
                    ? [translate(0, -5), scale(1.12)]
                    : scale(1),
                transition: rice.motion.popover,
              })}
            >
              <Icon src={item.icon} size={17} tint="#ffffff" />
            </Pressable>
          ))}
        </Row>
      </Row>
    </Group>
  );
}

// ---------------------------------------------------------------------------
// 4. OMARCHY — Authentic 28px Minimal Waybar Synced to 6 Omarchy Global Themes
// ---------------------------------------------------------------------------

function OmarchyChrome(p: ShellChromeProps & { bindTip: (s: TipSpec) => { onHoverChange: (h: boolean) => void }; hideTip: () => void }) {
  const { pal, width, workspace, workspaceCounts, layout, focusedTitle, activePopover, bindTip, hideTip } = p;
  const barH = 28;

  return (
    <Row
      x={0}
      y={0}
      width={width}
      height={barH}
      paddingX={8}
      gap={6}
      alignItems="center"
      fill={pal.bezel}
      border={{ width: 1, color: pal.outlineVariant }}
    >
      {/* Left: Omarchy Menu Trigger + Crisp Numbered Workspaces + Fixed-Width Layout */}
      <Pressable
        {...bindTip({ label: "Omarchy Shell & Theme Menu", shortcut: "Alt+M", zone: "top-left" })}
        onPress={() => { hideTip(); p.onOpenRiceSwitcher(); }}
        style={({ hovered, pressed }) => ({
          height: 20,
          paddingX: 9,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          fill: pressed ? pal.secondary : hovered ? pal.secondary : pal.primary,
        })}
      >
        <Icon src={paletteIcon} size={11} tint={pal.onPrimary} />
        <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color={pal.onPrimary} maxLines={1} style={{ flexShrink: 0 }}>
          {`OMARCHY · ${pal.label.toUpperCase()}`}
        </Text>
      </Pressable>

      <Row
        gap={2}
        alignItems="center"
        onWheel={({ delta, discrete }) => {
          const d = discrete || (Math.abs(delta) >= 8 ? delta : 0);
          if (d !== 0) p.onStepWorkspace(d > 0 ? 1 : -1);
        }}
      >
        {[1, 2, 3, 4, 5].map((ws) => {
          const active = ws === workspace;
          const occupied = (workspaceCounts[ws - 1] ?? 0) > 0;
          return (
            <Pressable
              key={ws}
              onPress={() => p.onSelectWorkspace(ws)}
              style={({ hovered }) => ({
                height: 20,
                paddingX: 8,
                alignItems: "center",
                justifyContent: "center",
                fill: active ? pal.onSurface : hovered ? pal.containerHighest : pal.container,
                border: { width: 1, color: active ? pal.onSurface : occupied ? pal.primary : pal.outlineVariant },
              })}
            >
              <Text
                font="monospace"
                size={10}
                weight="bold"
                lineHeight={1.1}
                maxLines={1}
                color={active ? pal.bezel : occupied ? pal.onSurface : pal.outline}
              >
                {`0${ws}`}
              </Text>
            </Pressable>
          );
        })}
      </Row>

      <Pressable
        {...bindTip({ label: "Cycle Tiling Layout", shortcut: "Super+L", zone: "top-left" })}
        onPress={() => { hideTip(); p.onCycleLayout(); }}
        style={({ hovered }) => ({
          width: 60,
          height: 20,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          fill: hovered ? pal.containerHighest : pal.container,
          border: { width: 1, color: pal.outlineVariant },
        })}
      >
        <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
          {layout.toUpperCase()}
        </Text>
      </Pressable>

      <Spacer />

      {/* Center: Focused Window Menu + Clock -> Calendar Popover */}
      <Row alignItems="center" gap={6} flexShrink={0}>
        {width >= 1020 && (
          <>
            <Pressable
              {...bindTip({ label: "Window Actions Menu", zone: "top-center" })}
              onPress={() => { hideTip(); p.onOpenWindowMenu(Math.round(width / 2 - 120), barH + 4); }}
              style={({ hovered }) => ({
                height: 20,
                maxWidth: Math.min(200, Math.round(width * 0.14)),
                paddingX: 8,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : "#00000000",
              })}
            >
              <Text font="monospace" size={10} lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
                {focusedTitle}
              </Text>
            </Pressable>
            <Rect width={1} height={11} fill={pal.outlineVariant} />
          </>
        )}
        <Pressable
          {...bindTip({ label: "Calendar & Display Toggles", zone: "top-center" })}
          onPress={() => { hideTip(); p.onTogglePopover("calendar"); }}
          style={({ hovered }) => ({
            height: 20,
            paddingX: 8,
            alignItems: "center",
            justifyContent: "center",
            fill: activePopover === "calendar" ? pal.primaryContainer : hovered ? pal.containerHighest : "#00000000",
          })}
        >
          <ClockLeaf mode="inline" primary={pal.onSurface} secondary={pal.onSurfaceVariant} size={10.5} />
        </Pressable>
      </Row>

      <Spacer />

      {/* Right: Telemetry, Overview, Walker Apps, Audio, Control */}
      <Pressable
        {...bindTip({ label: "System Telemetry", zone: "top-right" })}
        onPress={() => { hideTip(); p.onTogglePopover("system"); }}
        style={({ hovered }) => ({
          height: 20,
          paddingX: 8,
          flexDirection: "row",
          alignItems: "center",
          fill: activePopover === "system" ? pal.primaryContainer : hovered ? pal.containerHighest : "#00000000",
        })}
      >
        <MetricsLeaf accent={pal.onSurface} muted={pal.onSurfaceVariant} size={9.5} />
      </Pressable>

      <Pressable
        {...bindTip({ label: "Workspaces Overview", shortcut: "Super+O", zone: "top-right" })}
        onPress={() => { hideTip(); p.onToggleOverview(); }}
        style={({ hovered }) => ({
          height: 20,
          paddingX: 8,
          alignItems: "center",
          justifyContent: "center",
          fill: p.overviewOpen ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
          border: { width: 1, color: p.overviewOpen ? pal.primary : pal.outlineVariant },
        })}
      >
        <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={p.overviewOpen ? pal.primary : pal.onSurfaceVariant} maxLines={1} style={{ flexShrink: 0 }}>
          OVW
        </Text>
      </Pressable>

      <Pressable
        {...bindTip({ label: "Walker Command Palette", shortcut: "Super+Space", zone: "top-right" })}
        onPress={() => { hideTip(); p.onOpenLauncher(); }}
        style={({ hovered }) => ({
          height: 20,
          paddingX: 8,
          alignItems: "center",
          justifyContent: "center",
          fill: hovered ? pal.containerHighest : pal.container,
          border: { width: 1, color: pal.outlineVariant },
        })}
      >
        <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1} style={{ flexShrink: 0 }}>
          APPS
        </Text>
      </Pressable>

      <Row onWheel={({ delta }) => p.onVolumeScroll(delta < 0 ? 0.05 : -0.05)} alignItems="center">
        <Pressable
          {...bindTip({ label: "PipeWire Audio (Scroll)", zone: "top-right" })}
          onPress={() => { hideTip(); p.onTogglePopover("audio"); }}
          style={({ hovered }) => ({
            height: 20,
            paddingX: 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            fill: activePopover === "audio" ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
            border: { width: 1, color: activePopover === "audio" ? pal.primary : pal.outlineVariant },
          })}
        >
          <VolumeLeaf tint={pal.primary} mutedTint={pal.danger} text={pal.onSurface} size={9.5} />
        </Pressable>
      </Row>

      <Pressable
        {...bindTip({ label: "Control Center", shortcut: "Super+N", zone: "top-right" })}
        onPress={() => { hideTip(); p.onTogglePopover("control"); }}
        style={({ hovered }) => ({
          width: 24,
          height: 20,
          alignItems: "center",
          justifyContent: "center",
          fill: activePopover === "control" ? pal.primary : hovered ? pal.containerHighest : pal.container,
          border: { width: 1, color: activePopover === "control" ? pal.primary : pal.outlineVariant },
        })}
      >
        <Icon src={slidersIcon} size={12} tint={activePopover === "control" ? pal.onPrimary : pal.onSurfaceVariant} />
      </Pressable>
    </Row>
  );
}

export const ShellChrome = memo(function ShellChrome(p: ShellChromeProps) {
  const { tip, bind, hide } = useBarTip();

  useEffect(() => {
    hide();
  }, [p.rice.id, p.activePopover, p.overviewOpen, hide]);

  return (
    <Group>
      {p.rice.id === "caelestia" && <CaelestiaChrome {...p} bindTip={bind} hideTip={hide} />}
      {p.rice.id === "illogical" && <End4Chrome {...p} bindTip={bind} hideTip={hide} />}
      {p.rice.id === "hyprglass" && <HyprGlassChrome {...p} bindTip={bind} hideTip={hide} />}
      {p.rice.id === "omarchy" && <OmarchyChrome {...p} bindTip={bind} hideTip={hide} />}
      <FloatingBarTip tip={tip} rice={p.rice} pal={p.pal} width={p.width} height={p.height} />
    </Group>
  );
});
