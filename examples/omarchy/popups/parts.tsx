/**
 * What the bar's panels are made of, after Omarchy's Ui/: the header with its
 * big icon, title, status line and switch; sections under a hairline with a
 * small-caps title; rows a single cursor walks, which the pointer and the keys
 * move alike, so only one thing is ever lit; lists that scroll past a height;
 * the small icon buttons at a row's end; label and value pairs. Popups.tsx
 * puts them in the card that drops from the bar.
 */

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, Rect, scale, Text, translate, tween, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable, ScrollView, type ScrollViewHandle } from "proscenium/ui";
import { config } from "../config.js";
import type { PopupId } from "../session.js";
import { alpha, easeOut, mix, useLook, type Look } from "../style.js";
import { advance, inkShift } from "../system/glyphs.js";
import { glyph, Icon, Label, Slider, type GlyphName, type TextRole } from "../ui.js";

/** Between the bar and a panel, and between a panel and the screen's sides: the outer gap. */
export function panelGap(look: Look): number {
  return look.px(config.gapsOut);
}

/** The bar's tooltips keep this far from the bar and the screen's sides. */
export function popupInset(look: Look): number {
  return 2 * look.px(config.gapsOut);
}
/** Screens narrower than this (a phone) give a panel their whole width. */
export const narrowScreen = 520;

/** A panel switching to its neighbour: the card glides to the new one's place and size (Omarchy's 220 ms morph). */
export const morphMotion = tween(0.22, easeOut);
/** The new panel's content fading in over the morph, done well before the card lands (Omarchy's opacity = morph × 1.6). */
export const contentFade = tween(0.14, easeOut);

/** Where each bar item that opens a panel is, by the middle of the item: written by the bar, read for Tab and the panel keys. */
export const panelAnchors = new Map<PopupId, number>();

/** The section of the bar a panel's item sits in: Tab walks a section, and a panel switches by morphing only within one. */
export function panelSection(id: PopupId): "center" | "right" {
  return id === "clock" ? "center" : "right";
}

/** The panels of ID's section, left to right, as the bar shows them now. */
export function sectionPanels(id: PopupId): PopupId[] {
  return [...panelAnchors.entries()]
    .filter(([other]) => panelSection(other) === panelSection(id))
    .sort((a, b) => a[1] - b[1])
    .map(([other]) => other);
}

/** Glyphs the panels use that the shell's own list (ui.tsx) does not have, as Omarchy's panels draw them. */
export const panelGlyphs = {
  closeCircle: "\u{f0159}",
  eyeOff: "\u{f0209}",
  qrcode: "\u{f0432}",
  speedometer: "\u{f04c5}",
  wifiLimited: "\u{f0929}",
  ethernetLimited: "\u{f0202}",
  wifiDisconnected: "\u{f092e}",
  leaf: "\u{f032a}",
  gauge: "\u{f029a}",
  plug: "\u{f06a5}",
  alert: "\u{f0026}",
  web: "\u{f059f}",
  batteryFull: "\u{f0079}",
  batteryFullCharging: "\u{f0085}",
} as const;

/** A glyph by name: the shell's own, or one of the panels'. */
export type PanelGlyph = GlyphName | keyof typeof panelGlyphs;

/** Battery glyphs by tenths, as Omarchy's power panel and bar show them: plain, and charging. */
export const batteryGlyphs = [0xf007a, 0xf007b, 0xf007c, 0xf007d, 0xf007e, 0xf007f, 0xf0080, 0xf0081, 0xf0082, 0xf0079].map((code) => String.fromCodePoint(code));
export const chargingGlyphs = [0xf089c, 0xf0086, 0xf0087, 0xf0088, 0xf089d, 0xf0089, 0xf089e, 0xf008a, 0xf008b, 0xf0085].map((code) => String.fromCodePoint(code));

interface PanelIconProps {
  icon: PanelGlyph | { char: string };
  /** Pixels at font size 12: 14 unless given. */
  size?: number;
  color?: string;
  opacity?: number;
  marginLeft?: number;
}

/** One icon, centered on its ink as the shell's Icon is, from either glyph list or given as a character. */
export function PanelIcon({ icon, size = 14, color, opacity, marginLeft }: PanelIconProps) {
  const look = useLook();
  const device = useOutputs()[0]?.scale ?? 1;
  const pixels = look.px(size);
  const char = typeof icon === "object" ? icon.char : icon in panelGlyphs ? panelGlyphs[icon as keyof typeof panelGlyphs] : glyph[icon as GlyphName];
  const shift = Math.round(inkShift(char) * pixels * device) / device;
  return (
    <Text
      font={look.font}
      size={pixels}
      width={Math.round(pixels * 1.25)}
      align="center"
      color={color ?? look.color.text}
      opacity={opacity}
      marginLeft={marginLeft}
      maxLines={1}
      transform={translate(shift, 0)}
      transition={{ color: look.motion.theme, opacity: look.motion.control }}
    >
      {char}
    </Text>
  );
}

/** Qt's darker(): the color with its value divided by FACTOR, as Omarchy dims labels (1.4 a section's, 1.5 a hint's). */
export function darker(color: string, factor: number): string {
  return mix(color, "#000000", 1 - 1 / factor);
}

/** Whether the panel is open rather than fading out: a closing panel takes no input. */
export const PanelLive = createContext(true);

/** The glyph of a volume: how loud, or muted. */
export function volumeGlyph(volume: number, muted: boolean): GlyphName {
  if (muted) return "volumeMute";
  return volume > 0.66 ? "volumeHigh" : volume > 0.33 ? "volumeMedium" : "volumeLow";
}

type KeyHandler = (event: StageKeyEvent) => boolean | void;
let popupKeys: KeyHandler | null = null;

/** Keys the open panel answers to: return true for a key taken. */
export function usePopupKeys(handler: KeyHandler): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const own: KeyHandler = (event) => latest.current(event);
    popupKeys = own;
    return () => {
      if (popupKeys === own) popupKeys = null;
    };
  }, []);
}

/** Gives EVENT to the open panel's keys. */
export function popupKey(event: StageKeyEvent): void {
  popupKeys?.(event);
}

/** Something the cursor can rest on. */
export interface CursorTarget {
  key: string;
  /** Targets side by side share a row: Left and Right move between them, Up and Down past them. */
  row?: string;
  /** Return or Space. */
  activate?: () => void;
  /** Left and Right on a level, instead of moving. */
  adjust?: (by: -1 | 1) => void;
  /** Delete or x: forget it. */
  remove?: () => void;
}

export interface PanelCursor {
  /** The target the cursor is on, once a key or the pointer has put it somewhere. */
  at: string | null;
  /** Whether the keys put it there last, rather than the pointer: a switch shows its ring only then. */
  keyboard: boolean;
  /** Puts the cursor on KEY: the pointer entering a row. */
  set: (key: string) => void;
}

/**
 * The panel's one cursor, as Omarchy's panels keep it: the pointer moving onto
 * a row puts it there, and leaving leaves it, so the keys carry on from where
 * the pointer was; the first arrow key only shows it. Up and Down (j, k) walk
 * the rows, Left and Right (h, l) adjust a level or walk a row of buttons,
 * Return and Space press, Delete and x forget. Other keys go to OTHER.
 */
export function usePanelCursor(targets: CursorTarget[], other?: (event: StageKeyEvent) => boolean): PanelCursor {
  const [at, setCursor] = useState<string | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const setAt = (key: string) => {
    setCursor(key);
    setKeyboard(true);
  };
  // Where the cursor was in the list, for when what it was on goes away (a device forgotten, a network out of reach).
  const lastIndex = useRef(0);
  let index = at === null ? -1 : targets.findIndex((target) => target.key === at);
  if (at !== null && index < 0 && targets.length > 0) index = Math.min(lastIndex.current, targets.length - 1);
  if (index >= 0) lastIndex.current = index;
  const current = index >= 0 ? targets[index] : undefined;
  const shown = current?.key ?? null;

  usePopupKeys((event) => {
    if (!event.pressed) return false;
    const key = event.key;
    const vertical = key === "Up" || key === "Down" || key === "k" || key === "j";
    const sideways = key === "Left" || key === "Right" || key === "h" || key === "l";
    if (vertical || sideways) {
      if (targets.length === 0) return true;
      if (!current) {
        setAt(targets[0]!.key);
        return true;
      }
      const forward = key === "Down" || key === "j" || key === "Right" || key === "l";
      if (sideways) {
        if (current.adjust) current.adjust(forward ? 1 : -1);
        else if (current.row !== undefined) {
          const next = targets[index + (forward ? 1 : -1)];
          if (next && next.row === current.row) setAt(next.key);
        }
        return true;
      }
      // Up and Down skip the rest of a row of buttons, landing on the first of the next row.
      let next = index;
      do next += forward ? 1 : -1;
      while (next >= 0 && next < targets.length && current.row !== undefined && targets[next]!.row === current.row);
      if (!forward && next >= 0) {
        const row = targets[next]!.row;
        while (row !== undefined && next > 0 && targets[next - 1]!.row === row) next--;
      }
      if (next >= 0 && next < targets.length) setAt(targets[next]!.key);
      return true;
    }
    if (key === "Return" || key === "KP_Enter" || key === "space") {
      if (!current) return false;
      current.activate?.();
      return true;
    }
    if (key === "Delete" || key === "x") {
      current?.remove?.();
      return Boolean(current?.remove);
    }
    return other?.(event) ?? false;
  });

  return {
    at: shown,
    keyboard,
    set: (key) => {
      setCursor(key);
      setKeyboard(false);
    },
  };
}

/**
 * A panel's switch as a cursor target: the shell's Toggle, ringed while the
 * keys have put the cursor on it (the pointer rings it by itself).
 */
export function PanelSwitch({ value, onChange, cursor, onHover }: { value: boolean; onChange: (value: boolean) => void; cursor: boolean; onHover?: () => void }) {
  const look = useLook();
  const { color } = look;
  const live = useContext(PanelLive);
  const ring = look.px(6);
  const { toggleWidth: width, toggleHeight: height, toggleKnob: knob } = look.size;
  const inset = Math.round((height - knob) / 2);
  const round = look.radius > 0;
  // Drawn here rather than with the shell's Toggle, whose ring and knob are laid out in its flow.
  return (
    <Pressable
      onPress={() => live && onChange(!value)}
      onHoverChange={(hovered) => hovered && live && onHover?.()}
      disabled={!live}
      focusable={false}
      hitSlop={ring}
      style={{
        width,
        height,
        flexShrink: 0,
        radius: round ? height / 2 : 0,
        fill: value ? color.fillSelected : color.fill,
        border: { width: 1, color: value ? alpha(color.text, 0) : color.line },
        transition: { default: look.motion.control },
      }}
    >
      {({ hovered }) => (
        <>
          <Rect
            position="absolute"
            x={-ring}
            y={-ring}
            width={width + 2 * ring}
            height={height + 2 * ring}
            radius={round ? height / 2 + ring : 0}
            fill={alpha(color.text, 0)}
            border={{ width: 1, color: alpha(color.text, hovered || cursor ? 0.25 : 0) }}
            transition={{ default: look.motion.control }}
            interactive={false}
          />
          <Rect
            position="absolute"
            x={value ? width - knob - inset : inset}
            y={inset}
            width={knob}
            height={knob}
            radius={round ? knob / 2 : 0}
            fill={value ? color.text : darker(color.text, 1.25)}
            transition={{ default: look.motion.control }}
            interactive={false}
          />
        </>
      )}
    </Pressable>
  );
}

/**
 * Content that scrolls once it is taller than MAX HEIGHT, and is otherwise
 * just as tall as it is: for a panel that can outgrow the screen (Omarchy caps
 * the audio panel at 560).
 */
export function PanelScroll({ maxHeight, children }: { maxHeight: number; children: ReactNode }) {
  // Measured in the commit that lays it out, so the first frame already has its height.
  const [height, setHeight] = useState(0);
  return (
    <ScrollView height={Math.min(height, maxHeight)} flexShrink={0}>
      <Box flexDirection="column" flexShrink={0} onLayout={(box) => setHeight(box.height)}>
        {children}
      </Box>
    </ScrollView>
  );
}

/** Text whose letters stand LETTERS pixels apart (Omarchy's letter-spacing on its small-caps labels). */
function tracked(text: string, letters: number): string {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<span letter_spacing="${Math.round(letters * 1024)}">${escaped}</span>`;
}

interface CapsProps {
  children: string;
  role?: TextRole;
  color?: string;
  /** Pixels between letters at font size 12. */
  spacing?: number;
  weight?: number;
  opacity?: number;
}

/** A line in capitals, set apart: a header's status, a section's title, the clock's month. */
export function Caps({ children, role = "caption", color, spacing = 0, weight = 700, opacity }: CapsProps) {
  const look = useLook();
  const letters = Math.max(1, Math.round(look.px(spacing)));
  // The spaced text is measured short of how it is drawn, so its width is given: the font's every character is as wide.
  const count = [...children].length;
  const width = spacing > 0 ? Math.ceil(count * (look.type[role] * advance + letters)) : undefined;
  return (
    <Label
      minWidth={width}
      role={role}
      color={color ?? darker(look.color.text, 1.4)}
      weight={weight}
      markup={spacing > 0}
      flexShrink={1}
      opacity={opacity}
      transition={{ color: look.motion.theme, opacity: look.motion.control }}
    >
      {spacing > 0 ? tracked(children.toUpperCase(), letters) : children.toUpperCase()}
    </Label>
  );
}

interface PanelHeaderProps {
  icon: PanelGlyph | { char: string };
  /** Dims the icon: what it stands for is off or muted. */
  iconOff?: boolean;
  iconTone?: string;
  title: string;
  /** The status line under the title, in spaced capitals. */
  status?: string;
  statusTone?: string;
  /** Changes of the status cross-fade, for a status that rotates through phrases. */
  statusKey?: string | number;
  /** At the right: the panel's switch, its buttons, a big number. */
  trailing?: ReactNode;
}

/**
 * A panel's first block, as Omarchy's heroes: a display-size icon in its
 * slot, the title in bold, under it the status in small spaced capitals, and
 * the main switch at the right end.
 */
export function PanelHeader({ icon, iconOff = false, iconTone, title, status, statusTone, statusKey, trailing }: PanelHeaderProps) {
  const look = useLook();
  const { color, size } = look;
  const iconPixels = look.px(24);
  const cell = Math.round(iconPixels * 1.25);
  return (
    <Box flexDirection="row" alignItems="center" flexShrink={0} minHeight={look.px(34)}>
      {/* The icon's ink starts at the left edge, as Omarchy's, and the title stands a slot and a gap after it. */}
      <Box width={size.heroIconSlot} flexShrink={0} height={iconPixels}>
        <PanelIcon icon={icon} size={24} color={iconTone ?? color.text} opacity={iconOff ? 0.5 : 1} marginLeft={Math.round(iconPixels / 2 - cell / 2)} />
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} marginLeft={look.space.xxxl} gap={look.space.xxs}>
        <Label role="title" weight={700} flexShrink={1}>
          {title}
        </Label>
        {status !== undefined && (
          <Box key={statusKey} flexDirection="row" initial={statusKey === undefined ? undefined : { opacity: 0 }} transition={{ opacity: tween(0.2, easeOut) }}>
            <Caps spacing={1.2} color={statusTone}>
              {status}
            </Caps>
          </Box>
        )}
      </Box>
      {trailing !== undefined && (
        <Box flexDirection="row" alignItems="center" gap={look.space.lg} marginLeft={look.space.xxl} flexShrink={0}>
          {trailing}
        </Box>
      )}
    </Box>
  );
}

/** The 1-pixel rule between a panel's sections. */
export function Separator() {
  const look = useLook();
  return <Rect height={1} flexShrink={0} fill={look.color.divider} transition={{ fill: look.motion.theme }} />;
}

/** A section's title in small capitals, with a value (a level's percent) at its right end. */
export function SectionHeader({ title, value, valueOff = false }: { title: string; value?: string; valueOff?: boolean }) {
  const look = useLook();
  return (
    <Box flexDirection="row" alignItems="center" flexShrink={0} paddingTop={Math.ceil(look.type.caption * 0.15)}>
      <Caps>{title}</Caps>
      <Box flexGrow={1} />
      {value !== undefined && (
        <Box marginRight={look.space.md}>
          <Caps opacity={valueOff ? 0.5 : 1}>{value}</Caps>
        </Box>
      )}
    </Box>
  );
}

/** One quiet line saying how things are: "Scanning for devices…". */
export function Note({ children, tone }: { children: string; tone?: string }) {
  const look = useLook();
  return (
    <Label role="small" color={tone ?? darker(look.color.text, 1.5)} flexShrink={1} maxLines={2} width="100%">
      {children}
    </Label>
  );
}

/** Text that breathes while something is under way: "Connecting…". */
export function Pending({ children }: { children: string }) {
  return (
    <Label role="caption" animate={{ opacity: [1, 0.4, 1], duration: 1.2, iterations: Infinity, ease: "ease-in-out" }}>
      {children}
    </Label>
  );
}

/** A row's fill and edge for its state, as Omarchy's CursorSurface paints them. */
function rowPaint(look: Look, { cursor, current, pressed }: { cursor: boolean; current: boolean; pressed: boolean }) {
  const { color } = look;
  return {
    fill: pressed ? color.fillPressed : cursor ? color.fillHover : current ? color.fillSelected : alpha(color.text, 0),
    border: { width: 1, color: cursor ? color.lineHover : alpha(color.text, 0) },
  };
}

interface PanelRowProps {
  icon?: PanelGlyph | { char: string };
  /** The icon's size at font size 12: 14 unless given. */
  iconSize?: number;
  /** The width the icon is centered in, so labels line up down a list. */
  iconSlot?: number;
  iconColor?: string;
  label: string;
  /** Bold: the device in use. */
  strong?: boolean;
  /** A second line under the label, in caption size: "Connecting…", "80%". */
  status?: string;
  statusColor?: string;
  /** The status breathes: something is under way. */
  pending?: boolean;
  /** Pixels tall: the room for two lines when a status may come and go, so rows never jump. */
  height: number;
  /** Inside the row's ends. */
  padX: number;
  gap: number;
  /** At the right end: a lock, a forget button. */
  trailing?: ReactNode;
  /** The cursor is on it. */
  cursor: boolean;
  /** It is the one in use: the selected wash. */
  current?: boolean;
  disabled?: boolean;
  onHover?: () => void;
  onPress?: () => void;
  onSecondaryPress?: () => void;
}

/**
 * A row of a panel's list: an icon in a slot, the label (cut short with an
 * ellipsis when long), an optional status under it, something at the end. Lit
 * by the cursor, washed when in use, darker while held.
 */
export function PanelRow({
  icon,
  iconSize = 14,
  iconSlot,
  iconColor,
  label,
  strong = false,
  status,
  statusColor,
  pending = false,
  height,
  padX,
  gap,
  trailing,
  cursor,
  current = false,
  disabled = false,
  onHover,
  onPress,
  onSecondaryPress,
}: PanelRowProps) {
  const look = useLook();
  const live = useContext(PanelLive);
  const active = live && !disabled && (Boolean(onPress) || Boolean(onSecondaryPress));
  const [held, setHeld] = useState(false);
  return (
    <Box
      height={height}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      gap={gap}
      paddingX={padX}
      radius={look.radius}
      {...rowPaint(look, { cursor, current, pressed: held && active })}
      opacity={disabled ? 0.45 : 1}
      transition={{ default: tween(0.06, "linear"), opacity: look.motion.control }}
    >
      {icon && (
        <Box width={iconSlot} flexShrink={0} alignItems="center">
          <PanelIcon icon={icon} size={iconSize} color={iconColor} />
        </Box>
      )}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} gap={look.px(1)}>
        <Label weight={strong ? 700 : 400} flexShrink={1}>
          {label}
        </Label>
        {status !== undefined &&
          (pending ? (
            <Pending>{status}</Pending>
          ) : (
            <Label role="caption" color={statusColor ?? darker(look.color.text, 1.5)} flexShrink={1}>
              {status}
            </Label>
          ))}
      </Box>
      {/* The row's own presses land here; what is at its end lies above, with presses of its own. */}
      <Group
        position="absolute"
        x={0}
        y={0}
        width="100%"
        height="100%"
        scrollAxis="none"
        cursor={active && onPress ? "pointer" : "default"}
        onPointerEnter={() => live && onHover?.()}
        onPointerDown={(event) => {
          if (!active) return;
          if (event.button === rightButton) onSecondaryPress?.();
          else if ((event.button ?? leftButton) === leftButton && onPress) setHeld(true);
        }}
        onPointerUp={(event) => {
          if (!held) return;
          setHeld(false);
          const box = event.currentTarget.layout;
          if (box && event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height) onPress?.();
        }}
      />
      {trailing}
    </Box>
  );
}

const leftButton = 272;
const rightButton = 273;

interface ActionButtonProps {
  icon: PanelGlyph;
  onPress: () => void;
  /** Red under the pointer: it forgets something. */
  danger?: boolean;
  /** The icon's color at rest. */
  color?: string;
  /** Lit as if under the pointer: the cursor is on it. */
  cursor?: boolean;
  disabled?: boolean;
  onHover?: (hovered: boolean) => void;
  /** Pixels at font size 12: 14 unless given. */
  iconSize?: number;
}

/** A small square icon button at a row's end or in a header (Omarchy's PanelActionButton, 23 pixels). */
export function ActionButton({ icon, onPress, danger = false, color, cursor = false, disabled = false, onHover, iconSize = 14 }: ActionButtonProps) {
  const look = useLook();
  const live = useContext(PanelLive);
  const ink = danger ? look.color.red : look.color.text;
  // Odd, so an icon an odd number of pixels wide has as much room on each side.
  const side = Math.round(Math.max(look.px(22), look.px(iconSize) + 2 * look.space.sm)) | 1;
  return (
    <Pressable
      onPress={live && !disabled ? onPress : undefined}
      onHoverChange={(hovered) => live && onHover?.(hovered)}
      disabled={!live || disabled}
      focusable={false}
      style={({ hovered, pressed }) => ({
        width: side,
        height: side,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        radius: look.radius,
        fill: alpha(ink, pressed ? 0.22 : hovered || cursor ? 0.08 : 0),
        border: { width: 1, color: alpha(ink, hovered || cursor ? 0.25 : 0) },
        transform: scale(pressed ? 0.97 : 1),
        opacity: disabled ? 0.45 : 1,
        cursor: disabled ? "default" : "pointer",
        transition: { default: tween(0.06, "linear"), transform: look.motion.press },
      })}
    >
      {({ hovered }) => <PanelIcon icon={icon} size={iconSize} color={hovered || cursor ? ink : (color ?? ink)} />}
    </Pressable>
  );
}

interface PanelListProps {
  /** What the list holds, in order: each row's key and height (a section's title is an item too). */
  items: { key: string; height: number }[];
  /** Between items. */
  gap: number;
  /** The tallest it grows before it scrolls. */
  maxHeight: number;
  /** Where the panel's cursor is: the list scrolls to keep it in view. */
  cursor: string | null;
  children: ReactNode;
}

/**
 * Items that scroll past MAX HEIGHT, keeping the cursor's row in view as the
 * keys walk it. Its height is the items', so the card grows to it smoothly
 * as rows arrive.
 */
export function PanelList({ items, gap, maxHeight, cursor, children }: PanelListProps) {
  const scroller = useRef<ScrollViewHandle>(null);
  const offset = useRef(0);
  const tops: number[] = [];
  let content = 0;
  for (const item of items) {
    tops.push(content);
    content += item.height + gap;
  }
  content = Math.max(0, content - gap);
  const height = Math.min(content, maxHeight);
  const index = cursor === null ? -1 : items.findIndex((item) => item.key === cursor);
  const scrolls = content > maxHeight;
  useEffect(() => {
    if (index < 0 || !scrolls) return;
    const top = tops[index]!;
    const bottom = top + items[index]!.height;
    if (top < offset.current) scroller.current?.scrollTo(top);
    else if (bottom > offset.current + height) scroller.current?.scrollTo(bottom - height);
  }, [index, content, height]);
  return (
    <ScrollView
      ref={scroller}
      height={height}
      flexShrink={0}
      onScroll={(at) => (offset.current = at)}
      contentStyle={{ flexDirection: "column", gap }}
    >
      {children}
    </ScrollView>
  );
}

/** A label and its value at either end of a line (Omarchy's InfoPair): label at 60%, both in the small size. */
export function InfoPair({ label, value, valueColor, onPress, half = false }: { label: string; value: string; valueColor?: string; onPress?: () => void; half?: boolean }) {
  const look = useLook();
  const live = useContext(PanelLive);
  const text = (
    <Label role="small" color={valueColor} flexShrink={1}>
      {value}
    </Label>
  );
  return (
    // HALF: one of two side by side in a row, each taking half; otherwise a whole line of a column.
    <Box flexDirection="row" alignItems="center" gap={look.space.lg} flexShrink={0} flexGrow={half ? 1 : 0} flexBasis={half ? 0 : "auto"}>
      <Label role="small" opacity={0.6} flexShrink={0}>
        {label}
      </Label>
      <Box flexGrow={1} />
      {onPress ? (
        <Pressable
          onPress={live ? onPress : undefined}
          focusable={false}
          cursor="pointer"
          style={({ hovered }) => ({ flexDirection: "row", flexShrink: 1, opacity: hovered ? 0.75 : 1, transition: { default: look.motion.control } })}
        >
          {text}
        </Pressable>
      ) : (
        text
      )}
    </Box>
  );
}

// What the control center (Center.tsx) shares with the panels.

interface IconButtonProps {
  icon: GlyphName;
  onPress: () => void;
  /** Dims the icon: the thing it stands for is off. */
  off?: boolean;
}

/** A square control holding one icon: a 4% wash with a hairline, as Omarchy's buttons. */
export function IconButton({ icon, onPress, off = false }: IconButtonProps) {
  const look = useLook();
  const { color, size } = look;
  return (
    <Pressable
      onPress={onPress}
      focusable
      style={({ hovered, pressed, focusVisible }) => ({
        width: size.control,
        height: size.control,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        radius: look.radius,
        fill: pressed ? color.fillPressed : hovered || focusVisible ? color.fillHover : color.fill,
        border: { width: 1, color: hovered || focusVisible ? color.lineHover : color.line },
        transform: scale(pressed ? 0.97 : 1),
        transition: { default: look.motion.control, transform: look.motion.press },
      })}
    >
      <Icon icon={icon} tone={off ? "dim" : "text"} />
    </Pressable>
  );
}

interface LevelSliderProps {
  /** 0..1. */
  value: number;
  onChange: (value: number) => void;
  /** Draws the level faint, where it is: it is muted. */
  off?: boolean;
}

/** A level as wide as the room it is given: the shell's slider, reachable with Tab. */
export function LevelSlider({ value, onChange, off = false }: LevelSliderProps) {
  return <Slider value={value} onChange={onChange} off={off} />;
}

interface LevelRowProps {
  icon: GlyphName;
  /** 0..1. */
  value: number;
  muted: boolean;
  onChange: (value: number) => void;
  onMute: (muted: boolean) => void;
}

/**
 * A volume: its mute button, its slider, and its percentage, or "Muted", in a
 * slot as wide as the longer of the two, so the slider keeps its length. Muted,
 * the level stays where it is, faint; setting a level unmutes, as moving
 * GNOME's volume slider does: whoever sets a level means to hear it.
 */
export function LevelRow({ icon, value, muted, onChange, onMute }: LevelRowProps) {
  const look = useLook();
  // Asked once per mute: the level changes many times in a drag, before the unmuting is heard of.
  const unmuting = useRef(false);
  if (!muted) unmuting.current = false;
  const change = (level: number) => {
    if (muted && !unmuting.current) {
      unmuting.current = true;
      onMute(false);
    }
    onChange(level);
  };
  return (
    <Box height={look.size.row} flexShrink={0} flexDirection="row" alignItems="center" gap={look.size.controlGap}>
      <IconButton icon={icon} off={muted} onPress={() => onMute(!muted)} />
      <LevelSlider value={value} onChange={change} off={muted} />
      <Label tone={muted ? "dim" : "bright"} width={Math.ceil("Muted".length * look.type.body * advance) + 1} align="end">
        {muted ? "Muted" : `${Math.round(value * 100)}%`}
      </Label>
    </Box>
  );
}
