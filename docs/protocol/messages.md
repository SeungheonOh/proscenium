# Protocol v3: Client & Server Messages

Each message on `PROSCENIUM_SOCKET` starts with a UTF-8 JSON object with a `"type"` field matching [`sdk/src/protocol.ts`](../sdk/src/protocol.ts) and [`src/stage/link.c`](../src/stage/link.c).

## Director → Compositor (`ClientMessage`)

### `gpu`

After a `gpu-v1` welcome and a commit creating the viewport, send
`{"type":"gpu","node":37,"bytes":1248}` followed by a newline and exactly
1,248 bytes in this example. A malformed header closes the connection.
An invalid payload preserves the previous frame. Check for `gpu-array-v1`
before sending RGBA32F arrays. See [the packet format](../GPU-PACKET.md).

### `hello` & `commit`

- **`hello`**: First frame on a fresh connection. Fails fatally if `protocol !== 3`.
- **`commit`**: Executes an ordered `ops[]` batch (see [Scene Ops, Props & Events](/protocol/scene-ops)) against a shared commit timestamp. Ignored when another director (or none) holds the session lock.

```json
{
  "type": "commit",
  "ops": [
    { "op": "reset" },
    { "op": "create", "id": 1, "type": "background", "props": { "pan": true } },
    { "op": "insert", "parent": 0, "id": 1, "before": null }
  ]
}
```

### `camera`

Animates one or all output cameras. `output: null` targets every connected output.

| Field | Type | Notes |
| --- | --- | --- |
| `output` | `string \| null` | Target output name, or `null` for all outputs |
| `x`, `y` | `number?` | Stage center coordinates |
| `zoom`, `rotation` | `number?` | Scale factor and angle in **radians** |
| `transition` | `Motion?` | Animation descriptor (`spring`, `tween`, `curve`, `decay`, `instant`) |

```json
{
  "type": "camera",
  "output": "eDP-1",
  "x": 0,
  "y": 0,
  "zoom": 1,
  "rotation": 0,
  "transition": {
    "type": "spring",
    "stiffness": 170,
    "damping": 26,
    "mass": 1
  }
}
```

### Window Control (`focus`, `close`, `crossfade`, `inject`)

| Message | Payload Fields & Constraints |
| --- | --- |
| `focus` | `{ "type": "focus", "window": number \| null }` — focuses window on seat0 or clears focus |
| `close` | `{ "type": "close", "window": number }` — requests polite client close |
| `crossfade` | `{ "type": "crossfade", "window": number, "seconds": number }` — `0 < seconds <= 10` |
| `inject` | `{ "type": "inject", "window": number, "events": InjectedPointer[] }` — `{ motion: [x, y] }`, `{ button, pressed }`, or `{ wheel }` |

```json
{
  "type": "inject",
  "window": 12,
  "events": [
    { "motion": [40, 24] },
    { "button": 272, "pressed": true },
    { "button": 272, "pressed": false }
  ]
}
```

### Pointer, Input, Keys & Clipboard

- **`warp-pointer`**: Either `{ "type": "warp-pointer", "output": "eDP-1", "x": 640, "y": 360 }` or `{ "type": "warp-pointer", "window": 12 }` (requires `"warp-window"`).
- **`set-input`**: Any omitted field retains its existing value (`"set-input"` feature; nested `touchpad`/`mouse` `WireScroll` requires `"scroll-settings"`).

```json
{
  "type": "set-input",
  "repeat-rate": 40,
  "repeat-delay": 250,
  "hide-cursor-on-key": true,
  "tap-to-click": true,
  "clickfinger": true,
  "numlock": true,
  "touchpad": { "natural-scroll": true, "scroll-factor": 0.4 },
  "mouse": { "natural-scroll": false, "scroll-factor": 1 }
}
```

- **`grab-keyboard`**: `{ "type": "grab-keyboard", "grab": boolean }` routes non-shortcut keys as `key` messages.
- **`watch-input`**: `{ "type": "watch-input", "watch": boolean }` enables passive `input` telemetry notifications.
- **`send-keys`**: Synthesizes a modifier chord to `window` (or currently focused window), replied via `keys-sent` (`"send-keys"` feature).
- **`set-clipboard`**: Either `{ "type": "set-clipboard", "text": "..." }` or `{ "type": "set-clipboard", "mime": "image/png", "path": "..." }` (file in runtime dir handed to compositor).

```json
{
  "type": "send-keys",
  "id": 1,
  "key": "Insert",
  "modifiers": ["shift"],
  "window": 12
}
```

### Outputs, Lock, Idle & Remote Identity

- **`output-power`** (`"output-power"`): `{ "type": "output-power", "output": string | null, "on": boolean, "wake-on-input": boolean }`.
- **`configure-output`** (`"output-config"`): Atomically sets enabled state, layout coordinates, video mode, scale, and transform across outputs:

```json
{
  "type": "configure-output",
  "outputs": [
    {
      "output": "HDMI-A-1",
      "enabled": true,
      "x": 1920,
      "y": 0,
      "mode": { "width": 2560, "height": 1440, "refresh": 60000 },
      "scale": 1,
      "transform": "normal"
    }
  ]
}
```

- **`session-lock`** (`"session-lock"`): `{ "type": "session-lock", "locked": boolean }`. Unlocking fails unless sent by the director holding the lock.
- **`idle-watch`** (`"idle"`): `{ "type": "idle-watch", "seconds": number[] }` replaces registered idle threshold watches.
- **`idle-inhibit`** (`"idle-inhibit"`): `{ "type": "idle-inhibit", "inhibit": boolean }`.
- **`remote-identity`**: Customizes the `--remote` web page title and PNG icons (`"name": null` resets defaults):

```json
{
  "type": "remote-identity",
  "name": "Omarchy Remote",
  "short-name": "Omarchy",
  "icons": ["/path/to/192.png", "/path/to/512.png"]
}
```

### Sharing, Capture & Pango Queries

| Message | Payload & Reply |
| --- | --- |
| `share-accept` | `{ "type": "share-accept", "id", "window"? \| "output"?, "region"? }` — approves ScreenCast stream |
| `share-cancel` | `{ "type": "share-cancel", "id" }` — denies or terminates ScreenCast `id` |
| `capture` | `{ "type": "capture", "id", "window"? \| "output"?, "region"? }` → replies `captured` with temporary RGBA file path |
| `measure` | `{ "type": "measure", "requests": [{ "key", "props" }] }` → replies `measured` with `{ key, width, height }[]` |
| `text-query` | `{ "type": "text-query", "id", "props", "point"?, "caret"?, "selection"?, "lines"?, "baselines"? }` → replies `text-queried` |

With `typography`, use the same `fontVariations`, `fontFeatures`, `opticalSize`
and `letterSpacing` as the text node in both requests. The node's `measure`
event includes its first baseline. In a geometry request, set `baselines: true`
to get the first `baseline` and one for every requested line. All baselines
are distances in logical pixels from the top of the layout.

```json
{
  "type": "text-query",
  "id": 9,
  "props": { "text": "Hello", "fontSize": 14 },
  "point": [12, 6],
  "caret": 2,
  "selection": [0, 5],
  "lines": true
}
```

---

## Compositor → Director (`ServerMessage`)

### Handshake Snapshot & State Deltas

- **`welcome`**: Initial state dump sent after a valid `hello`:

```json
{
  "type": "welcome",
  "protocol": 3,
  "instance": "c2f8-...",
  "display": "wayland-1",
  "outputs": [],
  "windows": [],
  "cameras": [],
  "focus": [{ "seat": "seat0", "window": null }],
  "modifiers": [{ "seat": "seat0", "modifiers": [] }],
  "shares": [],
  "peers": [],
  "idle-inhibited": false,
  "locked": false,
  "features": ["resize-border", "output-config", "frame-fit"]
}
```

| Delta Type | Key Fields |
| --- | --- |
| `window` | `{ "type": "window", "window": WireWindow }` |
| `window-removed` | `{ "type": "window-removed", "id": number }` |
| `output` | `{ "type": "output", "output": WireOutput }` |
| `output-removed` | `{ "type": "output-removed", "name": string }` |
| `focus` | `{ "type": "focus", "seat": string, "window": number \| null }` |
| `modifiers` | `{ "type": "modifiers", "seat": string, "modifiers": Modifier[] }` |
| `camera` | `{ "type": "camera", "output": string, "x": number, "y": number, "zoom": number, "rotation": number }` |
| `clipboard` | `{ "type": "clipboard", "text": string }` |
| `shares` | `{ "type": "shares", "shares": WireShare[] }` |
| `peers` | `{ "type": "peers", "peers": WirePeer[] }` |
| `idle` | `{ "type": "idle", "seconds": number, "idle": boolean }` |
| `idle-inhibited` | `{ "type": "idle-inhibited", "inhibited": boolean }` |

### Replies, Grabbed Input & Events

| Message | Payload Fields |
| --- | --- |
| `captured` | `id`, `path?`, `width?`, `height?`, `error?` |
| `measured` | `results: [{ key, width, height }]` |
| `keys-sent` | `id`, `error?` |
| `text-queried` | `id`, `width`, `height`, `baseline?`, `hit?`, `caret?`, `rects?`, `lines?` |
| `key` | `key`, `text`, `code`, `pressed`, `repeat`, `modifiers` (while `grab-keyboard` active) |
| `input` | `kind` (`"key" \| "button" \| "wheel" \| "gesture"`), `key?`, `button?` (while `watch-input` active) |
| `event` | `node`, `name`, plus kebab-case event fields (see [Scene Ops, Props & Events](/protocol/scene-ops)) |
| `error` | `message`, `fatal?` |

---

## Core Wire Entities

| Entity | Key Wire Fields |
| --- | --- |
| `WireWindow` | `id`, `title`, `app`, `mapped`, `width`, `height`, `parent`, `"min-width"`, `"min-height"`, `"max-width"`, `"max-height"`, `pid?`, `xwayland?` |
| `WireOutput` | `name`, `x`, `y?`, `width`, `height`, `scale`, `"work-area"`, `power?`, `enabled?`, `refresh?`, `transform?`, `make?`, `model?`, `serial?`, `description?`, `"physical-width"?`, `"physical-height"?`, `"current-mode"?`, `modes?` |
| `WireShare` | `id`, `app`, `types` (`"screen" \| "window"`), `source`, `window`, `output` |
| `WirePeer` | `id`, `name`, `color`, `x`, `y`, `normX`, `normY`, `hasCursor`, `pressing`, `isController`, `posture?`, `touchMode?`, `compact?`, `keyboardOpen?`, `keyboardHeight?`, `foldSplitY?` |
