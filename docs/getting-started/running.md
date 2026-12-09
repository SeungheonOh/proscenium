# Running Proscenium

Proscenium can run **nested** inside an existing desktop window, on a **bare TTY**, as a **Display Manager login session** (GDM / SDDM / greetd), or **headless** for testing and automation.

## 1. Try It Nested (Safest First Run)

Inside your current Wayland or X11 desktop session, run the compositor with a stage file:

```sh
build/meson/proscenium --script examples/deck.tsx
# or:
build/meson/proscenium --script examples/omarchy.tsx
```

Proscenium opens a host window, starts its Node director (`node sdk/bin/proscenium.mjs`), renders the stage, and binds a new Wayland display socket (`WAYLAND_DISPLAY`). Close the host window (or press `Super+Escape` inside Omarchy → Power) to exit.

To launch an application inside a nested session from another terminal, check the startup log line for `WAYLAND_DISPLAY=wayland-N`:

```sh
WAYLAND_DISPLAY=wayland-1 foot
```

## 2. Install as a Login Session (GDM / SDDM / greetd)

To select **Proscenium (Omarchy)** directly from your display manager login screen, use `scripts/install-session`:

```sh
sudo scripts/install-session --stage examples/omarchy.tsx
```

This installs:
- `/usr/local/bin/proscenium-session` — wrapper script that loads your environment overrides and executes the compositor.
- `/usr/share/wayland-sessions/proscenium.desktop` — standard Wayland session entry for display managers.

Run `scripts/install-session --help` for custom `--name`, `--prefix`, or `--uninstall` options.

### Per-User Session Environment (`~/.config/proscenium/env`)

`proscenium-session` automatically sources `${XDG_CONFIG_HOME:-$HOME/.config}/proscenium/env` if present, so you can customize options without reinstalling:

```sh
```sh
# ~/.config/proscenium/env
PROSCENIUM_STAGE=/path/to/proscenium/examples/omarchy.tsx
PROSCENIUM_REMOTE=127.0.0.1:8080
PROSCENIUM_REMOTE_TOKEN=your-secret-token
WLR_RENDERER=gles2

# Optional Omarchy overrides
OMARCHY_THEME=tokyo-night
# GEMINI_API_KEY=...
```

::: warning Security Note on `PROSCENIUM_REMOTE`
By default `proscenium-session` sets `PROSCENIUM_REMOTE=127.0.0.1:8080` (loopback only, reachable via SSH tunnel or Tailscale). If you bind to `0.0.0.0:8080` on a LAN, also set `PROSCENIUM_REMOTE_TOKEN`—anyone who reaches the port can control the desktop. Set `PROSCENIUM_REMOTE=off` to disable the web server entirely.
:::

## 3. Run from a TTY / systemd User Unit

From a Linux virtual console (TTY) with no other compositor owning the DRM seat:

```sh
scripts/run-session examples/omarchy.tsx
```

`scripts/run-session`:
- Launches `build/meson/proscenium` as a `systemd-run --user` unit (`proscenium-compositor.service`).
- Sets `WLR_BACKENDS=drm,libinput` and enables `--remote` on port `8080` unless `PROSCENIUM_REMOTE` is overridden (`PROSCENIUM_REMOTE=off` disables it).
- Appends logs to `${XDG_STATE_HOME:-$HOME/.local/state}/proscenium/run.log`.

Stop or inspect the service from another TTY or SSH session:

```sh
journalctl --user -u proscenium-compositor.service -f
tail -f ~/.local/state/proscenium/run.log
systemctl --user stop proscenium-compositor.service
```

## 4. Portals & Screen Sharing

When Proscenium owns a physical seat (not nested or headless), it automatically runs `scripts/setup-desktop-session` after binding its Wayland socket:
- Exports `WAYLAND_DISPLAY`, `DISPLAY`, `XDG_CURRENT_DESKTOP=proscenium`, `XDG_SESSION_TYPE=wayland`, and `XDG_DESKTOP_PORTAL_DIR` to `dbus-update-activation-environment --systemd` (and calls `uwsm finalize` if launched under UWSM).
- Routes `ScreenCast` requests to Proscenium's built-in portal and routes standard GTK dialogs/file choosers to `xdg-desktop-portal-gtk`.

When an application requests screen sharing (for example in Chromium or OBS), Proscenium opens the stage's interactive Share picker instead of silently capturing the whole screen.

## 5. Headless Mode

Proscenium can run without a display server or DRM hardware, exposing virtual pointer/keyboard protocols for scripted tests and benchmarks:

```sh
build/meson/proscenium --headless --size 1280x720 --outputs 2 --script examples/omarchy.tsx
```

## CLI Flags Reference

| Flag | Description |
| --- | --- |
| `-s`, `--script STAGE.tsx` | Stage file to load via the director (`node sdk/bin/proscenium.mjs`) |
| `--socket PATH` | Override Wayland socket name/path |
| `--headless` | Run with headless backend + virtual input devices |
| `--size WxH` | Output resolution in headless mode (default `1280x720`) |
| `--outputs N` | Number of virtual outputs in headless mode (`1`–`8`, default `1`) |
| `--no-xwayland` | Disable Xwayland support |
| `--screen-sharing` / `--no-screen-sharing` | Enable/disable PipeWire screen sharing portal (on by default except headless) |
| `--damage-debug` | Highlight damaged regions rendered each frame |
| `--run-for SECONDS` | Exit automatically after `SECONDS` |
| `--once` | Disable TSX hot-reload file watching |
| `--dev` | Run director with React development build & DevTools |
| `--remote [ADDRESS:]PORT` | Start HTTPS H.264 remote viewer server (or use `PROSCENIUM_REMOTE`) |
| `--remote-token TOKEN` | Require viewer token for `--remote` (or use `PROSCENIUM_REMOTE_TOKEN`) |
