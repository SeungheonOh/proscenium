---
layout: home

hero:
  name: Proscenium
  text: A Wayland compositor whose scene is a React program.
  tagline: Built directly in C on wlroots 0.20. Declare windows, shaders, cameras, web views, and desktop shells in TSX with live hot-reload.
  actions:
    - theme: brand
      text: Get Started
      link: /getting-started/installation
    - theme: alt
      text: Omarchy Desktop
      link: /omarchy/overview
    - theme: alt
      text: View on GitHub
      link: https://github.com/SeungheonOh/proscenium

features:
  - title: React/TSX Stages with Live Hot-Reload
    details: Declare windows, text, images, layout boxes, and input bindings in TypeScript. Edit and save while running—client windows stay alive, and crashes fall back safely.
  - title: Omarchy Desktop + Infinite Canvas
    details: Ships with a full Omarchy desktop stage featuring dwindle tiling, scrolling strips, and an infinite pan-and-zoom canvas workspace.
  - title: Multi-Display & Hotplug
    details: Automatic external monitor detection, quick-setup presets, drag-to-arrange layouts, rotation, scaling, and saved per-topology profiles.
  - title: Remote Browser Access
    details: Stream your desktop over HTTPS to any desktop, tablet, or phone browser as low-latency H.264 with full remote pointer, touch, and keyboard input.
  - title: Built-in Gemini Voice Assistant
    details: Speak with your desktop over Gemini Live, push live markdown/math/code visual cards, toggle live vision sharing, and delegate tasks to agents.
  - title: Shaders, Testing & Power Efficiency
    details: Window and full-screen effects are custom GLSL shaders. Includes headless virtual input testing, pixel-exact damage checks, and DPMS-aware idle power gating.
---

## Showcase

Every desktop look and window manager on Proscenium is just a React/TSX **stage** using the same compositor and SDK—from a Balatro-inspired 3D card-hand switcher ([`examples/deck.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/deck.tsx)) to a full tiling and infinite-canvas desktop shell ([`examples/omarchy.tsx`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy.tsx)):

![Deck stage arranging live Wayland windows as a fanned hand of 3D foil cards](/images/deck-stage.png)

![Omarchy desktop stage with tiled windows running on Proscenium](/images/omarchy-desktop.png)

## At a Glance

A complete Proscenium stage is a plain TypeScript file. Save changes while the compositor is running and the scene updates live without restarting Wayland clients:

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

## Quick Install & Run

```sh
# 1. Build the C compositor and TypeScript SDK
meson setup build/meson && ninja -C build/meson
(cd sdk && npm ci && npm run build)
(cd examples && npm ci)

# 2. Optional: fetch Omarchy wallpapers, mark, and JetBrainsMono Nerd Font
scripts/fetch-omarchy --install-fonts

# 3. Try the Deck card stage or Omarchy desktop stage nested in your session
build/meson/proscenium --script examples/deck.tsx
build/meson/proscenium --script examples/omarchy.tsx
```

Next: read the [Installation Guide](/getting-started/installation) for distro dependencies, or jump straight to [Running Proscenium](/getting-started/running) to install a login session or TTY launcher.
