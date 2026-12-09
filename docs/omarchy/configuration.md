# Configuring Omarchy

Omarchy is configured directly in TypeScript via [`examples/omarchy/config.ts`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/config.ts)—and because Proscenium hot-reloads TSX sources while running, editing and saving `config.ts` updates your live desktop immediately.

## Live Config (`examples/omarchy/config.ts`)

Key options in `config.ts`:

- **Look & Layout**: `theme` (default `"tokyo-night"`), `gapsIn`, `gapsOut`, `border`, `rounding`, `blur`, `barHeight`, `barBackground` (`"glass" | "clear" | "solid"`), `font`, `fontSize`, `glass`, `depth`, `reducedMotion`.
- **Effects & Motion**: `openEffect`, `closeEffect` (`"pop"`, `"decode"`, `"mosh"`, `"burn"`, `"ember"`, `"melt"`, `"scan"`, `"shatter"`, `"drop"`, `"vortex"`, `"blinds"`, `"genie"`, or inline GLSL), `workspaceMotion` (`"slide" | "fade" | "none"`), `workspaceEffect`, `canvasEffect`, `effectSpeed`.
- **Apps & Workspaces**: `workspaces`, `terminal`, `browser`, `files`, `terminalOpacity`, `windowOpacity` (`"own" | "omarchy"`).
- **Input**: `input.repeatRate`, `input.repeatDelay`, `input.numlock`, `input.hideCursorOnKey`, `input.touchpad` (`naturalScroll`, `scrollFactor`), `input.mouse`, `input.tapToClick`, `input.clickfinger`.
- **Idle & Power**: `idleLock` (default `300` seconds; `0` disables), `idleBlank` (default `5` seconds after lock; `0` disables).
- **Dock**: `dock.visibility` (`"always" | "first-app" | "hidden" | "off"`), `dock.background` (`"auto" | "glassy" | "none"`), `dock.pinned`.

## Environment Variable Overrides

Override settings for a single session (or in `~/.config/proscenium/env`) without editing `config.ts`:

| Variable | Overrides / Controls | Values |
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
| `OMARCHY_REDUCED_MOTION` | `reducedMotion` | `1` disables motion animations |
| `OMARCHY_IDLE_LOCK` | `idleLock` | Seconds before lock (`0` never) |
| `OMARCHY_IDLE_BLANK` | `idleBlank` | Seconds before display blank (`0` never) |
| `OMARCHY_DOCK_VISIBILITY` | `dock.visibility` | `always`, `first-app`, `hidden`, `off` |
| `OMARCHY_PATH` | Omarchy installation path | Default `/usr/share/omarchy` |
| `OMARCHY_LOCK_PHRASE` | Demo/kiosk lock passphrase | Non-empty string overrides PAM lock check |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | Voice Assistant API key | Gemini API key string |

## User Themes & Backgrounds

If Omarchy is installed at `/usr/share/omarchy` (or `OMARCHY_PATH`), Proscenium discovers packaged themes, wallpapers, emojis, and menu commands in place. You can also place custom wallpapers or themes under `~/.config/omarchy/` (`$XDG_CONFIG_HOME/omarchy`).
