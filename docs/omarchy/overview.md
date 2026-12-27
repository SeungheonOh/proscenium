# Omarchy desktop

The [Omarchy](https://omarchy.org) stage gives each numbered workspace its own layout. A separate canvas holds windows and sketches that you can pan and zoom together.

After a [source build](../getting-started/installation.md), run this from the repository root.

```sh
build/meson/proscenium --script examples/omarchy.tsx
```

![Two terminals tiled side by side, with workspace 1 active in the bar](../public/images/omarchy-desktop.png)

The [login session](../getting-started/running.md) starts this stage by default. You can use it without an Omarchy installation. Run `scripts/fetch-omarchy --install-fonts` for the wallpapers and icon fonts.

## Arrange two windows

1. Press `Super+Return` twice to open two `foot` terminals. To use other apps, press `Super+Space` and type a name.
2. Drag the gap between the tiles to resize them. Double-click it to split the space evenly.
3. Press `Super+L` to cycle through **Tiling**, **Floating** and **Scrolling**. For a large main window with a stack beside it, choose **Appearance → Workspace Layout → Master** in the menu.

<details>
<summary>Missing icons or Foot color errors</summary>

If icons appear as boxes, install the fonts above and restart the stage. If Foot reports `invalid section name: colors-dark`, press `Super+Alt+Space` and select **Foot**. The app grid launches it without the [theme overrides](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/terminal.ts).

</details>

## Workspaces and canvas

Use `Super+1` through `Super+0` for workspaces 1–10. Add `Shift` to take the focused window with you. Each workspace keeps its layout.

To put both terminals on the canvas, focus each in turn and press `Super+Alt+S`. Press `Super+S` to see them.

![The same terminals floating on the dotted canvas with the infinity symbol active](../public/images/omarchy-canvas.png)

- Drag the background to pan. Hold `Super` and scroll to zoom. `Super+0` fits everything in view.
- Hold `Super` and drag from the background across both windows. Choose **Tiles** or **Scroll** to move both into a new workspace. **Copy** saves a screenshot.
- Press `Super+P` to sketch. Press it again to leave the drawing under your windows. Drawing requires the [Chromium helper](../getting-started/installation.md).

`Super+S` returns to the last numbered workspace. To bring one window back, focus it on the canvas and press `Super+Alt+S`.

## Keybindings

Press `Super+K` and type an action, or browse the [shortcut tables](./shortcuts.md). If the host desktop intercepts a shortcut, try the bar menu or run a [separate session](../getting-started/running.md).
