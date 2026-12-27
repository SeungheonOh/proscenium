# App lifecycle and agent integrations

[Build a counter](guide/generated-ui.md) or [send a card from Python](guide/ui-protocol.md). The host must be running in a stage that mounts [`GenerativeUI`](../examples/genui/GenerativeUI.tsx).

## How the stage finds apps

[`apps.ts`](../examples/genui/apps.ts) looks in `$XDG_DATA_HOME/proscenium/apps/NAME/` first, then [the built-in apps](../examples/genui/apps/). The default data directory is `~/.local/share`. Use 1–40 lowercase letters, digits or dashes. Start with a letter or digit.

The runner looks for `main.ts`, `main.tsx`, `main.mjs` or `main.js` in that order. Add an optional `app.json` to set the display name or choose another entry.

```json
{
  "title": "Tally",
  "description": "A persistent counter",
  "entry": "counter.ts"
}
```

For a standalone process, set `command` to an array such as `["python3", "counter.py"]`. This overrides `entry`. The process communicates over the [UI socket](guide/ui-protocol.md).

## Keep state between launches

[`app.ts`](../examples/genui/app.ts) stores files under `$XDG_STATE_HOME/proscenium/apps/NAME/`. The default state directory is `~/.local/state`.

| File | Contents |
| --- | --- |
| `data.json` | Latest `ui.save(value)`. Read with `ui.load(fallback)`. |
| `places.json` | Where the user put each card. Reused when the requested placement stays the same. |
| `log` and `log.1` | Output from the app. Rotation checks for files over 512 KiB at launch and every 30 seconds. |

Closing the last card normally ends the app. Set `ui.background = true` to keep it running and use `ui.onShow` to reopen a card when the user launches it again. The director records wanted apps in `apps/running.json` for the next session. Stopped apps and those that exit cleanly stay closed. After crashes the runner waits 1, 2, 4 and 8 seconds, giving up after five consecutive runs shorter than a minute.

| Task | API |
| --- | --- |
| Handle a button or user edit | `view.on(action, handler)`, `view.onChange(handler)` |
| Read or write state | `view.get("/count")`, `view.set({ count: 4 })` |
| Change the tree | `view.element(key, element)`, `view.patch(patches)` |
| Move or dismiss a card | `view.place(mode, place)`, `view.close()` |
| Reply to a message | `ui.onMessage((message, told) => answer)`. Cancel work on `told.signal`. |
| Show a temporary note | `ui.notify("Saved")` |

## Assistant

**Super+A** opens chat. A separate [Pi process](../examples/genui/agent/main.ts) owns chat cards (`ui_render`) and recurring commands (`ui_feed`). A feed approval covers repeated runs. Apps created with `app_write` run independently and can outlive the conversation.

`$XDG_STATE_HOME/proscenium/assistant/chat.json` restores the transcript, cards, Pi session reference, feeds and **Allow all in this chat** setting. Use **New chat** to reset those permissions. Set `PROSCENIUM_ASSISTANT_MODEL`, `PROSCENIUM_ASSISTANT_THINKING` or `PROSCENIUM_ASSISTANT_LOG` before launching the stage to choose a model, reasoning level or log file.

## Connect a coding agent

- Run `scripts/proscenium-ui hooks claude` or `scripts/proscenium-ui hooks codex` to print hook settings. Merge them into the agent's config. The [Agents app](../examples/genui/apps/agents/) shows active sessions and approval requests.
- Configure [`scripts/proscenium-mcp`](../scripts/proscenium-mcp) as a stdio MCP server for `ask_person`, `notify_person`, `interface_components`, `show_interface`, `update_interface`, `wait_for_person` and `close_interface`. Its cards close when the connection ends.
- [Computer use](../scripts/computer-use-mcp.mjs) grants screenshot and input access. It needs a stage mounting [`ComputerUseService`](../examples/lib/computer-use.ts) with an `AgentSurface`. Agents connect to `$XDG_RUNTIME_DIR/proscenium-computer-use.sock` with separate pointers and a shared keyboard. Use `useComputerUse()` to show activity and `stopComputerUse(id)` to disconnect one agent.

See [how cards render and reconnect](GENUI-DESIGN.md) for host internals.
