/**
 * Anchored Bar Popovers / Flyouts built on `proscenium/ui` primitives.
 *
 * Just like Caelestia Shell, end-4 Illogical Impulse, Hyprpanel & macOS:
 * clicking any bar module smoothly springs open an anchored flyout directly
 * adjacent to that module (instead of dumping everything into one huge drawer):
 *   1. CalendarPopover      — Navigable month grid, live clock w/ seconds, uptime & night light
 *   2. SystemMonitorPopover — Live 24-bar CPU & RAM sparklines, load average, core count, Launch htop
 *   3. AudioPopover         — Real PipeWire mixer (Slider, Mute Switch, device, 25/50/75/100 presets)
 *   4. QuickSettingsPopover — Layout, Optical Spawn Shader, Gaps/Radius sliders, Wallpaper/Omarchy
 *                             Theme strip, Open Windows list & real Wayland Clipboard history
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Box,
  Group,
  Image,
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
  ScrollView,
  SegmentedControl,
  Slider,
  Surface,
  Switch,
} from "proscenium/ui";
import { setVolume, toggleMute, useVolume } from "../lib/system/sound.js";
import { SPAWN_EFFECTS, type SpawnEffectId } from "../spawn_effects.js";
import { crystalGlassShader } from "./glass.js";
import { useMetrics } from "./system.js";
import {
  OMARCHY_THEMES,
  WALLPAPER_PALETTES,
  type LayoutMode,
  type MaterialPalette,
  type RiceArchitecture,
} from "./themes.js";

import chevLeftIcon from "../agents/icons/chev-left.svg";
import chevRightIcon from "../agents/icons/chev-right.svg";
import closeIcon from "../agents/icons/close.svg";
import paletteIcon from "../agents/icons/palette.svg";
import shellIcon from "../agents/icons/shell.svg";
import splitIcon from "../agents/icons/split.svg";
import clipboardIcon from "../icons/clipboard.svg";
import volumeMutedIcon from "../icons/volume-muted.svg";
import volumeIcon from "../icons/volume.svg";

export type PopoverId = "calendar" | "system" | "audio" | "control" | null;

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Number.isFinite(r) ? r : 0.08, Number.isFinite(g) ? g : 0.09, Number.isFinite(b) ? b : 0.13];
}

export function glassSurfaceProps(rice: RiceArchitecture, pal: MaterialPalette, id: string, _radius: number) {
  if (rice.usesLiquidGlass) {
    const [tr, tg, tb] = hexToRgb01(pal.bezel);
    return {
      fill: `${pal.bezel}c8`,
      border: { width: 1, color: "#ffffff2e" },
      shaders: [
        {
          id,
          shader: crystalGlassShader,
          uniforms: {
            refract: 14,
            dispersion: 0.09,
            frost: 2.2,
            tint: [tr, tg, tb, 0.72] as [number, number, number, number],
          },
        },
      ],
    };
  }
  return {};
}

interface FlyoutFrameProps {
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  anchor: "center" | "right" | "rail-mid" | "rail-bottom";
  width: number;
  shaderId: string;
  onClose: () => void;
  children: ReactNode;
}

function FlyoutFrame({
  rice,
  pal,
  bounds,
  anchor,
  width,
  shaderId,
  onClose,
  children,
}: FlyoutFrameProps) {
  const isCaelestia = rice.id === "caelestia";
  const topY = isCaelestia ? 20 : rice.id === "hyprglass" ? 60 : rice.id === "omarchy" ? 36 : 48;
  const w = Math.min(width, bounds.width - 28);
  const r = rice.windowRadius === 0 ? 0 : 16;

  let x = Math.round(bounds.width - w - 14);
  let y = topY;
  let enterDx = 0;
  let enterDy = -8;

  if (isCaelestia) {
    x = 58;
    enterDx = -10;
    enterDy = 0;
    if (anchor === "rail-mid") y = Math.max(20, Math.round(bounds.height * 0.28));
    else if (anchor === "rail-bottom") y = Math.max(20, Math.round(bounds.height - 460));
    else y = 20;
  } else if (anchor === "center") {
    x = Math.round((bounds.width - w) / 2);
  }

  return (
    <FocusScope trap restoreFocus onEscape={onClose}>
      <Group>
        <Shortcut keys="Escape" onPress={onClose} />
        <Rect
          x={0}
          y={0}
          width={bounds.width}
          height={bounds.height}
          fill="#00000000"
          onPointerDown={onClose}
        />
        <Surface
          variant="glass"
          x={x}
          y={y}
          width={w}
          radius={r}
          {...glassSurfaceProps(rice, pal, shaderId, r)}
          flexDirection="column"
          padding={14}
          gap={12}
          initial={{ opacity: 0, transform: [translate(enterDx, enterDy), scale(0.97)] }}
          exit={{ opacity: 0, transform: [translate(enterDx, enterDy), scale(0.97)] }}
          transition={rice.motion.popover}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {children}
        </Surface>
      </Group>
    </FocusScope>
  );
}

// ---------------------------------------------------------------------------
// 1. Calendar & Clock Flyout
// ---------------------------------------------------------------------------

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export interface CalendarPopoverProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  nightLight: boolean;
  dimInactive: boolean;
  onToggleNightLight: () => void;
  onToggleDimInactive: () => void;
  onClose: () => void;
}

export function CalendarPopover({
  open,
  rice,
  pal,
  bounds,
  nightLight,
  dimInactive,
  onToggleNightLight,
  onToggleDimInactive,
  onClose,
}: CalendarPopoverProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [open]);
  const metrics = useMetrics();
  const [monthOffset, setMonthOffset] = useState(0);

  const calendar = useMemo(() => {
    const view = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
    const year = view.getFullYear();
    const month = view.getMonth();
    const firstDow = view.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    const weeks: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return {
      title: `${MONTHS[month]} ${year}`,
      isCurrentMonth: year === now.getFullYear() && month === now.getMonth(),
      today: now.getDate(),
      weeks,
    };
  }, [now.getFullYear(), now.getMonth(), now.getDate(), monthOffset]);

  if (!open) return null;

  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const cellR = rice.windowRadius === 0 ? 0 : 8;

  return (
    <FlyoutFrame
      rice={rice}
      pal={pal}
      bounds={bounds}
      anchor={rice.id === "caelestia" ? "rail-mid" : "center"}
      width={316}
      shaderId="cal-glass"
      onClose={onClose}
    >
      {/* Live Digital Clock + Uptime */}
      <Row width="100%" alignItems="center">
        <Column gap={2}>
          <Row alignItems="center" gap={6}>
            <Text font="monospace" size={24} weight="bold" lineHeight={1.1} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
              {`${hh}:${mm}`}
            </Text>
            <Text font="monospace" size={13} weight={600} lineHeight={1.1} color={pal.primary} maxLines={1} style={{ flexShrink: 0 }}>
              {`:${ss}`}
            </Text>
          </Row>
          <Label variant="caption" tone="muted">
            {now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
          </Label>
        </Column>
        <Spacer />
        <Column alignItems="flex-end" gap={2} flexShrink={0}>
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.outline} maxLines={1}>
            UPTIME
          </Text>
          <Text font="monospace" size={11} weight={600} lineHeight={1.15} color={pal.onSurfaceVariant} maxLines={1}>
            {metrics.uptimeStr}
          </Text>
        </Column>
      </Row>

      <Divider />

      {/* Month Navigation */}
      <Row width="100%" alignItems="center">
        <Label variant="strong">{calendar.title}</Label>
        <Spacer />
        <Row gap={4} alignItems="center">
          <IconButton icon={chevLeftIcon} size={26} iconSize={13} onPress={() => setMonthOffset((m) => m - 1)} />
          {monthOffset !== 0 && (
            <Button label="Today" size="small" variant="tinted" onPress={() => setMonthOffset(0)} />
          )}
          <IconButton icon={chevRightIcon} size={26} iconSize={13} onPress={() => setMonthOffset((m) => m + 1)} />
        </Row>
      </Row>

      {/* Weekday Header + Day Grid */}
      <Column width="100%" gap={4}>
        <Row width="100%" justifyContent="space-between">
          {WEEKDAYS.map((wd) => (
            <Row key={wd} width={36} height={20} alignItems="center" justifyContent="center">
              <Text font="monospace" size={9.5} weight={600} lineHeight={1.1} color={pal.outline} maxLines={1}>
                {wd}
              </Text>
            </Row>
          ))}
        </Row>
        {calendar.weeks.map((week, wi) => (
          <Row key={`w-${wi}`} width="100%" justifyContent="space-between">
            {week.map((day, di) => {
              const isToday = calendar.isCurrentMonth && day === calendar.today;
              return (
                <Row
                  key={`d-${wi}-${di}`}
                  width={36}
                  height={28}
                  radius={cellR}
                  fill={isToday ? pal.primary : "#00000000"}
                  alignItems="center"
                  justifyContent="center"
                >
                  {day !== null && (
                    <Text
                      font="monospace"
                      size={11}
                      weight={isToday ? "bold" : 500}
                      lineHeight={1.1}
                      maxLines={1}
                      color={isToday ? pal.onPrimary : pal.onSurface}
                    >
                      {day}
                    </Text>
                  )}
                </Row>
              );
            })}
          </Row>
        ))}
      </Column>

      <Divider />

      {/* Quick Display Toggles */}
      <Column width="100%" gap={8}>
        <Row width="100%" alignItems="center">
          <Label variant="caption" tone="soft">Night Light (Warm Tint)</Label>
          <Spacer />
          <Switch value={nightLight} onValueChange={onToggleNightLight} />
        </Row>
        <Row width="100%" alignItems="center">
          <Label variant="caption" tone="soft">Dim Inactive Windows</Label>
          <Spacer />
          <Switch value={dimInactive} onValueChange={onToggleDimInactive} />
        </Row>
      </Column>
    </FlyoutFrame>
  );
}

// ---------------------------------------------------------------------------
// 2. Live System Telemetry Sparkline Flyout
// ---------------------------------------------------------------------------

function Sparkline({
  values,
  color,
  trackColor,
  height = 44,
  sharp,
}: {
  values: readonly number[];
  color: string;
  trackColor: string;
  height?: number;
  sharp: boolean;
}) {
  return (
    <Row width="100%" height={height} gap={3} alignItems="flex-end">
      {values.map((v, i) => {
        const clamped = Math.max(4, Math.min(100, v));
        const barH = Math.max(3, Math.round((clamped / 100) * height));
        const isLast = i === values.length - 1;
        return (
          <Box
            key={i}
            flexGrow={1}
            height={height}
            radius={sharp ? 0 : 3}
            fill={trackColor}
            flexDirection="column"
            justifyContent="flex-end"
            clip
          >
            <Rect
              width="100%"
              height={barH}
              radius={sharp ? 0 : 2}
              fill={isLast ? color : `${color}b8`}
            />
          </Box>
        );
      })}
    </Row>
  );
}

export interface SystemMonitorPopoverProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  onSpawnHtop: () => void;
  onClose: () => void;
}

export function SystemMonitorPopover({
  open,
  rice,
  pal,
  bounds,
  onSpawnHtop,
  onClose,
}: SystemMonitorPopoverProps) {
  const m = useMetrics();
  if (!open) return null;

  const sharp = rice.windowRadius === 0;
  const cardR = sharp ? 0 : 11;

  return (
    <FlyoutFrame
      rice={rice}
      pal={pal}
      bounds={bounds}
      anchor={rice.id === "caelestia" ? "rail-bottom" : "right"}
      width={320}
      shaderId="sys-glass"
      onClose={onClose}
    >
      <Row width="100%" alignItems="center">
        <Column gap={2}>
          <Label variant="strong">System Telemetry</Label>
          <Label variant="caption" tone="muted">{`${m.cores} cores · load ${m.load1} / ${m.load5}`}</Label>
        </Column>
        <Spacer />
        <IconButton icon={closeIcon} size={26} iconSize={13} onPress={onClose} />
      </Row>

      {/* CPU Live Sparkline */}
      <Column width="100%" padding={10} radius={cardR} fill={pal.container} gap={8}>
        <Row width="100%" alignItems="center">
          <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
            CPU UTILIZATION
          </Text>
          <Spacer />
          <Text font="monospace" size={12} weight="bold" lineHeight={1.1} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
            {`${m.cpu}%`}
          </Text>
        </Row>
        <Sparkline
          values={m.cpuHistory}
          color={pal.primary}
          trackColor={`${pal.outlineVariant}55`}
          sharp={sharp}
        />
      </Column>

      {/* Memory Live Sparkline */}
      <Column width="100%" padding={10} radius={cardR} fill={pal.container} gap={8}>
        <Row width="100%" alignItems="center">
          <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.secondary} maxLines={1}>
            MEMORY
          </Text>
          <Spacer />
          <Text font="monospace" size={11} weight={600} lineHeight={1.1} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
            {`${m.memUsedGb} / ${m.memTotalGb} GiB (${m.mem}%)`}
          </Text>
        </Row>
        <Sparkline
          values={m.memHistory}
          color={pal.secondary}
          trackColor={`${pal.outlineVariant}55`}
          sharp={sharp}
        />
      </Column>

      <Row width="100%" alignItems="center" gap={8}>
        <Text font="monospace" size={10} lineHeight={1.15} color={pal.outline} maxLines={1}>
          {`Uptime ${m.uptimeStr}`}
        </Text>
        <Spacer />
        <Button
          label="Open htop"
          icon={splitIcon}
          size="small"
          variant="tinted"
          onPress={() => {
            onClose();
            onSpawnHtop();
          }}
        />
      </Row>
    </FlyoutFrame>
  );
}

// ---------------------------------------------------------------------------
// 3. PipeWire Audio Mixer Flyout
// ---------------------------------------------------------------------------

export interface AudioPopoverProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  onClose: () => void;
}

export function AudioPopover({ open, rice, pal, bounds, onClose }: AudioPopoverProps) {
  const volume = useVolume();
  if (!open) return null;

  const level = volume?.volume ?? 0;
  const muted = volume?.muted ?? false;
  const pct = Math.round(level * 100);
  const presetVal = pct <= 30 ? "25" : pct <= 60 ? "50" : pct <= 85 ? "75" : "100";

  return (
    <FlyoutFrame
      rice={rice}
      pal={pal}
      bounds={bounds}
      anchor={rice.id === "caelestia" ? "rail-bottom" : "right"}
      width={308}
      shaderId="aud-glass"
      onClose={onClose}
    >
      <Row width="100%" alignItems="center">
        <Row alignItems="center" gap={8}>
          <Icon src={muted ? volumeMutedIcon : volumeIcon} size={15} tint={muted ? pal.danger : pal.primary} />
          <Column gap={1}>
            <Label variant="strong">PipeWire Audio</Label>
            <Label variant="caption" tone="muted" maxLines={1}>
              {volume ? volume.device : "No audio sink"}
            </Label>
          </Column>
        </Row>
        <Spacer />
        <IconButton icon={closeIcon} size={26} iconSize={13} onPress={onClose} />
      </Row>

      <Row width="100%" alignItems="center" gap={10}>
        <Slider value={level} onValueChange={setVolume} width={220} />
        <Text font="monospace" size={11} weight="bold" lineHeight={1.1} color={muted ? pal.danger : pal.onSurface} width={46} align="end" maxLines={1} style={{ flexShrink: 0 }}>
          {muted ? "MUTE" : `${pct}%`}
        </Text>
      </Row>

      <Row width="100%" alignItems="center">
        <Label variant="caption" tone="soft">Mute Output</Label>
        <Spacer />
        <Switch value={muted} onValueChange={toggleMute} />
      </Row>

      <Divider />

      <SegmentedControl
        value={presetVal}
        onChange={(v) => setVolume(Number(v) / 100)}
        options={[
          { value: "25", label: "25%" },
          { value: "50", label: "50%" },
          { value: "75", label: "75%" },
          { value: "100", label: "100%" },
        ]}
      />
    </FlyoutFrame>
  );
}

// ---------------------------------------------------------------------------
// 4. Quick Settings / Control Center Flyout
// ---------------------------------------------------------------------------

export interface QuickSettingsPopoverProps {
  open: boolean;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  bounds: Rectangle;
  wallpaperId: string;
  omarchyThemeId: string;
  layout: LayoutMode;
  spawnEffect: SpawnEffectId;
  gap: number;
  radius: number;
  nightLight: boolean;
  dimInactive: boolean;
  windows: readonly WindowInfo[];
  winWorkspaces: Record<number, number>;
  onSelectWallpaper: (id: string) => void;
  onSelectOmarchyTheme: (id: string) => void;
  onChangeLayout: (mode: LayoutMode) => void;
  onChangeSpawnEffect: (id: SpawnEffectId) => void;
  onChangeGap: (gap: number) => void;
  onChangeRadius: (radius: number) => void;
  onToggleNightLight: () => void;
  onToggleDimInactive: () => void;
  onOpenRiceSwitcher: () => void;
  onScreenshot: () => void;
  onFocusWindow: (id: number, ws: number) => void;
  onCloseWindow: (id: number) => void;
  onClose: () => void;
}

export function QuickSettingsPopover(p: QuickSettingsPopoverProps) {
  const clipboard = useClipboard();
  if (!p.open) return null;

  const { rice, pal, bounds } = p;
  const sharp = rice.windowRadius === 0;
  const cardR = sharp ? 0 : 11;
  const innerW = 324;
  const sliderW = 184;
  const leftColW = 54;
  const rightColW = 44;
  const maxBodyH = Math.min(520, bounds.height - 130);

  return (
    <FlyoutFrame
      rice={rice}
      pal={pal}
      bounds={bounds}
      anchor={rice.id === "caelestia" ? "rail-bottom" : "right"}
      width={352}
      shaderId="ctrl-glass"
      onClose={p.onClose}
    >
      {/* Header */}
      <Row width="100%" alignItems="center" gap={8}>
        <Label variant="title">Control Center</Label>
        <Spacer />
        <Button
          label={rice.short}
          icon={paletteIcon}
          size="small"
          variant="tinted"
          onPress={() => {
            p.onClose();
            p.onOpenRiceSwitcher();
          }}
        />
        <IconButton icon={closeIcon} size={26} iconSize={13} onPress={p.onClose} />
      </Row>

      <ScrollView width={innerW} height={maxBodyH}>
        <Column width={innerW} gap={13}>
        {/* Tiling Layout */}
        <Column width={innerW} gap={6}>
          <Row width="100%" alignItems="center">
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
              TILING LAYOUT
            </Text>
            <Spacer />
            <Kbd keys="Super+L" />
          </Row>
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
        </Column>

        {/* Optical Window Spawn Shader (0% idle GPU) */}
        <Column width={innerW} gap={6}>
          <Row width="100%" alignItems="center">
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
              WINDOW SPAWN SHADER
            </Text>
            <Spacer />
            <Text font="monospace" size={9} lineHeight={1.1} color={pal.outline} maxLines={1}>
              0% IDLE GPU
            </Text>
          </Row>
          <SegmentedControl
            value={p.spawnEffect}
            onChange={(v) => p.onChangeSpawnEffect(v)}
            options={SPAWN_EFFECTS.map((fx) => ({ value: fx.id, label: fx.short }))}
          />
        </Column>

        {/* Wallpaper Strip (Adaptive shells) OR Omarchy Theme Swatches (Omarchy) */}
        {rice.adaptivePalette ? (
          <Column width={innerW} gap={6}>
            <Row width="100%" alignItems="center">
              <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
                WALLPAPER & MD3 SYNC
              </Text>
              <Spacer />
              <Text font="monospace" size={9} lineHeight={1.1} color={pal.outline} maxLines={1}>
                {pal.label}
              </Text>
            </Row>
            <Row width={innerW} justifyContent="space-between" alignItems="center">
              {WALLPAPER_PALETTES.map((wp) => {
                const active = wp.id === p.wallpaperId;
                return (
                  <Pressable
                    key={wp.id}
                    onPress={() => p.onSelectWallpaper(wp.id)}
                    style={({ hovered, pressed }) => ({
                      width: 49,
                      height: 38,
                      radius: sharp ? 0 : 9,
                      clip: true,
                      border: {
                        width: active ? 2 : 1,
                        color: active ? wp.primary : hovered ? pal.onSurface : pal.outlineVariant,
                      },
                      transform: scale(pressed ? 0.94 : 1),
                      transition: rice.motion.press,
                    })}
                  >
                    <Image src={wp.src} width={49} height={38} fit="cover" />
                  </Pressable>
                );
              })}
            </Row>
          </Column>
        ) : (
          <Column width={innerW} gap={6}>
            <Row width="100%" alignItems="center">
              <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
                OMARCHY GLOBAL THEME
              </Text>
              <Spacer />
              <Text font="monospace" size={9} lineHeight={1.1} color={pal.outline} maxLines={1}>
                {pal.label}
              </Text>
            </Row>
            <Row width={innerW} gap={6} flexWrap="wrap">
              {OMARCHY_THEMES.map((t) => {
                const active = t.id === p.omarchyThemeId;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => p.onSelectOmarchyTheme(t.id)}
                    style={({ hovered }) => ({
                      width: 159,
                      height: 30,
                      paddingX: 10,
                      gap: 8,
                      flexDirection: "row",
                      alignItems: "center",
                      fill: active ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
                      border: { width: 1, color: active ? pal.primary : pal.outlineVariant },
                    })}
                  >
                    <Rect width={10} height={10} fill={t.swatch} />
                    <Text size={11} weight={active ? "bold" : 500} lineHeight={1.1} color={active ? pal.onPrimaryContainer : pal.onSurface} maxLines={1}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </Row>
          </Column>
        )}

        {/* Hyprland Geometry Card (exact column-locked sliders) */}
        <Column width={innerW} padding={11} radius={cardR} fill={pal.container} gap={8}>
          <Row width="100%" alignItems="center">
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
              HYPRLAND GEOMETRY
            </Text>
            <Spacer />
            <Button label="Screenshot" size="small" variant="plain" onPress={() => { p.onClose(); p.onScreenshot(); }} />
          </Row>
          <Row width="100%" alignItems="center" gap={8}>
            <Text size={11} lineHeight={1.15} color={pal.onSurfaceVariant} width={leftColW} maxLines={1} style={{ flexShrink: 0 }}>
              Gaps
            </Text>
            <Slider value={p.gap / 24} onValueChange={(v) => p.onChangeGap(Math.round(v * 24))} width={sliderW} />
            <Text font="monospace" size={10} lineHeight={1.15} color={pal.onSurface} width={rightColW} align="end" maxLines={1} style={{ flexShrink: 0 }}>
              {`${p.gap}px`}
            </Text>
          </Row>
          <Row width="100%" alignItems="center" gap={8}>
            <Text size={11} lineHeight={1.15} color={pal.onSurfaceVariant} width={leftColW} maxLines={1} style={{ flexShrink: 0 }}>
              Radius
            </Text>
            <Slider value={p.radius / 22} onValueChange={(v) => p.onChangeRadius(Math.round(v * 22))} width={sliderW} />
            <Text font="monospace" size={10} lineHeight={1.15} color={pal.onSurface} width={rightColW} align="end" maxLines={1} style={{ flexShrink: 0 }}>
              {`${p.radius}px`}
            </Text>
          </Row>
          <Divider />
          <Row width="100%" alignItems="center">
            <Label variant="caption" tone="soft">Night Light</Label>
            <Spacer />
            <Switch value={p.nightLight} onValueChange={p.onToggleNightLight} />
          </Row>
          <Row width="100%" alignItems="center">
            <Label variant="caption" tone="soft">Dim Inactive Windows</Label>
            <Spacer />
            <Switch value={p.dimInactive} onValueChange={p.onToggleDimInactive} />
          </Row>
        </Column>

        {/* Open Windows */}
        <Column width={innerW} gap={5}>
          <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
            {`WINDOWS (${p.windows.length})`}
          </Text>
          {p.windows.length === 0 ? (
            <Label variant="caption" tone="muted">No windows open</Label>
          ) : (
            p.windows.map((w) => {
              const ws = p.winWorkspaces[w.id] ?? 1;
              return (
                <Row
                  key={w.id}
                  width="100%"
                  height={32}
                  paddingX={9}
                  gap={8}
                  alignItems="center"
                  radius={sharp ? 0 : 9}
                  fill={pal.container}
                >
                  <Row
                    height={18}
                    paddingX={6}
                    radius={sharp ? 0 : 5}
                    fill={pal.primaryContainer}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onPrimaryContainer} maxLines={1}>
                      {`W${ws}`}
                    </Text>
                  </Row>
                  <Pressable
                    onPress={() => {
                      p.onClose();
                      p.onFocusWindow(w.id, ws);
                    }}
                    style={{ flexGrow: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 6 }}
                  >
                    <Icon src={shellIcon} size={11} tint={pal.outline} />
                    <Label variant="caption" tone="ink" maxLines={1}>
                      {w.title || w.appId || `Window ${w.id}`}
                    </Label>
                  </Pressable>
                  <IconButton icon={closeIcon} size={24} iconSize={11} onPress={() => p.onCloseWindow(w.id)} />
                </Row>
              );
            })
          )}
        </Column>

        {/* Wayland Clipboard History */}
        <Column width={innerW} gap={5}>
          <Row width="100%" alignItems="center" gap={6}>
            <Icon src={clipboardIcon} size={12} tint={pal.primary} />
            <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
              CLIPBOARD
            </Text>
          </Row>
          {clipboard.history.length === 0 ? (
            <Label variant="caption" tone="muted">Copied text appears here</Label>
          ) : (
            clipboard.history.slice(0, 4).map((entry, idx) => (
              <Pressable
                key={`${idx}-${entry.slice(0, 14)}`}
                onPress={() => {
                  clipboard.copy(entry);
                  p.onClose();
                }}
                style={({ hovered }) => ({
                  width: "100%",
                  paddingX: 10,
                  paddingY: 7,
                  radius: sharp ? 0 : 8,
                  fill: hovered ? pal.containerHighest : pal.container,
                })}
              >
                <Label variant="caption" tone="soft" maxLines={1}>
                  {entry.replace(/\s+/g, " ").trim()}
                </Label>
              </Pressable>
            ))
          )}
        </Column>
        </Column>
      </ScrollView>
    </FlyoutFrame>
  );
}
