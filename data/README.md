# Desktop portal

The [ScreenCast backend](../src/remote/screencast.c) runs inside Proscenium. It owns `org.freedesktop.impl.portal.desktop.proscenium` on the session bus. The GTK backend handles other requests, including file dialogs.

On a physical seat, [setup-desktop-session](../scripts/setup-desktop-session) prepares both files before restarting the portal services.

| File | Purpose | Default user location |
| --- | --- | --- |
| [proscenium.portal](proscenium.portal) | Advertises the ScreenCast backend | `~/.local/share/proscenium/portals/` |
| [proscenium-portals.conf](proscenium-portals.conf) | Selects the backend for each interface | `~/.config/xdg-desktop-portal/` |

The frontend reads descriptors from one directory. The script links the system descriptors into the user directory, adds Proscenium’s descriptor and exports `XDG_DESKTOP_PORTAL_DIR` to D-Bus and systemd. It preserves an existing user configuration.

For system packaging, install the descriptor under `/usr/share/xdg-desktop-portal/portals/` and the configuration one level above it. The lowercase desktop name in `XDG_CURRENT_DESKTOP=proscenium` selects the configuration. User settings take precedence.

See [troubleshooting](../docs/getting-started/troubleshooting.md#missing-screen-picker) if the picker fails to open.
