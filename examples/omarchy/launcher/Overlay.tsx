/**
 * What the launcher, the menu and the hotkeys list stand on: a card in the
 * middle of the screen over a scrim, and a field that holds the keyboard while
 * the card is open. The field's keys go to the surface first, so the arrows
 * move its selection while everything else types.
 */

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Box,
  instant,
  Rect,
  scale,
  Screen,
  useRemote,
  type Motion,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { FocusScope, Pressable, TextField, useFocusable, type TextFieldHandle } from "proscenium/ui";
import { config } from "../config.js";
import { restPointer } from "../Desk.js";
import { useSession } from "../session.js";
import { alpha, useLook, type Look } from "../style.js";
import { Card, Icon, type GlyphName } from "../ui.js";
import { useInks } from "./ink.js";

/** Where an overlay's card goes, and how tall it may get. */
export interface OverlayFrame {
  x: number;
  y: number;
  width: number;
  maxHeight: number;
}

/** A row of a list in an overlay: Omarchy's row, or a finger's height on a phone. */
export function rowHeight(look: Look): number {
  return look.touch ? look.px(34) : look.size.row;
}

/** The field's height at the top of a card. */
export function fieldHeight(look: Look): number {
  return look.touch ? look.px(34) : look.size.control;
}

/** Between the field and what is under it. */
export function fieldGap(look: Look): number {
  return look.space.md;
}

/** The width, at font size 12, of the cards that list things under a field: applications, clips, themes. */
export const listWidth = 460;

/** The rows of the tallest list card, the one every list card's top edge is set by. */
const tallestList = 14;

/**
 * The frame of a card WIDTH wide (at font size 12). A list card hangs from the
 * top edge the tallest of them has when centered under the bar, and grows
 * downward only: the launcher, the clipboard, the themes and the menu all open
 * with their field in the same place, and none moves as its list changes. A
 * card that is a sheet instead (the keys) gives the height it RESTs at and is
 * centered by it. No card reaches under the bar, off the screen or behind a
 * phone's keyboard. A screen narrower than the card gets it edge to edge, less
 * the margins; under a finger it hangs from just below the bar, clear of the
 * keyboard that comes up from the bottom.
 */
export function useOverlayFrame(width: number, rest?: number): OverlayFrame {
  const look = useLook();
  const { output } = useSession();
  const remote = useRemote();
  const margin = look.px(config.gapsOut);
  const top = look.barHeight + margin;
  const bottom = output.height - remote.keyboardHeight - margin;
  const room = Math.max(0, bottom - top);
  const wide = Math.min(look.px(width), output.width - 2 * margin);
  const tall = rest ?? cardChrome(look) + fieldHeight(look) + fieldGap(look) + tallestList * rowHeight(look);
  const y = look.touch ? top : top + Math.round((room - Math.min(tall, room)) / 2);
  return { x: Math.round((output.width - wide) / 2), y, width: wide, maxHeight: bottom - y };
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

/** The width of the icon column of rows and of the field. */
export function iconCell(look: Look): number {
  return Math.round(look.px(14) * 1.25);
}

/** The height a card's padding adds to its content. */
export function cardChrome(look: Look): number {
  return 2 * look.size.popupPad;
}

const shown = scale(1);
const away = scale(0.97);

interface OverlayProps {
  frame: OverlayFrame;
  onClose: () => void;
  /** A press of the secondary button on the card, e.g. to go back a level. */
  onSecondaryPress?: () => void;
  /**
   * The card takes its new height at once in this render instead of easing to
   * it: for a list that just lost rows, which are gone at once too.
   */
  snap?: boolean;
  children: ReactNode;
}

/**
 * Where overlays are drawn: the screen, over everything else. It stays while
 * its overlay comes and goes, which is what lets a removed overlay animate out.
 */
export function OverlayLayer({ children }: { children: ReactNode }) {
  return <Screen>{children}</Screen>;
}

/**
 * The scrim and the card, inside an OverlayLayer. Mounted while its surface is
 * open: it fades and scales in, and out the same way when removed. A press on
 * the scrim closes; the keyboard is held for as long as it is mounted.
 */
export function Overlay({ frame, onClose, onSecondaryPress, snap = false, children }: OverlayProps) {
  const look = useLook();
  const { output } = useSession();
  const { color, motion } = look;
  // When the overlay goes, the pointer is in the window under it without having moved: focus
  // stays with the window a launch just opened, or with the one that had it before.
  useLayoutEffect(() => restPointer, []);
  return (
    <FocusScope trap>
      {/* One scrim for every overlay: when one surface opens another, it stays as it is. The desktop under it goes a little out of focus, and the card is what is read. */}
      <Rect
        layoutId="omarchy.scrim"
        width={output.width}
        height={output.height}
        fill={color.scrim}
        blur={6}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ default: motion.popup, fill: motion.theme }}
        onPointerDown={onClose}
      />
      <Card
        variant="menu"
        x={frame.x}
        y={frame.y}
        width={frame.width}
        maxHeight={frame.maxHeight}
        clip
        transform={shown}
        initial={{ opacity: 0, transform: away }}
        exit={{ opacity: 0, transform: away }}
        transition={{
          default: snap ? instant : motion.layout,
          opacity: motion.popup,
          transform: motion.popup,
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
    </FocusScope>
  );
}

/** Which way a key moves a list's selection, and how. */
export type ListKey =
  | { kind: "move"; by: number; wrap: boolean }
  | { kind: "page"; by: number }
  | { kind: "edge"; end: boolean }
  | { kind: "activate" };

/**
 * What a key means to a list under a field: Up and Down (Ctrl+P and Ctrl+N)
 * move by one, Page Up and Page Down by a page, Ctrl+Home and Ctrl+End go to
 * the ends, Return activates. A held key stops at the ends; a fresh press
 * wraps around.
 */
export function listKey(event: StageKeyEvent): ListKey | null {
  const control = event.modifiers.includes("control");
  const letter = control ? event.key.toLowerCase() : "";
  if (event.modifiers.includes("alt") || event.modifiers.includes("logo")) return null;
  if (event.key === "Down" || event.key === "KP_Down" || letter === "n") {
    return { kind: "move", by: 1, wrap: !event.repeat };
  }
  if (event.key === "Up" || event.key === "KP_Up" || letter === "p") {
    return { kind: "move", by: -1, wrap: !event.repeat };
  }
  if (event.key === "Next" || event.key === "Page_Down") return { kind: "page", by: 1 };
  if (event.key === "Prior" || event.key === "Page_Up") return { kind: "page", by: -1 };
  if (control && event.key === "Home") return { kind: "edge", end: false };
  if (control && event.key === "End") return { kind: "edge", end: true };
  if (event.key === "Return" || event.key === "KP_Enter") return { kind: "activate" };
  return null;
}

/** Whether KEY is a modifier going down by itself: the start of a chord, not yet a key of its own. */
export function isModifier(key: string): boolean {
  return /^(Shift|Control|Alt|Meta|Super|Hyper)_[LR]$|^ISO_Level\d|^Caps_Lock$/.test(key);
}

/** The index a list key leads to from SELECTED, among COUNT rows of which PAGE show at once; null to activate. */
export function movedBy(key: ListKey, selected: number, count: number, page: number): number | null {
  if (key.kind === "activate") return null;
  if (count === 0) return 0;
  const last = count - 1;
  if (key.kind === "edge") return key.end ? last : 0;
  if (key.kind === "page") return Math.max(0, Math.min(last, selected + key.by * Math.max(1, page - 1)));
  const next = selected + key.by;
  if (next < 0) return key.wrap ? last : 0;
  if (next > last) return key.wrap ? 0 : last;
  return next;
}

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
  icon: GlyphName;
  /** Pressing the icon, e.g. an arrow that goes back. */
  onIconPress?: () => void;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** A key before the field types it; true if the surface used it. */
  onKey: (event: StageKeyEvent) => boolean;
  /** Tab and Shift+Tab: 1 and -1. */
  onTab: (by: number) => void;
  /** At the field's right end: an action of the surface. */
  trailing?: ReactNode;
}

/**
 * The field at the top of a card: an icon in the rows' icon column, then what
 * is typed. It takes the keyboard when it appears and keeps it: a press
 * elsewhere on the card does not take the caret away.
 */
export function Field({ icon, onIconPress, value, onChange, placeholder, onKey, onTab, trailing }: FieldProps) {
  const look = useLook();
  const inks = useInks();
  const { color, space, size } = look;
  const field = useRef<TextFieldHandle>(null);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const tab = (by: number) => {
    onTab(by);
    field.current?.focus();
  };
  const text = { font: look.font, size: look.type.body, transition: { color: look.motion.theme } };
  return (
    <Box height={fieldHeight(look)} flexDirection="row" alignItems="center" gap={space.lg} paddingX={size.rowPadX} flexShrink={0}>
      <Pressable onPress={onIconPress} disabled={!onIconPress} hitSlop={space.md} style={{ flexShrink: 0 }}>
        {({ hovered }) => <Icon icon={icon} color={hovered ? color.bright : inks.hint} />}
      </Pressable>
      <TextField
        ref={field}
        value={value}
        onChangeText={onChange}
        onKey={onKey}
        onFocusChange={(focused) => {
          // Only a press on the card's own padding gets here; the caret stays.
          if (!focused && mounted.current) field.current?.focus();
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
        textStyle={{ ...text, color: color.bright }}
        // Clear of the caret, which stands on the first letter's place.
        placeholderStyle={{ ...text, color: inks.hint, marginLeft: look.px(3) }}
      />
      <TabStop onTab={() => tab(1)} />
      <TabStop onTab={() => tab(-1)} />
      {trailing}
    </Box>
  );
}
