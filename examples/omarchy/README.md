# Hyprland & Omarchy Desktop Suite (`examples/omarchy.tsx`)

A multi-architecture Linux desktop showcase built on Proscenium's Wayland compositor, `proscenium/ui`, compositor-side `spring()` physics, and zero-idle-cost GLSL ES 1.00 shaders.

## Shell Architectures (`Alt+1` – `Alt+4` or `Alt+M`)

| Key | Shell | Visual Identity |
| --- | --- | --- |
| `Alt+1` | **Caelestia Shell** | Concave picture-frame bezel (`caelestiaFrameShader`) + vertical MD3 rail + 6 wallpaper-adaptive palettes |
| `Alt+2` | **Illogical Impulse (end-4)** | Concave-fillet top bar (`end4BarFrameShader`) + floating bottom pill dock + adaptive MD3 palettes |
| `Alt+3` | **HyprGlass** | Optical Crystal Liquid Glass (`crystalGlassShader`) top pills, dock, popovers, OSD, and Canvas HUD/Minimap |
| `Alt+4` | **Omarchy** | Sharp `0px` 28px Waybar + 6 developer themes (Tokyo Night, Catppuccin, Rosé Pine, Gruvbox, Nord, Matte Black) + dot-grid backdrop |

## Layout & World Modes (`Super+L` to cycle, `Super+I` / `Alt+I` for Canvas)

- **Dwindle & Master-Stack:** Real tiled Wayland windows with zero-lag (`instant`) plain-mouse split dividers, `Super/Alt+Left-Drag` swap highlights, `Super/Alt+Right-Drag` live resize, floating windows (`Super+V`), fullscreen (`Super+F`), and 5 horizontally sliding workspaces.
- **Niri Strip:** Horizontal scrolling column layout with vertical splits (`Super+,` / drag inside a column to stack, drag near edge for new column), live glowing drop-target highlights (`VERTICAL SPLIT` / `NEW COLUMN`), zero-lag column width (`ew-resize`) & vertical split height (`ns-resize`) handles, column width presets (`Super+R`), and **vertical workspaces** (`Super+Up/Down` navigates column tiles then workspaces).
- **Infinite Canvas World (`CanvasWorldView`):** Full Proscenium Canvas World ported natively inside all 4 shells:
  - **Pan & Zoom:** Drag empty plane to pan with momentum, `Super+Wheel` / `Ctrl+Wheel` / 2-finger pinch to zoom (`12%`–`350%`), interactive themed `CanvasMinimap` (click/drag to scrub camera at 0ms lag), and bottom `CanvasHudPill`.
  - **Selection, Decks & 3D Fanning:** `Super+Drag` / `Alt+Drag` on empty canvas (or click `SELECT`) draws a rubber-band selection box (`Deck | Hyprland | niri`). `Super+S` stacks/spreads decks; `Alt+Tab` fans a deck in 3D; drag windows onto each other to join a stack.
  - **Enterable Hyprland & Niri Rooms:** Group selected windows into a live **Hyprland** or **niri** room right on the canvas. Drag windows into/out of rooms, drag whole rooms around, enter a room (`Super+E` or click Enter) with full native Hyprland/niri bindings and bottom `RoomTouchBar`, and exit (`Super+Escape` / pinch-out / Leave).
  - **Spatial Arrangement:** Magnetic pushing (`Super+M` / `Super+Shift+M`), alignment snap guides (`Super+G`), Undo (`Super+Shift+Z`), Tidy (`Super+A`), Fit All (`Super+0`), Reset 100% (`Ctrl+0`), and column presets (`Ctrl+Alt+1..3`).
  - **Optional 3D Latency Ridgeline (`Super+X` or `LATENCY`):** 24-layer depth-occluded GLSL request latency terrain with pointer-interactive p99 anomaly spikes (unmounts to 0% idle GPU when toggled off).

## Shell Chrome & Utilities

- **Isolated-Leaf Bars (`Bars.tsx`):** `ClockLeaf`, `MetricsLeaf` (`/proc` 24-sample rolling sparkline), and `VolumeLeaf` (real PipeWire `useVolume()`) isolate updates so bars don't re-render the desktop. Screen-level `FloatingBarTip` prevents pill-width tooltip truncation.
- **Anchored Popovers (`Popovers.tsx`):** Calendar + Night Light / Dim Inactive, live System Monitor sparklines, PipeWire Audio slider/presets, and Control Center (layout switcher, 5 zero-idle-cost GPU optical window spawn shaders, wallpaper/Omarchy theme grids, gap/radius sliders, open windows, clipboard history).
- **Full-Screen Overlays (`Overlays.tsx`):** 5-workspace live `<Mirror>` Overview (`Super+O`), fuzzy Apps + inline Math Launcher (`Super+Space` / `Super+D`), Shell & Theme Studio (`Alt+M`), single-line 4-pill `SwayOsd`, and right-click / title-pill `<Menu>`.

## File Map

- `examples/omarchy.tsx` — Main compositor entry, workspaces, tiled/Niri window management, shortcuts, and chrome orchestration.
- `examples/omarchy/CanvasWorldView.tsx` — Full Canvas World integration (selection, stacks/fanning, Hyprland/Niri rooms, magnetic arrangement, optional Latency Ridgeline).
- `examples/omarchy/CanvasWidgets.tsx` — Isolated `useCamera()` `CanvasMinimap`, `CanvasHudPill`, and fit/grid geometry helpers.
- `examples/omarchy/niriLayout.ts` — Pure Niri column/vertical-stack layout, scroll fitting, and drop-target calculation.
- `examples/omarchy/Bars.tsx` — All 4 shell architectures, isolated telemetry leaves, and screen-level hover tooltips.
- `examples/omarchy/Popovers.tsx` — Anchored Calendar, System Monitor, Audio, and Control Center popovers.
- `examples/omarchy/Overlays.tsx` — Live Workspace Overview, Apps & Math Launcher, Shell & Theme Studio, SwayOSD, and toasts.
- `examples/omarchy/themes.ts` — Shell specs, 6 MD3 wallpaper palettes, 6 Omarchy global developer themes, and `foot` color themes.
- `examples/omarchy/glass.ts` — Zero-idle-cost GLSL shaders (`caelestiaFrameShader`, `end4BarFrameShader`, `crystalGlassShader`).
- `examples/omarchy/showpieceShaders.ts` — Interactive 3D Latency Ridgeline GLSL shader.
- `examples/omarchy/system.ts` — `/proc` metrics sampler and frameless (`csd.preferred=none`) `foot` / `htop` / scratchpad launchers.

## Next / Planned Cleanup

- **Unify Hyprland & Niri windowing engines:** Consolidate the standalone tiled/Niri layout logic (`examples/omarchy/niriLayout.ts` + `examples/omarchy.tsx`) with the shared `examples/hypr/` and `examples/niri/` engines already used inside Canvas Rooms so there is a single windowing implementation both inside and outside Canvas mode.

## Running

```bash
# Typecheck
./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit

# Headless remote preview on port 8455
GDK_PIXBUF_MODULE_FILE=$PWD/build/pixbuf-loaders.cache \
GBM_BACKENDS_PATH=/usr/lib/x86_64-linux-gnu/gbm \
./build/meson/proscenium --headless --size 1440x900 --no-xwayland \
  --remote 0.0.0.0:8455 --script examples/omarchy.tsx
```
