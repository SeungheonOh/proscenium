# Quickstart & First Stage

Proscenium includes complete reference stages in `examples/` and hot-reloads any edit while windows stay running.

## Included Stages

Launch any example nested inside your current session:

```sh
build/meson/proscenium --script examples/<name>.tsx
```

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](/images/deck-stage.png)

| Stage | Behavior |
| --- | --- |
| [`examples/deck.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/deck.tsx) | Active window fills the table; inactive windows fan out as tilted 3D foil cards |
| [`examples/omarchy.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy.tsx) | Omarchy desktop shell (tiling/floating/scrolling layouts, infinite canvas, bar, dock, control center, displays, remote access, voice) |
| [`examples/hypr.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/hypr.tsx) | Hyprland-style binary space partitioning across workspaces |
| [`examples/niri.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/niri.tsx) | Scrollable horizontal strip of columns |
| [`examples/shelf.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/shelf.tsx) | Windows standing upright along a bookshelf |
| [`examples/cube.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/cube.tsx) | Workspaces mapped onto faces of a rotating 3D cube |
| [`examples/meta.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/meta.tsx) | Rooms on an infinite canvas mixing Hypr, Niri, and Deck stages |
| [`examples/canvas.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/canvas.tsx) | Zoomable canvas with minimap, rooms, and Excalidraw paper |
| [`examples/herdr.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/herdr.tsx) | Tree-tab development environment with terminals, CodeMirror, Markdown, and diff views |
| [`examples/persona.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/persona.tsx) | Persona 3 Reload–styled stage (`scripts/fetch-persona` first) |

## Live Hot-Reload

1. Start a stage nested:
   ```sh
   build/meson/proscenium --script examples/omarchy.tsx
   ```
2. Open a terminal inside it (`Super+Return`).
3. Edit `examples/omarchy/config.ts` on the host—for example change `gapsIn: 5` to `gapsIn: 14`, or `theme: "tokyo-night"` to `"catppuccin"`.
4. Save the file. The director rebuilds the changed module and commits the new scene within milliseconds while open windows keep running.

## Write a Stage

Create `examples/hello.tsx`:

```tsx
import { spawn } from "node:child_process";
import { Background, Box, Shortcut, Text, Window, useWindows } from "proscenium";

export default function HelloStage() {
  const windows = useWindows();

  return (
    <>
      <Shortcut keys="Super+Return" onPress={() => spawn("foot", [], { detached: true })} />

      <Background fill="#1a1b26" grid={{ kind: "dots", color: "#292e42" }} pan />

      <Box x={24} y={24} padding={[8, 14]} fill="#24283b" border={{ width: 1, color: "#414868" }} radius={8}>
        <Text font="monospace" size={14} color="#c0caf5">
          {windows.length} window(s) — Super+Return for terminal
        </Text>
      </Box>

      {windows.map((w, i) => (
        <Window
          key={w.id}
          window={w.id}
          x={80 + i * 36}
          y={90 + i * 36}
          movable
          resizable
        />
      ))}
    </>
  );
}
```

Run it nested:

```sh
build/meson/proscenium --script examples/hello.tsx
```

Press `Super+Return` to spawn `foot`, drag the window, and pan the background.

## Crash Isolation

- **Fallback cascade**: If the director crashes or fails to compile on save, the C compositor keeps running Wayland clients visible and interactive in a default cascade until a valid TSX stage reconnects.
- **Error boundaries (`Guard`)**: Components like `<Guard>` in `examples/omarchy.tsx` isolate render exceptions so a widget bug does not take down the lock screen or core window management.

Continue to [Scene & Components](/guide/scene) for host components and hooks, or read [Layout & HTML](/guide/layout), [Animation & Motion](/guide/animation), and [Shaders](/guide/shaders).
