# Protocol v3: Transport, Handshake & Features

Proscenium's C compositor and TypeScript director communicate over a local stream socket using newline-delimited JSON (**NDJSON**). Current protocol version: **`3`** (`PROTOCOL_VERSION = 3`).

## Transport and Connection Lifecycle

- **Socket path**: `$XDG_RUNTIME_DIR/proscenium-<pid>.sock` (mode `0600`), passed via `PROSCENIUM_SOCKET` alongside `PROSCENIUM_PARENT`.
- **Framing**: UTF-8 JSON objects delimited by `\n`. Both read and write buffers are non-blocking and bounded; malformed JSON emits a non-fatal `error` message while preserving framing.
- **Coalescing**: High-frequency telemetry (`camera`, pointer drag updates, continuous input notifications) coalesces in the compositor to at most once per quarter refresh period so the director is never flooded.
- **Replacement and fallback**: Connecting a new director and sending a valid `hello` replaces the active director (sending `error` with `fatal: true` to the replaced director). While no director holds an active scene, unplaced mapped windows cascade automatically on the first output.
- **Session lock gating**: While `server->seat_state.locked` is true, commits from any director that does not hold the lock are set aside until that director acquires the lock via `session-lock`.

## Handshake (`hello` → `welcome`)

```text
  Director                                      Compositor
     │                                               │
     ├── { "type": "hello", "protocol": 3,           │
     │     "client": "proscenium-sdk" } ────────────▶│
     │                                               │ validates protocol === 3
     │◀── { "type": "welcome", "protocol": 3, ... } ─┤ replaces prior director
     │                                               │
     ├── { "type": "commit", "ops": [reset, ...] } ─▶│ first commit replaces
     │                                               │ fallback window layout
     │◀── incremental state & input events ──────────┤
```

If `hello.protocol` mismatches `3` or is invalid, the compositor replies `{ "type": "error", "message": "...", "fatal": true }` and closes the connection.

```json
{
  "type": "hello",
  "protocol": 3,
  "client": "proscenium-sdk"
}
```

## Canonical Wire Units

- **Colors**: 4-element arrays `[r, g, b, a]` in **straight (non-premultiplied)** alpha `0..1`.
- **Angles**: **radians** (`rotation`, shader rotation uniforms, transform `rotate`/`skew`).
- **Durations**: **seconds** (`transition`, `animate`, `crossfade`, `idle`).
- **Rectangles (`WireRect`)**: `{ "x": number, "y": number, "width": number, "height": number }` in logical output pixels.
- **Output transforms (`OutputTransform`)**: `"normal"`, `"90"`, `"180"`, `"270"`, `"flipped"`, `"flipped-90"`, `"flipped-180"`, `"flipped-270"`.
- **Input modifiers (`Modifier`)**: `"shift"`, `"control"`, `"alt"`, `"logo"`.
- **Mouse buttons**: Linux evdev codes (`272` left, `273` right, `274` middle).

## Runtime Capabilities (`welcome.features`)

Extensions shipped within Protocol 3 advertise capability strings in `welcome.features` rather than bumping `PROTOCOL_VERSION`. Clients probe `features` before emitting newer messages or props:

| Feature | Gate For |
| --- | --- |
| `resize-border` | `<Window resizeBorder>`, `resizeRequest`, and `edges` on resize events |
| `exit-transition` | Per-exit transition override inside `exit.transition` |
| `set-input` | `set-input` client message |
| `idle` | `idle-watch` client message; `idle` and `idle-inhibited` server messages |
| `warp-window` | Window-targeted `warp-pointer` (`{ "type": "warp-pointer", "window": id }`) |
| `window-pid` | Optional `pid` and `xwayland` fields on `WireWindow` |
| `key-codes` | `code:N` xkb keycode shortcuts and Shift chords preserving underlying keysym |
| `session-lock` | `session-lock` message, `welcome.locked`, and `whileLocked` shortcuts |
| `send-keys` | `send-keys` request and `keys-sent` response |
| `idle-inhibit` | `idle-inhibit` message |
| `output-power` | `output-power` message and `WireOutput.power` |
| `output-config` | `configure-output` message and rich `WireOutput` geometry/modes/EDID metadata |
| `image-preload` | `<Image preload>` property retaining off-screen textures |
| `scroll-settings` | `set-input.touchpad` / `set-input.mouse` (`WireScroll`) and window `scrollTouchpad` / `scrollMouse` |
| `frame-fit` | `<Window frameFit>` (`"auto" | "stretch" | "anchor"`) |

## Error Handling

- **Invalid JSON or unknown top-level type**: Emits `{ "type": "error", "message": "..." }` (`fatal` omitted); socket remains open.
- **Rejected ops inside `commit`**: Invalid individual ops inside `commit.ops` are skipped while valid ops in the same commit still apply, keeping a live session usable; an `error` message reports the count and first rejected op reason.
