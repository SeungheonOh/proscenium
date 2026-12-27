# Displays and remote access

Press `Super+Shift+D` to open **Displays**. Use **Identify** to match each numbered rectangle to a monitor.

## Arrange monitors

1. Choose **Extend** and drag the rectangles to match your desk. Nearby edges snap together. Choose **Mirror** to show the same desktop on both screens.
2. Select a screen to set its resolution, refresh rate, scale or rotation. Choose **Set Primary** to move the bar there.
3. When **Keep display changes?** appears, choose **Keep** within 12 seconds. To undo the change, choose **Revert** or let the countdown expire.

For a new monitor, Omarchy initially extends to the right. The quick setup bar lets you change the layout or open **Configure…**. Its presets take effect immediately. Use **Displays** for a timed confirmation before switching to **External Only** or **Built-in Only**.

Omarchy saves layouts in `~/.config/proscenium/displays.json`. Reconnecting the same set of monitors restores the saved layout. Changing ports can give a monitor a different identity.

## Share with an app

When an app requests a screencast, select a window, display or region from the available choices. Press `Return` to share or `Escape` to cancel. Click the sharing indicator in the bar to stop all active shares.

If the picker never appears, check the [desktop portal setup](../getting-started/running.md).

## Browser access

The browser viewer can **control the desktop**. For a local test, bind it to loopback and set a token if others share the machine. Open `http://127.0.0.1:8080` in a browser with H.264 WebCodecs support.

```sh
build/meson/proscenium --remote 127.0.0.1:8080 \
  --script examples/omarchy.tsx
```

From another machine, forward the port over SSH. Replace `user@desktop` with your SSH destination, then open the same local URL.

```sh
ssh -N -L 8080:127.0.0.1:8080 user@desktop
```

For a direct network connection, set `PROSCENIUM_REMOTE_TOKEN` before starting the compositor and use HTTPS. The browser prompts for the token. The server generates a self-signed certificate by default. See [remote viewer settings](../guide/web-and-remote.md#control-a-session-from-a-browser).

## Launcher defaults

| How you start Omarchy | Viewer default |
| --- | --- |
| `proscenium --script …` | Off |
| Installed `proscenium-session` | `127.0.0.1:8080` |
| `scripts/run-session` | `8080` on **all interfaces** |

A bare port accepts connections on every interface. **No token is required by default.** For the login session, put `PROSCENIUM_REMOTE=off` in `~/.config/proscenium/env` to disable the viewer. For the TTY script, set it on the command itself.

```sh
PROSCENIUM_REMOTE=off scripts/run-session examples/omarchy.tsx
```

The **Remote** panel shows who is watching and who has control. It reads addresses from `--remote`, so an environment-only listener may be absent from the panel.
