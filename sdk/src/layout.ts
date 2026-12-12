// Flexbox layout with Yoga, the engine behind React Native and Ink.
//
// A <Box> lays out its children like a `display: flex` div. Layout runs in the
// director at each commit and reaches the compositor as plain x/y/width/height,
// so a node's `transition` animates layout changes like any other. Text sizes
// come from the compositor's own Pango measurements: a commit whose text is not
// measured yet waits for them (one round trip), so text never jumps into place.

import Yoga, {
  Align,
  Direction,
  Display,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  PositionType,
  Wrap,
  type Node,
} from "yoga-layout";
import type { WireProps, WireValue } from "./protocol.js";

/** A node's box in its parent's space, in logical pixels. */
export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Logical pixels, or a percentage of the parent Box. */
export type Dimension = number | `${number}%`;
type Length = Dimension | "auto";

/** How a node sizes and places itself inside a <Box>. */
export interface FlexItemProps {
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: Length;
  alignSelf?: "auto" | "flex-start" | "center" | "flex-end" | "stretch" | "baseline";
  /** "absolute" takes the node out of the flow; `x`/`y` then place it in its parent. */
  position?: "relative" | "absolute";
  minWidth?: Dimension;
  minHeight?: Dimension;
  maxWidth?: Dimension;
  maxHeight?: Dimension;
  aspectRatio?: number;
  margin?: number;
  marginX?: number;
  marginY?: number;
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  /** "none" removes the node from layout and hides it. */
  display?: "flex" | "none";
}

/** How a <Box> arranges its children; the defaults are the web's. */
export interface FlexContainerProps extends FlexItemProps {
  flexDirection?: "row" | "column" | "row-reverse" | "column-reverse";
  flexWrap?: "nowrap" | "wrap" | "wrap-reverse";
  justifyContent?:
    | "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly";
  alignItems?: "flex-start" | "center" | "flex-end" | "stretch" | "baseline";
  alignContent?:
    | "flex-start" | "center" | "flex-end" | "stretch" | "space-between" | "space-around";
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  padding?: number;
  paddingX?: number;
  paddingY?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
}

const config = Yoga.Config.create();
// Row direction, flex-shrink 1 and stretched lines, as in CSS.
config.setUseWebDefaults(true);
config.setPointScaleFactor(1);

const directions = {
  row: FlexDirection.Row,
  column: FlexDirection.Column,
  "row-reverse": FlexDirection.RowReverse,
  "column-reverse": FlexDirection.ColumnReverse,
};
const wraps = { nowrap: Wrap.NoWrap, wrap: Wrap.Wrap, "wrap-reverse": Wrap.WrapReverse };
const justifications = {
  "flex-start": Justify.FlexStart,
  center: Justify.Center,
  "flex-end": Justify.FlexEnd,
  "space-between": Justify.SpaceBetween,
  "space-around": Justify.SpaceAround,
  "space-evenly": Justify.SpaceEvenly,
};
const alignments = {
  auto: Align.Auto,
  "flex-start": Align.FlexStart,
  center: Align.Center,
  "flex-end": Align.FlexEnd,
  stretch: Align.Stretch,
  baseline: Align.Baseline,
  "space-between": Align.SpaceBetween,
  "space-around": Align.SpaceAround,
};

type Style = Record<string, unknown>;

function lookup<T>(table: Record<string, T>, value: unknown, fallback: T): T {
  return typeof value === "string" && value in table ? table[value]! : fallback;
}

function length(value: unknown): Length | undefined {
  return typeof value === "number" || typeof value === "string" ? (value as Length) : undefined;
}

/**
 * Returns true if `style` uses relative positioning with no `right`/`bottom` edge,
 * meaning `x`/`y` are pure post-layout visual offsets that never affect flex layout.
 */
export function isRelativeVisualOffset(style: Style): boolean {
  return style.position !== "absolute" && style.right === undefined && style.bottom === undefined;
}

/**
 * What a new node holds already: every property unset, which is each one's default (web defaults: row,
 * flex-shrink 1, stretched lines).
 */
const unset: Style = Object.freeze({});

/**
 * Set layout properties of NODE from STYLE. Only properties that changed between PREV and
 * STYLE cross the Yoga WASM boundary, each call of which costs; without PREV, NODE is new,
 * so only what STYLE sets does.
 */
export function applyLayoutStyle(node: Node, style: Style, container: boolean, prev: Style = unset): void {
  const prevAbs = prev.position === "absolute";
  const absolute = style.position === "absolute";
  const prevRelVisual = isRelativeVisualOffset(prev);
  const relVisual = isRelativeVisualOffset(style);

  if (prevAbs !== absolute) {
    node.setPositionType(absolute ? PositionType.Absolute : PositionType.Relative);
  }

  const nextLeft = relVisual ? undefined : (typeof style.x === "number" ? style.x : undefined);
  const prevLeft = prevRelVisual ? undefined : (typeof prev.x === "number" ? prev.x : undefined);
  if (nextLeft !== prevLeft) node.setPosition(Edge.Left, nextLeft);

  const nextTop = relVisual ? undefined : (typeof style.y === "number" ? style.y : undefined);
  const prevTop = prevRelVisual ? undefined : (typeof prev.y === "number" ? prev.y : undefined);
  if (nextTop !== prevTop) node.setPosition(Edge.Top, nextTop);

  if (prev.right !== style.right) {
    node.setPosition(Edge.Right, typeof style.right === "number" ? style.right : undefined);
  }
  if (prev.bottom !== style.bottom) {
    node.setPosition(Edge.Bottom, typeof style.bottom === "number" ? style.bottom : undefined);
  }
  if (prev.borderWidth !== style.borderWidth) {
    // A border takes room inside the box, as with CSS `box-sizing: border-box`.
    node.setBorder(Edge.All, typeof style.borderWidth === "number" ? style.borderWidth : undefined);
  }
  if (prev.display !== style.display) {
    node.setDisplay(style.display === "none" ? Display.None : Display.Flex);
  }

  if (prev.width !== style.width) node.setWidth(length(style.width) ?? "auto");
  if (prev.height !== style.height) node.setHeight(length(style.height) ?? "auto");
  if (prev.minWidth !== style.minWidth) node.setMinWidth(length(style.minWidth) as number | undefined);
  if (prev.minHeight !== style.minHeight) node.setMinHeight(length(style.minHeight) as number | undefined);
  if (prev.maxWidth !== style.maxWidth) node.setMaxWidth(length(style.maxWidth) as number | undefined);
  if (prev.maxHeight !== style.maxHeight) node.setMaxHeight(length(style.maxHeight) as number | undefined);
  if (prev.aspectRatio !== style.aspectRatio) {
    node.setAspectRatio(typeof style.aspectRatio === "number" ? style.aspectRatio : undefined);
  }

  if (prev.flexGrow !== style.flexGrow) {
    node.setFlexGrow(typeof style.flexGrow === "number" ? style.flexGrow : 0);
  }
  if (prev.flexShrink !== style.flexShrink) {
    node.setFlexShrink(typeof style.flexShrink === "number" ? style.flexShrink : 1);
  }
  if (prev.flexBasis !== style.flexBasis) {
    node.setFlexBasis(length(style.flexBasis) ?? "auto");
  }
  if (prev.alignSelf !== style.alignSelf) {
    node.setAlignSelf(lookup(alignments, style.alignSelf, Align.Auto));
  }

  if (prev.margin !== style.margin) node.setMargin(Edge.All, length(style.margin) ?? undefined);
  if (prev.marginX !== style.marginX) node.setMargin(Edge.Horizontal, length(style.marginX) ?? undefined);
  if (prev.marginY !== style.marginY) node.setMargin(Edge.Vertical, length(style.marginY) ?? undefined);
  if (prev.marginTop !== style.marginTop) node.setMargin(Edge.Top, length(style.marginTop) ?? undefined);
  if (prev.marginRight !== style.marginRight) node.setMargin(Edge.Right, length(style.marginRight) ?? undefined);
  if (prev.marginBottom !== style.marginBottom) node.setMargin(Edge.Bottom, length(style.marginBottom) ?? undefined);
  if (prev.marginLeft !== style.marginLeft) node.setMargin(Edge.Left, length(style.marginLeft) ?? undefined);

  if (!container) return;
  if (prev.flexDirection !== style.flexDirection) {
    node.setFlexDirection(lookup(directions, style.flexDirection, FlexDirection.Row));
  }
  if (prev.flexWrap !== style.flexWrap) {
    node.setFlexWrap(lookup(wraps, style.flexWrap, Wrap.NoWrap));
  }
  if (prev.justifyContent !== style.justifyContent) {
    node.setJustifyContent(lookup(justifications, style.justifyContent, Justify.FlexStart));
  }
  if (prev.alignItems !== style.alignItems) {
    node.setAlignItems(lookup(alignments, style.alignItems, Align.Stretch));
  }
  if (prev.alignContent !== style.alignContent) {
    node.setAlignContent(lookup(alignments, style.alignContent, Align.Stretch));
  }
  if (prev.gap !== style.gap) node.setGap(Gutter.All, typeof style.gap === "number" ? style.gap : undefined);
  if (prev.rowGap !== style.rowGap) node.setGap(Gutter.Row, typeof style.rowGap === "number" ? style.rowGap : undefined);
  if (prev.columnGap !== style.columnGap) node.setGap(Gutter.Column, typeof style.columnGap === "number" ? style.columnGap : undefined);

  if (prev.padding !== style.padding) node.setPadding(Edge.All, length(style.padding) as number | undefined);
  if (prev.paddingX !== style.paddingX) node.setPadding(Edge.Horizontal, length(style.paddingX) as number | undefined);
  if (prev.paddingY !== style.paddingY) node.setPadding(Edge.Vertical, length(style.paddingY) as number | undefined);
  if (prev.paddingTop !== style.paddingTop) node.setPadding(Edge.Top, length(style.paddingTop) as number | undefined);
  if (prev.paddingRight !== style.paddingRight) node.setPadding(Edge.Right, length(style.paddingRight) as number | undefined);
  if (prev.paddingBottom !== style.paddingBottom) node.setPadding(Edge.Bottom, length(style.paddingBottom) as number | undefined);
  if (prev.paddingLeft !== style.paddingLeft) node.setPadding(Edge.Left, length(style.paddingLeft) as number | undefined);
}

export function createLayoutNode(): Node {
  return Yoga.Node.create(config);
}

export function calculateLayout(root: Node): void {
  root.calculateLayout(undefined, undefined, Direction.LTR);
}

/** Wire props a text's size depends on, besides its wrap width. */
export const textKeys = [
  "text", "markup", "font", "fontSize", "fontWeight", "italic", "lineHeight", "maxLines",
  "fontVariations", "fontFeatures", "opticalSize", "letterSpacing",
] as const;

export interface MeasureRequest {
  key: number;
  props: WireProps;
}

interface Size {
  width: number;
  height: number;
}

/**
 * Text sizes as the compositor measures them, cached by style and wrap width.
 * Until a size is known, layout uses an estimate and the request waits in
 * `pending` for the container to send.
 */
export class TextMetrics {
  private readonly sizes = new Map<string, Size>();
  private readonly pending = new Map<string, MeasureRequest>();
  /** Sizes asked for and not answered yet: asked for once, however often layout wants them meanwhile. */
  private readonly askedKeys = new Map<string, number>();
  private readonly keys = new Map<number, string>();
  private readonly baseKeyCache = new WeakMap<WireProps, string>();
  private nextKey = 1;

  private baseKey(wire: WireProps): string {
    let base = this.baseKeyCache.get(wire);
    if (base === undefined) {
      base = textKeys.map((key) => wire[key]).join("\0");
      this.baseKeyCache.set(wire, base);
    }
    return base;
  }

  /** NODE's size for WIRE's text, wrapped to MAX-WIDTH when it is given. */
  measure(wire: WireProps, maxWidth?: number, onPending?: (key: number) => void): Size {
    const w = maxWidth !== undefined ? Math.floor(maxWidth) : -1;
    const id = `${this.baseKey(wire)}\0${w}`;
    const known = this.sizes.get(id);
    if (known) return known;
    let key = this.pending.get(id)?.key ?? this.askedKeys.get(id);
    if (key === undefined) {
      const props: WireProps = {};
      for (const k of textKeys) if (wire[k] !== undefined) props[k] = wire[k] as WireValue;
      if (w >= 0) props.width = w;
      key = this.nextKey++;
      this.keys.set(key, id);
      this.pending.set(id, { key, props });
      onPending?.(key);
      return estimate(props);
    }
    onPending?.(key);
    return estimate(wire, w >= 0 ? w : undefined);
  }

  hasPending(): boolean {
    return this.pending.size > 0;
  }

  takePending(): MeasureRequest[] {
    const requests = [...this.pending.values()];
    for (const [id, req] of this.pending.entries()) this.askedKeys.set(id, req.key);
    this.pending.clear();
    return requests;
  }

  resolve(results: readonly { key: number; width: number; height: number }[]): void {
    for (const { key, width, height } of results) {
      const id = this.keys.get(key);
      if (id === undefined) continue;
      this.keys.delete(key);
      this.askedKeys.delete(id);
      this.remember(id, { width, height });
    }
  }

  /** Accept the estimates for REQUESTS, e.g. when the compositor does not answer. */
  settle(requests: readonly MeasureRequest[]): void {
    for (const { key, props } of requests) {
      const id = this.keys.get(key);
      if (id === undefined) continue;
      this.keys.delete(key);
      this.askedKeys.delete(id);
      this.remember(id, estimate(props));
    }
  }

  private remember(id: string, size: Size): void {
    // A bounded cache: the oldest sizes go first.
    if (this.sizes.size >= 4096) this.sizes.delete(this.sizes.keys().next().value!);
    // Whole pixels, so a Box's rounded size always holds its text.
    this.sizes.set(id, { width: Math.ceil(size.width), height: Math.ceil(size.height) });
  }
}

function estimate(props: WireProps, wrapWidth?: number): Size {
  const size = typeof props.fontSize === "number" ? props.fontSize : 14;
  const text = String(props.text ?? "");
  const lines = (props.markup ? text.replace(/<[^>]*>/g, "") : text).split("\n");
  const maxW = wrapWidth ?? (typeof props.width === "number" ? props.width : undefined);
  const charW = Math.max(0, size * 0.55 + (typeof props.letterSpacing === "number" ? props.letterSpacing : 0));
  const longest = Math.max(...lines.map((line) => line.length));
  const width = longest * charW;
  const wrapped = maxW !== undefined ? Math.min(width, maxW) : width;
  let wrappedLines = lines.length;
  if (maxW !== undefined && maxW > 0) {
    wrappedLines = 0;
    for (const line of lines) {
      const lineW = Math.max(1, line.length) * charW;
      wrappedLines += Math.max(1, Math.ceil(lineW / maxW));
    }
  }
  const maxLines = typeof props.maxLines === "number" && props.maxLines > 0 ? props.maxLines : Infinity;
  return { width: wrapped, height: Math.min(wrappedLines, maxLines) * size * 1.3 };
}

/**
 * What CSS adds to the height of text with a `lineHeight`: Pango puts the extra
 * between lines, CSS half above and half below each, so the first and last
 * lines' halves are missing. Zero without a line height.
 */
export function leading(metrics: TextMetrics, wire: WireProps): number {
  if (typeof wire.lineHeight !== "number") return 0;
  const line: WireProps = { text: "x" };
  for (const key of ["font", "fontSize", "fontWeight", "italic", "fontVariations", "opticalSize"] as const) {
    if (wire[key] !== undefined) line[key] = wire[key] as WireValue;
  }
  const size = typeof wire.fontSize === "number" ? wire.fontSize : 14;
  return wire.lineHeight * size - metrics.measure(line).height;
}

/** A Yoga measure function sizing a text node from METRICS; with CSS, as CSS sizes its lines. */
export function textMeasure(
  metrics: TextMetrics,
  wire: () => WireProps,
  css = false,
  onPending?: (key: number) => void,
) {
  const measure = (width: number, widthMode: MeasureMode): Size => {
    const props = wire();
    const natural = metrics.measure(props, undefined, onPending);
    if (widthMode === MeasureMode.Undefined || natural.width <= width) return natural;
    // A single line ellipsizes instead of wrapping.
    if (props.maxLines === 1) return { width, height: natural.height };
    return metrics.measure(props, width, onPending);
  };
  if (!css) return measure;
  return (width: number, widthMode: MeasureMode): Size => {
    const size = measure(width, widthMode);
    return { width: size.width, height: size.height + leading(metrics, wire()) };
  };
}
