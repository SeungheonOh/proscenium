# Director protocol v3

The director sends scene updates to the compositor over a local Unix stream socket. The React SDK handles this exchange automatically.

> **Connecting replaces the running director immediately**, even before the new director sends its first message. Test against a separate [nested compositor](../getting-started/running.md).

## Handshake

Open `$PROSCENIUM_SOCKET`. The default is `$XDG_RUNTIME_DIR/proscenium-<pid>.sock` (mode `0600`). Send one UTF-8 JSON object per line, ending each with `\n`. Start with `hello`.

```json
{"type":"hello","protocol":3,"client":"proscenium"}
```

Wait for [`welcome`](./messages.md#snapshot) and check `features`. The protocol version must match exactly. The compositor uses `client` for logging.

Start the first [`commit`](./scene-ops.md) with `reset`, then send the entire scene in that commit. This replaces the fallback layout. Later commits can change individual nodes.

[![The director sends hello, receives the initial state, then exchanges commits and events.](../public/diagrams/protocol-flow.svg)](../public/diagrams/protocol-flow.svg)

When launched with `--script`, the director also inherits `PROSCENIUM_PARENT` (compositor PID) and `WAYLAND_DISPLAY` (for clients it starts).

## Wire units

| Value | Encoding |
| --- | --- |
| Geometry | Logical pixels. Rectangles have `x`, `y`, `width` and `height`. |
| Camera and transform angles | Radians. The SDK accepts degrees. |
| Motion and idle times | Seconds |
| Colors | Straight alpha `[r, g, b, a]`, each 0–1. Shader outputs use premultiplied alpha. |
| Modifiers | Array of `shift`, `control`, `alt` and `logo` |
| Buttons | Linux evdev codes, e.g. 272 left, 273 right, 274 middle |

## Features

Read `welcome.features` on every connection. Treat a missing list as empty. An unsupported field can invalidate the entire operation.

| Feature | Enables |
| --- | --- |
| `resize-border` | `resizeBorder`, `resizeRequest` and resize event `edges` |
| `exit-transition` | `exit.transition` |
| `frame-fit` | Window `frameFit` |
| `image-preload` | Image `preload` |
| `window-pid` | Window `pid` and `xwayland` |
| `set-input` | Input settings |
| `scroll-settings` | Per-device scroll settings and window overrides |
| `key-codes` | `code:N` shortcuts and matching a key’s base symbol |
| `send-keys` | `send-keys` and `keys-sent` |
| `warp-window` | `warp-pointer` by window ID |
| `output-config` | `configure-output`, 2D positions, modes and display metadata |
| `output-power` | `output-power` and output `power` |
| `idle` | `idle-watch`, `idle` and `idle-inhibited` |
| `idle-inhibit` | Director idle inhibition |
| `session-lock` | `session-lock`, `welcome.locked` and `whileLocked` shortcuts |

## Limits and errors

The compositor sends `{"type":"error","message":"…"}` for invalid fields, unknown messages and malformed JSON after the handshake. A rejected operation leaves the rest of its commit in effect. One error gives the count and first reason.

| Condition | Result |
| --- | --- |
| Bad handshake, non-object message, newer connection or more than 8 MiB waiting for a newline | `fatal: true`, then disconnect |
| More than 16 MiB of unread output queued | Disconnect |
| Duplicate JSON keys, depth over 16, over 1,000,000 values, string over 8 MiB or number outside ±2⁵³ | Invalid JSON |

For continuous `pointermove`, `move`, `drag` and `resize` events, only the latest pending sample per node and event survives. Camera updates coalesce per output. The usual flush interval is a quarter of the shortest refresh period, clamped to 2–16 ms.

## Reconnecting

On disconnect the compositor releases pointer captures and restores its fallback layout. **A session lock survives disconnect.** If `welcome.locked` is true, see [lock ownership](./messages.md#session-lock) before sending a scene.

The SDK stops on fatal errors. For a dropped socket it retries after 100 ms, doubling up to 2 s, unless the parent compositor exited. After the next `welcome`, replay the full scene. Discard cached window IDs if `instance` changed.

[SDK connection](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/connection.ts) · [Compositor socket](https://github.com/SeungheonOh/proscenium/blob/master/src/stage/link.c)
