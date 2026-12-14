# Proscenium design

Proscenium is a Wayland compositor whose scene is directed by a React program.
It grew from the Stage idea of [Ataxia](../../ataxia/docs/STAGE-WORLD.md),
built directly in C on wlroots: there is no kernel, world or Lisp layer between
the Wayland objects and the scene the director declares. The TypeScript director
(`sdk/`, `examples/`) speaks the director protocol (`docs/PROTOCOL.md`) over a
Unix socket; the compositor keeps the scene graph, animates it on its own frame clock,
renders it with GLES and routes input.

## Process and threads

- **Compositor** (one process): the Wayland event loop on the main thread owns
  every wlroots object, the scene and the director link, and builds each frame.
  Nothing on it waits for the network, disk, a child process or the director.
- **Render thread** (`renderthread.c`): an EGL context of its own in wlroots'
  share group, where every frame is drawn. The main thread builds a frame (the
  item sets it draws, held; client textures resolved and their buffers held;
  rasters and glyphs to upload; the passes), hands it over, and builds the next
  one while it draws, at most two ahead of the screen. Fences order main-thread GL
  work before the render thread reads it, while `draw_frame()` finishes its
  scanout draw before handing the buffer back. A frame drawing web pages, a
  checked frame and a capture draw while the main thread waits. `PROSCENIUM_RENDER_THREAD=0`
  draws on the main thread instead, as do `freedreno` (Qualcomm Adreno) unless
  `PROSCENIUM_RENDER_THREAD=1` is set, output buffers that are not dma-bufs, and
  a context that cannot share wlroots' or make the renderer.
- **Media worker** thread: decodes images and rasterizes text with Pango/Cairo,
  returning results through an eventfd the event loop watches.
- **Screencast** thread: the desktop portal's ScreenCast backend over D-Bus and
  the PipeWire streams; it never touches GL or the scene.
- **Director** (`node`, child process): React, user code and hot reload.
- **Web helper** (child process): Chromium (CEF) rendering pages offscreen and
  handing frames over as dma-bufs.

## Modules (`src/`)

| File | Responsibility |
| --- | --- |
| `main.c` | Options, startup, the director and session-setup processes. |
| `server.h` | The `struct server` every module shares, windows, outputs and hits. |
| `util.c` | Allocation, growable arrays and strings, an integer map, time. |
| `json.c` | Bounded JSON parser and encoder for the protocol. |
| `geometry.c` | Boxes, projective plane maps, 4x4 matrices. |
| `motion.c` | Springs, tweens, curves, decay; keyframe tracks. |
| `props.c` | Node kinds, the property schema, decoding wire values, transform lists. |
| `scene.c` | Nodes, commits, transitions, identity hand-over, exits, shader uses and their clocks. |
| `shader.c` | Shaders the director defines: stages, uniforms, reads, bounds, regions, gates (see [SHADERS.md](SHADERS.md)). |
| `stage.c` | Indexes rebuilt after each commit, the fallback layout, motion on the frame clock. |
| `link.c` | The director socket, framing, messages, coalescing. |
| `output.c` | Outputs, the row layout, frame scheduling and pacing, GPU timing, work areas. |
| `window.c` | Windows: ids, metadata, configure, focus, snapshots. |
| `xdg.c`, `xwayland.c` | xdg-shell and X11 clients as windows; popups, decorations, override-redirect children. |
| `display.c` | Per-output display lists, damage, repair passes, occlusion, effects, hits, captures; frames: building, preparing, drawing. |
| `render.c`, `gl.c` | GLES programs: textures, blur, and the shaders' paint, filter and effect programs; batched paints, the glyph atlas's pages, output buffers as framebuffers; render targets. |
| `renderthread.c` | The render thread: its context, the job queue, main-to-render fences. |
| `content.c` | Text and image nodes on top of `media.c`; what is uploaded where frames draw: rasters by slot, glyphs on the atlas. |
| `media.c` | Pango text layout (laid out once per style, shared by measuring, layout and drawing), glyph lists and glyph rasters, text rasters, image decoding, the worker. |
| `webnode.c`, `web.c` | Web nodes: pages on the CEF helper (`web/`), their frames and input. |
| `input.c` | Keyboards, pointer, gestures; shortcuts, bindings, picking, events, cursors, drags. |
| `manip.c` | Native moves, resizes, pans and zooms. |
| `camera.c` | Per-output cameras. |
| `clipboard.c` | Selections: clipboard text to and from the director. |
| `capture.c` | Screenshots for the director. |
| `share.c`, `screencast.c` | Screen sharing: requests, sources, PipeWire. |

## Style

- C17 with GNU extensions, built by meson. Four-space indentation, braces on the
  same line, lines up to 100 columns: `clang-format -i` with the repository's
  `.clang-format` keeps it so.
- `snake_case` everywhere. Structs are named, never typedef'd, as in wlroots.
  Public functions carry their module's prefix (`render_`, `media_`, `scene_`).
- Headers say what a function does and anything surprising about it, in a
  sentence or two. Comments inside functions explain why, not what.
- Allocation goes through `xmalloc`/`xcalloc`/`xstrdup` (`util.h`), which abort
  on exhaustion. Errors a client or the director can cause are reported and
  survived; they never abort.
- Logging uses `wlr_log`.
- No module polls. Work happens in response to an event, a frame, or a timer
  armed for a known deadline; when nothing changes, nothing runs.

## Energy and performance rules

- Settled scenes schedule no frames and arm no timers.
- Every frame repaints only the damage since its buffer was last drawn, and a
  frame that changes no pixels and owes no client a callback is not committed.
- The cursor uses a hardware plane where the output has one, so pointer motion
  over a still scene costs no frame.
- Allocation per frame is bounded and reused; display lists keep their storage.
- Commands reach the GPU early (`glFlush` every millisecond of recording).
  Drawing on the main thread, frames start as late as still meets the vblank;
  with the render thread a frame starts as soon as one fewer than two are in
  flight, so building overlaps drawing, at up to a refresh more latency.
- Motion is sampled for when a frame shows, not when it is built: a frame
  built while others have yet to show samples a refresh after the newest of
  them (never more than a refresh ahead for each), so frames built moments
  apart still show motion a refresh apart. Changes start motion on the same
  clock (`server_time`), so a change between two frames starts from what the
  second shows.
- Screen shares capture only while a consumer streams and the source changed.
- Children the director starts stop with it: a director exiting unmounts its
  world first, so effects clean up.

## Decisions

### Pages that draw the canvas lie on it and move with their frames

The canvas world's paper is an Excalidraw page under the windows that has to show
the canvas where the camera looks, so its drawing stays with the windows as the
canvas moves. Ways tried first:

- **The page laid on the canvas, with pictures between**: laid again once the view
  settled elsewhere, a PNG of each drawing standing in while the camera moved or
  the page was laid again. The drawing drifted from the windows, flashed and
  dropped to the pictures' lower resolution.
- **A screen-fixed page told the camera**, by `useCamera` (where it is headed: a
  fling's coast, a Super+wheel glide and a spring flight report their destination
  as they start), by `followCamera` on the web node (the compositor posting the
  camera into the page each frame) or by a live camera report through the
  director. Each draws the page again in every frame of a pan, about 450 ms of CPU
  and 700 ms of GPU a second at 2256 × 1504, and the drawing trailed the windows
  and the grid by 12–23 px at 400 px/s, two to three frames, since Chromium draws
  on its own 60 Hz clock.

What stands: the page lies on the canvas over the view and a margin, at rest. The
compositor moves it with the canvas as it does a window, so a pan draws nothing in
the page and the drawing cannot drift: a line drawn beside a window kept the same
42–43 px through a pan, a fling and the page being laid again. It is laid again
only when the view nears its edge or the zoom strays from the page's by `rezoom`
(Paper.tsx). Within an eighth, the page never strays the 15% from its raster
scale at which the compositor rasters a page again, a whole redraw that can bring
one frame laid out at the new scale but the old size; a wider ratio lays it again
less often, and a zoom that stops past 15% rasters it once.

A move is where the drawing could jump, since the node would move at once and the
page draw for the new place a frame or two later. So each frame shows where it was
drawn for:

- The node's `frameTag` names the frame it is placed for.
- The page, once it draws for the new place, marks its frames with that number
  (`tagFrames` in the page runtime: two 2 × 2 px cells at its top left).
- The helper reads the cells as it copies a frame, blanks them and hands the
  number on with the frame.
- The compositor remembers where the node was for each of its last four numbers,
  within the canvas so it still pans, and shows each frame there; a frame with a
  number it does not remember shows where the node is. One place is not enough:
  in a fast zoom the world lays the page again as soon as it has drawn, before
  that frame reaches the screen, so the frame shown can be a move behind the node
  for as long as the zoom goes on. Pans never need more than one: counting frames
  that only an older place showed right, fast flings, a steady pan and a fast
  pinch at a 1.3 `rezoom` had none; a fast pinch at an eighth, with the page
  slowed to 150 ms a move, had 68. The 200 ms a page's scale must hold before it
  rasters again is no help here: it decides the page's resolution, not where its
  frames show. A time limit on the wait, tried first, put such frames at the
  newest place once a fast zoom kept the page a move behind for over a second.

Panning with the paper out costs what it does with the paper put away: 77–82 ms of
CPU and 172 ms of GPU a second, against 67–78 and 150.

### Qualcomm Adreno (`freedreno` / `msm`) rendering path

Desktop GPUs (`amdgpu`, `i915`, NVIDIA) are immediate-mode (or hide tiling behind
mature driver paths) and place the pointer on a DRM hardware cursor plane.
Qualcomm Adreno (`freedreno` + `msm_dpu`) behaves differently in three ways:

- **Tile-based GMEM + UBWC compression**: Adreno bins draws into on-chip tile
  memory (GMEM) and resolves pixels and UBWC metadata out to memory when a render
  pass finishes. Calling `glFlush()` mid-pass (`render_submit`) or accessing the
  same UBWC scanout buffer across two shared EGL contexts (`render_thread` plus
  wlroots' main context) forces extra resolves and exposes coherency issues.
- **Newer cross-context sync & partial scanout stack**: cross-context client
  buffer sync (`eglWaitSyncKHR`), 2-deep frame pipelining, `GL_EXT_disjoint_timer_query`,
  and `FB_DAMAGE_CLIPS` on `msm_dpu` can produce stale-frame typing flicker or
  screen blinks if scanout resolves or syncs race.
- **Software cursors on `msm`**: `msm`'s hardware cursor plane can disappear
  at screen edges or return `EBUSY` right after flips, so `msm` locks software
  cursors (overridable via `PROSCENIUM_HARDWARE_CURSOR=1`). Previously, hiding
  the cursor while typing attached a 64×64 transparent `clear_cursor` buffer,
  triggering an extra main-context pass over the scanout buffer and 65×65 cursor
  damage on every frame while typing.

What Proscenium does on `freedreno` / `msm`:

- **Single-context main-thread rendering by default** (`main.c`): skips creating
  `render_thread` when `GL_VENDOR` contains `"freedreno"` unless
  `PROSCENIUM_RENDER_THREAD=1` is explicitly set.
- **Clean pass boundaries & scanout completion** (`render.c`, `display.c`,
  `content.c`, `output.c`): skips mid-pass `render_submit()` `glFlush()`,
  `gpu_timer_create()`, and sliced row-0 `glFinish()` on `freedreno`. Under
  single-thread rendering (`!server->render_thread`, the default on `freedreno`),
  `display_upload()` is deferred to the next frame and image uploads are not
  sliced. `draw_frame()` calls `glFinish()` before `drmModeAtomicCommit` on both
  `render_thread` and `freedreno` (plus `commit_frame()` after software-cursor
  passes) so tiled resolves never race scanout.
- **Software cursor & damage handling on `freedreno` / `msm`** (`output.c`, `input.c`,
  `display.c`, `render.c`): omits `wlr_output_state_set_damage` (`FB_DAMAGE_CLIPS`) on `msm`
  outputs, skips the per-frame software cursor pass in `commit_frame()` unless a software
  cursor is actually visible, uses `wlr_cursor_unset_image()` instead of the 64×64
  `clear_cursor` buffer when all outputs use software cursors, expands non-idle repair regions
  to full-buffer redraws on `freedreno` (overridable via `PROSCENIUM_PARTIAL_DAMAGE=1`) so
  reused UBWC swapchain buffers never expose stale tiles or go uncommitted on callback-only
  ticks, and temporarily disables `GL_SCISSOR_TEST` around full-viewport clears in
  `render_clear()` so Adreno takes the full-buffer fast-clear path without GMEM loads.
- **Explicit client buffer synchronization** (`main.c`, `xdg.c`, `display.c`): advertises
  `wp_linux_drm_syncobj_v1` (overridable via `PROSCENIUM_EXPLICIT_SYNC=0`) when the
  renderer exposes DRM timeline support. `xdg.c` defers commit dispatch with an async
  `wlr_drm_syncobj_timeline_waiter` until the client's acquire point signals and ties
  release signaling to buffer unlock; `display.c` also waits on any unsignaled acquire
  points before binding the scanout framebuffer (CPU wait on `freedreno`, GPU native-fence
  wait elsewhere) and finishes GL work before unlocking buffers so clients such as Chrome
  never sample an older DMA-BUF mid-write or reuse one still being read.
