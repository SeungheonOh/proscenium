// One director session: the compositor connection, mirrored state, and the
// React root rendering into it. A process hosts a single session, which hooks
// and actions reach through `currentSession`.

import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { Connection } from "./connection.js";
import { Container, createRoot, reconciler } from "./host.js";
import type { StageInputEvent, StageKeyEvent } from "./events.js";
import type { InjectedPointer, Op, OutputConfig, ServerMessage, TextQuery, TextQueryResult,
  WireNodeProps, WireProps, WireScroll, WireTypography, WireValue } from "./protocol.js";
import { supportedShader } from "./shader.js";
import { type Motion, wireMotion } from "./motion.js";
import { parseChord, resolveAsset } from "./props.js";
import { Store, type Rectangle } from "./store.js";
import { traceNote, traceThreshold } from "./trace.js";

export type { OutputConfig } from "./protocol.js";

export interface CameraMove {
  x?: number;
  y?: number;
  zoom?: number;
  /** Degrees. */
  rotation?: number;
}

/** A window, or an output or a region of it in its logical pixels. */
export type ShareSource = { window: number } | { output?: string; region?: Rectangle };

/** Straight-alpha RGBA pixels, top row first. */
export interface Screenshot {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/**
 * What the remote viewer page calls itself: in a browser's tab, as an installed
 * app and on its own cards. A world module exports one as `remoteIdentity`.
 */
export interface RemoteIdentity {
  /** E.g. "Proscenium Remote". */
  name: string;
  /** Under an installed app's icon, where a long name is cut short; NAME by default. */
  shortName?: string;
  /**
   * A square PNG, 32 to 1024 pixels a side, or a small and a large one (192 and
   * 512 suit browsers), with a margin for the platforms that crop app icons to
   * a circle. A path, from the world's entry. Without one the icon is Proscenium's.
   */
  icon?: string | readonly string[];
}

/**
 * How input behaves; what is left out keeps its default, the behaviour of a
 * world that sets nothing.
 */
export interface InputSettings {
  /** Keys a second while held (default 33; 0 repeats nothing), after `repeatDelay` ms (500). */
  repeatRate?: number;
  repeatDelay?: number;
  /** A key press hides the cursor until the pointer moves (default false). */
  hideCursorOnKey?: boolean;
  /** Touchpads: content follows the fingers (default true). */
  naturalScroll?: boolean;
  /** Touchpads: scroll distance times this (default 1). */
  scrollFactor?: number;
  /**
   * Scrolling by fingers (touchpads) and by everything else (mouse wheels, trackpoints) set
   * apart: `naturalScroll` (touchpads
   * default true, mice false) and `scrollFactor` (default 1; a mouse's scales its wheel's
   * notches too, in 120ths). Over `naturalScroll` and `scrollFactor` above, which are the
   * touchpad's. A window's `scrollTouchpad` or `scrollMouse` replaces the factor for its
   * scrolling. Compositors without "scroll-settings" leave them out: there mice keep their
   * defaults.
   */
  touchpad?: ScrollSettings;
  mouse?: ScrollSettings;
  /** Touchpads: a tap clicks (default true). */
  tapToClick?: boolean;
  /** Touchpads: click with two fingers for the right button, three for the middle, instead of by where the click lands. */
  clickfinger?: boolean;
  /** Keyboards start with Num Lock on (default false). */
  numlock?: boolean;
}

/** How one class of pointer scrolls (InputSettings `touchpad` and `mouse`). */
export interface ScrollSettings {
  /** Content follows the fingers, or the wheel turns as content does. */
  naturalScroll?: boolean;
  /** Scroll distance times this, 0.01 to 100. */
  scrollFactor?: number;
}

export interface SessionOptions {
  socket: string;
  /** Exit once this process is no longer our parent, i.e. the compositor died. */
  parentPid?: number;
  onError?: (error: unknown) => void;
  /** The compositor refused this director for good, e.g. a newer one replaced it. */
  onRejected?: (reason: string) => void;
}

let current: Session | null = null;

export function currentSession(): Session {
  if (!current) throw new Error("No Stage session is running; start one with run().");
  return current;
}

/** Query Pango text geometry on the active session, or null when no session is connected (e.g. unit tests). */
export function queryText(props: WireProps, query: TextQuery): Promise<TextQueryResult> | null {
  if (!current) return null;
  return current.queryText(props, query);
}

/** SETTINGS as `set-input` has them, or undefined when there are none. */
function wireScroll(settings: ScrollSettings | undefined): WireScroll | undefined {
  return settings && { "natural-scroll": settings.naturalScroll, "scroll-factor": settings.scrollFactor };
}

const typographyKeys = ["fontVariations", "fontFeatures", "opticalSize", "letterSpacing",
                        "hinting", "contrast", "subpixel"] satisfies (keyof WireTypography)[];

function withoutTypography(props: WireProps): WireProps {
  if (!typographyKeys.some((key) => key in props)) return props;
  const next = { ...props };
  for (const key of typographyKeys) delete next[key];
  return next;
}

export class Session {
  readonly store = new Store();
  private readonly container: Container;
  private readonly root: ReturnType<typeof createRoot>;
  private readonly connection: Connection;
  private readonly onError: (error: unknown) => void;
  private readonly onRejected: (reason: string) => void;
  private readonly screenshots = new Map<number, {
    resolve: (shot: Screenshot) => void; reject: (error: Error) => void }>();
  private readonly textQueries = new Map<number, {
    resolve: (result: TextQueryResult) => void; reject: (error: Error) => void }>();
  private nextScreenshot = 1;
  private nextTextQuery = 1;
  private nextClipboardFile = 1;
  /** Whoever holds the keyboard, latest last: only the latest hears keys. */
  private readonly grabs: ((event: StageKeyEvent) => void)[] = [];
  private readonly watchers = new Set<(event: StageInputEvent) => void>();
  private remoteIdentity: RemoteIdentity | null = null;
  private inputSettings: InputSettings = {};
  /** Idle thresholds watched, by how many watch each. */
  private readonly idleWatches = new Map<number, number>();
  private idleInhibits = 0;
  /** What the world last asked of the lock, null before it asks; kept when the world fails or reloads. */
  private lockWanted: boolean | null = null;
  /** This connection holds the compositor's lock. */
  private lockHeld = false;
  private lockQueued = false;
  private readonly keySends = new Map<number, (sent: boolean) => void>();
  private nextKeys = 1;

  constructor(options: SessionOptions) {
    if (current) throw new Error("A Stage session is already running.");
    current = this;
    this.onError = options.onError ?? ((error) => console.error("[stage]", error));
    this.onRejected = options.onRejected ?? (() => undefined);
    this.container = new Container({
      send: (ops) => {
        // The lock goes first: a commit that shows the lock comes after the session is locked.
        this.sendLock();
        return this.connection.send({ type: "commit", ops: this.supported(ops) });
      },
      measure: (requests) => this.connection.send({
        type: "measure", requests: this.store.hasFeature("typography") ? requests
          : requests.map(({ key, props }) => ({ key, props: withoutTypography(props) })),
      }),
      onError: this.onError,
    });
    this.root = createRoot(this.container, this.onError);
    this.connection = new Connection(options.socket, {
      message: (message) => this.receive(message),
      // Whatever is committed while disconnected is replayed on reconnect.
      closed: () => {
        this.container.requestResync();
        for (const { reject } of this.screenshots.values()) reject(new Error("The compositor went away."));
        this.screenshots.clear();
        for (const { reject } of this.textQueries.values()) reject(new Error("The compositor went away."));
        this.textQueries.clear();
        for (const resolve of this.keySends.values()) resolve(false);
        this.keySends.clear();
      },
      orphaned: () => this.onRejected("The compositor exited."),
      drained: () => this.container.resume(),
    }, options.parentPid);
  }

  start(): void {
    this.connection.start();
  }

  /** Disconnect and unmount the world now, so its effects clean up, e.g. stop child processes. */
  stop(): void {
    this.connection.stop();
    reconciler.flushSyncFromReconciler(() =>
      reconciler.updateContainer(null, this.root, null, () => undefined));
    current = null;
  }

  /** Attach an optional producer to the scene commit and reconnect lifecycle. */
  bindGpu(node: number, reset: () => void, encode: () => Buffer | undefined): () => void {
    return this.container.bindStream(node, {
      reset,
      send: () => {
        if (!this.connection.connected || !this.store.hasFeature("gpu-v1")) return true;
        const packet = encode();
        return !packet || this.connection.sendGpu(node, packet);
      },
    });
  }

  queueFlush(): void {
    this.container.queueFlush();
  }

  render(element: ReactNode): void {
    reconciler.updateContainer(element, this.root, null, () => undefined);
  }

  focus(window: number | null): void {
    this.connection.send({ type: "focus", window });
  }

  close(window: number): void {
    this.connection.send({ type: "close", window });
  }

  crossfade(window: number, seconds: number): void {
    this.connection.send({ type: "crossfade", window, seconds });
  }

  /** Share WINDOW, or OUTPUT (or a REGION of it), for screen-sharing request ID. */
  acceptShare(id: number, source: ShareSource): void {
    this.connection.send({ type: "share-accept", id, ...source });
  }

  /** Decline a screen-sharing request, or stop a running share. */
  cancelShare(id: number): void {
    this.connection.send({ type: "share-cancel", id });
  }

  /** Capture SOURCE at full resolution, as the outputs show it now. */
  screenshot(source: ShareSource = {}): Promise<Screenshot> {
    if (!this.connection.connected) return Promise.reject(new Error("Not connected to the compositor."));
    const id = this.nextScreenshot++;
    return new Promise((resolve, reject) => {
      this.screenshots.set(id, { resolve, reject });
      this.connection.send({ type: "capture", id, ...source });
    });
  }

  /** Query Pango hit-testing, caret position, selection rects, and visual lines for PROPS. */
  queryText(props: WireProps, query: TextQuery): Promise<TextQueryResult> {
    if (!this.connection.connected) return Promise.reject(new Error("Not connected to the compositor."));
    if (!this.store.hasFeature("typography")) {
      props = withoutTypography(props);
      if (query.baselines !== undefined) {
        query = { ...query };
        delete query.baselines;
      }
    }
    const id = this.nextTextQuery++;
    return new Promise((resolve, reject) => {
      this.textQueries.set(id, { resolve, reject });
      this.connection.send({ type: "text-query", id, props, ...query });
    });
  }

  private async receiveScreenshot(message: Extract<ServerMessage, { type: "captured" }>): Promise<void> {
    const pending = this.screenshots.get(message.id);
    this.screenshots.delete(message.id);
    if (!message.path) {
      pending?.reject(new Error(message.error ?? "The compositor could not take the screenshot."));
      return;
    }
    try {
      const pixels = await readFile(message.path);
      pending?.resolve({ width: message.width ?? 0, height: message.height ?? 0, pixels });
    } catch (error) {
      pending?.reject(error as Error);
    } finally {
      await rm(message.path, { force: true });
    }
  }

  /** Put TEXT on the clipboard, as if a client had copied it. */
  copy(text: string): void {
    this.store.rememberClipboard(text);
    this.connection.send({ type: "set-clipboard", text });
  }

  /** Put DATA on the clipboard as MIME, e.g. a PNG as "image/png". */
  async copyData(mime: string, data: Uint8Array): Promise<void> {
    // The compositor reads the file from the runtime directory and deletes it.
    const directory = process.env.XDG_RUNTIME_DIR ?? tmpdir();
    const path = join(directory, `proscenium-clipboard-${process.pid}-${this.nextClipboardFile++}`);
    await writeFile(path, data, { mode: 0o600 });
    if (this.connection.connected) this.connection.send({ type: "set-clipboard", mime, path });
    else await rm(path, { force: true });
  }

  /**
   * Take the keyboard: until released, keys no shortcut takes go to HANDLER
   * instead of windows and pages, which lose keyboard focus meanwhile. A later
   * grab takes over from an earlier one until it is released.
   */
  grabKeyboard(handler: (event: StageKeyEvent) => void): () => void {
    this.grabs.push(handler);
    if (this.grabs.length === 1) this.sendGrab();
    return () => {
      const index = this.grabs.lastIndexOf(handler);
      if (index < 0) return;
      this.grabs.splice(index, 1);
      if (this.grabs.length === 0) this.sendGrab();
    };
  }

  /**
   * Lock the session, or unlock it. The compositor holds the lock itself: until
   * this director unlocks it, no client hears input or has the keyboard, and it
   * stays locked if the director fails, restarts or disconnects. Only a director
   * that locked, or locked again after connecting, unlocks. Sent before the next
   * commit, so the commit that draws the lock comes after it. Without the
   * compositor's "session-lock" nothing is sent.
   */
  setLocked(locked: boolean): void {
    if (this.lockWanted === locked) return;
    this.lockWanted = locked;
    // The compositor set aside what this connection committed to a session someone else locked:
    // taking the lock, it replays the whole scene.
    if (locked && !this.lockHeld && this.store.locked() && this.connection.connected) {
      this.container.requestResync();
      queueMicrotask(() => this.container.flush());
    }
    if (this.lockQueued) return;
    this.lockQueued = true;
    queueMicrotask(() => {
      this.lockQueued = false;
      this.sendLock();
    });
  }

  private sendLock(): void {
    if (!this.connection.connected || !this.store.hasFeature("session-lock")) return;
    // A lock this connection does not hold is not its to open: it only ever opens its own.
    const wanted = this.lockWanted === true;
    if (wanted === this.lockHeld) return;
    this.lockHeld = wanted;
    this.connection.send({ type: "session-lock", locked: wanted });
    this.store.setLocked(wanted);
  }

  /**
   * Press and release the key of CHORD, e.g. "Ctrl+Shift+Insert", in the focused
   * window or WINDOW, which sees exactly the chord's modifiers whatever is held
   * and then what is held again. It goes to that window whatever holds the
   * keyboard, so a picker may let go of its grab and paste in one handler. Sent
   * after the messages of this turn's handlers and effects, so a `focus` they
   * send first decides the window. Resolves whether it was sent: not without
   * "send-keys", while locked, or for a key the keymap lacks.
   */
  sendKeys(chord: string, window?: number): Promise<boolean> {
    const { key, modifiers } = parseChord(chord);
    return new Promise((resolve) => {
      // Twice: after the microtask that sends the commit this turn's render queued.
      queueMicrotask(() => queueMicrotask(() => {
        if (!this.connection.connected || !this.store.hasFeature("send-keys")) return resolve(false);
        const id = this.nextKeys++;
        this.keySends.set(id, resolve);
        this.connection.send({ type: "send-keys", id, key, modifiers, window });
      }));
    });
  }

  /** Hear of every key and button press, scroll and gesture start, which still reach their targets. */
  watchInput(handler: (event: StageInputEvent) => void): () => void {
    this.watchers.add(handler);
    if (this.watchers.size === 1) this.sendWatch();
    return () => {
      if (this.watchers.delete(handler) && this.watchers.size === 0) this.sendWatch();
    };
  }

  private sendGrab(): void {
    if (this.connection.connected) this.connection.send({ type: "grab-keyboard", grab: this.grabs.length > 0 });
  }

  private sendWatch(): void {
    if (this.connection.connected) this.connection.send({ type: "watch-input", watch: this.watchers.size > 0 });
  }

  /** Name the remote viewer page and give it icons; null makes it Proscenium Remote again. */
  setRemoteIdentity(identity: RemoteIdentity | null): void {
    // A world that names nothing, after one that named nothing, has nothing to say.
    if (!identity && !this.remoteIdentity) return;
    this.remoteIdentity = identity;
    this.sendRemoteIdentity();
  }

  private sendRemoteIdentity(): void {
    const identity = this.remoteIdentity;
    this.connection.send({
      type: "remote-identity", name: identity?.name ?? null, "short-name": identity?.shortName,
      icons: identity?.icon === undefined ? undefined : [identity.icon].flat().map(resolveAsset),
    });
  }

  /** Move the pointer to (X, Y) on OUTPUT, in its logical pixels. */
  /**
   * Power OUTPUT, or every output, on or off as DPMS does; false where the compositor
   * lacks "output-power". With WAKEONINPUT (the default) any input powers them on again.
   */
  setOutputPower(output: string | undefined, on: boolean, wakeOnInput = true): boolean {
    if (!this.connection.connected || !this.store.hasFeature("output-power")) return false;
    this.connection.send({ type: "output-power", output: output ?? null, on, "wake-on-input": wakeOnInput });
    return true;
  }

  /** Apply layout/mode/scale/transform configuration across one or more outputs. */
  configureOutputs(configs: readonly OutputConfig[]): boolean {
    if (!this.connection.connected || !this.store.hasFeature("output-config")) return false;
    if (configs.length === 0) return true;
    const wire = configs.map((cfg) => ({
      output: cfg.output,
      ...(cfg.enabled !== undefined ? { enabled: cfg.enabled } : {}),
      ...(cfg.x !== undefined ? { x: cfg.x } : {}),
      ...(cfg.y !== undefined ? { y: cfg.y } : {}),
      ...(cfg.mode !== undefined ? { mode: cfg.mode } : {}),
      ...(cfg.scale !== undefined ? { scale: cfg.scale } : {}),
      ...(cfg.transform !== undefined ? { transform: cfg.transform } : {}),
    }));
    this.connection.send({ type: "configure-output", outputs: wire });
    return true;
  }

  configureOutput(config: OutputConfig): boolean {
    return this.configureOutputs([config]);
  }

  warpPointer(output: string, x: number, y: number): void {
    this.connection.send({ type: "warp-pointer", output, x, y });
  }

  /** Move the pointer to the middle of WINDOW, unless it is in the window already. */
  warpToWindow(window: number): void {
    if (this.store.hasFeature("warp-window")) this.connection.send({ type: "warp-pointer", window });
  }

  /**
   * OPS without the props a compositor lacking their feature would reject the
   * op for. Applied as ops are written, replays included, so a reconnect to
   * another compositor judges them by its own welcome; before any welcome
   * nothing is written.
   */
  private supported(ops: Op[]): Op[] {
    // A reconnect can replay the old tree before useFeature unmounts the
    // viewport. Keep its IDs valid until React installs the fallback.
    if (this.container.hasStreams && !this.store.hasFeature("gpu-v1") && ops.some(op => op.op === "reset")) {
      ops = ops.map(op => op.op === "create" && (op.type === "gpu" || op.type === "surface")
        ? { ...op, type: "group", props: { visible: false } } : op);
    }
    const border = this.store.hasFeature("resize-border");
    const exitTransition = this.store.hasFeature("exit-transition");
    const lock = this.store.hasFeature("session-lock");
    const preload = this.store.hasFeature("image-preload");
    const scroll = this.store.hasFeature("scroll-settings");
    const frameFit = this.store.hasFeature("frame-fit");
    const interactions = this.store.hasFeature("interactions");
    const snap = interactions && this.store.hasFeature("progress-snap");
    const typography = this.store.hasFeature("typography");
    const nativeProps = border && exitTransition && lock && preload && scroll && frameFit &&
      interactions && snap && typography;
    // The host prepends all new definitions. Ordinary property updates on a
    // current compositor pass through without walking or copying the batch.
    if (nativeProps && ops[0]?.op !== "shader") return ops;
    const velocity = this.store.hasFeature("effect-velocity");
    const geometry = this.store.hasFeature("box-geometry");
    return ops.map((op) => {
      if (op.op === "shader") return supportedShader(op, geometry, velocity);
      if (nativeProps || (op.op !== "create" && op.op !== "set")) return op;
      if (!typography) {
        const props = withoutTypography(op.props);
        if (props !== op.props) op = { ...op, props };
      }
      const props = op.props;
      const exit = props.exit as Record<string, unknown> | null | undefined;
      const stripBorder = !border && ("resizeBorder" in props || "resizeRequest" in props);
      const stripExit = !exitTransition && exit != null && typeof exit === "object" && "transition" in exit;
      const stripLock = !lock && "whileLocked" in props;
      const stripPreload = !preload && "preload" in props;
      const stripScroll = !scroll && ("scrollTouchpad" in props || "scrollMouse" in props);
      const stripFit = !frameFit && "frameFit" in props;
      const stripInteraction = !interactions && "interaction" in props;
      const driver = props.interaction;
      const stripSnap = !snap && driver && "snap" in driver;
      const handlers = props.handlers;
      const stripSnapHandler = !snap && handlers != null && handlers.includes("snap");
      if (!stripBorder && !stripExit && !stripLock && !stripPreload && !stripScroll &&
          !stripFit && !stripInteraction && !stripSnap && !stripSnapHandler) return op;
      const next: WireNodeProps = { ...props };
      if (stripBorder) {
        delete next.resizeBorder;
        delete next.resizeRequest;
      }
      if (stripLock) delete next.whileLocked;
      if (stripPreload) delete next.preload;
      if (stripScroll) {
        delete next.scrollTouchpad;
        delete next.scrollMouse;
      }
      if (stripFit) delete next.frameFit;
      if (stripSnapHandler) next.handlers = handlers.filter(name => name !== "snap");
      if (stripInteraction) delete next.interaction;
      else if (stripSnap) {
        const { snap: _, ...binding } = driver;
        next.interaction = binding;
      }
      if (stripExit) {
        const { transition: _, ...rest } = exit!;
        next.exit = rest as WireValue;
      }
      return { ...op, props: next };
    });
  }

  /** Change input settings; each one given replaces what was set before. */
  setInput(settings: InputSettings): void {
    this.inputSettings = { ...this.inputSettings, ...settings };
    this.sendInput();
  }

  private sendInput(): void {
    const settings = this.inputSettings;
    if (!Object.keys(settings).length || !this.connection.connected || !this.store.hasFeature("set-input")) return;
    this.connection.send({
      type: "set-input", "repeat-rate": settings.repeatRate, "repeat-delay": settings.repeatDelay,
      "hide-cursor-on-key": settings.hideCursorOnKey, "natural-scroll": settings.naturalScroll,
      "scroll-factor": settings.scrollFactor, "tap-to-click": settings.tapToClick,
      clickfinger: settings.clickfinger, numlock: settings.numlock,
      ...(this.store.hasFeature("scroll-settings")
        ? { touchpad: wireScroll(settings.touchpad), mouse: wireScroll(settings.mouse) }
        : {}),
    });
  }

  /** Hear when SECONDS pass without input, until the returned function is called. */
  watchIdle(seconds: number): () => void {
    this.idleWatches.set(seconds, (this.idleWatches.get(seconds) ?? 0) + 1);
    if (this.idleWatches.get(seconds) === 1) this.sendIdleWatch();
    return () => {
      const count = this.idleWatches.get(seconds) ?? 0;
      if (count > 1) this.idleWatches.set(seconds, count - 1);
      else if (this.idleWatches.delete(seconds)) this.sendIdleWatch();
    };
  }

  /**
   * Inhibit idling while the returned function is not yet called, as a window's idle
   * inhibitor does: e.g. for an application's ScreenSaver inhibit. Idle counts from when
   * the last inhibitor lets go.
   */
  inhibitIdle(): () => void {
    let held = true;
    if (++this.idleInhibits === 1) this.sendIdleInhibit();
    return () => {
      if (!held) return;
      held = false;
      if (--this.idleInhibits === 0) this.sendIdleInhibit();
    };
  }

  private sendIdleInhibit(): void {
    if (this.connection.connected && this.store.hasFeature("idle-inhibit"))
      this.connection.send({ type: "idle-inhibit", inhibit: this.idleInhibits > 0 });
  }

  private sendIdleWatch(): void {
    if (this.connection.connected && this.store.hasFeature("idle"))
      this.connection.send({ type: "idle-watch", seconds: [...this.idleWatches.keys()] });
  }

  injectPointer(window: number, events: readonly InjectedPointer[]): void {
    this.connection.send({ type: "inject", window, events });
  }

  moveCamera(move: CameraMove, options: { output?: string; transition?: Motion } = {}): void {
    this.connection.send({
      type: "camera", output: options.output ?? null, x: move.x, y: move.y, zoom: move.zoom,
      rotation: move.rotation === undefined ? undefined : move.rotation * Math.PI / 180,
      transition: options.transition ? wireMotion(options.transition) : undefined,
    });
  }

  /** Start a client of this compositor, detached from the director's lifetime. */
  launch(command: string | readonly string[]): void {
    const [file, ...args] = typeof command === "string" ? ["/bin/sh", "-c", command] : command;
    if (!file) throw new TypeError("launch() needs a command.");
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, WAYLAND_DISPLAY: this.store.display || process.env.WAYLAND_DISPLAY },
    });
    child.on("error", this.onError);
    child.unref();
  }

  private receive(message: ServerMessage): void {
    if (traceThreshold) traceNote(message.type === "event" ? `${message.name} event` : message.type);
    try {
      switch (message.type) {
        case "event":
          this.container.dispatch(message);
          break;
        case "error":
          console.error(`[stage] compositor: ${message.message}`);
          if (message.fatal) {
            this.connection.stop();
            this.onRejected(message.message);
          }
          break;
        case "captured":
          void this.receiveScreenshot(message);
          break;
        case "keys-sent": {
          const resolve = this.keySends.get(message.id);
          this.keySends.delete(message.id);
          if (message.error) console.error(`[stage] keys not sent: ${message.error}`);
          resolve?.(!message.error);
          break;
        }
        case "measured":
          this.container.receiveMeasurements(message.results);
          break;
        case "text-queried": {
          const pending = this.textQueries.get(message.id);
          this.textQueries.delete(message.id);
          if (pending) {
            const { type: _, id: __, ...result } = message;
            pending.resolve(result);
          }
          break;
        }
        case "key": {
          const { type: _, ...event } = message;
          reconciler.flushSyncFromReconciler(() => {
            this.grabs[this.grabs.length - 1]?.(event);
          });
          break;
        }
        case "input": {
          const { type: _, ...event } = message;
          for (const watcher of [...this.watchers]) watcher(event);
          break;
        }
        case "welcome":
          this.store.apply(message);
          // A new connection starts with the keyboard free, nothing watched and the remote page unnamed.
          if (this.grabs.length) this.sendGrab();
          if (this.watchers.size) this.sendWatch();
          if (this.remoteIdentity) this.sendRemoteIdentity();
          this.sendInput();
          if (this.idleWatches.size) this.sendIdleWatch();
          if (this.idleInhibits) this.sendIdleInhibit();
          // A world that holds the lock takes it again before its scene is replayed.
          this.lockHeld = false;
          this.sendLock();
          this.container.requestResync();
          // Before React's first commit there is nothing to show yet; replaying
          // an empty tree would briefly hide every window.
          if (this.container.committed) this.container.flush();
          break;
        default:
          this.store.apply(message);
      }
    } catch (error) {
      this.onError(error);
    }
  }
}
