# How Proscenium works

Proscenium runs Linux apps on a Wayland desktop. A React component called a **stage** decides where each window goes.

<WindowExample>

```tsx
<Window window={3} x={224} y={204} width={290} height={134} />
```

</WindowExample>

Each app draws its own contents. The `Window` component places that app’s surface on the desktop. Its `x` and `y` props give the position of the top left corner in pixels.

## Run an example

[Install Proscenium](./installation.md) and [run Hypr](./running.md) inside your current desktop. Press `Super+Return` twice to open two terminals. Press `Super+T` to change the split.

## Write a stage

[Your first stage](./quickstart.md) moves a terminal when you save the file. From there, add [dragging and resizing](../guide/input.md), [automatic tiling](../guide/layout.md) or [animation](../guide/animation.md).

## Reference

- [SDK components](../sdk/components.md) and [hooks](../sdk/hooks-and-actions.md) for React stages
- [Director protocol](../protocol/overview.md) for controlling the compositor from another language
- [Omarchy shortcuts](../omarchy/shortcuts.md) for the included desktop
