# Architecture, Rendering & Testing

## Process Model

```text
  Compositor Process (C on wlroots 0.20 + GLES2)
  ├── Main thread: Wayland event loop, wlroots state, scene graph,
  │                animations, input routing, display list, remote stream
  ├── Media worker thread (eventfd): Pango text rasters & image decode
  └── Screencast thread (eventfd): D-Bus ScreenCast portal & PipeWire
         ▲
         │ NDJSON over $XDG_RUNTIME_DIR/proscenium-<pid>.sock (0600)
         ▼
  Director Process (Node.js)
  ├── esbuild + inotify hot reload
  ├── React reconciler + Yoga layout -> Store
  └── Stage module (stage.tsx) + React DOM page bundles
         ▲
         │ Commands + dma-buf frames
         ▼
  Web Helper Process (Chromium via CEF, on demand)
```

The compositor owns mechanism; the director owns policy. Nothing on the compositor's main loop blocks on disk, network, child processes, or JavaScript. See [Protocol v3](/protocol/overview) for wire framing, messages, and scene ops.

## Rendering and Damage Tracking

- **Display lists & culling**: Each frame flattens the scene per output, compares item signatures against wlroots' damage ring, merges adjacent repair rectangles, and skips obscured items under opaque quads.
- **Shader-first drawing**: Signed-distance shapes, gradients, borders, and dual Kawase backdrop blur evaluate in node space so geometry stays crisp at any zoom or rotation.
- **Offscreen target pooling**: Effect render targets reuse pooled buffers (2 s idle decay, up to 48 MB for 5 minutes across alternating desktop transitions) so transitions avoid repeated allocation stalls.
- **Asynchronous media uploads**: Large shared-memory window buffers (512×512+) and large decoded images (> 2 MiB) upload in bounded slices between frames so single large uploads do not drop vblanks.
- **Diagnostic dump (`SIGUSR1`)**: Run `pkill -USR1 -x proscenium` while running to log full per-output frame/flip/cursor diagnostics and force a full repaint.

## Energy & Idle Behavior

- When animations settle and clients stop committing, zero compositor frames, timers, or director wakeups run.
- Hardware cursor planes move without drawing frames (software cursors are forced on `msm` drivers where DRM planes misbehave).
- Off-screen `<Web>` pages pause painting and suspend the CEF helper (`SIGSTOP`); unused textures release automatically.
- esbuild stops its background service 1 second after compilation finishes; `inotify` wakes the director only when stage files change.

## Current Limitations

- Group `opacity` multiplies per child unless the group carries an `effectShader` (which renders offscreen as a layer). Clipping is axis-aligned on screen.
- Effects clip contained subtrees to box + `extent`, and pointer hit-testing ignores shader UV warps.
- A node supports one `filterShader` at a time.
- Clicking compositor-drawn UI does not dismiss an active Wayland client's popup grab; clicking another client window does.
- Animating `<Text>` color re-rasterizes glyphs each animated frame.

## Testing and Frame Verification

```sh
meson test -C build/meson                             # render, media worker, screencast portal
(cd sdk && npm test)                                  # reconciler, layout, normalization, UI tests
tests/headless.sh examples/hypr.tsx tests/hypr.drive  # scripted virtual input + damage check
```

Diagnostic environment variables (all disabled with zero cost by default):

| Variable | Behavior |
| --- | --- |
| `PROSCENIUM_CHECK=1` (`async`) | Pixel-compare partial-damage output against full redraw (`PROSCENIUM_CHECK_DUMP=DIR` writes PPM diffs) |
| `PROSCENIUM_FRAME_LOG=1` | Log per-frame render time and vblank interval |
| `PROSCENIUM_TRACE_ANIM=1` | Trace input → director → commit → client → frame timestamps and target pool activity |
| `PROSCENIUM_TRACE_STALLS=MS` | Sample stacks (`addr2line`) whenever main loop or render thread exceeds `MS` ms |
| `PROSCENIUM_TRACE_DIRECTOR=MS` | Log slow director layout/commit turns exceeding `MS` ms |
