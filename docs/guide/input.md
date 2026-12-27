# Move and resize windows

The compositor can move a window on every pointer update. Your stage decides where the window stays after release.

## Save the final position

Save this stage as `examples/floating.tsx`. Each window keeps its own position and size.

```tsx
import { useState } from "react";
import { PointerBinding, Shortcut, Window, launch, useWindowIds } from "proscenium";

export default function Stage() {
  const ids = useWindowIds();
  return (
    <>
      <Shortcut keys="F8" onPress={() => launch(["foot"])} />
      <PointerBinding modifiers="super" button="left" action="move" />
      <PointerBinding modifiers="super" button="right" action="resize" />
      {ids.map((id, i) => <Floating key={id} id={id} offset={32 * i} />)}
    </>
  );
}

function Floating({ id, offset }: { id: number; offset: number }) {
  const [box, setBox] = useState({
    x: 40 + offset, y: 60 + offset, width: 560, height: 360,
  });
  return (
    <Window window={id} {...box} movable resizable resizeBorder={6}
      onDragEnd={({ x, y }) => setBox({ ...box, x, y })}
      onResizeEnd={({ x, y, width, height }) => setBox({ x, y, width, height })}
    />
  );
}
```

Run `build/meson/proscenium --script examples/floating.tsx` and press **F8** to open a terminal.

**Super+left drag** moves a window. **Super+right drag** resizes it. The six-unit strip outside the window also accepts a left drag without modifiers.

For a tiler, set `resizable="request"`. The window stays in its declared box while `onResize` reports the requested geometry. Use `edges` to adjust the split. The bits are 1 for top, 2 for bottom, 4 for left and 8 for right. A top-left resize sets both 1 and 4.

## Find the event handler

[![Input routing through shortcuts, keyboard grabs, pointer bindings and client focus](../public/diagrams/input-routing.svg)](../public/diagrams/input-routing.svg)

**Keys** go to a matching `Shortcut` first. Later declarations win a tie. The latest active `useKeyboardGrab(handler)` gets the remaining keys. Pass `null` to release the grab. Without a grab, keys go to the focused web page or window.

**Pointer presses** check bindings for an exact modifier match, then hit-test front to back. A press captures the pointer until release. Down, move, up and wheel events bubble. Call `event.stopPropagation()` to stop an ancestor handling the same event.

| Read | For |
| --- | --- |
| `screenX`, `screenY` | Position on the output, in logical pixels |
| `worldX`, `worldY` | Position through the camera |
| `x`, `y` | Position in the target's parent |
| `localX`, `localY` | Position in the target's own box |

Use `useInput` for passive notifications, such as dismissing a hint after the next key press. See [hooks and events](../sdk/hooks-and-actions.md).

## Lock a session

`useSessionLock(true)` asks the compositor to block client input and ordinary bindings. The stage still has to cover every output, grab the keyboard, and authenticate the user. Check `useFeature("session-lock")` before relying on it.

- Only shortcuts marked `whileLocked` stay active. Reserve those for functions such as volume keys.
- The lock survives a reload or director crash. A new director that finds `useSessionLocked()` true must take the lock again before it can unlock.
- After successful authentication, call `setSessionLocked(false)` or render with `useSessionLock(false)`. Unmounting leaves the lock in place.

Existing window shares can keep streaming while locked. The lock leaves local programs' clipboard and director socket access intact. Review [Omarchy's lock screen](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/Lock.tsx) before adapting it. If the lock UI fails on a physical seat, switch to another virtual terminal with **Ctrl+Alt+F2** to repair the stage.
