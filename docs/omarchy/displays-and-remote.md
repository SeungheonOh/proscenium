# Displays & Remote Access

## Multi-Monitor & External Display Workflow

Proscenium supports hotplugging HDMI, DisplayPort, and USB-C monitors with interactive arrangement and persistent per-topology profiles.

### Hotplug Quick Setup

When you connect a new external monitor while using the built-in display, Omarchy automatically displays a compact floating quick-setup bar along the bottom edge with one-click presets:

- **Extend Right** / **Extend Left** / **Extend Above**
- **Mirror**
- **External Only**
- **More…** (opens the full Displays modal)

### Full Display Manager (`Super+Shift+D`)

Press `Super+Shift+D` (or click **Displays** in the Control Center or System Menu) to configure all outputs:

- **Interactive Canvas**: Drag monitor rectangles directly to match your desk layout. Edges snap cleanly near neighboring outputs, and intentional overlap is preserved if you overlap rectangles manually.
- **Modes**: Switch between `Extend`, `Mirror`, `External Only`, and `Built-in Only`.
- **Per-Monitor Settings**:
  - **Resolution & Refresh Rate**: Pick from every mode advertised by the monitor (`Hz`).
  - **Scale**: `1x`, `1.25x`, `1.5x`, `1.75x`, `2x`.
  - **Rotation**: `0°`, `90°`, `180°`, `270°` (pointer coordinates, hit-testing, and window rendering all stay aligned with the rotated output).
  - **Primary / Enable Toggle / Identify**: Click **Identify** to flash output labels across physical screens.
- **Safety Revert**: Risky changes (such as `External Only` or disabling a display) prompt a timed confirmation banner and automatically revert if you don't confirm.

### Saved Topology Profiles

Monitor layouts are saved per connected monitor set in `~/.config/proscenium/displays.json`. When you unplug and later reconnect the same desk monitor setup, Proscenium restores your saved positions, resolutions, scales, and rotations automatically.

---

## Remote Browser Access

Proscenium includes an HTTPS + H.264 remote streaming server built directly into the C compositor—no VNC server or external streaming daemon required.

### Enabling Remote Access

Start Proscenium with `--remote` or set `PROSCENIUM_REMOTE` in `~/.config/proscenium/env`:

```sh
# Listen only on loopback (recommended with Tailscale or SSH port forwarding)
PROSCENIUM_REMOTE=127.0.0.1:8080 build/meson/proscenium --script examples/omarchy.tsx

# Listen on all interfaces with a required access token
PROSCENIUM_REMOTE=0.0.0.0:8080 PROSCENIUM_REMOTE_TOKEN=my-secret \
  build/meson/proscenium --script examples/omarchy.tsx
```

Or pass flags directly on the command line:

```sh
build/meson/proscenium --remote 127.0.0.1:8080 --remote-token my-secret --script examples/omarchy.tsx
```

::: tip Disabling Remote Access
If you use `scripts/run-session` or `scripts/install-session`, loopback remote access defaults to `127.0.0.1:8080`. Set `PROSCENIUM_REMOTE=off` in `~/.config/proscenium/env` to turn the server off completely.
:::

### Connecting from Desktop, Tablet, or Phone

Open `https://<host>:8080` in any modern browser and accept the self-signed certificate prompt (or append `?token=...` / enter the token when prompted):

- **Low-Latency H.264 Encoding**: Uses hardware encoders (`VA-API`, `NVENC`, `V4L2`) where available, falling back smoothly to `libx264`.
- **Full Input**: Mouse clicks, scroll, relative/touch gestures, clipboard paste, and keyboard shortcuts are forwarded to the compositor.
- **Phone Layout**: When connected from a phone-sized viewport, Omarchy adapts with touch-friendly dock and navigation controls, and exposes viewer count and token controls in the Remote top-bar popup.
