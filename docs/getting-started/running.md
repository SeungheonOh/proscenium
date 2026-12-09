# Running Proscenium

Proscenium runs nested inside an existing Wayland/X11 session, directly on a TTY via a systemd user unit, from a Display Manager (GDM / SDDM / greetd), or headless.

## Nested in an Existing Session

```sh
build/meson/proscenium --script examples/deck.tsx
# or:
build/meson/proscenium --script examples/omarchy.tsx
```

The compositor opens a host window, launches the director (`node sdk/bin/proscenium.mjs`), and prints `WAYLAND_DISPLAY=...` and `PROSCENIUM_SOCKET=...`. Start apps inside the nested session using that display socket:

```sh
WAYLAND_DISPLAY=wayland-1 foot
```

## Display Manager Session (GDM / SDDM / greetd)

Install a portable Wayland session entry (`proscenium-session` and `/usr/share/wayland-sessions/proscenium.desktop`):

```sh
sudo scripts/install-session --stage examples/omarchy.tsx
```

Run `scripts/install-session --help` for `--name`, `--prefix`, and `--uninstall`.

The generated launcher sources `~/.config/proscenium/env` (`$XDG_CONFIG_HOME/proscenium/env`) on startup when readable:

```sh
# ~/.config/proscenium/env
PROSCENIUM_STAGE=/path/to/proscenium/examples/omarchy.tsx
PROSCENIUM_REMOTE=127.0.0.1:8080
PROSCENIUM_REMOTE_TOKEN=replace-with-a-secret
WLR_RENDERER=gles2
OMARCHY_THEME=tokyo-night
```

> **Security**: `proscenium-session` defaults `PROSCENIUM_REMOTE` to loopback (`127.0.0.1:8080`, for local access, SSH tunnels, or Tailscale). If you bind to `0.0.0.0:8080` or another reachable address, always set `PROSCENIUM_REMOTE_TOKEN`. Set `PROSCENIUM_REMOTE=off` to disable remote access.

## TTY / systemd User Unit

From a free TTY where no other compositor owns the DRM seat:

```sh
scripts/run-session examples/omarchy.tsx
```

This starts `proscenium-compositor.service` via `systemd-run --user` with `WLR_BACKENDS=drm,libinput` and `--remote` on port `8080` (override with `PROSCENIUM_REMOTE=off` or `[ADDRESS:]PORT`). Logs append to `${XDG_STATE_HOME:-$HOME/.local/state}/proscenium/run.log`.

Inspect or stop the service from another TTY or SSH session:

```sh
journalctl --user -u proscenium-compositor.service -f
tail -f ~/.local/state/proscenium/run.log
systemctl --user stop proscenium-compositor.service
```

## Portals and Screen Sharing

When owning a physical seat (not nested or headless), Proscenium executes `scripts/setup-desktop-session` after binding its socket. It exports `WAYLAND_DISPLAY`, `DISPLAY`, `XDG_CURRENT_DESKTOP=proscenium`, `XDG_SESSION_TYPE=wayland`, and `XDG_DESKTOP_PORTAL_DIR` to `dbus-update-activation-environment --systemd`, finalizes UWSM if active, routes `ScreenCast` requests to Proscenium's built-in portal (showing the active stage's share picker), and falls back to `xdg-desktop-portal-gtk` for file choosers and standard dialogs.

## Headless Mode

```sh
build/meson/proscenium --headless --size 1280x720 --outputs 2 --script examples/omarchy.tsx
```

Headless outputs expose `wlr-virtual-pointer-unstable-v1` and `zwp-virtual-keyboard-v1` for scripted runs with `build/meson/proscenium-drive` (`tests/headless.sh`).

## CLI Flags

| Flag | Description |
| --- | --- |
| `-s`, `--script STAGE.tsx` | Stage file loaded by `node sdk/bin/proscenium.mjs` |
| `--socket PATH` | Override Wayland socket name or path |
| `--headless` | Use headless backend with virtual pointer and keyboard |
| `--size WxH` | Output size in headless mode (default `1280x720`) |
| `--outputs N` | Number of outputs in headless mode (`1`–`8`, default `1`) |
| `--no-xwayland` | Disable Xwayland |
| `--screen-sharing` / `--no-screen-sharing` | Enable or disable PipeWire ScreenCast portal (on by default except headless) |
| `--damage-debug` | Tint damaged regions repainted each frame |
| `--run-for SECONDS` | Exit automatically after `SECONDS` |
| `--once` | Disable hot-reload file watching in the director |
| `--dev` | Use React development build and DevTools support |
| `--remote [ADDRESS:]PORT` | Serve HTTPS H.264 remote desktop viewer (or `PROSCENIUM_REMOTE`) |
| `--remote-token TOKEN` | Require authentication token for `--remote` (or `PROSCENIUM_REMOTE_TOKEN`) |
