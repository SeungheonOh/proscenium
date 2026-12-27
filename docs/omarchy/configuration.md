# Configure Omarchy

Open [`examples/omarchy/config.ts`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/config.ts) in the running installation. Change `gapsIn` from `5` to `8` and save. The gap between two tiles grows from 10 to 16 pixels without restarting the apps.

For one run, set [environment variables](#environment-overrides) before the command.

```sh
OMARCHY_REDUCED_MOTION=1 OMARCHY_GLASS=0 \
  build/meson/proscenium --script examples/omarchy.tsx
```

For the [login session](../getting-started/running.md), put one `NAME=value` assignment per line in `~/.config/proscenium/env`. Saved theme, bar and dock choices override startup defaults.

## Appearance

| Setting | Default | Change |
| --- | --- | --- |
| `theme` | `tokyo-night` | Pick a [palette](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/themes.ts) with `Super+Ctrl+T` |
| `gapsIn`, `gapsOut` | `5`, `10` | Space on each side of a split and at screen edges |
| `border`, `rounding` | `2`, `0` | Border width and corner radius |
| `blur` | `12` | Blur behind translucent windows |
| `font`, `fontSize` | JetBrainsMono Nerd Font, `12` | Font size scales the shell |
| `barHeight` | `26` | Height at font size 12 |
| `barBackground` | `glass` | Double-click empty bar space to cycle through `glass`, `clear` and `solid` |
| `glass`, `depth` | `true`, `true` | Frosted panels and shadows |
| `workspaces` | `6` | How many workspaces the bar shows before you open more |

Add images to `~/.config/omarchy/backgrounds/tokyo-night/`, replacing `tokyo-night` with your theme ID. Press `Super+Ctrl+Space` to choose one. The shell remembers a background for each theme and skips videos.

The picker lists your pictures first, then backgrounds from `~/.config/omarchy/themes/` and the Omarchy installation. `scripts/fetch-omarchy` supplies a fallback. Set `OMARCHY_PATH` for installations outside `/usr/share/omarchy` or `OMARCHY_PACKAGED_THEMES_PATH` for a separate themes directory.

## Applications and dock

- `browser` and `files` list commands in order of preference. The defaults try `chromium` then `google-chrome-stable`, and `folio` then `nautilus`.
- `terminal` defaults to `foot`. The [launcher](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/terminal.ts) passes Foot-specific arguments. Set `OMARCHY_SHELL` to override `$SHELL`. `terminalFontSize` defaults to `9` and `terminalOpacity` to `0.94`.
- `claude` sets the command for **Send to Claude**. `{picture}` expands to the selection's image path. `claudeDirectory` defaults to `~`.

`dock.pinned` lists desktop IDs in order. Right-click an icon to change its pin. `dock.background` accepts `auto`, `glassy` or `none`.

| `dock.visibility` | When the dock appears |
| --- | --- |
| `first-app` (default) | On empty workspaces and when you point at the bottom edge |
| `hidden` | Only at the bottom edge |
| `always` | Stays visible until a maximized or fullscreen window covers the area |
| `off` | Disables the dock and minimization |

## Window rules

Add entries to `table` in [`rules.ts`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/rules.ts). For example, to center new calculator windows at a fixed size, edit the existing `omacalc` entry.

```ts
{ class: "omacalc", float: true, center: true, size: fixed(420, 560) },
```

`class` matches the app ID. `title` and `initialTitle` match the current or first title. Patterns must match the entire string. Tags such as `+terminal` or `-terminal` apply first, then later matching rules override earlier properties.

Set `windowOpacity` to `"omarchy"` to honor `transparent` rules. The default `"own"` uses `Super+Backspace` for manual transparency. `scrollTouchpad` multiplies touchpad scrolling for that app.

## Input

| Setting | Default |
| --- | --- |
| `resizeOnBorder`, `resetOnDoubleClick` | Both enabled |
| `borderGrabArea` | 8 pixels beyond a floating window's border |
| `input.repeatRate`, `input.repeatDelay` | 40 repeats per second after 250 ms |
| `input.numlock`, `input.hideCursorOnKey` | Both enabled |
| `input.tapToClick`, `input.clickfinger` | Tap to click, two fingers for right-click, three for middle-click |
| `input.touchpad` | `naturalScroll: true`, `scrollFactor: 0.4` |
| `input.mouse` | `naturalScroll: false`, `scrollFactor: 1` |

For keyboard layout and remapping, set `XKB_DEFAULT_LAYOUT` and `XKB_DEFAULT_OPTIONS` before starting the compositor.

## Motion

`workspaceMotion` controls movement between workspaces. Choose `slide` (default), `fade` or `none`. `effectSpeed` is a multiplier from `0.05` to `8`, with `1` at normal speed. Set `reducedMotion: true` to skip transitions.

- **Window effects** default to `decode` on open and `mosh` on close. [Other choices](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/effects.ts) include `pop`, `burn`, `ember`, `melt`, `scan`, `shatter`, `drop`, `vortex`, `blinds` and `genie`.
- **Workspace and canvas effects** default to `none` and `zoom` respectively. Both accept `glitch`, `pixel`, `dither`, `dots`, `ripple`, `tape`, `swirl`, `slats`, `prism`, `tube` or `facet`. `warp` only works on the canvas.

<details>
<summary>Write a custom fade in GLSL</summary>

Replace the `closeEffect` field with a GLSL string. `t` goes from 0 to 1 on close and runs backward on open.

```ts
closeEffect: `
  vec4 effect(vec2 p) {
    return content(p) * (1.0 - t);
  }
`,
```

[Workspace and canvas shaders](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/shaders.ts) use `vec4 paint(vec2 p)` with `backdrop(p)` and progress `go`.

</details>

## Lock and idle

`idleLock` defaults to 300 seconds without input. `idleBlank` turns off supported displays after 5 seconds of inactivity while locked. Set either to `0` to disable that timer. `Super+Ctrl+I` toggles Stay Awake. Apps can also inhibit idle locking.

`Super+Ctrl+L` locks immediately. The shell checks your account password through PAM or `unix_chkpwd`. It refuses to lock if neither is available. A nonempty `OMARCHY_LOCK_PHRASE` **replaces the account password** for unlocking. Leave it unset outside demos.

## Capture

| Variable | Default |
| --- | --- |
| `OMARCHY_SCREENSHOT_DIR` | `$XDG_PICTURES_DIR` or `~/Pictures` |
| `OMARCHY_SCREENRECORD_DIR` | `$XDG_VIDEOS_DIR` or `~/Videos` |
| `OMARCHY_OCR_LANGS` | `eng`, using installed Tesseract language packs |

## Environment overrides

<details>
<summary>Match environment variables to config.ts fields</summary>


| Variable | Setting |
| --- | --- |
| `OMARCHY_THEME` | `theme` |
| `OMARCHY_BAR_BACKGROUND` | `barBackground` |
| `OMARCHY_FONT_SIZE` | `fontSize` |
| `OMARCHY_GLASS=0` | Disable `glass` |
| `OMARCHY_DEPTH=0` | Disable `depth` |
| `OMARCHY_DOCK_VISIBILITY` | `dock.visibility` |
| `OMARCHY_REDUCED_MOTION=1` | Enable `reducedMotion` |
| `OMARCHY_OPEN_EFFECT` | `openEffect` |
| `OMARCHY_CLOSE_EFFECT` | `closeEffect` |
| `OMARCHY_WORKSPACE_MOTION` | `workspaceMotion` |
| `OMARCHY_WORKSPACE_EFFECT` | `workspaceEffect` |
| `OMARCHY_CANVAS_EFFECT` | `canvasEffect` |
| `OMARCHY_EFFECT_SPEED` | `effectSpeed` |
| `OMARCHY_IDLE_LOCK` | `idleLock` |
| `OMARCHY_IDLE_BLANK` | `idleBlank` |


</details>
