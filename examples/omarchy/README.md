# Omarchy, with a canvas (`examples/omarchy.tsx`)

[Omarchy](https://omarchy.org)'s desktop, written as a Proscenium world: Hyprland's
tiling with Omarchy's gaps, borders, bar, menu, launcher, themes and keys. Beside
its numbered workspaces there is one more that is an endless canvas.

```sh
scripts/fetch-omarchy          # wallpapers, the Omarchy mark and JetBrainsMono Nerd Font (not kept in this repository)
build/meson/proscenium --script examples/omarchy.tsx
```

Without the fetched assets it still runs, with the Omarchy mark as wallpaper and
the system's monospace font. `foot` is the terminal; `fastfetch` shows Omarchy's
About screen when it is installed: on an Omarchy machine its version and
channel, as Omarchy's own commands tell them, and elsewhere the system's name.

## How it works

- **At 100% it is Omarchy.** A workspace fills the screen: dwindle tiling, the bar
  on top, one overlay at a time, Escape closes it.
- **One workspace is an endless canvas.** `Super+S` goes there and back (so does
  a pinch, or the bar); `Super+Alt+S` sends the focused window, which flies into
  the bar's ∞ button. Windows lie where
  they are put, upright and live. Drag the ground to pan, `Super+scroll` to zoom,
  `Super+0` to see everything on it, drawing included, `Super+drag` to move a window. The numbered
  workspaces are never a canvas.
- **A workspace tiles the way you want it to.** `Super+J` turns it from dwindle to
  master to a scrolling strip of columns (as in niri) and back, and the windows
  glide to their new places. As on Omarchy's bar, the workspace in view shows its
  layout's mark in place of its number, and a click there changes it.
- **The canvas is paper.** `Super+P` takes out an [Excalidraw](https://excalidraw.com)
  page under its windows: sketch, point, write, in the theme's own inks.
- **What is on the canvas can be selected.** `Super+drag` a box from the ground,
  over a sketch, a note, some windows, with the paper out or away, and a strip
  by the box says what to do with it. Copy takes the picture of it to the
  clipboard. Send to Claude opens Claude Code in a terminal beside it with that
  picture to look at, so a note jotted next to a sketch is a prompt, and a
  terminal with an error in it is a question
  (`claude` and `claudeDirectory` in [`config.ts`](config.ts) say what runs, and where).
  Windows in the box are marked and move together, and Tiles or Scroll makes
  the next workspace of them, with the view going in.
- **It locks.** `Super+Ctrl+L` bins the screen down to a two-tone dither behind
  the password field; the right password brings the picture back like a video
  finding its keyframe.
- **Windows come and go through shaders, and you can write them.** In
  [`config.ts`](config.ts), `openEffect` and `closeEffect` name how a window
  arrives and leaves: `decode` resolves it like a video finding its keyframe,
  `mosh` lets it fall apart in blocks, `burn` clears it cell by cell, `ember`
  burns it like paper, `melt` runs it down in columns, `scan` passes a lit line
  over it, `shatter` breaks it like a pane, `drop` opens a ring in it like
  water, `vortex` turns it into its middle, `blinds` cuts it in slats that
  turn, `genie` draws it into its foot, and `pop` is Omarchy's own. Or put GLSL
  there instead of a name and save: the next window uses it
  ([`effects.ts`](effects.ts) says what a shader is given).
- **Workspaces slide, fade or just change.** The workspaces lie edge to edge in
  a grid, three to a row, and `workspaceMotion: "slide"` flies the camera
  across them: one continuous surface, every workspace it passes over in
  sight, a little longer for a longer way, and a change that interrupts
  another carries on from where and how fast the camera is. `"fade"` keeps the
  camera still and crossfades to the next workspace in a fifth of a second;
  `"none"` changes at once, as Omarchy's own Hyprland does
  (`OMARCHY_WORKSPACE_MOTION` for one run).
- **A change of place can have an effect.** `workspaceEffect` (`glitch`, `pixel`,
  `dither`, `tape`, `slats`, `prism`, `facet`, `ripple`) plays over that
  change; over a fade or no motion the workspace changes under the effect, at
  its height. `canvasEffect` (`dots`, `warp`, `swirl`, `tube`, `ripple`,
  `facet`, `pixel`, `dither`) plays over the zoom out to the canvas and back.
  `"none"` and the plain zoom are the defaults. These too can be GLSL in the
  config. `effectSpeed` plays all of them, and the camera's flight with them,
  slower or faster: 0.5 is half speed, to look at one (`OMARCHY_EFFECT_SPEED`
  for one run).
  `OMARCHY_OPEN_EFFECT`, `OMARCHY_CLOSE_EFFECT`, `OMARCHY_WORKSPACE_EFFECT` and
  `OMARCHY_CANVAS_EFFECT` name an effect for one run without touching the file.
- **Print is a viewfinder.** The screen keeps a third of its color; the window
  under the pointer, or the area you drag, stays as it is, with a loupe on the
  pixel aimed at. The picture is copied and saved, and flies from where it was
  taken to a card that opens it. `Super+Print` records instead (an area, a
  window, or with Return the screen) into `Videos` through ffmpeg:
  the area keeps a red edge, the bar a chip that counts and stops it. The night
  light is taken out of both. A 4K screen is recorded at 1080p.
- **A control center comes in from the side.** `Super+N`, or the last item on
  the bar: Wi-Fi, Bluetooth, night light and do not disturb, volume and
  brightness, what is playing (MPRIS) with its controls, a timer that counts
  down on the bar, the last things copied, the machine's processor, memory,
  disk and network, and the notifications that came.
- **Everything on the bar is the machine's real state**, and does something:
  volume, outputs and per-application streams (PipeWire), Bluetooth devices
  (BlueZ), networks (NetworkManager), the calendar, and who is attached remotely.
- **The look is one file.** Save [`config.ts`](config.ts) while the world runs and
  the desktop follows: windows glide to the new gaps, corners and borders retune.
  Themes are Omarchy's own palettes ([`themes.ts`](themes.ts)); a theme change
  recolors running terminals too.
  `glass` and `depth` there choose frosted, shadowed surfaces or Omarchy's flat
  opaque ones; `barBackground` the bar's glass, clear or solid; `reducedMotion`
  turns every animation off.
- **A phone gets a phone's desktop.** Start with `--remote PORT` and open the
  address in a browser: on a narrow or touch device the bar grows, a dock appears
  at the thumb, and windows page one at a time. The page is "Omarchy Remote" in
  the browser's tab and as an installed app, under the Omarchy mark once
  `scripts/fetch-omarchy` has drawn its icons.

`Super+K` lists the keys; they are Omarchy's where Omarchy has one.

| Keys | |
| --- | --- |
| `Super+Return` | Terminal |
| `Super+Space` | Launcher: applications, shell commands, arithmetic |
| `Super+Alt+Space` | Omarchy menu |
| `Super+Ctrl+V` | Clipboard history |
| `Super+Ctrl+Shift+Space` / `Super+Ctrl+Space` | Themes, with live preview / next theme |
| `Super+W` `Super+F` `Super+T` | Close, fullscreen, float |
| `Super+J` | Layout: dwindle, master or scroll |
| `Super+R` `Super+,` `Super+.` | Scroll: column width, take the next window in, push the last out |
| `Super+Arrows` / `Super+Shift+Arrows` | Focus (stops at the workspace edge) / swap, or carry to the workspace that way |
| `Super+1…9` / `Super+Shift+1…9` | Go to / send to workspace |
| `Super+Tab` / `Super+Shift+Tab` | Next / previous workspace |
| `Super+S` / `Super+Alt+S` | The canvas, and back / send the window there, or back |
| `Super+scroll`, `Super+0`, on the canvas | Zoom / fit everything on it, windows and drawing |
| `Super+drag`, on the canvas | Move a window; from the ground, select: to copy, send to Claude, or group windows |
| `Super+P` | Draw on the canvas, and put the paper away |
| `Print` / `Shift+Print` | Picture of a window or an area / of the screen |
| `Super+Print` | Record a window, an area or the screen; again to stop |
| `Super+N` | Control center |
| `Super+Ctrl+L` | Lock |

## Files

| | |
| --- | --- |
| [`config.ts`](config.ts) | Gaps, borders, corners, blur, font, bar height, default theme and applications. |
| [`style.ts`](style.ts), [`ui.tsx`](ui.tsx) | The design system: Omarchy's sizes, colors and motion from a palette; labels, glyphs, cards, rows, buttons, sliders. |
| [`session.tsx`](session.tsx) | The theme, the one open surface, notifications. |
| [`Desk.tsx`](Desk.tsx), [`layouts.ts`](layouts.ts), [`LayoutItem.tsx`](LayoutItem.tsx) | The workspaces (on the [`meta`](../meta) engine), the camera, wallpapers, window tiles; the layouts and their place in the bar. |
| [`Canvas.tsx`](Canvas.tsx), [`Ground.tsx`](Ground.tsx) | The canvas workspace: where its windows lie, its view, sending windows to it; the ground they lie on. |
| [`Grouping.tsx`](Grouping.tsx) | Selecting on the canvas: the box, and the strip that copies it, sends it to Claude or gathers its windows into a workspace. |
| [`Paper.tsx`](Paper.tsx) | The paper on the canvas (on [`canvas/paper`](../canvas/paper)), its toolbar and inks. |
| [`Keys.tsx`](Keys.tsx) | Every binding, and the list the hotkeys screen shows. |
| [`Lock.tsx`](Lock.tsx), [`shaders.ts`](shaders.ts) | The lock screen; its shaders and the shell's others. |
| [`Transitions.tsx`](Transitions.tsx) | The effect played over a change of workspace, and over going out to the canvas and back. |
| [`Bar.tsx`](Bar.tsx), [`popups/`](popups), [`system/`](system), [`Osd.tsx`](Osd.tsx) | The bar, what drops from it, and the system state behind it. |
| [`Launcher.tsx`](Launcher.tsx), [`Menu.tsx`](Menu.tsx), [`Hotkeys.tsx`](Hotkeys.tsx), [`Notifications.tsx`](Notifications.tsx) | The centered surfaces. |
| [`Capture.tsx`](Capture.tsx), [`system/recorder.ts`](system/recorder.ts) | Pictures and recordings of the screen: the viewfinder, the card of what was taken, the recording's edge and chip. |
| [`Center.tsx`](Center.tsx), [`Timer.tsx`](Timer.tsx) | The control center and the night light; the timer and its chip on the bar. |
| [`Dock.tsx`](Dock.tsx) | The dock a phone gets. |
| [`terminal.ts`](terminal.ts), [`about/`](about) | Terminals in the theme's colors; `fastfetch` as Omarchy's About. |
