# Proscenium

[![CI](https://github.com/SeungheonOh/proscenium/actions/workflows/ci.yml/badge.svg)](https://github.com/SeungheonOh/proscenium/actions/workflows/ci.yml)
[![Docs](https://github.com/SeungheonOh/proscenium/actions/workflows/docs.yml/badge.svg)](https://seungheonoh.github.io/proscenium/)
[![License](https://img.shields.io/badge/License-BSD_3--Clause-blue.svg)](LICENSE)

A Wayland compositor whose scene graph is a React program. A TSX **stage** declares windows, layouts, text, images, embedded web views, GLSL shaders, cameras, and input bindings; the C compositor (`wlroots 0.20` + GLES2) drives animations, damage tracking, rendering, and input routing itself.

- **Human docs**: [seungheonoh.github.io/proscenium](https://seungheonoh.github.io/proscenium/)
- **Agent / plain-text docs**: [llms.txt](https://seungheonoh.github.io/proscenium/llms.txt) · [llms-full.txt](https://seungheonoh.github.io/proscenium/llms-full.txt) · append `.md` to any docs page URL

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](docs/public/images/deck-stage.png)
*`examples/deck.tsx` — windows arranged on a table and fanned as 3D foil cards.*

![Omarchy desktop stage with tiled windows running on Proscenium](docs/public/images/omarchy-desktop.png)
*`examples/omarchy.tsx` — tiling + infinite-canvas desktop shell built with the same SDK.*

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

Because frame pacing and animations run in C, editing or crashing the Node director falls back to a built-in window cascade without interrupting running Wayland clients.

## Build and Run

Install native dependencies (`wlroots-0.20`, Wayland, `libinput`, Pango/Cairo, PipeWire, FFmpeg, OpenSSL, Meson >= 1.3, Node.js >= 22; see [Installation](docs/getting-started/installation.md) for Arch, Ubuntu/Debian, and Fedora commands):

```sh
meson setup build/meson
ninja -C build/meson
(cd sdk && npm ci && npm run build)
(cd examples && npm ci)
```

Run any stage nested inside your current session:

```sh
build/meson/proscenium --script examples/deck.tsx

# Optional Omarchy assets/fonts and Omarchy desktop stage:
scripts/fetch-omarchy --install-fonts
build/meson/proscenium --script examples/omarchy.tsx
```

Install as a Display Manager session (GDM / SDDM / greetd) or run from a TTY:

```sh
sudo scripts/install-session --stage examples/omarchy.tsx
# or on a free TTY:
scripts/run-session examples/omarchy.tsx
```

Optional Chromium `<Web>` node helper (`-Dweb=enabled`): run `scripts/fetch-cef`, `meson configure build/meson -Dweb=enabled`, `ninja -C build/meson`, and `sudo scripts/install-web-sandbox`.

## Included Stages

| Stage | Description |
| --- | --- |
| [`examples/deck.tsx`](examples/deck.tsx) | Active window on a table; inactive windows fanned as 3D foil cards |
| [`examples/omarchy.tsx`](examples/omarchy.tsx) | Omarchy desktop shell (tiling/floating/scrolling, infinite canvas, displays, `--remote`, voice) |
| [`examples/hypr.tsx`](examples/hypr.tsx) | Hyprland-style tiling workspaces |
| [`examples/niri.tsx`](examples/niri.tsx) | Scrollable horizontal window strip |
| [`examples/shelf.tsx`](examples/shelf.tsx) | Windows arranged as books on a shelf |
| [`examples/cube.tsx`](examples/cube.tsx) | Workspaces mapped onto faces of a rotating cube |
| [`examples/meta.tsx`](examples/meta.tsx) | Rooms on an infinite canvas mixing Hypr, Niri, and Deck stages |
| [`examples/canvas.tsx`](examples/canvas.tsx) | Zoomable canvas with minimap and [Excalidraw](https://github.com/excalidraw/excalidraw) paper |
| [`examples/herdr.tsx`](examples/herdr.tsx) | Tree-tab coding workspace with terminals, CodeMirror, Markdown/Mermaid/KaTeX, diffs, and finder |
| [`examples/persona.tsx`](examples/persona.tsx) | Persona 3 Reload–styled stage (`scripts/fetch-persona` first) |

## Documentation

Build or preview locally with VitePress (emits raw `.md` pages, `llms.txt`, `llms-full.txt`, and `search.json` into `docs/.vitepress/dist/`):

```sh
(cd docs && npm ci && npm run dev)
```

- **Getting Started**: [Overview](docs/index.md) · [Installation](docs/getting-started/installation.md) · [Running](docs/getting-started/running.md) · [Quickstart](docs/getting-started/quickstart.md) · [Troubleshooting](docs/getting-started/troubleshooting.md)
- **Build a Stage**: [Scene & Components](docs/guide/scene.md) · [Layout & HTML](docs/guide/layout.md) · [Animation & Motion](docs/guide/animation.md) · [Shaders](docs/guide/shaders.md) · [Input & Session](docs/guide/input.md) · [Web, Sharing & Remote](docs/guide/web-and-remote.md) · [Architecture & Testing](docs/guide/architecture.md)
- **Omarchy Stage**: [Overview & Keys](docs/omarchy/overview.md) · [Displays & Remote](docs/omarchy/displays-and-remote.md) · [Voice](docs/omarchy/voice.md) · [Configuration](docs/omarchy/configuration.md)
- **Reference**: [Protocol](docs/PROTOCOL.md) · [Generated UI](docs/GENUI.md) · [Generated UI Design](docs/GENUI-DESIGN.md) · [Design](docs/DESIGN.md) · [Shaders](docs/SHADERS.md) · [Motion](docs/MOTION.md)

## Testing

```sh
meson test -C build/meson
(cd sdk && npm test)
./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit
tests/headless.sh examples/hypr.tsx tests/hypr.drive
```

## Contributing and Security

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [SECURITY.md](SECURITY.md)
- [BSD 3-Clause License](LICENSE)
