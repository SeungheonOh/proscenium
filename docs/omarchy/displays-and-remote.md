# Displays and Remote Access

Multi-monitor arrangement, hotplug presets, persistent display profiles, and built-in HTTPS H.264 remote desktop access.

## External Displays and Hotplug

Connecting an HDMI, DisplayPort, or USB-C monitor while using the built-in display opens a bottom quick-setup bar:

- **Extend Right** / **Extend Left** / **Extend Above**
- **Mirror**
- **External Only**
- **More…** (opens the Displays modal)

### Display Manager (`Super+Shift+D`)

Press `Super+Shift+D` (or open **Displays** from the Control Center or System Menu) to configure monitors:

- **Arrangement canvas**: Drag output rectangles to position monitors. Edges snap when close; overlapping outputs remain valid if arranged intentionally.
- **Modes**: `Extend`, `Mirror`, `External Only`, `Built-in Only`.
- **Per-output settings**: Resolution and refresh rate (`Hz`), scale (`1x`–`2x`), rotation (`0°`, `90°`, `180°`, `270°`), primary output selection, enable toggle, and **Identify** overlay badges.
- **Timed revert**: Changes that disable outputs (`External Only`, `Built-in Only`, disabling a display) prompt a confirmation countdown and revert automatically if unconfirmed.

### Topology Profiles

Layouts persist per set of connected monitors in `~/.config/proscenium/displays.json`. Reconnecting a previously configured set restores positions, modes, scales, and rotations automatically.

---

## Remote Browser Access

The compositor serves an HTTPS H.264 stream with interactive input directly from C.

### Start with `--remote`

```sh
# Loopback only (pair with SSH port forwarding or Tailscale)
PROSCENIUM_REMOTE=127.0.0.1:8080 build/meson/proscenium --script examples/omarchy.tsx

# Network interface with required access token
build/meson/proscenium --remote 0.0.0.0:8080 --remote-token replace-with-a-secret \
  --script examples/omarchy.tsx
```

`scripts/run-session` and `scripts/install-session` default `PROSCENIUM_REMOTE` to `127.0.0.1:8080`. Set `PROSCENIUM_REMOTE=off` in `~/.config/proscenium/env` to disable it.

### Browser Client

Open `https://<host>:8080` (accepting the self-signed certificate, and appending `?token=...` or entering the token when enabled):

- **Encoding**: Uses `VA-API`, `NVENC`, or `V4L2` hardware H.264 encoding where available, falling back to `libx264`.
- **Input**: Forwards pointer, scroll, multi-touch gestures, clipboard paste, and keyboard chords.
- **Phone viewport**: Switches to a touch dock and mobile navigation chrome, with connected viewer status and token controls in the Remote top-bar popup.
