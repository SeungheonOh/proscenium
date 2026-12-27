---
title: Proscenium
titleTemplate: Documentation
---

# Proscenium

A Wayland compositor for Linux. You arrange windows and handle input in a React component called a **stage**.

<WindowExample>

```tsx
<Window window={3} x={224} y={204} width={290} height={134} />
```

</WindowExample>

The `x` and `y` props set the window’s top left corner. Edit them in your stage and save the TSX file to move the window without restarting the app.

## Run an example

After [building Proscenium](./getting-started/installation.md#build-from-source), try Hypr in a window. Run this from the repository root.

```sh
build/meson/proscenium --script examples/hypr.tsx
```

Press **Super+Return** twice. Hypr tiles the terminals side by side. Press **Super+T** to change the layout. See [Run Proscenium](./getting-started/running.md) for the Omarchy package and other examples.

## Write a stage

[Your first stage](./getting-started/quickstart.md) opens two terminals and moves one by changing a single line. From there, try [dragging and resizing](./guide/input.md), [automatic tiling](./guide/layout.md) or [animating a window](./guide/animation.md).

## Reference

- [SDK components](./sdk/components.md) and [hooks](./sdk/hooks-and-actions.md) for React stages
- [Director protocol](./protocol/overview.md) for controlling the compositor from another language
- [Omarchy shortcuts](./omarchy/shortcuts.md) for the included desktop
