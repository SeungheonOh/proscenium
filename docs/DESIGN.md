# Compositor internals

[Follow a frame from resize to presentation](guide/architecture.md) for a walkthrough, test commands and tracing flags.

## Where to make a change

| Change | Start here |
| --- | --- |
| Window lifetime, focus, gestures and native drags | [compositor](../src/compositor/) · `xdg.c`, `xwayland.c`, `window.c`, `input.c`, `manip.c` |
| Director messages and camera | [stage](../src/stage/) · `link.c`, `stage.c`, `camera.c` |
| Properties, transitions, instances and [shaders](SHADERS.md) | [ui](../src/ui/) and [motion.c](../src/core/motion.c) |
| Visible items, damage and capture | [display.c](../src/stage/display.c) and [capture.c](../src/stage/capture.c) |
| Frame scheduling and GPU work | [output.c](../src/compositor/output.c) and [render](../src/render/) |
| Web views | [compositor bridge](../src/web/) and [Chromium helper](../web/) |
| Screen sharing and browser access | [remote](../src/remote/) · `share.c`, `screencast.c`, `remote.c`, `stream.c` |

## Threads and buffer ownership

The Wayland thread owns wlroots, clients, input, the director connection and the mutable scene. It builds per-output display lists. Workers get the data they need for a job and signal completion back to the event loop.

- [Media](../src/ui/media.c) rasterizes text with Pango and Cairo and decodes images. [Content](../src/stage/content.c) caches results and schedules uploads. With threaded rendering, large images upload in slices so a single upload needn't delay a frame.
- [The render thread](../src/render/renderthread.c) uses a shared EGL context and imports output DMA-BUFs. Keep textures and buffers alive until the last submitted frame using them has finished. If sharing or import is unavailable, the main thread draws.
- Streaming and screencast workers handle slow consumers. A share with no streaming consumer needs no capture.

On DRM systems with timeline support, clients can use `wp_linux_drm_syncobj_v1`. Wait for the acquire point before reading pixels. Complete GPU reads before releasing the client buffer for reuse. To isolate a synchronization issue, compare a run with `PROSCENIUM_EXPLICIT_SYNC=0`.

## Frame scheduling

Sample motion on the presentation clock. Two frames built a millisecond apart may appear a full refresh apart. New transitions use that same clock so an interrupted move starts at the position the viewer sees.

By default, up to two frames can be in flight with the render thread. For latency comparisons try one setting at a time.

| Setting | Effect |
| --- | --- |
| `PROSCENIUM_ONE_FRAME=1` | Wait for the previous commit before starting the next frame. |
| `PROSCENIUM_LATE_START=1` | Use recent draw times to start closer to vblank. The scheduler resumes pipelining on heavy frames or repeated misses. |
| `PROSCENIUM_RENDER_THREAD=0` | Draw on the Wayland thread. |

Track damage since the output buffer was last used. Include old and new bounds when items move. Verify occlusion and translucent edges against a full redraw with `PROSCENIUM_CHECK=async`. Reuse display list storage. Once the scene settles, avoid scheduling frames or polling for work.

On Adreno, `freedreno` defaults to main-thread drawing and full repaint on active frames. Mid-pass flushes can force extra tile resolves. The `msm` driver defaults to a software cursor. Test individual overrides with `PROSCENIUM_RENDER_THREAD=1`, `PROSCENIUM_PARTIAL_DAMAGE=1` or `PROSCENIUM_HARDWARE_CURSOR=1`.

## Compositing details

- Group opacity applies to each child separately. An effect composites the subtree first, then applies opacity to the combined image.
- Clip bounds are screen-aligned. A shader can distort the pixels inside a node without changing its input region.
- A text color change invalidates the cached raster. For a fade, animate opacity.

## Pages that draw the canvas

[Paper](../examples/canvas/paper/Paper.tsx) draws a patch of the world with extra margin. The camera moves that patch immediately. When Chromium redraws a different patch, the new pixels and their world position must change together.

[`tagFrames`](../sdk/src/page.ts) encodes a number from 1 to 4095 in two hidden 2 × 2 CSS pixel cells. [`webnode.c`](../src/web/webnode.c) matches each returned frame to a recent placement by tag and waits 200 ms for zoom to settle before changing raster scale. See the [stage-side instructions](guide/web-and-remote.md#keep-drawings-aligned).

## C conventions

Use GNU C17, `snake_case`, named structs and module prefixes. Format touched files with [clang-format](../.clang-format). The [allocation helpers](../src/core/util.h) abort on exhaustion. Handle malformed client and director input as recoverable errors and log through `wlr_log`.
