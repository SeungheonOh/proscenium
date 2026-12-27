# Cards and apps

A script can ask a question, show a progress bar or open a panel in a running stage. It sends JSON to the stage, which draws the controls and sends actions back.

## Ask from the shell

Start [Hypr](https://github.com/SeungheonOh/proscenium/blob/master/examples/hypr.tsx) or another stage that mounts [GenerativeUI](https://github.com/SeungheonOh/proscenium/blob/master/examples/genui/GenerativeUI.tsx). In a second terminal at the repo root, ask which tests to run.

```sh
scripts/proscenium-ui ask "Which tests?" --choices "Unit,All"
```

Choosing **Unit** prints `Unit`. Dismissing the dialog exits with status 1. If the command reports no listener, check that both processes use the same [UI socket](./ui-protocol.md).

| To | Run `scripts/proscenium-ui` with |
| --- | --- |
| Show a five-second note | `notify "Build finished" --seconds 5` |
| Prompt for text | `ask "Branch name" --input` |
| Dock a JSON card and print events | `show card.json --mode dock --side left` |
| List installed apps | `apps` |
| Start the built-in timer | `start timer` |
| Stop the timer | `stop timer` |

Drag a card's title to a side to dock it, to a corner to pin it, or to **Pin to canvas** to make it move with the camera.

## Build a counter that survives restarts

Create `tally/main.ts` under `$XDG_DATA_HOME/proscenium/apps/` (usually `~/.local/share/proscenium/apps/`). The stage's app runner resolves the `proscenium-app` import.

```ts
import { app } from "proscenium-app";

const ui = app();
let count = ui.load(0);
const view = ui.open("main", {
  title: "Tally",
  spec: {
    root: "stack",
    state: { count },
    elements: {
      stack: { type: "Stack", props: {}, children: ["total", "add"] },
      total: {
        type: "Text", props: { text: { $state: "/count" } }, children: [],
      },
      add: {
        type: "Button", props: { label: "Add one" }, children: [],
        on: { press: { action: "increment" } },
      },
    },
  },
});

view.on("increment", () => {
  count += 1;
  view.set({ count });
  ui.save(count);
});
```

```sh
scripts/proscenium-ui start tally
```

Press **Add one**, close the card, then start it again. `view.set` changes the displayed count. `ui.save` writes it to `data.json` under `$XDG_STATE_HOME/proscenium/apps/tally/`. Use `restart tally` after editing the code and `logs tally` to inspect failures.

### Add controls

- `root` names the first element. Every child ID must exist in `elements`. Leaves have `children: []`.
- `$state` reads a value. Use `$bindState` for two-way input such as a checkbox. Put `on`, `visible`, `repeat` and `watch` alongside `props`.
- The stage handles `setState`, `pushState`, `removeState`, `resetTimer`, `copy` and `close`. Register other actions with `view.on`.

Run `scripts/proscenium-ui catalog` for the schema or browse the [component gallery](https://github.com/SeungheonOh/proscenium/blob/master/examples/genui/demos/gallery.ts). The [included apps](https://github.com/SeungheonOh/proscenium/tree/master/examples/genui/apps) show timers, process monitors, repository diffs and lists.

## Use the assistant

**Super+A** opens chat in stages with `GenerativeUI`. The assistant can build cards or write apps. Review commands and app code before approving. Apps run as your user and can keep running after you close chat. **Allow all in this chat** also applies to later commands and app writes in that conversation.

Set `PROSCENIUM_ASSISTANT_MODEL` to a supported `provider/model` before launch to override the [default model](https://github.com/SeungheonOh/proscenium/blob/master/examples/genui/agent/models.ts). See [app lifecycle and agent integrations](https://github.com/SeungheonOh/proscenium/blob/master/docs/GENUI.md) for storage, feeds, hooks and MCP.
