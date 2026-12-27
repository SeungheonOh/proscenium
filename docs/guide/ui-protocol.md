# UI socket

The [cards and apps](./generated-ui.md) host speaks **UI protocol 1**. It lives in the stage. The [director protocol](../protocol/overview.md) connects the stage to the compositor on a different socket.

## Open a card

Connect to `$PROSCENIUM_UI_SOCKET` or, by default, `$XDG_RUNTIME_DIR/proscenium-ui.sock`. Write one JSON object per line. This Python script keeps a card open until you dismiss it.

```python
import json
import os
import socket

path = os.getenv("PROSCENIUM_UI_SOCKET") or os.path.join(
    os.environ["XDG_RUNTIME_DIR"], "proscenium-ui.sock"
)
with socket.socket(socket.AF_UNIX) as client:
    client.connect(path)
    def send(message):
        client.sendall((json.dumps(message) + "\n").encode())

    send({"op": "hello", "name": "Builder"})
    send({
        "op": "open", "id": "build", "request": 1,
        "spec": {
            "root": "label",
            "elements": {
                "label": {"type": "Text", "props": {"text": "Tests passed"},
                          "children": []}
            }
        }
    })
    for line in client.makefile():
        event = json.loads(line)
        print(event)
        if event["type"] in ("closed", "error"):
            break
```

The host sends `welcome` with `protocol`, `modes` and `screen` on connection. The `result` for request 1 includes `ok` and a list of `problems`. Check both. A valid request can contain a broken component.

Card IDs belong to the connection. Closing it removes its cards.

## Update an open card

Each operation below takes the card's `id`. Fields marked `?` are optional.

| `op` | Fields | Effect |
| --- | --- | --- |
| `open` | `spec?`, `patches?`, `title?`, `width?`, `theme?`, `mode?`, `place?`, `request?` | Create or revise a card. Omit placement fields to keep its position. |
| `state` | `set` | Write by JSON pointer, e.g. `{"/count": 2}`. |
| `patch` | `patches`, `request?` | Apply patches in order under `/root`, `/elements` or `/state`. Valid patches still apply if others fail. |
| `update` | `title?`, `width?`, `theme?`, `message?` | Change the frame. Set `message` to `null` to detach from chat. |
| `place` | `mode`, `place?` | Move the card. |
| `get` | `request` | Return the current spec, including state, plus mode and placement. |
| `close` | — | Remove the card. |

`request` is a number echoed in `result`. Use `{"op":"catalog","request":2}` for the component names and spec format.

## Choose a placement

| `mode` | `place` | Default width |
| --- | --- | --- |
| `floating` | `x`, `y` in screen pixels | 360 |
| `overlay` | `anchor`, e.g. `"top-right"` | 300 |
| `dock` | `side`, either `"left"` or `"right"` | 320 |
| `canvas` | `x`, `y` in world units | 380 |
| `dialog` | Centered over a dimmed screen | 420 |
| `inline` | Assistant only, tied to a chat `message` | Chat width |

The host uses the first output for screen layout. A dock reserves space from the work area. Set `theme` to `"light"` or `"dark"`.

## Receive changes

| `type` | When it arrives |
| --- | --- |
| `action` | A control fires a custom action. Read `action`, `params` and the current `state`. |
| `state` | User edits settle for 120 ms or a pending edit flushes before an action. |
| `placed` | The user moves a card. Save its `mode` and `place`. |
| `closed` | The user or the program closes a card. `by` is `"person"` or `"program"`. |
| `error` | The host rejects a message. Stop reconnecting if `fatal` is true. |

`seen` on an action or state event counts the lines already processed on this connection. Reapply later local changes before replacing your state. Leave `/_ui` to the renderer for unbound fields and countdown clocks.

## Manage apps

Use a numeric `request` for `apps`, `launch`, `stop` and `tell`. Name the `app` for all except `apps`.

- `launch` sends `show` if the app is running. Set `restart: true` for a fresh process.
- `tell` starts the app if necessary and forwards `message` in a `told` event. With `reply: true` the sender waits for `answer` with the same `ask` number and a `value` or `error`.
- `untold` means the caller left before the answer. The app can cancel the work.

See [message types](https://github.com/SeungheonOh/proscenium/blob/master/examples/genui/protocol.ts) and the [reconnecting TypeScript client](https://github.com/SeungheonOh/proscenium/blob/master/examples/genui/client.ts).
