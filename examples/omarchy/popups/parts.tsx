/**
 * What the bar's panels are made of, after Omarchy's Ui/: the header with its
 * big icon, title, status line and switch; sections under a hairline with a
 * small-caps title; rows a single cursor walks, which the pointer and the keys
 * move alike, so only one thing is ever lit; lists that scroll past a height;
 * the small icon buttons at a row's end; label and value pairs. Popups.tsx
 * puts them in the card that drops from the bar.
 */

import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, effectShader, Group, Rect, scale, Text, translate, tween, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable, ScrollView, type ScrollViewHandle } from "proscenium/ui";
import { config } from "../config.js";
import type { PopupId } from "../session.js";
import { alpha, contentFade, easeOut, faint, morphMotion, useLook, type Look } from "../style.js";
import { advance, inkShift } from "../system/glyphs.js";
import { batteryGlyphs, chargingGlyphs, glyph, Icon, Label, rowFill, Slider, Toggle, type GlyphName, type TextRole } from "../ui.js";

/** Between the bar and a panel, and between a panel and the screen's sides: the edge margin every card keeps. */
export function panelGap(look: Look): number {
  return look.size.edgeMargin;
}

/** The bar's tooltips keep this far from the bar and the screen's sides. */
export function popupInset(look: Look): number {
  return 2 * look.px(config.gapsOut);
}
/** Screens narrower than this (a phone) give a panel their whole width. */
export const narrowScreen = 520;

/** The morph and the content fade, now in style.ts (also look.motion.morph and look.motion.contentFade). */
export { contentFade, morphMotion };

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

/** How Popups.tsx builds every panel at once, hidden (set while it is mounted). */
export const panelPrebuild: { all: (() => void) | null } = { all: null };

/** Builds every panel now, hidden: the pointer has come to the bar, so one may open next. */
export function prebuildPanels(): void {
  panelPrebuild.all?.();
}

/** Glyphs the panels use, now all in the shell's own list (ui.tsx): kept so older names still resolve. */
export const panelGlyphs = {
  closeCircle: glyph.closeCircle,
  eyeOff: glyph.eyeOff,
  qrcode: glyph.qrcode,
  speedometer: glyph.speedometer,
  wifiLimited: glyph.wifiLimited,
  ethernetLimited: glyph.ethernetLimited,
  wifiDisconnected: glyph.wifiDisconnected,
  leaf: glyph.leaf,
  gauge: glyph.gauge,
  plug: glyph.plug,
  alert: glyph.alert,
  web: glyph.web,
  batteryFull: glyph.batteryFull,
  batteryFullCharging: glyph.batteryFullCharging,
} as const;

/** A glyph by name: the shell's own, or one of the panels'. */
export type PanelGlyph = GlyphName | keyof typeof panelGlyphs;

/** Battery glyphs by tenths, plain and charging: now in ui.tsx. */
export { batteryGlyphs, chargingGlyphs };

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

// The panels' quieter text, as Omarchy's Qt.darker but toward the background (style.ts).
export { darker, faint } from "../style.js";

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
  // Every panel is kept built, hidden; only the open one takes the keys.
  const live = useContext(PanelLive);
  useEffect(() => {
    if (!live) return;
    const own: KeyHandler = (event) => latest.current(event);
    popupKeys = own;
    return () => {
      if (popupKeys === own) popupKeys = null;
    };
  }, [live]);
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
  // A panel kept after it closes opens again with no cursor, as a new one would.
  const live = useContext(PanelLive);
  useEffect(() => {
    if (!live) setCursor(null);
  }, [live]);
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
  const live = useContext(PanelLive);
  return <Toggle value={value} onChange={(next) => live && onChange(next)} ring={cursor} onHover={() => live && onHover?.()} />;
}

/**
 * Content that scrolls once it is taller than MAX HEIGHT, and is otherwise
 * just as tall as it is: for a panel that can outgrow the screen (Omarchy caps
 * the audio panel at 560).
 */
export function PanelScroll({ maxHeight, children }: { maxHeight: number; children: ReactNode }) {
  // Measured in the commit that lays it out, so the first frame already has its height.
  const [height, setHeight] = useState(0);
  const view = Math.min(height, maxHeight);
  const edges = useEdgeFade(height, view);
  return (
    <ScrollView height={view} flexShrink={0} onScroll={edges.onScroll} shaders={edges.shaders}>
      <Box flexDirection="column" flexShrink={0} onLayout={(box) => setHeight(box.height)}>
        {children}
      </Box>
    </ScrollView>
  );
}

/**
 * A list's content fading out over REACH pixels at an edge it is cut at, so a list that scrolls shows there is more
 * that way: TOP while scrolled down, BOTTOM while there is more below. Content is premultiplied, so the whole of it,
 * ink and fills, fades alike, onto the card's glass.
 */
const edgeFade = effectShader({
  uniforms: { top: 1, bottom: 1 },
  reads: { local: true },
  gate: ["top", "bottom"],
  source: `vec4 effect(vec2 position) {
  float above = top > 0.0 ? smoothstep(0.0, top, position.y) : 1.0;
  float below = bottom > 0.0 ? smoothstep(0.0, bottom, size.y - position.y) : 1.0;
  return content(position) * above * below;
}`,
});

/**
 * The edge fade of a scroll view CONTENT tall shown VIEW tall: its shader use, and the scroll handler that tells it
 * which edges have more beyond them. Nothing is drawn offscreen while it all fits (the gate).
 */
function useEdgeFade(content: number, view: number) {
  const look = useLook();
  const [offset, setOffset] = useState(0);
  const most = Math.max(0, content - view);
  const reach = look.px(20);
  // Only whether an edge has more beyond it renders again, not every step of a scroll.
  const [above, below] = [Math.min(offset, most) > 0.5, Math.min(offset, most) < most - 0.5];
  return {
    onScroll: (at: number) => {
      if (at > 0.5 !== above || at < most - 0.5 !== below) setOffset(at);
    },
    shaders: [
      {
        id: "edges",
        shader: edgeFade,
        uniforms: { top: above ? reach : 0, bottom: below ? reach : 0 },
        transition: look.motion.quick,
      },
    ],
  };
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
      color={color ?? faint(look, 1.4)}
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
        <PanelIcon icon={icon} size={24} color={iconOff ? color.quiet : (iconTone ?? color.text)} marginLeft={Math.round(iconPixels / 2 - cell / 2)} />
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
          <Caps color={valueOff ? look.color.quiet : undefined}>{value}</Caps>
        </Box>
      )}
    </Box>
  );
}

/** One quiet line saying how things are: "Scanning for devices…". */
export function Note({ children, tone }: { children: string; tone?: string }) {
  const look = useLook();
  return (
    <Label role="small" color={tone ?? faint(look, 1.5)} flexShrink={1} maxLines={2} width="100%">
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

/**
 * A row's fill for its state: the wash every list in the shell gives the row the cursor is on, and the held one's
 * (ui.tsx's rowFill), with no ring; the row in use keeps the selected wash.
 */
function rowPaint(look: Look, { cursor, current, pressed }: { cursor: boolean; current: boolean; pressed: boolean }) {
  return { fill: !cursor && !pressed && current ? look.color.fillSelected : rowFill(look, { hovered: cursor, pressed }) };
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
      transition={{ default: look.motion.control, opacity: look.motion.control }}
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
            <Label role="caption" color={statusColor ?? faint(look, 1.5)} flexShrink={1}>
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
        transition: { default: look.motion.control, transform: look.motion.press },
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
  /** The keys put the cursor there: the list keeps the item each side of it in view too, where there is one. */
  keys?: boolean;
  children: ReactNode;
}

/**
 * How tall a list of ITEMS (starting at TOPS, CONTENT tall in all) is in MAX HEIGHT: all of it when it fits, and
 * otherwise it ends three quarters into a row, never on a row's edge, so the eye can tell there is more below (the
 * launcher's lists fold alike). A section's title is never what peeks: the row after it does.
 */
function folded(items: { height: number }[], tops: number[], content: number, maxHeight: number): number {
  if (content <= maxHeight) return content;
  const tallest = Math.max(...items.map((item) => item.height));
  let best = 0;
  for (let index = 1; index < items.length; index++) {
    const item = items[index]!;
    // Rows only: a title is half a row or less.
    if (item.height * 2 <= tallest) continue;
    const peek = Math.round(item.height * 0.76);
    if (tops[index]! + peek <= maxHeight) best = tops[index]! + peek;
  }
  return best > 0 ? best : maxHeight;
}

/**
 * Items that scroll past MAX HEIGHT, keeping the cursor's row in view as the
 * keys walk it. Its height is the items', so the card grows to it smoothly
 * as rows arrive.
 */
export function PanelList({ items, gap, maxHeight, cursor, keys = false, children }: PanelListProps) {
  const look = useLook();
  const scroller = useRef<ScrollViewHandle>(null);
  const offset = useRef(0);
  const tops: number[] = [];
  let content = 0;
  for (const item of items) {
    tops.push(content);
    content += item.height + gap;
  }
  content = Math.max(0, content - gap);
  const height = folded(items, tops, content, maxHeight);
  const index = cursor === null ? -1 : items.findIndex((item) => item.key === cursor);
  const scrolls = content > height;
  const edges = useEdgeFade(content, height);
  // Back to the top once it all fits again (a password prompt put away), so nothing stays half cut off.
  useEffect(() => {
    if (!scrolls && offset.current > 0) scroller.current?.scrollTo(0);
  }, [scrolls]);
  useEffect(() => {
    if (index < 0 || !scrolls) return;
    const top = tops[index]!;
    const bottom = top + items[index]!.height;
    // Under the pointer a row is reached as it is; walked by the keys, the item each side comes into view with it.
    const before = items[index - 1];
    const after = items[index + 1];
    const from = keys && before && bottom - top + gap + before.height <= height ? top - gap - before.height : top;
    const to = keys && after && bottom - top + gap + after.height <= height ? bottom + gap + after.height : bottom;
    if (from < offset.current) scroller.current?.scrollTo(from);
    else if (to > offset.current + height) {
      // Going down, the top edge lands on an item's top, so no row is left cut there, where one still fits.
      const least = to - height;
      const edge = keys ? tops.find((at) => at >= least) : undefined;
      scroller.current?.scrollTo(edge !== undefined && edge <= from ? edge : least);
    }
  }, [index, content, height]);
  return (
    <ScrollView
      ref={scroller}
      height={height}
      flexShrink={0}
      onScroll={(at) => {
        offset.current = at;
        edges.onScroll(at);
      }}
      shaders={edges.shaders}
      contentStyle={{ flexDirection: "column", gap }}
    >
      {/* An item that grows (a password asked for) or goes moves those below it along with the card's height. */}
      {Children.map(children, (child) => (
        <Box flexDirection="column" flexShrink={0} transition={{ y: look.motion.resize }}>
          {child}
        </Box>
      ))}
    </ScrollView>
  );
}

/**
 * A label and its value at either end of a line (Omarchy's InfoPair), both in the small size: the label quieter, as
 * Omarchy's 60%, but in a label's ink (faint) rather than at an opacity, which would let it fall under 4.5:1.
 */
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
      <Label role="small" color={faint(look, 1.5)} flexShrink={0}>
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
