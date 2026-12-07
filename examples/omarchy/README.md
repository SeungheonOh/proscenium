# Omarchy, with a canvas (`examples/omarchy.tsx`)

[Omarchy](https://omarchy.org)'s desktop, written as a Proscenium world: Hyprland's
tiling with Omarchy's gaps, borders, bar, menu, launcher, themes and keys. Beside
its numbered workspaces there is one more that is an endless canvas.

- [Running it](#running-it)
- [How it works](#how-it-works)
- [Keys and pointer](#keys-and-pointer)
- [Windows](#windows)
- [Workspaces and the canvas](#workspaces-and-the-canvas)
- [The shell's surfaces](#the-shells-surfaces)
- [Configuration](#configuration)
- [Input](#input)
- [Files](#files)
- [Known limits](#known-limits)

## Running it

```sh
scripts/fetch-omarchy          # wallpapers, the Omarchy mark and JetBrainsMono Nerd Font (not kept in this repository)
build/meson/proscenium --script examples/omarchy.tsx
```

The compositor is built as [`docs/GUIDE.md`](../../docs/GUIDE.md#build-and-run) says;
that runs the world nested in another session or on a tty. `scripts/run-session
examples/omarchy.tsx` makes it the desktop on this seat, as a systemd user unit
(it streams to browsers on port 8080 unless `PROSCENIUM_REMOTE` says otherwise).
`--remote PORT` streams the screen to a browser: see [A phone](#a-phone).

Without the fetched assets it still runs, with the Omarchy mark as wallpaper and
the system's monospace font. `foot` is the terminal; `fastfetch` shows Omarchy's
About screen when it is installed: on an Omarchy machine its version and
channel, as Omarchy's own commands tell them, and elsewhere the system's name.
Where Omarchy is installed (`/usr/share/omarchy`, or `OMARCHY_PATH`) the world
uses its themes' wallpapers, its commands in the menu, its emoji list and its
idle helper; without it those entries are left out.

### Environment

The options of [`config.ts`](config.ts) that have an override, for one run
without touching the file:

| Variable | Overrides | Values |
| --- | --- | --- |
| `OMARCHY_THEME` | `theme` | a theme id, e.g. `tokyo-night` |
| `OMARCHY_OPEN_EFFECT`, `OMARCHY_CLOSE_EFFECT` | `openEffect`, `closeEffect` | an effect name, or GLSL |
| `OMARCHY_WORKSPACE_MOTION` | `workspaceMotion` | `slide`, `fade`, `none` |
| `OMARCHY_WORKSPACE_EFFECT`, `OMARCHY_CANVAS_EFFECT` | `workspaceEffect`, `canvasEffect` | an effect name, or GLSL |
| `OMARCHY_EFFECT_SPEED` | `effectSpeed` | a number; 1 is as made, 0.5 half speed (kept between 0.05 and 8) |
| `OMARCHY_BAR_BACKGROUND` | `barBackground` | `glass`, `clear`, `solid` |
| `OMARCHY_FONT_SIZE` | `fontSize` | a number |
| `OMARCHY_GLASS` | `glass` | `0` turns it off |
| `OMARCHY_DEPTH` | `depth` | `0` turns it off |
| `OMARCHY_REDUCED_MOTION` | `reducedMotion` | `1` turns it on |
| `OMARCHY_IDLE_LOCK` | `idleLock` | seconds; 0 never |
| `OMARCHY_IDLE_BLANK` | `idleBlank` | seconds; 0 never |
| `OMARCHY_DOCK_VISIBILITY` | `dock.visibility` | `always`, `first-app`, `hidden`, `off` |

Where things are found and kept:

| Variable | What it does |
| --- | --- |
| `OMARCHY_PATH` | Where Omarchy is installed; default `/usr/share/omarchy`. Its `bin` is put on the path of the commands the menu runs. |
| `OMARCHY_PACKAGED_THEMES_PATH` | Where its packaged themes' wallpapers are; default `/usr/share/omarchy/themes`. |
| `OMARCHY_SCREENSHOT_DIR` | Where pictures are saved; else `XDG_PICTURES_DIR`, else `~/Pictures`. |
| `OMARCHY_SCREENRECORD_DIR` | Where recordings are saved; else `XDG_VIDEOS_DIR`, else `~/Videos`. |
| `OMARCHY_OCR_LANGS` | The languages tesseract reads in the Text capture; default `eng`. |
| `OMARCHY_SHELL` | The shell a new terminal runs; else `SHELL`, else `bash`. |
| `OMARCHY_LOCK_PHRASE` | If set and not empty, the lock's password is this phrase and the account's is not asked. For a kiosk or a demo; see [Lock](#lock-and-idle). |
| `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME`, `XDG_DATA_DIRS`, `XDG_RUNTIME_DIR` | Read as the XDG specification says: user backgrounds and themes (`$XDG_CONFIG_HOME/omarchy`), the Stay Awake file, the idle indicators and saved window widths (`$XDG_STATE_HOME/omarchy`), desktop entries, the notification pictures. |
| `PROSCENIUM_REMOTE_TOKEN` | Read (with `--remote-token`) only to tell the Remote panel that viewers are asked for a token. |

For development and tests, never set in real use:

| Variable | What it does |
| --- | --- |
| `OMARCHY_SHOTS` | A directory. A file made there asks for pictures of the screen: `shoot-NAME` writes `NAME.png`; `burst-NAME-COUNT-MS` writes COUNT pictures MS apart. The request file is removed when done. ([`Dev.tsx`](Dev.tsx)) |
| `OMARCHY_FIXTURES` | `1` (or any value but `0`) makes the audio, Bluetooth, network and power sources hold samples instead of reading the system; `empty` gives every list empty and `many` long lists. ([`system/fixtures.ts`](system/fixtures.ts)) |
| `OMARCHY_OSD_FIXTURE` | `1` keeps volume, brightness and the like in memory, so the OSD shows without hardware and nothing is written to the system. ([`system/levels.ts`](system/levels.ts)) |

## How it works

- **At 100% it is Omarchy.** A workspace fills the screen: dwindle tiling, the bar
  on top, one overlay at a time, Escape closes it.
- **One workspace is an endless canvas.** `Super+S` goes there and back (so does
  a pinch, or the bar's canvas button); `Super+Alt+S` sends the focused window
  there, or back. Windows lie where they are put, upright and live. The numbered
  workspaces are never a canvas.
- **A workspace tiles the way you want it to.** `Super+L` turns it from dwindle to
  floating to a scrolling strip of columns (as in niri) and round, and the windows
  glide to their new places. As on Omarchy's bar, the workspace in view shows its
  layout's mark in place of its number, and a click there changes it.
- **The canvas is paper.** `Super+P` takes out an [Excalidraw](https://excalidraw.com)
  page under its windows: sketch, point, write, in the theme's own inks.
- **What is on the canvas can be selected.** `Super+drag` a box from the ground
  and a strip by it offers to copy its picture, send it to Claude, or make a
  workspace of the windows in it.
- **It locks.** The screen bins down to a two-tone dither behind the password
  field; the right password brings the picture back like a video finding its keyframe.
- **Windows come and go through shaders, and you can write them.**
- **Workspaces slide, fade or just change**, with an optional effect over the change.
- **Print is a viewfinder** for pictures, recordings, a colour picker, text and QR codes.
- **One file is the look.** Save [`config.ts`](config.ts) while the world runs and
  the desktop follows: windows glide to the new gaps, corners and borders retune.
- **Everything on the bar is the machine's real state**, and does something.

What the session keeps across restarts (as `usePersistentState` under `omarchy.*`):
the theme picked, the background chosen for each theme, do not disturb, the night
light, what the dock's menus changed, the bar's backdrop, the clock's format and
whether the battery shows a percentage. The clipboard's history is kept across
restarts. Notifications and their history, a timer and a recording run on through
a reload of the world (saving a file), and so does the lock.

## Keys and pointer

`Super+K` lists the keys; they are Omarchy's where Omarchy has one. The list is
[`Keys.tsx`](Keys.tsx)'s `bindings`, so it cannot disagree with the code, but it
leaves out some of the keys below (marked with *). While locked, none of them
reach the desktop but the media keys. While an overlay is open, the keys for
windows wait and the keys for workspaces put it away and go.

### Launch

| Keys | |
| --- | --- |
| `Super+Return` | Terminal, in the directory of the focused terminal |
| `Super+Space` | Omarchy menu (also the launcher: typing searches the menu and the installed applications) |
| `Super+Alt+Space` | App grid |
| `Super+Ctrl+V` | Clipboard history |
| `Super+Shift+Return`, `Super+Shift+B` | Browser (`browser` in the config) |
| `Super+Shift+F` | Files (`files` in the config) |
| `Super+Shift+O` / `P` / `S` | Obsidian, Google Photos, Google Maps: brought forward if open, else started. Each is bound where it can run: Obsidian where installed, the web apps where `omarchy-launch-webapp` is |
| `Super+Shift+Alt+M` *, `Super+Shift+Alt+G` *, `Super+Shift+Ctrl+G` * | The `cliamp` music TUI, WhatsApp, Google Messages, likewise ([`Apps.tsx`](Apps.tsx)) |

### Window keys

| Keys | |
| --- | --- |
| `Super+W`, `Super+Q` | Close window |
| `Ctrl+Alt+Delete` | Close all windows, and go to workspace 1 |
| `Super+Arrows` | Focus the window that way; at the workspace's edge, a nudge and nothing more |
| `Super+Shift+Arrows` | Swap with the neighbour that way; past the edge carry the window to the workspace that way |
| `Alt+Tab`, `Alt+Shift+Tab` | Next window of the workspace / previous (the one left goes to the bottom) |
| `Super+J` | Toggle the dwindle split of the window |
| `Super+T` | Float or tile |
| `Super+F` | Fullscreen; on the canvas, fly to the window |
| `Super+Ctrl+F` | Tiled fullscreen: the window is told it is fullscreen and keeps its tile |
| `Super+Alt+F` | Full width (Hyprland's maximized; on a strip, the column) |
| `Super+O` | Pop out: float, pin, centered, on every workspace; again to tile it |
| `Super+M` | Minimize to the dock (does nothing with `dock.visibility` `off`) |
| `Super+Minus`, `Super+Equal` | Resize the window's edge; `Shift` for vertical, `Alt` a little, `Ctrl` a lot. Bound by key position, as Omarchy binds them |
| `Super+Alt+Home`, `Super+Home` * | Save the window's width for this application on this workspace / restore it |
| `Super+Backspace` | Window transparency |
| `Super+L`, `Super+Alt+L` *, `XF86Display` * | Workspace layout: next, previous, next ([Layouts](#layouts)) |
| `Super+R` | Scroll: next column width |
| `Super+[`, `Super+]` | Scroll: take the next window into the column / push the last out |

### Workspace keys

| Keys | |
| --- | --- |
| `Super+1`…`9`, `Super+0` | Go to workspace 1 to 10 (on the canvas `Super+0` fits everything in view instead) |
| `Super+Shift+1`…`0` | Send the window there, and follow it |
| `Super+Shift+Alt+1`…`0` * | Send it silently |
| `Super+Tab`, `Super+Shift+Tab` | Next / previous workspace that has windows or is in view, round again |
| `Super+Ctrl+Tab` | The former workspace |
| `Super+Scroll` | Next or previous workspace |

### Canvas keys

| Keys | |
| --- | --- |
| `Super+S` | Out to the canvas, and back |
| `Super+Alt+S` | Send the window to the canvas, or back from it |
| drag the ground, `Super+Scroll`, pinch | Pan and zoom |
| `Super+0` | Everything on the canvas in view, drawing included |
| `Super+Arrows` | Focus the nearest window that way, and bring it into view |
| `Super+Shift+Arrows` | Step the window that way |
| `Super+Drag` | Move a window; from the ground, select (copy, send to Claude, or group windows) |
| `Super+P` | Draw on the canvas (going out to it first), and put the paper away |
| `Escape` | Let a selection go; then the paper's, or the focused window's |

### Panels, menus and surfaces

| Keys | |
| --- | --- |
| `Super+K` | This list; Return closes it and does what the selected row does |
| `Super+Escape` | System menu |
| `Super+Ctrl+T`, `Super+Ctrl+Shift+Space` | Themes, previewed live on the desktop |
| `Super+Ctrl+Space` | Background picker for the theme; `Super+Ctrl+W` * the next background |
| `Super+Ctrl+E` | Emoji picker |
| `Super+N` | Control center |
| `Super+Ctrl+A`, `B`, `N`, `P` | Audio, Bluetooth, network, power panels |
| `Super+Ctrl+1`…`9` * | The panel of that place on the bar |
| `Super+Ctrl+Alt+D` | Calendar |
| `Super+Shift+Space` | Hide or show the bar |
| `Super+C`, `V`, `X`, `A` | Copy, paste, cut, select all in any window (`Ctrl+Shift` for copy and paste in a terminal) |
| `Escape` | Close what is open |

Notifications:

| Keys | |
| --- | --- |
| `Super+Comma` | Act on the newest notification, or dismiss it |
| `Super+Alt+Comma` | Dismiss the newest |
| `Super+Shift+Comma` (also `Super+Shift+less`) * | Dismiss all |
| `Super+Ctrl+Comma` | Hand the keyboard to the cards (again to give it back) |
| `Super+Shift+Alt+Comma` (also `less`) | Bring the last few back |
| `Super+Ctrl+Alt+Comma` | Silence notifications, or turn them on |

### Capture keys

| Keys | |
| --- | --- |
| `Print` | The viewfinder, taking a picture of a window or an area; stops a recording that is running |
| `Shift+Print` * | A picture of the screen at once |
| `Alt+Print` | The viewfinder, recording; stops a recording that is running |
| `Super+Print` | Color picker |
| `Super+Ctrl+Print` | Read the text in an area (OCR) |

In the viewfinder, a press takes the window under the pointer, a drag the area,
`Return` the whole screen; `Tab` (`Shift+Tab` back) goes through Picture,
Recording, Color, Text and QR Code; `A`, while on Recording, steps the sound
through none, the desktop's, and the desktop's with the microphone; `Escape` closes.

### Session

| Keys | |
| --- | --- |
| `Super+Ctrl+L` | Lock |
| `Super+Ctrl+I` | Toggle Stay Awake (no locking on idle) |

### Media and hardware keys

Work while locked, and show the OSD. Each key's steps follow Omarchy's rules.

| Keys | |
| --- | --- |
| `XF86AudioRaiseVolume`, `XF86AudioLowerVolume` | Volume; with `Alt`, by one |
| `XF86AudioMute`, `XF86AudioMicMute` | Mute the output / the microphone |
| `XF86MonBrightnessUp`, `Down` | Display brightness; `Alt` by one, `Shift` all the way |
| `XF86KbdBrightnessUp`, `Down`, `XF86KbdLightOnOff`; `Ctrl+XF86MonBrightnessUp`, `Down` | Keyboard backlight; the on-off key cycles |
| `XF86AudioPlay`, `XF86AudioPause` | Play and pause the player (MPRIS) |
| `XF86AudioNext`, `XF86AudioPrev`, `XF86AudioStop` | Next, previous, stop |
| `Alt+XF86AudioPlay`, `Alt+Shift+XF86AudioPlay` | Next, previous |

### Pointer and touch

| Gesture | |
| --- | --- |
| `Super+left drag` | Move a window: a tile is lifted and dropped ([Resizing and moving](#resizing-and-moving)) |
| `Super+right drag` | Resize a window |
| drag a tile border or corner | Resize the tiles beside it (`resizeOnBorder`) |
| drag a floating window's edge | Resize it (the band past its border is `borderGrabArea`) |
| double click a tile border | Put it back halfway (`resetOnDoubleClick`) |
| `Super+scroll` | Next / previous workspace; on the canvas, zoom |
| drag the ground, middle drag | Pan the canvas |
| `Super+drag` from the canvas ground | Draw a selection box |
| double press the empty ground of a workspace | The background picker; with the right button, the themes |
| two-finger pinch | Zoom the canvas; a pinch in on a workspace goes out to the canvas |
| three-finger swipe | On a workspace: left or right to the workspace numbered one before or after (empty or not), down opens the Omarchy menu. On the canvas: pan |
| four-finger swipe | Left or right: take the window to the workspace before or after; down: fullscreen |
| right click the bar's mark | A terminal |
| double click empty bar | Step the bar through glass, clear and solid, for the session |

## Windows

### Layouts

A workspace is dwindle, master, floating or scroll. `Dwindle`, `master` and
`floating` are Hyprland's; `scroll` is niri's strip of columns. Converting is
live and keeps every window, its order, the focus and where the floating ones
float.

- `Super+L` steps dwindle, floating, scroll and round; `Super+Alt+L` the other
  way; both say the layout in one notification that the next press replaces.
  Master is not in that cycle.
- A click on the layout's mark on the bar (the workspace in view shows it in
  place of its number) takes the same step.
- The menu's Appearance, Workspace Layout picks any of the four, master included;
  the launcher has Next Layout.
- Dwindle: `Super+J` toggles a window's split. Scroll: `Super+R` steps the column
  width, `Super+[` and `Super+]` take a window into the column or push it out,
  the arrows move along columns, `Super+Shift+Arrows` move the column or the
  window within it.
- On a screen narrower than a phone's, windows page one at a time (see [A phone](#a-phone)).

### Floating, fullscreen, minimize, pinning

- `Super+T` floats or tiles. Floating again, a window takes the place it last floated in.
- `Super+F` fullscreen, `Super+Ctrl+F` tiled fullscreen, `Super+Alt+F` full width.
- `Super+M` minimizes to the dock, where the window waits until its icon is
  pressed; it comes back to the workspace on screen, focused. Without a dock
  (`dock.visibility: "off"`) there is no way back, so nothing happens.
- `Super+O` pops a window out, floating and pinned on every workspace, above the rest.
  A rule's `pin` does the same for picture-in-picture, the webcam overlay and Meet.
- There are no tabbed groups. "Group" on the canvas means selecting windows and
  making a workspace of them (below).

### Resizing and moving

- Every layout has lines to drag: a dwindle tree's splits, master's share and
  the lines between its stacked windows, a strip's column widths and the lines
  between the windows of a column. The line is the gap between two tiles, and
  where two lines meet a drag takes both. The work area's own edges have none.
  Handles are off on a screen narrower than a phone's, while a window is fullscreen
  or full width, and with `resizeOnBorder` false.
- A floating window is resized by a band past its border; `Super+right drag` resizes
  any window by its nearest edges.
- `Super+Minus` and `Super+Equal` resize by key ([Keys](#window-keys)).
- `Super+left drag` lifts a tile. In a dwindle tree it leaves its place and the
  others close up; let go over another tile it goes beside it, on the half it is
  over, side by side or one above the other as the tile's shape says. In master and on a strip it trades
  places with the tile it is let go over (a window alone in its column moves its
  column). Let go anywhere else, or press `Escape`, and it goes back. A floating
  window is moved and stays where it is put.
- A double click on a line puts it back halfway.

### Window rules

[`rules.ts`](rules.ts) is Omarchy's window rules (its `apps/*.lua` and `windows.lua`)
as one table, in source: there is no user rules file. As in Hyprland, a class
or title pattern matches the whole of it; rules that add or remove tags are
applied first, and of the rules that match, a later one wins.

A rule matches on any of `class` (the app id), `title`, `initialTitle` (the
title the window first showed) and `tag`, and sets any of: `tag` (`"+name"`
adds, `"-name"` removes), `float`, `tile`, `center`, `size`, `move`, `pin`,
`noFollowMouse`, `noBorder`, `rounding`, `transparent` and `scrollTouchpad`
(the window's touchpad scrolling times this). For example:

```ts
{ class: "omacalc", float: true },
{ class: "^steam_app_\\d+$", float: true },
{ tag: "terminal", transparent: true },
```

`windowOpacity` in the config decides whether the `transparent` rules draw
anything: with `"own"` (the default) only windows `Super+Backspace` made
see-through and terminals (`terminalOpacity`) are; with `"omarchy"` the rules
decide, and `Super+Backspace` opts any other window in or out.

## Workspaces and the canvas

- There are up to ten workspaces, as Omarchy's. The bar always shows `workspaces`
  of them (6 by default); more appear as they are used. Going to or sending a
  window to a number that does not exist makes it, and the ones before it.
- `Super+1`…`0` go; `Super+Tab` and `Super+Scroll` step through those with windows
  and the one in view; `Super+Ctrl+Tab` returns to the former one.
- `Super+Shift+1`…`0` sends the focused window and follows it, as Omarchy does;
  with `Alt` too it is sent and the view stays.
- **Motion.** `workspaceMotion` is `"slide"` (the default: the workspaces lie edge
  to edge in a grid and the camera flies across them; a change that interrupts
  another carries on from where and how fast the camera is), `"fade"` (the camera
  stays and the next workspace crossfades in) or `"none"` (an instant change, as
  Omarchy's own Hyprland does).
- **Effect.** `workspaceEffect` plays a shader over that change, and `canvasEffect`
  over going out to the canvas and back. Both take the same names, `none` for nothing
  and, for the canvas, `zoom` for its plain flight (the default there): `glitch`,
  `pixel`, `dither`, `tape`, `slats`, `prism`, `facet`, `ripple`, `dots`, `swirl`,
  `tube` and `warp` ([`shaders.ts`](shaders.ts)). `warp` plays only to the canvas and
  back; asked of a workspace change it plays nothing. Over a fade or no motion the
  workspace changes under the effect, at its height. Or write GLSL in the config:
  `vec4 paint(vec2 p)`, with `backdrop(p)` the screen at `p` and `go` the play from 0 to 1.
  `effectSpeed` plays all of them, and the camera's flight, slower or faster.
- **Windows.** `openEffect` and `closeEffect` take `pop` (Omarchy's own), `decode`,
  `mosh`, `burn`, `ember`, `melt`, `scan`, `shatter`, `drop`, `vortex`, `blinds` and
  `genie`, or GLSL: `vec4 effect(vec2 p)` with `content(p)` the window at `p`, `size`
  and `t` from 0, whole, to 1, gone ([`effects.ts`](effects.ts) says what a shader is given).
  A shader that does not compile is reported and the window is drawn plain.
- **The canvas.** `Super+S` goes out and back (the bar's canvas button, and a pinch
  in, too). On it the ground pans when dragged, `Super+scroll` zooms, `Super+0` fits
  everything, windows float where they are put, and everything on it floats.
  `Super+Alt+S` sends the focused window there, or brings it back.
- **Selecting.** `Super+drag` from the ground draws a box, with the paper out or
  away; a strip by it offers Copy (the picture of it to the clipboard), Send to Claude
  (Claude Code in a new terminal beside it, with that picture to look at; `claude`
  and `claudeDirectory` say what runs, and where), and, for windows in the box,
  Tiles and Scroll, which make the next workspace of them, with the view going in.
  Windows in the box are marked and move together. `Escape`, a press on the ground
  or the next stroke of the pen lets the selection go.
- **Paper.** `Super+P` takes it out; drawings are inked in the theme's colors by
  role (text, red, yellow, green, blue, magenta), so a new theme recolors them.
  Put away, they stay on the ground under the windows as pictures.

## The shell's surfaces

One surface is open over the desktop at a time (launcher, menu, panel, control
center, app grid, key list, clipboard, emoji, capture, paper); opening another
replaces it and `Escape` closes it.

### Bar

From the left: the Omarchy mark (opens the menu; a right click opens a terminal);
the workspaces, the one in view showing its layout's mark (a click steps the
layout; the wheel changes workspace); the canvas button; then, in the middle, the
indicators and the clock; on the right the machine's state.

- **Indicators**, shown while on, or while the pointer is on the group: screen
  recording (while one runs, a chip by the clock counts and stops it), night
  light, silenced notifications, and Stay Awake (the mug; only where the compositor
  keeps the idle time).
- **Clock**: a click opens the calendar, a right click changes the format, a
  middle click opens a terminal to set the time zone.
- **Status items**, in this order: the machine's load (a click opens a monitor in
  a floating terminal; hovering shows the numbers), the remote view (only where the
  session can be attached to, or while someone is), the control center, Bluetooth
  (a right click switches it), audio (the wheel changes the volume, a right click
  mutes the output and the input), network, and the battery on machines that have
  one (a right click shows the percentage).
- When the screen is too narrow, items give way in a set order: the clock's weekday,
  then empty workspaces (highest first), then status items (least needed first).
- Tooltips say after a moment's rest what an item does not already show. A fullscreen
  window or `Super+Shift+Space` sends the bar away and gives its room back.

### Panels

Under a bar item, one at a time; `Tab` and `Shift+Tab` (or a press on another
item) switch between them. **Audio**: output and input levels and devices, and
each playing application's own level. **Bluetooth**: the radio, connected, paired
and nearby devices (it scans while open). **Network**: the connection, ping, loss,
traffic, the IP address and gateway (a press copies), the Wi-Fi networks in reach
and a password field for a new one. **Power**: charge, health, time left, the last
24 hours, the charge limit where the machine has one, and the power profile.
**Calendar**: the month, with ISO week numbers. **Remote**: attached devices and
the addresses to attach from. The system's state is read from PipeWire, BlueZ and
NetworkManager (`nmcli`).

### Control center

`Super+N`, or the last bar item: a panel in from the side with Wi-Fi and Bluetooth
(each with a way on to its list), the night light and do not disturb, a picture or
a recording of the screen, volume and brightness, what is playing (MPRIS) with its
controls, a timer (preset lengths; it counts down on the bar beside the clock and
tells with a notification when it is up; one at a time), the last things copied,
the machine's processor, memory, disk and network, and the notifications that came.

The night light is the shell's own: a shader over the whole screen that warms it,
as hyprsunset does Omarchy's; on, it is 4000 K, and the slider takes it warmer or
cooler. Pictures and recordings are taken without it.

### Notifications

The shell is the notification server: it owns `org.freedesktop.Notifications` on
the session bus through [`system/notifyd.py`](system/notifyd.py), a small Python
process (needs PyGObject) that the world starts, supervises and replaces on a reload.
If another server (mako, say) already has the name, applications' notifications go
there and the shell logs it.

Supported, as the Desktop Notifications spec 1.2 names them: capabilities
`actions`, `body`, `body-markup` (`<b>`, `<i>`, `<u>` and links), `icon-static` and
`persistence`; replacing a notification by id; `CloseNotification`; the hints
`urgency`, `value` (a progress bar), `image-data`, `image-path`, `desktop-entry`,
`category`, `transient`, `resident`, the synchronous-stack tags
(`x-canonical-private-synchronous`, `x-dunst-stack-tag`, `synchronous`,
`private-synchronous`) and Omarchy's `omarchy-glyph`; actions as buttons, with a
click on the card running the default. Sound and animated icons are not among the advertised capabilities.

Cards hang from the top right grouped in a deck per application, newest on top.
Timeouts are Omarchy's: by urgency, a sender's own up to a limit, critical until
dismissed, all held while the pointer is over the cards. Do not disturb and a
fullscreen window keep new cards off the screen and send them to the history,
which the control center lists. Left click runs a card's action or brings the
sender's window forward; right or middle click dismisses it. The keys are in
[Keys and pointer](#panels-menus-and-surfaces). The shell's own messages (the
layout changed, a width saved, a timer up) use the same cards.

### OSD

The volume, brightness, keyboard backlight, microphone mute, track and silenced
notifications are said once, low on the screen, by one card that the next change
takes over. It takes no pointer or keys. See [Media and hardware keys](#media-and-hardware-keys).

### Launcher, menu and app grid

- **Menu** (`Super+Space`, or the mark on the bar): Omarchy 4.0's menu of menus,
  by its names and order. Typing searches everything under the open menu and, at
  the top, the installed applications. `Return` or `Right` runs an entry or enters
  a submenu; `Left`, or `Backspace` with nothing typed, goes back; `Escape` clears
  the search, then closes. Holding `Alt` shows Reboot to BIOS in place of Reboot.
  An entry that cannot be taken back asks first. Entries: Apps, Appearance (Theme,
  Background, Menu Bar's backdrop, Workspace Layout), Trigger (toggles for Stay
  Awake, notifications and night light; Emoji; Clipboard History; Capture; Draw on
  the Canvas), Setup (Security, Git, Network), Update (Omarchy, Channel, Hardware
  restarts, Firmware, Password, Time), Learn, and System (About, Lock, Suspend,
  Hibernate, Logout, Reboot, Shutdown; `Super+Escape` opens this one). Setup, Update and
  some Learn entries are there only where Omarchy is installed; System's entries only
  where they can be used (see Power menu).
- **Launcher**: type to find an application or one of the shell's own commands
  (Terminal, Themes, Next Theme, Clipboard History, Keybindings, Screenshot,
  Next Layout, the panels, About); type arithmetic (`1920*1080/2`, `2^10`,
  `sqrt(2)`, `15% of 240`) for its result, which nothing ever runs as code. Nothing
  typed lists the applications launched most recently first. It is reached from the
  menu's Apps and, on a phone, from the dock.
- **App grid** (`Super+Alt+Space`, and the dock's apps button): every app on a
  grid. Type to narrow it; arrows, `Tab`, `Home`, `End` and the page keys move;
  `Return` launches; `Escape` clears, then closes. A right click has Open and Keep in Dock.
- **Key list** (`Super+K`): see above; typing keeps the rows that match.

### Clipboard history and emoji

`Super+Ctrl+V`: the newest 100 entries, kept across restarts, the selected one in
full beside the list. `Return` pastes into the window that had the keyboard
(it presses `Shift+Insert` there); `Shift+Return` only copies; `Alt+Return` opens
a link or a path; `Delete` forgets the entry and `Shift+Delete` all of them, after
asking. `Super+Ctrl+E`: emojis found by their keywords, Omarchy's own list (read
where Omarchy is installed; without it the picker says it has none); `Return` or a
click pastes the emoji and leaves it out of the history. On a compositor that cannot
send keys both copy instead.

### Capture

Described under [Capture keys](#capture-keys): a viewfinder where what is out of the
frame loses its color, with a loupe at the pointer. A picture is saved and
copied, and flies to a card in the corner (Open, Edit); a recording is made by
`ffmpeg` as H.264 MP4 and shown on the same card (Open, Cut); its area keeps an
edge and the bar a chip while it runs. A recording of a screen larger than
2560 by 1440 is recorded at half size each way. Color copies
the pixel as hex; Text is read by `tesseract` and QR Code by `zbarimg`, and what
they read is copied.

### Lock and idle

`Super+Ctrl+L`, or System, Lock in the menu. Every output is covered: the desktop
shows as a binned, two-colour picture with no text legible, over it the time, the
date and a password field showing a dot per character, "Checking…" while PAM
answers and the attempt count after a failure. The keyboard is held and every
press of the pointer stops there.

The password is checked as Omarchy's lock checks it: by PAM, through the
`omarchy-lock-password` service where Omarchy installed one (`system-auth`
elsewhere), in a process of its own ([`system/pamcheck.py`](system/pamcheck.py)),
so `pam_unix`'s pause and `pam_faillock`'s count hold. Where PAM cannot be asked,
it asks PAM's own `unix_chkpwd` for the caller's own account, with the same
pause added. If `OMARCHY_LOCK_PHRASE` is set and not empty that phrase is the
password instead and neither is asked (the log says so at every lock). With no way
to check a password the shell does not lock, and says so. What is typed is never
logged or stored. Where the compositor supports `session-lock` it holds the session
locked too, so no window hears a key and the session stays locked if the shell dies;
elsewhere the lock is the shell's, as strong as the shell. Being locked survives a
reload or restart of the shell.

Idle: after `idleLock` seconds without input the session locks (0 never). A window
that asks to stay awake, an application holding `org.freedesktop.ScreenSaver`, or Stay
Awake (`Super+Ctrl+I`, the mug on the bar, or the menu) holds it off; Stay Awake is
Omarchy's own file `~/.local/state/omarchy/indicators/stay-awake`, so `omarchy toggle
idle` works here too. Under the lock, `idleBlank` seconds after it comes, or after
the last input, the displays go dark (where the compositor has `output-power`); any
input lights them.

### Dock

At the bottom of the screen, after Omarchy 4.0's dock: the apps button (the app
grid), the pinned apps (`dock.pinned`, by desktop id; one not installed is left out),
then running apps that are not pinned, then minimized windows. Click brings an app's
window forward and round its windows on more clicks; middle click opens another;
right click has the app's menu (New Window, Keep or Remove from Dock, Quit); an icon
dragged along the dock moves and pins it. It floats over windows and reserves no
space. `dock.visibility` says when it is out; a fullscreen window covers it and a
maximized one sends it away. What the menus change is remembered over the config.

### Themes and backgrounds

The palettes are Omarchy's own ([`themes.ts`](themes.ts), built in). `Super+Ctrl+T`
lists them with a live preview on the whole desktop; `config.theme` is where a
fresh session starts, and the one picked since is remembered. A theme change
recolors running terminals too (by writing the color sequences to their ttys),
fading each from the frame it shows. Wallpapers: the user's own in
`~/.config/omarchy/backgrounds/THEME/`, then the theme's from where Omarchy
installed them (a theme of the user's in `~/.config/omarchy/themes` over them), and
without Omarchy those `scripts/fetch-omarchy` fetched. The one chosen for each theme
is remembered; videos are not played. `Super+Ctrl+Space` picks, `Super+Ctrl+W` steps
to the next, and the change wipes across every workspace at once.

### Power menu

The System menu (`Super+Escape`): Lock, Suspend, Hibernate, Logout, Reboot, Shutdown,
with About; entries that cannot be taken back ask first, Cancel chosen to begin with. Some
show only where they can be used, as on Omarchy: About where `fastfetch` is installed;
Suspend unless `omarchy-toggle-enabled suspend-off` or `omarchy-sleep-disabled` says it
is off; Hibernate only where `omarchy-hibernation-available` says a resume swap is set up
(and sleep is not disabled), so on most machines, and on any without Omarchy's scripts, it
is not there; Reboot to BIOS (Alt on Reboot) only on a UEFI machine. The Power panel
(`Super+Ctrl+P`) is the battery and the power profile, not a power-off menu.

### A phone

Start with `--remote PORT` and open the address in a browser (the Remote panel
lists the addresses, and the bar shows who is attached). On a screen narrower than
a phone's the bar grows and a dock appears at the thumb ([`Dock.tsx`](Dock.tsx):
the launcher, the windows of the workspace to page through, and close), windows
page one at a time, notifications sit at the bottom, and tile handles are off. The page is
"Omarchy Remote" in the browser's tab and as an installed app, under the Omarchy mark
once `scripts/fetch-omarchy` has drawn its icons.

## Configuration

Everything is in [`config.ts`](config.ts), as Omarchy's `looknfeel.lua`, `input.lua`
and `shell.toml` set it. Save it while the world runs and the desktop follows:
windows glide to the new gaps, corners and borders retune, the bar resizes. Options
with an environment override are in [Environment](#environment); the override wins.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `theme` | theme id | `"tokyo-night"` | The theme a fresh session starts in. Env `OMARCHY_THEME` |
| `gapsIn`, `gapsOut` | number | 5, 10 | Between tiles; between tiles and the screen's edges |
| `border` | number | 2 | Window border width |
| `rounding` | number | 0 | Corner radius of windows and panels |
| `resizeOnBorder` | boolean | `true` | Drag tile borders and floating edges to resize, as Hyprland's `resize_on_border` |
| `borderGrabArea` | number | 8 | How far past a floating window's border its grab band reaches (`extend_border_grab_area`) |
| `resetOnDoubleClick` | boolean | `true` | A double click on a line puts it back halfway |
| `blur` | number | 12 | How much what is behind a see-through window blurs |
| `openEffect`, `closeEffect` | window effect | `"decode"`, `"mosh"` | How a window arrives and leaves. Env `OMARCHY_OPEN_EFFECT`, `OMARCHY_CLOSE_EFFECT` |
| `workspaceMotion` | `"slide"` \| `"fade"` \| `"none"` | `"slide"` | How the screen gets from one workspace to the next. Env `OMARCHY_WORKSPACE_MOTION` |
| `workspaceEffect` | switch effect | `"none"` | Effect over a workspace change. Env `OMARCHY_WORKSPACE_EFFECT` |
| `canvasEffect` | switch effect | `"zoom"` | Effect over going out to the canvas and back. Env `OMARCHY_CANVAS_EFFECT` |
| `effectSpeed` | number | 1 | Speed of all effects and the camera's flight. Env `OMARCHY_EFFECT_SPEED` |
| `barHeight` | number | 26 | The bar's height at font size 12; it grows with the font |
| `barBackground` | `"glass"` \| `"clear"` \| `"solid"` | `"glass"` | What is behind the bar's items; a double click on empty bar steps it for the session. Env `OMARCHY_BAR_BACKGROUND` |
| `font` | string | `"JetBrainsMono Nerd Font"` | The shell's font (terminals too) |
| `fontSize` | number | 12 | The size everything else is measured from. Env `OMARCHY_FONT_SIZE` |
| `glass` | boolean | `true` | Popups, menus and the launcher as frosted glass; false is Omarchy's flat opaque. Env `OMARCHY_GLASS=0` |
| `depth` | boolean | `true` | Floating things cast a soft shadow. Env `OMARCHY_DEPTH=0` |
| `reducedMotion` | boolean | `false` | Everything the shell animates happens at once. Env `OMARCHY_REDUCED_MOTION=1` |
| `workspaces` | number | 6 | Workspaces the bar always shows; six make a 3 by 2 grid |
| `terminal` | string | `"foot"` | The terminal program |
| `browser` | string[] | `["chromium", "google-chrome-stable"]` | What `Super+Shift+B` starts: the first installed |
| `files` | string[] | `["folio", "nautilus"]` | What `Super+Shift+F` starts: the first installed |
| `claude` | string[] | `["claude", "Look at {picture} and …"]` | The command Send to Claude runs in a new terminal; `{picture}` is the selection's picture |
| `claudeDirectory` | string | `"~"` | Where it runs |
| `terminalFontSize` | number | 9 | Terminal font size |
| `terminalOpacity` | number | 0.94 | How see-through terminals are |
| `windowOpacity` | `"own"` \| `"omarchy"` | `"own"` | Which windows are drawn see-through; see [Window rules](#window-rules) |
| `input` | object | see [Input](#input) | Keys, cursor and touchpads |
| `idleLock` | seconds | 300 | Idle time before the screen locks; 0 never. Env `OMARCHY_IDLE_LOCK` |
| `idleBlank` | seconds | 5 | Under the lock, time before the displays go dark; 0 never. Env `OMARCHY_IDLE_BLANK` |
| `dock.visibility` | `"always"` \| `"first-app"` \| `"hidden"` \| `"off"` | `"first-app"` | When the dock is out: `first-app` on an empty workspace and again while the pointer is at the screen's bottom; `hidden` only while it is there. Env `OMARCHY_DOCK_VISIBILITY` |
| `dock.background` | `"auto"` \| `"glassy"` \| `"none"` | `"auto"` | Its shelf: `auto` is glassy once the workspace has a window; `none` leaves the icons bare |
| `dock.pinned` | string[] | `folio`, `omarchy-browser`, `omarchy-terminal`, `omarchy-agent`, `omacalc`, `omawrite`, `cliamp`, `Game Vibes` | Its apps by desktop id, in order |

## Input

`input` in the config is Omarchy's `input.lua`, applied as the world starts and
again when `config.ts` is saved:

| Option | Default | Meaning |
| --- | --- | --- |
| `repeatRate` | 40 | Key repeats a second |
| `repeatDelay` | 250 | Milliseconds before a held key repeats |
| `numlock` | `true` | Num Lock starts on |
| `hideCursorOnKey` | `true` | A key hides the cursor until the pointer moves |
| `tapToClick` | `true` | Tap to click on a touchpad |
| `clickfinger` | `true` | Two fingers click right, three middle |
| `touchpad.naturalScroll`, `touchpad.scrollFactor` | `true`, 0.4 | The touchpad's scrolling |
| `mouse.naturalScroll`, `mouse.scrollFactor` | `false`, 1 | A mouse's scrolling |
| `naturalScroll`, `scrollFactor` | `true`, 0.4 | The touchpad's too, for a compositor that cannot set devices apart (a mouse then keeps its defaults) |

Natural scrolling is on because the user's `~/.config/hypr/input.lua` turns it on over Omarchy's off.

The keyboard's layout and options (Caps Lock as Control) are the session's
`XKB_DEFAULT_LAYOUT` and `XKB_DEFAULT_OPTIONS`, which the compositor reads; there is no layout
option in `config.ts`.

Per-window scroll: a rule's `scrollTouchpad` in [`rules.ts`](rules.ts) multiplies a
window's touchpad scrolling. Omarchy's are there for terminals (Alacritty, kitty
and foot 1.5, Ghostty 0.2), including TUIs started from them.

The pointer follows the keyboard as Hyprland's does under Omarchy
([`Input.tsx`](Input.tsx)): it goes to the middle of the window a key moved the
keyboard to (`Super+Arrows`, `Alt+Tab`, a swap, a change of workspace), where the
compositor can warp it, and never on the canvas, for a swipe, when a window opens
or closes, or when it is already in the window.

## Files

| | |
| --- | --- |
| [`../omarchy.tsx`](../omarchy.tsx) | The world: the shell's parts in order. Also exports the remote view's identity |
| [`config.ts`](config.ts) | The options above |
| [`style.ts`](style.ts), [`ui.tsx`](ui.tsx), [`launcher/ink.ts`](launcher/ink.ts) | The design system: Omarchy's sizes, colors and motion from a palette; labels, glyphs, cards, rows, buttons, sliders |
| [`themes.ts`](themes.ts), [`backgrounds.ts`](backgrounds.ts) | Omarchy's palettes; wallpapers per theme and the wipe from one to the next |
| [`session.tsx`](session.tsx) | The theme, the one open surface, notifications, what is remembered |
| [`Keys.tsx`](Keys.tsx), [`Apps.tsx`](Apps.tsx), [`Hotkeys.tsx`](Hotkeys.tsx) | Every binding and the list the key screen shows; the launch-or-focus app keys; the key screen |
| [`Input.tsx`](Input.tsx) | The `input` options, and the pointer following the keyboard |
| [`rules.ts`](rules.ts), [`layouts.ts`](layouts.ts), [`LayoutItem.tsx`](LayoutItem.tsx) | Window rules; dwindle, master, floating and scroll, and converting between them; the layout's mark on the bar |
| [`Desk.tsx`](Desk.tsx), [`Resize.tsx`](Resize.tsx) | The numbered workspaces and the camera, lifting and dropping tiles, minimized windows; the lines and edges dragged to resize |
| [`Transitions.tsx`](Transitions.tsx), [`effects.ts`](effects.ts), [`shaders.ts`](shaders.ts) | The motion and effect of a change of workspace or of the canvas; window open and close effects; the shell's shaders, including the lock's |
| [`Canvas.tsx`](Canvas.tsx), [`Ground.tsx`](Ground.tsx), [`Grouping.tsx`](Grouping.tsx), [`Paper.tsx`](Paper.tsx) | The canvas workspace and the ground; selecting and grouping on it; the paper |
| [`Bar.tsx`](Bar.tsx), [`popups/`](popups), [`Center.tsx`](Center.tsx), [`Timer.tsx`](Timer.tsx) | The bar; the panels (audio, Bluetooth, network, power, calendar, remote); the control center and night light; the timer |
| [`Notifications.tsx`](Notifications.tsx), [`Osd.tsx`](Osd.tsx) | The cards and their keys; the OSD and the media keys |
| [`Menu.tsx`](Menu.tsx), [`Launcher.tsx`](Launcher.tsx), [`AppGrid.tsx`](AppGrid.tsx), [`Clipboard.tsx`](Clipboard.tsx), [`Emojis.tsx`](Emojis.tsx), [`Confirm.tsx`](Confirm.tsx) | The centered surfaces and the confirmation they ask |
| [`launcher/`](launcher) | What those stand on: the card (`Overlay.tsx`, `Picker.tsx`, `PickList.tsx`, `Row.tsx`), matching (`fuzzy.ts`), the calculator (`calc.ts`), actions shared by the menu and launcher, Omarchy's commands (`omarchy.ts`), desk actions (`desk.ts`) |
| [`DesktopDock.tsx`](DesktopDock.tsx), [`dockModel.ts`](dockModel.ts), [`Dock.tsx`](Dock.tsx) | The desktop's dock; what it and the app grid work out without drawing; the dock a phone gets |
| [`Capture.tsx`](Capture.tsx), [`system/recorder.ts`](system/recorder.ts), [`system/pngencode.ts`](system/pngencode.ts) | Pictures and recordings: the viewfinder, the card, the recording's edge and chip; `ffmpeg`; PNGs made off the event loop |
| [`Lock.tsx`](Lock.tsx), [`Idle.tsx`](Idle.tsx), [`Blank.ts`](Blank.ts), [`system/pamcheck.py`](system/pamcheck.py) | The lock; locking on idle and Stay Awake; the displays going dark under it; the PAM check |
| [`system/`](system) | State and actions behind the shell: `audio.ts` (PipeWire), `bluetooth.ts` (BlueZ), `network.ts` (NetworkManager), `usage.ts`, `notifications.ts` with `notifyd.py` (the notification server), `remote.ts`, `levels.ts` (what the media keys change), `kept.ts`, `panel.ts`, `glyphs.ts`, `exec.ts`, `fixtures.ts` |
| [`terminal.ts`](terminal.ts), [`about/`](about) | Terminals in the theme's colors; `fastfetch` as Omarchy's About |
| [`Dev.tsx`](Dev.tsx) | Pictures of the screen on request, for tests |
| `assets/` | What `scripts/fetch-omarchy` fetches (wallpapers, the mark, fonts, fastfetch's files) and the remote view's icons; not kept in the repository |

The world is built on shared engines in `examples/`: [`meta/`](../meta) (the
workspaces as rooms, their reducer, camera and keys), which runs each room as a
Hyprland-style tiler ([`hypr/`](../hypr): dwindle and master) or a niri strip
([`niri/`](../niri): the scroll layout); [`canvas/paper/`](../canvas/paper) (the
Excalidraw paper); and [`lib/`](../lib) (`lib/system/` reads the battery,
brightness, volume, clock, power profile, applications and media).
The compositor's features the world relies on (`session-lock`, `idle`,
`idle-inhibit`, `output-power`, `warp-window`, `set-input`, `Reserve`, pointer,
wheel and gesture bindings) are described in [`docs/GUIDE.md`](../../docs/GUIDE.md).

## Performance

How long the world (this node process) is busy between an input and the commit
that answers it. Measured on 2026-12-07 on a headless output at 1920×1200, 60 Hz
(one frame is 16.7 ms), with `PROSCENIUM_TRACE_DIRECTOR`; "warm" is the median of
nine repeats after the first.

| Interaction | First time | Warm |
|---|---|---|
| Menu open / close | 38 / 13 ms | 22 / 11 ms |
| App grid open | 35 ms | 17 ms |
| Clipboard open | 7 ms | 5 ms |
| Emoji open | 38 ms | 23 ms |
| Keys list open | 13 ms | 11 ms |
| Panel open, by key / by click | 23 / 8 ms | 14 / 6 ms |
| Notification arrives | 7 ms | 4 ms |
| Themes list open | 62 ms | 45 ms |
| Control center open | 41 ms | 45 ms |
| Arrow key in the themes list, to its frame | | 5–19 ms |
| Workspace switch | 29 ms | 21 ms |
| Canvas, in / out | 33 / 22 ms | 20 / 23 ms |
| New terminal / closing it | 15 / 36 ms | 15 / 20 ms |
| Float, fullscreen | 8–14 ms | 8–10 ms |
| Pointer event while dragging a border / a lifted window / a slider | | 0.4 / 0.1 / 0.1 ms |

What is still over a frame, and why:

- **Themes list** draws about 700 nodes, every row twice for its cross-fade. Showing
  only the rows in view would bring it down.
- **Control center** draws about 440 nodes, 80 of them meter bars.
- **Workspace and canvas switches** lay the whole room out again.
- **Menu and emoji** are at the cost of creating their nodes and laying them out
  (about 1 µs per layout property, 3 µs per measured text).
- A theme change re-styles about 500 nodes: 27–35 ms warm, 57 ms the first time.
  The pickers move the highlight at once and preview the theme only after the
  selection has rested for 100 ms.

The menu is not kept mounted between opens: its entrance plays when its nodes are
created, its query resets and its keyboard grab exists only while it is shown.

## Known limits

- No layer-shell clients: this compositor does not serve them, so Omarchy's
  terminal screensaver, which is one, is not here (there is no screensaver
  tooltip on the Stay Awake mug either).
- The dock is at the bottom only; it has no position option.
- Up to ten workspaces. Master is in the menu but not in the
  `Super+L` cycle.
- Omarchy's menu entries that manage packages (Install, Remove) and those that drive
  Hyprland or Quickshell (Font, Icons, Windows, Branding, Animations, Share, Hardware,
  Screensaver, Snapshots and others) are left out; Setup and Update are shown only
  where Omarchy is installed.
- A three-finger swipe up (Omarchy's console) does nothing.
- Backgrounds that are videos are skipped.
- Networks that need a login the shell cannot ask for (802.1X) are left to the system's tools.
- Where the compositor lacks a feature (`session-lock`, `idle`, `idle-inhibit`,
  `output-power`, `warp-window`, `set-input`, sending keys to a window) the world
  falls back: a shell-only lock, displays that stay lit, no pointer warp,
  clipboard and emoji that copy instead of paste.
- Recording needs `ffmpeg`, Text `tesseract` and QR Code `zbarimg`; the notification
  server needs Python with PyGObject; the lock needs PAM or `unix_chkpwd`.
