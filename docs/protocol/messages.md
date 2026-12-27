# Messages

Each message has a `type`. The tables list its remaining fields. Serialize each example as a single JSON line. [TypeScript definitions](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/protocol.ts) give the exact shapes.

## Snapshot

The compositor answers [`hello`](./overview.md#handshake) with `welcome`. Use `instance` to identify the compositor process and `display` to start Wayland clients.

```json
{
  "type": "welcome",
  "protocol": 3,
  "instance": "T3KXQ1-8Z2M0C1",
  "display": "wayland-1",
  "outputs": [], "windows": [], "cameras": [],
  "focus": [{ "seat": "seat0", "window": null }],
  "modifiers": [{ "seat": "seat0", "modifiers": [] }],
  "shares": [], "peers": [],
  "idle-inhibited": false, "locked": false,
  "features": ["session-lock", "output-config"]
}
```

### State updates

Replace individual windows and outputs by ID or name. Replace `shares` and `peers` as complete lists.

| Compositor sends | Fields |
| --- | --- |
| `window` / `window-removed` | `window` record / `id` |
| `output` / `output-removed` | `output` record / `name` |
| `focus` | `seat`, `window` ID or `null` |
| `modifiers` | `seat`, `modifiers` array |
| `camera` | `output`, `x`, `y`, `zoom`, `rotation` at the target |
| `clipboard` | `text` copied by a client |
| `shares` / `peers` | `shares` array / `peers` array |
| `idle` | `seconds`, `idle` (true at threshold, false on activity) |
| `idle-inhibited` | `inhibited` from visible client surfaces |
| `event` | `node`, `name` and [event fields](./scene-ops.md#events) |
| `error` | `message`, optional [`fatal`](./overview.md#limits-and-errors) |

<details>
<summary>Window, output, share and peer records</summary>

- **Window** — `id`, `title`, `app`, `mapped`, `width`, `height`, `parent` (ID or `null`), `min-width`, `min-height`, `max-width` and `max-height`. Zero means unconstrained. With `window-pid`, expect `pid` (0 if unknown) and `xwayland`.
- **Output** — `name`, `x`, `width`, `height`, `scale`, `work-area` (output-local rectangle) and optional `power`. With `output-config`, expect `y`, `enabled`, `refresh`, `transform`, `make`, `model`, `serial`, `description`, `physical-width`, `physical-height`, `current-mode` and `modes`. Each mode has `width`, `height`, `refresh` in mHz and optional `preferred`.
- **Share** — `id`, `app`, `types` (allowed sources), `source` (`screen`, `window` or `null` while pending), `window` and `output`.
- **Peer** — `id`, `name`, `color`, `x`, `y`, `normX`, `normY`, `hasCursor`, `pressing` and `isController`. Optional viewer state includes `posture`, `touchMode`, `compact`, `keyboardOpen`, `keyboardHeight` and `foldSplitY`.

</details>

## Scene and windows

| Director sends | Fields |
| --- | --- |
| `commit` | Ordered [`ops` array](./scene-ops.md) |
| `focus` | `window` ID or `null` to clear keyboard focus |
| `close` | `window` ID to ask the client to close |
| `crossfade` | `window` ID, `seconds` greater than 0 and at most 10 |
| `camera` | `output` name or `null` for all, optional `x`, `y`, positive `zoom`, `rotation` in radians and a single [`transition`](./scene-ops.md#motions) |

```json
{
  "type": "camera", "output": null, "x": 400, "y": 300,
  "zoom": 2, "transition": { "type": "spring" }
}
```

## Input and clipboard

| Director sends | Effect |
| --- | --- |
| `grab-keyboard` | `grab: true` routes keys left after shortcuts to the director. Send `false` to release. |
| `watch-input` | `watch: true` reports key and button presses, wheel motion and gesture starts. Normal delivery continues. |
| `send-keys` | `id`, `key` (keysym), `modifiers`, optional `window`. Defaults to the focused window. |
| `warp-pointer` | `output`, `x`, `y` in output-local logical pixels, or `window` to center on its target box |
| `inject` | `window` and up to 512 `events`. Use `{ motion: [x, y] }` in window-local logical pixels, `{ button, pressed }` or `{ wheel }` in notches. |
| `set-clipboard` | `text`, or `mime` and `path`. The compositor reads and deletes the file in `$XDG_RUNTIME_DIR` (up to 64 MiB). |

| Compositor sends | Fields |
| --- | --- |
| `key` | `key`, `text`, `code` (evdev), `pressed`, `repeat` and `modifiers` during a grab |
| `input` | `kind` (`key`, `button`, `wheel` or `gesture`) and applicable `key` or `button` |
| `keys-sent` | Request `id`, plus `error` on failure |

### Device settings

`set-input` changes only the fields supplied. The compositor also accepts top-level `natural-scroll` and `scroll-factor` as touchpad settings. A window’s `scrollTouchpad` or `scrollMouse` overrides the corresponding factor.

```json
{
  "type": "set-input",
  "repeat-rate": 33, "repeat-delay": 500,
  "hide-cursor-on-key": false, "tap-to-click": true,
  "clickfinger": false, "numlock": false,
  "touchpad": { "natural-scroll": true, "scroll-factor": 1 },
  "mouse": { "natural-scroll": false, "scroll-factor": 1 }
}
```

Use 0–1,000 repeats per second, a delay of 0–10,000 ms and scroll factors of 0.01–100.

## Outputs

`configure-output` takes 1–32 distinct outputs. Keep at least one enabled. Each entry needs an `output` name. All other fields are optional.

```json
{
  "type": "configure-output",
  "outputs": [{
    "output": "HDMI-A-1", "enabled": true, "x": 1920, "y": 0,
    "mode": { "width": 2560, "height": 1440, "refresh": 60000 },
    "scale": 1, "transform": "normal"
  }]
}
```

- `mode` uses integer pixel dimensions and optional `refresh` in mHz. `scale` ranges from 0.5 to 4.
- `transform` accepts `normal`, `90`, `180`, `270`, `flipped`, `flipped-90`, `flipped-180` or `flipped-270`.
- To turn a panel off and keep its layout, send `output-power` with `on: false`, `output` (name or `null` for all) and optional `wake-on-input` (default `true`).

## Session lock

Send `{"type":"session-lock","locked":true}` to hold the lock, including after a reconnect. Only the holder can send `locked: false`. While locked, clients lose focus and input. Only shortcuts marked `whileLocked` remain active.

A director that connects to a locked session must acquire the lock and replay its scene. Until then the compositor discards commits, window commands, camera moves, warps and injected input. Capture fails and accepting a share cancels it.

### Idle

- `idle-watch` replaces the watch list with `seconds`, an array of up to eight positive thresholds.
- `idle-inhibit` takes `inhibit`, a boolean. The idle timer restarts when the last inhibitor releases. The director’s own inhibitor ends on disconnect and does not appear in `idle-inhibited`.

## Capture and sharing

Choose a `window` ID or an `output` name (defaults to the first output). Only outputs accept a `region`, in logical pixels within the output. Minimum size is 1×1 for screenshots and 8×8 for shares.

```json
{
  "type": "capture", "id": 3, "output": "eDP-1",
  "region": { "x": 0, "y": 0, "width": 640, "height": 400 }
}
```

| Director sends | Result |
| --- | --- |
| `capture` with nonnegative integer `id` and source | `captured` with matching `id` and either `path`, `width`, `height` or `error` |
| `share-accept` with pending `id` and allowed source | Starts a stream. Watch `shares` for changes. |
| `share-cancel` with `id` | Declines or stops the share |

Read and delete the file at `path`. It contains `width × height × 4` RGBA bytes, top row first, scaled to fit 8,192 pixels per side.

### Remote viewer

`remote-identity` sets the viewer’s `name` and optional `short-name` (1–63 bytes, one line). `icons` takes up to two paths to square PNG files, 32–1,024 pixels per side and at most 1 MiB each. Set `name` to `null` to restore defaults.

## Text measurement

`measure` accepts up to 1,000 `requests` of `{ key, props }` using [text node properties](./scene-ops.md#node-types). `measured` returns `results` of `{ key, width, height }`.

Use `text-query` for Pango hit testing and editing. Text offsets count UTF-16 code units.

```json
{
  "type": "text-query", "id": 9,
  "props": { "text": "Hello", "fontSize": 14 },
  "point": [12, 6], "caret": 2, "selection": [0, 5], "lines": true
}
```

`text-queried` always includes `id`, `width` and `height`. Ask for any combination of the following.

| Request field | Reply field |
| --- | --- |
| `point: [x, y]` | `hit` index |
| `caret` index | `caret` with `x`, `y`, `height` and `line` |
| `selection: [start, end]` | `rects` array of highlight rectangles |
| `lines: true` | `lines` array with `start`, `end`, `y` and `height` for each visual line |
