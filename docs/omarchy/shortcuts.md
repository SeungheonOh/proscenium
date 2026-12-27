# Omarchy shortcuts

Press `Super+K` to search by key or action. `Return` runs the selected action where available. `Escape` closes the active panel or clears its search.

## Open apps

| Action | Shortcut |
| --- | --- |
| Search apps and menu commands | `Super+Space` |
| Browse the app grid | `Super+Alt+Space` |
| Open a terminal | `Super+Return` |
| Open a browser | `Super+Shift+B` or `Super+Shift+Return` |
| Open the file manager | `Super+Shift+F` |
| Start the default agent | `Super+Shift+Ctrl+A` |
| Browse clipboard history | `Super+Ctrl+V` |
| Pick an emoji | `Super+Ctrl+E` |
| Copy, paste, cut or select all | `Super+C`, `Super+V`, `Super+X` or `Super+A` |

The clipboard keeps the last 100 entries across restarts. `Return` pastes, `Shift+Return` copies, and `Alt+Return` opens a link or path. `Delete` removes one entry. `Shift+Delete` asks before clearing the history.

[App-specific shortcuts](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/Apps.tsx) require their apps or Omarchy launchers.

## Windows

| Action | Shortcut |
| --- | --- |
| Focus a neighbor | `Super+Arrow` |
| Swap with a neighbor or move past the workspace edge | `Super+Shift+Arrow` |
| Cycle through windows | `Alt+Tab`, add `Shift` to reverse |
| Move or resize | `Super` + left or right drag |
| Shrink or grow | `Super+-` or `Super+=` |
| Save or restore width for this app and workspace | `Super+Alt+Home` or `Super+Home` |
| Float or tile | `Super+T` |
| Pin above all workspaces | `Super+O` |
| Toggle transparency | `Super+Backspace` |
| Minimize to the dock | `Super+M` |
| Fullscreen | `Super+F` |
| Request fullscreen inside the tile | `Super+Ctrl+F` |
| Use the full width | `Super+Alt+F` |
| Close the focused window | `Super+W` or `Super+Q` |
| Close all windows | `Ctrl+Alt+Delete` |

While resizing with `-` or `=`, add `Shift` for height, `Alt` for smaller steps or `Ctrl` for larger ones. Click a minimized window in the dock to restore it on the current workspace. Turning the dock off also disables minimization.

## Workspaces

| Action | Shortcut |
| --- | --- |
| Go to workspace 1–10 | `Super+1` through `Super+0` |
| Send a window and follow it | `Super+Shift+number` |
| Send a window and stay here | `Super+Shift+Alt+number` |
| Cycle through active and occupied workspaces | `Super+Tab` or `Super` + scroll |
| Cycle backward | `Super+Shift+Tab` |
| Return to the previous workspace | `Super+Ctrl+Tab` |
| Change layout | `Super+L`, add `Alt` to reverse |
| Toggle the split direction in tiling mode | `Super+J` |
| Cycle column width in scrolling mode | `Super+R` |
| Bring a window into the column or split one off | `Super+[` or `Super+]` |

Swipe sideways with three fingers to visit adjacent numbered workspaces, including empty ones. Use four fingers to take the window with you. Swipe down with three fingers for the menu or four for fullscreen.

## Canvas

| Action | Shortcut |
| --- | --- |
| Switch between the canvas and the last workspace | `Super+S` |
| Send the focused window across | `Super+Alt+S` |
| Pan | Drag the background or swipe with three fingers |
| Zoom | Pinch or `Super` + scroll |
| Fit all windows and drawings | `Super+0` |
| Frame the focused window | `Super+F` |
| Focus or move in one direction | `Super+Arrow` or `Super+Shift+Arrow` |
| Select a region | `Super` + drag from the background |
| Draw or put the drawing tools away | `Super+P` |

**Copy** saves the selection as an image. **Send to Claude** starts Claude Code with that image and asks it to follow instructions in the picture. Select at least two windows to [group them in a new workspace](./overview.md#workspaces-and-canvas).

## Desktop panels

| Action | Shortcut |
| --- | --- |
| Control center | `Super+N` |
| Audio or Bluetooth | `Super+Ctrl+A` or `Super+Ctrl+B` |
| Network or power | `Super+Ctrl+N` or `Super+Ctrl+P` |
| Calendar | `Super+Ctrl+Alt+D` |
| Agents | `Super+Ctrl+X` |
| [Displays](./displays-and-remote.md) | `Super+Shift+D` |
| [Voice assistant](./voice.md) | `Super+Shift+V` or `Super+Alt+V` |
| Themes | `Super+Ctrl+T` |
| Pick or cycle backgrounds | `Super+Ctrl+Space` or `Super+Ctrl+W` |
| Show or hide the bar | `Super+Shift+Space` |
| Toggle Stay Awake | `Super+Ctrl+I` |
| Lock | `Super+Ctrl+L` |
| System menu, including logout and shutdown | `Super+Escape` |

`Tab` and `Shift+Tab` move between bar panels. In the dock, middle-click an app for a new window or right-click to pin or remove it.

<details>
<summary>Media keys</summary>

Volume, brightness and playback keys also work while locked.

| Action | Shortcut |
| --- | --- |
| Change volume or brightness by one step | `Alt` + volume or brightness key |
| Jump to minimum or maximum brightness | `Shift` + brightness key |
| Adjust keyboard backlight | `Ctrl` + brightness key |
| Next or previous track | `Alt+Play` or `Alt+Shift+Play` |

</details>

## Notifications

| Action | Shortcut |
| --- | --- |
| Activate the newest notification | `Super+Comma` |
| Dismiss the newest | `Super+Alt+Comma` |
| Dismiss all | `Super+Shift+Comma` |
| Toggle keyboard control | `Super+Ctrl+Comma` |
| Show recent notifications again | `Super+Shift+Alt+Comma` |
| Toggle Do Not Disturb | `Super+Ctrl+Alt+Comma` |

## Capture

Press `Print`, then click a window, drag a region or press `Return` for the whole screen. `Tab` cycles through capture modes, including **QR Code** (`zbarimg`).

| Action | Shortcut |
| --- | --- |
| Save and copy the full screen immediately | `Shift+Print` |
| Start or stop recording (`ffmpeg`) | `Alt+Print` |
| Copy a pixel's hex color | `Super+Print` |
| Copy text from a region (`tesseract`) | `Super+Ctrl+Print` |

Before recording, press `A` to cycle through silence, desktop audio, or desktop audio plus microphone. Set the [save directories and OCR language](./configuration.md#capture).
