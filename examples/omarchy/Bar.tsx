/**
 * The bar, after Omarchy's: the mark and the workspaces on the left, the clock
 * in the middle, the machine's state on the right. Every item is as tall as the
 * bar and does one thing on a click; the status items drop their popup.
 *
 * Everything sits in slots of fixed width at computed places, so nothing moves
 * when a value changes, and an item knows where its popup belongs. Where the
 * screen is too narrow for it all (a phone), things give way in a set order:
 * the clock drops its weekday and gives up the middle, then the empty
 * workspaces go, the highest first, then the status items, least needed first
 * (`statusOrder`), and the layout's, and only then workspaces with windows,
 * never the one in view. Super+Tab is the way to whatever is not shown.
 */

import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Box,
  effectShader,
  Group,
  Rect,
  Reserve,
  Screen,
  usePersistentState,
  useRemote,
  useWindows,
  type StagePointerEvent,
  type StageWheelEvent,
  type TextProps,
} from "proscenium";
import { Pressable } from "proscenium/ui";
import { useBattery } from "../lib/system/battery.js";
import { useTime } from "../lib/system/clock.js";
import { setVolume, toggleMute, useVolume } from "../lib/system/sound.js";
import { useMeta } from "../meta/MetaProvider.js";
import { useWorkspaces, type WorkspaceInfo } from "./Desk.js";
import { LayoutItem } from "./LayoutItem.js";
import { flashLevel } from "./Osd.js";
import { isoWeek, monthNames, weekdayIndex, weekdayNames } from "./popups/calendar.js";
import { popupInset, volumeGlyph } from "./popups/parts.js";
import { canvasButton, useLanded } from "./Canvas.js";
import { useSession, type PopupId } from "./session.js";
import { alpha, mix, useLook, type Look } from "./style.js";
import { useAudioGraph } from "./system/audio.js";
import { useBluetooth } from "./system/bluetooth.js";
import { useKept } from "./system/kept.js";
import { advance, inkShift, inkTop, placed } from "./system/glyphs.js";
import { useNetwork } from "./system/network.js";
import { remoteAccess } from "./system/remote.js";
import { useUsage } from "./system/usage.js";
import { floatingAppId, openTerminal } from "./terminal.js";
import { Card, Glyph, glyph, Label, type GlyphName } from "./ui.js";
import { RecordingChip, recordingChipWidth, useCapture } from "./Capture.js";
import { TimerChip, timerChipWidth, useTimer } from "./Timer.js";

/** What is behind the bar's items: nothing, the theme's color frosted, or the theme's color. */
type Backdrop = "clear" | "glass" | "opaque";
const backdrops: readonly Backdrop[] = ["clear", "glass", "opaque"];

/**
 * How much of the theme's background a glassy bar keeps over the blurred
 * wallpaper: enough that a vivid wallpaper tints the bar without taking the
 * contrast from what is written on it.
 */
const glassTint = 0.65;

/**
 * How strong the shadow under the bar's text is: all that separates text from a
 * wallpaper on a clear bar, a little help on a glassy one, whose tint does most.
 */
const inkShade: Record<Backdrop, number> = { clear: 1, glass: 0.35, opaque: 0 };

/**
 * A soft shadow in TINT around everything drawn in the node: what keeps the
 * bar's text readable over any wallpaper when the bar is clear or glassy. It
 * spreads over `reach` pixels and stays short of solid, so thin strokes keep
 * their shape instead of gaining an outline. `strength` 0 skips it.
 */
const inkShadow = effectShader({
  uniforms: { tint: 4, strength: 1, reach: 1 },
  gate: "strength",
  source: `
vec4 effect(vec2 position) {
  vec4 color = content(position);
  float cover = 0.0;
  for (int i = 0; i < 8; i++) {
    float turn = float(i) * 0.7853982;
    vec2 away = vec2(cos(turn), sin(turn)) * reach;
    cover += content(position + away).a * 0.5 + content(position + away * 0.66).a * 0.75 + content(position + away * 0.33).a;
  }
  float shade = clamp(cover * 0.2, 0.0, 1.0) * strength * tint.a;
  return color + vec4(tint.rgb, 1.0) * shade * (1.0 - color.a);
}`,
});

/** The relative luminance of a "#rrggbb" color, as WCAG defines it. */
function luminance(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

const fadedInks = new Map<string, string>();

/**
 * The ink of what is off or empty: the text color at 45%, as Omarchy dims the
 * bar's own, or as much more of it as a theme needs to stand 3 to 1 against
 * the bar. The bar is glass: a wallpaper shows through it and brings it closer
 * to the text, so the ink is measured against the background with the share of
 * the text's color in it that a wallpaper half as strong as the text leaves
 * through the glass. The themes' dim color is too faint over a wallpaper.
 */
function faded(look: Look): string {
  const { text, background } = look.color;
  const known = fadedInks.get(text + background);
  if (known) return known;
  const glass = mix(background, text, (1 - glassTint) / 2);
  let strength = 0.45;
  while (strength < 1 && contrast(mix(glass, text, strength), glass) < 3) strength += 0.05;
  const ink = alpha(text, strength);
  fadedInks.set(text + background, ink);
  return ink;
}

/** The bar's height and the screen's scale, for the bar's text to place itself by. */
const BarContext = createContext({ height: 26, scale: 1 });

/** An icon on the bar, its ink centered both ways. */
/** The canvas's glyph: in the accent while the canvas is on screen, and for a moment as a window sent there lands in it. */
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

export function BarIcon({ icon, color, tone }: { icon: GlyphName; color?: string; tone?: "text" | "accent" | "red" | "yellow" }) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const size = look.px(14);
  // Omarchy's mark fills its em square, in a font of its own.
  if (icon === "omarchy") return <Glyph icon={icon} color={color} tone={tone} {...placed(Math.round(((height - size) * scale) / 2) / scale)} />;
  const shift = Math.round(inkShift(glyph[icon]) * size * scale) / scale;
  return <Glyph icon={icon} color={color} tone={tone} {...placed(inkTop(height, size, scale), shift)} />;
}

interface BarLabelProps extends Pick<TextProps, "color" | "weight" | "width" | "align"> {
  role?: "body" | "caption";
  children: string;
}

/** Text on the bar, its capitals and digits centered on the bar's middle. */
function BarLabel({ role = "body", ...props }: BarLabelProps) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  return <Label role={role} {...placed(inkTop(height, look.type[role], scale))} {...props} />;
}

/** A tooltip's text and the screen x it is centered on. */
interface Tip {
  text: string;
  x: number;
}

const TipContext = createContext<(tip: Tip | null) => void>(() => undefined);

/** How long the pointer rests on an item before its tooltip shows. */
const tipDelay = 500;

interface ItemProps {
  x: number;
  width: number;
  /** Whether what it opens is open: it keeps its wash meanwhile. */
  open?: boolean;
  onPress?: () => void;
  onSecondaryPress?: () => void;
  onWheel?: (event: StageWheelEvent) => void;
  onHover?: (hovered: boolean) => void;
  /** Room kept clear at the left or right of the content: an item at a screen edge reaches the edge, its content does not. */
  padLeft?: number;
  padRight?: number;
  /** Said under the item after the pointer rests on it; only what the item does not already show. */
  tip?: string;
  children: ReactNode;
}

/** One thing on the bar: as tall as the bar, washed under the pointer. */
export function Item({ x, width, open = false, onPress, onSecondaryPress, onWheel, onHover, padLeft = 0, padRight = 0, tip, children }: ItemProps) {
  const look = useLook();
  const showTip = useContext(TipContext);
  const [hovered, setHovered] = useState(false);
  const [rested, setRested] = useState(false);
  const { color } = look;
  const center = x + width / 2;

  useEffect(() => {
    if (!hovered) {
      setRested(false);
      return;
    }
    const timer = setTimeout(() => setRested(true), tipDelay);
    return () => clearTimeout(timer);
  }, [hovered]);

  // A finger does not hover, and an open popup already says more than a tooltip.
  const tipped = rested && !open && !look.touch && tip !== undefined;
  useEffect(() => {
    if (!tipped) return;
    showTip({ text: tip, x: center });
    return () => showTip(null);
  }, [tipped, tip, center]);

  return (
    <Group x={x} width={width} height={look.barHeight} onWheel={onWheel}>
      <Pressable
        onPress={() => {
          setRested(false);
          onPress?.();
        }}
        onSecondaryPress={onSecondaryPress}
        onHoverChange={(over) => {
          setHovered(over);
          onHover?.(over);
        }}
        style={({ hovered: over, pressed }) => ({
          width,
          height: look.barHeight,
          flexDirection: "row",
          // From the top: what is on the bar places its own ink (BarIcon, BarLabel).
          alignItems: "flex-start",
          justifyContent: "center",
          paddingLeft: padLeft,
          paddingRight: padRight,
          fill: pressed ? color.fillPressed : over || open ? color.fillHover : alpha(color.text, 0),
          transition: { default: look.motion.quick },
        })}
      >
        {children}
      </Pressable>
    </Group>
  );
}

/** The tooltip under a bar item, kept as far from the bar and the screen's sides as a popup is. */
function BarTip({ tip, screen }: { tip: Tip; screen: number }) {
  const look = useLook();
  const width = Math.ceil(tip.text.length * look.type.small * advance) + 2 * look.space.md + 2;
  const inset = popupInset(look);
  const x = Math.round(Math.min(Math.max(tip.x - width / 2, inset), screen - width - inset));
  return (
    <Card
      variant="tooltip"
      x={x}
      y={look.barHeight + inset}
      width={width}
      alignItems="center"
      interactive={false}
      initial={{ opacity: 0 }}
      exit={{ opacity: 0 }}
      transition={{ default: look.motion.quick }}
    >
      <Label role="small">{tip.text}</Label>
    </Card>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** The longest the clock's text gets in each format, in characters: what its room is measured by. */
const clockRoom = { day: "Wednesday 00:00".length, date: "30 September W00 2000".length, time: "00:00".length };
type ClockFormat = keyof typeof clockRoom;

function clockText(time: Date, format: ClockFormat): string {
  const hours = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  if (format === "time") return hours;
  if (format === "day") return `${weekdayNames[weekdayIndex(time)]} ${hours}`;
  return `${time.getDate()} ${monthNames[time.getMonth()]} W${pad(isoWeek(time))} ${time.getFullYear()}`;
}

/** The clock's text: the one thing on the bar that changes by itself, so it renders alone. */
const ClockText = memo(function ClockText({ format }: { format: ClockFormat }) {
  const look = useLook();
  const time = useTime();
  return <BarLabel color={look.color.bright}>{clockText(time, format)}</BarLabel>;
});

interface WorkspaceProps {
  x: number;
  width: number;
  workspace: WorkspaceInfo;
  go: (number: number) => void;
}

/**
 * A workspace's number: bright where the screen is, plain where windows are,
 * dim where none are.
 */
const Workspace = memo(function Workspace({ x, width, workspace, go }: WorkspaceProps) {
  const look = useLook();
  const { color } = look;
  return (
    <Item x={x} width={width} onPress={() => go(workspace.number)}>
      <BarLabel
        color={workspace.active ? color.accent : workspace.windows > 0 ? color.text : faded(look)}
        weight={workspace.active ? 700 : 400}
      >
        {String(workspace.number)}
      </BarLabel>
    </Item>
  );
});

interface StatusProps {
  x: number;
  width: number;
  /** Set on the last item, which reaches the screen's edge. */
  padRight?: number;
}

/** Opens the popup ID under the item at X, or closes it; and whether it is the open one. */
function usePopup(id: PopupId, { x, width, padRight = 0 }: StatusProps): { open: boolean; toggle: () => void } {
  const { surface, toggle } = useSession();
  return {
    open: surface?.kind === "popup" && surface.id === id,
    toggle: () => toggle({ kind: "popup", id, anchor: Math.round(x + (width - padRight) / 2) }),
  };
}

/** Keeps the audio popup's devices read while the pointer is on its item, so the popup opens whole. */
function GraphProbe() {
  useAudioGraph();
  return null;
}

/**
 * The default output's volume: scrolled over it changes, shown by the OSD, and
 * a right click mutes. Scrolling leaves a muted output muted, as on Omarchy's
 * bar; only the volume keys and the mute button unmute.
 */
const AudioItem = memo(function AudioItem(place: StatusProps) {
  const look = useLook();
  const volume = useKept("volume", useVolume());
  const popup = usePopup("audio", place);
  const [near, setNear] = useState(false);
  // In a slot as wide as "100%", so the tooltip keeps its width as the volume changes.
  const percent = `${Math.round((volume?.volume ?? 0) * 100)}%`.padStart(4);
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      onSecondaryPress={toggleMute}
      onWheel={(event) => {
        if (!volume) return;
        setVolume(Math.round((volume.volume + (event.delta < 0 ? 0.05 : -0.05)) * 20) / 20);
        flashLevel("volume");
      }}
      onHover={setNear}
      tip={volume ? `${volume.device} · ${volume.muted ? "muted" : percent}` : undefined}
    >
      <BarIcon icon={volume ? volumeGlyph(volume.volume, volume.muted) : "volumeOff"} color={volume && !volume.muted ? undefined : faded(look)} />
      {near && <GraphProbe />}
    </Item>
  );
});

const wifiGlyphs: readonly GlyphName[] = ["wifi0", "wifi1", "wifi2", "wifi3", "wifi4"];

/** What the machine is connected by: the wire, or Wi-Fi with its signal. */
const NetworkItem = memo(function NetworkItem(place: StatusProps) {
  const look = useLook();
  const network = useNetwork();
  const popup = usePopup("network", place);
  const link = network.links[0];
  const wifi = network.wifi;
  const icon: GlyphName =
    link?.kind === "ethernet"
      ? "ethernet"
      : link
        ? wifiGlyphs[wifi?.level ?? 0]!
        : wifi
          ? wifi.enabled
            ? "wifi0"
            : "wifiOff"
          : "offline";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={link ? [link.name, link.address, network.online ? null : "no internet"].filter(Boolean).join(" · ") : undefined}
    >
      <BarIcon icon={icon} tone={network.online ? "text" : "yellow"} color={link ? undefined : faded(look)} />
    </Item>
  );
});

/** Bluetooth: off, on, or connected to something. */
const BluetoothItem = memo(function BluetoothItem(place: StatusProps) {
  const look = useLook();
  const bluetooth = useBluetooth();
  const popup = usePopup("bluetooth", place);
  const connected = bluetooth.devices.filter((device) => device.connected);
  const on = bluetooth.status === "on";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={
        connected.length > 0
          ? connected.map((device) => (device.battery === null ? device.name : `${device.name} ${device.battery}%`)).join(" · ")
          : undefined
      }
    >
      <BarIcon icon={!on ? "bluetoothOff" : connected.length > 0 ? "bluetoothConnected" : "bluetooth"} color={on ? undefined : faded(look)} />
    </Item>
  );
});

/**
 * The devices attached to this session from elsewhere: the kind that drives it,
 * and how many when more than one, under a small accent mark: someone being
 * attached is a state to notice, not the place the eye should go, which the
 * accent says of the workspace in view. Dim while nobody is attached, where it
 * is the way to learn how to attach.
 */
const RemoteItem = memo(function RemoteItem(place: StatusProps) {
  const look = useLook();
  const remote = useRemote();
  const popup = usePopup("remote", place);
  const attached = remote.viewers > 0;
  const { height } = useContext(BarContext);
  const mark = look.px(4);
  const device: GlyphName = remote.posture === "desktop" ? "monitor" : remote.posture === "mobile-cover" ? "cellphone" : "tablet";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={attached ? `${remote.viewers} ${remote.viewers === 1 ? "device" : "devices"} attached` : "Attach a device"}
    >
      <BarIcon icon={attached ? device : "cast"} color={attached ? undefined : faded(look)} />
      {attached && (
        <Rect
          width={mark}
          height={mark}
          marginLeft={-mark}
          marginTop={Math.round(height / 2) - look.px(8)}
          fill={look.color.accent}
          transition={{ fill: look.motion.theme }}
        />
      )}
      {remote.viewers > 1 && (
        <BarLabel role="caption" weight={700}>
          {String(remote.viewers)}
        </BarLabel>
      )}
    </Item>
  );
});

/** A duration in minutes as "2:35". */
const clockwise = (minutes: number) => `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;

/** The battery's charge, on machines that have one. */
const BatteryItem = memo(function BatteryItem(place: StatusProps) {
  const look = useLook();
  const battery = useKept("battery", useBattery());
  if (!battery) return null;
  const { percent, charging, pluggedIn, minutes } = battery;
  const icon: GlyphName = charging
    ? "batteryCharging"
    : percent > 90
      ? "battery"
      : percent > 60
        ? "battery80"
        : percent > 30
          ? "battery50"
          : percent > 12
            ? "battery20"
            : "batteryAlert";
  const low = !pluggedIn && percent <= 12;
  const left = minutes === null ? null : charging ? `${clockwise(minutes)} to full` : `${clockwise(minutes)} left`;
  return (
    <Item {...place} tip={left ?? (pluggedIn ? "Plugged in" : undefined)}>
      <BarIcon icon={icon} tone={low ? "red" : "text"} />
      <BarLabel color={low ? look.color.red : look.color.text} width={Math.ceil(4 * look.type.body * advance)} align="end">
        {`${percent}%`}
      </BarLabel>
    </Item>
  );
});

/** What `ActivityItem` opens: the first of these the machine has. */
const monitors = "command -v btop >/dev/null && exec btop; command -v htop >/dev/null && exec htop; exec top";

/** Reads the machine's load while mounted, and says it as a tooltip's text. */
function UsageProbe({ onText }: { onText: (text: string | undefined) => void }) {
  const usage = useUsage();
  // Each number in a slot as wide as it gets, so the tooltip keeps its width as they change.
  const total = usage?.memoryTotal.toFixed(1) ?? "";
  const text = usage
    ? `CPU ${String(usage.cpu).padStart(2)}% · Memory ${usage.memoryUsed.toFixed(1).padStart(total.length)} / ${total} GB`
    : undefined;
  useEffect(() => onText(text), [text]);
  return null;
}

/** What the activity monitor's terminal is titled: how a second press finds the one already open. */
const activityTitle = "Activity";

/**
 * The way to the activity monitor, as Omarchy's processor glyph is: a press
 * opens it floating, or goes to the one already open. How busy the machine is
 * shows under it while the pointer rests there, and is measured only then.
 */
const ActivityItem = memo(function ActivityItem(place: StatusProps) {
  const { theme } = useSession();
  const windows = useWindows();
  const { reveal } = useMeta();
  const [watching, setWatching] = useState(false);
  const [load, setLoad] = useState<string | undefined>(undefined);
  return (
    <Item
      {...place}
      onPress={() => {
        const open = windows.find((window) => window.appId === floatingAppId && window.title === activityTitle);
        if (open) reveal(open.id);
        else openTerminal(theme, { run: monitors, floating: true, title: activityTitle });
      }}
      onHover={setWatching}
      tip={watching ? load : undefined}
    >
      <BarIcon icon="cpu" />
      {watching && <UsageProbe onText={setLoad} />}
    </Item>
  );
});

/** The control center's own item, at the bar's end: what Super+N opens. */
const CenterItem = memo(function CenterItem(place: StatusProps) {
  const { surface, toggle } = useSession();
  const open = surface?.kind === "center";
  return (
    <Item {...place} open={open} onPress={() => toggle({ kind: "center" })} tip="Control center · Super+N">
      <BarIcon icon="tune" tone={open ? "accent" : "text"} />
    </Item>
  );
});

type StatusId = "activity" | "remote" | "bluetooth" | "network" | "audio" | "battery" | "center";

/** The status items in the order they stand, each with how much it is needed when room runs out (0 goes first). */
const statusOrder: readonly { id: StatusId; priority: number }[] = [
  { id: "activity", priority: 0 },
  { id: "remote", priority: 3 },
  { id: "bluetooth", priority: 1 },
  { id: "network", priority: 2 },
  { id: "audio", priority: 4 },
  { id: "battery", priority: 5 },
  { id: "center", priority: 6 },
];

const statusItems: Record<StatusId, (place: StatusProps) => ReactNode> = {
  activity: (place) => <ActivityItem key="activity" {...place} />,
  remote: (place) => <RemoteItem key="remote" {...place} />,
  bluetooth: (place) => <BluetoothItem key="bluetooth" {...place} />,
  network: (place) => <NetworkItem key="network" {...place} />,
  audio: (place) => <AudioItem key="audio" {...place} />,
  battery: (place) => <BatteryItem key="battery" {...place} />,
  center: (place) => <CenterItem key="center" {...place} />,
};

/** The items of LIST that fit in ROOM, dropping the least needed first; in their own order. */
function fit<T extends { width: number; priority: number }>(list: readonly T[], room: number): T[] {
  const kept = [...list];
  while (kept.length > 0 && kept.reduce((sum, each) => sum + each.width, 0) > room) {
    const least = kept.reduce((worst, each) => (each.priority < worst.priority ? each : worst));
    kept.splice(kept.indexOf(least), 1);
  }
  return kept;
}

let pointerOnBar = false;
const pointerOnBarListeners = new Set<() => void>();

function setPointerOnBar(on: boolean): void {
  if (pointerOnBar === on) return;
  pointerOnBar = on;
  for (const listener of pointerOnBarListeners) listener();
}

function subscribePointerOnBar(listener: () => void): () => void {
  pointerOnBarListeners.add(listener);
  return () => pointerOnBarListeners.delete(listener);
}

/**
 * Whether the pointer is on the bar. A pointer binding takes every press of its
 * button, wherever it lands: one that has no modifier stands aside while this is
 * true, so the bar's items hear their presses.
 */
export function usePointerOnBar(): boolean {
  return useSyncExternalStore(subscribePointerOnBar, () => pointerOnBar);
}

export function Bar() {
  const look = useLook();
  const session = useSession();
  const workspaces = useWorkspaces();
  const remote = useRemote();
  const timer = useTimer();
  const { recording } = useCapture();
  const hasBattery = useKept("battery", useBattery()) !== null;
  const [backdrop, setBackdrop] = usePersistentState<Backdrop>("omarchy.bar.backdrop", "glass");
  const [dated, setDated] = usePersistentState("omarchy.bar.clockDate", false);
  const [tip, setTip] = useState<Tip | null>(null);
  // Whether this session can be attached to at all; fixed for the compositor's life.
  const attachable = useMemo(() => remoteAccess() !== null, []);

  const { output, surface, theme } = session;
  const { color, space } = look;
  const height = look.barHeight;
  const screen = output.width;
  const slot = look.px(28);
  const edge = look.px(3);
  const numberSlot = look.px(20);
  const character = look.type.body * advance;
  const clockWidth = (format: ClockFormat) => Math.ceil(clockRoom[format] * character) + 2 * space.xl;

  const status = statusOrder
    .filter(({ id }) => (id === "battery" ? hasBattery : id === "remote" ? attachable || remote.viewers > 0 : true))
    .map((each) => ({ ...each, width: each.id === "battery" ? slot + Math.ceil(4 * character) : slot }));
  // What gives way first has the lowest priority: empty workspaces from the highest number down, then the status
  // items and the layout's, then workspaces with windows; the one in view stays.
  const numbers = workspaces.list.map((workspace) => ({
    workspace,
    width: numberSlot,
    priority: workspace.active ? 3000 : (workspace.windows > 0 ? 2000 : 0) - workspace.number,
  }));
  const ranked = status.map((each) => ({ ...each, priority: 1000 + each.priority }));
  // The canvas's and the layout's glyphs sit as close to the numbers as the numbers to each other.
  const iconSlot = look.px(22);
  const layoutItem = { width: iconSlot, priority: 1000.5 };
  const leftFixed = edge + slot + slot;
  const needs = (list: readonly { width: number }[]) => list.reduce((sum, each) => sum + each.width, 0);
  // What is under way (a recording, a timer) stands by the clock as a chip, and takes room of its own there:
  // the status items give way to it as they do to each other, never under it.
  const chipWidths = [...(recording ? [recordingChipWidth(look)] : []), ...(timer ? [timerChipWidth(look, timer)] : [])];
  const chips = chipWidths.length > 0 ? space.sm + needs(chipWidths.map((width) => ({ width }))) + (chipWidths.length - 1) * space.md : 0;

  // The clock keeps its weekday (or its date), and the middle, only where everything fits beside it.
  const long: ClockFormat = dated ? "date" : "day";
  const roomy = (screen - clockWidth(long)) / 2 - space.md >= Math.max(leftFixed + slot + needs(numbers), edge + needs(status) + chips);
  const format: ClockFormat = roomy ? long : "time";
  const kept = new Set<object>(
    fit([...numbers, layoutItem, ...ranked], screen - clockWidth(format) - chips - 2 * space.md - leftFixed - edge),
  );
  const shownNumbers = numbers.filter((each) => kept.has(each));
  const shownStatus = ranked.filter((each) => kept.has(each));

  const numbersLeft = edge + slot;
  const canvasLeft = numbersLeft + needs(shownNumbers);
  const leftEnd = canvasLeft + iconSlot + (kept.has(layoutItem) ? iconSlot : 0);
  // What is sent to the canvas flies to its button.
  canvasButton.x = canvasLeft + iconSlot / 2;
  canvasButton.y = height / 2;
  // On the canvas no numbered workspace is in view: the marker fades where it last was.
  const activeIndex = shownNumbers.findIndex(({ workspace }) => workspace.active);
  const marked = useRef(0);
  if (activeIndex >= 0) marked.current = activeIndex;
  const markerWidth = look.px(12);
  let statusLeft = screen - edge - needs(shownStatus);
  // In the middle, unless a side needs the room.
  const clockLeft = Math.round(
    Math.max(
      Math.min((screen - clockWidth(format)) / 2, statusLeft - space.md - chips - clockWidth(format)),
      leftEnd + space.md,
    ),
  );

  const barMetrics = useMemo(() => ({ height, scale: output.scale }), [height, output.scale]);
  const popupOpen = surface?.kind === "popup";
  const clockOpen = popupOpen && surface.id === "clock";

  function pressEmpty(event: StagePointerEvent) {
    if ((event.button ?? 272) !== 272) return;
    // A double click on empty bar steps what is behind it, as on Omarchy's; a single one puts a popup away.
    if ((event.clickCount ?? 1) >= 2) setBackdrop(backdrops[(backdrops.indexOf(backdrop) + 1) % backdrops.length]!);
    else if (popupOpen) session.close();
  }

  return (
    <>
      <Reserve top={height} />
      <Screen>
        <Group
          width={screen}
          height={height}
          y={workspaces.fullscreen ? -height : 0}
          onPointerEnter={() => setPointerOnBar(true)}
          onPointerLeave={() => setPointerOnBar(false)}
          transition={look.motion.window}
        >
          <Rect
            width={screen}
            height={height}
            fill={alpha(color.background, backdrop === "opaque" ? 1 : backdrop === "glass" ? glassTint : 0)}
            blur={backdrop === "glass" ? 24 : 0}
            onPointerDown={pressEmpty}
            transition={{ default: look.motion.theme }}
          />
          <TipContext.Provider value={setTip}>
            <BarContext.Provider value={barMetrics}>
            <Group
              width={screen}
              height={height}
              shaders={[
                {
                  id: "ink",
                  shader: inkShadow,
                  uniforms: { tint: color.background, strength: inkShade[backdrop], reach: 3 },
                },
              ]}
              transition={{ shaders: look.motion.theme }}
            >
              <Item
                x={0}
                width={edge + slot}
                open={surface?.kind === "menu"}
                onPress={() => session.toggle({ kind: "menu" })}
                onSecondaryPress={() => openTerminal(theme)}
                padLeft={edge}
              >
                <BarIcon icon="omarchy" />
              </Item>

              {shownNumbers.map(({ workspace }, index) => (
                <Workspace
                  key={workspace.id}
                  x={numbersLeft + index * numberSlot}
                  width={numberSlot}
                  workspace={workspace}
                  go={workspaces.go}
                />
              ))}
              <Rect
                x={numbersLeft + marked.current * numberSlot + (numberSlot - markerWidth) / 2}
                y={height - 2}
                width={markerWidth}
                height={2}
                fill={color.accent}
                opacity={activeIndex < 0 ? 0 : 1}
                interactive={false}
                transition={{ default: look.motion.layout, fill: look.motion.theme, opacity: look.motion.quick }}
              />
              <Item
                x={canvasLeft}
                width={iconSlot}
                open={workspaces.canvas}
                onPress={workspaces.toggleCanvas}
                tip={workspaces.canvas ? "Back to the workspace · Super+S" : "The canvas · Super+S"}
              >
                <CanvasGlyph on={workspaces.canvas} />
              </Item>
              {kept.has(layoutItem) && <LayoutItem x={canvasLeft + iconSlot} width={iconSlot} />}

              <Item
                x={clockLeft}
                width={clockWidth(format)}
                open={clockOpen}
                onPress={() => session.toggle({ kind: "popup", id: "clock", anchor: Math.round(clockLeft + clockWidth(format) / 2) })}
                onSecondaryPress={() => setDated(!dated)}
              >
                <ClockText format={format} />
              </Item>

              {shownStatus.map(({ id, width }, index) => {
                const last = index === shownStatus.length - 1;
                const place = { x: statusLeft, width: width + (last ? edge : 0), padRight: last ? edge : 0 };
                statusLeft += width;
                return statusItems[id](place);
              })}
            </Group>
            </BarContext.Provider>
          </TipContext.Provider>
          {/* What is under way stands by the clock, out of the ink's shadow: a chip has a face of its own. */}
          <Box x={clockLeft + clockWidth(format) + space.sm} height={height} flexDirection="row" alignItems="center" gap={space.md}>
            <RecordingChip />
            <TimerChip />
          </Box>
        </Group>
        {tip && !popupOpen && <BarTip tip={tip} screen={screen} />}
      </Screen>
    </>
  );
}
