# Protocol v3: Transport, Handshake & Features

Proscenium separates desktop policy (the Node director) from mechanism (the C compositor) across a local stream Unix socket using newline-delimited JSON (**NDJSON**). Current protocol version: **`3`** (`PROTOCOL_VERSION = 3`).

![Protocol v3 handshake and lifecycle sequence](/diagrams/protocol-flow.svg)

## Socket & Framing Guarantees

- **Address**: `$XDG_RUNTIME_DIR/proscenium-<pid>.sock` (`0600`), exported to launched directors via `PROSCENIUM_SOCKET` alongside `PROSCENIUM_PARENT`.
- **Framing**: UTF-8 JSON objects terminated cleanly by `\n`. Both read and write directions use bounded non-blocking queues so slow clients never stall the compositor's event loop.
- **Binary data** follows a negotiated `gpu` header. Consume exactly `bytes` after its newline, then resume line framing. See [GPU packets](../GPU-PACKET.md).
- **Event coalescing**: Continuous telemetry (`camera`, pointer drags, continuous motion updates) coalesces in C to at most one report per quarter refresh interval.
- **Director hand-over**: Connecting a new director and sending `hello` atomically replaces the prior director (sending a `fatal: true` error before disconnecting the old socket). While no director holds a scene, unplaced mapped windows fall back to a compositor-managed cascade layout.
- **Session-lock barrier**: While `server->seat_state.locked` is `true`, commits and window mutations from any director that does not currently hold the lock are dropped/deferred (`set_aside`) until that director acquires the lock via `session-lock`.

## Handshake (`hello` → `welcome`)

The director must open the handshake with a `hello` frame before sending any scene commit or command:

```json
{
  "type": "hello",
  "protocol": 3,
  "client": "proscenium-sdk"
}
```

If `protocol` is not `3` or `client` is invalid, the compositor emits `{ "type": "error", "message": "...", "fatal": true }` and drops the connection. Otherwise it replies with a `welcome` snapshot capturing all connected outputs, mapped windows, camera state, seat focus, held modifiers, shares, remote peers, lock status, and runtime capability flags.

## Canonical Wire Encodings

All unit conversions happen in the SDK before crossing the wire; the C parser rejects out-of-range values:

| Domain | Canonical Wire Format |
| --- | --- |
| Colors | `[r, g, b, a]` straight (non-premultiplied) floats in `0..1` |
| Angles | Radians (`rotation`, transform `rotate` / `skew`, shader gradient angles) |
| Durations | Seconds (`transition`, `animate`, `crossfade`, `idle-watch`) |
| Rectangles (`WireRect`) | `{ "x": number, "y": number, "width": number, "height": number }` in logical px |
| Modifiers (`Modifier`) | `"shift" \| "control" \| "alt" \| "logo"` |
| Mouse buttons | Linux evdev codes (`272` left, `273` right, `274` middle) |
| Transforms (`OutputTransform`) | `"normal"`, `"90"`, `"180"`, `"270"`, `"flipped"`, `"flipped-90"`, `"flipped-180"`, `"flipped-270"` |

## Capability Negotiation (`welcome.features`)

Protocol extensions added after initial Protocol 3 advertise strings in `welcome.features` rather than bumping `PROTOCOL_VERSION`. Directors inspect `features` so newer stages degrade gracefully on older compositor builds:

| Capability Flag | Gate For |
| --- | --- |
| `resize-border` | `Window.resizeBorder`, `Window.resizeRequest`, and `edges` on resize events |
| `exit-transition` | `exit.transition` override inside removed nodes |
| `set-input` | `set-input` configuration message |
| `idle` | `idle-watch` request; `idle` and `idle-inhibited` notifications |
| `warp-window` | Window-targeted `warp-pointer` (`{ "type": "warp-pointer", "window": id }`) |
| `window-pid` | Optional `pid` and `xwayland` metadata fields on `WireWindow` |
| `key-codes` | `code:N` xkb keycode shortcuts and Shift chords matching base keysym |
| `session-lock` | `session-lock` message, `welcome.locked`, and `whileLocked` shortcuts |
| `send-keys` | `send-keys` request and `keys-sent` reply |
| `idle-inhibit` | `idle-inhibit` assertion |
| `output-power` | `output-power` DPMS toggle and `WireOutput.power` |
| `output-config` | `configure-output` message and full 2D geometry, modes, and EDID metadata |
| `image-preload` | `<Image preload>` texture pinning |
| `scroll-settings` | Per-device `touchpad` / `mouse` scroll settings and per-window multipliers |
| `frame-fit` | `<Window frameFit>` (`"auto" \| "stretch" \| "anchor"`) |
| `interactions` | `interaction` targets on visual nodes and progress drivers on pointer and gesture bindings |
| `progress-snap` | Custom stops on progress drivers and the `snap` event |
| `box-geometry` | Shared GLSL helpers for rounded rectangles |
| `typography` | Text shaping, rasterization options, measurement baseline and opt-in query baselines |
| `effect-velocity` | `reads.velocity` on an effect shader |
| `gpu-v1` | GPU nodes, renderable surfaces, binary snapshots and `frame` events on GLES 3 |
| `gpu-array-v1` | GPU snapshots can include RGBA32F arrays for `sampler2DArray` |

## Error Semantics

- **Recoverable errors**: Invalid JSON syntax or unknown message types emit `{ "type": "error", "message": "..." }` (`fatal` omitted) without breaking framing.
- **Per-op isolation**: If an op inside `commit.ops` fails validation, the invalid op is skipped, valid ops still execute, and one `error` message summarizes the rejection count and first failure reason.
- **Fatal errors**: Handshake mismatch or replacement by a new director sets `"fatal": true` before closing the socket.
