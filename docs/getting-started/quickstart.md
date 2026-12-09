# Quickstart & First Stage

Proscenium ships with several complete stages in `examples/` and supports live hot-reloading while you experiment.

## Explore the Included Stages

Run any example nested inside your current session:

```sh
build/meson/proscenium --script examples/<name>.tsx
```

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](/images/deck-stage.png)

| Stage | What It Shows |
| --- | --- |
| [`examples/deck.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/deck.tsx) | Windows arranged like a fanned hand of 3D foil playing cards |
| [`examples/omarchy.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy.tsx) | Full Omarchy desktop shell (tiling/floating/scrolling workspaces, infinite canvas, bar, dock, control center, displays, remote access, voice assistant) |
| [`examples/hypr.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/hypr.tsx) | Minimal Hyprland-style tiling workspaces |
| [`examples/niri.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/niri.tsx) | Scrollable horizontal window strip (`niri` layout) |
| [`examples/shelf.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/shelf.tsx) | Windows stood on a bookshelf |
| [`examples/cube.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/cube.tsx) | Workspaces mapped onto faces of a rotating cube |
| [`examples/meta.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/meta.tsx) | Rooms on an infinite canvas mixing Hypr, Niri, and Deck stages |
| [`examples/canvas.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/canvas.tsx) | Zoomable canvas with minimap, rooms, and Excalidraw paper |
| [`examples/herdr.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/herdr.tsx) | Tree-tab coding workspace with terminals, CodeMirror, Markdown, and diff views |
| [`examples/persona.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/persona.tsx) | Persona 3 Reload–inspired desktop stage (`scripts/fetch-persona` first) |

## Try Live Hot-Reload

1. Start Omarchy nested:
   ```sh
   build/meson/proscenium --script examples/omarchy.tsx
   ```
2. Open a terminal inside the nested session (`Super+Return`).
3. Edit `examples/omarchy/config.ts` on your host—for instance change `gapsIn: 5` to `gapsIn: 14`, or change `theme: "tokyo-night"` to `"catppuccin"`.
4. Save the file. Within milliseconds, the director recompiles the updated module, reconciles the React tree, and animates your open windows to the new geometry—**without restarting Wayland clients or losing any window state**.

## Write Your First Stage

Create a file `examples/hello.tsx` (or anywhere inside a project resolving `proscenium`):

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
          Hello Proscenium — {windows.length} window(s) — Super+Return for terminal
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

Press `Super+Return` to spawn `foot`, drag the window around, and pan the background.

## Crash & Syntax Error Safety

Real desktops must not vanish when you save a typo in your shell code:

- **Fallback Cascade**: If the director exits, crashes, or refuses to compile after an edit, the C compositor keeps all running Wayland windows visible and interactive in a built-in fallback cascade until a valid TSX stage reconnects.
- **Error Boundaries (`Guard`)**: Components like `<Guard>` (used in `examples/omarchy.tsx` around the bar, popups, and shell chrome) isolate runtime render errors so a bug in a widget never takes down the lock screen or core window management.

Continue to [Writing Stages (SDK Guide)](/GUIDE) to learn layout geometry, camera transforms, custom GLSL shaders, animations, and window tiling, or explore the [Omarchy Desktop](/omarchy/overview).
