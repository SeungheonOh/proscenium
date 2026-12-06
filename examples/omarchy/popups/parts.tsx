/**
 * What the bar's popups are made of: the card that drops under its bar item,
 * rows that can be pressed and tabbed to, a level with its slider, and the
 * keys a popup answers to while it is open.
 */

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, instant, Rect, translate, type LayoutBox, type StageKeyEvent, type StagePointerEvent } from "proscenium";
import { Pressable, useFocusable } from "proscenium/ui";
import { config } from "../config.js";
import { useSession } from "../session.js";
import { alpha, useLook, type Look } from "../style.js";
import { advance } from "../system/glyphs.js";
import { Card, Icon, innerRadius, Label, type GlyphName } from "../ui.js";

/**
 * Between the bar and a popup, and between a popup and the screen's sides:
 * tiles keep the outer gap from the bar and the screen's edges, and a popup
 * keeps it again from the tiles, as the notifications do, so its border never
 * runs along a window's.
 */
export function popupInset(look: Look): number {
  return 2 * look.px(config.gapsOut);
}
/** Screens narrower than this (a phone) give a popup their whole width. */
export const narrowScreen = 520;

/** The glyph of a volume: how loud, or muted. */
export function volumeGlyph(volume: number, muted: boolean): GlyphName {
  if (muted) return "volumeMute";
  return volume > 0.66 ? "volumeHigh" : volume > 0.33 ? "volumeMedium" : "volumeLow";
}

/**
 * The frame a popup's card stands in. Cards that share one hand their place and
 * size on, so one popup becomes the next; Popups gives neighbours the same
 * frame and a popup far from the last a new one.
 */
export const PopupFrame = createContext("omarchy.popup");

interface PopupCardProps {
  /** The screen x of the middle of the bar item it belongs to. */
  anchor: number;
  /** Its width where the screen has room; the look's popup width unless given. */
  width?: number;
  children: ReactNode;
}

/**
 * A popup's card: under the bar, centered on its bar item as far as the screen
 * allows, arriving from the bar and leaving toward it. Its height follows its
 * content, and it clips, so content that arrives while it grows never shows
 * outside it.
 */
export function PopupCard({ anchor, width, children }: PopupCardProps) {
  const look = useLook();
  const { output } = useSession();
  const inset = popupInset(look);
  const wide = output.width < narrowScreen ? output.width - 2 * inset : (width ?? look.size.popupWidth);
  const x = Math.round(Math.min(Math.max(anchor - wide / 2, inset), output.width - wide - inset));
  const away = { opacity: 0, transform: translate(0, -6) };
  const frame = useContext(PopupFrame);
  return (
    <Card
      variant="popup"
      layoutId={frame}
      x={x}
      y={look.barHeight + inset}
      width={wide}
      clip
      initial={away}
      exit={away}
      // A press on the card between its controls is not a press outside it.
      onPointerDown={() => {}}
      transition={{
        default: look.motion.layout,
        opacity: look.motion.popup,
        transform: look.motion.popup,
        fill: look.motion.theme,
        border: look.motion.theme,
      }}
    >
      <Box flexDirection="column" initial={{ opacity: 0 }} transition={{ opacity: look.motion.popup }}>
        {children}
      </Box>
    </Card>
  );
}

type KeyHandler = (event: StageKeyEvent) => boolean | void;
let popupKeys: KeyHandler | null = null;

/** Keys the open popup answers to while none of its controls has the keyboard: return true for a key taken. */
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

/** Gives EVENT to the open popup's keys. */
export function popupKey(event: StageKeyEvent): void {
  popupKeys?.(event);
}

/** A popup's first line: what it is about, with its main switch or value at the end. */
export function PopupTitle({ title, detail, trailing }: { title: string; detail?: string; trailing?: ReactNode }) {
  const look = useLook();
  return (
    <Box height={look.size.row} flexDirection="row" alignItems="center" gap={look.space.lg}>
      <Label role="subtitle" tone="bright" weight={600} flexShrink={1}>
        {title}
      </Label>
      {detail !== undefined && (
        <Label role="small" tone="dim" flexShrink={1}>
          {detail}
        </Label>
      )}
      <Box flexGrow={1} />
      {trailing}
    </Box>
  );
}

/** One quiet line saying how things are: "Bluetooth is off." */
export function Note({ children }: { children: string }) {
  const look = useLook();
  return (
    <Box height={look.size.row} flexDirection="row" alignItems="center">
      <Label tone="dim" flexShrink={1}>
        {children}
      </Label>
    </Box>
  );
}

/** Text that breathes while something is under way: "Connecting…" */
export function Pending({ children }: { children: string }) {
  return (
    <Label role="small" tone="accent" animate={{ opacity: [1, 0.35, 1], duration: 1.2, iterations: Infinity, ease: "ease-in-out" }}>
      {children}
    </Label>
  );
}

interface PopupRowProps {
  icon?: GlyphName;
  label: string;
  /** Dimmer, at the row's end: a state, a value. */
  detail?: string;
  /** What is under way for the row, shown in place of its detail. */
  pending?: string;
  /** After everything: a mark, a lock. */
  trailing?: ReactNode;
  /** The thing that is on or chosen: accent text on a wash. */
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

/** A row of a popup's list, pressed by pointer or, tabbed to, by Return. */
export function PopupRow({ icon, label, detail, pending, trailing, selected = false, disabled = false, onPress }: PopupRowProps) {
  const look = useLook();
  const { color, space, size } = look;
  const live = Boolean(onPress) && !disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={!live}
      focusable={live}
      cursor={live ? "pointer" : "default"}
      style={({ hovered, pressed, focusVisible }) => ({
        height: size.row,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: space.lg,
        paddingX: size.rowPadX,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : selected || hovered || focusVisible ? color.fillHover : alpha(color.text, 0),
        border: { width: 1, color: selected || focusVisible ? color.lineHover : alpha(color.text, 0) },
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.quick },
      })}
    >
      {icon && <Icon icon={icon} tone={selected ? "accent" : "text"} />}
      <Label tone={selected ? "accent" : "text"} flexShrink={1}>
        {label}
      </Label>
      <Box flexGrow={1} />
      {pending !== undefined ? (
        <Pending>{pending}</Pending>
      ) : (
        detail !== undefined && (
          <Label role="small" tone="dim">
            {detail}
          </Label>
        )
      )}
      {trailing}
    </Pressable>
  );
}

/** A state in a word at a row's end; STRONG for the one state among the rows that matters. */
export function Chip({ children, strong = false }: { children: string; strong?: boolean }) {
  const look = useLook();
  const { color } = look;
  return (
    <Box
      height={look.px(18)}
      flexShrink={0}
      paddingX={look.space.md}
      alignItems="center"
      justifyContent="center"
      radius={look.radius}
      fill={strong ? alpha(color.accent, 0.16) : color.fill}
      border={{ width: 1, color: alpha(strong ? color.accent : color.text, strong ? 0.5 : 0.25) }}
    >
      <Label role="caption" tone={strong ? "accent" : "dim"}>
        {children}
      </Label>
    </Box>
  );
}

interface IconButtonProps {
  icon: GlyphName;
  onPress: () => void;
  /** Dims the icon: the thing it stands for is off. */
  off?: boolean;
}

/** A square control holding one icon. */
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
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : hovered || focusVisible ? color.fillHover : color.fill,
        border: { width: 1, color: hovered || focusVisible ? color.lineHover : alpha(color.text, 0.25) },
        transition: { default: look.motion.quick },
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
  /** Draws the level and its handle faint, where they are: it is muted. */
  off?: boolean;
}

/** One step of the arrow keys and of the wheel. */
const step = 0.05;

/**
 * A level along a thin square track, as wide as the room it is given: dragged,
 * clicked, scrolled over, or stepped with the arrow keys when tabbed to.
 */
export function LevelSlider({ value, onChange, off = false }: LevelSliderProps) {
  const look = useLook();
  const { color } = look;
  const [box, setBox] = useState<LayoutBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  const set = (next: number) => {
    const clamped = Math.min(Math.max(next, 0), 1);
    if (clamped !== latest.current.value) latest.current.onChange(clamped);
  };
  const focus = useFocusable({
    onKeyDown: (event) => {
      if (!event.pressed) return false;
      const by = { Left: -step, Down: -step, Right: step, Up: step }[event.key];
      if (by !== undefined) set(Math.round((latest.current.value + by) * 20) / 20);
      else if (event.key === "Home") set(0);
      else if (event.key === "End") set(1);
      else return false;
      return true;
    },
  });

  const height = look.size.row;
  const track = look.px(4);
  const thumbHeight = look.px(14);
  const resting = look.px(4);
  const thumbWidth = dragging || hovered || focus.focusVisible ? look.px(6) : resting;
  const width = box?.width ?? 0;
  const fraction = Math.min(Math.max(value, 0), 1);
  // The resting thumb's edges meet the track's ends at 0 and at 1.
  const travel = Math.max(width - resting, 0);
  const middle = resting / 2 + fraction * travel;
  const pick = (event: StagePointerEvent) => set((event.localX - resting / 2) / Math.max(travel, 1));
  const motion = dragging ? instant : look.motion.quick;

  return (
    <Box flexGrow={1} flexShrink={1} flexBasis={0} height={height} onLayout={setBox}>
      <Rect
        position="absolute"
        x={0}
        y={(height - track) / 2}
        width={width}
        height={track}
        radius={look.radius}
        fill={color.fillSelected}
      />
      <Rect
        position="absolute"
        x={0}
        y={(height - track) / 2}
        width={middle}
        height={track}
        radius={look.radius}
        fill={color.accent}
        opacity={off ? 0.35 : 1}
        transition={{ default: motion, fill: look.motion.theme }}
      />
      <Rect
        position="absolute"
        x={middle - thumbWidth / 2}
        y={(height - thumbHeight) / 2}
        width={thumbWidth}
        height={thumbHeight}
        radius={look.radius}
        fill={focus.focusVisible ? color.accent : off ? alpha(color.text, 0.45) : color.bright}
        opacity={width > 0 ? 1 : 0}
        transition={{ default: motion, width: look.motion.quick, fill: look.motion.quick, opacity: instant }}
      />
      <Group
        position="absolute"
        x={0}
        y={0}
        width="100%"
        height="100%"
        scrollAxis="none"
        cursor="pointer"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={(event) => {
          focus.markPressed();
          focus.focus("pointer");
          setDragging(true);
          pick(event);
        }}
        onPointerMove={dragging ? pick : undefined}
        onPointerUp={() => setDragging(false)}
        onWheel={(event) => {
          event.stopPropagation();
          set(Math.round((latest.current.value + (event.delta < 0 ? step : -step)) * 20) / 20);
        }}
      />
    </Box>
  );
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
