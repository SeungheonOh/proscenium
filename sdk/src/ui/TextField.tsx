import {
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { Box, Group, Rect, Text } from "../components.js";
import type { Animation } from "../animation.js";
import type { StageKeyEvent, StagePointerEvent, StageWheelEvent } from "../events.js";
import type { Dimension, LayoutBox } from "../layout.js";
import { instant } from "../motion.js";
import { toWireColor } from "../color.js";
import type { WireProps, WireRect } from "../protocol.js";
import type { BoxProps, Style, TextProps } from "../props.js";
import { currentSession, queryText, type Session } from "../session.js";
import { blurAll, useFocusable } from "./focus.js";
import { resolveStyle, StyleSheet, variants, type StateStyle } from "./styles.js";
import { makeStyles } from "./theme.js";

// A native text field drawn by the world:
// - Exact Pango hit-testing, caret geometry, selection highlight rects, and
//   visual-line navigation via the compositor's `text-query` RPC (with a fast
//   synchronous fallback when disconnected).
// - Selection rects drawn behind the text so dragging selection never
//   re-rasterizes glyphs; crisp 2px <Rect> caret that holds solid while typing
//   and blinks smoothly when idle.
// - Click to position, drag to select, double-click word, triple-click line,
//   horizontal/vertical viewport scrolling, and coalesced Undo/Redo.

/** What a field's style functions see. */
export interface TextFieldState {
  focused: boolean;
  focusVisible: boolean;
  hovered: boolean;
  disabled: boolean;
  empty: boolean;
}

/** Ways to move a field's focus from outside: `ref.current?.focus()`. */
export interface TextFieldHandle {
  focus(): void;
  blur(): void;
}

export interface TextFieldProps {
  value: string;
  onChangeText?: (text: string) => void;
  /** Return pressed: the text as it stands. Shift+Return types a new line in a multiline field. */
  onSubmit?: (text: string) => void;
  /** A key before the field acts on it; return true to say it was handled, e.g. Up for history. */
  onKey?: (event: StageKeyEvent) => boolean;
  onFocusChange?: (focused: boolean) => void;
  placeholder?: string;
  /** Wraps, and Shift+Return types a new line. */
  multiline?: boolean;
  /** Lines shown before the field grows no more; its newest lines stay in view. Defaults to 6. */
  maxLines?: number;
  /** Takes the keyboard as soon as it appears. */
  autoFocus?: boolean;
  disabled?: boolean;
  width?: Dimension;
  ref?: Ref<TextFieldHandle>;
  style?: StateStyle<BoxProps, TextFieldState>;
  textStyle?: Style<TextProps>;
  placeholderStyle?: Style<TextProps>;
}

interface TextGeometry {
  width: number;
  height: number;
  caret: { x: number; y: number; height: number; line: number };
  rects: WireRect[];
  lines: { start: number; end: number; y: number; height: number }[];
}

interface UndoEntry {
  value: string;
  caret: number;
  anchor: number | null;
  time: number;
  kind: "insert" | "other";
}

/** Let go of the keyboard if a text field holds it. */
export function blurTextFields(): void {
  blurAll();
}

let fallbackClipboard: string | undefined;

function trySession(): Session | null {
  try {
    return currentSession();
  } catch {
    return null;
  }
}

function readClipboardText(): string | undefined {
  const session = trySession();
  return session ? session.store.clipboard()[0] : fallbackClipboard;
}

function writeClipboardText(text: string): void {
  const session = trySession();
  if (session) session.copy(text);
  else fallbackClipboard = text;
}

const wordChar = /[\p{L}\p{N}_]/u;

function previousWord(text: string, from: number): number {
  let at = from;
  while (at > 0 && !wordChar.test(text[at - 1]!)) at--;
  while (at > 0 && wordChar.test(text[at - 1]!)) at--;
  return at;
}

function nextWord(text: string, from: number): number {
  let at = from;
  while (at < text.length && !wordChar.test(text[at]!)) at++;
  while (at < text.length && wordChar.test(text[at]!)) at++;
  return at;
}

function wordRange(text: string, at: number): [number, number] {
  if (text.length === 0) return [0, 0];
  const idx = Math.min(Math.max(at, 0), text.length - 1);
  if (wordChar.test(text[idx]!)) {
    let start = idx;
    let end = idx + 1;
    while (start > 0 && wordChar.test(text[start - 1]!)) start--;
    while (end < text.length && wordChar.test(text[end]!)) end++;
    return [start, end];
  }
  if (idx > 0 && wordChar.test(text[idx - 1]!)) {
    let start = idx;
    while (start > 0 && wordChar.test(text[start - 1]!)) start--;
    return [start, idx];
  }
  return [idx, idx + 1];
}

/** Where a character starts that is not inside a surrogate pair, going BACK or forward from AT. */
function characterEdge(text: string, at: number, back: boolean): number {
  const step = back ? -1 : 1;
  let next = at + step;
  const code = text.charCodeAt(back ? next : at);
  if (back && code >= 0xdc00 && code <= 0xdfff && next > 0) next--;
  if (!back && code >= 0xd800 && code <= 0xdbff && next < text.length) next++;
  return Math.min(Math.max(next, 0), text.length);
}

function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", at - 1) + 1;
}

function lineEnd(text: string, at: number): number {
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end;
}

/** Text whose control characters say nothing a field can type. */
function typed(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

function mergeStyle(style: Style<TextProps> | undefined, out: Partial<TextProps> = {}): Partial<TextProps> {
  if (!style) return out;
  if (Array.isArray(style)) {
    for (const item of style) mergeStyle(item as Style<TextProps>, out);
    return out;
  }
  return Object.assign(out, style);
}

function toWireTextProps(text: string, merged: Partial<TextProps>, wrapWidth?: number): WireProps {
  const props: WireProps = { text };
  if (merged.font !== undefined) props.font = merged.font;
  if (merged.size !== undefined) props.fontSize = merged.size;
  if (merged.weight !== undefined) {
    props.fontWeight = merged.weight === "bold" ? 700 : merged.weight === "normal" ? 400 : merged.weight;
  }
  if (merged.italic !== undefined) props.italic = merged.italic;
  if (merged.align !== undefined) props.align = merged.align;
  if (merged.lineHeight !== undefined) props.lineHeight = merged.lineHeight;
  if (merged.color !== undefined) props.color = toWireColor(merged.color);
  if (wrapWidth !== undefined && wrapWidth > 0) props.width = wrapWidth;
  return props;
}

/** Proportional fallback character width when a glyph hasn't been measured yet. */
function estimateCharWidth(ch: string, fontSize: number, learned?: Map<string, number>): number {
  const cached = learned?.get(ch);
  if (cached !== undefined) return cached;
  if (ch === " ") return fontSize * 0.28;
  if (ch === "\t") return fontSize * 1.4;
  if ("ilI!|'.,:;tfjr".includes(ch)) return fontSize * 0.31;
  if ("mwMW@%".includes(ch)) return fontSize * 0.84;
  if (ch >= "A" && ch <= "Z") return fontSize * 0.66;
  return fontSize * 0.54;
}

function estimateStringWidth(s: string, fontSize: number, learned?: Map<string, number>): number {
  let w = 0;
  for (let i = 0; i < s.length; i++) w += estimateCharWidth(s[i]!, fontSize, learned);
  return w;
}

interface QueriedSnapshot {
  value: string;
  caret: number;
  geom: TextGeometry;
}

/**
 * Predicts instantaneous caret geometry between async Pango `queryText` round-trips so fast
 * typing never leaves the cursor lagging behind newly rendered characters.
 */
function predictGeometry(
  snap: QueriedSnapshot | null,
  value: string,
  caret: number,
  selection: readonly [number, number] | null,
  fontSize: number,
  linePitch: number,
  multiline: boolean,
  learned: Map<string, number>,
): TextGeometry {
  if (value === "") {
    return {
      width: 0,
      height: linePitch,
      caret: { x: 0, y: 0, height: linePitch, line: 0 },
      rects: [],
      lines: [{ start: 0, end: 0, y: 0, height: linePitch }],
    };
  }
  if (!snap) {
    return fallbackGeometry(value, fontSize, linePitch, caret, selection);
  }
  if (snap.value === value && snap.caret === caret && selection !== null) {
    return snap.geom;
  }
  if (snap.value === value && snap.caret === caret && selection === null) {
    return snap.geom.rects.length === 0 ? snap.geom : { ...snap.geom, rects: [] };
  }

  // Same-line fast path (covers single-line typing/backspace/arrows and multiline within one line):
  const prevPrefix = snap.value.slice(0, snap.caret);
  const curPrefix = value.slice(0, caret);
  const prevLineStart = prevPrefix.lastIndexOf("\n") + 1;
  const curLineStart = curPrefix.lastIndexOf("\n") + 1;
  const sameLine =
    !multiline ||
    (prevPrefix.slice(0, prevLineStart) === curPrefix.slice(0, curLineStart) &&
      !curPrefix.slice(curLineStart).includes("\n"));

  if (sameLine) {
    const prevLineBefore = prevPrefix.slice(prevLineStart);
    const curLineBefore = curPrefix.slice(curLineStart);
    let predictedX = snap.geom.caret.x;
    if (curLineBefore.startsWith(prevLineBefore)) {
      predictedX += estimateStringWidth(curLineBefore.slice(prevLineBefore.length), fontSize, learned);
    } else if (prevLineBefore.startsWith(curLineBefore)) {
      predictedX = Math.max(
        0,
        predictedX - estimateStringWidth(prevLineBefore.slice(curLineBefore.length), fontSize, learned),
      );
    } else {
      predictedX = estimateStringWidth(curLineBefore, fontSize, learned);
    }
    const predictedW = Math.max(predictedX, snap.geom.width + (predictedX - snap.geom.caret.x));
    return {
      ...snap.geom,
      width: Math.max(0, predictedW),
      caret: { ...snap.geom.caret, x: predictedX },
      rects: selection ? snap.geom.rects : [],
    };
  }

  return fallbackGeometry(value, fontSize, linePitch, caret, selection);
}

/** Synchronous fallback geometry when running outside a live compositor (e.g. unit tests). */
function fallbackGeometry(
  text: string,
  fontSize: number,
  linePitch: number,
  caret: number,
  selection: readonly [number, number] | null,
): TextGeometry {
  const advance = fontSize * 0.55;
  const rawLines = text.split("\n");
  const lines: { start: number; end: number; y: number; height: number }[] = [];
  let offset = 0;
  let caretInfo = { x: 0, y: 0, height: linePitch, line: 0 };
  const rects: WireRect[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const content = rawLines[i]!;
    const start = offset;
    const end = offset + content.length;
    const y = i * linePitch;
    lines.push({ start, end, y, height: linePitch });
    if (caret >= start && caret <= end) {
      caretInfo = { x: (caret - start) * advance, y, height: linePitch, line: i };
    }
    if (selection) {
      const s0 = Math.max(selection[0], start);
      const s1 = Math.min(selection[1], end);
      if (s0 < s1) {
        rects.push({
          x: (s0 - start) * advance,
          y,
          width: (s1 - s0) * advance,
          height: linePitch,
        });
      } else if (selection[0] <= start && selection[1] > end && start === end) {
        rects.push({ x: 0, y, width: Math.max(4, fontSize * 0.35), height: linePitch });
      }
    }
    offset = end + 1;
  }
  const width = Math.max(...rawLines.map((l) => l.length * advance), 0);
  return { width, height: rawLines.length * linePitch, caret: caretInfo, rects, lines };
}

function fallbackHit(text: string, fontSize: number, linePitch: number, x: number, y: number): number {
  const advance = fontSize * 0.55;
  const rawLines = text.split("\n");
  const lineIndex = Math.min(Math.max(Math.floor(y / Math.max(linePitch, 1)), 0), rawLines.length - 1);
  let start = 0;
  for (let i = 0; i < lineIndex; i++) start += rawLines[i]!.length + 1;
  const line = rawLines[lineIndex]!;
  const col = Math.min(Math.max(Math.round(x / Math.max(advance, 1)), 0), line.length);
  return start + col;
}

const caretBlink: Animation = {
  opacity: [1, 1, 0, 0, 1],
  offsets: [0, 0.48, 0.52, 0.96, 1],
  duration: 1.06,
  iterations: Infinity,
};

const useStyles = makeStyles(({ colors, type, radii, motion }) => ({
  field: variants({
    base: {
      flexDirection: "column",
      paddingX: 11,
      paddingY: 7,
      radius: radii.md,
      fill: colors.hover,
      border: { width: 1, color: colors.line },
      transition: motion.pop,
      clip: true,
    },
    variants: {
      focused: { true: { fill: colors.raised, border: { width: 1.5, color: colors.accent } }, false: {} },
      focusVisible: { true: { border: { width: 1.5, color: colors.focusRing } }, false: {} },
      hovered: { true: {}, false: {} },
      disabled: { true: { opacity: 0.4 }, false: {} },
    },
    defaults: { focused: false, focusVisible: false, hovered: false, disabled: false },
    compound: [{ when: { focused: false, hovered: true }, style: { fill: colors.press, border: { width: 1, color: colors.controlHover } } }],
  }),
  ...StyleSheet.create({
    viewport: { clip: true, flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 18 },
    singleViewport: { flexDirection: "row", alignItems: "flex-start" },
    scroller: { flexDirection: "column", alignSelf: "stretch", flexShrink: 0 },
    // Position absolute without width/right so Yoga measures single-line <Text> with
    // MeasureMode.Undefined (full unconstrained natural width) instead of wrapping at viewportWidth.
    singleScroller: { position: "absolute", flexDirection: "row", alignItems: "flex-start" },
    text: { ...type.body, color: colors.ink },
    placeholder: { ...type.body, color: colors.faint },
    selection: { position: "absolute", radius: 2, fill: colors.selection },
    caret: { position: "absolute", width: 2, radius: 1, fill: colors.accent },
    hit: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%" },
  }),
  colors,
  type,
  motion,
  linePitch: Math.round((type.body.size ?? 13) * (type.body.lineHeight ?? 18 / 13)),
}));

/**
 * A native text field: `<TextField value={text} onChangeText={setText} onSubmit={send} multiline />`.
 * Supports click-to-place caret, drag/double-click/triple-click selection, blinking caret,
 * horizontal/vertical overflow scrolling, visual-line Up/Down navigation, Undo/Redo, and Tab traversal.
 */
export const TextField = memo(function TextField({
  value,
  onChangeText,
  onSubmit,
  onKey,
  onFocusChange,
  placeholder,
  multiline = false,
  maxLines = 6,
  autoFocus = false,
  disabled = false,
  width,
  ref,
  style,
  textStyle,
  placeholderStyle,
}: TextFieldProps) {
  const styles = useStyles();

  const [caret, setCaret] = useState(value.length);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const [viewport, setViewport] = useState<LayoutBox | null>(null);
  const [scrollX, setScrollX] = useState(0);
  const [scrollY, setScrollY] = useState(0);
  const [solidCaret, setSolidCaret] = useState(true);
  const [queried, setQueried] = useState<QueriedSnapshot | null>(null);

  const known = useRef(value);
  const preferredX = useRef<number | null>(null);
  const dragAnchor = useRef<number | null>(null);
  const querySeq = useRef(0);
  const appliedSeq = useRef(0);
  const charWidths = useRef(new Map<string, number>());
  const prevMeasured = useRef<QueriedSnapshot | null>(null);
  const hitSeq = useRef(0);
  const blinkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const undoStack = useRef<UndoEntry[]>([]);
  const redoStack = useRef<UndoEntry[]>([]);

  const clampedCaret = Math.min(caret, value.length);
  const clampedAnchor = anchor === null ? null : Math.min(anchor, value.length);
  const selection = clampedAnchor === null || clampedAnchor === clampedCaret
    ? null
    : ([Math.min(clampedAnchor, clampedCaret), Math.max(clampedAnchor, clampedCaret)] as const);

  const mergedText = useMemo(() => mergeStyle([styles.text, textStyle]), [styles.text, textStyle]);
  const fontSize = mergedText.size ?? styles.type.body.size ?? 13;
  const linePitch = Math.round(fontSize * (mergedText.lineHeight ?? styles.type.body.lineHeight ?? 18 / 13));
  const viewportWidth = viewport?.width ?? 0;
  const viewportHeight = viewport?.height ?? 0;
  const wrapWidth = multiline && viewportWidth > 0 ? viewportWidth : undefined;

  const wireProps = useMemo(
    () => toWireTextProps(value, mergedText, wrapWidth),
    [value, mergedText, wrapWidth],
  );

  const pulseCaret = () => {
    setSolidCaret(true);
    clearTimeout(blinkTimer.current);
    blinkTimer.current = setTimeout(() => setSolidCaret(false), 450);
  };

  useEffect(() => () => clearTimeout(blinkTimer.current), []);

  useEffect(() => {
    if (known.current === value) return;
    known.current = value;
    setCaret(value.length);
    setAnchor(null);
    preferredX.current = null;
  }, [value]);

  const latest = useRef({
    value,
    caret: clampedCaret,
    anchor: clampedAnchor,
    scrollX,
    scrollY,
    viewport,
    wireProps,
    queried,
    onChangeText,
    onSubmit,
    onKey,
  });
  latest.current = {
    value,
    caret: clampedCaret,
    anchor: clampedAnchor,
    scrollX,
    scrollY,
    viewport,
    wireProps,
    queried,
    onChangeText,
    onSubmit,
    onKey,
  };

  const applyEdit = (
    nextText: string,
    nextCaret: number,
    nextAnchor: number | null = null,
    kind: UndoEntry["kind"] = "other",
  ) => {
    const cur = latest.current;
    const now = performance.now();
    const top = undoStack.current.at(-1);
    if (
      kind === "insert" &&
      top &&
      top.kind === "insert" &&
      now - top.time < 500 &&
      nextText.length === cur.value.length + 1
    ) {
      top.time = now;
    } else {
      undoStack.current.push({
        value: cur.value,
        caret: cur.caret,
        anchor: cur.anchor,
        time: now,
        kind,
      });
      if (undoStack.current.length > 100) undoStack.current.shift();
    }
    redoStack.current = [];
    known.current = nextText;
    preferredX.current = null;
    setCaret(nextCaret);
    setAnchor(nextAnchor);
    pulseCaret();
    cur.onChangeText?.(nextText);
  };

  const moveCaret = (to: number, select: boolean, keepPreferredX = false) => {
    const cur = latest.current;
    if (!keepPreferredX) preferredX.current = null;
    setAnchor(select ? (cur.anchor ?? cur.caret) : null);
    setCaret(to);
    pulseCaret();
  };

  const moveVertical = (down: boolean, select: boolean) => {
    const cur = latest.current;
    const text = cur.value;
    const geom = cur.queried?.geom ?? null;
    if (geom && geom.lines.length > 0) {
      const targetLineIdx = geom.caret.line + (down ? 1 : -1);
      if (targetLineIdx < 0) {
        moveCaret(0, select);
        return;
      }
      if (targetLineIdx >= geom.lines.length) {
        moveCaret(text.length, select);
        return;
      }
      const x = preferredX.current ?? geom.caret.x;
      preferredX.current = x;
      const targetLine = geom.lines[targetLineIdx]!;
      const q = queryText(cur.wireProps, { point: [x, targetLine.y + targetLine.height * 0.5] });
      if (q) {
        const seq = ++hitSeq.current;
        void q.then((res) => {
          if (seq === hitSeq.current && res.hit !== undefined) {
            moveCaret(res.hit, select, true);
          }
        }).catch(() => undefined);
        return;
      }
    }
    // Logical line fallback
    const start = lineStart(text, cur.caret);
    const column = cur.caret - start;
    if (!down) {
      if (start === 0) return moveCaret(0, select);
      const above = lineStart(text, start - 1);
      return moveCaret(Math.min(above + column, start - 1), select);
    }
    const end = lineEnd(text, cur.caret);
    if (end === text.length) return moveCaret(text.length, select);
    return moveCaret(Math.min(end + 1 + column, lineEnd(text, end + 1)), select);
  };

  const focus = useFocusable({
    disabled,
    autoFocus,
    onFocusChange: (isFocused) => {
      if (isFocused) pulseCaret();
      else {
        setAnchor(null);
        dragAnchor.current = null;
      }
      onFocusChange?.(isFocused);
    },
    onKeyDown: (event) => {
      if (!event.pressed) return false;
      if (latest.current.onKey?.(event)) return true;
      // Let Tab / Shift+Tab bubble up to FocusScope for focus traversal.
      if (event.key === "Tab" || event.key === "ISO_Left_Tab") return false;

      const { value: text, caret: curCaret, anchor: curAnchor } = latest.current;
      const modifiers = new Set(event.modifiers);
      const ctrl = modifiers.has("control");
      const alt = modifiers.has("alt");
      const shift = modifiers.has("shift");
      const wordMod = ctrl || alt;
      const [from, to] = curAnchor === null
        ? [curCaret, curCaret]
        : [Math.min(curAnchor, curCaret), Math.max(curAnchor, curCaret)];

      const insert = (words: string, kind: UndoEntry["kind"] = "other") =>
        applyEdit(text.slice(0, from) + words + text.slice(to), from + words.length, null, kind);

      switch (event.key) {
        case "Return":
        case "KP_Enter":
          if (multiline && shift) insert("\n");
          else latest.current.onSubmit?.(text);
          return true;
        case "Escape":
          return false;
        case "BackSpace":
          if (from !== to) insert("");
          else if (curCaret > 0) {
            const start = wordMod ? previousWord(text, curCaret) : characterEdge(text, curCaret, true);
            applyEdit(text.slice(0, start) + text.slice(curCaret), start);
          }
          return true;
        case "Delete":
        case "KP_Delete":
          if (from !== to) insert("");
          else if (curCaret < text.length) {
            const end = wordMod ? nextWord(text, curCaret) : characterEdge(text, curCaret, false);
            applyEdit(text.slice(0, curCaret) + text.slice(end), curCaret);
          }
          return true;
        case "Left":
        case "KP_Left":
          if (from !== to && !shift) moveCaret(from, false);
          else moveCaret(wordMod ? previousWord(text, curCaret) : characterEdge(text, curCaret, true), shift);
          return true;
        case "Right":
        case "KP_Right":
          if (from !== to && !shift) moveCaret(to, false);
          else moveCaret(wordMod ? nextWord(text, curCaret) : characterEdge(text, curCaret, false), shift);
          return true;
        case "Home":
        case "KP_Home":
          moveCaret(ctrl ? 0 : lineStart(text, curCaret), shift);
          return true;
        case "End":
        case "KP_End":
          moveCaret(ctrl ? text.length : lineEnd(text, curCaret), shift);
          return true;
        case "Up":
        case "Down":
          moveVertical(event.key === "Down", shift);
          return true;
      }

      if (ctrl) {
        const key = event.key.toLowerCase();
        if (key === "a") {
          setAnchor(0);
          setCaret(text.length);
          pulseCaret();
        } else if ((key === "c" || key === "x") && from !== to) {
          writeClipboardText(text.slice(from, to));
          if (key === "x") insert("");
        } else if (key === "v") {
          const clip = readClipboardText();
          if (clip !== undefined) {
            const pasted = typed(multiline ? clip : clip.replace(/\s*\n\s*/g, " "));
            insert(pasted);
          }
        } else if (key === "z" && !shift) {
          const entry = undoStack.current.pop();
          if (entry) {
            redoStack.current.push({ value: text, caret: curCaret, anchor: curAnchor, time: performance.now(), kind: "other" });
            known.current = entry.value;
            setCaret(entry.caret);
            setAnchor(entry.anchor);
            pulseCaret();
            latest.current.onChangeText?.(entry.value);
          }
        } else if ((key === "z" && shift) || key === "y") {
          const entry = redoStack.current.pop();
          if (entry) {
            undoStack.current.push({ value: text, caret: curCaret, anchor: curAnchor, time: performance.now(), kind: "other" });
            known.current = entry.value;
            setCaret(entry.caret);
            setAnchor(entry.anchor);
            pulseCaret();
            latest.current.onChangeText?.(entry.value);
          }
        }
        return true;
      }

      if (alt || modifiers.has("logo")) return false;
      const words = typed(event.text);
      if (words) {
        insert(words, words.length === 1 && from === to ? "insert" : "other");
        return true;
      }
      return false;
    },
  });

  useImperativeHandle(
    ref,
    () => ({
      focus: () => focus.focus("keyboard"),
      blur: () => focus.blur(),
    }),
    [focus],
  );

  useEffect(() => {
    charWidths.current.clear();
  }, [fontSize, mergedText.font, mergedText.weight]);

  // Query compositor for exact Pango caret/selection/line geometry whenever content or selection changes.
  useEffect(() => {
    const req = queryText(wireProps, {
      caret: clampedCaret,
      selection: selection ? [selection[0], selection[1]] : undefined,
      lines: true,
    });
    if (!req) {
      setQueried(null);
      return;
    }
    const seq = ++querySeq.current;
    const reqValue = value;
    const reqCaret = clampedCaret;
    void req.then((res) => {
      // Never drop newer intermediate responses while typing fast — only ignore out-of-order older ones.
      if (seq < appliedSeq.current) return;
      appliedSeq.current = seq;
      const nextGeom: TextGeometry = {
        width: res.width,
        height: res.height,
        caret: res.caret ?? { x: 0, y: 0, height: linePitch, line: 0 },
        rects: res.rects ?? [],
        lines: res.lines ?? [],
      };
      // Learn exact Pango glyph advance from single-character edits on the same line.
      const prev = prevMeasured.current;
      if (
        prev &&
        prev.geom.caret.line === nextGeom.caret.line &&
        reqCaret === prev.caret + 1 &&
        reqValue.length === prev.value.length + 1 &&
        reqValue.slice(0, prev.caret) === prev.value.slice(0, prev.caret)
      ) {
        const ch = reqValue[prev.caret]!;
        const delta = nextGeom.caret.x - prev.geom.caret.x;
        if (delta > 0.5 && delta < fontSize * 1.8) {
          charWidths.current.set(ch, delta);
        }
      }
      const nextSnap: QueriedSnapshot = { value: reqValue, caret: reqCaret, geom: nextGeom };
      prevMeasured.current = nextSnap;
      setQueried(nextSnap);
    }).catch(() => undefined);
  }, [wireProps, clampedCaret, selection?.[0], selection?.[1], linePitch, value, fontSize]);

  const geom = useMemo(
    () =>
      predictGeometry(
        queried,
        value,
        clampedCaret,
        selection,
        fontSize,
        linePitch,
        multiline,
        charWidths.current,
      ),
    [queried, value, clampedCaret, selection, fontSize, linePitch, multiline],
  );

  // Keep caret inside viewport synchronously during render (no 1-frame lag at the right/bottom edge)
  // and persist the settled offset into state for subsequent pointer hits and navigation.
  let effectiveScrollX = scrollX;
  let effectiveScrollY = scrollY;
  if (focus.focused && viewportWidth > 0 && viewportHeight > 0) {
    if (!multiline) {
      const margin = 4;
      const cx = geom.caret.x;
      if (cx < effectiveScrollX) effectiveScrollX = Math.max(0, Math.floor(cx - margin));
      else if (cx + 2 > effectiveScrollX + viewportWidth) effectiveScrollX = Math.ceil(cx + 2 - viewportWidth + margin);
      else if (geom.width <= viewportWidth) effectiveScrollX = 0;
    } else {
      const cy = geom.caret.y;
      const ch = geom.caret.height;
      if (cy < effectiveScrollY) effectiveScrollY = Math.max(0, Math.floor(cy));
      else if (cy + ch > effectiveScrollY + viewportHeight) effectiveScrollY = Math.ceil(cy + ch - viewportHeight);
      else if (geom.height <= viewportHeight) effectiveScrollY = 0;
    }
  }

  useEffect(() => {
    if (effectiveScrollX !== scrollX) setScrollX(effectiveScrollX);
    if (effectiveScrollY !== scrollY) setScrollY(effectiveScrollY);
  }, [effectiveScrollX, effectiveScrollY, scrollX, scrollY]);

  const resolveHit = (localX: number, localY: number, apply: (index: number) => void) => {
    const vp = latest.current.viewport;
    const px = localX - (vp?.x ?? 10) + (multiline ? 0 : latest.current.scrollX);
    const py = localY - (vp?.y ?? 7) + (multiline ? latest.current.scrollY : 0);
    const req = queryText(latest.current.wireProps, { point: [px, py] });
    if (!req) {
      apply(fallbackHit(latest.current.value, fontSize, linePitch, px, py));
      return;
    }
    const seq = ++hitSeq.current;
    void req.then((res) => {
      if (seq === hitSeq.current && res.hit !== undefined) apply(res.hit);
    }).catch(() => undefined);
  };

  const handlePointerDown = (event: StagePointerEvent) => {
    if (disabled || (event.button ?? 272) !== 272) return;
    focus.markPressed();
    focus.focus("pointer");
    pulseCaret();
    preferredX.current = null;
    const clicks = event.clickCount ?? 1;
    const shift = event.modifiers.includes("shift");

    resolveHit(event.localX, event.localY, (hit) => {
      const cur = latest.current;
      if (clicks >= 3) {
        const line = cur.queried?.geom.lines.find((l) => hit >= l.start && hit <= l.end);
        const start = line ? line.start : lineStart(cur.value, hit);
        const end = line ? line.end : lineEnd(cur.value, hit);
        dragAnchor.current = null;
        setAnchor(start);
        setCaret(end);
      } else if (clicks === 2) {
        const [start, end] = wordRange(cur.value, hit);
        dragAnchor.current = null;
        setAnchor(start);
        setCaret(end);
      } else if (shift) {
        const a = cur.anchor ?? cur.caret;
        dragAnchor.current = a;
        setAnchor(a);
        setCaret(hit);
      } else {
        dragAnchor.current = hit;
        setAnchor(null);
        setCaret(hit);
      }
    });
  };

  const handlePointerMove = (event: StagePointerEvent) => {
    if (dragAnchor.current === null) return;
    resolveHit(event.localX, event.localY, (hit) => {
      if (dragAnchor.current === null) return;
      setAnchor(dragAnchor.current === hit ? null : dragAnchor.current);
      setCaret(hit);
    });
  };

  const handleWheel = (event: StageWheelEvent) => {
    if (!multiline || event.orientation !== "vertical") return;
    const maxY = Math.max(0, Math.round(geom.height - viewportHeight));
    if (maxY <= 0) return;
    event.stopPropagation();
    const step = event.source === "wheel" || event.source === "wheel-tilt"
      ? (event.discrete ? event.discrete / 120 : event.delta / 15) * 36
      : event.delta;
    setScrollY((y) => Math.round(Math.min(Math.max(y + step, 0), maxY)));
  };

  const state: TextFieldState = {
    focused: focus.focused,
    focusVisible: focus.focusVisible,
    hovered: hovered && !disabled,
    disabled,
    empty: value === "",
  };

  return (
    <Box
      style={[styles.field(state), resolveStyle(style, state)]}
      width={width}
      maxHeight={multiline ? linePitch * maxLines + 14 : undefined}
      onWheel={multiline ? handleWheel : undefined}
    >
      <Box style={[styles.viewport, !multiline && styles.singleViewport]} height={multiline ? undefined : linePitch} onLayout={setViewport}>
        <Box
          style={multiline ? styles.scroller : styles.singleScroller}
          x={multiline ? 0 : -effectiveScrollX}
          y={multiline ? -effectiveScrollY : 0}
          transition={instant}
        >
          {focus.focused && geom.rects.map((rect, index) => (
            <Rect
              key={`sel-${index}`}
              style={styles.selection}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
            />
          ))}
          {value === "" && placeholder !== undefined ? (
            <Text style={[styles.placeholder, placeholderStyle]} maxLines={multiline ? undefined : 1}>
              {placeholder}
            </Text>
          ) : (
            <Text
              style={[styles.text, textStyle]}
              flexShrink={multiline ? 1 : 0}
              width={multiline && viewportWidth > 0 ? viewportWidth : undefined}
            >
              {value || " "}
            </Text>
          )}
          {focus.focused && (
            <Rect
              style={styles.caret}
              x={Math.round(geom.caret.x)}
              y={Math.round(geom.caret.y)}
              height={Math.max(12, Math.round(geom.caret.height))}
              opacity={1}
              transition={instant}
              animate={solidCaret ? undefined : caretBlink}
            />
          )}
        </Box>
      </Box>
      <Group
        style={styles.hit}
        cursor={disabled ? undefined : "text"}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={handlePointerDown}
        onPointerMove={dragAnchor.current !== null ? handlePointerMove : undefined}
        onPointerUp={() => { dragAnchor.current = null; }}
      />
    </Box>
  );
});
