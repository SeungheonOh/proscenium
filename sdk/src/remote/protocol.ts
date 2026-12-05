// Binary input/video wire codec, JSON control messages, and remote URL resolution.

export const INPUT_OP = {
  MOTION: 1,
  BUTTON: 2,
  SCROLL: 3,
  KEY: 4,
  RELEASE: 5,
  KEYFRAME: 6,
  SWIPE: 7,
  PINCH: 8,
  PING: 9,
  TOUCH: 10,
} as const;

export const GESTURE_PHASE = {
  BEGIN: 0,
  UPDATE: 1,
  END: 2,
  CANCEL: 3,
} as const;

export const TOUCH_PHASE = {
  DOWN: 0,
  MOTION: 1,
  UP: 2,
  CANCEL: 3,
} as const;

// BTN_LEFT, BTN_MIDDLE, BTN_RIGHT, BTN_SIDE, BTN_EXTRA by MouseEvent.button.
export const MOUSE_BUTTONS = [0x110, 0x112, 0x111, 0x113, 0x114] as const;

// Linux evdev key codes indexed by KeyboardEvent.code.
export const EVDEV_KEYS: Record<string, number> = {
  Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8,
  Digit8: 9, Digit9: 10, Digit0: 11, Minus: 12, Equal: 13, Backspace: 14, Tab: 15, KeyQ: 16,
  KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22, KeyI: 23, KeyO: 24, KeyP: 25,
  BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, KeyA: 30, KeyS: 31, KeyD: 32,
  KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40,
  Backquote: 41, ShiftLeft: 42, Backslash: 43, KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48,
  KeyN: 49, KeyM: 50, Comma: 51, Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55,
  AltLeft: 56, Space: 57, CapsLock: 58, F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65,
  F8: 66, F9: 67, F10: 68, NumLock: 69, ScrollLock: 70, Numpad7: 71, Numpad8: 72, Numpad9: 73,
  NumpadSubtract: 74, Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78, Numpad1: 79,
  Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83, IntlBackslash: 86, F11: 87, F12: 88,
  IntlRo: 89, NumpadEnter: 96, ControlRight: 97, NumpadDivide: 98, PrintScreen: 99, AltRight: 100,
  Home: 102, ArrowUp: 103, PageUp: 104, ArrowLeft: 105, ArrowRight: 106, End: 107,
  ArrowDown: 108, PageDown: 109, Insert: 110, Delete: 111, NumpadEqual: 117, Pause: 119,
  NumpadComma: 121, IntlYen: 124, MetaLeft: 125, MetaRight: 126, ContextMenu: 127, F13: 183,
  F14: 184, F15: 185, F16: 186, F17: 187, F18: 188, F19: 189, F20: 190, F21: 191, F22: 192,
  F23: 193, F24: 194,
};

export interface RemoteOutputInfo {
  name: string;
  width: number;
  height: number;
  scale: number;
  resizable: boolean;
}

export interface RemoteCapabilities {
  resize: boolean;
  text: boolean;
  clipboard: boolean;
  outputs: boolean;
  quality: boolean;
}

export interface RemoteInfoResponse {
  version: number;
  authRequired: boolean;
  authenticated: boolean;
  activeOutput?: string;
  outputs?: RemoteOutputInfo[];
  fps?: number;
  encoder?: string | null;
  zeroCopy?: boolean;
  codec?: string | null;
  width?: number;
  height?: number;
  capabilities?: RemoteCapabilities;
}

export interface StreamConfigMessage {
  type: "config";
  codec: string;
  width: number;
  height: number;
  encoder: string;
  zeroCopy?: boolean;
  fps?: number;
  bitrate?: number;
  output?: string;
  logicalWidth?: number;
  logicalHeight?: number;
  scale?: number;
  resizable?: boolean;
}

export type PeerPosture =
  | "desktop"
  | "mobile-cover"
  | "mobile-unfolded"
  | "fold-tabletop"
  | "fold-book";

export type PeerTouchMode = "direct" | "trackpad";

export interface ViewerStatePayload {
  posture?: PeerPosture;
  touchMode?: PeerTouchMode;
  compact?: boolean;
  keyboardOpen?: boolean;
  keyboardHeight?: number;
  foldSplitY?: number;
}

export interface RemotePeerState {
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  hasCursor: boolean;
  pressing: boolean;
  isController: boolean;
  posture?: PeerPosture;
  touchMode?: PeerTouchMode;
  compact?: boolean;
  keyboardOpen?: boolean;
  keyboardHeight?: number;
  foldSplitY?: number;
}

export interface PeersMessage {
  type: "peers";
  selfId: number;
  peers: RemotePeerState[];
}

export interface SessionStateMessage {
  type: "session";
  clientId?: number;
  viewers: number;
  activeViewers: number;
  sizeLocked: boolean;
  sizeOwnerId?: number;
  isController: boolean;
}

export interface OutputsMessage {
  type: "outputs";
  activeOutput: string;
  outputs: RemoteOutputInfo[];
}

export interface CursorMessage {
  type: "cursor";
  name: string;
}

export interface TouchFeedbackMessage {
  type: "touch";
  kind: "drag-start" | "drag-end";
}

export interface ClipboardMessage {
  type: "clipboard";
  text: string;
}

export type RemoteInputKind = "none" | "text" | "terminal";

export interface InputHintMessage {
  type: "input";
  kind: RemoteInputKind;
}

export interface PongMessage {
  type: "pong";
  id: number;
}

export type ServerTextMessage =
  | StreamConfigMessage
  | SessionStateMessage
  | PeersMessage
  | OutputsMessage
  | CursorMessage
  | InputHintMessage
  | TouchFeedbackMessage
  | ClipboardMessage
  | PongMessage;

export type ClientControlMessage =
  | {
      type: "viewport";
      width?: number;
      height?: number;
      scale?: number;
      maxWidth?: number;
      maxHeight?: number;
      fps?: number;
      bitrate?: number;
    }
  | {
      type: "quality";
      maxWidth?: number;
      maxHeight?: number;
      fps?: number;
      bitrate?: number;
    }
  | { type: "lockSize"; locked?: boolean; ownerId?: number }
  | { type: "text"; text: string }
  | { type: "output"; name: string }
  | { type: "clipboard"; text: string }
  | { type: "pause"; paused: boolean }
  | { type: "presence"; name?: string; color?: string }
  | ({ type: "viewer" } & ViewerStatePayload);

/** True only when decoder-critical parameters changed (avoids tearing down VideoDecoder on bitrate/scale updates). */
export function needsDecoderReconfigure(
  prev: StreamConfigMessage | null,
  next: StreamConfigMessage,
  decoderState?: string,
): boolean {
  if (!prev || decoderState !== "configured") return true;
  return (
    prev.codec !== next.codec ||
    prev.width !== next.width ||
    prev.height !== next.height
  );
}

export interface ParsedVideoFrame {
  key: boolean;
  serverMs: number;
  timestampUs: number;
  payload: Uint8Array;
}

function encodePacket(
  type: number,
  flag: boolean | number,
  a: number,
  b: number,
  aIsInt = false,
): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(12));
  view.setUint8(0, type);
  view.setUint8(1, flag ? 1 : 0);
  if (aIsInt) view.setUint32(4, a >>> 0, true);
  else view.setFloat32(4, Number.isFinite(a) ? a : 0, true);
  view.setFloat32(8, Number.isFinite(b) ? b : 0, true);
  return view.buffer;
}

export function encodeMotion(x: number, y: number): ArrayBuffer {
  return encodePacket(INPUT_OP.MOTION, 0, Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
}

export function encodeButton(pressed: boolean, code: number): ArrayBuffer {
  return encodePacket(INPUT_OP.BUTTON, pressed, code, 0, true);
}

export function encodeScroll(discrete: boolean, dx: number, dy: number, dtMs = 0): ArrayBuffer {
  const buf = encodePacket(INPUT_OP.SCROLL, discrete, dx, dy);
  const clamped = Math.min(65535, Math.max(0, Math.round(dtMs)));
  new DataView(buf).setUint16(2, clamped, true);
  return buf;
}

export function encodeTouch(
  phase: number,
  id: number,
  x: number,
  y: number,
  dtMs = 0,
): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(12));
  view.setUint8(0, INPUT_OP.TOUCH);
  view.setUint8(1, phase & 0xff);
  view.setUint8(2, id & 0xff);
  view.setUint8(3, Math.min(255, Math.max(0, Math.round(dtMs))));
  view.setFloat32(4, Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0)), true);
  view.setFloat32(8, Math.min(1, Math.max(0, Number.isFinite(y) ? y : 0)), true);
  return view.buffer;
}

export function encodeKey(pressed: boolean, code: number): ArrayBuffer {
  return encodePacket(INPUT_OP.KEY, pressed, code, 0, true);
}

export function encodeRelease(): ArrayBuffer {
  return encodePacket(INPUT_OP.RELEASE, 0, 0, 0);
}

export function encodeKeyframe(): ArrayBuffer {
  return encodePacket(INPUT_OP.KEYFRAME, 0, 0, 0);
}

export function encodePing(id: number): ArrayBuffer {
  return encodePacket(INPUT_OP.PING, 0, id, 0, true);
}

export function encodeGesture(
  type: typeof INPUT_OP.SWIPE | typeof INPUT_OP.PINCH,
  phase: number,
  fingers: number,
  values: number[],
): ArrayBuffer {
  const fields = type === INPUT_OP.PINCH ? 4 : 2;
  const view = new DataView(new ArrayBuffer(4 + 4 * fields));
  view.setUint8(0, type);
  view.setUint8(1, phase);
  view.setUint8(2, fingers);
  for (let i = 0; i < fields; i++) {
    const fallback = type === INPUT_OP.PINCH && i === 0 ? 1 : 0;
    view.setFloat32(4 + 4 * i, values[i] ?? fallback, true);
  }
  return view.buffer;
}

export function parseVideoFrame(buffer: ArrayBuffer): ParsedVideoFrame | null {
  if (buffer.byteLength < 13) return null;
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 1) return null;
  const key = bytes[1] === 1;
  const serverMs = (bytes[2]! | (bytes[3]! << 8)) / 10;
  const timestampUs = Math.round(new DataView(buffer).getFloat64(4, true) * 1000);
  return {
    key,
    serverMs,
    timestampUs,
    payload: bytes.subarray(12),
  };
}

const WS_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export interface ResolvedRemoteUrls {
  httpBase: string;
  infoUrl: string;
  wsUrl: string;
  origin: string;
  wsProtocols: string[];
  queryAuthUsed: boolean;
}

export function resolveRemoteUrls(src?: string, token?: string, baseHref?: string): ResolvedRemoteUrls {
  const fallbackBase =
    baseHref ??
    (typeof globalThis !== "undefined" && "location" in globalThis && globalThis.location?.href
      ? globalThis.location.href
      : "https://localhost/");
  let normalized = (src ?? "").trim();
  if (!normalized) normalized = fallbackBase;
  else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalized) && !normalized.startsWith("/")) {
    const proto = fallbackBase.startsWith("http:") ? "http://" : "https://";
    normalized = proto + normalized;
  }

  const parsed = new URL(normalized, fallbackBase);
  if (parsed.protocol === "ws:") parsed.protocol = "http:";
  else if (parsed.protocol === "wss:") parsed.protocol = "https:";

  // Strip known endpoint suffixes so callers can pass either root or /ws URLs.
  let cleanPath = parsed.pathname.replace(/\/+$/, "");
  cleanPath = cleanPath.replace(/\/(?:ws|index\.html|api\/info)$/, "");
  const httpBase = `${parsed.origin}${cleanPath}`;
  const infoUrl = `${httpBase}/api/info`;

  const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
  const wsUrlObj = new URL(`${wsProto}//${parsed.host}${cleanPath}/ws`);
  const wsProtocols: string[] = ["proscenium.v2"];
  let queryAuthUsed = false;

  const trimmedToken = token?.trim() ?? "";
  if (trimmedToken) {
    if (WS_TOKEN_RE.test(trimmedToken)) {
      wsProtocols.push(`auth.${trimmedToken}`);
    } else {
      wsUrlObj.searchParams.set("token", trimmedToken);
      queryAuthUsed = true;
    }
  }

  return {
    httpBase,
    infoUrl,
    wsUrl: wsUrlObj.toString(),
    origin: parsed.origin,
    wsProtocols,
    queryAuthUsed,
  };
}
