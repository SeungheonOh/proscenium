// Web elements as scene nodes.
//
// `<div>`, `<span>`, `<img>` and their kin, written as for React DOM with an
// inline `style`, become the Box, Text and Image nodes the SDK already has: this
// module only translates their props. It is a subset of the web chosen so that
// what it accepts looks the same in a browser, not an HTML engine: there is no
// cascade, no selectors and no inline flow. A browser showing the same component
// needs `webBaseCss`, which gives it the few defaults assumed here.
//
// What holds on both sides:
// - A box (`div`, `button`, `section`, ...) is a block laying its children out
//   top to bottom, each as wide as it is, or a flex container with
//   `display: "flex"`. Sizes include padding and border (`box-sizing: border-box`).
// - Text lives in text elements (`span`, `p`, `h1`, `b`, ...), which nest to
//   style parts of it, or directly in a box as its only kind of content. Text
//   styles (`color`, `font*`, `lineHeight`, `textAlign`) are inherited.
// - Styles are inline objects. `className` and stylesheets mean nothing here.

import type { StageBubblingEvent, StageElement, StagePointerEvent, StageWheelEvent } from "./events.js";
import { type Easing, type Motion, tween } from "./motion.js";
import { matrix3d, perspective, rotate, rotate3d, rotateX, rotateY, scale, skew, translate,
  type TransformFunction } from "./transform.js";

type Props = Record<string, unknown>;
type Css = Record<string, unknown>;

/** Elements that hold text: strings and other text elements, which style their part of it. */
const textTags = new Set(["span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "label", "a", "b", "strong", "i",
                          "em", "small", "code", "u", "s", "time"]);
/** Elements that lay out children. */
const boxTags = new Set(["div", "section", "article", "header", "footer", "main", "nav", "aside", "button",
                         "ul", "ol", "li", "form", "figure"]);

export type HtmlKind = "box" | "text" | "image" | "break";

/** What kind of node TAG is, or null when it is not a web element known here. */
export function htmlKind(tag: string): HtmlKind | null {
  return boxTags.has(tag) ? "box" : textTags.has(tag) ? "text" : tag === "img" ? "image" : tag === "br" ? "break"
    : null;
}

/** The text styles an element hands down, as CSS inherits them. */
export interface TextStyle {
  color: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  /** A multiple of the font size, or undefined for the font's own. */
  lineHeight: number | undefined;
  align: "start" | "center" | "end";
  /** Text keeps to one line, as `white-space: nowrap`. */
  nowrap: boolean;
}

/** A browser's defaults. Chromium resolves its generic families to these names. */
export const rootTextStyle: TextStyle = Object.freeze({
  color: "#000000", font: "Times New Roman", size: 16, weight: 400, italic: false, lineHeight: undefined,
  align: "start", nowrap: false,
});

/**
 * The stylesheet a browser needs to show these elements as the compositor does:
 * border-box sizes, no margins or chrome of the browser's own, flex items that
 * may shrink below their content, and text elements directly in a box as blocks.
 */
export const webBaseCss = `
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; min-width: 0; min-height: 0; }
h1, h2, h3, h4, h5, h6, small, button { font: inherit; }
button { background: none; color: inherit; text-align: inherit; display: block; }
a { color: inherit; text-decoration: none; }
code { font-family: monospace, monospace; }
ul, ol { list-style: none; }
img { display: block; }
:where(div, section, article, header, footer, main, nav, aside, button, ul, ol, li, form, figure)
  > :where(span, label, a, b, strong, i, em, small, code, u, s, time) { display: block; }
`;

const warned = new Set<string>();

function warn(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  console.error(`[stage] html: ${message}`);
}

/** A CSS length in pixels, or undefined when VALUE is not one. */
function px(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return undefined;
  const match = /^(-?[\d.]+)(px|rem|)$/.exec(value.trim());
  if (!match) return undefined;
  return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
}

/** A CSS size as layout takes it: pixels, a percentage or "auto". */
function length(value: unknown): number | `${number}%` | "auto" | undefined {
  const pixels = px(value);
  if (pixels !== undefined) return pixels;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text === "auto" || /^-?[\d.]+%$/.test(text)) return text as "auto" | `${number}%`;
  return undefined;
}

/** VALUE split at top-level spaces, or at SEPARATOR; parentheses keep their contents together. */
function split(value: string, separator = " "): string[] {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of value) {
    if (char === "(") depth++;
    else if (char === ")") depth--;
    if (depth === 0 && (separator === " " ? /\s/.test(char) : char === separator)) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** The four sides of a `margin` or `padding` shorthand: top, right, bottom, left. */
function sides(value: unknown): (number | string | undefined)[] | undefined {
  if (value === undefined || value === null) return undefined;
  const parts = typeof value === "number" ? [value] : split(String(value)).map(length);
  const [top, right = top, bottom = top, left = right] = parts;
  return [top, right, bottom, left];
}

const edgeNames = ["Top", "Right", "Bottom", "Left"] as const;

function writeEdges(css: Css, name: "margin" | "padding", out: Props): void {
  const all = sides(css[name]);
  edgeNames.forEach((edge, index) => {
    const value = length(css[`${name}${edge}`]) ?? all?.[index];
    if (value !== undefined) out[`${name}${edge}`] = value;
  });
}

/** Props every element takes for its place in its parent's layout. */
function writeItem(css: Css, out: Props): void {
  for (const name of ["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight", "flexBasis"]) {
    const value = length(css[name]);
    if (value !== undefined) out[name] = value;
  }
  for (const name of ["flexGrow", "flexShrink", "aspectRatio"]) {
    if (css[name] !== undefined) out[name] = Number(css[name]);
  }
  if (css.flex !== undefined) {
    // `flex: 1` is `1 1 0%`; `none` and `auto` keep the content's size as the basis.
    const parts = split(String(css.flex));
    if (parts[0] === "none") Object.assign(out, { flexGrow: 0, flexShrink: 0 });
    else if (parts[0] === "auto") Object.assign(out, { flexGrow: 1, flexShrink: 1 });
    else {
      out.flexGrow = Number(parts[0]);
      out.flexShrink = parts[1] === undefined ? 1 : Number(parts[1]);
      out.flexBasis = length(parts[2]) ?? 0;
    }
  }
  if (typeof css.alignSelf === "string") out.alignSelf = css.alignSelf;
  if (css.position === "absolute") out.position = "absolute";
  else if (css.position === "fixed" || css.position === "sticky") warn(`position: ${css.position} is not supported`);
  const left = px(css.left), top = px(css.top), right = px(css.right), bottom = px(css.bottom);
  if (left !== undefined) out.x = left;
  if (top !== undefined) out.y = top;
  if (right !== undefined) out.right = right;
  if (bottom !== undefined) out.bottom = bottom;
  writeEdges(css, "margin", out);
  if (css.display === "none") out.display = "none";
}

const angleUnits: Record<string, number> = { deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 };

function degrees(value: string): number {
  const match = /^(-?[\d.]+)(deg|rad|turn|grad)?$/.exec(value.trim());
  return match ? Number(match[1]) * angleUnits[match[2] ?? "deg"]! : 0;
}

/** CSS `transform` as the scene's functions; percentages have no meaning without a layout. */
function transform(value: string): TransformFunction[] {
  const functions: TransformFunction[] = [];
  for (const [, name, body] of value.matchAll(/([a-zA-Z0-9]+)\(([^)]*)\)/g)) {
    const parts = body!.split(",").map((part) => part.trim());
    const pixels = (index: number, fallback = 0) => {
      if (parts[index]?.endsWith("%")) warn("transform percentages are not supported");
      return px(parts[index]) ?? fallback;
    };
    const number = (index: number, fallback: number) => (parts[index] === undefined ? fallback : Number(parts[index]));
    switch (name) {
      case "translate": functions.push(translate(pixels(0), pixels(1))); break;
      case "translateX": functions.push(translate(pixels(0), 0)); break;
      case "translateY": functions.push(translate(0, pixels(0))); break;
      case "translateZ": functions.push(translate(0, 0, pixels(0))); break;
      case "translate3d": functions.push(translate(pixels(0), pixels(1), pixels(2))); break;
      case "scale": functions.push(scale(number(0, 1), number(1, number(0, 1)))); break;
      case "scaleX": functions.push(scale(number(0, 1), 1)); break;
      case "scaleY": functions.push(scale(1, number(0, 1))); break;
      case "rotate": case "rotateZ": functions.push(rotate(degrees(parts[0]!))); break;
      case "rotateX": functions.push(rotateX(degrees(parts[0]!))); break;
      case "rotateY": functions.push(rotateY(degrees(parts[0]!))); break;
      case "rotate3d": functions.push(rotate3d(number(0, 0), number(1, 0), number(2, 1), degrees(parts[3]!))); break;
      case "skew": functions.push(skew(degrees(parts[0]!), parts[1] ? degrees(parts[1]) : 0)); break;
      case "skewX": functions.push(skew(degrees(parts[0]!), 0)); break;
      case "skewY": functions.push(skew(0, degrees(parts[0]!))); break;
      case "perspective": functions.push(perspective(pixels(0))); break;
      case "matrix3d": functions.push(matrix3d(...parts.map(Number))); break;
      default: warn(`transform function ${name}() is not supported`);
    }
  }
  return functions;
}

function isLength(part: string): boolean {
  return /^-?[\d.]+(px|rem)?$/.test(part);
}

/** The first shadow of a CSS `box-shadow`. */
function shadow(value: string): Props | undefined {
  const layers = split(value, ",");
  if (layers.length > 1) warn("only the first box-shadow is drawn");
  const parts = split(layers[0] ?? "");
  if (parts.includes("inset")) {
    warn("inset box-shadow is not supported");
    return undefined;
  }
  const lengths = parts.filter(isLength).map((part) => px(part)!);
  const color = parts.find((part) => !isLength(part));
  if (lengths.length < 2) return undefined;
  return { x: lengths[0], y: lengths[1], blur: lengths[2] ?? 0, spread: lengths[3] ?? 0, color: color ?? "#000000" };
}

/** A CSS background as a fill: a color, or a linear gradient between two colors. */
function fill(value: string): unknown {
  const gradient = /^linear-gradient\((.*)\)$/.exec(value.trim());
  if (!gradient) return value.trim();
  const parts = split(gradient[1]!, ",");
  // CSS angles turn clockwise from "to top"; the scene's from left to right.
  let angle = 180;
  const first = parts[0]!;
  const directions: Record<string, number> = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270 };
  if (first in directions) angle = directions[parts.shift()!]!;
  else if (/^-?[\d.]+(deg|rad|turn|grad)$/.test(first)) angle = degrees(parts.shift()!);
  if (parts.length !== 2 || parts.some((part) => split(part).length > 1)) {
    warn("linear-gradient takes two colors without stops");
  }
  return { from: split(parts[0]!)[0], to: split(parts[parts.length - 1]!)[0], angle: angle - 90 };
}

/** What a CSS transition property animates on a node. */
const transitionNames: Record<string, string[]> = {
  all: ["opacity", "transform", "fill", "color", "border", "shadow", "radius", "width", "height"], opacity: ["opacity"], transform: ["transform"], "background-color": ["fill"],
  background: ["fill"], color: ["color"], "border-color": ["border"], border: ["border"],
  "box-shadow": ["shadow"], "border-radius": ["radius"], width: ["width"], height: ["height"],
  left: ["x"], top: ["y"],
};

function seconds(value: string): number {
  return value.endsWith("ms") ? parseFloat(value) / 1000 : parseFloat(value);
}

function easing(value: string | undefined): Easing {
  if (!value) return "ease";
  const bezier = /^cubic-bezier\((.*)\)$/.exec(value);
  if (bezier) return bezier[1]!.split(",").map(Number) as [number, number, number, number];
  return (["linear", "ease", "ease-in", "ease-out", "ease-in-out"].includes(value) ? value : "ease") as Easing;
}

/**
 * CSS `transition` as the node's: only what it names moves, as in a browser.
 * `all` names what a browser can move without laying out again, and sizes.
 */
function transition(value: unknown): Record<string, Motion> | undefined {
  if (typeof value !== "string" || value === "none") return undefined;
  const out: Record<string, Motion> = {};
  for (const layer of split(value, ",")) {
    const parts = split(layer);
    const times = parts.filter((part) => /^[\d.]+m?s$/.test(part));
    const name = parts.find((part) => !times.includes(part) && !/^(linear|ease|cubic-bezier)/.test(part)) ?? "all";
    const ease = parts.find((part) => /^(linear|ease|cubic-bezier)/.test(part));
    const motion = tween(seconds(times[0] ?? "0s"), easing(ease), { delay: times[1] ? seconds(times[1]) : undefined });
    for (const target of transitionNames[name] ?? []) out[target] = motion;
    if (!(name in transitionNames)) warn(`transition of ${name} is not supported`);
  }
  return out;
}

/** Decorations and placement a box, text or image shares. */
function writeVisual(css: Css, out: Props): void {
  if (css.opacity !== undefined) out.opacity = Number(css.opacity);
  if (typeof css.transform === "string" && css.transform !== "none") out.transform = transform(css.transform);
  if (typeof css.cursor === "string" && css.cursor !== "auto") out.cursor = css.cursor;
  if (css.pointerEvents === "none") out.interactive = false;
  if (css.visibility === "hidden") out.visible = false;
  const motions = transition(css.transition);
  if (motions) out.transition = motions;
}

/** Fill, border, corners, shadow and frosted glass. */
function writeBox(css: Css, out: Props): void {
  const background = css.backgroundColor ?? css.background;
  if (typeof background === "string" && background !== "none" && background !== "transparent") out.fill = fill(background);
  const radius = px(css.borderRadius);
  if (radius !== undefined) out.radius = radius;
  else if (css.borderRadius !== undefined) warn("border-radius takes one length");
  let width = px(css.borderWidth), color = css.borderColor as string | undefined;
  if (typeof css.border === "string" && css.border !== "none") {
    for (const part of split(css.border)) {
      if (isLength(part)) width = px(part);
      else if (!["solid", "none"].includes(part)) color = part;
    }
  }
  for (const edge of edgeNames) if (css[`border${edge}`] !== undefined) warn("borders are the same on every side");
  if (width) {
    out.border = { width, color: color ?? "#000000" };
    out.borderWidth = width;
  }
  if (typeof css.boxShadow === "string" && css.boxShadow !== "none") out.shadow = shadow(css.boxShadow);
  const frost = /blur\(([^)]*)\)/.exec(String(css.backdropFilter ?? css.WebkitBackdropFilter ?? ""));
  if (frost) out.blur = px(frost[1]);
}

const weights: Record<string, number> = { normal: 400, bold: 700 };
const families: Record<string, string> = {
  serif: "Times New Roman", "sans-serif": "Arial", monospace: "Monospace", "system-ui": "sans-serif",
};

function family(value: string): string {
  return value.split(",").map((name) => {
    const plain = name.trim().replace(/^["']|["']$/g, "");
    return families[plain] ?? plain;
  }).join(", ");
}

/** The text style TAG with CSS hands down, given what it inherits. */
export function textStyle(tag: string, css: Css, inherited: TextStyle): TextStyle {
  const style = { ...inherited };
  if (tag === "b" || tag === "strong") style.weight = 700;
  if (tag === "i" || tag === "em") style.italic = true;
  if (tag === "code") style.font = "Monospace";
  if (typeof css.color === "string") style.color = css.color;
  if (typeof css.fontFamily === "string") style.font = family(css.fontFamily);
  const size = px(css.fontSize);
  if (size !== undefined) style.size = size;
  else if (typeof css.fontSize === "string" && css.fontSize.endsWith("em")) style.size = inherited.size * parseFloat(css.fontSize);
  if (css.fontWeight !== undefined) style.weight = weights[String(css.fontWeight)] ?? Number(css.fontWeight);
  if (css.fontStyle !== undefined) style.italic = css.fontStyle === "italic";
  if (css.lineHeight !== undefined) {
    const pixels = typeof css.lineHeight === "string" && css.lineHeight.endsWith("px") ? px(css.lineHeight) : undefined;
    style.lineHeight = css.lineHeight === "normal" ? undefined : pixels !== undefined ? pixels / style.size
      : String(css.lineHeight).endsWith("%") ? parseFloat(String(css.lineHeight)) / 100 : Number(css.lineHeight);
  }
  if (typeof css.textAlign === "string") {
    style.align = css.textAlign === "center" ? "center" : css.textAlign === "right" || css.textAlign === "end" ? "end" : "start";
  }
  if (css.whiteSpace !== undefined) style.nowrap = css.whiteSpace === "nowrap";
  return style;
}

export function sameTextStyle(left: TextStyle, right: TextStyle): boolean {
  return left.color === right.color && left.font === right.font && left.size === right.size
    && left.weight === right.weight && left.italic === right.italic && left.lineHeight === right.lineHeight
    && left.align === right.align && left.nowrap === right.nowrap;
}

/** Text props for STYLE. */
function textProps(style: TextStyle): Props {
  const out: Props = { color: style.color, font: style.font, size: style.size, weight: style.weight,
                       italic: style.italic, align: style.align };
  if (style.lineHeight !== undefined) out.lineHeight = style.lineHeight;
  if (style.nowrap) out.maxLines = 1;
  return out;
}

// Events. A scene node hears pointer events; an element's handlers hear them as
// the mouse and pointer events of the DOM, and a click when a press is let go of
// over the node it began on.

const buttons: Record<number, number> = { 272: 0, 274: 1, 273: 2 };
/** The node the press now held began on. */
let pressed: StageElement | null = null;

function domEvent(type: string, event: StagePointerEvent): Props {
  const modifiers = event.modifiers ?? [];
  const wheel = event as Partial<StageWheelEvent>;
  const out: Props = {
    type, nativeEvent: event, clientX: event.screenX, clientY: event.screenY, pageX: event.screenX,
    pageY: event.screenY, screenX: event.screenX, screenY: event.screenY, offsetX: event.localX, offsetY: event.localY,
    button: buttons[event.button ?? 272] ?? 0, shiftKey: modifiers.includes("shift"),
    ctrlKey: modifiers.includes("control"), altKey: modifiers.includes("alt"), metaKey: modifiers.includes("logo"),
    relatedTarget: event.relatedTarget ?? null, defaultPrevented: false,
    preventDefault() { out.defaultPrevented = true; },
    stopPropagation: () => event.stopPropagation?.(),
  };
  if (wheel.delta !== undefined) {
    out.deltaX = wheel.orientation === "horizontal" ? wheel.delta : 0;
    out.deltaY = wheel.orientation === "horizontal" ? 0 : wheel.delta;
    out.deltaMode = 0;
  }
  // As on a scene event, the nodes are not enumerable.
  Object.defineProperties(out, {
    target: { value: event.target }, currentTarget: { value: event.currentTarget },
  });
  return out;
}

/** Whether a release came over the node its press began on. */
function over(event: StagePointerEvent): boolean {
  const box = (event.target as StageElement | undefined)?.layout;
  return event.target === pressed
    && (!box || (event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height));
}

type Handler = (event: unknown) => void;

/** The scene handlers standing for an element's DOM handlers. */
function writeHandlers(props: Props, out: Props): void {
  const handler = (name: string) => (typeof props[name] === "function" ? props[name] as Handler : null);
  const both = (stage: string, pointer: string, mouse: string, pointerType: string, mouseType: string) => {
    const onPointer = handler(pointer), onMouse = handler(mouse);
    if (!onPointer && !onMouse) return;
    out[stage] = (event: StagePointerEvent) => {
      onPointer?.(domEvent(pointerType, event));
      onMouse?.(domEvent(mouseType, event));
    };
  };
  both("onPointerMove", "onPointerMove", "onMouseMove", "pointermove", "mousemove");
  both("onPointerEnter", "onPointerEnter", "onMouseEnter", "pointerenter", "mouseenter");
  both("onPointerLeave", "onPointerLeave", "onMouseLeave", "pointerleave", "mouseleave");
  const onWheel = handler("onWheel");
  if (onWheel) out.onWheel = (event: StageWheelEvent) => onWheel(domEvent("wheel", event));

  const onClick = handler("onClick"), onContextMenu = handler("onContextMenu");
  const onPointerDown = handler("onPointerDown"), onMouseDown = handler("onMouseDown");
  const onPointerUp = handler("onPointerUp"), onMouseUp = handler("onMouseUp");
  const clicks = onClick ?? onContextMenu;
  if (onPointerDown || onMouseDown || clicks) {
    out.onPointerDown = (event: StagePointerEvent & StageBubblingEvent) => {
      pressed = event.target;
      onPointerDown?.(domEvent("pointerdown", event));
      onMouseDown?.(domEvent("mousedown", event));
    };
  }
  if (onPointerUp || onMouseUp || clicks) {
    out.onPointerUp = (event: StagePointerEvent & StageBubblingEvent) => {
      onPointerUp?.(domEvent("pointerup", event));
      onMouseUp?.(domEvent("mouseup", event));
      if (!over(event)) return;
      const button = buttons[event.button ?? 272] ?? 0;
      if (button === 0) onClick?.(domEvent("click", event));
      else if (button === 2) onContextMenu?.(domEvent("contextmenu", event));
    };
  }
}

function common(props: Props, css: Css, out: Props): void {
  if (props.className !== undefined) warn("className has no effect; style elements inline");
  writeItem(css, out);
  writeVisual(css, out);
  writeHandlers(props, out);
  if (props.ref !== undefined) out.ref = props.ref;
}

function styleOf(props: Props): Css {
  return (props.style as Css | undefined) ?? {};
}

/** The props of the Box a box element is. */
export function boxProps(props: Props): Props {
  const css = styleOf(props);
  const out: Props = { children: props.children };
  common(props, css, out);
  writeBox(css, out);
  writeEdges(css, "padding", out);
  const display = css.display ?? "block";
  if (display === "flex" || display === "inline-flex") {
    for (const name of ["flexDirection", "flexWrap", "justifyContent", "alignItems", "alignContent"]) {
      if (typeof css[name] === "string") out[name] = css[name];
    }
    const [row, column = row] = css.gap === undefined ? [] : split(String(css.gap)).map(px);
    const rowGap = px(css.rowGap) ?? row, columnGap = px(css.columnGap) ?? column;
    if (rowGap !== undefined) out.rowGap = rowGap;
    if (columnGap !== undefined) out.columnGap = columnGap;
  } else if (display !== "none") {
    if (display !== "block" && display !== "inline-block") warn(`display: ${String(display)} is laid out as a block`);
    out.flexDirection = "column";
  }
  if (display === "inline-block" || display === "inline-flex") out.alignSelf ??= "flex-start";
  const overflow = css.overflow ?? css.overflowY ?? css.overflowX;
  if (overflow !== undefined && overflow !== "visible") {
    out.clip = true;
    if (overflow !== "hidden") warn("overflow scrolls nowhere; it clips");
  }
  return out;
}

/** Whether a box element lays its children out as a block does. */
export function isBlock(props: Props): boolean {
  const display = styleOf(props).display ?? "block";
  return display !== "flex" && display !== "inline-flex";
}

/** The props of the Text a text element is, with the STYLE it resolved to. */
export function textElementProps(props: Props, style: TextStyle): Props {
  const css = styleOf(props);
  const out: Props = { children: props.children, ...textProps(style) };
  common(props, css, out);
  if (css.WebkitLineClamp !== undefined) out.maxLines = Number(css.WebkitLineClamp);
  if (css.background !== undefined || css.backgroundColor !== undefined || css.padding !== undefined || css.border !== undefined) {
    warn("text elements draw no box; put them in a div for a background, padding or border");
  }
  return out;
}

/** The props a text element inside another gives its part of the text. */
export function spanProps(tag: string, props: Props): Props {
  const css = styleOf(props);
  const out: Props = { children: props.children };
  if (tag === "b" || tag === "strong") out.weight = 700;
  if (tag === "i" || tag === "em") out.italic = true;
  if (tag === "code") out.font = "Monospace";
  if (typeof css.color === "string") out.color = css.color;
  if (typeof css.fontFamily === "string") out.font = family(css.fontFamily);
  if (px(css.fontSize) !== undefined) out.size = px(css.fontSize);
  if (css.fontWeight !== undefined) out.weight = weights[String(css.fontWeight)] ?? Number(css.fontWeight);
  if (css.fontStyle !== undefined) out.italic = css.fontStyle === "italic";
  return out;
}

/** The props of the Text a string directly in a box is. */
export function stringProps(text: string, style: TextStyle): Props {
  return { text, ...textProps(style) };
}

const fits: Record<string, string> = { fill: "fill", contain: "contain", cover: "cover" };

/** The props of the Image an `<img>` is. */
export function imageProps(props: Props): Props {
  const css = styleOf(props);
  const out: Props = { src: String(props.src ?? "") };
  common(props, css, out);
  writeBox(css, out);
  out.width ??= px(props.width);
  out.height ??= px(props.height);
  if (typeof css.objectFit === "string") out.fit = fits[css.objectFit] ?? "fill";
  for (const name of ["onLoad", "onError"]) if (props[name] !== undefined) out[name] = props[name];
  return out;
}
