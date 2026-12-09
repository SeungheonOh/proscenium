# Troubleshooting & Hardware Notes

## Build Issues

### `wlroots-0.20` not found during `meson setup`

Proscenium targets `wlroots-0.20` specifically. Check whether `pkg-config` can see it:

```sh
pkg-config --modversion wlroots-0.20
```

If you built wlroots 0.20 into `/usr/local` or another prefix, pass `PKG_CONFIG_PATH` when setting up Meson:

```sh
PKG_CONFIG_PATH=/usr/local/lib/pkgconfig:/usr/local/lib/x86_64-linux-gnu/pkgconfig \
  meson setup build/meson
```

### Missing Pango, Cairo, gdk-pixbuf, or PipeWire headers on Debian/Ubuntu

Run `scripts/fetch-deps` to unpack the missing `.deb` development headers into `build/deps/root` without installing anything system-wide, then re-run `meson setup --wipe build/meson`.

### Chromium `<Web>` helper fails to start its sandbox

On Ubuntu 24.04+ and similar AppArmor-restricted kernels, Chromium's SUID/userns sandbox must be installed so `<Web>` pages can render safely:

```sh
sudo scripts/install-web-sandbox
```

## Runtime & Session Issues

### Where are logs written?

- When started via `scripts/run-session`: `~/.local/state/proscenium/run.log` and `journalctl --user -u proscenium-compositor.service`.
- When started via a Display Manager (`scripts/install-session`): check your display manager's session log or `journalctl --user`.
- For verbose compositor diagnostics, launch with `PROSCENIUM_DEBUG=1`.

### Screen sharing doesn't list windows or fails in browsers

1. Ensure you are running on a seat session (or headless disabled `--screen-sharing` was not passed) and `xdg-desktop-portal` + `xdg-desktop-portal-gtk` are installed.
2. Check that `XDG_CURRENT_DESKTOP=proscenium` and `XDG_DESKTOP_PORTAL_DIR` reached the user systemd/D-Bus environment:
   ```sh
   systemctl --user show-environment | grep -E 'WAYLAND_DISPLAY|XDG_CURRENT_DESKTOP|XDG_DESKTOP_PORTAL_DIR'
   ```
3. Restart the portal if needed:
   ```sh
   systemctl --user restart xdg-desktop-portal.service
   ```

### External display not lighting up or layout behaves strangely

1. Press `Super+Shift+D` in Omarchy to open the **Displays** modal and verify the output is detected and enabled.
2. If you previously saved an undesired layout for a monitor combination, inspect or reset `~/.config/proscenium/displays.json`.
3. Look for `output` / `atomic` messages in `PROSCENIUM_DEBUG=1` logs.

## GPU & Qualcomm Adreno (`freedreno` / `msm`) Notes

Proscenium automatically detects Qualcomm Adreno (`freedreno` / `msm`) DRM/Mesa drivers at startup and adjusts two defaults to prevent tearing, cursor offset bugs, and multi-thread EGL timeline glitches:

1. **Main-thread rendering on `freedreno`**: The render thread is disabled automatically on `freedreno` (equivalent to `PROSCENIUM_RENDER_THREAD=0`) so EGL commands and KMS commits stay synchronized on one context. Override with `PROSCENIUM_RENDER_THREAD=1` if benchmarking.
2. **Software cursors on `msm`**: Hardware DRM cursor planes are disabled by default on `msm` (equivalent to `PROSCENIUM_HARDWARE_CURSOR=0`) so rotated/scaled outputs and damage tracking stay pixel-accurate. Override with `PROSCENIUM_HARDWARE_CURSOR=1`.
3. **Renderer backend**: Keep `WLR_RENDERER=gles2` (set automatically by `proscenium-session`).

## Diagnostic Environment Variables

| Variable | Effect |
| --- | --- |
| `PROSCENIUM_DEBUG=1` | Enable `WLR_DEBUG` verbose compositor logging |
| `PROSCENIUM_FRAME_LOG=1` | Log per-frame render cost and frame pacing intervals |
| `PROSCENIUM_CHECK=1` | Pixel-compare partial damage against full redraw on every frame |
| `PROSCENIUM_TRACE_STALLS=MS` | Log main-loop or render-thread turns exceeding `MS` milliseconds |
| `PROSCENIUM_RENDER_THREAD=0 \| 1` | Force main-thread (`0`) or dedicated render-thread (`1`) rendering |
| `PROSCENIUM_HARDWARE_CURSOR=0 \| 1` | Force software (`0`) or DRM hardware (`1`) cursor planes |
| `PROSCENIUM_FLIP_SETTLE=NS` | Override post-pageflip settle delay before next commit |
| `--damage-debug` | CLI flag highlighting damaged regions on screen |
