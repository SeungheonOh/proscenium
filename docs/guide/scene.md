# Place windows on a canvas

A stage file exports a React component as its default. As clients open and close, `useWindowIds()` gives you the mapped windows in creation order.

## Pan between terminals

Save this as `examples/strip.tsx`. It puts the first window at the center of the screen and leaves 20 units between windows.

```tsx
import {
  Background, Camera, Screen, Shortcut, Text, WheelBinding,
  Window, launch, moveCamera, useWindowIds,
} from "proscenium";

export default function Strip() {
  const ids = useWindowIds();
  return (
    <>
      <Camera x={0} y={0} zoom={1} />
      <Background fill="#ecebe6" pan
        grid={{ kind: "dots", spacing: 24, color: "#34302a48" }} />
      <WheelBinding modifiers="ctrl" action="zoom" />
      <Shortcut keys="F8" onPress={() => launch(["foot"])} />
      <Shortcut keys="F9"
        onPress={() => moveCamera({ x: 0, y: 0, zoom: 1 })} />

      {ids.map((id, i) => (
        <Window key={id} window={id} x={620 * i - 300} y={-200}
          width={600} height={400} />
      ))}

      <Screen>
        <Text x={16} y={12} color="#714023">Windows {ids.length}</Text>
      </Screen>
    </>
  );
}
```

```sh
build/meson/proscenium --script examples/strip.tsx
```

Press **F8** twice to open two `foot` terminals. Drag the empty background to pan. Hold **Ctrl** and scroll to zoom around the pointer. **F9** returns to the first terminal. The count stays in the same corner throughout.

## Choose a coordinate system

[![At zoom 2, a pointer 280 pixels from the left edge lands 16 units inside a window offset by 100 plus 24 units.](../public/diagrams/scene-coordinates.svg)](../public/diagrams/scene-coordinates.svg)

- **World** — By default, the top left of a new output is `(0, 0)`. A `Camera` sets the world point at the center of that output. At zoom 2, a 600-unit window spans 1,200 logical pixels.
- **Parent** — A `Group` at `x={100}` moves all its children 100 units right. Apply `transform` to turn or scale the whole group. The last transform in the list runs first.
- **Screen** — Put fixed controls inside `Screen`. It uses logical pixels and ignores the camera. Set `output` to a name from `useOutputs()` to show controls on just one display.

`useCamera()` reports where the camera is headed. Use `moveCamera()` to return to a saved view, even when the declared camera props haven't changed.

## Control size and stacking

| Goal | How |
| --- | --- |
| Let the client choose its size | Omit `width` and `height` on `Window`. Set both to request a size. |
| Raise a window | Render it last among its siblings. `focus(id)` sets keyboard focus independently. |
| Show a live thumbnail | Render `<Mirror window={id} width={180} height={120} />`. It leaves size and input with the original. |
| Place a label over a client | Put `Text` inside `Window`. Set `interactive={false}` on a decorative overlay so clicks pass through. |

Keep `key={id}` when reordering. For titles or size constraints, read `useWindow(id)` in a child component or iterate over `useWindows()`.

[Tile the windows](./layout.md) · [Add drag and resize](./input.md) · [Component props](../sdk/components.md)
