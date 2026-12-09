# Proscenium

A Wayland compositor whose scene is a React program.

A TSX **world** declares windows, text, images, web pages, GLSL shaders, cameras, and input bindings. The C compositor (built directly on `wlroots 0.20` and GLES2) drives all animations, damage tracking, rendering, and input routing itself—so motion stays locked to display refresh regardless of what the TypeScript director is doing. Save any TSX file while the desktop runs and the scene updates live without restarting client windows.

**[Documentation Site](https://seungheonoh.github.io/proscenium/)** · **[Installation](docs/getting-started/installation.md)** · **[Running & Session Setup](docs/getting-started/running.md)** · **[Omarchy Desktop](docs/omarchy/overview.md)** · **[Writing Worlds](docs/GUIDE.md)**

Two completely different worlds running on the same Proscenium compositor—[**Deck**](examples/deck.tsx) (windows as a 3D fanned hand of cards) and [**Omarchy**](examples/omarchy.tsx) (tiling workspaces + infinite canvas shell):

![Deck world arranging live Wayland windows as a fanned hand of 3D foil cards](docs/public/images/deck-world.png)

![Omarchy Desktop tiled workspace running on Proscenium](docs/public/images/omarchy-desktop.png)

```tsx
import { Background, Window, useWindows } from "proscenium";

export default function World() {
  const windows = useWindows();
  return (
    <>
      <Background fill="#1f2328" grid={{ kind: "dots" }} pan />
      {windows.map((window, index) => (
        <Window
          key={window.id}
          window={window.id}
          x={80 + index * 40}
          y={80 + index * 40}
          movable
          resizable
        />
      ))}
    </>
  );
}
```

## Quick Start

Install native dependencies (`wlroots-0.20`, Wayland, `libinput`, Pango/Cairo, PipeWire, FFmpeg, OpenSSL, Meson >= 1.3, Node.js >= 22—see [Installation](docs/getting-started/installation.md) for Arch, Ubuntu/Debian, and Fedora commands), then build:

```sh
meson setup build/meson
ninja -C build/meson
(cd sdk && npm ci && npm run build)
(cd examples && npm ci)
```

Try the flagship **Omarchy Desktop** world nested inside your current session:

```sh
scripts/fetch-omarchy --install-fonts              # optional: wallpapers, mark, Nerd Font
build/meson/proscenium --script examples/omarchy.tsx
```

Install as a Display Manager session (GDM / SDDM / greetd) or run directly on a TTY:

```sh
sudo scripts/install-session --world examples/omarchy.tsx   # login screen entry
# or on a free TTY:
scripts/run-session examples/omarchy.tsx                    # systemd user unit
```

## Highlights

- **Live TSX Worlds & Safety**: Hot-reloads worlds cleanly while keeping Wayland clients alive. A crashing or missing director automatically falls back to a built-in cascade layout so windows remain usable.
- **[Omarchy Desktop + Infinite Canvas](docs/omarchy/overview.md)**: Complete [Omarchy](https://omarchy.org) environment with live tiling/floating/scrolling switching (`Super+L`), an infinite pan-and-zoom canvas workspace (`Super+S`), bar, dock, control center (`Super+N`), lock screen, and screen-share picker.
- **[Multi-Display & Hotplug](docs/omarchy/displays-and-remote.md)**: External monitor hotplug quick-setup bar, drag-to-arrange display modal (`Super+Shift+D`), per-output scaling/rotation/modes, and per-topology profiles in `~/.config/proscenium/displays.json`.
- **[Remote Browser Access](docs/omarchy/displays-and-remote.md#remote-browser-access)**: Built-in HTTPS H.264 streaming server (`--remote [ADDRESS:]PORT`) with hardware encoding (`VA-API`, `NVENC`, `V4L2`) and desktop/tablet/phone browser controls.
- **[Built-in Voice Assistant](docs/omarchy/voice.md)**: Gemini Live voice & vision overlay (`Super+Shift+V`) with interruption handling, rich visual cards, and desktop automation tools.
- **Embedded `<Web>` Nodes (Optional)**: Build Chromium Embedded Framework support with `scripts/fetch-cef`, `meson configure build/meson -Dweb=enabled`, and `sudo scripts/install-web-sandbox`.

## Example Worlds

| World | Description |
| --- | --- |
| [`examples/omarchy.tsx`](examples/omarchy.tsx) | Full Omarchy desktop shell with tiling, scrolling strip, infinite canvas, displays, remote access & voice |
| [`examples/hypr.tsx`](examples/hypr.tsx) | Hyprland-style tiling workspaces |
| [`examples/niri.tsx`](examples/niri.tsx) | Scrollable horizontal window strip |
| [`examples/deck.tsx`](examples/deck.tsx) | Windows arranged as playing cards |
| [`examples/shelf.tsx`](examples/shelf.tsx) | Windows arranged as books on a shelf |
| [`examples/cube.tsx`](examples/cube.tsx) | Workspaces on a rotating 3D cube |
| [`examples/meta.tsx`](examples/meta.tsx) | Rooms on an infinite canvas mixing Hypr, Niri, and Deck layouts |
| [`examples/canvas.tsx`](examples/canvas.tsx) | Zoomable canvas with minimap and [Excalidraw](https://github.com/excalidraw/excalidraw) paper |
| [`examples/herdr.tsx`](examples/herdr.tsx) | Tree-tab coding workspace with terminals, CodeMirror, Markdown/Mermaid/KaTeX, diffs, and ripgrep finder |
| [`examples/persona.tsx`](examples/persona.tsx) | Persona 3 Reload–styled shell (run `scripts/fetch-persona` first) |

## Documentation

Preview the full documentation site locally with VitePress:

```sh
(cd docs && npm ci && npm run dev)
```

- **Getting Started**: [Installation](docs/getting-started/installation.md) · [Running Proscenium](docs/getting-started/running.md) · [Quickstart & First World](docs/getting-started/quickstart.md) · [Troubleshooting & Hardware](docs/getting-started/troubleshooting.md)
- **Omarchy Desktop**: [Overview & Keybindings](docs/omarchy/overview.md) · [Displays & Remote Access](docs/omarchy/displays-and-remote.md) · [Voice Assistant](docs/omarchy/voice.md) · [Configuration](docs/omarchy/configuration.md)
- **Developer Guides**: [Writing Worlds (SDK Guide)](docs/GUIDE.md) · [Generated UI & Assistant](docs/GENUI.md) · [Generated UI Design](docs/GENUI-DESIGN.md)
- **Architecture & Specs**: [Director Protocol](docs/PROTOCOL.md) · [Compositor Design](docs/DESIGN.md) · [Shader Decorations](docs/SHADERS.md) · [Motion System](docs/MOTION.md)

## Testing

```sh
meson test -C build/meson                             # renderer, media worker & portal bridge
(cd sdk && npm test)                                  # React/TSX SDK unit & layout tests
tests/headless.sh examples/hypr.tsx tests/hypr.drive  # virtual input + pixel-exact damage check
```
