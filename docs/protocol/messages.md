# Protocol v3: Client & Server Messages

All messages are single-line JSON objects carrying a `"type"` discriminator matching [`sdk/src/protocol.ts`](../sdk/src/protocol.ts) and [`src/stage/link.c`](../src/stage/link.c).

## Director → Compositor (`ClientMessage`)

### Session, Scene & Camera

```json
{ "type": "hello", "protocol": 3, "client": "proscenium-sdk" }
{ "type": "commit", "ops": [ /* Op[] — see Scene Ops, Props & Events */ ] }
{ "type": "camera", "output": "eDP-1", "x": 0, "y": 0, "zoom": 1, "rotation": 0, "transition": { "type": "spring", "stiffness": 170, "damping": 26, "mass": 1 } }
```

- `camera`: `output` may be `null` to apply across all outputs. Any subset of `x`, `y`, `zoom`, `rotation` (radians), and `transition` may be supplied.

### Window Control

```json
{ "type": "focus", "window": 12 }
{ "type": "close", "window": 12 }
{ "type": "crossfade", "window": 12, "seconds": 0.2 }
{ "type": "inject", "window": 12, "events": [{ "motion": [40, 24] }, { "button": 272, "pressed": true }, { "wheel": -1 }] }
```

- `focus`: Integer window ID or `null` to clear focus.
- `crossfade`: Holds the current buffer behind the client's next commit (`0 < seconds <= 10`).
- `inject`: Delivers pointer motion (window-local logical pixels), evdev button state, or wheel notches directly to `window`.

### Input, Keyboard & Clipboard

```json
{ "type": "warp-pointer", "output": "eDP-1", "x": 640, "y": 360 }
{ "type": "warp-pointer", "window": 12 }
{ "type": "set-input", "repeat-rate": 40, "repeat-delay": 250, "hide-cursor-on-key": true,
  "natural-scroll": true, "scroll-factor": 0.4, "tap-to-click": true, "clickfinger": true, "numlock": true,
  "touchpad": { "natural-scroll": true, "scroll-factor": 0.4 },
  "mouse": { "natural-scroll": false, "scroll-factor": 1 } }
{ "type": "grab-keyboard", "grab": true }
{ "type": "watch-input", "watch": true }
{ "type": "send-keys", "id": 1, "key": "Insert", "modifiers": ["shift"], "window": 12 }
{ "type": "set-clipboard", "text": "copied text" }
{ "type": "set-clipboard", "mime": "image/png", "path": "/run/user/1000/shot.png" }
```

- `send-keys`: Optional `window` defaults to currently focused window; answered with `{ "type": "keys-sent", "id", "error"? }`.

### Outputs, Power & Session

```json
{ "type": "output-power", "output": null, "on": false, "wake-on-input": true }
{ "type": "configure-output", "outputs": [
  { "output": "HDMI-A-1", "enabled": true, "x": 1920, "y": 0,
    "mode": { "width": 2560, "height": 1440, "refresh": 60000 }, "scale": 1, "transform": "normal" }
] }
{ "type": "session-lock", "locked": true }
{ "type": "idle-watch", "seconds": [300, 600] }
{ "type": "idle-inhibit", "inhibit": true }
{ "type": "remote-identity", "name": "Omarchy Remote", "short-name": "Omarchy", "icons": ["icon-192.png", "icon-512.png"] }
```

- `remote-identity`: Passing `"name": null` restores the default Proscenium identity.

### Sharing, Capture & Pango Text Measurement

```json
{ "type": "share-accept", "id": 3, "window": 12 }
{ "type": "share-accept", "id": 4, "output": "eDP-1", "region": { "x": 0, "y": 0, "width": 800, "height": 600 } }
{ "type": "share-cancel", "id": 3 }
{ "type": "capture", "id": 7, "output": "eDP-1", "region": { "x": 100, "y": 100, "width": 1, "height": 1 } }
{ "type": "measure", "requests": [{ "key": 1, "props": { "text": "Hello", "fontSize": 14, "width": 240 } }] }
{ "type": "text-query", "id": 9, "props": { "text": "Hello", "fontSize": 14 }, "point": [12, 6], "caret": 2, "selection": [0, 5], "lines": true }
```

---

## Compositor → Director (`ServerMessage`)

### Initial Snapshot & State Deltas

- **`welcome`**:
  ```json
  {
    "type": "welcome",
    "protocol": 3,
    "instance": "c2f8...",
    "display": "wayland-1",
    "outputs": [ /* WireOutput[] */ ],
    "windows": [ /* WireWindow[] */ ],
    "cameras": [ /* WireCamera[] */ ],
    "focus": [{ "seat": "seat0", "window": 12 }],
    "modifiers": [{ "seat": "seat0", "modifiers": [] }],
    "shares": [ /* WireShare[] */ ],
    "peers": [ /* WirePeer[] */ ],
    "idle-inhibited": false,
    "locked": false,
    "features": ["resize-border", "exit-transition", "..."]
  }
  ```
- **Incremental state deltas**:
  - `{ "type": "window", "window": WireWindow }`
  - `{ "type": "window-removed", "id": number }`
  - `{ "type": "output", "output": WireOutput }`
  - `{ "type": "output-removed", "name": string }`
  - `{ "type": "focus", "seat": string, "window": number | null }`
  - `{ "type": "modifiers", "seat": string, "modifiers": Modifier[] }`
  - `{ "type": "camera", "output": string, "x": number, "y": number, "zoom": number, "rotation": number }`
  - `{ "type": "clipboard", "text": string }`
  - `{ "type": "shares", "shares": WireShare[] }`
  - `{ "type": "peers", "peers": WirePeer[] }`
  - `{ "type": "idle", "seconds": number, "idle": boolean }`
  - `{ "type": "idle-inhibited", "inhibited": boolean }`

### Request Replies & Input Events

- `{ "type": "captured", "id": number, "path"?: string, "width"?: number, "height"?: number, "error"?: string }` (raw RGBA file deleted by director after reading)
- `{ "type": "measured", "results": [{ "key": number, "width": number, "height": number }] }`
- `{ "type": "keys-sent", "id": number, "error"?: string }`
- `{ "type": "text-queried", "id": number, "width": number, "height": number, "hit"?: number, "caret"?: TextCaret, "rects"?: WireRect[], "lines"?: TextLineInfo[] }`
- `{ "type": "key", "key": string, "text": string, "code": number, "pressed": boolean, "repeat": boolean, "modifiers": Modifier[] }` (only while `grab-keyboard` is active)
- `{ "type": "input", "kind": "key" | "button" | "wheel" | "gesture", "key"?: string, "button"?: number }` (only while `watch-input` is active)
- `{ "type": "event", "node": number, "name": string, ...fields }` (see [Scene Ops, Props & Events](/protocol/scene-ops))
- `{ "type": "error", "message": string, "fatal"?: boolean }`

## Wire Struct Schemas

```ts
interface WireWindow {
  id: number; title: string; app: string; mapped: boolean;
  width: number; height: number; parent: number | null;
  "min-width": number; "min-height": number; "max-width": number; "max-height": number;
  pid?: number; xwayland?: boolean; // when feature "window-pid"
}

interface WireOutput {
  name: string; x: number; y?: number; width: number; height: number; scale: number;
  "work-area": WireRect; power?: boolean; enabled?: boolean; refresh?: number;
  transform?: OutputTransform; make?: string; model?: string; serial?: string; description?: string;
  "physical-width"?: number; "physical-height"?: number;
  "current-mode"?: { width: number; height: number; refresh: number };
  modes?: { width: number; height: number; refresh: number; preferred?: boolean }[];
}

interface WireShare {
  id: number; app: string; types: ("screen" | "window")[];
  source: "screen" | "window" | null; window: number | null; output: string | null;
}

interface WirePeer {
  id: number; name: string; color: string; x: number; y: number; normX: number; normY: number;
  hasCursor: boolean; pressing: boolean; isController: boolean;
  posture?: RemotePosture; touchMode?: RemoteTouchMode; compact?: boolean;
  keyboardOpen?: boolean; keyboardHeight?: number; foldSplitY?: number;
}
```
