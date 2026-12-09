# Omarchy Desktop (`examples/omarchy.tsx`)

Proscenium ships with a full implementation of the [Omarchy](https://omarchy.org) desktop environment built as a TypeScript stage, combining Hyprland-style tiling with an infinite canvas, shaders, control center, lock screen, multi-display management, remote browser access, and a Gemini Live voice assistant.

```sh
# Optional: fetch Omarchy wallpapers, mark, fastfetch config, and Nerd Font
scripts/fetch-omarchy --install-fonts

# Run Omarchy
build/meson/proscenium --script examples/omarchy.tsx
```

![Omarchy Desktop tiled workspace running on Proscenium](/images/omarchy-desktop.png)

## Workspaces & the Infinite Canvas

- **Numbered Workspaces (`Super+1..0`)**: Tile windows using dwindle tiling (`Super+L` switches any workspace live between **tiling**, **floating**, and **scrolling strip** layouts without closing windows).
- **The Infinite Canvas (`Super+S`)**: One workspace is a boundless spatial canvas where windows float at arbitrary coordinates, trackpad pinch/pan or `Super+0` zooms over everything, and `Super+Alt+S` sends the focused window to or from the canvas. Draw a selection box on the canvas to gather windows into a workspace, or press `Super+P` to sketch directly on the canvas ground.

![Omarchy infinite canvas workspace](/images/omarchy-canvas.png)

## Desktop Surfaces & Tools

Only one overlay surface is open over the desktop at a time, and `Escape` always closes it cleanly:

- **Top Bar & Popups**: Workspaces, focused window, clock/calendar (`Super+Ctrl+Alt+D`), Agents panel (`Super+Ctrl+X`), Audio (`Super+Ctrl+A`), Bluetooth (`Super+Ctrl+B`), Network (`Super+Ctrl+N`), Power (`Super+Ctrl+P`), and Remote status indicator. Press `Super+Shift+Space` to hide/show the bar.
- **Control Center (`Super+N`)**: Quick settings sidebar for Wi-Fi, Bluetooth, audio, night light, theme, and system actions.
- **App Launcher & Menu**: `Super+Alt+Space` opens the app grid/launcher; `Super+Space` opens the hierarchical Omarchy menu.
- **Displays Modal (`Super+Shift+D`)**: Arrange multiple monitors, switch modes (`Extend`, `Mirror`, `External Only`, `Built-in Only`), change resolution/refresh/scale/rotation, and auto-detect HDMI/DP hotplugs.
- **Voice Assistant (`Super+Shift+V`)**: Speak to Gemini Live to control desktop settings, run shell tasks, display markdown/math/code visual cards, or spawn background agents.
- **Screen Sharing Picker**: Automatically intercepts browser/OBS `xdg-desktop-portal` ScreenCast requests so you can share a single window or output safely.
- **Lock Screen & Idle (`Super+Ctrl+L`)**: PAM password lock (or `OMARCHY_LOCK_PHRASE` for kiosks/demos) with automatic display blanking, media/OSD controls, and an active error boundary isolating shell chrome failures from the lock screen.

## Keybindings Cheat Sheet

Press `Super+K` inside Omarchy at any time for a live searchable list of every shortcut.

### Launching & Navigation

| Shortcut | Action |
| --- | --- |
| `Super+Return` | Open terminal (`foot`, inheriting focused window's directory) |
| `Super+Shift+Return` / `Super+Shift+B` | Open browser |
| `Super+Shift+F` | Open file manager |
| `Super+Space` | Open Omarchy Menu |
| `Super+Alt+Space` | Open Applications Launcher |
| `Super+Ctrl+V` | Clipboard history |
| `Super+Ctrl+E` | Emoji picker |

### Windows

| Shortcut | Action |
| --- | --- |
| `Super+W` / `Super+Q` | Close focused window |
| `Super+Arrows` | Focus window in direction |
| `Super+Shift+Arrows` | Swap or move window toward next workspace |
| `Super+J` | Toggle dwindle split direction |
| `Super+T` | Toggle floating vs. tiled |
| `Super+F` | Fullscreen (or fly to window on canvas) |
| `Super+M` | Minimize window to dock |
| `Super+L` / `Super+Alt+L` | Cycle workspace layout (`tiling`, `floating`, `scrolling`) |
| `Super+R` / `Super+[` / `Super+]` | Scrolling layout column width, consume, expel |

### Workspaces & Canvas

| Shortcut | Action |
| --- | --- |
| `Super+1..9, 0` | Switch to workspace `1..10` |
| `Super+Shift+1..0` | Move focused window to workspace |
| `Super+Tab` / `Super+Shift+Tab` | Next / previous workspace |
| `Super+S` | Toggle infinite canvas workspace |
| `Super+Alt+S` | Send focused window to/from canvas |
| `Super+P` | Toggle drawing paper on the canvas |
| `Super+0` | Zoom canvas to fit everything in view |

### Shell, Displays, Capture & Session

| Shortcut | Action |
| --- | --- |
| `Super+N` | Toggle Control Center |
| `Super+Shift+D` | Open Displays manager |
| `Super+Shift+V` / `Super+Alt+V` | Toggle Voice Assistant (`Super+Shift+M` to mute) |
| `Super+Ctrl+T` | Theme picker |
| `Super+Ctrl+Space` / `Super+Ctrl+W` | Background picker / next background |
| `Super+K` | Searchable keybindings help |
| `Print` / `Shift+Print` | Screenshot region or window / full screen |
| `Alt+Print` | Record screen / stop recording |
| `Super+Print` / `Super+Ctrl+Print` | Color picker / OCR text extraction |
| `Super+Ctrl+L` | Lock session |
| `Super+Escape` | System / power menu |
