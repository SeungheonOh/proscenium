# Persona

[`persona.tsx`](../persona.tsx) pairs the [Hypr tiler](../hypr.tsx) with a React version of [Persona-Quickshell](https://github.com/Yujonpradhananga/Persona-Quickshell) by Yujon Pradhananga.

## Run

Build Proscenium with the [Chromium helper](../../docs/getting-started/installation.md) for the menus, search and volume display. From the repository root, run the asset script once, then start the stage.

```sh
scripts/fetch-persona
build/meson/proscenium --script examples/persona.tsx
```

[`fetch-persona`](../../scripts/fetch-persona) needs Python 3, network access and either `ffmpeg` or `cvlc`. It downloads a pinned revision into `examples/persona/assets/`, converts video to VP9 and installs fonts under `~/.local/share/fonts/proscenium-persona/`. Without the assets, only the tiler and setup message appear. Install [cava](https://github.com/karlstav/cava) for the audio spectrum.

## Controls

Move the pointer to the middle of the left edge. Click the ball and drag a blade more than 50 pixels to the right. Release it to open **Calendar**, **Stats**, **Shaders** or **Power**.

| Action | Shortcut |
| --- | --- |
| Search applications | `Super+R` |
| Open a terminal or close the focused window | `Super+Return` or `Super+Q` |
| Toggle fullscreen or floating | `Super+F` or `Super+V` |
| Switch between dwindle and master layouts | `Super+T` |
| Switch workspaces | `Super+1` through `Super+9` |
| Focus a neighbor | `Super+Arrow` |

Add `Shift` to a workspace shortcut to move a window, or to an arrow shortcut to swap windows. In **Power**, logout stops the compositor. Restart and shutdown act on the machine through `loginctl`.

## Rendering

The compositor draws the [wallpaper](Wallpaper.tsx), [rain](Rain.tsx), [clock](Clock.tsx), [player](Player.tsx) and [drawer](Drawer.tsx). [Screen filters](filters.ts) run in the compositor too. Chromium renders the [menus](pages/menus/), [search](pages/search/) and [level indicator](pages/osd/). Search opens on the focused display.

## Credits

- **Yujon Pradhananga** designed the layout, timing and shaders in [Persona-Quickshell](https://github.com/Yujonpradhananga/Persona-Quickshell). Its README lists the MIT license.
- **Persona 3 Reload** characters, menus and videos are © ATLUS and SEGA. The repository excludes these assets.
- The wallpaper comes from [Steam Workshop item 3151551777](https://steamcommunity.com/sharedfiles/filedetails/?id=3151551777). The grayscale filter follows [snes19xx's reading mode](https://github.com/snes19xx/surface-dots/blob/main/.config/hypr/shaders/reading_mode.glsl).
- The record grooves follow Squirrel Modeller's album cover mask. Upstream credits [Rexcrazy804's Zaphkiel](https://github.com/Rexcrazy804/Zaphkiel) for album art and thanks [blairxu13's persona3-website](https://github.com/blairxu13/persona3-website).
- Fonts include Montserrat, Bebas Neue, Barlow Condensed and JetBrains Mono from Google Fonts, Microsoft's Selawik, and Libertinus Sans (SIL OFL). The Symbols Nerd Font and ProggyClean come from [Nerd Fonts](https://www.nerdfonts.com) (MIT, with separate icon licenses).
