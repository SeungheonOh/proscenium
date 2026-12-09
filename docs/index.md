---
title: What is Proscenium
---

# Proscenium

Proscenium is a Wayland compositor whose scene graph is a React program. A TSX **stage** declares windows, layouts, text, images, embedded web views, GLSL shaders, cameras, and input bindings; the C compositor runs animations, damage tracking, rendering, and input routing itself.

Install on Omarchy 4.6 (`x86_64` and `aarch64`):

```sh
curl -fsSL https://raw.githubusercontent.com/SeungheonOh/proscenium/master/install.sh | bash
```

See [Installation](/getting-started/installation) for flags, manual release archives, and source builds.

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](/images/deck-stage.png)

*`examples/deck.tsx` — windows arranged on a table and fanned in 3D.*

![Omarchy desktop stage with tiled windows running on Proscenium](/images/omarchy-desktop.png)

*`examples/omarchy.tsx` — a full tiling and infinite-canvas desktop shell built with the same SDK.*

## What Proscenium Does

**Nothing restarts when you edit the shell.** Save a TSX or stylesheet module while Proscenium is running and the director compiles the update, diffs the scene, and animates open windows to their new geometry. Running Wayland and Xwayland clients keep their buffers and state.

**Motion and shaders stay in C.** Keyframes, springs, decay physics, blur, and custom GLSL paint/filter/effect shaders execute inside the C compositor on `wlroots 0.20` and GLES2, paced to the output refresh regardless of JavaScript garbage collection or event-loop work.

**A crashing director does not drop your windows.** If the Node director exits, fails to compile an edit, or throws during reconciliation, the compositor falls back to a built-in cascade layout so windows remain visible and interactive until a working stage reconnects.

**Multi-display, screen sharing, and remote access are built in.** External monitor hotplug, per-topology saved layouts, an interactive `xdg-desktop-portal` ScreenCast picker, and an HTTPS H.264 remote browser viewer live inside the same binary.

**Sessions can be driven headlessly and verified pixel-for-pixel.** Running with `--headless` exposes virtual pointer and keyboard protocols for scripted input (`proscenium-drive`), while `PROSCENIUM_CHECK=1` compares every partial-damage frame against a full redraw.

## The Compositor and the Director

Proscenium runs as two cooperating processes connected over a Unix socket (`PROSCENIUM_SOCKET`):

![Proscenium three-process architecture](/diagrams/architecture.svg)

- **The compositor (`build/meson/proscenium`)** owns DRM/KMS, `libinput`, Wayland/Xwayland client surfaces, scene geometry, animations, GLES2 shader rendering, PipeWire screen casting, and the `--remote` HTTPS H.264 stream.
- **The director (`node sdk/bin/proscenium.mjs STAGE.tsx`)** loads a TypeScript/JSX stage, computes Yoga flex layouts, reconciles changes over NDJSON commits, and watches imported files for hot-reload.

See [Architecture & Testing](/guide/architecture) and [Protocol v3](/protocol/overview) for wire details, or [Components & Props](/sdk/components) and [Hooks, Actions & Events](/sdk/hooks-and-actions) for the SDK reference.

## Stages, Nodes, and Shaders

- A **stage** is a TSX module exported as default. It describes the entire desktop scene, keybindings, workspaces, bars, and overlays using Proscenium's React components.
- A **node** is an element in the retained scene tree: `Window`, `Group`, `Box`, `Rect`, `Text`, `Image`, `Instances`, `Web`, `Screen`, `Background`, `Camera`, `Reserve`, or `Mirror`.
- A **shader** is GLSL ES 1.0 attached to a node (`paintShader`, `filterShader`, or `effectShader`) with typed uniforms animated inside the compositor.
- An **output** is a physical monitor, nested window, headless surface, or `--remote` stream configured independently for mode, scale, transform, and DPMS power.

```tsx
import { Background, Window, useWindows } from "proscenium";

export default function Stage() {
  const windows = useWindows();
  return (
    <>
      <Background fill="#1f2328" grid={{ kind: "dots" }} pan />
      {windows.map((window, index) => (
        <Window
          key={window.id}
          window={window.id}
          x={80 + index * 40}
          y={80 + index * 40}
          movable
          resizable
        />
      ))}
    </>
  );
}
```
