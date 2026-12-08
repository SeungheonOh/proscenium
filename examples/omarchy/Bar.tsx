/**
 * The bar, after Omarchy's (plugins/bar): the mark and the workspaces on the
 * left, the indicators and the clock in the middle, the machine's state on the
 * right.
 */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Box,
  Group,
  Rect,
  Reserve,
  Screen,
  useFeature,
  useOutputs,
  usePersistentState,
  useRemote,
  useShares,
  type StagePointerEvent,
  type StageWheelEvent,
} from "proscenium";
import { useBattery } from "../lib/system/battery.js";
import { canvasButton, useLanded } from "./Canvas.js";
import { RecordingChip, recordingChipWidth, toggleCapture, useCapture } from "./Capture.js";
import { useWorkspaces, type WorkspaceInfo } from "./Desk.js";
import { toggleStayAwake, useStayAwake } from "./Idle.js";
import { LayoutMark } from "./LayoutItem.js";
import { panelAnchors, prebuildPanels } from "./popups/parts.js";
import { useSession, useSurfaceIs, type PopupId } from "./session.js";
import { SharingChip, sharingChipWidth } from "./Share.js";
import { alpha, mouseButton, useLook } from "./style.js";
import { useBluetooth } from "./system/bluetooth.js";
import { advance } from "./system/glyphs.js";
import { useKept } from "./system/kept.js";
import { remoteAccess } from "./system/remote.js";
import { createProcessStore, createStore } from "./system/store.js";
import { formatTemperature, notifyWeatherSummary, refreshWeather, useWeather } from "./system/weather.js";
import { openTerminal } from "./terminal.js";
import { TimerChip, timerChipWidth, useTimer } from "./Timer.js";
import { config } from "./config.js";
import { clockFormats, clockRoom, ClockText, type ClockFormat } from "./bar/Clock.js";
import { Indicators, type Indicator } from "./bar/Indicators.js";
import {
  backdropKey,
  backdrops,
  BarContext,
  BarIcon,
  BarLabel,
  barSlotCenter,
  faded,
  glassTint,
  inkShade,
  inkShadow,
  Item,
  textWidth,
  type Backdrop,
} from "./bar/primitives.js";
import { LowBattery, statusSpecs } from "./bar/StatusItems.js";
import { BarTips, TipContext, TipPublisher, useTips } from "./bar/Tooltips.js";

export { backdropKey, BarIcon, barSlotCenter, BarTips, Item, textWidth, type Backdrop };

interface WorkspaceProps {
  x: number;
  width: number;
  workspace: WorkspaceInfo;
  layout: boolean;
  go: (number: number) => void;
  cycleLayout: () => void;
  onWheel: (event: StageWheelEvent) => void;
}

const Workspace = memo(function Workspace({ x, width, workspace, layout, go, cycleLayout, onWheel }: WorkspaceProps) {
  const look = useLook();
  const shown = workspace.onScreen && layout;
  const label = workspace.number === 10 ? "0" : String(workspace.number);
  return (
    <Item
      x={x}
      width={width}
      onPress={shown ? cycleLayout : () => go(workspace.number)}
      onWheel={onWheel}
      tip={shown ? "Click for the next layout · Super+L" : undefined}
    >
      {shown ? (
        <LayoutMark />
      ) : (
        <BarLabel color={workspace.windows > 0 || workspace.onScreen ? look.color.text : faded(look, 0.5)}>{label}</BarLabel>
      )}
    </Item>
  );
});

function fit<T extends { width: number; priority: number }>(list: readonly T[], room: number): T[] {
  const kept = [...list];
  while (kept.length > 0 && kept.reduce((sum, each) => sum + each.width, 0) > room) {
    const least = kept.reduce((worst, each) => (each.priority < worst.priority ? each : worst));
    kept.splice(kept.indexOf(least), 1);
  }
  return kept;
}

const pointerOnBarStore = createStore(false);
const setPointerOnBar = pointerOnBarStore.set;

/** Whether the pointer is on the bar. */
export function usePointerOnBar(): boolean {
  return pointerOnBarStore.useStore();
}

const barHiddenStore = createProcessStore("omarchyBarHidden", false);

/** Hides the bar, and the room kept for it, or brings it back: Super+Shift+Space. */
export function toggleBar(): void {
  barHiddenStore.set(!barHiddenStore.get());
}

function useBarHidden(): boolean {
  return barHiddenStore.useStore();
}

const notch = 15;

export function Bar() {
  const look = useLook();
  const session = useSession();
  const workspaces = useWorkspaces();
  const remote = useRemote();
  const timer = useTimer();
  const { recording } = useCapture();
  const activeShares = useShares().filter((share) => share.source !== null).length;
  const hidden = useBarHidden();
  const awake = useStayAwake();
  const idles = useFeature("idle");
  const hasBattery = useKept("battery", useBattery()) !== null;
  const bluetooth = useBluetooth();
  const [backdrop, setBackdrop] = usePersistentState<Backdrop>(backdropKey, config.barBackground);
  const [format, setFormat] = usePersistentState<string>("omarchy.bar.clockFormat", clockFormats[0]);
  const [showPercent, setShowPercent] = usePersistentState("omarchy.bar.batteryPercent", false);
  const [tip, askTip] = useTips();
  const attachable = useMemo(() => remoteAccess() !== null, []);
  const wheel = useRef(0);

  const { output, theme, night, setNight, quiet, setQuiet } = session;
  const outputCount = useOutputs().length;
  const opened = useSurfaceIs((surface) => (surface?.kind === "popup" ? (surface.id === "clock" ? "clock" : "popup") : null));
  const { space, size } = look;
  const height = look.barHeight;
  const screen = output.width;
  const { barSlot: slot, barEdge: edge, barWorkspace: cell } = size;
  const cellGap = look.px(1);
  const character = look.type.body * advance;
  const clockWidth = (each: string) => Math.ceil(clockRoom(each) * character) + 2 * Math.round(look.px(8.75 * 4) / 4);

  const indicators: Indicator[] = [
    {
      id: "recording",
      icon: "recordScreen",
      active: false,
      reveal: !recording,
      tip: "Screen Recording",
      onPress: () => toggleCapture(session, "recording"),
    },
    {
      id: "night",
      icon: "nightLight",
      active: night.on,
      reveal: true,
      tip: night.on ? "Day Light" : "Night Light",
      onPress: () => setNight({ ...night, on: !night.on }),
    },
    {
      id: "quiet",
      icon: "silence",
      active: quiet,
      reveal: true,
      tip: quiet ? "Allow Notifications" : "Silence Notifications",
      onPress: () => setQuiet(!quiet),
    },
    ...(idles
      ? [{ id: "awake", icon: "stayAwake", active: awake, reveal: true, tip: awake ? "Allow Idle Lock" : "Stay Awake", onPress: toggleStayAwake } as const]
      : []),
  ];
  const indicatorsWidth = indicators.length * size.barIndicatorSlot;

  const status = statusSpecs
    .filter((spec) => !spec.visible || spec.visible({ hasBattery, attachable, remoteViewers: remote.viewers, bluetoothStatus: bluetooth.status, outputCount }))
    .map((spec) => ({
      spec,
      width: spec.width ? spec.width({ showPercent, onTogglePercent: () => {} }, look) : slot,
    }));

  const numbers = workspaces.list.map((workspace) => ({
    workspace,
    width: cell + cellGap,
    priority: workspace.active ? 3000 : (workspace.windows > 0 ? 2000 : 0) - workspace.number,
  }));
  const ranked = status.map((each) => ({ ...each, priority: 1000 + each.spec.priority }));
  const needs = (list: readonly { width: number }[]) => list.reduce((sum, each) => sum + each.width, 0);
  const trailing = look.px(2);
  const leftFixed = edge + slot + slot + trailing;
  const chipWidths = [
    ...(recording ? [recordingChipWidth(look)] : []),
    ...(activeShares > 0 ? [sharingChipWidth(look, activeShares)] : []),
    ...(timer ? [timerChipWidth(look, timer)] : []),
  ];
  const centerEndWidth = 2 * slot;
  const chips = chipWidths.length > 0 ? space.sm + needs(chipWidths.map((width) => ({ width }))) + (chipWidths.length - 1) * space.md : 0;

  const roomy =
    (screen - clockWidth(format)) / 2 >=
    Math.max(
      leftFixed + needs(numbers) + space.md + indicatorsWidth,
      edge + needs(status) + space.md + centerEndWidth + chips,
    );
  const shownFormat = roomy ? format : "HH:mm";
  const clock = clockWidth(shownFormat);
  const kept = new Set<object>(fit([...numbers, ...ranked], screen - clock - indicatorsWidth - centerEndWidth - chips - 2 * space.md - leftFixed - edge));
  const shownNumbers = numbers.filter((each) => kept.has(each));
  const shownStatus = ranked.filter((each) => kept.has(each));

  const numbersLeft = edge + slot;
  const canvasLeft = numbersLeft + needs(shownNumbers) - cellGap + trailing;
  const leftEnd = canvasLeft + slot;
  const statusLeftStart = screen - edge - needs(shownStatus);
  const clockLeft = Math.round(
    Math.max(Math.min((screen - clock) / 2, statusLeftStart - space.md - chips - centerEndWidth - clock), leftEnd + indicatorsWidth + space.md),
  );
  const elsewhenLeft = clockLeft + clock;
  const weatherLeft = elsewhenLeft + slot;

  // Publish button & panel anchor geometry outside render.
  const anchors = useMemo(() => {
    const entries: [PopupId, number][] = [
      ["clock", Math.round(clockLeft + clock / 2)],
      ["elsewhen", Math.round(elsewhenLeft + slot / 2)],
      ["weather", Math.round(weatherLeft + slot / 2)],
    ];
    let left = statusLeftStart;
    for (const { spec, width } of shownStatus) {
      if (spec.popupId) entries.push([spec.popupId, Math.round(left + width / 2)]);
      left += width;
    }
    return entries;
  }, [clockLeft, clock, elsewhenLeft, weatherLeft, slot, statusLeftStart, shownStatus]);

  useLayoutEffect(() => {
    canvasButton.x = canvasLeft + slot / 2;
    canvasButton.y = height / 2;
    panelAnchors.clear();
    for (const [id, x] of anchors) panelAnchors.set(id, x);
  }, [canvasLeft, slot, height, anchors]);

  const barMetrics = useMemo(() => ({ height, scale: output.scale }), [height, output.scale]);
  const popupOpen = opened === "popup" || opened === "clock";
  const clockOpen = opened === "clock";

  const scrollWorkspaces = useCallback(
    (event: StageWheelEvent) => {
      if (event.orientation !== "vertical") return;
      if (Math.sign(event.delta) !== Math.sign(wheel.current)) wheel.current = 0;
      wheel.current += event.source === "wheel" ? Math.sign(event.delta) * notch : event.delta;
      if (Math.abs(wheel.current) < notch) return;
      const by = Math.sign(wheel.current);
      wheel.current = 0;
      const list = shownNumbers.map((each) => each.workspace);
      const at = list.findIndex((each) => each.active);
      if (at < 0) return;
      const next = list[Math.min(Math.max(at + by, 0), list.length - 1)]!;
      if (next !== list[at]) workspaces.go(next.number);
    },
    [shownNumbers, workspaces.go],
  );

  const toggleBatteryPercent = useCallback(() => setShowPercent(!showPercent), [showPercent, setShowPercent]);
  const openMenuTerminal = useCallback(() => openTerminal(theme), [theme]);

  function pressEmpty(event: StagePointerEvent) {
    if ((event.button ?? mouseButton.left) !== mouseButton.left) return;
    if ((event.clickCount ?? 1) >= 2) setBackdrop(backdrops[(backdrops.indexOf(backdrop) + 1) % backdrops.length]!);
    else if (popupOpen) session.close();
  }

  const away = workspaces.fullscreen || hidden;
  const shade = backdrop === "solid" ? 1 : backdrop === "glass" ? glassTint : 0;
  let statusLeft = statusLeftStart;

  return (
    <>
      <Reserve output={output.name} top={hidden ? 0 : height} />
      <LowBattery />
      <Screen output={output.name}>
        <Group
          width={screen}
          height={height}
          y={away ? -height : 0}
          onPointerEnter={() => {
            setPointerOnBar(true);
            prebuildPanels();
          }}
          onPointerLeave={() => setPointerOnBar(false)}
          transition={away ? look.motion.popupOut : look.motion.popupIn}
        >
          <Rect
            width={screen}
            height={height}
            fill={alpha(look.color.background, shade)}
            blur={backdrop === "glass" ? 24 : 0}
            onPointerDown={pressEmpty}
            transition={{ default: look.motion.theme, blur: look.motion.instant }}
          />
          <TipContext.Provider value={askTip}>
            <BarContext.Provider value={barMetrics}>
              <Group
                width={screen}
                height={height}
                shaders={[
                  {
                    id: "ink",
                    shader: inkShadow,
                    uniforms: { tint: look.color.background, strength: inkShade[backdrop], reach: 3 },
                  },
                ]}
                transition={{ shaders: look.motion.theme }}
              >
                <MenuItem width={edge + slot} center={edge + slot / 2} onSecondaryPress={openMenuTerminal} />

                {shownNumbers.map(({ workspace }, index) => (
                  <Workspace
                    key={workspace.id}
                    x={numbersLeft + index * (cell + cellGap)}
                    width={cell}
                    workspace={workspace}
                    layout={workspace.active && workspaces.layout !== null}
                    go={workspaces.go}
                    cycleLayout={workspaces.cycleLayout}
                    onWheel={scrollWorkspaces}
                  />
                ))}
                <Item
                  x={canvasLeft}
                  width={slot}
                  onPress={workspaces.toggleCanvas}
                  onWheel={scrollWorkspaces}
                  tip={workspaces.canvas ? "Back to the workspace · Super+S" : "The canvas · Super+S"}
                >
                  <CanvasGlyph on={workspaces.canvas} />
                </Item>

                <Indicators clock={{ left: clockLeft, width: clock, format: shownFormat }} list={indicators} />
                <Item
                  x={clockLeft}
                  width={clock}
                  open={clockOpen}
                  mark={Math.round(clockRoom(shownFormat) * character)}
                  gives={false}
                  onPress={() => session.toggle({ kind: "popup", id: "clock", anchor: Math.round(clockLeft + clock / 2) })}
                  onSecondaryPress={() => setFormat(clockFormats[(clockFormats.indexOf(format as ClockFormat) + 1) % clockFormats.length]!)}
                  onMiddlePress={() =>
                    openTerminal(theme, {
                      run: 'zone=$(timedatectl list-timezones | fzf --prompt "Timezone> ") && sudo timedatectl set-timezone "$zone"',
                      floating: true,
                      title: "Timezone",
                    })
                  }
                  tip="Right-click to toggle format"
                >
                  <ClockText format={shownFormat} />
                </Item>
                <ElsewhenItem x={elsewhenLeft} width={slot} />
                <WeatherItem x={weatherLeft} width={slot} />

                {shownStatus.map(({ spec, width }, index) => {
                  const last = index === shownStatus.length - 1;
                  const place = { x: statusLeft, width: width + (last ? edge : 0), center: width / 2 };
                  statusLeft += width;
                  return spec.render(place, { showPercent, onTogglePercent: toggleBatteryPercent });
                })}
              </Group>
            </BarContext.Provider>
          </TipContext.Provider>
          <Box x={clockLeft + clock + centerEndWidth + space.sm} height={height} flexDirection="row" alignItems="center" gap={space.md}>
            <RecordingChip />
            <SharingChip />
            <TimerChip />
          </Box>
        </Group>
        <TipPublisher shown={tip && !popupOpen && !away ? { tip, screen } : null} />
      </Screen>
    </>
  );
}

const MenuItem = memo(function MenuItem({
  width,
  center,
  onSecondaryPress,
}: {
  width: number;
  center: number;
  onSecondaryPress: () => void;
}) {
  const { toggle } = useSession();
  const open = useSurfaceIs((surface) => surface?.kind === "menu");
  const handlePress = useCallback(() => toggle({ kind: "menu" }), [toggle]);
  return (
    <Item x={0} width={width} center={center} open={open} onPress={handlePress} onSecondaryPress={onSecondaryPress}>
      <BarIcon icon="omarchy" />
    </Item>
  );
});

function CanvasGlyph({ on }: { on: boolean }) {
  const landed = useLanded();
  const seen = useRef(landed);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (seen.current === landed) return;
    seen.current = landed;
    setLit(true);
    const timer = setTimeout(() => setLit(false), 650);
    return () => clearTimeout(timer);
  }, [landed]);
  return <BarIcon icon="infinity" tone={on || lit ? "accent" : "text"} />;
}

const ElsewhenItem = memo(function ElsewhenItem({ x, width }: { x: number; width: number }) {
  const { toggle } = useSession();
  const open = useSurfaceIs((surface) => surface?.kind === "popup" && surface.id === "elsewhen");
  return (
    <Item
      x={x}
      width={width}
      open={open}
      onPress={() => toggle({ kind: "popup", id: "elsewhen", anchor: Math.round(x + width / 2) })}
      tip="World Clock"
    >
      <BarIcon icon="globe" />
    </Item>
  );
});

const WeatherItem = memo(function WeatherItem({ x, width }: { x: number; width: number }) {
  const look = useLook();
  const { toggle } = useSession();
  const weather = useWeather();
  const open = useSurfaceIs((surface) => surface?.kind === "popup" && surface.id === "weather");
  const tip = weather.current
    ? `${weather.locationLabel} · ${formatTemperature(weather.current.tempC, weather.imperial)} · ${weather.current.condition}`
    : weather.loading
      ? "Updating weather…"
      : "Weather";
  return (
    <Item
      x={x}
      width={width}
      open={open}
      onPress={() => toggle({ kind: "popup", id: "weather", anchor: Math.round(x + width / 2) })}
      onSecondaryPress={notifyWeatherSummary}
      onMiddlePress={() => void refreshWeather()}
      tip={tip}
    >
      <BarIcon char={weather.current?.icon ?? "\ue33d"} color={weather.current ? undefined : faded(look, 0.5)} />
    </Item>
  );
});
