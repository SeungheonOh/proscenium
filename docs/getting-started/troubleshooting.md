# Troubleshooting & Hardware Notes

Build fixes, log locations, GPU defaults, and compositor diagnostic environment variables.

## Build Issues

### `wlroots-0.20` not found during `meson setup`

Check that `pkg-config` resolves `wlroots-0.20`:

```sh
pkg-config --modversion wlroots-0.20
```

If wlroots 0.20 is installed under `/usr/local` or a custom prefix, set `PKG_CONFIG_PATH`:

```sh
PKG_CONFIG_PATH=/usr/local/lib/pkgconfig:/usr/local/lib/x86_64-linux-gnu/pkgconfig \
  meson setup build/meson
```

### Missing Pango, Cairo, gdk-pixbuf, or PipeWire headers on Debian/Ubuntu

Run `scripts/fetch-deps` to unpack `.deb` headers under `build/deps/root`, then reconfigure Meson:

```sh
scripts/fetch-deps
meson setup --wipe build/meson
```

### Chromium `<Web>` helper fails to start its sandbox

On Ubuntu 24.04+ and other kernels with unprivileged userns restrictions, install the sandbox binary:

```sh
sudo scripts/install-web-sandbox
```

## Runtime Issues

### Log locations

- `scripts/run-session`: `~/.local/state/proscenium/run.log` and `journalctl --user -u proscenium-compositor.service`.
- Display Manager (`scripts/install-session`): display manager logs or `journalctl --user`.
- Verbose logs: run with `PROSCENIUM_DEBUG=1`.

### Screen sharing does not show windows in browsers

1. Verify `xdg-desktop-portal` and `xdg-desktop-portal-gtk` are installed and you did not pass `--no-screen-sharing` (or `--headless` without `--screen-sharing`).
2. Confirm the activation environment received Proscenium's desktop variables:
   ```sh
   systemctl --user show-environment | grep -E 'WAYLAND_DISPLAY|XDG_CURRENT_DESKTOP|XDG_DESKTOP_PORTAL_DIR'
   ```
3. Restart the portal service if needed:
   ```sh
   systemctl --user restart xdg-desktop-portal.service
   ```

### External display does not appear or has an unwanted saved layout

1. Press `Super+Shift+D` in `examples/omarchy.tsx` to check whether the output is detected and enabled.
2. Remove stale topology entries in `~/.config/proscenium/displays.json` to reset to defaults.
3. Inspect DRM/atomic commit output with `PROSCENIUM_DEBUG=1`.

## Qualcomm Adreno (`freedreno` / `msm`)

At startup, Proscenium automatically adjusts two defaults when it detects `freedreno` / `msm` drivers:

- **Main-thread rendering on `freedreno`**: Disables the render thread (`PROSCENIUM_RENDER_THREAD=0` equivalent) so EGL rendering and KMS commits share one thread and timeline. Override with `PROSCENIUM_RENDER_THREAD=1`.
- **Software cursors on `msm`**: Disables hardware DRM cursor planes (`PROSCENIUM_HARDWARE_CURSOR=0` equivalent) so rotated/scaled outputs and damage tracking stay consistent. Override with `PROSCENIUM_HARDWARE_CURSOR=1`.
- Keep `WLR_RENDERER=gles2`.

## Diagnostic Environment Variables

| Variable | Behavior |
| --- | --- |
| `PROSCENIUM_DEBUG=1` | Enable `WLR_DEBUG` compositor logs |
| `PROSCENIUM_FRAME_LOG=1` | Log frame render duration and interval timing |
| `PROSCENIUM_CHECK=1` | Compare every partial-damage frame pixel-for-pixel against full redraw |
| `PROSCENIUM_TRACE_STALLS=MS` | Log main-loop or render-thread turns slower than `MS` ms |
| `PROSCENIUM_RENDER_THREAD=0 \| 1` | Force main-thread (`0`) or dedicated render-thread (`1`) rendering |
| `PROSCENIUM_HARDWARE_CURSOR=0 \| 1` | Force software (`0`) or hardware DRM (`1`) cursor planes |
| `PROSCENIUM_FLIP_SETTLE=NS` | Override post-pageflip settle nanoseconds before commit |
