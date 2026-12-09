# Animation & Motion

Proscenium executes all motion inside the C compositor so animations run smoothly at output refresh rates with zero per-frame IPC back to Node.js.

## Transitions (`transition`)

`transition` interpolates numeric properties, colors, shadows, transforms, and shader uniforms from their current displayed state to their newly committed target:

- `spring({ stiffness, damping, mass, delay, velocity })` — physics spring (`velocity` injects initial speed, useful after pointer flings)
- `spring({ duration, bounce })` — perceptual duration + bounce parameterization
- `tween(seconds, easing?, { delay?, repeat? })` — timed curve (`repeat: Infinity` loops continuously)
- `instant` — snap immediately without interpolation

Pass a single transition or a per-property map:

```tsx
<Window
  window={id}
  transition={{
    default: spring(),
    opacity: tween(0.15, "ease-out"),
    borderAngle: tween(4, "linear", { repeat: Infinity }),
    shaders: spring({ duration: 0.25 }),
  }}
/>
```

Easings accept CSS keywords (`"linear"`, `"ease"`, `"ease-in"`, `"ease-out"`, `"ease-in-out"`), cubic-bezier tuples `[x1, y1, x2, y2]`, or progress functions (`ease.back()`, `ease.elastic()`, `ease.bounce`, `ease.steps(4)`). Functions are pre-sampled once in the director before crossing the wire.

Transform transitions interpolate step-by-step across `transform` arrays; if one array is a prefix of another, missing trailing steps are padded with identity transforms.

## Mount and Unmount (`initial` and `exit`)

- **`initial`**: Starting values when a node first mounts before animating to its declared props.
- **`exit`**: Target values to animate toward before a removed node leaves the scene. Windows with `exit` continue animating from their last rendered frame even after the Wayland client has already closed. An `exit` block can specify its own `transition`:

```tsx
<Window
  window={id}
  initial={{ opacity: 0, transform: scale(0.94) }}
  exit={{ opacity: 0, transform: scale(0.94), transition: tween(0.12, "ease-in") }}
/>
```

## Keyframe Tracks (`animate`)

`animate` plays keyframe sequences over properties using Web Animations semantics:

```tsx
<Window window={id} animate={{ x: [0, -14, 8, 0], composite: "add", duration: 0.32, key: nudges }} />
<Rect animate={{ transform: [scale(1), scale(1.06), scale(1)], iterations: Infinity, duration: 1.4, ease: "ease-in-out" }} />
<Text animate={{ opacity: (t) => 0.5 + 0.5 * Math.cos(t * 2 * Math.PI), duration: 2 }} />
```

- **Values**: Arrays sampled evenly (or at custom `offsets`), or callback functions of progress `t` in `0..1`.
- **Timing**: `duration` (seconds), `delay`, `ease`, `iterations` (or `Infinity`), and `direction` (`"normal"`, `"reverse"`, `"alternate"`).
- **Composition**: `"replace"` (default) overrides the prop's static value while running; `"add"` adds on top of the static value (or appends transform steps), so a shake plays cleanly wherever a window sits.
- **Replaying**: An animation stays active across re-renders while its definition matches; changing `key` restarts it from `t = 0`. When finite keyframes finish, the property settles on its declared value.

## Shared Elements (`layoutId`)

Two nodes sharing the same `layoutId` across a single commit—even under different parent groups—hand over their in-flight visual state from the departing node to the incoming node. `<Window>` nodes automatically have an implicit `window:<id>` identity, so moving a window between workspaces or containers animates cleanly from its previous on-screen box.

Endless animations wake only the outputs displaying them and stop automatically when their node unmounts.
