// Compositor state mirrored for React. Snapshots are immutable and replaced
// only when the compositor reports a change, so idle sessions render nothing.
// The store outlives hot reloads; persistent values live here for that reason.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Modifier } from "./events.js";
import type {
  Feature,
  OutputTransform,
  RemotePosture,
  RemoteTouchMode,
  ServerMessage,
  WireCamera,
  WireOutput,
  WirePeer,
  WireShare,
  WireWindow,
} from "./protocol.js";

export interface WindowInfo {
  readonly id: number;
  readonly title: string;
  readonly appId: string;
  readonly mapped: boolean;
  /** Size the client last committed, in logical pixels. */
  readonly width: number;
  readonly height: number;
  /** The window this one belongs to, as a dialog does, or null. */
  readonly parent: number | null;
  /** Sizes the client accepts, in logical pixels; 0 leaves a bound free. */
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** The client's process id, e.g. to find a terminal's working directory; 0 when unknown. */
  readonly pid: number;
  /** An X11 client's window, through XWayland. */
  readonly xwayland: boolean;
}

export interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface OutputMode {
  readonly width: number;
  readonly height: number;
  readonly refresh: number;
  readonly preferred: boolean;
}

export interface OutputInfo {
  readonly name: string;
  /** Position in the 2D output layout, and size in logical pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** Output-local area left for windows after reservations such as a bar. */
  readonly workArea: Rectangle;
  /** False while powered off by `setOutputPower`: the panel is dark, its size and place kept. */
  readonly power: boolean;
  /** False while disabled via display configuration (`configureOutputs`). */
  readonly enabled: boolean;
  /** Current refresh rate in mHz (e.g. 60000 for 60 Hz). */
  readonly refresh: number;
  readonly transform: OutputTransform;
  readonly make: string;
  readonly model: string;
  readonly serial: string;
  readonly description: string;
  readonly physicalWidth: number;
  readonly physicalHeight: number;
  readonly currentMode: { readonly width: number; readonly height: number; readonly refresh: number };
  readonly modes: readonly OutputMode[];
}

/** Where an output's camera is headed. Pans and zooms update it as they happen. */
export interface CameraInfo {
  readonly output: string;
  /** World point at the output's center. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  /** Degrees. */
  readonly rotation: number;
}

export type ShareInfo = Readonly<WireShare>;

export interface PeerInfo {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly normX: number;
  readonly normY: number;
  readonly hasCursor: boolean;
  readonly pressing: boolean;
  readonly isController: boolean;
  readonly posture: RemotePosture;
  readonly touchMode: RemoteTouchMode;
  readonly compact: boolean;
  readonly keyboardOpen: boolean;
  /** Logical output pixels obscured at the bottom by the remote soft keyboard + accessory strip. */
  readonly keyboardHeight: number;
  /** Logical output Y of the fold hinge in tabletop posture, or 0. */
  readonly foldSplitY: number;
}

/** Active remote viewer posture & soft-keyboard state; stable across pointer-only moves. */
export interface RemoteViewerInfo {
  readonly connected: boolean;
  readonly viewers: number;
  readonly controllerId: number | null;
  readonly posture: RemotePosture;
  readonly touchMode: RemoteTouchMode;
  readonly compact: boolean;
  readonly keyboardOpen: boolean;
  /** Logical output pixels obscured at the bottom by the remote soft keyboard + accessory strip. */
  readonly keyboardHeight: number;
  /** Logical output Y of the fold hinge in tabletop posture, or null when not in tabletop mode. */
  readonly foldSplitY: number | null;
}

const DEFAULT_REMOTE: RemoteViewerInfo = Object.freeze({
  connected: false,
  viewers: 0,
  controllerId: null,
  posture: "desktop",
  touchMode: "direct",
  compact: false,
  keyboardOpen: false,
  keyboardHeight: 0,
  foldSplitY: null,
});

function toPeer(p: WirePeer): PeerInfo {
  return Object.freeze({
    id: p.id,
    name: p.name,
    color: p.color,
    x: p.x,
    y: p.y,
    normX: p.normX,
    normY: p.normY,
    hasCursor: p.hasCursor,
    pressing: p.pressing,
    isController: p.isController,
    posture: p.posture ?? "desktop",
    touchMode: p.touchMode ?? "direct",
    compact: Boolean(p.compact),
    keyboardOpen: Boolean(p.keyboardOpen),
    keyboardHeight: p.keyboardHeight ?? 0,
    foldSplitY: p.foldSplitY ?? 0,
  });
}

function deriveRemote(peers: readonly PeerInfo[], prev: RemoteViewerInfo): RemoteViewerInfo {
  if (peers.length === 0) return prev.connected ? DEFAULT_REMOTE : prev;
  const ctrl = peers.find((p) => p.isController) ?? peers[0]!;
  const foldSplitY = ctrl.foldSplitY > 0 ? ctrl.foldSplitY : null;
  if (
    prev.connected &&
    prev.viewers === peers.length &&
    prev.controllerId === ctrl.id &&
    prev.posture === ctrl.posture &&
    prev.touchMode === ctrl.touchMode &&
    prev.compact === ctrl.compact &&
    prev.keyboardOpen === ctrl.keyboardOpen &&
    prev.keyboardHeight === ctrl.keyboardHeight &&
    prev.foldSplitY === foldSplitY
  ) {
    return prev;
  }
  return Object.freeze({
    connected: true,
    viewers: peers.length,
    controllerId: ctrl.id,
    posture: ctrl.posture,
    touchMode: ctrl.touchMode,
    compact: ctrl.compact,
    keyboardOpen: ctrl.keyboardOpen,
    keyboardHeight: ctrl.keyboardHeight,
    foldSplitY,
  });
}

type Listener = () => void;

export type StoreTopic =
  | "windows"
  | "outputs"
  | "focus"
  | "camera"
  | "modifiers"
  | "shares"
  | "peers"
  | "remote"
  | "clipboard"
  | "idle"
  | "idleInhibited"
  | "locked"
  | "features";

const ALL_TOPICS: readonly StoreTopic[] = [
  "windows",
  "outputs",
  "focus",
  "camera",
  "modifiers",
  "shares",
  "peers",
  "remote",
  "clipboard",
  "idle",
  "idleInhibited",
  "locked",
  "features",
];

function sameCamera(a: CameraInfo | undefined, b: CameraInfo): boolean {
  return a !== undefined && a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.rotation === b.rotation;
}

function sameWindow(a: WindowInfo | undefined, b: WindowInfo): boolean {
  return (
    a !== undefined &&
    a.title === b.title &&
    a.appId === b.appId &&
    a.mapped === b.mapped &&
    a.width === b.width &&
    a.height === b.height &&
    a.parent === b.parent &&
    a.minWidth === b.minWidth &&
    a.minHeight === b.minHeight &&
    a.maxWidth === b.maxWidth &&
    a.maxHeight === b.maxHeight &&
    a.pid === b.pid &&
    a.xwayland === b.xwayland
  );
}

function sameModifiers(a: readonly Modifier[] | undefined, b: readonly Modifier[]): boolean {
  if (a === b) return true;
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function toCamera(camera: WireCamera): CameraInfo {
  return Object.freeze({ output: camera.output, x: camera.x, y: camera.y, zoom: camera.zoom,
                         rotation: camera.rotation * 180 / Math.PI });
}

function toWindow(window: WireWindow): WindowInfo {
  return Object.freeze({ id: window.id, title: window.title, appId: window.app,
                         mapped: window.mapped, width: window.width, height: window.height,
                         parent: window.parent ?? null,
                         minWidth: window["min-width"] ?? 0, minHeight: window["min-height"] ?? 0,
                         maxWidth: window["max-width"] ?? 0, maxHeight: window["max-height"] ?? 0,
                         pid: window.pid ?? 0, xwayland: window.xwayland ?? false });
}

function toOutput(output: WireOutput): OutputInfo {
  const refresh = output.refresh ?? 60000;
  const cur = output["current-mode"];
  return Object.freeze({
    name: output.name,
    x: output.x,
    y: output.y ?? 0,
    width: output.width,
    height: output.height,
    scale: output.scale,
    workArea: Object.freeze({ ...output["work-area"] }),
    power: output.power ?? true,
    enabled: output.enabled ?? true,
    refresh,
    transform: output.transform ?? "normal",
    make: output.make ?? "",
    model: output.model ?? "",
    serial: output.serial ?? "",
    description: output.description ?? output.name,
    physicalWidth: output["physical-width"] ?? 0,
    physicalHeight: output["physical-height"] ?? 0,
    currentMode: Object.freeze(
      cur
        ? { ...cur }
        : {
            width: Math.max(1, Math.round(output.width * output.scale)),
            height: Math.max(1, Math.round(output.height * output.scale)),
            refresh,
          },
    ),
    modes: Object.freeze(
      (output.modes ?? []).map((mode) =>
        Object.freeze({
          width: mode.width,
          height: mode.height,
          refresh: mode.refresh,
          preferred: Boolean(mode.preferred),
        }),
      ),
    ),
  });
}

const noModifiers: readonly Modifier[] = Object.freeze([]);

export class Store {
  display = "";
  /** The compositor process connected, from its welcome; window ids belong to it. */
  instance: string | null = null;
  private windowMap = new Map<number, WindowInfo>();
  private outputMap = new Map<string, OutputInfo>();
  private focusMap = new Map<string, number | null>();
  private modifierMap = new Map<string, readonly Modifier[]>();
  private cameraMap = new Map<string, CameraInfo>();
  private windowList: readonly WindowInfo[] = [];
  private outputList: readonly OutputInfo[] = [];
  private clipboardList: readonly string[] = [];
  private shareList: readonly ShareInfo[] = [];
  private peerList: readonly PeerInfo[] = [];
  private remoteState: RemoteViewerInfo = DEFAULT_REMOTE;
  private idleInhibitedState = false;
  private lockedState = false;
  private featureSet: ReadonlySet<string> = new Set();
  /** Idle thresholds reached, in seconds. */
  private idleSet: ReadonlySet<number> = new Set();
  private persistPath: string | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly topicListeners = new Map<StoreTopic, Set<Listener>>();
  private readonly persistent = new Map<string, unknown>();
  private readonly persistentListeners = new Map<string, Set<Listener>>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeTopic = (topic: StoreTopic, listener: Listener): (() => void) => {
    let set = this.topicListeners.get(topic);
    if (!set) {
      set = new Set();
      this.topicListeners.set(topic, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.topicListeners.delete(topic);
    };
  };

  private notify(...topics: readonly StoreTopic[]): void {
    if (topics.length > 0 && this.topicListeners.size > 0) {
      const notified = new Set<Listener>();
      for (const topic of topics) {
        const set = this.topicListeners.get(topic);
        if (!set) continue;
        for (const listener of set) {
          if (!notified.has(listener)) {
            notified.add(listener);
            listener();
          }
        }
      }
    }
    for (const listener of this.listeners) listener();
  }

  windows = (): readonly WindowInfo[] => this.windowList;
  outputs = (): readonly OutputInfo[] => this.outputList;
  window = (id: number): WindowInfo | undefined => this.windowMap.get(id);
  camera = (output?: string): CameraInfo | undefined =>
    output === undefined ? this.cameraMap.values().next().value : this.cameraMap.get(output);
  focus = (seat?: string): number | null =>
    seat === undefined ? this.focusMap.values().next().value ?? null : this.focusMap.get(seat) ?? null;
  modifiers = (seat?: string): readonly Modifier[] =>
    (seat === undefined ? this.modifierMap.values().next().value : this.modifierMap.get(seat)) ?? noModifiers;
  /** Screen-sharing requests and running shares. */
  shares = (): readonly ShareInfo[] => this.shareList;
  /** Connected collaborative multiplayer remote viewers and their live cursors. */
  peers = (): readonly PeerInfo[] => this.peerList;
  /** Active remote controller's posture, touch mode, and soft-keyboard state. */
  remote = (): RemoteViewerInfo => this.remoteState;
  /** Text copied this session, newest first; kept in memory only. */
  clipboard = (): readonly string[] => this.clipboardList;
  /** Whether SECONDS have passed without input, for a threshold the session watches. */
  idle = (seconds: number): boolean => this.idleSet.has(seconds);
  /** Whether a shown surface holds an idle inhibitor. */
  idleInhibited = (): boolean => this.idleInhibitedState;
  /** Whether the session is locked, as the compositor said in its welcome and this director since. */
  locked = (): boolean => this.lockedState;
  /** Whether the compositor connected to announced FEATURE; nothing is known before it welcomes. */
  hasFeature = (feature: Feature): boolean => this.featureSet.has(feature);

  /** The session was locked or unlocked by this director. */
  setLocked(locked: boolean): void {
    if (this.lockedState === locked) return;
    this.lockedState = locked;
    this.notify("locked");
  }

  rememberClipboard(text: string): void {
    this.clipboardList = Object.freeze([text, ...this.clipboardList.filter((entry) => entry !== text)]
      .slice(0, 20));
    this.notify("clipboard");
  }

  clearClipboard(): void {
    this.clipboardList = Object.freeze([]);
    this.notify("clipboard");
  }

  /** Apply a compositor message; returns false for messages the store ignores. */
  apply(message: ServerMessage): boolean {
    let windows = false;
    let outputs = false;
    const topics: StoreTopic[] = [];
    switch (message.type) {
      case "welcome":
        this.display = message.display;
        this.instance = message.instance;
        this.windowMap = new Map(message.windows.map((window) => [window.id, toWindow(window)]));
        this.outputMap = new Map(message.outputs.map((output) => [output.name, toOutput(output)]));
        this.focusMap = new Map(message.focus.map((focus) => [focus.seat, focus.window]));
        this.cameraMap = new Map(message.cameras.map((camera) => [camera.output, toCamera(camera)]));
        this.modifierMap = new Map(
          message.modifiers.map((held) => [held.seat, Object.freeze(held.modifiers)]),
        );
        this.shareList = Object.freeze(message.shares ?? []);
        this.peerList = Object.freeze((message.peers ?? []).map(toPeer));
        this.remoteState = deriveRemote(this.peerList, this.remoteState);
        this.idleInhibitedState = message["idle-inhibited"] ?? false;
        this.lockedState = message.locked ?? false;
        this.featureSet = new Set(message.features ?? []);
        this.idleSet = new Set();
        windows = outputs = true;
        topics.push(...ALL_TOPICS);
        break;
      case "idle": {
        if (this.idleSet.has(message.seconds) === message.idle) return true;
        const next = new Set(this.idleSet);
        if (message.idle) next.add(message.seconds);
        else next.delete(message.seconds);
        this.idleSet = next;
        topics.push("idle");
        break;
      }
      case "idle-inhibited":
        if (this.idleInhibitedState === message.inhibited) return true;
        this.idleInhibitedState = message.inhibited;
        topics.push("idleInhibited");
        break;
      case "camera": {
        const nextCam = toCamera(message);
        if (sameCamera(this.cameraMap.get(message.output), nextCam)) return true;
        this.cameraMap.set(message.output, nextCam);
        topics.push("camera");
        break;
      }
      case "window": {
        const nextWin = toWindow(message.window);
        if (sameWindow(this.windowMap.get(message.window.id), nextWin)) return true;
        this.windowMap.set(message.window.id, nextWin);
        windows = true;
        topics.push("windows");
        break;
      }
      case "window-removed":
        windows = this.windowMap.delete(message.id);
        if (!windows) return true;
        topics.push("windows");
        break;
      case "output":
        this.outputMap.set(message.output.name, toOutput(message.output));
        outputs = true;
        topics.push("outputs");
        break;
      case "output-removed":
        outputs = this.outputMap.delete(message.name);
        if (!outputs) return true;
        topics.push("outputs");
        break;
      case "focus":
        if (this.focusMap.get(message.seat) === message.window) return true;
        this.focusMap.set(message.seat, message.window);
        topics.push("focus");
        break;
      case "modifiers":
        if (sameModifiers(this.modifierMap.get(message.seat), message.modifiers)) return true;
        this.modifierMap.set(message.seat, Object.freeze(message.modifiers));
        topics.push("modifiers");
        break;
      case "clipboard":
        this.rememberClipboard(message.text);
        return true;
      case "shares":
        this.shareList = Object.freeze(message.shares);
        topics.push("shares");
        break;
      case "peers": {
        const prevRemote = this.remoteState;
        this.peerList = Object.freeze(message.peers.map(toPeer));
        this.remoteState = deriveRemote(this.peerList, this.remoteState);
        topics.push("peers");
        if (this.remoteState !== prevRemote) topics.push("remote");
        break;
      }
      default:
        return false;
    }
    // Unchanged collections keep their identity, so their readers skip rendering.
    if (windows) this.windowList = [...this.windowMap.values()].sort((left, right) => left.id - right.id);
    if (outputs) {
      this.outputList = [...this.outputMap.values()].sort(
        (left, right) => left.x - right.x || left.y - right.y || left.name.localeCompare(right.name),
      );
    }
    this.notify(...topics);
    return true;
  }

  getPersistent<T>(key: string, initial: () => T): T {
    if (!this.persistent.has(key)) this.persistent.set(key, initial());
    return this.persistent.get(key) as T;
  }

  setPersistent(key: string, value: unknown): void {
    if (Object.is(this.persistent.get(key), value)) return;
    this.persistent.set(key, value);
    for (const listener of this.persistentListeners.get(key) ?? []) listener();
    if (this.persistPath && !this.persistTimer) {
      // Bursts of changes, such as a drag's progress, write once.
      this.persistTimer = setTimeout(() => this.flushPersistent(), 500);
    }
  }

  /** Keep persistent values in PATH as JSON, starting from what it already holds. */
  persistTo(path: string): void {
    this.persistPath = path;
    try {
      const saved = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      for (const [key, value] of Object.entries(saved)) {
        if (!this.persistent.has(key)) this.persistent.set(key, value);
      }
    } catch {
      // A missing or unreadable file starts empty; the next write replaces it.
    }
  }

  flushPersistent(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (!this.persistPath) return;
    mkdirSync(dirname(this.persistPath), { recursive: true });
    const temporary = `${this.persistPath}.tmp`;
    writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.persistent)));
    renameSync(temporary, this.persistPath);
  }

  subscribePersistent(key: string, listener: Listener): () => void {
    let listeners = this.persistentListeners.get(key);
    if (!listeners) this.persistentListeners.set(key, listeners = new Set());
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
}
