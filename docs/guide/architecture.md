# How a frame reaches the screen

A stage runs in a Node.js process called the **director**. It chooses which windows to show and where they belong. The **compositor** keeps that scene in memory, handles input and draws each frame. A separate Chromium helper starts when a stage mounts a `Web` view.

[![Processes and data exchanged by the director, compositor and optional Chromium helper](../public/diagrams/architecture.svg)](../public/diagrams/architecture.svg)

## Follow a window resize

1. **Input.** The compositor checks the pointer against the displayed window. For a native resize, it updates the box directly. For `resizable="request"`, it sends the proposed box to the stage.
2. **Layout.** The director runs React and resolves flex layout. A [scene commit](../protocol/scene-ops.md) sends changed properties and target geometry over the director socket.
3. **Client.** The compositor requests the new size. Until the client draws it, `frameFit` controls how the previous image fits the box.
4. **Drawing.** The compositor samples animations for presentation time. Each output builds a list of visible items. Damage tracking identifies what changed and which parts of the reused buffer need repainting.
5. **Presentation.** The renderer draws those regions with OpenGL ES. When a shared EGL context is available, the render thread can draw one frame while the main thread builds the next.

The [source map](https://github.com/SeungheonOh/proscenium/blob/master/docs/DESIGN.md) covers buffer synchronization, the media worker and driver-specific paths.

## What survives a reload

The director watches imported files. A build failure keeps the running stage. A render failure falls back to the previous version or a basic window layout. The compositor keeps the Wayland clients alive.

Use `usePersistentState` for settings you want after a remount or restart. The SDK writes JSON under `$XDG_STATE_HOME/proscenium/` using the stage's filename stem. If you save window IDs, discard them when `useCompositorInstance()` changes.

## Test a change

Run these from a [built checkout](../getting-started/installation.md).

```sh
meson test -C build/meson
npm --prefix sdk test
tests/headless.sh examples/hypr.tsx tests/hypr.drive
```

The [drive script](https://github.com/SeungheonOh/proscenium/blob/master/tests/hypr.drive) opens terminals, resizes a window and switches workspaces. The runner uses a private session bus and prints the directory holding the log and screenshots. For the full scenario, install `foot` and build the web helper for the launcher.

Check the log for **0 of N frames differed from a full redraw**, with N greater than zero. Review the stage log too. A blank scene can match a blank redraw.

## Diagnose a bad frame

| Set before launch | What to look for |
| --- | --- |
| `PROSCENIUM_CHECK=1` | Compare each frame to a full redraw. Use `async` to check on the drawing thread. |
| `PROSCENIUM_CHECK_DUMP=DIR` | With checking on, write paired PPM crops of mismatches to an existing directory. |
| `PROSCENIUM_FRAME_LOG=1` | Frame cost and time between frames |
| `PROSCENIUM_TRACE_ANIM=1` | Input, director and frame timestamps on one clock |
| `PROSCENIUM_TRACE_DIRECTOR=8` | Node.js loop stalls or commits taking at least 8 ms |
| `PROSCENIUM_TRACE_STALLS=8` | Sampled stacks for compositor stalls of at least 8 ms |

For a one-time snapshot, send `SIGUSR1` to the compositor PID. This logs each output's state and forces a repaint.
