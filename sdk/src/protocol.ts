// Wire protocol between a director and the Stage World.
//
// Messages are newline-delimited JSON objects over a local stream socket.
// The director sends `hello`, receives a `welcome` snapshot, then streams
// scene `commit`s. Every scene value on the wire is canonical: colors are
// straight-alpha [r, g, b, a] in 0..1, angles are radians and durations are
// seconds. The compositor validates every field and never trusts it further.
// docs/PROTOCOL.md specifies every message in full.

import type { Modifier } from "./events.js";

export const PROTOCOL_VERSION = 3;

/** A class of pointers' scrolling in `set-input` ("scroll-settings"). */
export interface WireScroll {
  "natural-scroll"?: boolean;
  "scroll-factor"?: number;
}

/**
 * Capabilities a compositor announces in its welcome, added after protocol 3
 * was first released. One without a feature rejects ops and ignores messages
 * that use it, so the SDK leaves those out.
 */
export type Feature =
  | "resize-border" // Window `resizeBorder` and `resizeRequest`, resize events' `edges`
  | "exit-transition" // `exit.transition`
  | "set-input" // the `set-input` message
  | "idle" // `idle-watch`, `idle`, `idle-inhibited`
  | "warp-window" // `warp-pointer` to a window
  | "window-pid" // windows' `pid` and `xwayland`
  | "key-codes" // shortcut keys `code:N`, and Shift chords matching the key's own keysym
  | "session-lock" // `session-lock`, the welcome's `locked`, shortcuts' `whileLocked`
  | "send-keys" // `send-keys` and `keys-sent`
  | "idle-inhibit" // `idle-inhibit`
  | "output-power" // `output-power`, and outputs' `power`
  | "image-preload" // image nodes' `preload`
  | "output-config" // `configure-output`, and rich 2D output metadata
  | "scroll-settings" // `set-input`'s `touchpad` and `mouse`, windows' `scrollTouchpad` and `scrollMouse`
  | "effect-velocity" // effects may read their projected velocity
  | "interactions" // native state targets and shared gesture progress
  | "progress-snap" // configurable release behavior on progress bindings
  | "box-geometry" // built-in stage_box_* GLSL helpers
  | "gpu-v1" // gpu and surface nodes, binary draw packets
  | "gpu-array-v1" // RGBA32F sampler2DArray textures
  | "typography" // Text axes, features, tracking, raster controls and query baselines
  | "frame-fit"; // windows' `frameFit`


/** FNV-1a: a short, stable id for some wire content. */
export function contentId(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  }
  return (value >>> 0).toString(36);
}

export type WireColor = [number, number, number, number];
export type WireValue = number | string | boolean | null | WireValue[] | { [key: string]: WireValue };
export type WireProps = Record<string, WireValue>;

// Dynamic property bags still serve uniform names and property diffs. Narrow
// the node fields that the SDK constructs and negotiates with the compositor.
export type WireSnap = { points?: number[]; threshold?: number; projection?: number };
export type WireProgressBinding = { id: string; axis?: "x" | "y"; distance?: number; snap?: WireSnap };
export type WireFeedback = {
  hover?: WireProps;
  press?: WireProps;
  focus?: WireProps;
  focused?: boolean;
  pressed?: boolean;
  progress?: { id: string; to: WireProps };
};

export type WireTypography = {
  fontVariations?: string;
  fontFeatures?: string;
  opticalSize?: number;
  letterSpacing?: number;
  hinting?: "auto" | "none" | "slight";
  contrast?: number;
  subpixel?: boolean;
};

// A null node property restores its default in a set operation.
export type WireNodeProps = WireProps & {
  [P in keyof WireTypography]?: WireTypography[P] | null;
} & {
  interaction?: WireProgressBinding | WireFeedback | null;
  handlers?: string[] | null;
};

export type WireShader = {
  op: "shader";
  id: string;
  stage: "paint" | "filter" | "effect";
  source: string;
  uniforms: Record<string, 1 | 2 | 4>;
  reads?: {
    time?: boolean;
    pointer?: boolean;
    output?: boolean;
    backdrop?: boolean | { blur: string };
    local?: boolean;
    velocity?: string;
  };
  extent?: WireValue;
  opaque?: WireProps;
  hole?: WireProps;
  gate?: WireValue;
};

export interface WireWindow {
  id: number;
  title: string;
  app: string;
  mapped: boolean;
  width: number;
  height: number;
  parent: number | null;
  "min-width": number;
  "min-height": number;
  "max-width": number;
  "max-height": number;
  /** The client's process; for an X11 window, the one it names. Absent from older compositors. */
  pid?: number;
  xwayland?: boolean;
}

export interface WireRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type OutputTransform =
  | "normal"
  | "90"
  | "180"
  | "270"
  | "flipped"
  | "flipped-90"
  | "flipped-180"
  | "flipped-270";

export interface WireOutputMode {
  width: number;
  height: number;
  refresh: number;
  preferred?: boolean;
}

export interface WireOutput {
  name: string;
  x: number;
  y?: number;
  width: number;
  height: number;
  scale: number;
  "work-area": WireRect;
  /** Missing from compositors without "output-power", where outputs are always on. */
  power?: boolean;
  /** False when disabled via display configuration (`configure-output`). */
  enabled?: boolean;
  /** Current refresh rate in mHz. */
  refresh?: number;
  transform?: OutputTransform;
  make?: string;
  model?: string;
  serial?: string;
  description?: string;
  "physical-width"?: number;
  "physical-height"?: number;
  "current-mode"?: { width: number; height: number; refresh: number };
  modes?: WireOutputMode[];
}

export interface WireFocus {
  seat: string;
  window: number | null;
}

/** The modifiers a seat holds. */
export interface WireModifiers {
  seat: string;
  modifiers: Modifier[];
}

/** Where an output's camera is headed: world point at its center, zoom and rotation. */
export interface WireCamera {
  output: string;
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}

/** A screen-sharing request, pending until accepted with a source. */
export interface WireShare {
  id: number;
  /** The requesting application, as the portal names it. */
  app: string;
  /** What the client accepts. */
  types: ("screen" | "window")[];
  source: "screen" | "window" | null;
  window: number | null;
  output: string | null;
}

export type RemotePosture =
  | "desktop"
  | "mobile-cover"
  | "mobile-unfolded"
  | "fold-tabletop"
  | "fold-book";

export type RemoteTouchMode = "direct" | "trackpad";

/** A live collaborative remote viewer connected over Proscenium's remote server. */
export interface WirePeer {
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  normX: number;
  normY: number;
  hasCursor: boolean;
  pressing: boolean;
  isController: boolean;
  posture?: RemotePosture;
  touchMode?: RemoteTouchMode;
  compact?: boolean;
  keyboardOpen?: boolean;
  keyboardHeight?: number;
  foldSplitY?: number;
}

/** Event fields arrive in kebab-case, e.g. `screen-x`. */
export interface WireEvent {
  type: "event";
  node: number;
  name: string;
  [field: string]: WireValue;
}

/** Text geometry query: hit-testing, caret box, selection highlight boxes and visual lines. */
export interface TextQuery {
  point?: readonly [number, number];
  caret?: number;
  selection?: readonly [number, number];
  lines?: boolean;
  /** Request the first baseline and, with lines, each visual line's baseline. */
  baselines?: boolean;
}

export interface TextCaret {
  x: number;
  y: number;
  height: number;
  line: number;
}

export interface TextLineInfo {
  start: number;
  end: number;
  y: number;
  height: number;
  /** Baseline in logical pixels from the top of the text. */
  baseline?: number;
}

export interface TextQueryResult {
  width: number;
  height: number;
  /** First baseline in logical pixels from the top of the text. */
  baseline?: number;
  hit?: number;
  caret?: TextCaret;
  rects?: WireRect[];
  lines?: TextLineInfo[];
}

export type ServerMessage =
  | {
      type: "welcome";
      protocol: number;
      instance: string;
      display: string;
      outputs: WireOutput[];
      windows: WireWindow[];
      cameras: WireCamera[];
      focus: WireFocus[];
      shares: WireShare[];
      peers?: WirePeer[];
      modifiers: WireModifiers[];
      "idle-inhibited"?: boolean;
      /** Whether the session is locked; absent from compositors without "session-lock". */
      locked?: boolean;
      /** What the compositor can do beyond protocol 3 as first released; absent from older ones. */
      features?: Feature[];
    }
  | { type: "window"; window: WireWindow }
  | { type: "window-removed"; id: number }
  | { type: "output"; output: WireOutput }
  | { type: "output-removed"; name: string }
  | ({ type: "focus" } & WireFocus)
  /** The modifiers a seat holds, whenever they change. */
  | ({ type: "modifiers" } & WireModifiers)
  | ({ type: "camera" } & WireCamera)
  | { type: "clipboard"; text: string }
  | { type: "shares"; shares: WireShare[] }
  | { type: "peers"; peers: WirePeer[] }
  /** A screenshot's raw RGBA pixels, in a file the director now owns. */
  | { type: "captured"; id: number; path?: string; width?: number; height?: number; error?: string }
  /** Text sizes for a `measure` request, by its keys. */
  | { type: "measured"; results: { key: number; width: number; height: number }[] }
  /** Whether a `send-keys` request was sent, by its id. */
  | { type: "keys-sent"; id: number; error?: string }
  /** Geometry result for a `text-query` request. */
  | ({ type: "text-queried"; id: number } & TextQueryResult)
  /** A key the director's keyboard grab took. */
  | { type: "key"; key: string; text: string; code: number; pressed: boolean; repeat: boolean;
      modifiers: Modifier[] }
  /** Input the director watches, on its way to its target. */
  | { type: "input"; kind: "key" | "button" | "wheel" | "gesture"; key?: string; button?: number }
  /** A threshold `idle-watch` asked for was reached, or input came after it was. */
  | { type: "idle"; seconds: number; idle: boolean }
  /** Whether a shown surface holds an idle inhibitor, whenever that changes. */
  | { type: "idle-inhibited"; inhibited: boolean }
  | WireEvent
  | { type: "error"; message: string; fatal?: boolean };

/**
 * Scene mutation. `reset` removes every top-level node within the commit;
 * `shader` defines a shader nodes then use in their `shaders`.
 */
export type Op =
  | { op: "reset" }
  | WireShader
  | { op: "create"; id: number; type: string; props: WireNodeProps }
  | { op: "set"; id: number; props: WireNodeProps }
  | { op: "insert"; parent: number; id: number; before: number | null }
  | { op: "remove"; parent: number; id: number };

/**
 * A pointer event sent straight to a window: motion to a point in the window's
 * own logical pixels, a button (evdev code) going down or up, or wheel notches.
 */
export type InjectedPointer = { motion: [number, number] } | { button: number; pressed: boolean } | { wheel: number };

/** Display configuration for one output passed to `configureOutputs` / `configure-output`. */
export interface OutputConfig {
  output: string;
  enabled?: boolean;
  x?: number;
  y?: number;
  mode?: { width: number; height: number; refresh?: number };
  scale?: number;
  transform?: OutputTransform;
}

/** Followed immediately by exactly `bytes` opaque bytes on the director stream. */
export interface GpuHeader { type: "gpu"; node: number; bytes: number }

export type ClientMessage =
  | { type: "hello"; protocol: number; client: string }
  | { type: "commit"; ops: Op[] }
  | { type: "focus"; window: number | null }
  | { type: "close"; window: number }
  /** Keeps WINDOW's frame under what its client draws next, which fades in over SECONDS. */
  | { type: "crossfade"; window: number; seconds: number }
  | { type: "set-clipboard"; text: string }
  /** Hands the file at PATH, in the runtime directory, to the compositor to offer as MIME. */
  | { type: "set-clipboard"; mime: string; path: string }
  | { type: "warp-pointer"; output: string; x: number; y: number }
  /** To the middle of where WINDOW is headed, unless the pointer is in its box already. */
  | { type: "warp-pointer"; window: number }
  /** Input settings; fields left out stay as they are. */
  | { type: "set-input"; "repeat-rate"?: number; "repeat-delay"?: number; "hide-cursor-on-key"?: boolean;
      "natural-scroll"?: boolean; "scroll-factor"?: number; "tap-to-click"?: boolean; clickfinger?: boolean;
      numlock?: boolean; touchpad?: WireScroll; mouse?: WireScroll }
  /** Thresholds of seconds without input to be told `idle` of; replaces those before. */
  | { type: "idle-watch"; seconds: number[] }
  | { type: "idle-inhibit"; inhibit: boolean }
  | { type: "output-power"; output: string | null; on: boolean; "wake-on-input": boolean }
  | { type: "configure-output"; outputs: OutputConfig[] }
  | { type: "inject"; window: number; events: readonly InjectedPointer[] }
  /** While GRAB, keys no shortcut takes come as `key` messages instead of reaching clients. */
  | { type: "grab-keyboard"; grab: boolean }
  /** Lock the session, or unlock it: only the director holding the lock opens it. */
  | { type: "session-lock"; locked: boolean }
  /** Press and release KEY (a keysym name) with exactly MODIFIERS held, for WINDOW or the focused one. */
  | { type: "send-keys"; id: number; key: string; modifiers: Modifier[]; window?: number }
  /** While WATCH, every press, scroll and gesture start is also told as an `input` message. */
  | { type: "watch-input"; watch: boolean }
  /** What the remote viewer page calls itself, with its icons as PNG files; a null NAME is Proscenium's own. */
  | { type: "remote-identity"; name: string | null; "short-name"?: string; icons?: string[] }
  | { type: "share-accept"; id: number; window?: number; output?: string; region?: WireRect }
  | { type: "share-cancel"; id: number }
  | { type: "capture"; id: number; window?: number; output?: string; region?: WireRect }
  /** Ask how Pango sizes each text, as a text node with these props would show it. */
  | { type: "measure"; requests: { key: number; props: WireProps }[] }
  /** Query Pango layout geometry (hit index, caret box, selection rects, visual lines). */
  | ({ type: "text-query"; id: number; props: WireProps } & TextQuery)
  | { type: "camera"; output: string | null; x?: number; y?: number; zoom?: number;
      rotation?: number; transition?: WireValue };
