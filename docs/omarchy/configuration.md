# Configuring Omarchy

[`examples/omarchy/config.ts`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/config.ts) holds Omarchy's configuration in TypeScript. Saving changes while `examples/omarchy.tsx` runs applies updates live without restarting windows.

## `examples/omarchy/config.ts`

- **Appearance**: `theme` (`"tokyo-night"`), `gapsIn`, `gapsOut`, `border`, `rounding`, `blur`, `barHeight`, `barBackground` (`"glass" | "clear" | "solid"`), `font`, `fontSize`, `glass`, `depth`, `reducedMotion`.
- **Effects and motion**: `openEffect`, `closeEffect` (`"pop"`, `"decode"`, `"mosh"`, `"burn"`, `"ember"`, `"melt"`, `"scan"`, `"shatter"`, `"drop"`, `"vortex"`, `"blinds"`, `"genie"`, or inline GLSL), `workspaceMotion` (`"slide" | "fade" | "none"`), `workspaceEffect`, `canvasEffect`, `effectSpeed`.
- **Applications**: `workspaces`, `terminal`, `browser`, `files`, `terminalOpacity`, `windowOpacity` (`"own" | "omarchy"`).
- **Input**: `input.repeatRate`, `input.repeatDelay`, `input.numlock`, `input.hideCursorOnKey`, `input.touchpad` (`naturalScroll`, `scrollFactor`), `input.mouse`, `input.tapToClick`, `input.clickfinger`.
- **Idle**: `idleLock` (`300` seconds; `0` disables), `idleBlank` (`5` seconds after lock; `0` disables).
- **Dock**: `dock.visibility` (`"always" | "first-app" | "hidden" | "off"`), `dock.background` (`"auto" | "glassy" | "none"`), `dock.pinned`.

## Environment Overrides

| Variable | Controls | Values |
| --- | --- | --- |
| `OMARCHY_THEME` | `theme` | Theme ID, e.g. `tokyo-night`, `catppuccin`, `gruvbox` |
| `OMARCHY_OPEN_EFFECT`, `OMARCHY_CLOSE_EFFECT` | `openEffect`, `closeEffect` | Effect name or GLSL |
| `OMARCHY_WORKSPACE_MOTION` | `workspaceMotion` | `slide`, `fade`, `none` |
| `OMARCHY_WORKSPACE_EFFECT`, `OMARCHY_CANVAS_EFFECT` | `workspaceEffect`, `canvasEffect` | Effect name or GLSL |
| `OMARCHY_EFFECT_SPEED` | `effectSpeed` | Multiplier (`0.05`–`8`, default `1`) |
| `OMARCHY_BAR_BACKGROUND` | `barBackground` | `glass`, `clear`, `solid` |
| `OMARCHY_FONT_SIZE` | `fontSize` | Number (default `12`) |
| `OMARCHY_GLASS` | `glass` | `0` disables frosted glass |
| `OMARCHY_DEPTH` | `depth` | `0` disables shadows |
| `OMARCHY_REDUCED_MOTION` | `reducedMotion` | `1` disables animations |
| `OMARCHY_IDLE_LOCK` | `idleLock` | Seconds before lock (`0` never) |
| `OMARCHY_IDLE_BLANK` | `idleBlank` | Seconds before display blank (`0` never) |
| `OMARCHY_DOCK_VISIBILITY` | `dock.visibility` | `always`, `first-app`, `hidden`, `off` |
| `OMARCHY_PATH` | Omarchy installation root | Default `/usr/share/omarchy` |
| `OMARCHY_LOCK_PHRASE` | Demo/kiosk lock passphrase | Non-empty string overrides PAM password check |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | Voice Assistant API key | Gemini API key string |

## User Themes and Wallpapers

If Omarchy is installed under `/usr/share/omarchy` (or `OMARCHY_PATH`), packaged themes, wallpapers, emojis, and menu commands are picked up in place. User themes and backgrounds live under `$XDG_CONFIG_HOME/omarchy` (`~/.config/omarchy`).
