# Omarchy Stage (`examples/omarchy.tsx`)

An implementation of the [Omarchy](https://omarchy.org) desktop built as a Proscenium stage: dwindle tiling, live layout switching, an infinite canvas workspace, top bar, dock, control center, lock screen, display manager, remote viewer, and Gemini Live voice assistant.

```sh
scripts/fetch-omarchy --install-fonts   # optional: wallpapers, mark, fastfetch config, Nerd Font
build/meson/proscenium --script examples/omarchy.tsx
```

![Omarchy desktop stage with tiled windows running on Proscenium](/images/omarchy-desktop.png)

## Workspaces and Canvas

- **Numbered workspaces (`Super+1..0`)**: Tile windows with dwindle BSP by default. Press `Super+L` to cycle the workspace live between **tiling**, **floating**, and **scrolling strip** without restarting windows.
- **Infinite canvas (`Super+S`)**: Pan and zoom across freely placed windows (`Super+0` fits everything in view). `Super+Alt+S` moves the focused window between the current workspace and the canvas. Draw a selection box on the canvas to group windows into a workspace, or press `Super+P` to draw on the canvas ground.

![Omarchy infinite canvas workspace](/images/omarchy-canvas.png)

## Surfaces

Only one overlay surface is open over the desktop at a time; `Escape` closes it.

- **Top bar and popups**: Workspaces, clock/calendar (`Super+Ctrl+Alt+D`), Agents (`Super+Ctrl+X`), Audio (`Super+Ctrl+A`), Bluetooth (`Super+Ctrl+B`), Network (`Super+Ctrl+N`), Power (`Super+Ctrl+P`), and Remote status. Toggle the bar with `Super+Shift+Space`.
- **Control Center (`Super+N`)**: Quick toggles for network, Bluetooth, audio, night light, theme, and system actions.
- **Launchers**: App grid (`Super+Alt+Space`), Omarchy menu (`Super+Space`), clipboard history (`Super+Ctrl+V`), emoji picker (`Super+Ctrl+E`).
- **Displays (`Super+Shift+D`)**: Multi-monitor arrangement, mode/scale/rotation, and hotplug bar.
- **Voice Assistant (`Super+Shift+V`)**: Gemini Live voice/vision overlay with inline tools and cards.
- **Screen Sharing**: Interactive picker triggered by `xdg-desktop-portal` ScreenCast requests.
- **Lock and Idle (`Super+Ctrl+L`)**: PAM authentication (or `OMARCHY_LOCK_PHRASE`), automatic display blanking, OSD support while locked, and an error boundary isolating shell panels from the lock screen.

## Keybindings

Press `Super+K` inside Omarchy for a searchable list of all active bindings.

### Launch

| Shortcut | Action |
| --- | --- |
| `Super+Return` | Terminal (`foot`, inheriting focused window directory) |
| `Super+Shift+Return` / `Super+Shift+B` | Browser |
| `Super+Shift+F` | File manager |
| `Super+Space` | Omarchy menu |
| `Super+Alt+Space` | Applications launcher |
| `Super+Ctrl+V` | Clipboard history |
| `Super+Ctrl+E` | Emoji picker |

### Windows

| Shortcut | Action |
| --- | --- |
| `Super+W` / `Super+Q` | Close focused window |
| `Super+Arrows` | Focus neighbor window |
| `Super+Shift+Arrows` | Swap or move window toward next workspace |
| `Super+J` | Toggle dwindle split direction |
| `Super+T` | Toggle floating vs. tiled |
| `Super+F` | Fullscreen (or fly camera to window on canvas) |
| `Super+M` | Minimize window to dock |
| `Super+L` / `Super+Alt+L` | Cycle workspace layout (`tiling`, `floating`, `scrolling`) |
| `Super+R` / `Super+[` / `Super+]` | Scrolling strip column width, consume, expel |

### Workspaces and Canvas

| Shortcut | Action |
| --- | --- |
| `Super+1..9, 0` | Switch to workspace `1..10` |
| `Super+Shift+1..0` | Move focused window to workspace |
| `Super+Tab` / `Super+Shift+Tab` | Next / previous workspace |
| `Super+S` | Toggle infinite canvas workspace |
| `Super+Alt+S` | Send focused window to/from canvas |
| `Super+P` | Toggle canvas drawing paper |
| `Super+0` | Fit everything on canvas in view |

### Shell, Displays, Capture, and Session

| Shortcut | Action |
| --- | --- |
| `Super+N` | Toggle Control Center |
| `Super+Shift+D` | Open Displays modal |
| `Super+Shift+V` / `Super+Alt+V` | Toggle Voice Assistant (`Super+Shift+M` mute) |
| `Super+Ctrl+T` | Theme picker |
| `Super+Ctrl+Space` / `Super+Ctrl+W` | Background picker / next background |
| `Super+K` | Keybindings search |
| `Print` / `Shift+Print` | Capture region or window / full screen |
| `Alt+Print` | Start / stop screen recording |
| `Super+Print` / `Super+Ctrl+Print` | Color picker / OCR capture |
| `Super+Ctrl+L` | Lock screen |
| `Super+Escape` | System / power menu |
