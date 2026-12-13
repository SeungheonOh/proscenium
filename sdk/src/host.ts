// React host configuration for Stage scene nodes.
//
// Instances exist locally from render time but reach the compositor, and
// layout, only when a commit attaches them, so work React abandons costs
// nothing. As a browser paints once per task, the commits of one task,
// including re-renders from layout effects and onLayout, become one `commit`
// message once <Box> layout has placed their nodes. While the compositor reads
// slower than the world commits, commits wait and merge into one, so that it
// is sent the latest scene and the director holds no backlog. After a reconnect the
// container replays its whole tree as one commit beginning with `reset`,
// letting the compositor hand on-screen motion from the old scene to the new
// one. Pointer events bubble through the tree here, as they do in the DOM.

import createReconciler from "react-reconciler";
import {
  ConcurrentRoot, ContinuousEventPriority, DefaultEventPriority, DiscreteEventPriority, NoEventPriority,
} from "react-reconciler/constants.js";
import { createContext, version } from "react";
import type { Node as YogaNode } from "yoga-layout";
import { toStageEvent, type StageElement } from "./events.js";
import {
  applyLayoutStyle, calculateLayout, createLayoutNode, isRelativeVisualOffset, leading, textKeys,
  textMeasure, TextMetrics, type LayoutBox, type MeasureRequest,
} from "./layout.js";
import {
  type EventHandler, type HostType, type SpanFont, diffKeys, diffWire, escapeMarkup, isTextContent,
  normalizeProps, patchProps, spanAttributes, textContent, wireType,
} from "./props.js";
import { boxProps, htmlKind, imageProps, isBlock, rootTextStyle, sameTextStyle, spanProps, stringProps,
  textElementProps, textStyle, type TextStyle } from "./html.js";
import type { Op, WireEvent, WireProps } from "./protocol.js";
import { shaderOps } from "./shader.js";
import { trace, traceMotion, traceStep } from "./trace.js";

export interface Instance extends StageElement {
  readonly id: number;
  readonly type: HostType;
  readonly container: Container;
  /** The element's props as last committed. */
  props: Record<string, unknown>;
  /** Wire props from the element's own props. */
  declared: WireProps;
  /** Whether `declared` holds a NaN, once known; see patchProps. */
  holdsNaN: boolean | undefined;
  /** What the compositor is sent: the declared props, text content and layout. */
  wire: WireProps;
  handlers: Map<string, EventHandler>;
  /** Layout properties from the latest props. */
  style: Record<string, unknown>;
  onLayout: ((box: LayoutBox) => void) | null;
  parent: Instance | null;
  children: Instance[];
  /** Yoga node of an attached <Box>, and of each node a Box lays out. */
  yoga: YogaNode | null;
  layout: LayoutBox | null;
  /** Hidden by Suspense: shown as invisible without forgetting its props. */
  hidden: boolean;
  attached: boolean;
  /**
   * Inside a <Text>: a string (`text`) or a nested <Text> (`props`), which
   * become part of the outer Text's content instead of nodes of their own.
   */
  inline: { text: string | null; props: Record<string, unknown> } | null;
  /** A web element (html.ts): its tag ("#text" for a string in a box) and props as written. */
  html: HtmlSource | null;
}

interface HtmlSource {
  tag: string;
  props: Record<string, unknown>;
  /** A box laying its children out as a block: they keep their heights. */
  block: boolean;
  /** The text style it hands its children. */
  style: TextStyle;
}

type Parent = Instance | Container;
type Stream = { reset(): void; send(): boolean };

/** Nodes a <Box> can lay out; the rest (bindings, cameras, ...) have no box. */
const flexItems = new Set<HostType>(["group", "rect", "box", "text", "image", "web", "window", "mirror", "gpu"]);
const bubblingEvents = new Set(["pointerdown", "pointermove", "pointerup", "wheel"]);
/** Events that come in streams: as in the DOM, their updates batch instead of rendering at once. */
const continuousEvents = new Set(["pointermove", "wheel", "drag", "resize", "move", "update"]);
/** How long a commit waits for text measurements before using estimates. */
const measureTimeoutMs = 200;
const maxMeasureRounds = 3;
/** onLayout handlers re-rendering into new layouts settle within this many passes a frame. */
const maxLayoutPasses = 3;

export interface ContainerOptions {
  /**
   * Receives each frame's ops; false when it can take no more for now, as a
   * socket whose buffer is full: what is committed then waits for `resume()`.
   */
  send: (ops: Op[]) => boolean | void;
  /** Asks the compositor for text sizes, which arrive through receiveMeasurements. */
  measure?: (requests: MeasureRequest[]) => void;
  /** Reports what onLayout handlers throw. */
  onError?: (error: unknown) => void;
  /**
   * False normalizes every update's props in full, instead of writing only the
   * fields of the props that changed when that is all they do; for tests.
   */
  patch?: boolean;
}

export class Container {
  readonly id = 0;
  readonly children: Instance[] = [];
  /** True once React has committed into this container. */
  committed = false;
  private readonly instances = new Map<number, Instance>();
  private readonly layoutRoots = new Set<Instance>();
  private readonly textMetrics = new TextMetrics();
  /** Props of create ops not yet sent, so layout places a node before it first appears. */
  private readonly unsent = new Map<Instance, WireProps>();
  private readonly laidOut = new Set<Instance>();
  /** Texts whose inline content changed in this commit. */
  private readonly texts = new Set<Instance>();
  private readonly awaiting = new Map<number, MeasureRequest>();
  /** Exact <Text> instances awaiting each measurement key, so relayoutText only dirties affected leaves. */
  private readonly pendingTextByKey = new Map<number, Set<Instance>>();
  private readonly resolvedDirtyKeys = new Set<number>();
  private measureTimer: NodeJS.Timeout | null = null;
  private measureRounds = 0;
  private nextId = 1;
  private flushQueued = false;
  private ops: Op[] = [];
  /** This commit's `set` props by node, so a node changed twice sends one op. */
  private readonly sets = new Map<Instance, WireProps>();
  private resync = true;

  /** Optional binary producers run after the commit that creates their nodes.
   * Under backpressure the latest state wins before anything is encoded. */
  private streams?: Map<number, Stream>;

  get hasStreams(): boolean { return !!this.streams; }

  bindStream(node: number, stream: Stream): () => void {
    (this.streams ??= new Map()).set(node, stream);
    return () => {
      this.streams?.delete(node);
      if (!this.streams?.size) this.streams = undefined;
    };
  }

  /** True when a Yoga style/tree/text mutation requires re-running calculateLayout(). */
  private layoutDirty = false;
  /** Commits wait for `resume()`: the receiver has not taken the last one yet. */
  private waiting = false;
  /** Shaders the compositor was sent since the last resync. */
  private readonly sentShaders = new Set<string>();

  private readonly send: (ops: Op[]) => boolean | void;
  private readonly measure?: (requests: MeasureRequest[]) => void;
  private readonly onError: (error: unknown) => void;
  private readonly patch: boolean;

  constructor(options: ContainerOptions) {
    this.send = options.send;
    this.measure = options.measure;
    this.onError = options.onError ?? ((error) => { throw error; });
    this.patch = options.patch ?? true;
  }

  create(type: HostType, props: Record<string, unknown>, inText = false): Instance {
    if (inText) {
      if (type !== "text") throw new TypeError(`<Text> can hold text and <Text>, not ${type}`);
      return this.createInline(null, props);
    }
    const { wire, handlers, style, onLayout } = normalizeProps(type, props);
    return {
      id: this.nextId++, type, container: this, props, declared: wire, holdsNaN: undefined, wire, handlers,
      style, onLayout, parent: null, children: [], yoga: null, layout: null, hidden: false, attached: false,
      inline: null, html: null,
    };
  }

  // Web elements: html.ts turns their props into a Box's, a Text's or an Image's.

  /** A web element TAG as the node it is; in a Text, the part of the text it styles. */
  createHtml(tag: string, props: Record<string, unknown>, inText: boolean): Instance {
    const kind = htmlKind(tag)!;
    if (kind === "break") {
      if (!inText) throw new TypeError("<br> belongs inside a text element");
      return this.createInline("\n", {});
    }
    if (inText) {
      if (kind !== "text") throw new TypeError(`A text element can hold text and text elements, not <${tag}>`);
      const instance = this.createInline(null, spanProps(tag, props));
      instance.html = { tag, props, block: false, style: rootTextStyle };
      return instance;
    }
    const style = textStyle(tag, (props.style as Record<string, unknown>) ?? {}, rootTextStyle);
    const instance = kind === "box" ? this.create("box", boxProps(props))
      : kind === "image" ? this.create("image", imageProps(props))
      : this.create("text", textElementProps(props, style));
    instance.html = { tag, props, block: kind === "box" && isBlock(props), style };
    return instance;
  }

  /** A string directly in a box element: a Text of its own, in the box's text style. */
  createHtmlString(text: string): Instance {
    const instance = this.create("text", stringProps(text, rootTextStyle));
    instance.html = { tag: "#text", props: { text }, block: false, style: rootTextStyle };
    return instance;
  }

  updateHtml(instance: Instance, props: Record<string, unknown>): void {
    const html = instance.html!;
    html.props = props;
    if (instance.inline) {
      this.update(instance, spanProps(html.tag, props));
      return;
    }
    html.block = instance.type === "box" && isBlock(props);
    this.inherit(instance, true);
  }

  /** The text style INSTANCE's children inherit: that of the nearest web element around them. */
  private inherited(instance: Instance | null): TextStyle {
    for (let node = instance; node; node = node.parent) if (node.html && !node.inline) return node.html.style;
    return rootTextStyle;
  }

  /**
   * Resolves the text style of web element INSTANCE from what it now inherits,
   * and those of the elements below it when it changed; with CHANGED its own
   * props are new, so they are translated again whatever it inherits.
   */
  private inherit(instance: Instance, changed = false): void {
    const html = instance.html;
    if (instance.inline) return;
    if (html) {
      const css = (html.props.style as Record<string, unknown>) ?? {};
      const style = textStyle(html.tag, css, this.inherited(instance.parent));
      const same = sameTextStyle(style, html.style);
      if (same && !changed) return;
      html.style = style;
      if (instance.type === "text") {
        this.update(instance, html.tag === "#text" ? stringProps(String(html.props.text), style)
          : textElementProps(html.props, style));
      } else if (changed) {
        this.update(instance, instance.type === "image" ? imageProps(html.props) : boxProps(html.props));
      }
      if (same) return;
    }
    for (const child of instance.children) this.inherit(child);
  }

  /** Lays a child of a block out as a block does: it keeps its height however full the block is. */
  private applyStyle(instance: Instance, prevStyle?: Record<string, unknown>): void {
    applyLayoutStyle(instance.yoga!, instance.style, instance.type === "box", prevStyle);
    if (instance.parent?.html?.block && instance.style.flexShrink === undefined) {
      if (!prevStyle || prevStyle.flexShrink !== undefined) instance.yoga!.setFlexShrink(0);
    }
    this.layoutDirty = true;
  }

  createText(text: string): Instance {
    return this.createInline(text, {});
  }

  private createInline(text: string | null, props: Record<string, unknown>): Instance {
    return {
      id: this.nextId++, type: "text", container: this, props, declared: {}, holdsNaN: false, wire: {},
      handlers: new Map(),
      style: {}, onLayout: null, parent: null, children: [], yoga: null, layout: null,
      hidden: false, attached: false, inline: { text, props }, html: null,
    };
  }

  /** Gives a new Text the content of the strings and Texts inside it. */
  finishText(instance: Instance): void {
    if (instance.type === "text" && !instance.inline) instance.wire = this.compose(instance);
  }

  /** Notes that inline content changed, so its Text's content is composed again. */
  contentChanged(instance: Instance): void {
    let root = instance;
    while (root.inline && root.parent) root = root.parent;
    if (!root.inline) this.texts.add(root);
  }

  setText(instance: Instance, text: string): void {
    instance.inline!.text = text;
    this.contentChanged(instance);
  }

  /** Replace the next flush with a replay of the whole tree, e.g. after connecting. */
  requestResync(): void {
    this.resync = true;
    // The replay is for a new connection, which has taken nothing yet.
    this.waiting = false;
  }

  /** The receiver takes ops again: send what was committed while it could not. */
  resume(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.flush();
  }

  commit(): void {
    if (traceMotion) trace("director rendered");
    this.committed = true;
    for (const text of this.texts) this.refresh(text);
    this.texts.clear();
    traceStep("layout", () => this.layout());
    this.queueFlush();
  }

  /** Share a single flush across scene commits and imperative submissions. */
  queueFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flushQueued = false;
      this.flush();
    });
  }

  /** Send what is committed, unless it waits for text to be measured or for the receiver. */
  flush(): void {
    if (this.measureTimer) return;
    this.notifyLayout();
    if (this.measureTimer || this.waiting) return;
    if (this.resync) {
      this.resync = false;
      if (this.streams) for (const stream of this.streams.values()) stream.reset();
      // A compositor met anew knows no shaders; one that does takes them again unchanged.
      this.sentShaders.clear();
      this.ops = [{ op: "reset" }];
      this.sets.clear();
      for (const child of this.children) {
        this.emitCreate(child);
        this.ops.push({ op: "insert", parent: this.id, id: child.id, before: null });
      }
    }
    if (this.ops.length > 0) {
      const ops = this.ops;
      this.ops = [];
      this.unsent.clear();
      this.sets.clear();
      const defines = shaderOps(ops, this.sentShaders);
      // Until the receiver takes this, what follows merges into one commit: a
      // node changed in several sends one set, with its latest values.
      const sent = traceStep(`sending ${ops.length} ops`, () => this.send(defines.length > 0 ? [...defines, ...ops] : ops));
      if (traceMotion) trace(`director sent ${ops.length} ops`);
      if (sent === false) this.waiting = true;
    }
    if (!this.waiting && this.streams) {
      for (const [node, stream] of this.streams) {
        try {
          if (!stream.send()) {
            // Resume with the next viewport. An animation with large packets
            // could otherwise monopolize every writable interval.
            this.streams.delete(node);
            this.streams.set(node, stream);
            this.waiting = true;
            break;
          }
        } catch (error) {
          this.onError(error);
        }
      }
    }
  }

  /** Call onLayout handlers; what they render joins this frame. */
  private notifyLayout(): void {
    for (let pass = 0; this.laidOut.size > 0 && pass < maxLayoutPasses; pass++) {
      const laidOut = [...this.laidOut];
      this.laidOut.clear();
      reconciler.flushSyncFromReconciler(() => {
        for (const instance of laidOut) {
          if (!instance.attached || !instance.layout) continue;
          try {
            instance.onLayout?.(instance.layout);
          } catch (error) {
            this.onError(error);
          }
        }
      });
    }
    this.laidOut.clear();
  }

  receiveMeasurements(results: readonly { key: number; width: number; height: number }[]): void {
    this.textMetrics.resolve(results);
    for (const { key } of results) {
      this.awaiting.delete(key);
      this.resolvedDirtyKeys.add(key);
    }
    if (this.awaiting.size === 0) this.measured();
  }

  dispatch(message: WireEvent): void {
    const target = this.instances.get(message.node);
    if (!target) return;
    const declared = isSettleEvent(message.name) ? placement(target) : null;
    // As in the DOM, a click's updates render before this task ends, while a
    // stream of moves batches into fewer renders.
    const previous = updatePriority;
    updatePriority = continuousEvents.has(message.name) ? ContinuousEventPriority : DiscreteEventPriority;
    try {
      this.deliver(target, message);
    } finally {
      updatePriority = previous;
    }
    // A native drag or resize leaves the node where the pointer did. Once the
    // handler's render has committed, any place it did not change is declared
    // again, so the node returns to it instead of staying stranded.
    if (declared) queueMicrotask(() => this.redeclare(target, declared));
  }

  private deliver(target: Instance, message: WireEvent): void {
    const name = message.name;
    const event = toStageEvent(message) as unknown as Record<string, unknown>;
    let stopped = false;
    // As on a DOM event, the nodes and stopPropagation are not enumerable: an event kept whole
    // or spread into state, which may be saved as JSON, holds only its own values.
    Object.defineProperties(event, {
      target: { value: target },
      currentTarget: { value: null, writable: true },
      stopPropagation: {
        value: () => {
          stopped = true;
        },
      },
    });
    const call = (node: Instance) => {
      const handler = node.handlers.get(name);
      if (!handler) return;
      event.currentTarget = node;
      handler(event as never);
    };

    if (name === "pointerenter" || name === "pointerleave") {
      // Like mouseenter and mouseleave: each ancestor the pointer entered or
      // left hears it, outermost first on entry and innermost first on exit.
      const other = this.instances.get(Number(event[name === "pointerenter" ? "from" : "to"]));
      delete event.from;
      delete event.to;
      Object.defineProperty(event, "relatedTarget", { value: other ?? null });
      const kept = new Set(ancestry(other));
      const changed = ancestry(target).filter((node) => !kept.has(node));
      for (const node of name === "pointerenter" ? changed.reverse() : changed) call(node);
    } else if (bubblingEvents.has(name)) {
      for (let node: Instance | null = target; node && !stopped; node = node.parent) call(node);
    } else {
      call(target);
    }
  }

  private redeclare(instance: Instance, declared: WireProps): void {
    if (!instance.attached) return;
    const current = placement(instance);
    const unchanged: WireProps = {};
    for (const [key, value] of Object.entries(declared)) {
      if (current[key] === value) unchanged[key] = value;
    }
    if (Object.keys(unchanged).length === 0) return;
    this.queueSet(instance, unchanged);
    this.flush();
  }

  appendInitial(parent: Instance, child: Instance): void {
    parent.children.push(child);
    child.parent = parent;
    if (parent.html) this.inherit(child);
  }

  insert(parent: Parent, child: Instance, before: Instance | null): void {
    const siblings = parent.children;
    const existing = siblings.indexOf(child);
    if (existing >= 0) siblings.splice(existing, 1);
    if (before) siblings.splice(siblings.indexOf(before), 0, child);
    else siblings.push(child);
    child.parent = parent === this ? null : (parent as Instance);
    if (child.html || child.parent?.html) this.inherit(child);
    if (child.inline) {
      this.contentChanged(child);
      return;
    }
    if (parent === this || (parent as Instance).attached) {
      if (child.attached) this.placeInLayout(child);
      else this.emitCreate(child);
      this.ops.push({ op: "insert", parent: parent.id, id: child.id, before: before?.id ?? null });
    }
  }

  remove(parent: Parent, child: Instance): void {
    parent.children.splice(parent.children.indexOf(child), 1);
    if (child.inline) {
      this.contentChanged(parent as Instance);
      child.parent = null;
      return;
    }
    child.yoga?.getParent()?.removeChild(child.yoga);
    this.freeLayout(child);
    child.parent = null;
    if (child.attached) {
      this.ops.push({ op: "remove", parent: parent.id, id: child.id });
      this.detach(child);
    }
  }

  update(instance: Instance, props: Record<string, unknown>): void {
    if (instance.inline) {
      instance.inline.props = props;
      this.contentChanged(instance);
      return;
    }
    const previous = sent(instance);
    const style = instance.style;
    // Most updates change a few plain props, which need no normalizing of the rest.
    const patched = this.patch ? patchProps(instance.type, instance.props, props, instance) : null;
    if (!patched) {
      const normalized = normalizeProps(instance.type, props);
      instance.declared = normalized.wire;
      instance.holdsNaN = undefined;
      instance.handlers = normalized.handlers;
      instance.style = normalized.style;
      instance.onLayout = normalized.onLayout;
    }
    instance.props = props;
    // Fast-path no-op prop updates (e.g. parent re-renders where child props/style/handlers are unchanged):
    // skips compose(), geometry(), textChanged(), and diffKeys() completely.
    if (
      patched !== null &&
      patched.length === 0 &&
      instance.style === style &&
      !this.texts.has(instance) &&
      !layoutHoldsNaN(instance)
    ) {
      return;
    }
    // Fast-path pure visual x/y shifts on relative-positioned nodes (e.g. ScrollView content)
    // without dirtying Yoga or walking the layout tree.
    if (
      instance.yoga &&
      instance.layout &&
      instance.style !== style &&
      isRelativeVisualOffset(style) &&
      isRelativeVisualOffset(instance.style)
    ) {
      const dx = num(instance.style.x) - num(style.x);
      const dy = num(instance.style.y) - num(style.y);
      if (dx !== 0 || dy !== 0) {
        instance.layout = {
          x: instance.layout.x + dx,
          y: instance.layout.y + dy,
          width: instance.layout.width,
          height: instance.layout.height,
        };
        if (instance.onLayout) this.laidOut.add(instance);
      }
    }
    instance.wire = this.compose(instance);
    if (instance.yoga) {
      if (instance.style !== style && !sameStyle(style, instance.style)) {
        this.applyStyle(instance, style);
      }
      if (instance.type === "text" && textChanged(previous, instance.wire)) {
        instance.yoga.markDirty();
        this.layoutDirty = true;
      }
    }
    // Only the patched props can differ, unless the text inside a Text changed
    // in this commit and was not composed yet, or a NaN from layout is sent again.
    if (patched && !this.texts.has(instance) && !layoutHoldsNaN(instance)) {
      const changes = diffKeys(previous, sent(instance), patched);
      if (changes && instance.attached) this.queueSet(instance, changes);
    } else {
      this.sendChanges(instance, previous);
    }
  }

  setHidden(instance: Instance, hidden: boolean): void {
    const previous = sent(instance);
    instance.hidden = hidden;
    if (instance.inline) this.contentChanged(instance);
    else this.sendChanges(instance, previous);
  }

  private compose(instance: Instance): WireProps {
    const inline = instance.type === "text" && instance.children.length > 0
      ? composeText(instance)
      : null;
    const geometry = instance.layout ? this.geometry(instance, instance.layout) : null;
    return inline || geometry ? { ...instance.declared, ...inline, ...geometry } : instance.declared;
  }

  /** Sends a Text whose inline content changed. */
  private refresh(instance: Instance): void {
    const previous = sent(instance);
    instance.wire = this.compose(instance);
    if (instance.yoga && textChanged(previous, instance.wire)) {
      instance.yoga.markDirty();
      this.layoutDirty = true;
    }
    this.sendChanges(instance, previous);
  }

  private sendChanges(instance: Instance, previous: WireProps): void {
    const changes = diffWire(previous, sent(instance));
    if (changes && instance.attached) this.queueSet(instance, changes);
  }

  private queueSet(instance: Instance, props: WireProps): void {
    const pending = this.sets.get(instance);
    if (pending) {
      Object.assign(pending, props);
    } else {
      this.sets.set(instance, props);
      this.ops.push({ op: "set", id: instance.id, props });
    }
  }

  private emitCreate(instance: Instance): void {
    instance.attached = true;
    this.instances.set(instance.id, instance);
    if (!instance.yoga) this.placeInLayout(instance);
    // Layout writes into these props until they are sent, and future layout frames
    // mutate instance.wire in place, so create ops always own a detached copy.
    const props = { ...sent(instance) };
    this.unsent.set(instance, props);
    this.ops.push({ op: "create", id: instance.id, type: wireType(instance.type), props });
    for (const child of instance.children) {
      if (child.inline) continue;
      this.emitCreate(child);
      this.ops.push({ op: "insert", parent: instance.id, id: child.id, before: null });
    }
  }

  private detach(instance: Instance): void {
    instance.attached = false;
    this.instances.delete(instance.id);
    for (const child of instance.children) this.detach(child);
  }

  // Layout.

  private createLayoutNode(instance: Instance): YogaNode {
    const yoga = createLayoutNode();
    instance.yoga = yoga;
    this.applyStyle(instance);
    if (instance.type === "text") {
      yoga.setMeasureFunc(
        textMeasure(
          this.textMetrics,
          () => instance.wire,
          instance.html !== null,
          (key) => {
            let set = this.pendingTextByKey.get(key);
            if (!set) {
              set = new Set();
              this.pendingTextByKey.set(key, set);
            }
            set.add(instance);
          },
        ),
      );
    }
    return yoga;
  }


  /**
   * Gives an attached `child` its place in its parent Box's layout, after the
   * siblings before it; an outermost Box becomes a layout root.
   */
  private placeInLayout(child: Instance): void {
    const parent = child.parent;
    child.yoga?.getParent()?.removeChild(child.yoga);
    if (parent?.type === "box" && flexItems.has(child.type)) {
      const yoga = child.yoga ?? this.createLayoutNode(child);
      let index = 0;
      for (const sibling of parent.children) {
        if (sibling === child) break;
        if (sibling.yoga) index++;
      }
      parent.yoga!.insertChild(yoga, index);
      this.layoutDirty = true;
    } else if (child.type === "box") {
      child.yoga ??= this.createLayoutNode(child);
      this.layoutRoots.add(child);
      this.layoutDirty = true;
    }
  }

  /** Frees the Yoga nodes of `instance` and of every Box below it. */
  private freeLayout(instance: Instance): void {
    const visit = (node: Instance, top: boolean) => {
      if (node.yoga && (top || this.layoutRoots.has(node))) {
        node.yoga.freeRecursive();
        this.layoutDirty = true;
      }
      this.layoutRoots.delete(node);
      this.laidOut.delete(node);
      for (const child of node.children) visit(child, false);
      node.yoga = null;
      node.layout = null;
    };
    visit(instance, true);
  }

  private layout(): void {
    if (!this.layoutDirty) return;
    this.layoutDirty = false;
    for (const root of this.layoutRoots) {
      if (!root.yoga!.isDirty()) continue;
      calculateLayout(root.yoga!);
    }
    // When real compositor text measurements are pending and we will relayout once they arrive,
    // defer applying estimate geometry so we don't walk & mutate the entire tree twice per resize.
    const willDefer =
      Boolean(this.measure) &&
      this.measureRounds < maxMeasureRounds &&
      this.textMetrics.hasPending();
    if (willDefer) {
      this.layoutDirty = true;
    } else {
      for (const root of this.layoutRoots) {
        if (root.yoga!.hasNewLayout()) this.applyLayout(root);
      }
    }
    this.requestMeasurements();
  }

  private applyLayout(instance: Instance): void {
    // A hidden node keeps its last box, to reappear from where it was.
    if (instance.style.display === "none") return;
    const yoga = instance.yoga!;
    if (!yoga.hasNewLayout()) return;
    yoga.markLayoutSeen();
    const isRoot = this.isLayoutRoot(instance);
    const relOffset = !isRoot && isRelativeVisualOffset(instance.style);
    const x = isRoot
      ? num(instance.style.x)
      : yoga.getComputedLeft() + (relOffset ? num(instance.style.x) : 0);
    const y = isRoot
      ? num(instance.style.y)
      : yoga.getComputedTop() + (relOffset ? num(instance.style.y) : 0);
    const width = yoga.getComputedWidth();
    const height = yoga.getComputedHeight();
    const prev = instance.layout;
    if (!prev || prev.x !== x || prev.y !== y || prev.width !== width || prev.height !== height) {
      const box = { x, y, width, height };
      instance.layout = box;
      this.placeBox(instance, box, isRoot);
      if (instance.onLayout) this.laidOut.add(instance);
    }
    if (instance.type !== "box") return;
    for (const child of instance.children) if (child.yoga) this.applyLayout(child);
  }

  private isLayoutRoot(instance: Instance): boolean {
    return this.layoutRoots.has(instance);
  }

  /** Wire props placing `instance` in `box`; a layout root keeps its own position. */
  private geometry(instance: Instance, box: LayoutBox): WireProps {
    const values: WireProps = this.isLayoutRoot(instance) ? {} : { x: box.x, y: box.y };
    // A web element's lines sit in the middle of their line height, as CSS puts them.
    if (instance.html && instance.type === "text" && values.y !== undefined) {
      values.y = box.y + leading(this.textMetrics, instance.wire) / 2;
    }
    values.width = box.width;
    // Text takes its height from its lines.
    if (instance.type !== "text") values.height = box.height;
    return values;
  }

  private placeBox(instance: Instance, box: LayoutBox, isRoot: boolean): void {
    let wire = instance.wire;
    const pending = this.unsent.get(instance);
    let changes: WireProps | null = null;
    const setField = (key: "x" | "y" | "width" | "height", val: number) => {
      if (wire[key] === val) return;
      if (wire === instance.declared) {
        wire = { ...wire };
        instance.wire = wire;
      }
      wire[key] = val;
      if (pending) pending[key] = val;
      else (changes ??= {})[key] = val;
    };
    if (!isRoot) {
      setField("x", box.x);
      const y =
        instance.html && instance.type === "text"
          ? box.y + leading(this.textMetrics, wire) / 2
          : box.y;
      setField("y", y);
    }
    setField("width", box.width);
    if (instance.type !== "text") setField("height", box.height);
    if (changes && instance.attached) this.queueSet(instance, changes);
  }

  private requestMeasurements(): void {
    if (!this.textMetrics.hasPending()) return;
    const requests = this.textMetrics.takePending();
    if (!this.measure) {
      // Without a compositor to ask, estimates stand.
      this.textMetrics.settle(requests);
      for (const req of requests) this.resolvedDirtyKeys.add(req.key);
      this.relayoutText();
      return;
    }
    this.measure(requests);
    // After enough rounds this commit goes out with estimates, and the sizes, still
    // asked for, lay it out again when they come (receiveMeasurements). Estimates
    // are never kept as sizes: a text wrapped to a width it was never measured at
    // would keep a one-line estimate's height for good.
    if (this.measureRounds >= maxMeasureRounds) return;
    this.measureRounds++;
    for (const request of requests) this.awaiting.set(request.key, request);
    this.measureTimer ??= setTimeout(() => {
      // A slow compositor: go on with estimates, and lay out again when its answers come.
      for (const key of this.awaiting.keys()) this.resolvedDirtyKeys.add(key);
      this.awaiting.clear();
      this.measured();
    }, measureTimeoutMs);
  }

  private measured(): void {
    if (this.measureTimer) clearTimeout(this.measureTimer);
    this.measureTimer = null;
    this.relayoutText();
    if (!this.measureTimer) {
      this.measureRounds = 0;
      this.flush();
    }
  }

  /** Lays out again, dirtying ONLY the exact <Text> nodes whose measurements resolved. */
  private relayoutText(): void {
    if (this.resolvedDirtyKeys.size > 0) {
      for (const key of this.resolvedDirtyKeys) {
        const nodes = this.pendingTextByKey.get(key);
        if (!nodes) continue;
        this.pendingTextByKey.delete(key);
        for (const node of nodes) {
          if (node.attached && node.yoga) {
            node.yoga.markDirty();
            this.layoutDirty = true;
          }
        }
      }
      this.resolvedDirtyKeys.clear();
    }
    this.layout();
  }
}

/** A Text's content from the strings and Texts inside it: Pango markup once any is styled. */
function composeText(root: Instance): WireProps {
  const raw = root.declared.markup === true;
  const styled = raw || root.children.some((child) => child.inline?.text === null);
  const write = (node: Instance, font: SpanFont): string => {
    if (node !== root && node.children.length === 0) {
      const { text, children } = node.inline!.props;
      const content = typeof text === "string" ? text : isTextContent(children) ? textContent(children) : "";
      return styled && !raw ? escapeMarkup(content) : content;
    }
    let out = "";
    for (const child of node.children) {
      const inline = child.inline;
      if (!inline || child.hidden) continue;
      if (inline.text !== null) {
        out += styled && !raw ? escapeMarkup(inline.text) : inline.text;
      } else {
        const [attributes, inner] = spanAttributes(inline.props, font);
        out += `<span${attributes}>${write(child, inner)}</span>`;
      }
    }
    return out;
  };
  const text = write(root, {
    weight: num(root.declared.fontWeight) || 400, italic: root.declared.italic === true,
    size: num(root.declared.fontSize) || 14,
    variations: typeof root.declared.fontVariations === "string" ? root.declared.fontVariations : undefined,
    opticalSize: typeof root.declared.opticalSize === "number" ? root.declared.opticalSize : undefined,
  });
  return styled ? { text, markup: true } : { text };
}

function layoutHoldsNaN(instance: Instance): boolean {
  const box = instance.layout;
  return box !== null && (box.x !== box.x || box.y !== box.y || box.width !== box.width
                          || box.height !== box.height);
}

function num(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

function sameStyle(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  let count = 0;
  for (const key in left) {
    if (left[key] !== right[key]) return false;
    count++;
  }
  let rightCount = 0;
  for (const _ in right) rightCount++;
  return count === rightCount;
}

function textChanged(previous: WireProps, next: WireProps): boolean {
  return textKeys.some((key) => previous[key] !== next[key]);
}

/** `node` and its ancestors, innermost first. */
function ancestry(node: Instance | undefined): Instance[] {
  const chain: Instance[] = [];
  for (let current = node ?? null; current; current = current.parent) chain.push(current);
  return chain;
}

const placementKeys = ["x", "y", "width", "height"] as const;

function isSettleEvent(event: string): boolean {
  return event === "dragend" || event === "resizeend";
}

/** The declared x, y, width and height of `instance`. */
function placement(instance: Instance): WireProps {
  const wire = sent(instance);
  const out: WireProps = {};
  for (const key of placementKeys) if (wire[key] !== undefined) out[key] = wire[key];
  return out;
}

function sent(instance: Instance): WireProps {
  return instance.hidden ? { ...instance.wire, visible: false } : instance.wire;
}

let updatePriority: number = NoEventPriority;
const hostContext = {};
/** The context below a <Text>, where strings and Texts are inline content. */
const textContext = {};
/** The context below a box web element, where a string is a Text of its own. */
const boxContext = {};

// The published typings trail react-reconciler 0.34, so the configuration is
// checked against the methods React actually calls rather than those types.
const hostConfig = {
  rendererPackageName: "proscenium",
  rendererVersion: version,
  isPrimaryRenderer: true,
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  NotPendingTransition: null,
  HostTransitionContext: createContext(null),

  // React treats a null host context as missing.
  getRootHostContext: () => hostContext,
  getChildHostContext: (_parent: object, type: string) => {
    const kind = htmlKind(type);
    return type === "text" || kind === "text" ? textContext : kind === "box" ? boxContext : hostContext;
  },
  getPublicInstance: (instance: Instance): StageElement => instance,
  prepareForCommit: () => null,
  resetAfterCommit: (container: Container) => container.commit(),
  preparePortalMount: () => undefined,
  // A Text node's string children are its content, not child nodes.
  shouldSetTextContent: (type: string, props: Record<string, unknown>) =>
    (type === "text" || htmlKind(type) === "text") && isTextContent(props.children),
  createTextInstance(text: string, container: Container, context: object) {
    if (context === boxContext) return container.createHtmlString(text);
    if (context !== textContext) {
      throw new TypeError(`Stage has no text nodes; wrap ${JSON.stringify(text)} in <Text>`);
    }
    return container.createText(text);
  },
  commitTextUpdate(instance: Instance, _previous: string, text: string) {
    if (instance.html) instance.container.updateHtml(instance, { text });
    else instance.container.setText(instance, text);
  },
  resetTextContent(instance: Instance) {
    instance.container.contentChanged(instance);
  },

  createInstance(type: HostType, props: Record<string, unknown>, container: Container, context: object) {
    if (htmlKind(type)) return container.createHtml(type, props, context === textContext);
    return container.create(type, props, context === textContext);
  },
  appendInitialChild(parent: Instance, child: Instance) {
    parent.container.appendInitial(parent, child);
  },
  finalizeInitialChildren(instance: Instance) {
    instance.container.finishText(instance);
    return false;
  },

  appendChild(parent: Instance, child: Instance) {
    parent.container.insert(parent, child, null);
  },
  appendChildToContainer(container: Container, child: Instance) {
    container.insert(container, child, null);
  },
  insertBefore(parent: Instance, child: Instance, before: Instance) {
    parent.container.insert(parent, child, before);
  },
  insertInContainerBefore(container: Container, child: Instance, before: Instance) {
    container.insert(container, child, before);
  },
  removeChild(parent: Instance, child: Instance) {
    parent.container.remove(parent, child);
  },
  removeChildFromContainer(container: Container, child: Instance) {
    container.remove(container, child);
  },
  clearContainer(container: Container) {
    for (const child of [...container.children]) container.remove(container, child);
  },
  commitUpdate(instance: Instance, _type: HostType, _previous: unknown, next: Record<string, unknown>) {
    if (instance.html) instance.container.updateHtml(instance, next);
    else instance.container.update(instance, next);
  },
  hideInstance(instance: Instance) {
    instance.container.setHidden(instance, true);
  },
  unhideInstance(instance: Instance) {
    instance.container.setHidden(instance, false);
  },
  hideTextInstance(instance: Instance) {
    instance.container.setHidden(instance, true);
  },
  unhideTextInstance(instance: Instance) {
    instance.container.setHidden(instance, false);
  },
  detachDeletedInstance: () => undefined,

  setCurrentUpdatePriority(priority: number) {
    updatePriority = priority;
  },
  getCurrentUpdatePriority: () => updatePriority,
  resolveUpdatePriority: () => (updatePriority === NoEventPriority ? DefaultEventPriority : updatePriority),
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,
  trackSchedulerEvent: () => undefined,
  shouldAttemptEagerTransition: () => false,
  requestPostPaintCallback: () => undefined,
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: () => undefined,
  suspendInstance: () => undefined,
  suspendOnActiveViewTransition: () => undefined,
  waitForCommitToBeReady: () => null,
  getSuspendedCommitReason: () => null,
  resetFormInstance: () => undefined,
  beforeActiveInstanceBlur: () => undefined,
  afterActiveInstanceBlur: () => undefined,
  getInstanceFromNode: () => null,
  getInstanceFromScope: () => null,
  prepareScopeUpdate: () => undefined,
  createFragmentInstance: () => null,
};

type Reconciler = ReturnType<typeof createReconciler>;
export const reconciler: Reconciler = createReconciler(hostConfig as never);
// Registers with React DevTools when its backend is loaded (--dev); a no-op otherwise.
reconciler.injectIntoDevTools();

export function createRoot(container: Container, onError: (error: unknown) => void) {
  return reconciler.createContainer(container, ConcurrentRoot, null, false, null, "stage",
    onError, onError, onError, () => undefined, null);
}
