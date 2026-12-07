/**
 * The bar, after Omarchy's (plugins/bar): the mark and the workspaces on the
 * left, the indicators and the clock in the middle, the machine's state on the
 * right. Every item is as tall as the bar; a press shrinks its mark a little,
 * an open panel draws the accent's short line under its item, and a tooltip
 * says, after a moment's rest, what the item does not already show.
 *
 * Everything sits in slots of fixed width at computed places, so nothing moves
 * when a value changes, and an item knows where its popup belongs. Icons are
 * drawn as Omarchy's OpticalGlyph draws them: each scaled so the larger side
 * of its ink is 12 pixels, and that ink centered in its slot, so they read as
 * one set. Where the screen is too narrow for it all (a phone), things give
 * way in a set order: the clock drops its weekday and gives up the middle,
 * then the empty workspaces go, the highest first, then the status items,
 * least needed first (`statusOrder`), and only then workspaces with windows,
 * never the one in view. Super+Tab is the way to whatever is not shown.
 */

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Box,
  effectShader,
  Group,
  Rect,
  Reserve,
  scale,
  Screen,
  Text,
  useFeature,
  usePersistentState,
  useRemote,
  useWindows,
  type StagePointerEvent,
  type StageWheelEvent,
  type TextProps,
} from "proscenium";
import { useBattery, type BatteryInfo } from "../lib/system/battery.js";
import { run } from "../lib/system/source.js";
import { useMeta } from "../meta/MetaProvider.js";
import { canvasButton, useLanded } from "./Canvas.js";
import { RecordingChip, recordingChipWidth, toggleCapture, useCapture } from "./Capture.js";
import { useWorkspaces, type WorkspaceInfo } from "./Desk.js";
import { toggleStayAwake, useStayAwake } from "./Idle.js";
import { LayoutMark } from "./LayoutItem.js";
import { flashLevel } from "./Osd.js";
import { isoWeek, monthNames, weekdayIndex, weekdayNames } from "./popups/calendar.js";
import { panelAnchors, prebuildPanels } from "./popups/parts.js";
import { useSession, useSurfaceIs, type PopupId } from "./session.js";
import { alpha, mix, useLook, type Look } from "./style.js";
import { useAudioGraph } from "./system/audio.js";
import { fixtures } from "./system/fixtures.js";
import { setOutputMuted, setOutputVolume, useOutputVolume } from "./system/levels.js";
import { setBluetoothPower, useBluetooth } from "./system/bluetooth.js";
import { advance, fitGlyph, inkTop } from "./system/glyphs.js";
import { useKept } from "./system/kept.js";
import { useNetwork } from "./system/network.js";
import { remoteAccess } from "./system/remote.js";
import { useUsage } from "./system/usage.js";
import { floatingAppId, openTerminal } from "./terminal.js";
import { TimerChip, timerChipWidth, useTimer } from "./Timer.js";
import { batteryGlyphs, Card, chargingGlyphs, glyph, Label, type GlyphName } from "./ui.js";
import { config } from "./config.js";

/** What is behind the bar's items: nothing, the theme's color frosted, or the theme's color (config.barBackground). */
export type Backdrop = "clear" | "glass" | "solid";
const backdrops: readonly Backdrop[] = ["clear", "glass", "solid"];
/** Where the session's choice of backdrop is kept: the double click here, and Menu Bar › Bar Background, set the same one. */
export const backdropKey = `omarchy.bar.background.${config.barBackground}`;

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
const inkShade: Record<Backdrop, number> = { clear: 1, glass: 0.35, solid: 0 };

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
 * The ink of what is off or empty: the text color at STRENGTH (Omarchy dims
 * the bar's own to 45%, empty workspaces to 50%), or as much more of it as a
 * theme needs to stand 3 to 1 against the bar. The bar is glass: a wallpaper
 * shows through it and brings it closer to the text, so the ink is measured
 * against the background with the share of the text's color in it that a
 * wallpaper half as strong as the text leaves through the glass. The themes'
 * dim color is too faint over a wallpaper.
 */
function faded(look: Look, strength = 0.45): string {
  const { text, background } = look.color;
  const key = `${text}${background}${strength}`;
  const known = fadedInks.get(key);
  if (known) return known;
  const glass = mix(background, text, (1 - glassTint) / 2);
  let amount = strength;
  while (amount < 1 && contrast(mix(glass, text, amount), glass) < 3) amount += 0.05;
  const ink = alpha(text, amount);
  fadedInks.set(key, ink);
  return ink;
}

/** The bar's height and the screen's scale, for what is on the bar to place itself by. */
const BarContext = createContext({ height: 26, scale: 1 });

/** The middle of the item a mark is drawn in, from the item's left: what an icon or a label centers on. */
const SlotContext = createContext(13.5);
/** For marks drawn inside a bar item by other modules: where its middle is. */
export const barSlotCenter = SlotContext;

type Tone = "text" | "accent" | "red" | "yellow";

interface BarIconProps {
  icon: GlyphName;
  color?: string;
  tone?: Tone;
  /** Where its ink's middle goes, from the item's left; the item's middle unless given. */
  center?: number;
}

/**
 * An icon on the bar, drawn as Omarchy's OpticalGlyph: the larger side of its
 * ink 12 pixels at font size 12, centered on its item's middle and the bar's.
 */
export function BarIcon({ icon, color, tone = "text", center }: BarIconProps) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const middle = useContext(SlotContext);
  const mark = icon === "omarchy";
  const fit = fitGlyph(glyph[icon], look.size.barIcon, center ?? middle, height, scale, mark);
  return (
    <Text
      font={mark ? "omarchy" : look.font}
      size={fit.size}
      x={fit.x}
      y={fit.y}
      color={color ?? look.color[tone]}
      maxLines={1}
      interactive={false}
      transition={{ color: look.motion.theme }}
    >
      {glyph[icon]}
    </Text>
  );
}

interface BarLabelProps extends Pick<TextProps, "color" | "weight"> {
  /** Pixels at font size 12: body unless given. */
  size?: number;
  /** Its left edge, from the item's left; centered on the item's middle unless given. */
  left?: number;
  children: string;
}

/** The width of TEXT in the shell's font at SIZE pixels: every character is as wide. */
export function textWidth(text: string, size: number): number {
  return [...text].length * size * advance;
}

/**
 * Text on the bar: its capitals and digits centered on the bar's middle, which
 * is where the icons' ink is centered too, and its left edge on a whole pixel.
 */
function BarLabel({ size, left, children, color, weight }: BarLabelProps) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const middle = useContext(SlotContext);
  const pixels = size === undefined ? look.type.body : look.px(size);
  const x = left ?? Math.round((middle - textWidth(children, pixels) / 2) * scale) / scale;
  return (
    <Text
      font={look.font}
      size={pixels}
      weight={weight}
      x={x}
      y={inkTop(height, pixels, scale)}
      color={color ?? look.color.text}
      maxLines={1}
      interactive={false}
      transition={{ color: look.motion.theme }}
    >
      {children}
    </Text>
  );
}

/** A tooltip's text and the screen x it is centered on; WARM when it follows another at once. */
interface Tip {
  text: string;
  x: number;
  warm?: boolean;
}

/** Asks for OWNER's tooltip, or with null takes it back. */
type TipRequest = (owner: object, tip: Tip | null) => void;
const TipContext = createContext<TipRequest>(() => undefined);

/** How long the pointer rests on an item before its tooltip shows, and how long after one hides the next shows at once. */
const tipDelay = 400;
const tipWarmth = 400;

/**
 * The bar's tooltip, as Omarchy's: the first waits for the pointer to rest;
 * once one is up, or was a moment ago, the next item's shows at once, so
 * sliding along the bar reads each label without waiting on every one.
 */
function useTips(): [Tip | null, TipRequest] {
  const [tip, setTip] = useState<Tip | null>(null);
  const state = useRef<{ owner: object | null; shown: boolean; warmUntil: number; timer?: ReturnType<typeof setTimeout> }>({
    owner: null,
    shown: false,
    warmUntil: 0,
  });
  const request = useCallback<TipRequest>((owner, next) => {
    const current = state.current;
    if (!next) {
      if (current.owner !== owner) return;
      clearTimeout(current.timer);
      if (current.shown) current.warmUntil = Date.now() + tipWarmth;
      current.owner = null;
      current.shown = false;
      setTip(null);
      return;
    }
    clearTimeout(current.timer);
    const warm = (current.shown && current.owner !== null) || Date.now() < current.warmUntil;
    current.owner = owner;
    if (warm) {
      current.shown = true;
      setTip({ ...next, warm: true });
    } else {
      current.shown = false;
      setTip(null);
      current.timer = setTimeout(() => {
        if (current.owner !== owner) return;
        current.shown = true;
        setTip(next);
      }, tipDelay);
    }
  }, []);
  useEffect(() => () => clearTimeout(state.current.timer), []);
  return [tip, request];
}

const leftButton = 272;
const rightButton = 273;
const middleButton = 274;

interface ItemProps {
  x: number;
  width: number;
  /** Whether what it opens is open: the accent's mark is drawn under it meanwhile. */
  open?: boolean;
  /** How long that mark is: 55% of the item, at least 10 pixels, unless given (the clock's is its text's). */
  mark?: number;
  /** Where its content's middle is, from its left: its own middle unless given (an item reaching a screen edge). */
  center?: number;
  onPress?: () => void;
  onSecondaryPress?: () => void;
  onMiddlePress?: () => void;
  onWheel?: (event: StageWheelEvent) => void;
  onHover?: (hovered: boolean) => void;
  /** Whether its mark gives under a press: not for what is read rather than pressed, like the clock. */
  gives?: boolean;
  /** Said under the item after the pointer rests on it; only what the item does not already show. */
  tip?: string;
  /** The item's opacity: Omarchy's 0.45 for what is dimmed, 0 for an indicator out of sight. */
  opacity?: number;
  /** Whether it takes the pointer: an indicator out of sight does not. */
  interactive?: boolean;
  /** Whether it glides to a new place rather than jumping there: an indicator its neighbours make room for. */
  glides?: boolean;
  children: ReactNode;
}

/**
 * One thing on the bar, as Omarchy's WidgetButton: as tall as the bar, with no
 * wash under the pointer. A press of any button shrinks its mark to 0.9 and
 * lets it back, never the item itself, so its neighbours and its target hold
 * still; an open panel draws the accent's short line under it.
 */
export function Item({
  x,
  width,
  open = false,
  mark,
  center,
  onPress,
  onSecondaryPress,
  onMiddlePress,
  onWheel,
  onHover,
  gives = true,
  tip,
  opacity = 1,
  interactive = true,
  glides = false,
  children,
}: ItemProps) {
  const look = useLook();
  const { height } = useContext(BarContext);
  const askTip = useContext(TipContext);
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState<number | null>(null);
  // A press puts the tooltip away until the pointer comes back.
  const [pressedSince, setPressedSince] = useState(false);
  const owner = useRef({}).current;
  const middle = center ?? width / 2;
  const line = mark ?? Math.max(look.px(10), Math.round(width * 0.55));

  // A finger does not hover, and an open panel already says more than a tooltip.
  const tipped = hovered && interactive && !open && !pressedSince && !look.touch && tip !== undefined;
  useEffect(() => {
    askTip(owner, tipped ? { text: tip, x: x + middle } : null);
  }, [tipped, tip, x, middle]);
  useEffect(() => () => askTip(owner, null), []);

  const inside = (event: StagePointerEvent) =>
    event.localX >= 0 && event.localY >= 0 && event.localX <= width && event.localY <= height;
  const pressed = held !== null && gives;

  return (
    <Group x={x} width={width} height={height} opacity={opacity} transition={{ opacity: look.motion.dim, x: glides ? look.motion.layout : look.motion.instant }}>
      <SlotContext.Provider value={middle}>
        <Group
          width={width}
          height={height}
          originX={middle / width}
          transform={scale(pressed ? 0.9 : 1)}
          transition={{ transform: look.motion.press }}
        >
          {children}
        </Group>
      </SlotContext.Provider>
      <Rect
        x={Math.floor(middle - line / 2)}
        y={height - look.px(2) - look.px(2)}
        width={line}
        height={look.px(2)}
        radius={look.px(1)}
        fill={look.color.accent}
        opacity={open ? 0.9 : 0}
        interactive={false}
        transition={{ opacity: look.motion.mark, fill: look.motion.theme, x: look.motion.layout, width: look.motion.layout }}
      />
      {interactive && (
        <Group
          width={width}
          height={height}
          cursor="pointer"
          onPointerEnter={() => {
            setHovered(true);
            onHover?.(true);
          }}
          onPointerLeave={() => {
            setHovered(false);
            setPressedSince(false);
            onHover?.(false);
          }}
          onPointerDown={(event) => {
            const button = event.button ?? leftButton;
            if (button !== leftButton && button !== rightButton && button !== middleButton) return;
            setHeld(button);
            setPressedSince(true);
          }}
          onPointerUp={(event) => {
            const button = held;
            setHeld(null);
            if (button === null || !inside(event)) return;
            if (button === leftButton) onPress?.();
            else if (button === rightButton) onSecondaryPress?.();
            else onMiddlePress?.();
          }}
          onWheel={onWheel}
        />
      )}
    </Group>
  );
}

/**
 * The tooltip the bar shows, and the screen's width it is kept inside, for BarTips: the bar publishes it, and the
 * tooltip is drawn by a surface of its own mounted over the notifications, which would otherwise cover it.
 */
let shownTip: { tip: Tip; screen: number } | null = null;
const tipListeners = new Set<() => void>();
function publishTip(next: { tip: Tip; screen: number } | null): void {
  if (next === shownTip || (next && shownTip && next.tip === shownTip.tip && next.screen === shownTip.screen)) return;
  shownTip = next;
  for (const listener of tipListeners) listener();
}
const subscribeTip = (listener: () => void) => {
  tipListeners.add(listener);
  return () => tipListeners.delete(listener);
};

/** The bar's tooltip, over everything the shell floats (omarchy.tsx mounts it after the notifications). */
export function BarTips() {
  const shown = useSyncExternalStore(subscribeTip, () => shownTip);
  return <Screen>{shown && <BarTip key={shown.tip.text + shown.tip.x} tip={shown.tip} screen={shown.screen} />}</Screen>;
}

/** The tooltip under a bar item: 6 pixels below it, kept inside the screen. */
function BarTip({ tip, screen }: { tip: Tip; screen: number }) {
  const look = useLook();
  const { size } = look;
  const width = Math.ceil(textWidth(tip.text, look.type.body)) + 2 * size.tooltipPadX;
  // Kept off the screen's sides by the edge margin of every card that hangs from an edge, its line on a window's border.
  const x = Math.round(Math.min(Math.max(tip.x - width / 2, size.edgeMargin), screen - width - size.edgeMargin));
  return (
    <Card
      variant="tooltip"
      x={x}
      y={look.barHeight + size.tooltipGap}
      width={width}
      interactive={false}
      // The first fades in; the next, following at once as the pointer slides along the bar, is just there.
      initial={tip.warm ? undefined : { opacity: 0 }}
      exit={{ opacity: 0, transition: look.motion.tipOut }}
      transition={{ default: look.motion.quick, opacity: look.motion.tipIn }}
    >
      <Label>{tip.text}</Label>
    </Card>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Omarchy's clock formats, in the order a right click walks them (panels/clock/Model.js). */
const clockFormats = [
  "dddd HH:mm",
  "dddd h:mm AP",
  "dddd HH:mm:ss",
  "dddd h:mm:ss AP",
  "HH:mm",
  "h:mm AP",
  "ddd d MMM HH:mm",
  "ddd d MMM h:mm AP",
  "d MMMM 'W'ww yyyy",
  "yyyy-MM-dd HH:mm",
] as const;
type ClockFormat = (typeof clockFormats)[number];

const clockTokens = /'[^']*'|dddd|ddd|dd|d|MMMM|MMM|MM|yyyy|HH|h|mm|ss|AP|ww/g;

/** TIME in FORMAT, as Qt formats it for the tokens Omarchy's formats use. */
function clockText(time: Date, format: string): string {
  const hours = time.getHours();
  const weekday = weekdayNames[weekdayIndex(time)]!;
  const month = monthNames[time.getMonth()]!;
  const values: Record<string, string> = {
    dddd: weekday,
    ddd: weekday.slice(0, 3),
    dd: pad(time.getDate()),
    d: String(time.getDate()),
    MMMM: month,
    MMM: month.slice(0, 3),
    MM: pad(time.getMonth() + 1),
    yyyy: String(time.getFullYear()),
    HH: pad(hours),
    h: String(hours % 12 || 12),
    mm: pad(time.getMinutes()),
    ss: pad(time.getSeconds()),
    AP: hours < 12 ? "AM" : "PM",
    ww: pad(isoWeek(time)),
  };
  return format.replace(clockTokens, (token) => (token.startsWith("'") ? token.slice(1, -1) : values[token]!));
}

/** The most characters FORMAT takes on any day: what the clock's room is measured by, so it does not shift with the weekday. */
function clockRoom(format: string): number {
  const longest: Record<string, number> = { dddd: 9, MMMM: 9, d: 2, h: 2 };
  return format.replace(clockTokens, (token) => (token.startsWith("'") ? token.slice(1, -1) : "#".repeat(longest[token] ?? token.length)))
    .length;
}

/** The time, to the second while SECONDS, else to the minute: read again just after each one turns. */
function useClock(seconds: boolean): Date {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const step = seconds ? 1000 : 60_000;
    const tick = () => {
      setTime(new Date());
      timer = setTimeout(tick, step - (Date.now() % step) + 20);
    };
    tick();
    return () => clearTimeout(timer);
  }, [seconds]);
  return time;
}

/** The clock's text: the one thing on the bar that changes by itself, so it renders alone. */
const ClockText = memo(function ClockText({ format }: { format: string }) {
  const look = useLook();
  const time = useClock(/s/.test(format.replace(/'[^']*'/g, "")));
  return <BarLabel color={look.color.text}>{clockText(time, format)}</BarLabel>;
});

interface WorkspaceProps {
  x: number;
  width: number;
  workspace: WorkspaceInfo;
  /** Its layout's mark, in place of its number: the workspace with the keyboard, as Omarchy marks the one in view. */
  layout: boolean;
  go: (number: number) => void;
  cycleLayout: () => void;
  onWheel: (event: StageWheelEvent) => void;
}

/**
 * A workspace, as Omarchy's: its number, "0" for the tenth, in the text color,
 * at half strength while it is empty. The one in view shows its layout's mark
 * instead, and a press on it changes the layout.
 */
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

interface StatusProps {
  x: number;
  width: number;
  /** Where its content's middle is: the last item reaches the screen's edge, its icon does not. */
  center?: number;
}

/** Opens the popup ID under the item at X, or closes it; and whether it is the open one. */
function usePopup(id: PopupId, { x, width, center }: StatusProps): { open: boolean; toggle: () => void } {
  const { toggle } = useSession();
  return {
    open: useSurfaceIs((surface) => surface?.kind === "popup" && surface.id === id),
    toggle: () => toggle({ kind: "popup", id, anchor: Math.round(x + (center ?? width / 2)) }),
  };
}

/** Keeps the audio popup's devices read while the pointer is on its item, so the popup opens whole. */
function GraphProbe() {
  useAudioGraph();
  return null;
}

/** The output's glyph, as Omarchy's audio panel picks it: headphones, or a speaker as loud as it is. */
function speakerGlyph(volume: number, muted: boolean, device: string): GlyphName {
  if (/head(phone|set)|earbud|airpod|\bbuds\b/i.test(device)) return "headphones";
  if (muted || volume <= 0) return "speakerMuted";
  return volume >= 0.67 ? "speakerHigh" : volume >= 0.34 ? "speakerMedium" : "speakerLow";
}

/**
 * The default output's volume: scrolled over it changes, shown by the OSD, and
 * a right click mutes the output and the input together, as Omarchy's does.
 * Scrolling leaves a muted output muted; only the volume keys and the mute
 * button unmute. It is never dimmed: the speaker's own glyph says muted.
 */
/**
 * The output's volume as the bar shows it: the one every surface reads (system/levels.ts), so the bar, the audio
 * panel, the control centre and the OSD never disagree. Chosen once: `fixtures` never changes while running.
 */
const useBarVolume: () => ReturnType<typeof useOutputVolume> = fixtures ? useOutputVolume : () => useKept("volume", useOutputVolume());

const AudioItem = memo(function AudioItem(place: StatusProps) {
  const volume = useBarVolume();
  const popup = usePopup("audio", place);
  const [near, setNear] = useState(false);
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      onSecondaryPress={() => {
        if (!volume) return;
        setOutputMuted(!volume.muted, volume.muted);
        void run("wpctl", ["set-mute", "@DEFAULT_AUDIO_SOURCE@", volume.muted ? "0" : "1"]);
      }}
      onWheel={(event) => {
        if (!volume) return;
        setOutputVolume(Math.round((volume.volume + (event.delta < 0 ? 0.05 : -0.05)) * 20) / 20, false);
        flashLevel("volume");
      }}
      onHover={setNear}
      tip={!volume ? "No sound output" : volume.muted ? "Muted" : `Volume ${Math.round(volume.volume * 100)}%`}
    >
      <BarIcon icon={volume ? speakerGlyph(volume.volume, volume.muted, volume.device) : "speakerMuted"} />
      {near && <GraphProbe />}
    </Item>
  );
});

const wifiGlyphs: readonly GlyphName[] = ["wifi0", "wifi1", "wifi2", "wifi3", "wifi4"];

/**
 * What the machine is connected by, as Omarchy's network item: the wire, or
 * Wi-Fi with its signal; in the bar's red, with a word on why, where the link
 * is up and the internet is not all there.
 */
const NetworkItem = memo(function NetworkItem(place: StatusProps) {
  const look = useLook();
  const network = useNetwork();
  const popup = usePopup("network", place);
  const link = network.links[0];
  const restricted = link !== undefined && (network.connectivity === "portal" || network.connectivity === "limited");
  const icon: GlyphName = !link
    ? "wifiDisconnected"
    : link.kind === "ethernet"
      ? restricted
        ? "ethernetLimited"
        : "ethernet"
      : restricted
        ? "wifiLimited"
        : wifiGlyphs[network.wifi?.level ?? 0]!;
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={network.connectivity === "portal" ? "Sign in to this network" : restricted ? "Limited internet access" : link ? link.name : "Not connected"}
    >
      <BarIcon icon={icon} color={restricted ? look.color.barActive : undefined} />
    </Item>
  );
});

/** Bluetooth, on machines that have it: off, on, or connected to something. A right click turns it on or off. */
const BluetoothItem = memo(function BluetoothItem(place: StatusProps) {
  const bluetooth = useBluetooth();
  const popup = usePopup("bluetooth", place);
  const connected = bluetooth.devices.filter((device) => device.connected);
  const on = bluetooth.status === "on";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      onSecondaryPress={() => void setBluetoothPower(!on)}
      tip={
        connected.length > 0
          ? connected.map((device) => (device.battery === null ? device.name : `${device.name} ${device.battery}%`)).join(" · ")
          : on
            ? "Bluetooth on"
            : "Bluetooth off"
      }
    >
      <BarIcon icon={!on ? "bluetoothOff" : connected.length > 0 ? "bluetoothConnected" : "bluetooth"} />
    </Item>
  );
});

/**
 * The devices attached to this session from elsewhere: the kind that drives it,
 * and how many when more than one, under a small accent mark: someone being
 * attached is a state to notice. Dim while nobody is attached, where it is the
 * way to learn how to attach.
 */
const RemoteItem = memo(function RemoteItem(place: StatusProps) {
  const look = useLook();
  const remote = useRemote();
  const popup = usePopup("remote", place);
  const attached = remote.viewers > 0;
  const { height } = useContext(BarContext);
  const dot = look.px(4);
  const middle = place.center ?? place.width / 2;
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
          x={Math.round(middle + look.size.barIcon / 2 - dot / 2)}
          y={Math.round(height / 2 - look.size.barIcon / 2 - dot / 2)}
          width={dot}
          height={dot}
          fill={look.color.accent}
          interactive={false}
          transition={{ fill: look.motion.theme }}
        />
      )}
      {remote.viewers > 1 && (
        <BarLabel size={10} weight={700} left={Math.round(middle + look.size.barIcon / 2 + look.px(2))}>
          {String(remote.viewers)}
        </BarLabel>
      )}
    </Item>
  );
});

/** The percent, in Omarchy's 13 pixels, 6 pixels from the icon. */
const percentSize = 13;

function percentWidth(look: Look): number {
  return look.px(6) + Math.ceil(textWidth("100%", look.px(percentSize)));
}

/**
 * The battery's charge, on machines that have one: its glyph in ten steps, as
 * Omarchy's, and its percent where a right click asked for it. A press opens
 * the power panel.
 */
const BatteryItem = memo(function BatteryItem({ showPercent, onTogglePercent, ...place }: StatusProps & { showPercent: boolean; onTogglePercent: () => void }) {
  const look = useLook();
  const battery = useKept("battery", useBattery());
  const popup = usePopup("power", place);
  const { height, scale } = useContext(BarContext);
  if (!battery) return null;
  const { percent, pluggedIn } = battery;
  const step = Math.max(0, Math.min(9, Math.floor(percent / 10)));
  const character = (pluggedIn ? chargingGlyphs : batteryGlyphs)[step]!;
  const middle = place.center ?? place.width / 2;
  // With its percent the two are centered as one, the icon in its slot's width.
  const iconCenter = showPercent ? Math.round(middle - percentWidth(look) / 2) : middle;
  const fit = fitGlyph(character, look.size.barIcon, iconCenter, height, scale);
  const label = `${percent}%`;
  const size = look.px(percentSize);
  return (
    <Item {...place} open={popup.open} onPress={popup.toggle} onSecondaryPress={onTogglePercent} tip={batteryTip(battery)}>
      <Text font={look.font} size={fit.size} x={fit.x} y={fit.y} color={look.color.text} maxLines={1} interactive={false}>
        {character}
      </Text>
      {showPercent && (
        <BarLabel size={percentSize} left={Math.round(iconCenter + look.size.barIconCanvas / 2 + look.px(6) + textWidth("100%", size) - textWidth(label, size))}>
          {label}
        </BarLabel>
      )}
    </Item>
  );
});

/** What the battery's item tells under the pointer, as every status item tells its state: the charge, and the time. */
function batteryTip({ percent, charging, pluggedIn, full, minutes }: BatteryInfo): string {
  const time = minutes === null ? null : minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  if (charging) return time ? `${percent}% · ${time} to full` : `${percent}% · Charging`;
  if (pluggedIn) return full || percent >= 99 ? `${percent}% · Fully charged` : `${percent}% · Plugged in`;
  return time ? `${percent}% · ${time} left` : `${percent}%`;
}

/**
 * Omarchy's low-battery warning: once the battery is at or under 10% and
 * running down, a notification says so, once, until it has been charged.
 */
function LowBattery() {
  const session = useSession();
  const battery = useKept("battery", useBattery());
  const store = ((globalThis as { omarchyLowBattery?: { warned: boolean } }).omarchyLowBattery ??= { warned: false });
  useEffect(() => {
    if (!battery) return;
    if (battery.pluggedIn || battery.charging) {
      if (battery.percent > 10) store.warned = false;
      return;
    }
    if (battery.percent > 10 || store.warned) return;
    store.warned = true;
    session.notify({ icon: "lightning", title: "Time to recharge!", body: `Battery is down to ${battery.percent}%` });
  }, [battery?.percent, battery?.pluggedIn, battery?.charging]);
  return null;
}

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

/** The control center's own item: what Super+N opens. */
const CenterItem = memo(function CenterItem(place: StatusProps) {
  const { toggle } = useSession();
  const open = useSurfaceIs((surface) => surface?.kind === "center");
  return (
    <Item {...place} open={open} onPress={() => toggle({ kind: "center" })} tip="Control center · Super+N">
      <BarIcon icon="tune" />
    </Item>
  );
});

/** One of the indicators: on, or off and shown only while the pointer is on the group. */
interface Indicator {
  id: string;
  icon: GlyphName;
  active: boolean;
  /** Whether it shows among the off ones a hover brings out; not one that is only ever turned off here. */
  reveal: boolean;
  tip: string;
  onPress: () => void;
}

/** How long the off indicators stay out after the pointer leaves, so crossing between them does not flicker them. */
const revealHold = 120;

/**
 * Omarchy's indicators (widgets/Indicators.qml), left of the clock: a state
 * that is on shows as its glyph, and the ones that are off come out at 45%
 * while the pointer is on the group, to be turned on from here. Each keeps a
 * slot whether seen or not, the ones on nearest the clock, so nothing on the
 * bar moves as they come and go. The slots are the status icons' (barSlot),
 * and the last stands from the clock's text as they stand from each other:
 * one rhythm of ink and space across the bar, however long the day's name.
 */
function Indicators({ clock, list }: { clock: { left: number; width: number; format: string }; list: readonly Indicator[] }) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const [revealed, setRevealed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const slot = look.size.barIndicatorSlot;
  const time = useClock(/s/.test(clock.format.replace(/'[^']*'/g, "")));
  // Where the clock's text starts (BarLabel centres it in the clock's room), less the space an icon's ink keeps in
  // its slot: the last indicator's ink then ends an icon's gap (slot less ink) short of the text.
  const textLeft = clock.left + Math.round((clock.width / 2 - textWidth(clockText(time, clock.format), look.type.body) / 2) * scale) / scale;
  const right = Math.round(textLeft - (slot - look.size.barIcon) / 2);
  const order = [...list.filter((each) => !each.active), ...list.filter((each) => each.active)];
  const left = right - order.length * slot;
  const hover = (over: boolean) => {
    clearTimeout(timer.current);
    if (over) setRevealed(true);
    else timer.current = setTimeout(() => setRevealed(false), revealHold);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <Group x={left} width={order.length * slot} height={height} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)} />
      {order.map((each, index) => {
        const seen = each.active || (each.reveal && revealed);
        return (
          <Item
            key={each.id}
            x={left + index * slot}
            width={slot}
            opacity={each.active ? 1 : seen ? 0.45 : 0}
            interactive={seen}
            // One turned on or off takes its place among the others, and they make room for it, gliding.
            glides
            onPress={each.onPress}
            onHover={hover}
            tip={each.tip}
          >
            <BarIcon icon={each.icon} />
          </Item>
        );
      })}
    </>
  );
}

type StatusId = "activity" | "remote" | "center" | "bluetooth" | "audio" | "network" | "battery";

/**
 * The status items in the order they stand, each with how much it is needed
 * when room runs out (0 goes first): proscenium's own, then Omarchy's in its
 * order, bluetooth, audio, network and the battery at the end.
 */
const statusOrder: readonly { id: StatusId; priority: number }[] = [
  { id: "activity", priority: 0 },
  { id: "remote", priority: 3 },
  { id: "center", priority: 6 },
  { id: "bluetooth", priority: 1 },
  { id: "audio", priority: 4 },
  { id: "network", priority: 2 },
  { id: "battery", priority: 5 },
];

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

// Whether the bar is hidden (Super+Shift+Space); kept on the process, so a reload of the world keeps it.
const hiding = ((globalThis as { omarchyBarHidden?: { hidden: boolean; listeners: Set<() => void> } }).omarchyBarHidden ??= {
  hidden: false,
  listeners: new Set(),
});

/** Hides the bar, and the room kept for it, or brings it back: Omarchy's Super+Shift+Space. */
export function toggleBar(): void {
  hiding.hidden = !hiding.hidden;
  for (const listener of hiding.listeners) listener();
}

function useBarHidden(): boolean {
  return useSyncExternalStore(
    (listener) => {
      hiding.listeners.add(listener);
      return () => void hiding.listeners.delete(listener);
    },
    () => hiding.hidden,
  );
}

/** A wheel's notch, in the units its events count: a touchpad's smaller deltas add up to one. */
const notch = 15;

export function Bar() {
  const look = useLook();
  const session = useSession();
  const workspaces = useWorkspaces();
  const remote = useRemote();
  const timer = useTimer();
  const { recording } = useCapture();
  const hidden = useBarHidden();
  // Stay Awake means something only where the compositor keeps the idle time.
  const awake = useStayAwake();
  const idles = useFeature("idle");
  const hasBattery = useKept("battery", useBattery()) !== null;
  const bluetooth = useBluetooth();
  // The session's choice of backdrop, made with a double click, holds until config.ts names another.
  const [backdrop, setBackdrop] = usePersistentState<Backdrop>(backdropKey, config.barBackground);
  const [format, setFormat] = usePersistentState<string>("omarchy.bar.clockFormat", clockFormats[0]);
  const [showPercent, setShowPercent] = usePersistentState("omarchy.bar.batteryPercent", false);
  const [tip, askTip] = useTips();
  // Whether this session can be attached to at all; fixed for the compositor's life.
  const attachable = useMemo(() => remoteAccess() !== null, []);
  const wheel = useRef(0);

  const { output, theme, night, setNight, quiet, setQuiet } = session;
  // What of the open surface the bar shows: drawn again only when that changes, not with every overlay that opens.
  const opened = useSurfaceIs((surface) => (surface?.kind === "popup" ? (surface.id === "clock" ? "clock" : "popup") : null));
  const { space, size } = look;
  const height = look.barHeight;
  const screen = output.width;
  const { barSlot: slot, barEdge: edge, barWorkspace: cell } = size;
  const cellGap = look.px(1);
  const character = look.type.body * advance;
  // Omarchy pads the clock's text by 8.75 a side.
  const clockWidth = (each: string) => Math.ceil(clockRoom(each) * character) + 2 * Math.round(look.px(8.75 * 4) / 4);

  const indicators: Indicator[] = [
    {
      id: "recording",
      icon: "recordScreen",
      // While a recording runs its chip by the clock says so, and stops it.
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
    // Omarchy's mug; its tip there says "Allow Idle Lock & Screensaver", and there is no screensaver here.
    ...(idles
      ? [{ id: "awake", icon: "stayAwake", active: awake, reveal: true, tip: awake ? "Allow Idle Lock" : "Stay Awake", onPress: toggleStayAwake } as const]
      : []),
  ];
  const indicatorsWidth = indicators.length * size.barIndicatorSlot;

  const status = statusOrder
    .filter(({ id }) =>
      id === "battery"
        ? hasBattery
        : id === "remote"
          ? attachable || remote.viewers > 0
          : id === "bluetooth"
            ? bluetooth.status === "on" || bluetooth.status === "off"
            : true,
    )
    .map((each) => ({ ...each, width: each.id === "battery" && showPercent ? slot + percentWidth(look) : slot }));
  // What gives way first has the lowest priority: empty workspaces from the highest number down, then the status
  // items, then workspaces with windows; the one in view stays.
  const numbers = workspaces.list.map((workspace) => ({
    workspace,
    width: cell + cellGap,
    priority: workspace.active ? 3000 : (workspace.windows > 0 ? 2000 : 0) - workspace.number,
  }));
  const ranked = status.map((each) => ({ ...each, priority: 1000 + each.priority }));
  const needs = (list: readonly { width: number }[]) => list.reduce((sum, each) => sum + each.width, 0);
  // The mark, the canvas's glyph after the numbers, and the room the numbers' row ends with.
  const trailing = look.px(2);
  const leftFixed = edge + slot + slot + trailing;
  // What is under way (a recording, a timer) stands right of the clock as a chip, and takes room of its own
  // there; the indicators stand left of it. The status items give way to them as they do to each other.
  const chipWidths = [...(recording ? [recordingChipWidth(look)] : []), ...(timer ? [timerChipWidth(look, timer)] : [])];
  const chips = chipWidths.length > 0 ? space.sm + needs(chipWidths.map((width) => ({ width }))) + (chipWidths.length - 1) * space.md : 0;

  // The clock keeps its format, and the middle, only where everything fits beside it; else the time alone.
  const roomy =
    (screen - clockWidth(format)) / 2 - space.md - indicatorsWidth >= Math.max(leftFixed + needs(numbers), edge + needs(status) + chips);
  const shownFormat = roomy ? format : "HH:mm";
  const clock = clockWidth(shownFormat);
  const kept = new Set<object>(fit([...numbers, ...ranked], screen - clock - indicatorsWidth - chips - 2 * space.md - leftFixed - edge));
  const shownNumbers = numbers.filter((each) => kept.has(each));
  const shownStatus = ranked.filter((each) => kept.has(each));

  const numbersLeft = edge + slot;
  const canvasLeft = numbersLeft + needs(shownNumbers) - cellGap + trailing;
  const leftEnd = canvasLeft + slot;
  // What is sent to the canvas flies to its button.
  canvasButton.x = canvasLeft + slot / 2;
  canvasButton.y = height / 2;
  let statusLeft = screen - edge - needs(shownStatus);
  // Where each panel's item is, for Tab and the keys that open panels (popups/parts.tsx).
  const panelOf: Partial<Record<StatusId, PopupId>> = { remote: "remote", bluetooth: "bluetooth", audio: "audio", network: "network", battery: "power" };
  panelAnchors.clear();
  shownStatus.reduce((left, { id, width }) => {
    const panel = panelOf[id];
    if (panel) panelAnchors.set(panel, Math.round(left + width / 2));
    return left + width;
  }, statusLeft);
  // In the middle, unless a side needs the room.
  const clockLeft = Math.round(
    Math.max(Math.min((screen - clock) / 2, statusLeft - space.md - chips - clock), leftEnd + indicatorsWidth + space.md),
  );

  panelAnchors.set("clock", Math.round(clockLeft + clock / 2));

  const barMetrics = useMemo(() => ({ height, scale: output.scale }), [height, output.scale]);
  const popupOpen = opened === "popup" || opened === "clock";
  const clockOpen = opened === "clock";

  /** Scrolled over the workspaces: one workspace a notch, held at either end rather than wrapping round, as Omarchy's. */
  function scrollWorkspaces(event: StageWheelEvent) {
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
  }

  function pressEmpty(event: StagePointerEvent) {
    if ((event.button ?? leftButton) !== leftButton) return;
    // A double click on empty bar steps what is behind it, as on Omarchy's; a single one puts a popup away.
    if ((event.clickCount ?? 1) >= 2) setBackdrop(backdrops[(backdrops.indexOf(backdrop) + 1) % backdrops.length]!);
    else if (popupOpen) session.close();
  }

  const away = workspaces.fullscreen || hidden;
  const shade = backdrop === "solid" ? 1 : backdrop === "glass" ? glassTint : 0;

  return (
    <>
      <Reserve top={hidden ? 0 : height} />
      <LowBattery />
      <Screen>
        <Group
          width={screen}
          height={height}
          y={away ? -height : 0}
          onPointerEnter={() => {
            setPointerOnBar(true);
            prebuildPanels();
          }}
          onPointerLeave={() => setPointerOnBar(false)}
          // It leaves as every card does (popupOut) and comes back as one comes (popupIn).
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
                <MenuItem width={edge + slot} center={edge + slot / 2} onSecondaryPress={() => openTerminal(theme)} />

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

                {shownStatus.map(({ id, width }, index) => {
                  const last = index === shownStatus.length - 1;
                  // The last item reaches the screen's edge, so a press there finds it; its icon stays in its slot.
                  const place = { x: statusLeft, width: width + (last ? edge : 0), center: width / 2 };
                  statusLeft += width;
                  if (id === "battery")
                    return (
                      <BatteryItem key="battery" {...place} showPercent={showPercent} onTogglePercent={() => setShowPercent(!showPercent)} />
                    );
                  return statusItems[id](place);
                })}
              </Group>
            </BarContext.Provider>
          </TipContext.Provider>
          {/* What is under way stands by the clock, out of the ink's shadow: a chip has a face of its own. */}
          <Box x={clockLeft + clock + space.sm} height={height} flexDirection="row" alignItems="center" gap={space.md}>
            <RecordingChip />
            <TimerChip />
          </Box>
        </Group>
        <TipPublisher shown={tip && !popupOpen && !away ? { tip, screen } : null} />
      </Screen>
    </>
  );
}

/** The Omarchy mark at the bar's start, which opens the menu: drawn again only as the menu opens and closes. */
function MenuItem({ width, center, onSecondaryPress }: { width: number; center: number; onSecondaryPress: () => void }) {
  const { toggle } = useSession();
  const open = useSurfaceIs((surface) => surface?.kind === "menu");
  return (
    <Item x={0} width={width} center={center} open={open} onPress={() => toggle({ kind: "menu" })} onSecondaryPress={onSecondaryPress}>
      <BarIcon icon="omarchy" />
    </Item>
  );
}

/** Hands the bar's tooltip to BarTips; takes it back when the bar goes. */
function TipPublisher({ shown }: { shown: { tip: Tip; screen: number } | null }) {
  useEffect(() => publishTip(shown), [shown?.tip, shown?.screen]);
  useEffect(() => () => publishTip(null), []);
  return null;
}

const statusItems: Record<Exclude<StatusId, "battery">, (place: StatusProps) => ReactNode> = {
  activity: (place) => <ActivityItem key="activity" {...place} />,
  remote: (place) => <RemoteItem key="remote" {...place} />,
  center: (place) => <CenterItem key="center" {...place} />,
  bluetooth: (place) => <BluetoothItem key="bluetooth" {...place} />,
  audio: (place) => <AudioItem key="audio" {...place} />,
  network: (place) => <NetworkItem key="network" {...place} />,
};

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
