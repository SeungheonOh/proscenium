# Run Proscenium

A **stage** is a TSX file that describes your desktop. Start one in a window to try it without leaving your Wayland or X11 session.

## Inside your desktop

From the root of a [source build](./installation.md#build-from-source), run Hypr.

```sh
build/meson/proscenium --script examples/hypr.tsx
```

For the default Omarchy package, use the installed paths instead.

```sh
cd ~/.local/share/proscenium
~/.local/bin/proscenium --script examples/hypr.tsx
```

Focus the new window and press `Super+Return` twice. Hypr tiles two terminals. It uses `foot` by default. Set `TERMINAL` before launch to use another terminal.

If your host desktop takes the shortcut, find `WAYLAND_DISPLAY` in the startup log. In a second host terminal, run the following with the printed display name.

```sh
WAYLAND_DISPLAY=wayland-1 foot
```

Stop the nested compositor with `Ctrl+C` in its original terminal. Closing the compositor ends the clients inside it. To change a layout while they run, [edit the stage](./quickstart.md).

## Example stages

<StageGallery v-slot="{ stage }">

<div v-show="stage === 'hypr'">

[hypr.tsx ↗](https://github.com/SeungheonOh/proscenium/blob/master/examples/hypr.tsx) Open three terminals and press `Super+T` to change the split.

</div>

<div v-show="stage === 'niri'">

[niri.tsx ↗](https://github.com/SeungheonOh/proscenium/blob/master/examples/niri.tsx) Open columns with `Super+T`. Press `Super+O` for the overview.

</div>

<div v-show="stage === 'deck'">

[deck.tsx ↗](https://github.com/SeungheonOh/proscenium/blob/master/examples/deck.tsx) Hold `Super` and tap `Tab`. Release `Super` to pick a window.

</div>

<div v-show="stage === 'canvas'">

[canvas.tsx ↗](https://github.com/SeungheonOh/proscenium/blob/master/examples/canvas.tsx) Drag the background to pan. Use `Super+wheel` to zoom.

</div>

<div v-show="stage === 'omarchy'">

[omarchy.tsx ↗](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy.tsx) Switch between workspaces and the canvas with `Super+S`.

</div>

</StageGallery>

Browse [all examples](https://github.com/SeungheonOh/proscenium/tree/master/examples), including Shelf, Cube, Meta and Herdr.

## Login screen

The Omarchy installer registers **Proscenium (Omarchy)** unless you pass `--no-session`. To register a source build, run this once and keep the checkout in place.

```sh
sudo scripts/install-session --stage examples/omarchy.tsx
```

The launcher reads `~/.config/proscenium/env` as shell code. It enables a [browser viewer](../omarchy/displays-and-remote.md#browser-access) on `127.0.0.1:8080` by default. To turn it off and load your own stage, put these lines in that file.

```sh
PROSCENIUM_REMOTE=off
PROSCENIUM_STAGE="$HOME/hello.tsx"
```

Remove the login entry with `sudo scripts/install-session --uninstall`.

## From a TTY

On a free seat with a systemd user session, run the following from the checkout. **Keep the explicit `off`** unless you want a remote viewer. Without it, `run-session` defaults to port 8080 on all interfaces.

```sh
PROSCENIUM_REMOTE=off scripts/run-session examples/omarchy.tsx
```

Follow `~/.local/state/proscenium/run.log`. To exit from another TTY, run `systemctl --user stop proscenium-compositor.service`.

## Screen sharing

On a physical seat, [the session script](https://github.com/SeungheonOh/proscenium/blob/master/scripts/setup-desktop-session) configures the desktop portal and restarts it. Proscenium handles ScreenCast requests and GTK handles file dialogs. Nested and headless launches skip that setup.

## Headless runs

Start two virtual outputs for five seconds. For input and screenshots, see [testing a stage](../guide/architecture.md#test-a-change).

```sh
build/meson/proscenium --headless --size 1280x720 --outputs 2 \
  --no-xwayland --run-for 5 --script examples/hypr.tsx
```

## Command-line options

| Flag | Effect |
| --- | --- |
| `-s`, `--script FILE` | Start a stage with the Node.js director. |
| `--socket PATH` | Choose the director socket (`PROSCENIUM_SOCKET`). Wayland gets a separate socket. |
| `--once` | Stop watching for stage edits. |
| `--dev` | Enable React development mode and DevTools support. |
| `--headless` | Create virtual outputs with scripted pointer and keyboard input. |
| `--size WxH`, `--outputs N` | Set headless size and count. Defaults to one 1280×720 output, up to eight. |
| `--run-for SECONDS` | Exit after a time limit. |
| `--no-xwayland` | Disable X11 clients. |
| `--screen-sharing`, `--no-screen-sharing` | Toggle the ScreenCast backend. Defaults to off when headless, on otherwise. |
| `--damage-debug` | Tint repainted regions. |
| `--remote [ADDRESS:]PORT` | Start the browser viewer. A bare port binds all interfaces. |
| `--remote-token TOKEN` | Require a token. Use `PROSCENIUM_REMOTE_TOKEN` to keep it out of process arguments. |
