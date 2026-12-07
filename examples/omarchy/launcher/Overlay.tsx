/**
 * What the menu, the launcher, the clipboard, the emoji picker and the keys
 * stand on: Omarchy's keyboard card (plugins/menu/Menu.qml) over a scrim, with
 * a search line that holds the keyboard while the card is open. The line's
 * keys go to the surface first, so the arrows move its selection while
 * everything else types.
 *
 * A card opens centred on the screen. The first keystroke or step into a
 * submenu freezes its top edge, as Omarchy's does: from then on it grows and
 * shrinks downward only, and never past the height it had then, so nothing
 * under the eye moves while a list changes length.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Rect,
  scale,
  Screen,
  Text,
  translate,
  tween,
  useRemote,
  type Motion,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { FocusScope, Pressable, TextField, useFocusable, type TextFieldHandle } from "proscenium/ui";
import { config } from "../config.js";
import { restPointer } from "../Desk.js";
import { useSession } from "../session.js";
import { alpha, easeExit, easeOut, scrimBlur, useLook, type Look } from "../style.js";
import { inkBox, mathAxis } from "../system/glyphs.js";
import { Card, type CardVariant } from "../ui.js";

/** Omarchy's Style.easeOut, Hyprland's easeOutQuint: what every overlay eases on (style.ts). */
export { easeOut };

/**
 * How the keyboard overlays move: they arrive in 180 ms and leave in 120,
 * which never holds up what comes next; the card's height follows its list in
 * 200 ms (Ui/KeyboardPanel.qml), and the selection glides between rows fast
 * enough to keep up with a held key.
 */
export const overlayMotion = {
  enter: tween(0.18, easeOut),
  leave: tween(0.14, easeExit),
  resize: tween(0.2, easeOut),
  glide: tween(0.14, easeOut),
  scroll: tween(0.2, easeOut),
} as const;

/**
 * Omarchy's sizes for a keyboard overlay, at font size 12 (Menu.qml:136-148):
 * 50-pixel rows 3 apart (58 with a line under the label), an 18-pixel icon in a
 * 36-pixel slot 8 in from the row's edge, the search line 34 tall and 6 above
 * the list, all inside 18 of padding and a 2-pixel edge.
 */
export interface Metrics {
  row: number;
  detailRow: number;
  gap: number;
  header: number;
  headerGap: number;
  pad: number;
  border: number;
  iconSlot: number;
  iconInset: number;
  labelGap: number;
  /** Where a row without an icon starts its text. */
  textInset: number;
  /** The submenu mark's column at a row's end, and its inset. */
  trail: number;
  trailInset: number;
  /**
   * How much of the first row past the fold shows: its line of text whole, faded, and the row's foot cut off, so it reads
   * as a row cut off without a line of text sliced through its letters.
   */
  peek: number;
  /** The space a hairline between this menu's matches and deeper ones takes. */
  divider: number;
}

export function metrics(look: Look): Metrics {
  const row = look.size.menuRow;
  return {
    row,
    detailRow: look.px(58),
    gap: look.space.xs,
    header: look.size.menuHeader,
    headerGap: look.space.md,
    pad: look.size.panelPad,
    border: Math.max(1, look.size.menuBorder),
    iconSlot: look.size.menuIconSlot,
    iconInset: look.size.menuIconInset,
    labelGap: look.px(6),
    textInset: look.px(18),
    trail: look.px(14),
    trailInset: look.px(8),
    peek: Math.round(row * 0.76),
    divider: look.px(17),
  };
}

/** The height a card's padding and search line add to its list. */
export function cardChrome(look: Look): number {
  const m = metrics(look);
  return 2 * m.pad + m.header + m.headerGap;
}

/** The placeholder's ink, and an empty state's: the text color, faded as Omarchy fades it. */
export function placeholderInk(look: Look): string {
  return look.color.quiet;
}

/**
 * How a color that marks a state should move in this render: quickly when the
 * state changed, at the theme's pace when the theme did, so a row's text
 * changes with the card it is on.
 */
export function useInkMotion(): Motion {
  const look = useLook();
  const last = useRef(look.palette);
  const themed = last.current !== look.palette;
  useEffect(() => {
    last.current = look.palette;
  });
  return themed ? look.motion.theme : look.motion.quick;
}

// ---------------------------------------------------------------- leaving

const LeavingContext = createContext(false);

/** Whether the overlay this is in is on its way out: drawn one last time, gone for input. */
export function useLeaving(): boolean {
  return useContext(LeavingContext);
}

/**
 * Shows CHILDREN while OPEN. When OPEN turns false they are drawn once more,
 * leaving, with the motions an exit takes, and removed in the same commit: the
 * compositor plays the exit with those motions, and the keyboard and the
 * pointer are the desktop's again in the very frame the overlay starts to go.
 */
export function Presence({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  useLayoutEffect(() => {
    if (!open && shown) setShown(false);
  }, [open, shown]);
  if (!shown) return null;
  return <LeavingContext.Provider value={!open}>{children}</LeavingContext.Provider>;
}

/**
 * Where overlays are drawn: the screen, over everything else. It stays while
 * its overlay comes and goes, which is what lets a removed overlay animate out.
 */
export function OverlayLayer({ children }: { children: ReactNode }) {
  return <Screen>{children}</Screen>;
}

// ---------------------------------------------------------------- escape

/** The open overlay's answers to Escape, newest last: a question it asks comes before what was typed. */
const escapes: (() => boolean)[] = [];

/**
 * Escape for the open overlay, before it is closed: true if the overlay used
 * the key, e.g. to clear what was typed or to answer a question it asked.
 * Keys.tsx's Escape asks this first, as Omarchy's overlays clear their filter
 * before they close.
 */
export function overlayEscape(): boolean {
  for (let at = escapes.length - 1; at >= 0; at--) if (escapes[at]!()) return true;
  return false;
}

/** Makes HANDLER the open overlay's answer to Escape while the caller is mounted. */
export function useEscape(handler: () => boolean): void {
  const latest = useRef(handler);
  latest.current = handler;
  useLayoutEffect(() => {
    const entry = () => latest.current();
    escapes.push(entry);
    return () => {
      const at = escapes.indexOf(entry);
      if (at >= 0) escapes.splice(at, 1);
    };
  }, []);
}

// ---------------------------------------------------------------- placement

/** Where an overlay's card goes, in the screen's logical pixels. */
export interface OverlayFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The margin an overlay keeps from the screen's edges: Omarchy's gapsOut. */
function margin(look: Look): number {
  return Math.max(look.px(5), Math.round(look.px(config.gapsOut) / 2));
}

export interface ListFrame {
  frame: OverlayFrame;
  /** The list's height: all of its rows, or as many as fit with the next one peeking. */
  list: number;
  /** Fixes the card's top edge and its tallest list where they are now. */
  freeze: () => void;
}

/**
 * The frame of a card WIDTH wide (at font size 12) holding a list under its
 * search line, CHROME more than the list. LIST gives the list's height for the
 * room there is, AVAILABLE pixels. The card opens centred on the screen; once
 * frozen, its top edge stays and its list is no taller than it was then. A
 * list never takes more than 70% of the screen: a taller card reads as a page.
 */
export function useListFrame(width: number, chrome: number, list: (available: number) => number): ListFrame {
  const look = useLook();
  const { output } = useSession();
  const remote = useRemote();
  const edge = margin(look);
  const floor = look.barHeight + edge;
  const bottom = output.height - remote.keyboardHeight - edge;
  const [frozen, setFrozen] = useState<{ top: number; cap: number } | null>(null);
  const top = frozen?.top ?? floor;
  let available = Math.min(bottom - top - chrome, Math.round(output.height * 0.7));
  if (frozen) available = Math.min(available, frozen.cap);
  const height = list(Math.max(0, available));
  const card = chrome + height;
  const centred = Math.max(floor, Math.round((output.height - card) / 2));
  const y = frozen?.top ?? (look.touch ? floor : Math.min(centred, Math.max(floor, bottom - card)));
  const wide = Math.min(look.px(width), output.width - 2 * edge);
  const now = useRef({ y, height });
  now.current = { y, height };
  return {
    frame: { x: Math.round((output.width - wide) / 2), y, width: wide, height: card },
    list: height,
    freeze: () => setFrozen((was) => was ?? { top: now.current.y, cap: now.current.height }),
  };
}

/** The frame of a card of a fixed size (at font size 12), centred, no larger than the screen allows. */
export function useFixedFrame(width: number, height: number): OverlayFrame {
  const look = useLook();
  const { output } = useSession();
  const remote = useRemote();
  const edge = margin(look);
  const floor = look.barHeight + edge;
  const bottom = output.height - remote.keyboardHeight - edge;
  const wide = Math.min(look.px(width), output.width - 2 * edge);
  const tall = Math.min(look.px(height), bottom - floor);
  const y = Math.max(floor, Math.min(Math.round((output.height - tall) / 2), bottom - tall));
  return { x: Math.round((output.width - wide) / 2), y, width: wide, height: tall };
}

// ---------------------------------------------------------------- the card

interface OverlayProps {
  frame: OverlayFrame;
  onClose: () => void;
  /** A press of the secondary button on the card, e.g. to go back a level. */
  onSecondaryPress?: () => void;
  /**
   * A question the card asks (Confirm.tsx), in its place: while it is there the card steps back as a card leaves,
   * and comes back as it was when the question is answered, so nothing of it shows half-covered around the question.
   */
  over?: ReactNode;
  /** The card's kind: the menu's unless given; the app grid's is "launcher", a touch see-through when flat. */
  variant?: CardVariant;
  children: ReactNode;
}

const shown = scale(1);
const away = scale(0.97);

/**
 * The scrim and the card, inside an OverlayLayer and a Presence. It arrives
 * fading and growing from 97% (look.motion.popupIn), and leaves the same way,
 * faster, opacity and size in step, the scrim fading with it
 * (look.motion.popupOut); it is usable from its first frame and out of the way
 * from the first frame it leaves. A press on the scrim closes; the keyboard is
 * held for as long as it is open.
 *
 * The tree is the same open and leaving: only the focus trap lets go. Were the
 * leaving overlay a different tree, its card would be built anew, invisible,
 * while the one on screen left on its entrance's motion.
 */
export function Overlay({ frame, onClose, onSecondaryPress, over, variant = "menu", children }: OverlayProps) {
  const look = useLook();
  const leaving = useLeaving();
  const { output } = useSession();
  const { color, motion } = look;
  const m = metrics(look);
  const come = leaving ? motion.popupOut : motion.popupIn;
  const asked = Boolean(over);
  const back = leaving || asked ? motion.popupOut : motion.popupIn;
  // When the overlay goes, the pointer is in the window under it without having moved: focus
  // stays with the window a launch just opened, or with the one that had it before.
  useLayoutEffect(() => restPointer, []);
  return (
    <FocusScope trap={!leaving}>
      {/* One scrim for every overlay: when one surface opens another, it stays as it is. The desktop under it goes a little out of focus, and the card is what is read. */}
      <Rect
        layoutId="omarchy.scrim"
        width={output.width}
        height={output.height}
        fill={color.scrim}
        blur={scrimBlur}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transition: motion.popupOut }}
        interactive={!leaving}
        transition={{ default: come, fill: motion.theme }}
        onPointerDown={onClose}
      />
      <Card
        variant={variant}
        x={frame.x}
        y={frame.y}
        width={frame.width}
        height={frame.height}
        padding={m.pad}
        clip
        opacity={asked ? 0 : 1}
        transform={asked ? away : shown}
        initial={{ opacity: 0, transform: away }}
        exit={{ opacity: 0, transform: away, transition: motion.popupOut }}
        interactive={!leaving && !asked}
        transition={{
          default: overlayMotion.resize,
          opacity: back,
          transform: back,
          fill: motion.theme,
          border: motion.theme,
        }}
        onPointerDown={(event: StagePointerEvent) => {
          event.stopPropagation();
          if (event.button === 273) onSecondaryPress?.();
        }}
      >
        {children}
      </Card>
      {over}
    </FocusScope>
  );
}

// ---------------------------------------------------------------- keys

/** Which way a key moves a list's selection, and how. */
export type ListKey =
  | { kind: "move"; by: number }
  | { kind: "page"; by: number }
  | { kind: "edge"; end: boolean }
  | { kind: "activate" };

/**
 * What a key means to a list under a search line, as Omarchy's menu reads it:
 * Up and Down (and Ctrl+P, Ctrl+N) move by one and wrap at the ends, Page Up
 * and Page Down by six, Ctrl+Home and Ctrl+End go to the ends, Return
 * activates.
 */
export function listKey(event: StageKeyEvent): ListKey | null {
  const control = event.modifiers.includes("control");
  const letter = control ? event.key.toLowerCase() : "";
  if (event.modifiers.includes("alt") || event.modifiers.includes("logo")) return null;
  if (event.key === "Down" || event.key === "KP_Down" || letter === "n") return { kind: "move", by: 1 };
  if (event.key === "Up" || event.key === "KP_Up" || letter === "p") return { kind: "move", by: -1 };
  if (event.key === "Next" || event.key === "Page_Down" || event.key === "KP_Next") return { kind: "page", by: 6 };
  if (event.key === "Prior" || event.key === "Page_Up" || event.key === "KP_Prior") return { kind: "page", by: -6 };
  if (control && event.key === "Home") return { kind: "edge", end: false };
  if (control && event.key === "End") return { kind: "edge", end: true };
  if (event.key === "Return" || event.key === "KP_Enter") return { kind: "activate" };
  return null;
}

/** Whether KEY is a modifier going down by itself: the start of a chord, not yet a key of its own. */
export function isModifier(key: string): boolean {
  return /^(Shift|Control|Alt|Meta|Super|Hyper)_[LR]$|^ISO_Level\d|^Caps_Lock$/.test(key);
}

/** The index a list key leads to from SELECTED among COUNT rows; null to activate. */
export function movedBy(key: ListKey, selected: number, count: number): number | null {
  if (key.kind === "activate") return null;
  if (count === 0) return 0;
  const last = count - 1;
  if (key.kind === "edge") return key.end ? last : 0;
  if (key.kind === "page") return Math.max(0, Math.min(last, selected + key.by));
  return (((selected + key.by) % count) + count) % count;
}

/** Whether the key is Escape. */
const isEscape = (event: StageKeyEvent) => event.key === "Escape";

/**
 * A place Tab lands on only to be turned into a move of the selection: the
 * kit's focus engine takes Tab for itself and moves focus on, so the field's
 * neighbours in focus order are these, and each hands focus straight back.
 */
function TabStop({ onTab }: { onTab: () => void }) {
  const stop = useFocusable();
  useLayoutEffect(() => {
    if (stop.focused) onTab();
  }, [stop.focused]);
  return null;
}

interface FieldProps {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** A key before the field types it; true if the surface used it. */
  onKey: (event: StageKeyEvent) => boolean;
  /** Tab and Shift+Tab: 1 and -1. */
  onTab?: (by: number) => void;
  /** Shows Omarchy's back arrow before the line, which this runs. */
  onBack?: () => void;
  /** At the line's right end: an action of the surface. */
  trailing?: ReactNode;
  /** Closes the overlay, for an Escape that reaches the field with nothing to clear. */
  onClose: () => void;
}

/** The back arrow's square: Omarchy's 23-pixel action button, odd so the arrow has as much room each side. */
function backSlot(look: Look): number {
  return look.px(22) | 1;
}

/** The height of the search field's line: its text's size at the kit's body line height, as the field rounds it. */
function fieldLine(look: Look): number {
  return Math.round(look.type.heading * 1.5);
}

/**
 * How far the back arrow moves to sit on the search line's middle: its ink centred on the font's mathematical axis
 * (where a minus sits, between the x-height and the capitals), and across its square, whole pixels.
 */
function backNudge(look: Look) {
  const size = look.type.heading;
  const box = inkBox("←");
  if (!box) return translate(0, 0);
  const across = Math.round(((box.advance - box.right - box.left) / 2) * size);
  return translate(across, Math.round(((box.top + box.bottom) / 2 - mathAxis) * size));
}

/**
 * The search line at the top of a card: Omarchy's FilterInput, 16-pixel text
 * on the card with no box of its own, the placeholder in the text's color at
 * 0.58. It takes the keyboard when it appears and keeps it: a press elsewhere
 * on the card does not take the caret away. Ctrl+U clears it and
 * Ctrl+Backspace takes a word; Escape clears it first and closes only when
 * there is nothing left to clear.
 */
export function Field({ value, onChange, placeholder, onKey, onTab, onBack, trailing, onClose }: FieldProps) {
  const look = useLook();
  const { color, space } = look;
  const m = metrics(look);
  const field = useRef<TextFieldHandle>(null);
  const mounted = useRef(true);
  const leaving = useLeaving();
  const gone = useRef(leaving);
  gone.current = leaving;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Leaving, the field lets go of the keyboard, and its caret goes at once: were it taken back, it would come on solid
  // for the whole of the card's exit.
  useLayoutEffect(() => {
    if (leaving) field.current?.blur();
  }, [leaving]);
  useEscape(() => {
    if (value === "") return false;
    onChange("");
    return true;
  });
  const tab = (by: number) => {
    onTab?.(by);
    field.current?.focus();
  };
  const key = (event: StageKeyEvent) => {
    if (leaving) return true;
    if (isEscape(event)) {
      if (!overlayEscape()) onClose();
      return true;
    }
    const control = event.modifiers.includes("control");
    if (control && !event.modifiers.includes("shift") && event.key.toLowerCase() === "u") {
      if (value !== "") onChange("");
      return true;
    }
    return onKey(event);
  };
  const text = { font: look.font, size: look.type.heading, transition: { color: look.motion.theme } };
  return (
    <Box height={m.header} flexDirection="row" alignItems="center" gap={space.sm} flexShrink={0}>
      {onBack && (
        // Omarchy's back button: the arrow in a small square of its own (PanelActionButton), so the caret keeps its
        // distance; the arrow's ink centred in it, on the line's middle rather than where the font draws it, high.
        <Pressable onPress={onBack} hitSlop={space.md} style={{ flexShrink: 0, width: backSlot(look), height: m.header, alignItems: "center", justifyContent: "center" }}>
          {({ hovered }) => (
            // The arrow at the top of a strip as tall as the field's line (the kit's body, 1.5), as the field sets its
            // text, so both stand on one baseline: a single line's own box is only the font's height, and centred on
            // its own it lands a pixel and a half lower.
            <Box width={backSlot(look)} height={fieldLine(look)}>
              <Text
                font={look.font}
                size={look.type.heading}
                width={backSlot(look)}
                align="center"
                color={hovered ? color.current : color.dim}
                transform={backNudge(look)}
                transition={{ color: look.motion.quick }}
              >
                ←
              </Text>
            </Box>
          )}
        </Pressable>
      )}
      <TextField
        ref={field}
        value={value}
        onChangeText={onChange}
        onKey={key}
        onFocusChange={(focused) => {
          // Only a press on the card's own padding gets here; the caret stays.
          if (!focused && mounted.current && !gone.current) field.current?.focus();
        }}
        placeholder={placeholder}
        autoFocus
        width="100%"
        style={{
          flexShrink: 1,
          paddingX: 0,
          paddingY: 0,
          radius: 0,
          fill: alpha(color.text, 0),
          border: { width: 0, color: alpha(color.text, 0) },
        }}
        textStyle={{ ...text, color: color.text }}
        // Clear of the caret, which stands on the first letter's place: its 2 pixels and a small space's 4 beyond.
        placeholderStyle={{ ...text, color: placeholderInk(look), marginLeft: 2 + look.space.sm }}
      />
      {onTab && <TabStop onTab={() => tab(1)} />}
      {onTab && <TabStop onTab={() => tab(-1)} />}
      {trailing}
    </Box>
  );
}

/**
 * What a list shows with no rows (Menu.qml:1927-1951): Omarchy's 󰈉 in the
 * accent over a line of text, centred in HEIGHT.
 */
export function EmptyState({ text, width, height, glyph = "󰈉" }: { text: string; width: number; height: number; glyph?: string }) {
  const look = useLook();
  return (
    <Box width={width} height={height} flexShrink={0} flexDirection="column" alignItems="center" justifyContent="center" gap={look.px(8)}>
      <Text
        font={look.font}
        size={look.type.displayLarge}
        color={look.color.current}
        maxLines={1}
        transition={{ color: look.motion.theme }}
      >
        {glyph}
      </Text>
      <Text
        font={look.font}
        size={look.type.title}
        color={look.color.dim}
        width={width}
        align="center"
        maxLines={1}
        transition={{ color: look.motion.theme }}
      >
        {text}
      </Text>
    </Box>
  );
}

/** The empty state's height: Omarchy's glyph and line with room around them. */
export function emptyHeight(look: Look): number {
  return look.px(84);
}
