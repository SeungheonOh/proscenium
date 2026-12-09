# Input, Locking & Hot Reload

Input routing executes synchronously inside the C compositor against the currently presented scene so interactions never stall on Node.js.

![Synchronous compositor input routing](/diagrams/input-routing.svg)

## Routing Order

1. Matching `<Shortcut>` components consume key events before any client sees them. Remaining keys go to the active `useKeyboardGrab` handler, then to the focused `<Web>` page, then to the focused `<Window>`.
2. Pointer presses check `<PointerBinding>` rules first (exact modifier match), then dispatch to the topmost interactive node, `<Web>` page, or `<Window>`.
3. `onPointerDown`, `onPointerMove`, `onPointerUp`, and `onWheel` bubble with `event.target`, `event.currentTarget`, and `event.stopPropagation()`. `onPointerEnter` / `onPointerLeave` fire as the pointer crosses a node's box (including when the scene moves under a stationary pointer).
4. Pointer presses capture the pointer until all buttons release.

Pointer events include `screenX` / `screenY` (output pixels), `worldX` / `worldY` (stage coordinates), `x` / `y` (parent coordinates), and `localX` / `localY` (node coordinates). Updates triggered from button presses render before the next input event is processed; move, wheel, and drag updates coalesce.

## Native Resizes and `resizeBorder`

Setting `resizeBorder={width}` surrounds a `<Window>` with an outer resize band in local stage units (edges or corners within `18px`), setting appropriate resize cursor shapes automatically.

- `resizable`: Resizes the window natively in C during the drag.
- `resizable="request"`: Emits requested geometry via `onResizeStart`, `onResize`, and `onResizeEnd` with active `edges` bitflags (`top = 1`, `bottom = 2`, `left = 4`, `right = 8`) so tiling layouts can resize split ratios smoothly.

## Keyboard Grabs, `sendKeys`, and Cursors

- **`useKeyboardGrab(handler | null)`**: Captures keyboard input for overlays, search pickers, and text fields (`{ key, text, code, pressed, repeat, modifiers }`). The most recently mounted grab holds focus until released.
- **`sendKeys(chord, window?)`**: Injects a synthesized key chord (such as `"Shift+Insert"`) after current turn messages complete, restoring modifier state cleanly afterward.
- **`useInput(handler | null)`**: Observes input events passively without consuming them.
- **Cursors**: Over clients, the compositor renders the client's cursor surface (`XCURSOR_THEME`, `XCURSOR_SIZE`); elsewhere it inherits the hovered node's CSS `cursor` (`"pointer"`, `"text"`, `"grab"`, `"none"`, ...).

`Ctrl+Alt+F1`–`F12` VT switching always goes through to the seat regardless of grabs or session lock.

## Session Locking (`useSessionLock`)

Calling `useSessionLock(true)` locks the session inside the C compositor (`"session-lock"` feature):

- Blocks client input, client focus changes, `<PointerBinding>`s, camera panning, and non-`whileLocked` shortcuts.
- Allows `whileLocked` shortcuts (volume, brightness) and keyboard grabs (password prompts) to remain active.
- Preserves the lock across stage hot-reloads, director crashes, or director restarts: only a director holding the lock can open it via `useSessionLock(false)` or `setSessionLocked(false)`. If a stage crashes while locked, the SDK enters safe mode and renders a black locked screen until fixed or terminated via VT/logind.

```tsx
const found = useSessionLocked();
const [locked, setLocked] = usePersistentState("locked", false);
useEffect(() => { if (found && !locked) setLocked(true); }, [found]);
useSessionLock(hasFeature("session-lock") ? locked : undefined);
```

## Hot Reload and Chrome Bars

The director bundles stage modules with esbuild and watches imported directories via `inotify` (stopping the esbuild service after build so idle stages consume zero polling wakeups).

- **Failed builds**: Keep running the previous working stage.
- **Render errors**: Roll back to the last rendered version, or fall back to safe cascade mode without closing client windows.
- **Bars and reserved space**: Render bars inside `<Screen>` paired with `<Reserve top={...} />` so `output.workArea` leaves room automatically.

```tsx
<Reserve top={44} />
<Screen output={output.name}>
  <Box x={8} y={8} width={output.width - 16} height={32} justifyContent="center" alignItems="center"
       radius={10} fill="#ffffffd9" blur={18}>
    <Text size={13} weight={600} maxLines={1}>{title}</Text>
  </Box>
</Screen>
```
