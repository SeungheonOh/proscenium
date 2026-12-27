# Window layouts

Split an 800 × 420 desktop three ways. Add or remove windows to see how the SDK recalculates their sizes.

<LayoutExample />

## Tile the first display

Save this stage in `examples/tiles.tsx`. Each new window splits the remaining space along its longer side.

```tsx
import {
  Box, Reserve, Screen, Shortcut, Spacer, Text, Window,
  dwindle, launch, useOutputs, useWindowIds,
} from "proscenium";

export default function Tiles() {
  const [output] = useOutputs();
  const ids = useWindowIds();
  if (!output) return null;

  const tiles = dwindle(ids, output.workArea, { gap: 8, outer: 8 });
  return (
    <>
      <Shortcut keys="F8" onPress={() => launch(["foot"])} />
      <Reserve output={output.name} top={36} />
      <Screen output={output.name}>
        {tiles.map(({ key, ...box }) => (
          <Window key={key} window={key} {...box} tiled />
        ))}
        <Box width={output.width} height={36} fill="#202328"
          paddingX={12} alignItems="center">
          <Text color="white">{output.name}</Text>
          <Spacer />
          <Text color="white">{ids.length} open</Text>
        </Box>
      </Screen>
    </>
  );
}
```

Run `build/meson/proscenium --script examples/tiles.tsx` and press `F8` twice. You should see two terminals below the bar.

`Reserve` changes the `workArea` reported by `useOutputs()`. Pass that area to the layout so windows clear the bar. Subtracting 36 again would leave an extra gap.

## Change the split

| Layout | Result |
| --- | --- |
| `dwindle(ids, area, { ratio: 0.6 })` | Each split gives the next window 60% of the space left after the gap. |
| `masterStack(ids, area, { masters: 1 })` | One main window on the left, the rest stacked on the right. |
| `grid(ids, area)` | Equal cells for an overview. |
| `columns(ids, area, { focused, scroll })` | A horizontal strip. Keep the returned `scroll` for the next layout and render `placements`. |

The first three return an array of `{ key, x, y, width, height }`. The helpers only calculate rectangles. Add [transitions](./animation.md) to `Window` to animate the result.

## Align controls

`Box` uses Yoga flexbox. It starts as a row with stretched children. `Spacer` takes up spare room, pushing the count to the right in the example.

- Use `flexDirection="column"` to stack items and `gap` to space them.
- Use `paddingX` and `paddingY` for separate horizontal and vertical insets. A single `padding` takes a number.
- Use `position="absolute"` with `x` and `y` to take an item out of the flow. Children of `Rect` or `Group` already use explicit positions.
- Read `onLayout` for a child's final box in parent coordinates. Use it to anchor a menu under a button.

## Reuse a browser component

The SDK translates a subset of HTML tags into scene nodes. Inline styles work for flex layout, colors, rounded corners, transforms and simple transitions.

```tsx
export function Status() {
  return (
    <div style={{ width: 240, padding: 12, backgroundColor: "#fff" }}>
      <p>Recording <b>paused</b></p>
    </div>
  );
}
```

A `div` stacks children vertically by default. To match these defaults in a browser, render `<style>{webBaseCss}</style>` there with `webBaseCss` from `proscenium/page`.

See [the shared HTML example](https://github.com/SeungheonOh/proscenium/blob/master/examples/html.tsx) and the [tag translator](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/html.ts). For stylesheets, native browser form controls or DOM scrolling, use [Web](./web-and-remote.md).
