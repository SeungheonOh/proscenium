# Animate a window

Move a window from x = 40 to x = 360 with a spring. Increase the bounce to see how far the window overshoots.

<SpringExample />

## Fade in and out

Use `transition` when the destination changes. Save this stage in `examples/slide.tsx`. It fades in new terminals and moves them between two positions.

```tsx
import { useState } from "react";
import {
  Shortcut, Window, launch, scale, spring, tween, useWindowIds,
} from "proscenium";

export default function Slide() {
  const ids = useWindowIds();
  const [x, setX] = useState(40);

  return (
    <>
      <Shortcut keys="F8" onPress={() => launch(["foot"])} />
      <Shortcut keys="F9" onPress={() => setX(x === 40 ? 360 : 40)} />
      {ids.map((id, i) => (
        <Window key={id} window={id} x={x} y={48 + i * 40} width={560} height={360}
          initial={{ opacity: 0, transform: scale(0.94) }}
          transform={scale(1)}
          transition={{
            default: spring({ duration: 0.4, bounce: 0.4 }),
            opacity: tween(0.15, "ease-out"),
          }}
          exit={{ opacity: 0, transition: tween(0.12, "ease-in") }}
        />
      ))}
    </>
  );
}
```

Run `build/meson/proscenium --script examples/slide.tsx`. Press `F8` to open a terminal, then tap `F9` twice quickly. The spring carries its speed into the return trip.

`initial` applies only on mount. Removing a window starts its `exit`. If the client has already closed, the compositor can finish the fade with the last frame.

### Choose the timing

| Motion | Use it for |
| --- | --- |
| `spring({ duration: 0.4, bounce: 0.4 })` | Interruptible moves. Duration shapes the spring and gives an approximate settling time. |
| `tween(0.15, "ease-out")` | A fade that takes exactly 150 ms. |
| `decay(0.325)` | Coasting toward a target. The argument is the time constant in seconds. |
| `instant` | Following a drag without lag. |

To start a spring at a particular speed, pass `velocity` in units per second on release. Remove the override before the next move.

## Replay a shake

Use `animate` when you know the path. Add this prop to the window. Increment `attempt` after a failed action. A new animation key restarts the track without remounting the window.

```tsx
animate={{
  key: attempt,
  x: [0, -12, 8, -4, 0],
  composite: "add",
  duration: 0.3,
}}
```

`"add"` offsets the current position, even during a move. The default `"replace"` temporarily overrides it. A finished track leaves the window at its declared position.

- Set `offsets` to place keyframes unevenly, from 0 to 1.
- Set `iterations` to count plays. `Infinity` keeps the output drawing while visible.
- For transforms, use the same functions in the same order in every keyframe.

## Move between parents

If a workspace unmounts one tile and another mounts it in the same commit, the compositor matches windows by client ID. Other nodes can share a `layoutId` to inherit the departing node's position and motion.

[Timing options](../sdk/motion-shaders-layouts.md) · [Full tiling example](https://github.com/SeungheonOh/proscenium/blob/master/examples/components/TilingWindow.tsx)
