/**
 * What the bar's panels are made of, after Omarchy's Ui/: the header with its
 * big icon, title, status line and switch; sections under a hairline with a
 * small-caps title; rows a single cursor walks, which the pointer and the keys
 * move alike, so only one thing is ever lit; lists that scroll past a height;
 * the small icon buttons at a row's end; label and value pairs. Popups.tsx
 * puts them in the card that drops from the bar.
 */

import { Children, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, type StageKeyEvent } from "proscenium";
import { Pressable, ScrollView, type ScrollViewHandle } from "proscenium/ui";
import type { PopupId } from "../session.js";
import { contentFade, faint, morphMotion, mouseButton, revealAfter, useLook, type Look } from "../style.js";
import { advance } from "../system/glyphs.js";
import {
  batteryGlyphs,
  chargingGlyphs,
  Divider,
  Icon,
  IconButton as SharedIconButton,
  innerRadius,
  Label,
  rowFill,
  SectionHeader as SharedSectionHeader,
  Slider,
  Toggle,
  useEdgeFade,
  type GlyphName,
  type TextRole,
} from "../ui.js";

/** Between the bar and a panel, and between a panel and the screen's sides: the edge margin every card keeps. */
export function panelGap(look: Look): number {
  return look.size.edgeMargin;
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

export type PanelGlyph = GlyphName;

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

/** One icon, centered on its ink via shared Icon primitive. */
export function PanelIcon({ icon, size = 14, color, opacity, marginLeft }: PanelIconProps) {
  const look = useLook();
  return (
    <Icon
      icon={typeof icon === "object" ? undefined : icon}
      char={typeof icon === "object" ? icon.char : undefined}
      size={size}
      color={color ?? look.color.text}
      opacity={opacity}
      marginLeft={marginLeft}
    />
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
  const look = useLook();
  // Measured in the commit that lays it out, so the first frame already has its height.
  const [height, setHeight] = useState(0);
  const view = Math.min(height, maxHeight);
  const edges = useEdgeFade(height, view);
  return (
    <ScrollView
      height={view}
      flexShrink={0}
      onScroll={edges.onScroll}
      shaders={edges.shaders}
      transition={{ height: look.motion.resize }}
    >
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
          <Box key={statusKey} flexDirection="row" initial={statusKey === undefined ? undefined : { opacity: 0 }} transition={{ opacity: look.motion.control }}>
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
  return <Divider />;
}

/** A section's title in small capitals, with a value (a level's percent) at its right end. */
export function SectionHeader({ title, value, valueOff = false }: { title: string; value?: string; valueOff?: boolean }) {
  const look = useLook();
  return (
    <Box paddingTop={Math.ceil(look.type.caption * 0.15)} flexShrink={0}>
      <SharedSectionHeader
        marginBottom={0}
        trailing={
          value !== undefined ? (
            <Box marginRight={look.space.md}>
              <Caps color={valueOff ? look.color.quiet : undefined}>{value}</Caps>
            </Box>
          ) : undefined
        }
      >
        <Caps>{title}</Caps>
      </SharedSectionHeader>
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
  const look = useLook();
  return (
    <Label
      role="caption"
      animate={look.reduced ? undefined : { opacity: [1, 0.4, 1], duration: 1.2, iterations: Infinity, ease: "ease-in-out" }}
    >
      {children}
    </Label>
  );
}

function rowPaint(look: Look, { cursor, current, pressed }: { cursor: boolean; current: boolean; pressed: boolean }) {
  const fill = pressed
    ? look.color.fillPressed
    : current && cursor
      ? look.color.fillActiveHover
      : current
        ? look.color.fillSelected
        : cursor
          ? look.color.fillHover
          : rowFill(look, {});
  return { fill };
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
      radius={innerRadius(look)}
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
          if (event.button === mouseButton.right) onSecondaryPress?.();
          else if ((event.button ?? mouseButton.left) === mouseButton.left && onPress) setHeld(true);
        }}
        onPointerUp={(event) => {
          if (!held) return;
          setHeld(false);
          const box = event.currentTarget.layout;
          if (box && event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height) onPress?.();
        }}
        onPointerLeave={() => setHeld(false)}
      />
      {trailing}
    </Box>
  );
}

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

/** A small square icon button at a row's end or in a header, backed by shared IconButton. */
export function ActionButton({ icon, onPress, danger = false, color, cursor = false, disabled = false, onHover, iconSize = 14 }: ActionButtonProps) {
  const look = useLook();
  const live = useContext(PanelLive);
  const hotColor = danger ? look.color.red : look.color.text;
  const [hovered, setHovered] = useState(false);
  return (
    <SharedIconButton
      icon={icon}
      iconSizePx={iconSize}
      size="sm"
      variant="ghost"
      danger={danger}
      active={cursor}
      disabled={!live || disabled}
      color={hovered || cursor ? hotColor : (color ?? hotColor)}
      onPress={live && !disabled ? onPress : undefined}
      onHoverChange={(isHovered) => {
        setHovered(isHovered);
        if (live) onHover?.(isHovered);
      }}
    />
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
  const live = useContext(PanelLive);
  const scroller = useRef<ScrollViewHandle>(null);
  const offset = useRef(0);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
  }, []);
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
  }, [index, content, height, gap, keys, scrolls, tops, items]);
  const reveal = revealAfter(look, look.motion.resize, 0.35);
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
      transition={{ height: look.motion.resize }}
      contentStyle={{ flexDirection: "column", gap }}
    >
      {/* An item that grows or arrives fades smoothly behind the growing list frame. */}
      {Children.map(children, (child) => (
        <Box
          flexDirection="column"
          flexShrink={0}
          initial={mounted.current && live ? { opacity: 0 } : undefined}
          transition={{ y: look.motion.resize, opacity: reveal }}
        >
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

/** A square control holding one icon: delegates to shared IconButton. */
export function IconButton({ icon, onPress, off = false }: IconButtonProps) {
  return <SharedIconButton icon={icon} onPress={onPress} tone={off ? "dim" : "text"} focusable />;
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
