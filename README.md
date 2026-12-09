# Proscenium

[![CI](https://github.com/SeungheonOh/proscenium/actions/workflows/ci.yml/badge.svg)](https://github.com/SeungheonOh/proscenium/actions/workflows/ci.yml)
[![Docs](https://github.com/SeungheonOh/proscenium/actions/workflows/docs.yml/badge.svg)](https://seungheonoh.github.io/proscenium/)
[![License](https://img.shields.io/badge/License-BSD_3--Clause-blue.svg)](LICENSE)

A Wayland compositor whose scene graph is a React program.

A TSX **stage** declares windows, layouts, text, images, embedded web views, GLSL shaders, cameras, and input bindings. The C compositor—built directly on `wlroots 0.20` and GLES2—drives all animations, damage tracking, rendering, and input routing itself so motion stays locked to display refresh regardless of what the TypeScript director is doing. Edit and save any stage file while running and the desktop updates live without restarting client windows.

**[Documentation Site](https://seungheonoh.github.io/proscenium/)** · **[Installation](docs/getting-started/installation.md)** · **[Running & Session Setup](docs/getting-started/running.md)** · **[Quickstart & First Stage](docs/getting-started/quickstart.md)** · **[Writing Stages](docs/GUIDE.md)**

## Showcase

Every desktop look and window manager is just a React/TSX **stage** running on the same compositor and SDK—from a Balatro-inspired 3D card-hand switcher ([Deck](examples/deck.tsx)) to a full tiling and infinite-canvas desktop shell ([Omarchy](examples/omarchy.tsx)):

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](docs/public/images/deck-stage.png)
*`examples/deck.tsx` — Live Wayland windows arranged on a table and fanned as 3D foil cards.*

![Omarchy desktop stage with tiled windows running on Proscenium](docs/public/images/omarchy-desktop.png)
*`examples/omarchy.tsx` — A full tiling + infinite-canvas Omarchy desktop shell built on the same compositor.*

## A Minimal Stage

```tsx
import { Background, Window, useWindows } from "proscenium";

export default function Stage() {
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

## Architecture

```text
  React/TSX Stage (Node Director)              C Compositor (wlroots 0.20 + GLES2)
  ────────────────────────────────             ───────────────────────────────────
  sdk/  ·  examples/*.tsx                      src/compositor/ · src/stage/ · src/render/
  Hot-reloads TSX, computes Yoga               Runs animations, GLSL shaders, damage
  layout, reconciles the scene  ── NDJSON ──▶  tracking, input routing, PipeWire
                                ◀── socket ──  screencast, and H.264 remote stream
```

Because frame pacing and animations execute inside the C compositor, a crashing or reloading director falls back seamlessly to a built-in window cascade rather than dropping running Wayland clients.

## Quick Start

Install native dependencies (`wlroots-0.20`, Wayland, `libinput`, Pango/Cairo, PipeWire, FFmpeg, OpenSSL, Meson >= 1.3, Node.js >= 22—see [Installation](docs/getting-started/installation.md) for Arch, Ubuntu/Debian, and Fedora commands), then build:

```sh
meson setup build/meson
ninja -C build/meson
(cd sdk && npm ci && npm run build)
(cd examples && npm ci)
```

Try any stage nested inside your current Wayland or X11 session:

```sh
build/meson/proscenium --script examples/deck.tsx

# Or fetch optional Omarchy wallpapers & fonts and launch the Omarchy stage:
scripts/fetch-omarchy --install-fonts
build/meson/proscenium --script examples/omarchy.tsx
```

Install as a Display Manager login session (GDM / SDDM / greetd) or launch on a TTY:

```sh
sudo scripts/install-session --stage examples/omarchy.tsx   # login screen entry
# or on a free TTY:
scripts/run-session examples/omarchy.tsx                    # systemd user unit
```

## Highlights

- **Live TSX Stages & Crash Isolation**: Hot-reloads stages without restarting Wayland clients; error boundaries (`Guard`) and a compositor fallback cascade protect live windows during edits.
- **Shaders & Smooth Motion**: Window borders, blur, transitions, and full-screen effects are composable GLSL shaders evaluated directly inside the compositor.
- **[Multi-Display & Hotplug](docs/omarchy/displays-and-remote.md)**: External monitor hotplug detection, drag-to-arrange layout UI (`Super+Shift+D`), per-output scaling/rotation/modes, and per-topology profiles in `~/.config/proscenium/displays.json`.
- **[Remote Browser Access](docs/omarchy/displays-and-remote.md#remote-browser-access)**: Built-in HTTPS + low-latency H.264 streaming server (`--remote [ADDRESS:]PORT`) with hardware encoding (`VA-API`, `NVENC`, `V4L2`) and remote desktop/touch input.
- **[Omarchy Desktop + Voice Assistant](docs/omarchy/overview.md)**: Full Omarchy environment with live tiling/floating/scrolling layouts, an infinite pan-and-zoom canvas, Control Center, Lock screen, Share picker, and Gemini Live voice/vision assistant (`Super+Shift+V`).
- **Embedded `<Web>` Nodes (Optional)**: Chromium Embedded Framework support via `scripts/fetch-cef`, `-Dweb=enabled`, and `sudo scripts/install-web-sandbox`.

## Included Stages

| Stage | Description |
| --- | --- |
| [`examples/deck.tsx`](examples/deck.tsx) | Windows arranged like playing cards in a 3D fanned hand |
| [`examples/omarchy.tsx`](examples/omarchy.tsx) | Full Omarchy desktop shell with tiling, scrolling strip, infinite canvas, displays, remote access & voice |
| [`examples/hypr.tsx`](examples/hypr.tsx) | Hyprland-style tiling workspaces |
| [`examples/niri.tsx`](examples/niri.tsx) | Scrollable horizontal window strip |
| [`examples/shelf.tsx`](examples/shelf.tsx) | Windows arranged as books on a shelf |
| [`examples/cube.tsx`](examples/cube.tsx) | Workspaces on a rotating 3D cube |
| [`examples/meta.tsx`](examples/meta.tsx) | Rooms on an infinite canvas mixing Hypr, Niri, and Deck stages |
| [`examples/canvas.tsx`](examples/canvas.tsx) | Zoomable canvas with minimap and [Excalidraw](https://github.com/excalidraw/excalidraw) paper |
| [`examples/herdr.tsx`](examples/herdr.tsx) | Tree-tab coding workspace with terminals, CodeMirror, Markdown/Mermaid/KaTeX, diffs, and ripgrep finder |
| [`examples/persona.tsx`](examples/persona.tsx) | Persona 3 Reload–styled stage (run `scripts/fetch-persona` first) |

## Documentation

Preview the full documentation site locally with VitePress:

```sh
(cd docs && npm ci && npm run dev)
```

- **Getting Started**: [Installation](docs/getting-started/installation.md) · [Running Proscenium](docs/getting-started/running.md) · [Quickstart & First Stage](docs/getting-started/quickstart.md) · [Troubleshooting & Hardware](docs/getting-started/troubleshooting.md)
- **Omarchy Desktop**: [Overview & Keybindings](docs/omarchy/overview.md) · [Displays & Remote Access](docs/omarchy/displays-and-remote.md) · [Voice Assistant](docs/omarchy/voice.md) · [Configuration](docs/omarchy/configuration.md)
- **Developer Guides**: [Writing Stages (SDK Guide)](docs/GUIDE.md) · [Generated UI & Assistant](docs/GENUI.md) · [Generated UI Design](docs/GENUI-DESIGN.md)
- **Architecture & Specs**: [Director Protocol](docs/PROTOCOL.md) · [Compositor Design](docs/DESIGN.md) · [Shader Decorations](docs/SHADERS.md) · [Motion System](docs/MOTION.md)

## Testing

```sh
meson test -C build/meson                             # renderer, media worker & portal bridge
(cd sdk && npm test)                                  # React/TSX SDK unit & layout tests
tests/headless.sh examples/hypr.tsx tests/hypr.drive  # virtual input + pixel-exact damage check
```

## Contributing & Security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, code formatting rules, and required checks.
- See [SECURITY.md](SECURITY.md) for reporting vulnerabilities and security boundaries (such as `--remote` authentication and the Chromium sandbox).

## License

Released under the [BSD 3-Clause License](LICENSE).
