import { useEffect, useRef, useState } from "react";
import { Box, Rect, Text } from "../components.js";
import { toWireColor } from "../color.js";
import type { StageKeyEvent, StagePointerEvent } from "../events.js";
import type { WireProps, WireRect } from "../protocol.js";
import type { Style, TextProps } from "../props.js";
import { currentSession, queryText } from "../session.js";
import { useFocusable } from "./focus.js";
import { useTheme } from "./theme.js";

function flattenTextStyle(style: Style<TextProps> | undefined, out: Partial<TextProps> = {}): Partial<TextProps> {
  if (!style) return out;
  if (Array.isArray(style)) {
    for (const item of style) flattenTextStyle(item, out);
  } else if (typeof style === "object") {
    Object.assign(out, style);
  }
  return out;
}

export interface SelectableTextProps extends Omit<TextProps, "children"> {
  children: string;
  style?: Style<TextProps>;
  /** Called after the user copies selected text via Ctrl+C / Super+C. */
  onCopy?: (copied: string) => void;
}

function wordBounds(text: string, index: number): [number, number] {
  const isWord = (c: string) => /[\w$-]/.test(c);
  const clamped = Math.max(0, Math.min(index, text.length));
  if (clamped < text.length && isWord(text[clamped]!)) {
    let a = clamped;
    let b = clamped;
    while (a > 0 && isWord(text[a - 1]!)) a--;
    while (b < text.length && isWord(text[b]!)) b++;
    return [a, b];
  }
  return [clamped, Math.min(text.length, clamped + 1)];
}

function lineBounds(text: string, index: number): [number, number] {
  const clamped = Math.max(0, Math.min(index, text.length));
  let a = text.lastIndexOf("\n", Math.max(0, clamped - 1));
  a = a < 0 ? 0 : a + 1;
  let b = text.indexOf("\n", clamped);
  b = b < 0 ? text.length : b;
  return [a, b];
}

function plainTextForMarkup(text: string, markup?: boolean): string {
  if (!markup) return text;
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Native GPU-rendered selectable text: click-drag to highlight, double-click word,
 * triple-click line, Ctrl+A to select all, and Ctrl+C / Super+C to copy to clipboard.
 * Uses the compositor's exact Pango `text-query` RPC so selection rects align to the pixel
 * behind the text without re-rasterizing glyphs.
 */
export function SelectableText({
  children,
  style,
  onCopy,
  ...textProps
}: SelectableTextProps) {
  const theme = useTheme();
  const [anchor, setAnchor] = useState(0);
  const [caret, setCaret] = useState(0);
  const [rects, setRects] = useState<WireRect[]>([]);
  const [boxWidth, setBoxWidth] = useState<number | undefined>(undefined);
  const draggingRef = useRef(false);
  const selRef = useRef({ anchor: 0, caret: 0, plain: plainTextForMarkup(children, textProps.markup) });
  selRef.current = { anchor, caret, plain: plainTextForMarkup(children, textProps.markup) };

  const handleKeyDown = (event: StageKeyEvent): boolean | void => {
    if (!event.pressed) return false;
    const mod = event.modifiers.includes("control") || event.modifiers.includes("logo");
    const { anchor: a, caret: c, plain: txt } = selRef.current;
    const s0 = Math.min(a, c);
    const s1 = Math.max(a, c);
    if (mod && (event.key === "c" || event.key === "C") && s1 > s0) {
      const slice = txt.slice(s0, s1);
      try {
        currentSession().copy(slice);
      } catch {
        // Headless test environment without an active compositor session.
      }
      onCopy?.(slice);
      return true;
    }
    if (mod && (event.key === "a" || event.key === "A")) {
      setAnchor(0);
      setCaret(txt.length);
      return true;
    }
    if (event.key === "Escape" && s1 > s0) {
      setAnchor(c);
      return true;
    }
    return false;
  };

  const focus = useFocusable({ onKeyDown: handleKeyDown });

  const resolved: Partial<TextProps> = { ...flattenTextStyle(style), ...textProps };
  const hitSeqRef = useRef(0);
  const wireStyle = (): WireProps => {
    const out: WireProps = { text: children };
    if (resolved.markup !== undefined) out.markup = resolved.markup;
    if (resolved.font !== undefined) out.font = resolved.font;
    if (resolved.size !== undefined) out.fontSize = resolved.size;
    if (resolved.weight !== undefined) {
      out.fontWeight =
        resolved.weight === "bold" ? 700 : resolved.weight === "normal" ? 400 : resolved.weight;
    }
    if (resolved.italic !== undefined) out.italic = resolved.italic;
    if (resolved.lineHeight !== undefined) out.lineHeight = resolved.lineHeight;
    if (resolved.align !== undefined) out.align = resolved.align;
    if (resolved.maxLines !== undefined) out.maxLines = resolved.maxLines;
    if (resolved.color !== undefined) out.color = toWireColor(resolved.color);
    const w = typeof resolved.width === "number" ? resolved.width : boxWidth;
    if (w !== undefined && w > 0) out.width = w;
    return out;
  };

  const selStart = Math.min(anchor, caret);
  const selEnd = Math.max(anchor, caret);
  const hasSelection = focus.focused && selEnd > selStart;

  useEffect(() => {
    if (!hasSelection) {
      setRects([]);
      return;
    }
    const req = queryText(wireStyle(), { selection: [selStart, selEnd] });
    if (!req) return;
    let alive = true;
    void req.then((res) => {
      if (alive) setRects(res.rects ?? []);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hasSelection, selStart, selEnd, children, boxWidth, resolved.size, resolved.font]);

  const hitIndexAt = async (localX: number, localY: number): Promise<number> => {
    const req = queryText(wireStyle(), {
      point: [Math.max(0, localX), Math.max(0, localY)],
    });
    if (!req) {
      const charW = Math.max(6, (resolved.size ?? 13) * 0.56);
      return Math.max(0, Math.min(children.length, Math.round(localX / charW)));
    }
    const res = await req;
    return Math.max(0, Math.min(children.length, res.hit ?? 0));
  };

  const handlePointerDown = (event: StagePointerEvent) => {
    if ((event.button ?? 272) !== 272) return;
    focus.markPressed();
    focus.focus("pointer");
    draggingRef.current = true;
    const lx = event.localX;
    const ly = event.localY;
    const shift = event.modifiers.includes("shift");
    const clicks = event.clickCount ?? 1;
    const seq = ++hitSeqRef.current;
    void hitIndexAt(lx, ly).then((idx) => {
      if (hitSeqRef.current !== seq) return;
      if (clicks >= 3) {
        const [a, b] = lineBounds(children, idx);
        setAnchor(a);
        setCaret(b);
        draggingRef.current = false;
      } else if (clicks === 2) {
        const [a, b] = wordBounds(children, idx);
        setAnchor(a);
        setCaret(b);
        draggingRef.current = false;
      } else if (shift) {
        setCaret(idx);
      } else {
        setAnchor(idx);
        setCaret(idx);
      }
    });
  };

  const handlePointerMove = (event: StagePointerEvent) => {
    if (!draggingRef.current) return;
    const seq = ++hitSeqRef.current;
    void hitIndexAt(event.localX, event.localY).then((idx) => {
      if (draggingRef.current && hitSeqRef.current === seq) setCaret(idx);
    });
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <Box
      cursor="text"
      onLayout={(l) => {
        if (l.width > 0 && l.width !== boxWidth) setBoxWidth(l.width);
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {rects.map((r, i) => (
        <Rect
          key={i}
          position="absolute"
          x={r.x}
          y={r.y}
          width={Math.max(2, r.width)}
          height={Math.max(10, r.height)}
          radius={2}
          fill={theme.colors.accentSoft}
          interactive={false}
        />
      ))}
      <Text {...textProps} style={style} interactive={false}>
        {children}
      </Text>
    </Box>
  );
}
