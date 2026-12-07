# Writing worlds

Proscenium is a Wayland compositor whose scene is written in TypeScript with
React. A *director* process renders a world's components, such as `<Camera>`,
`<Window>`, `<Text>` and `<Web>`; the compositor keeps the resulting scene
graph, animates it on its own frame clock, renders it with GLES and routes
input. Edit the world file while it runs and the director reloads it: windows
glide from where they are to where the new code puts them.

It is the same idea as [ink](https://github.com/vadimdemedes/ink): a custom
React renderer whose host elements are not DOM nodes but, here, compositor scene
nodes. React DOM still has a place: a `<Web>` node shows a React DOM page,
rendered by Chromium, inside the scene.

Proscenium grew from the Stage World of [Ataxia](../../ataxia/docs/STAGE-WORLD.md),
built directly in C on wlroots 0.20.

```tsx
import { Background, Camera, Window, scale, spring, useWindows } from "proscenium";

export default function World() {
  const windows = useWindows();
  return (
    <>
      <Camera x={0} y={0} zoom={1} transition={spring()} />
      <Background fill="#ecebe6" grid={{ kind: "dots", color: "#0003", spacing: 28 }} pan />
      {windows.map((window, index) => (
        <Window key={window.id} window={window.id} x={-600 + index * 640} y={-300}
                width={600} height={420} radius={10} shadow={{ blur: 32, y: 12, color: "#0003" }}
                movable resizable initial={{ opacity: 0, transform: scale(0.94) }}
                exit={{ opacity: 0, transform: scale(0.94) }}
                transition={spring({ duration: 0.4 })} />
      ))}
    </>
  );
}
```

## Build and run

```sh
meson setup build/meson               # PKG_CONFIG_PATH must find wlroots-0.20
ninja -C build/meson
(cd sdk && npm ci && npm run build)   # Node 22+
build/meson/proscenium --script examples/hypr.tsx
```

The [README](../README.md#build) lists the libraries the build needs and how to
build the Chromium helper that web nodes use. The compositor runs nested in a
session or on a tty; `--headless --size 1280x720` runs it without a display, and
`scripts/run-session WORLD.tsx` makes it the desktop on this seat, as a systemd
user unit logging to `$XDG_STATE_HOME/proscenium/run.log`.

The compositor starts XWayland, then the director on `--script`
(`node sdk/bin/proscenium.mjs WORLD.tsx`). Worlds draw their own bar in TSX. Eight examples ship with it, organized as ordinary React
apps:

- [`canvas.tsx`](../examples/canvas.tsx): an infinite canvas with
  momentum panning, anchored zoom, native window moves and resizes, keyboard
  fly-to, an overview and a minimap, and paper to draw on under the windows
  (Super+P): an Excalidraw page while it is out, and a picture of each drawing
  while it is put away ([`canvas/paper`](../examples/canvas/paper/Paper.tsx)).
- [`hypr.tsx`](../examples/hypr.tsx): a Hyprland-style tiler with nine
  workspaces that slide, dwindle and master layouts with gaps, a spinning
  gradient border on the focused window, dimmed inactive windows, floating,
  fullscreen, a scratchpad, focus-follows-mouse, three-finger workspace swipes,
  windows that burn in and out through a shader, a nudge when a move has nowhere
  to go, and workspaces in the bar. Its state is one reducer
  ([`hypr/state.ts`](../examples/hypr/state.ts)) that
  [`HyprProvider`](../examples/hypr/HyprProvider.tsx) shares through context.
- [`niri.tsx`](../examples/niri.tsx): niri, after its source and defaults:
  columns on an endless horizontal strip per workspace, workspaces stacked per
  output, its view-fitting, consume/expel, tabbed columns, presets, floating
  windows and dialogs, the zoomed-out overview (Super+O, the top left corner or
  a four-finger swipe), three-finger swipes that carry their momentum, Super-drag
  moves with an insert hint, the Important Hotkeys overlay, the exit dialog, the
  screenshot UI and the Alt-Tab switcher with live previews, all with niri's
  springs and bindings. Its state is one reducer
  ([`niri/state.ts`](../examples/niri/state.ts)) mirroring niri's layout code.
- [`trellis.tsx`](../examples/trellis.tsx): a fractal desktop after
  [TrellisWM](https://trelliswm.app/) and [TrellisUI](https://trellisui.com/).
  Windows open floating on the Desktop. Drag one to the screen's edge to dock it
  beside everything in view, onto another window's edge to split it, onto a gap
  to join that row, or onto its middle to stack them under a strip of tabs;
  drops preview as real slots once they hold for 150 ms. Spaces nest as deep as
  you like, and the view frames any space or run of neighbours, mapped onto the
  screen with a scale for each axis, so the windows in it take the sizes they get
  there. Zoomed out, a window too small to use shows its app's colour and icon,
  and a group too small to see becomes one tile lined with its splits. Seams
  resize both sides; pinch or Super+wheel zooms and settles on the space that
  fits best, a three-finger swipe pans and settles the same way, and
  Super+Shift+drag draws a rectangle to frame what fits it best; back, forward, nine saved views and the menu bar's Desktop and
  Everything move the view, every layout change in one 460 ms motion. Its
  arrangement is plain data ([`trellis/model.ts`](../examples/trellis/model.ts))
  that [`TrellisProvider`](../examples/trellis/TrellisProvider.tsx) shares
  through context.
- [`meta.tsx`](../examples/meta.tsx): Metaworld, an infinite
  canvas of screen-sized rooms placed anywhere, each running another world's
  window management: hypr's tiling, niri's scrolling columns or the deck's hand
  of cards (Super+Shift+T changes it). A room runs that world's own reducer and
  layout code on itself as if it were an output, and takes that world's keys
  ([`meta/worlds.ts`](../examples/meta/worlds.ts)).
  The canvas pans and zooms freely, and windows on it take input in place.
  Double-click empty canvas to make a room, click a room's title to fly in at
  100%, drag the title to put the room anywhere (it follows the pointer in the
  same frame), or Super-drag a window into another room (onto empty canvas, it
  gets a room of its own). Inside, keyboard focus and moves carry on into the
  nearest room past an edge, three-finger swipes slide between rooms, and
  pinching out returns to where the canvas was left. Its state is one reducer
  ([`meta/state.ts`](../examples/meta/state.ts)), holding each room's world's.
- [`deck.tsx`](../examples/deck.tsx): windows as a hand of cards, after
  Balatro. The window in play fills the table; the others fan out along the
  bottom, and the card under the pointer rises, pops and leans toward it in 3D
  while its foil catches the light. Super+Tab deals every window across a
  swirling table as a switcher, most recently played first: Tab moves the
  choice, letting go of Super plays it. Every window keeps the table's size, so
  a card is the live window scaled and turned with `transform`, and clients never
  resize. Closed windows burn away.
- [`cube.tsx`](../examples/cube.tsx): four workspaces on the sides of a
  cube, after Compiz. Super+Left/Right (or Super+wheel, a three-finger swipe,
  Super+1..4) turns it: the cube steps back, swings round in perspective with
  every window live, and comes forward again, faces darkening as they turn away.
  Faces have `backface="hidden"`, so at rest only the one in front is drawn and
  the cube costs what a flat desktop does.
- [`shelf.tsx`](../examples/shelf.tsx): windows as books on a shelf. The
  open window lies over the reading area; the rest stand spine out on a plank,
  each a 3D box built round its live window: a cloth spine lettered with the
  title, the back cover and the pages' top edge, with only faces turned toward
  the eye drawn. Hovering a spine pulls the book out; clicking it, or letting go
  of Super after Super+Tab, swings it open round its spine.

They are laid out like a small React app, formatted with Prettier:
[`components/`](../examples/components) holds what they share (the bar and
its menus, media keys, screen sharing, screenshots on Print and Shift+Print, the
application launcher), [`hooks/`](../examples/hooks) and
[`lib/`](../examples/lib) the hooks, geometry, theme and settings, and
[`pages/`](../examples/pages) the React DOM pages they show.

Without `--script` only the compositor starts, showing every window in its
fallback layout. It prints the socket it listens on (`PROSCENIUM_SOCKET=...`)
when it starts; run a director on it yourself, e.g. under a debugger:

```sh
node sdk/bin/proscenium.mjs --socket "$PROSCENIUM_SOCKET" my-world.tsx
```

`--once` loads the world without watching it, and `--dev` selects React's
development build for detailed component errors and connects to React DevTools
(`npx react-devtools`), which shows the world's components, props and hooks
live; the compositor passes both on to the director it starts. `--socket PATH`,
`--no-xwayland`, `--no-screen-sharing`, `--run-for SECONDS`, `--damage-debug`
and `--remote [ADDRESS:]PORT` (see [Remote access](#remote-access)) also apply; `proscenium --help` lists them.

## Architecture

```mermaid
flowchart LR
    subgraph C[Compositor process: C on wlroots]
      EL[Event loop: main thread] --> S[Scene graph + motion channels]
      EL --> CM[Cameras + direct manipulation]
      EL --> R[GLES renderer: display lists + damage]
      EL --> I[Input routing]
      EL --> L[Director link]
      EL --> WB[Web nodes]
      MW[Media worker thread: text rasters + images] -->|eventfd| EL
      SC[Screencast thread: portal backend + PipeWire] <-->|eventfd + queued commands| EL
    end
    subgraph D[Director process: node]
      RT[Runtime: esbuild + hot reload] --> RC[React reconciler]
      RC --> ST[Store: windows, outputs, cameras, focus, modifiers]
      U[world.tsx] --> RC
      PB[Page bundles: React DOM]
    end
    subgraph H[Web helper process: Chromium via CEF]
      P[Offscreen pages]
    end
    L <-->|NDJSON over a 0600 Unix socket| RC
    PB --> P
    WB <-->|commands, frames as dma-bufs| P
```

The compositor is one process. Its main thread runs the Wayland event loop and
owns every wlroots object, the scene, GL and the director link; nothing on it
waits for the network, the disk, a child process or the director. A media worker
thread decodes images and rasterizes text, and a screencast thread serves the
desktop portal over D-Bus and feeds PipeWire; both hand their results back
through eventfds the loop watches. The director (`node`) and the web helper
(Chromium through CEF) are child processes.

**The compositor holds mechanism, the director policy.** The compositor
renders, tracks damage, picks, runs native manipulation, cameras and motion,
and deals with clients through wlroots: xdg-shell and XWayland windows, their
configures, popups and frame callbacks. What to show, where, and what input
means is the director's. It never sees a Wayland object, only copied ids and
values: window metadata (a dialog's parent, size limits) arrives in `window`
messages, and the compositor keeps an application's menus where they can be
seen, on an output showing its window.

| Module (`src/`) | Responsibility |
| --- | --- |
| `main.c` | Options, startup, the director and session-setup processes. |
| `server.h` | The `struct server` every module shares, windows, outputs and hits. |
| `util.c` | Allocation, growable arrays and strings, an integer map, time. |
| `json.c` | Bounded JSON parser and encoder for the protocol. |
| `geometry.c` | Boxes, projective plane maps, 4x4 matrices. |
| `motion.c` | Springs, tweens, curves, decay; keyframe tracks. |
| `props.c` | Node kinds, the property schema, decoding wire values, transform lists. |
| `scene.c` | Nodes, commits, transitions, identity hand-over, exits, shader uses and their clocks. |
| `shader.c` | Shader definitions: stages, uniforms, what they read, their bounds, regions and gates. |
| `stage.c` | Indexes rebuilt after each commit, the fallback layout, motion on the frame clock. |
| `link.c` | The director socket, framing, messages, coalescing. |
| `output.c` | Outputs, the row layout, frame scheduling and pacing, GPU timing, work areas. |
| `window.c` | Windows: ids, metadata, configure, focus, snapshots. |
| `xdg.c`, `xwayland.c` | xdg-shell and X11 clients as windows; popups, decorations, override-redirect children. |
| `display.c` | Per-output display lists, damage, repair passes, occlusion, effects, hits, captures. |
| `render.c`, `gl.c` | GLES programs: textures, blur, and the shaders' paint, filter and effect programs; render targets. |
| `content.c` | Text and image nodes on top of `media.c`. |
| `media.c` | Pango text layout and rasters, image decoding, the worker. |
| `webnode.c`, `web.c` | Web nodes: pages on the CEF helper (`web/`), their frames and input. |
| `input.c` | Keyboards, pointer, gestures; shortcuts, bindings, picking, events, cursors, drags. |
| `manip.c` | Native moves, resizes, pans and zooms. |
| `camera.c` | Per-output cameras. |
| `clipboard.c` | Selections: clipboard text to and from the director. |
| `capture.c` | Screenshots for the director. |
| `share.c`, `screencast.c` | Screen sharing: requests, sources, PipeWire. |

[DESIGN.md](DESIGN.md) gives the threads, style and energy rules in full.

The TypeScript SDK lives in [`sdk`](../sdk): `host.ts` (reconciler host and
event dispatch), `props.ts` (prop normalization), `layout.ts` (flexbox with
Yoga, the engine of React Native and Ink), `session.ts`/`connection.ts`/`store.ts`
(compositor state and durable persistence), `hooks.ts`, `components.ts`,
`layouts.ts`, `shader.ts` (shaders and the standard ones), `animation.ts` (keyframes), `web.ts` (page bundling), `page.ts`
(the in-page runtime) and `runtime.ts` (bundling and hot reload);
[`bin/proscenium.mjs`](../sdk/bin/proscenium.mjs) is its command line.

### Why a separate process

React, npm packages and user code run in Node, never on the compositor's event
loop. A world that throws, loops or is being edited cannot stall frames or
input: clients keep receiving input directly from the compositor, and the scene
stays as last committed. The director reconnects by itself when its connection
drops. A director replaced by a newer one exits instead, and so does one whose
compositor has exited; either unmounts its world first, so the world's effects
clean up, for example by stopping the processes they started.

### Declare targets, animate in the compositor

React renders *targets*, not frames. A changed `x` or `zoom` is one message; the
compositor animates it at the display's refresh rate with a spring or tween from
the node's `transition`. Retargeting starts from the displayed value and keeps
velocity, so interrupted moves stay continuous. Settled channels schedule
nothing. A window is configured once with its target size, not on every frame;
its content keeps its own scale in the animated box in between, held by its top
left corner and cut by the box grown by whatever the client draws outside its
window geometry on purpose (its own shadow, a subsurface), so a stale frame never
spills further, and a frame of the new size crossfades in over the previous one as
the box gets there. A Window's `frameFit` chooses how a frame of another size
shows: `"auto"` as just said, and stretched to a box at rest; `"stretch"`
always stretched; `"anchor"` always held, which suits a box whose edge the
pointer drags faster than the client follows.

A world may still render every frame itself, as a simulation does. An update
that changes only plain props (positions, sizes, opacity, transforms, colors,
text) costs the director little, as fills, borders, shadows and shaders that did
not change are not converted again. While the compositor reads commits slower
than the world makes them, they wait and merge into one, so it is always sent
the latest scene and nothing piles up in between.

Direct manipulation never waits for the director either. Panning the canvas,
zooming around the pointer, moving and resizing windows and dragging nodes run
in the compositor in the same frame as the input, then report where things
ended up (`onDragEnd`, `onResizeEnd`, `useCamera()`), so the world can store it.
A position the world does not change in response is declared again, so the
node springs back to it instead of staying where it was dropped.

## Writing a world

The module's default export is the root component. Host components:

| Component | Purpose |
| --- | --- |
| `Camera` | Declares an output's camera: world point at its center, `zoom`, `rotation`, `minZoom`/`maxZoom` and the `transition` of programmatic moves. The camera itself is compositor state; read it with `useCamera()`, move it with `moveCamera()`. No camera means world = output pixels. |
| `Group` | Transform container; with `width`/`height` (and `radius`) it has a box, which `clip` keeps its children inside, `draggable` lets be dragged and its `shaders` paint. |
| `Window` | A client window by id. `width`/`height` configure the client; omit them for its natural size. `radius`, `border`, `shadow`, `blur`, `dim`, `fullscreen`, `maximized`, `tiled`, `focusable`, `interactive`; `movable`/`resizable` allow native moves and resizes, `resizable="request"` resizes the world lays out itself and `resizeBorder` a band around the window that resizes it; see [Input](#input). A removed window with an `exit` animates out from its last frame, even after its client is gone. |
| `Mirror` | A window drawn once more, live, at any size, e.g. as a switcher's preview: `window` and the decorations a `Window` takes. It takes no input and configures nothing. |
| `Rect` | A group drawing a rounded box: `fill` (color or gradient), `radius`, `border`, `shadow`, `blur` (frosted glass), `clip`, `draggable`; pointer handlers. |
| `Box` | A `Rect` that lays out its children with flexbox; see [Layout](#layout). `Spacer` takes up the free space in a row or column. |
| `Text` | Text laid out by Pango: `<Text size={14} weight="bold">Hello {name}</Text>`. `font`, `color`, `italic`, `markup` (Pango markup), `width` with `align` and `maxLines`, `lineHeight`; `onMeasure` reports its size. A `Text` inside another styles its part, as in React Native: `<Text>Saved <Text weight="bold">3</Text> files</Text>`. |
| `Image` | A decoded image file (PNG, JPEG, WebP, GIF, SVG, ...): `src`, `fit` (`fill`, `contain`, `cover`) plus the `Rect` box props; `onLoad` reports its natural size. `import photo from "./photo.jpg"` gives a `src`. Vector images are rasterized at the size they are drawn; a raster image larger than the screen is decoded no larger than it is drawn, nor than the screen (a quarter more, in half-octave steps), and again larger, up to its own size, when it is drawn larger, as a camera zooms in. `preload` keeps the picture loaded while the node is mounted, drawn or not, and `<Preload sources={paths} size={48} />` keeps pictures nothing shows yet, so they draw in their first frame. |
| `Web` | A page rendered by Chromium: a React DOM module, an HTML file, a built app directory or a URL. See [Web pages](#web-pages). |
| `Background` | Infinite plane with `fill` and a `dots`/`lines` grid; `pan` makes dragging or scrolling it pan the camera, with momentum. |
| `Screen` | Children in an output's logical pixels, unaffected by the camera: HUDs, bars, launchers. |
| `Reserve` | Screen space the world keeps for UI it draws itself, such as a bar: `top`, `right`, `bottom`, `left`, optionally per `output`. Window work areas (`workArea`) leave it free. |
| `Shortcut` | `keys="Super+Shift+Return"`, `onPress`/`onRelease`; consumed before the focused client. The key is a keysym name (`minus`, `equal`, `grave`, `comma`, `BackSpace`, `XF86AudioRaiseVolume`, ...; `-`, `=` and the like are spelled out for you), matched with or without Shift applied, so `Super+Shift+Tab` and `Super+Shift+minus` bind the key printed on the keycap. Digits and `code:N` (xkb keycode N: `code:20` is minus on most layouts) bind by key position. With `repeat`, a held key presses again: the compositor repeats it after 500 ms, then about 33 times a second (see `setInput`). |
| `PointerBinding` | Modifier+button anywhere. `action="move"`/`"resize"`/`"pan"` runs natively; or handle `onDown`/`onMove`/`onUp` (`event.window` is the window under the pointer). |
| `WheelBinding` | Modifier+wheel anywhere; `action="zoom"`/`"pan"` or `onWheel`. |
| `GestureBinding` | Touchpad `swipe`/`pinch`/`hold` with a finger count; `action="zoom"`/`"pan"` or handlers. |

Every visual node accepts `x`, `y`, `transform`, `opacity`, `originX`/`originY`
(fractions of its size; default center), `visible` and `backface` (`"hidden"`,
as CSS `backface-visibility`, skips the node and what it holds while it is turned
away: the far faces of a cube, the back of a card); compositor-drawn ones also
take a `cursor`.
Children paint in order, later on top; reorder windows to raise them. Fills and
border colors take a color or a two-stop gradient
`{ from, to, angle }` (degrees).

`transform` lists functions as CSS `transform` does, applied about the origin,
the last first: `translate(x, y, z)`, `scale(x, y, z)`, `rotate(deg)`,
`rotateX`, `rotateY`, `rotateZ`, `rotate3d(x, y, z, deg)` about any axis,
`skew(x, y)`, `perspective(distance)` and `matrix3d(...)`. Positive `rotateX`
turns the top edge away, positive `rotateY` the right; z points at the viewer.
Transforms compose as 4x4 matrices down the tree, so a group's
`perspective(800)` shows its children's turns and depths in true 3D, for
example windows as the faces of a cube; nodes still paint in tree order, with
no depth sorting.

```tsx
<Window window={id} transform={[perspective(900), rotateY(hover ? 12 : 0), scale(lifted ? 1.1 : 1)]} />
```

A transition animates a transform function by function, between lists of the
same functions or where one list begins the other (the shorter is padded with
functions doing nothing, as CSS pads); other changes apply at once.
Transforms of any kind keep input exact, windows included: pointer events land
on the client pixel shown under the pointer, and native resizes follow a
window's own edges.

Motion props:

- `transition`: `spring({ stiffness, damping, mass, delay, velocity })` (`velocity`
  starts the value at that speed, as when a fling lets go; leave it out afterwards),
  `spring({ duration, bounce })`, `tween(seconds, easing, { delay, repeat })`
  (`repeat: Infinity` loops) or `instant`; or per prop,
  `{ default: spring(), opacity: tween(0.15), borderAngle: tween(4, "linear", { repeat: Infinity }) }`.
  `transition.shaders` moves the uniforms of `shaders` without a motion of their own.
  An easing is a CSS name, a cubic-bezier `[x1, y1, x2, y2]` or any function of
  progress, such as `ease.back()`, `ease.elastic()`, `ease.bounce` or `ease.steps(4)`.
- `initial`: values a new node starts from.
- `exit`: values a removed node animates to before it disappears. With a
  `transition` of its own it leaves on that instead of the node's, so a window
  can close in 120 ms while its `opacity` otherwise changes at once:
  `exit={{ opacity: 0, transition: tween(0.12) }}`. It covers the node's own
  props (`x`, `y`, `width`, `height`, `transform`, `opacity`, `radius`, `color`),
  and with `default` the shaders' uniforms that have no motion of their own.
- `animate`: keyframe animations; see [Animation](#animation).
- `layoutId`: nodes sharing it hand over their on-screen state when one replaces
  the other in the same commit, even under another parent: the new node carries
  on from where the old one was shown. Windows (`window:<id>`) have an identity
  implicitly, so a window moved into another group glides there.
- `interactive={false}` on a `Group`, `Rect`, `Text`, `Image`, `Window` or `Web`:
  the pointer passes through the node to what is below, e.g. a backdrop inside a
  draggable group that should still let the canvas pan. Its children still take
  the pointer.
- `shaders`: shaders of your own that paint the node, filter its content or
  draw it through an effect; see [Shaders](#shaders).

Colors are CSS hex, `rgb()`/`rgba()`, `transparent`, `white`, `black` or
`[r, g, b, a]` in 0..1.

A `ref` on a visual node gives its `id`, `type` and, inside a `Box`, its
`layout`. A `style` prop, an object or an array of them (falsy entries skipped),
is merged under the element's own props, as in React Native:
`<Rect style={[card, selected && raised]} />`.

As a browser paints once per task, everything React commits in one task reaches
the compositor as one transaction, including re-renders from `useLayoutEffect`
and `onLayout`, so a component can measure itself and adjust before anything is
shown.

Hooks and actions:

| API | Description |
| --- | --- |
| `useWindows()` | Mapped windows `{ id, title, appId, mapped, width, height, parent, minWidth, minHeight, maxWidth, maxHeight, pid, xwayland }`, creation order. `parent` is the window a dialog belongs to; the limits are the sizes the client accepts, 0 for none; `pid` is the client's process (an X11 window's as it names it, 0 when unknown), and `xwayland` marks X11 clients. |
| `useWindowIds()` | The ids of `useWindows()`: a new array only when a window maps or unmaps, so memoized children keep still. |
| `useWindow(id)`, `useFocusedWindow(seat?)`, `useModifiers(seat?)` | Compositor state; components re-render only when it changes. `useModifiers` lists the modifiers held, e.g. to end a switcher when they are let go. |
| `useOutputs()` | Outputs with their size, scale, `workArea` (what the world's `Reserve`s leave) and `power` (false while powered off). |
| `setOutputPower(output \| undefined, on, { wakeOnInput }?)` | Powers an output, or all, off or on as DPMS does, e.g. some seconds after locking: the panel goes dark and keeps its size and place, so nothing lays out anew, and draws nothing until it is on. With `wakeOnInput` (the default; it is kept for each output) the compositor powers the output on at a key press, pointer motion, click, wheel, touch or gesture, a frame later, and the input still goes where it would have ; letting go of a key does not wake them. A director that goes away leaves them to wake at any input. Clients can power outputs too, through wlr-output-power-management. Returns false where there is no `"output-power"`. |
| `useCamera(output?)`, `getCamera(output?)`, `moveCamera(move, options?)` | Where a camera is headed, subscribed or once; move it from code. |
| `useClipboard()`, `copyData(mime, data)` | Text copied this session, newest first (memory only), and `copy(text)`; `copyData` puts any data on the clipboard, e.g. a screenshot as `image/png`. |
| `usePersistentState(key, initial)`, `usePersistentReducer(key, reducer, initial)` | `useState` and `useReducer` that survive hot reloads, remounts and restarts (saved as JSON in `$XDG_STATE_HOME/proscenium/<world name>.json`). |
| `useCompositorInstance()` | Names the compositor process, or `null` before it says hello. Window ids start over when the compositor restarts, so persistent state keyed by window id should be forgotten when this changes; the examples' `sync` actions do so. |
| `useShares()`, `acceptShare(id, source)`, `cancelShare(id)` | Screen-sharing requests and running shares; see [Screen sharing](#screen-sharing). |
| `screenshot(source?)`, `encodePng(shot)` | Pixels of a window, an output or a region of one (as small as 1 × 1, e.g. for a colour picker), at full resolution; PNG encoding runs on a worker thread. |
| `focus(id \| null)`, `close(id)`, `launch(command)` | Keyboard focus, polite close, start a client on this display. |
| `warpPointer(output, x, y)`, `warpPointer(window)` | Moves the pointer to a point of an output, or to the middle of where a window is headed (nothing, when the pointer is in its box already): e.g. after focusing by keyboard, so the pointer follows. What the pointer is over now is entered and left as after motion, with `event.warped`, and hovered, so focus-follows-mouse agrees; nothing hears `onPointerMove`, as the user did not move the mouse. A capture or native drag under way follows it as motion. |
| `setInput(settings)` | How input behaves: `repeatRate` (keys a second, 0 for none) and `repeatDelay` (ms) of held keys, for clients and `repeat` shortcuts alike; `hideCursorOnKey` (a key hides the cursor until the pointer moves); touchpads' `naturalScroll`, `scrollFactor`, `tapToClick` and `clickfinger` (two fingers click right, three middle); `numlock` (keyboards start with Num Lock on). Each setting given replaces what was set; the rest keep theirs, by default 33 a second after 500 ms, natural scrolling and tap to click, and the cursor shown. A director that goes away takes its settings with it. |
| `useFeature(name)`, `hasFeature(name)` | Whether the compositor connected to can do something added after protocol 3 first shipped (`"resize-border"`, `"exit-transition"`, `"set-input"`, `"idle"`, `"warp-window"`, `"window-pid"`, `"key-codes"`, `"session-lock"`, `"send-keys"`, `"idle-inhibit"`, `"output-power"`), so a world runs on an older one too: there the SDK leaves out what it lacks, and the world may offer something else. False until the compositor welcomes the director. |
| `useIdleInhibit(active)` | Inhibits idling while `active`, as a window's idle inhibitor does, for what inhibits it outside Wayland: e.g. an application holding a ScreenSaver inhibit over D-Bus. `useIdle` counts from when the last inhibitor, a window's or the world's, lets go, so a film that ends does not lock the screen at once. Needs `"idle-inhibit"`. |
| `useIdle(seconds)`, `useIdleInhibited()` | True once that long has passed without input from the seat's devices while no shown window inhibits idling, false at the next input, e.g. to lock the screen; and whether a shown window inhibits it now, as a video player does while it plays. The compositor keeps the time: an idle session sends nothing. |
| `injectPointer(window, events)` | Pointer events straight to a window, shown or not, the pointer itself untouched: `{ motion: [x, y] }` in the window's logical pixels, `{ button, pressed }` (evdev codes), `{ wheel: notches }`. A press focuses the window; the window keeps drawing a while after, so no events at all wakes it, e.g. after keys. For agents at the computer. |
| `useKeyboardGrab(handler \| null)` | Holds the keyboard while a handler is given: keys no `Shortcut` takes come to it (`key`, `text`, `code`, `pressed`, `repeat`, `modifiers`) instead of windows and pages, which lose keyboard focus meanwhile. The latest grab holds it until it lets go. For dialogs, overviews and world-drawn text fields. |
| `useSessionLock(locked)`, `useSessionLocked()`, `setSessionLocked(locked)` | Lock the session in the compositor, which keeps it locked if the world fails or the director goes away; see [Locking the session](#locking-the-session). |
| `sendKeys(chord, window?)` | Presses and releases a chord's key in the focused window, or the given one: e.g. `sendKeys("Shift+Insert")` to paste where the keyboard was after a popup closes. The window sees exactly the chord's modifiers, whatever the user holds, and then what is held again; a keysym that needs Shift gets it. Resolves `false` where it could not be sent (no "send-keys", locked, a key the keymap lacks), with the reason in the log. |
| `useInput(handler \| null)` | Hears every key and button press, wheel turn and gesture start (`kind`, and `key` or `button`) while a handler is given; each still reaches its target. E.g. to close an overlay at any input. |
| `dwindle`, `masterStack`, `columns`, `grid`, `inset` | Pure tiling layouts from window ids and an area to boxes. |

The SDK knows only the compositor. What a desktop shows about the rest of the
system is world code in TypeScript: the examples'
[`lib/system`](../examples/lib/system) has hooks for the clock, battery,
sound, media players, display brightness, power profile and installed
applications, each following change events while something reads it.

### Animation

`transition` animates a prop from where it is to where it was declared.
`animate` plays keyframes over props, as the Web Animations API does:

```tsx
<Window window={id} animate={{ x: [0, -14, 8, 0], composite: "add", duration: 0.32, key: nudges }} />
<Rect animate={{ transform: [scale(1), scale(1.06), scale(1)], iterations: Infinity, duration: 1.4, ease: "ease-in-out" }} />
<Text animate={{ opacity: (t) => 0.5 + 0.5 * Math.cos(t * 2 * Math.PI), duration: 2 }} />
```

Keyframes are values at even points of an iteration (or at `offsets`), or any
function of its progress. Timing comes from `duration` (seconds), `delay`,
`ease`, `iterations` (or `Infinity`), `direction` (`alternate`, `reverse`, …)
and `composite`: `"replace"` shows the keyframes instead of the prop's value,
`"add"` adds them to it, so a shake works on a window wherever it is (an added
transform appends its functions to the node's own). An
animation keeps running across renders while it stays the same and starts over
when it changes; a new `key` replays it. A finished animation leaves the prop at
its own value.

The compositor plays every animation on its own frame clock, with no messages
while it runs: functions and easing functions are sampled once in the director.
Endless animations wake only the outputs showing them, and stop when their node
is removed.

### Shaders

Everything a node shows beyond its own content (a window, a page, an image,
text) comes from shaders: fills, borders, shadows, frosted glass, dimming and
the background grid are the SDK's standard shaders, and a world adds its own.
A shader is GLSL ES 1.0 defined once, with a stage:

| Stage | Defines | Costs |
| --- | --- | --- |
| `paintShader` | `vec4 paint(vec2 position)`: the color at a point of the node's box, drawn under its content or over it. | One draw, straight into the frame. |
| `filterShader` | `vec4 filter(vec4 color, vec2 position)`: what the node's content shows instead of `color`. | Nothing: the content's own draw runs it. |
| `effectShader` | `vec4 effect(vec2 position)`, reading the node and its children as drawn with `content(p)`. | The subtree drawn offscreen first. |

Use the cheapest stage that can do the job: a paint unless the shader reads
the node's pixels, a filter if it reads them only at its own position, an
effect otherwise. Nodes then use shaders in `shaders`, with uniforms that
animate like any prop:

```tsx
import { paintShader, Rect, spring } from "proscenium";

const ring = paintShader({
  uniforms: { tint: 4, width: 1 },
  extent: { pixel: 2, uniforms: { width: 2 } },
  gate: "width",
  source: `vec4 paint(vec2 p) {
    vec2 q = abs(p - size * 0.5) - size * 0.5 + radius;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
    float edge = clamp(0.5 - abs(d) / pixel + 2.0 * width, 0.0, 1.0);
    return vec4(tint.rgb * tint.a, tint.a) * edge;
  }`,
});

<Rect width={200} height={120} radius={16} fill="#334155"
      shaders={[{ id: "ring", shader: ring, layer: "over", uniforms: { tint: "#f59e0b", width: focused ? 1 : 0 } }]}
      transition={{ shaders: spring() }} />
```

Every shader reads `size` (the node's box), `radius` (its corner radius),
`pixel` (local units per output pixel) and its own uniforms, which are numbers,
vec2s, vec4s or colors (straight RGBA: premultiply in the shader). Colors it
returns are premultiplied; a paint's and an effect's are multiplied by the
node's opacity. A shader is sent once, before the first commit that uses it,
and builds on the driver's threads; a shader that does not compile leaves the
node without it and reports its log through `onError`, with line numbers
counted in its own source.

| Definition | Meaning |
| --- | --- |
| `uniforms` | Each uniform's number of values: 1, 2 or 4. |
| `reads` | `time` (seconds the use's clock has run), `pointer` (in local units, followed with no message to the director), `output` (`to_output(p)`, `from_output(p)` and `output_size`: where the node lies on its output, in output-logical pixels, also with no message), `backdrop` (`backdrop(p)`, what is behind; a paint's `{ blur: "uniform" }` blurs it), `local` (an effect reading `content` only at its own position, so a change repaints only where it happened; an effect sampling anywhere else must not say so). |
| `extent` | How far a paint or effect draws beyond the box, per side: `pad` plus `pixel` output pixels plus `radius` times the corner radius plus each uniform's value (raised to its `floor`) times its coefficients; a list of such forms means their largest. Pixels outside are never shaded, so keep it tight. |
| `opaque` | A paint: where it is opaque (`{ inset, when }`), so what it hides is never drawn. A filter: `true` if opaque content stays opaque. |
| `hole` | A paint: where it draws nothing (`{ inset, when }`), so a border alone draws and repaints only its ring. |
| `gate` | Uniform components of which one must be above zero for the shader to show anything; otherwise it is skipped at no cost. |

| Use | Meaning |
| --- | --- |
| `id` | Names the use on its node; its values animate on from what the use of the same id showed. The decorations take `box`, `shadow`, `blur`, `dim` and `plane`. |
| `uniforms` | Values; changes animate with the use's `transition`, else `transition.shaders`, else the default. |
| `layer` | A paint `"under"` the content (default) or `"over"` it; either way under the children. |
| `area` | `"output"` covers the whole output; positions and `size` are then output pixels. |
| `time` | `false` holds the clock. A running clock repaints every frame the node is shown. |

A node takes one filter (a window's `dim` is one) and one effect; a group has
no content to filter. A use added to a node already shown
animates in from all-zero uniforms, and a removed one animates to zero before
it goes, so draw nothing at zero; with a gate on the uniform that fades it, a
shader waiting at zero costs nothing. `initial` and `exit` take
`shaders: { ring: { width: 0 } }`, and
`animate={{ shaders: { ring: { width: [0, 2, 0] } } }}` keyframes a uniform.
The examples' windows burn in and out this way:

```tsx
<Window window={id} shaders={[{ id: "dissolve", shader: dissolve, uniforms: { amount: 0, margin: 64 } }]}
        initial={{ shaders: { dissolve: { amount: 1 } } }} exit={{ shaders: { dissolve: { amount: 1 } } }} />
```

The decoration props are shorthands for the standard shaders, which the SDK
exports for use in `shaders` too: `fill` and `border` are `boxPaint`, `shadow`
is `boxShadow`, `blur` is `backdropBlur`, a window's `dim` is `dimFilter`, and
a background's `fill` and `grid` are `planePaint`. They draw in this order:
shadow, backdrop blur, the node's own paints under its content, fill and
border, the content, then paints over it. A window's or page's border is a
frame outside it, drawn before the blur inside it; an image's is drawn over the
image. The examples' shaders are in
[`lib/effects.ts`](../examples/lib/effects.ts): windows burn in and out, the
bar is liquid glass, a paint that bends and frosts what is behind it, and
[`ScreenEffects`](../examples/components/ScreenEffects.tsx) puts three
whole-screen effects on keys: a night light (Super+N), an old CRT (Super+R)
and a magnifying lens that follows the pointer (Super+Z). See
[SHADERS.md](SHADERS.md) for the design.

### Layout

`<Box>` lays out its children like a `display: flex` div, with the web's
defaults: `flexDirection` (row), `justifyContent`, `alignItems` (stretch),
`alignContent`, `flexWrap`, `gap`/`rowGap`/`columnGap` and `padding` (also
`paddingX`, `paddingTop`, ...). Its children take `flexGrow`, `flexShrink`,
`flexBasis`, `alignSelf`, `margin`, `minWidth`/`maxWidth`, `aspectRatio`,
`width`/`height` (pixels or percentages), `display="none"`, and
`position="absolute"` with `x`/`y`. Every visual node can be a child; only a
`Box` lays out its own children, so a `Rect` or `Group` inside one places its
children by `x`/`y` as usual, and an outermost `Box` is placed by its own `x`/`y`.

```tsx
<Box x={8} y={8} width={output.width - 16} height={34} paddingX={8} alignItems="center"
     radius={12} fill="#ffffffc7" blur={22}>
  <WorkspacePills />
  <Spacer />
  <Image src={volumeIcon} width={16} height={16} />
  <Text size={13} maxLines={1} marginLeft={6}>{`${volume}%`}</Text>
</Box>
```

Layout runs in the director at each commit with
[Yoga](https://www.yogalayout.dev/) and reaches the compositor as plain
`x`/`y`/`width`/`height`, so a node's `transition` animates layout changes like
any other. Text is sized by the compositor's own Pango, at the width it is
given: single-line text ellipsizes, longer text wraps. A commit with text not
measured before waits for the sizes (one round trip, cached afterwards), so
text never jumps into place. `onLayout` reports a node's new box after the commit
that changed it.

### Web elements

A component written for the web, with `<div>`, `<span>`, `<img>` and inline
`style` objects, renders as scene nodes too, so one module can be shown by the
compositor and by a browser and look the same
([`examples/html.tsx`](../examples/html.tsx) puts both side by side):

```tsx
<div style={{ width: 320, padding: 16, borderRadius: 12, backgroundColor: "#fff", boxShadow: "0 8px 24px #0003" }}>
  <h2 style={{ fontSize: 17, fontWeight: 700 }}>Title</h2>
  <p style={{ lineHeight: 1.5 }}>Some <b>bold</b> text.</p>
  <button style={{ padding: "8px 14px" }} onClick={save}>Save</button>
</div>
```

This is a translation of props ([`html.ts`](../sdk/src/html.ts)), not an HTML
engine: each element becomes the Box, Text or Image it stands for. What it
takes is the part of the web that comes out the same on both sides:

- **Boxes** (`div`, `section`, `button`, `ul`, `li`, ...) are blocks, children
  top to bottom and as wide as the box, or flex containers with
  `display: "flex"`. Sizes are border-box. `position: "absolute"` with
  `left`/`top`/`right`/`bottom`, margins, padding, gaps and the flex properties
  work as in CSS.
- **Text** goes in text elements (`span`, `p`, `h1`..`h6`, `b`, `i`, `a`,
  `code`, ...), which nest to style parts of it, with `<br>` between lines; a
  box may hold strings instead when they are all it holds. `color`, `font*`,
  `lineHeight`, `textAlign` and `whiteSpace: "nowrap"` are inherited.
- **Looks**: `backgroundColor` (or a two-color `linear-gradient`), one `border`
  for all sides, one `borderRadius`, the first `boxShadow`, `opacity`,
  `transform`, `overflow: "hidden"`, `backdropFilter: "blur()"`, `cursor`, and
  `transition` of opacity, transform, colors, shadow and radius, which the
  compositor animates.
- **Events**: `onClick`, `onContextMenu`, `onMouse*`, `onPointer*` and `onWheel`,
  with `clientX`/`clientY`, `button` and the modifier keys.

There is no cascade: `className`, stylesheets, `:hover`, grid, floats, inline
flow of boxes among text, scrolling, forms and focus are not there, and what is
left out warns once in the log. A browser needs the SDK's `webBaseCss`
(`import { webBaseCss } from "proscenium/page"`, in a `<style>`), a reset giving
it the same defaults. Web elements and the SDK's own nodes mix freely in a world.

### Input

Input is resolved synchronously in the compositor against what was last
presented, so clients never wait for the director:

1. A matching `Shortcut` consumes a key; everything else goes to the world while
   it holds the keyboard (`useKeyboardGrab`), else to the focused page, else to
   the focused window. A key goes where its press went until it is released.
   The pointer needs no such grab: the scene decides where it goes (item 2), so
   a screen-sized node with handlers already takes it all. A press on a window focuses it
   (click-to-focus), new windows receive focus when they map, and closing the
   focused window returns focus to the latest one still on screen; `focus()`
   overrides all three. A client asking to be activated is focused, unless its
   window's node handles `onActivateRequest`, e.g. by showing its workspace first.
2. A pointer press first tries `PointerBinding`s (exact modifier match). Then the
   topmost window, page or node under the pointer receives it. Nodes
   are transparent to input unless they, or an ancestor, have pointer handlers or
   a `cursor`; a `Rect`, `Box` or sized `Group` with them catches the pointer over
   its whole box, like a div.
3. As in the DOM, `onPointerDown`, `onPointerMove`, `onPointerUp` and `onWheel`
   bubble from the node under the pointer through its ancestors, with
   `event.target`, `event.currentTarget` and `event.stopPropagation()`.
   `onPointerEnter` and `onPointerLeave` behave like `mouseenter` and
   `mouseleave`: each node hears them once as the pointer crosses its box,
   whichever of its children the pointer is over, with `relatedTarget`. They
   also come when the scene moves under a still pointer, as do client enters.
4. A node or binding that receives a press captures the pointer until every
   button is released, like DOM pointer capture.
5. A window with a `resizeBorder` has a band that wide (in its own units, so it
   zooms with it) around the outside of its box, over whatever lies under it,
   and over what its client draws outside the box but its popups. On the band
   the cursor shows the resize arrow of the edge, or of the corner within 18 px
   of one, the window's node is entered but its client is not, and a left press
   resizes the window by those edges. A
   window drawn over the band has the pointer there; neighbours' bands overlap
   in the gap between them and the upper one wins. Clipping groups clip the
   band too. Fingers have no band.
6. `resizable` windows resize natively, from the band, a `PointerBinding`
   `action="resize"` (by the corner nearest the pointer) or the client's own
   edges. `resizable="request"` turns the same three into requests: the window
   stays where it is declared while `onResizeStart`, `onResize` and
   `onResizeEnd` carry the box the pointer asks for (the box at the start with
   the dragged edges moved by the pointer, at least 120 × 80, in the parent's
   space) and its `edges` (top 1, bottom 2, left 4, right 8), for the world to
   lay out, e.g. as split ratios. Either way the client is told it is being
   resized.
7. Pointer events carry the position in output pixels (`screenX/Y`), world space
   (`worldX/Y`), the target's parent space (`x/y`) and its own space (`localX/Y`).
8. Updates from a press render before the next event is handled, like a click
   in React DOM; updates from moves, wheels and drags are batched.

Shortcuts and bindings are inactive while no director is connected, and a
director that goes away gives the keyboard back. Ctrl+Alt+F1 to F12 switch
virtual terminals on a real seat before anything else hears of them, locked or
not, grabbed or not.

`sendKeys` goes to its window whatever holds the keyboard. A window that has
the keyboard keeps it, so a paste it starts is not interrupted, and a shortcut
may send keys on press: the key that fired it was never sent to the window,
and a key the window was told is held is released first. A window that has not
gets the keyboard for that one key and gives it back. So a picker may let go
of its grab and paste in one handler. It is sent after the messages of the handlers and effects of the same
turn, so a `focus()` made there first decides the window. `useInput` only listens: what
it hears still reaches its target, and nothing waits for the director.

Over a client the pointer shows the cursor that client set. Elsewhere it shows
the `cursor` of the node under it, inherited from its parents, as CSS names it
(`"pointer"`, `"text"`, `"grab"`, `"none"`, ...); native moves show a grabbing
hand and resizes the edge's arrow. Shapes come from `XCURSOR_THEME` at
`XCURSOR_SIZE`, rendered at each output's scale. A hidden cursor (`"none"`,
`hideCursorOnKey`, a client hiding it) shows an image of nothing rather than no
image, as a cursor plane switched off makes some drivers (msm) fail commits.

### Locking the session

A world's lock screen is a picture and a keyboard grab, which last only as
long as the world does. `useSessionLock(true)` asks the compositor to hold the
session locked itself, as long as it runs and whatever happens to the world:

- No client hears keys, the pointer, touch or gestures, and none keeps keyboard
  or pointer focus (it comes back on unlock). A window that maps meanwhile does
  not take focus. Drags and client popup grabs end; no drag icon or
  client-set cursor shows; unplaced windows do not cascade.
- `PointerBinding`s and other bindings stand down, and so do all `Shortcut`s
  but those marked `whileLocked` (e.g. the volume keys). Keys neither takes go
  to the world's keyboard grab if it holds one, else nowhere: the lock's own
  field takes them with `useKeyboardGrab`. The compositor's own camera moves
  (a `pan` background dragged or scrolled) stand down too, and windows'
  idle inhibitors count for nothing, so the outputs may idle off.
- The lock is sent before the commit that draws it, and unlocking before the
  commit that takes it away. Unmounting the component, the world failing, a
  reload, the director crashing or a new director connecting change nothing:
  only `useSessionLock(false)` (or `setSessionLocked(false)`) from a director
  that holds the lock opens it.
- A director that connects to a locked session (a restart, or a world
  connecting anew) finds `useSessionLocked()` true. Until it locks too, its
  commits are set aside and the last picture stays; locking replays its whole
  scene. Nor does it focus, close or fade windows, move a camera or the
  pointer, play input or accept a share meanwhile; its captures fail; its
  keyboard grab and `useInput` stand but hear nothing until it locks. While no
  director holds the lock no client's pixels are drawn at all, so nothing a
  window shows comes through the frozen picture. The SDK's safe
  mode, which takes over when no version of the world renders, does lock and
  shows plain black saying the world failed to load; it never unlocks.

```tsx
const found = useSessionLocked();
const [locked, setLocked] = usePersistentState("locked", false);
useEffect(() => { if (found && !locked) setLocked(true); }, [found]);
useSessionLock(hasFeature("session-lock") ? locked : undefined);
```

A stuck lock (a world that does not come back, a lock UI that cannot check a
password) is left by switching to a text console with Ctrl+Alt+F2 or so,
logging in and fixing the world, which reloads and shows its lock again; or by
ending the session (`loginctl terminate-session`, or restarting the
compositor's unit), which ends every client with it. Restarting only the
director does not unlock: the session stays locked until a director that
locked unlocks it.

What shows: the windows go on being drawn under the world's lock picture on
each output that was there when the lock was taken, so the picture must cover
them (a blurred desktop behind the lock is drawn from them). An output that
comes while locked (a monitor plugged in, the remote viewer's) or changes its
place, size or scale draws no client until the session unlocks, only what the
world draws there. A paint or effect of the lock's whose shader does not
compile is drawn opaque black. Once the world unlocks, the windows show under
its lock picture as it leaves.

The remote viewer streams an output as it shows, so while locked it streams the
lock; its keys and pointer play like local ones, reaching the lock's field and
no client. It is sent no clipboard while locked, and what it sets is not taken.

What it is not: this is not `ext-session-lock-v1`. The lock screen is the
world's, in the same process as the rest of it, so a world that locks and then
unlocks by mistake is unlocked. Screen-sharing clients that already stream go
on streaming what they share (a window share shows the window). Clients can
still read and set the clipboard, the one they were offered and through
wlr-data-control (as `wl-paste` and clipboard managers do). It holds against
someone at the keyboard and mouse, not against programs already running as the
user, which can talk to the compositor's director socket.

### Web pages

```tsx
<Web src="./panel.tsx" x={40} y={40} width={360} height={480} radius={14} blur={24}
     props={{ count }} onMessage={(name, value) => name === "increment" && setCount(count + 1)} />
```

```tsx
// panel.tsx: an ordinary React DOM component, bundled for the browser.
import { send } from "proscenium/page";
export default function Panel({ count }: { count: number }) {
  return <button onClick={() => send("increment")}>Clicked {count} times</button>;
}
```

Relative `src` paths resolve against the world file; a module elsewhere names
its page with `import panel from "./panel.tsx?url"`, which yields the page's
absolute path, as image imports do. A module source is bundled with esbuild and
this SDK's React DOM; the images, fonts, video and audio it imports are copied
next to it and import as URLs. It is then mounted by the page runtime, which
passes the node's `props` (re-rendering in place when they change) and delivers
`send(name, value)` to `onMessage`. Saving the module
reloads only that page. The page is an ordinary scene node: it transforms,
rounds, blurs what is behind it and animates like any other, and receives
pointer and keyboard input like a window; `autoFocus` gives it the keyboard
whenever it appears. A page whose drawing must match its place, such as one
drawing a stretch of the canvas, is given a `frameTag` with each place, and
calls `tagFrames(tag)` once it has drawn for it: the compositor shows each frame
where the node was while it had that frame's number, so the frame and the place
change together (see
[DESIGN.md](DESIGN.md#pages-that-draw-the-canvas-lie-on-it-and-move-with-their-frames)). One
Chromium helper process serves every page, starting
with the first and stopping after the last. Pages hand their frames over as
dma-bufs, of which the helper copies and the compositor redraws only the area
Chromium reports changed, in a compressed layout where the GPU has one (a mostly
clear page then costs little to copy and draw); they stop painting while no output shows them, and
raster at the scale they are seen at once a zoom has held still for 200 ms. A reload of the world hands each page to
its replacement node, so pages keep running. Web nodes need the helper, built
with `-Dweb=enabled` against CEF (see the [README](../README.md#build)).

A page that changes every frame costs a whole Chromium frame each time: on an
Iris Xe laptop at 2256 × 1504, a full-screen canvas that only clears takes
about 250 ms of CPU and 700 ms of GPU time a second, and video plays from
software decoding. A small change, such as a spinner on a big page, costs the
helper and the compositor only its own area, but a canvas cleared every frame,
as Excalidraw's is while the user draws, changes all of it. Keep pages for what shows briefly or changes rarely, and
draw what moves all the time with nodes: the compositor runs their animations
itself and repaints only where they change. The canvas world's paper does both:
its Excalidraw page is out only while the user draws, and the rest of the time
each drawing is an `Image` of the PNG the page exported for it.

### Hot reload

The runtime bundles the world with esbuild, sharing one React, one session and
one store across reloads. It watches the bundle's source directories with
inotify (esbuild's own watch mode polls), so an unchanged world costs nothing.
A reload remounts the world in one commit; nodes with the same identity inherit
their displayed state, then animate to their new targets. Use
`usePersistentState` for state the edit should keep. A build error keeps the
running version. A world that throws while rendering falls back to the last
version that rendered, or to a safe mode that keeps every window reachable.
Agents can therefore iterate on a running desktop by editing files.

### Bars and other chrome

A bar is ordinary scene nodes in a `<Screen>`, plus a `<Reserve>` so windows
keep clear of it. The examples' [`Bar`](../examples/components/bar/Bar.tsx) is a
liquid-glass `Box`, whose paint frosts and refracts what is behind it, with the
world's controls on the left (workspace pills in `hypr.tsx`), the focused
window's title in the middle, and what is playing,
sound, clipboard, battery and the clock on the right. These open menus (now
playing with playback controls and volume; clipboard history; battery, display
brightness and power mode), rendered by one React DOM page
([`pages/bar-menu`](../examples/pages/bar-menu/index.tsx)) that stays loaded, and costs
nothing, while hidden. The bar also binds the volume, mute, playback and
brightness keys, showing each level change briefly:

```tsx
<Reserve top={44} />
<Screen output={output.name}>
  <Box x={8} y={8} width={output.width - 16} height={32} justifyContent="center" alignItems="center"
       radius={10} fill="#ffffffd9" blur={18}>
    <Text size={13} weight={600} maxLines={1}>{title}</Text>
  </Box>
</Screen>
```

Each of its items is a `Box` that sizes to its content and handles the pointer
for everything in it; the highlight and the menus follow the items' `onLayout`.

Its text is rasterized only when it changes, and its sources are event-driven
(`pw-mon` for sound, `upower --monitor` for the battery, `dbus-monitor` for media
players; see [`lib/system`](../examples/lib/system)), so an idle bar costs
one director wakeup and one small repaint a minute.

## Screen sharing

The compositor serves the desktop portal's ScreenCast backend itself, as
`org.freedesktop.impl.portal.desktop.proscenium` on the session bus
(`--no-screen-sharing` turns it off; headless sessions have none). On a seat it
owns, it runs
[`scripts/setup-desktop-session`](../scripts/setup-desktop-session), which
installs [`data/proscenium.portal`](../data/proscenium.portal) and
[`proscenium-portals.conf`](../data/proscenium-portals.conf) for the portal
frontend and restarts the frontend, so ScreenCast requests reach the
compositor; [`data/README.md`](../data/README.md) explains the files for other
setups.

What to share is the director's decision. Pending and running shares arrive
through `useShares()`; the director answers each request with
`acceptShare(id, source)` (a window, an output, or a region of one) or
`cancelShare(id)`, and can stop a running share the same way. The examples'
[`ShareChooser`](../examples/components/ShareChooser.tsx) dims the screen under a React DOM
chooser ([`pages/share-picker`](../examples/pages/share-picker/index.tsx)) with an
area selection, and the bar shows a sharing indicator that stops every share.

A shared window is captured from its own surfaces, so it streams while covered,
offscreen or on another workspace; a screen or region is rendered from the
display list as the output presents it. Either way a share captures only while a
consumer streams it and after the source changed, at most 30 times a second,
with four frames a second to keep a still stream alive, and never forces an
output frame. With no share streaming, sharing costs nothing.

## Remote access

`--remote PORT` (or `--remote ADDRESS:PORT`, or `PROSCENIUM_REMOTE` in the
environment; [`scripts/run-session`](../scripts/run-session) passes it on)
streams an output to web browsers as H.264 and lets them drive the session with
their pointer and keyboard. Open `http://localhost:PORT/` on the same machine,
or `https://HOST:PORT/` from another: browsers decode with WebCodecs only on
secure pages, so the same port also speaks TLS, with a self-signed certificate
the compositor makes on first use and keeps in
`$XDG_STATE_HOME/proscenium/remote.pem` (accept it once per browser). There is
no password: anyone who reaches the port controls the session, so listen on a
trusted network, or on `127.0.0.1` behind an SSH tunnel.

Frames come straight from the output: after the render thread draws one (and
after the fence the output's commit waits on, so the screen never waits for the
stream), the GPU scales a copy to the stream's size (at most 2560×1600), converts
it to the encoder's I420 in a shader, and reads it back asynchronously behind a
fence, which the compositor collects when done. Streaming never stalls the loop,
draws the scene twice or converts colours on the CPU, and reads back 1.5 bytes a
pixel. Only changes are sent,
at most `PROSCENIUM_REMOTE_FPS` (60) a second, and nothing is captured while no
one watches. A thread of its own encodes with the first hardware encoder
libavcodec can open, VA-API, then NVENC, then V4L2 (Raspberry Pi and other
SoCs), and falls back to x264 tuned for zero latency, on half the cores and at a lower
priority than the compositor so the session itself stays smooth;
`PROSCENIUM_REMOTE_ENCODER=h264_vaapi` (or another) insists on one and
`PROSCENIUM_REMOTE_BITRATE` sets kilobits a second (by default about 0.08 bits
a pixel at full rate). There are no B-frames and no buffering: each frame goes
out as soon as it is encoded, a viewer that falls behind skips to the next
keyframe instead of queueing, and the page decodes with latency optimization
and drops late frames.

Input plays through a pointer and keyboard of the remote's own, so shortcuts,
bindings and clients treat it as local input. The page draws the pointer itself
in the shape the compositor shows (the stream carries none), so it moves at
the browser's own rate. Its fullscreen button locks the keyboard where the
browser allows, so Super, Escape and Alt+Tab reach the session.

Gestures arrive as a touchpad's, so the world's `GestureBinding`s and clients see
them. Browsers never see a touchpad's fingers, but they report its pinch (as
Ctrl+wheel, or Safari's gesture events), which the page plays as a two-finger
pinch. A touchscreen's fingers are all seen: two pinch and three or more swipe.
Three-finger swipes on a touchpad stay with the viewer's own system, so the
page's swipe toggle turns two-finger scrolling into a three-finger swipe.
`PROSCENIUM_REMOTE_OUTPUT` picks the output; the first one streams otherwise.

The page is "Proscenium Remote" until the world names it. A world module that
exports a `remoteIdentity` beside its default component gives the page its
title, its name as an installed app and its icons, for as long as that version
of the world is loaded:

```tsx
import type { RemoteIdentity } from "proscenium";

export const remoteIdentity: RemoteIdentity = {
  name: "Proscenium Remote",
  shortName: "Proscenium",                         // under an app icon; the name by default
  icon: ["icons/192.png", "icons/512.png"],     // square PNGs, from the entry's directory
};
```

One icon serves as both sizes. Browsers crop app icons to a circle on some
platforms, so keep the mark within the middle of the picture.

## Computer use

A world can let agents use the computer as a person does, from screenshots, a
pointer and the keyboard, by rendering `ComputerUseService` from
[`lib/computer-use.ts`](../examples/lib/computer-use.ts) with an `AgentSurface`:
pixels of the world's own, which agents work on wherever the view looks. The
service serves several agents at once on
`$XDG_RUNTIME_DIR/proscenium-computer-use.sock`, one a connection:

- Each has a pointer of its own on the surface. A click, drag or scroll goes
  straight to the window under it through `injectPointer`, whether any output
  shows that window or not; the person's pointer and the view stay put, and the
  window keeps drawing a while after, so its pixels show what was done.
- A screenshot is any region of the surface, at most 1400 pixels a side, made
  from the windows' own pixels and the paper's drawings, with a list of the
  windows and where they lie.
- Keys go to the window the agent last clicked, given the keyboard quietly
  (`focusedByAgent` tells a world not to bring it into view), through
  `proscenium-drive`, the virtual keyboard beside the compositor's binary (on a
  real seat the compositor offers virtual input to that binary alone). There is
  one keyboard, so what reaches windows takes turns, a whole action at a time.
- A `draw` is a freehand stroke through up to 400 points, in a colour and
  width, put on the world's paper directly: an Excalidraw element and its
  picture in the paper's document, shown at once whether the paper is out or not.
- A `talk` hands something to another agent at the computer, by its name, about
  a bug, a document, code, a pull request, a check or a chat, for the world to
  show them meet.
- Keys that open an application make the next window the agent's own, for the
  world to show it opening.

`useComputerUse()` tells the world what each agent does, a screenshot once it
is taken, and `stopComputerUse()` lets one go, or all.
[`scripts/computer-use-mcp.mjs`](../scripts/computer-use-mcp.mjs) is the MCP
server an agent talks to; for Claude Code:

```sh
claude mcp add proscenium -- node /path/to/proscenium/scripts/computer-use-mcp.mjs
```

Agents type plain ASCII.

## Protocol

The director and the compositor exchange newline-delimited JSON over
`$XDG_RUNTIME_DIR/proscenium-<pid>.sock` (mode 0600), passed to the director in
`PROSCENIUM_SOCKET` along with the compositor's pid in `PROSCENIUM_PARENT`. The
director says `hello`, receives a `welcome` snapshot of outputs, windows,
cameras, focus and shares, then streams scene `commit`s (`create`, `set`,
`insert`, `remove`, `reset`) and a few imperative requests. The compositor
streams state changes and handler events back. Reads and writes never block the
compositor's event loop, both directions are bounded, and high-rate reports such
as drag progress and camera positions are coalesced to at most one every quarter
refresh.
Wire values are canonical (straight-alpha colors in 0..1, radians, seconds, flat
properties); the SDK translates ergonomic props, and the
compositor decodes with its own bounded JSON parser and validates every value
against `PROP_SPECS` in [`props.c`](../src/props.c).

A newer connection replaces the current director, and its first commit starts
with `reset`, so a restarted runtime takes over without windows jumping. While no
director scene is active, unplaced windows cascade on the first output, so a
missing or crashed director never hides them.

[PROTOCOL.md](PROTOCOL.md) specifies every message, op, property, event and
error in full. It is version 3.

## Rendering and damage

Every frame flattens the scene into buffer-space draw items for each output.
Comparing their signatures (transform, size, colors) with the previous frame
yields exactly the damage from scene edits and animation; client and page
damage is projected through the same transforms. A client commit that keeps its
surfaces' geometry only damages what it drew: the display stays, and its items
draw the newest buffers. An item appearing or leaving damages only itself, and
when items change places only the fewest that moved are damaged (all but a
longest run still in the old order). wlroots' damage ring keeps that damage per
buffer, so each frame repairs what changed since that buffer was last drawn.

Each rectangle of the repair is a paint pass: it clears and redraws, bottom
first, the items it touches. A pass costs about as much as 12000 more pixels, so
nearby rectangles merge into one pass when that is cheaper, and the whole
output is redrawn in a single pass once that is cheaper than the rectangles. A
frame that changes no pixels and owes no client a frame callback is not
committed.

- Everything but content is drawn by shaders, evaluated in node space, so
  boxes, gradients and borders (signed-distance fields in `boxPaint`) stay
  antialiased at any zoom or rotation. A paint's quad, damage and occlusion
  follow the bounds its definition declares, evaluated from the values on
  screen every frame: a shadow's quad grows with its blur, a border alone is
  drawn and damaged as its ring, so a spinning gradient border does not
  repaint the window inside it, and an opaque fill hides what lies beneath.
  Each program keeps its uniform values, so a draw sends only what changed.
- A paint reading its backdrop gets what is drawn behind it through a dual
  Kawase blur. It reads every pixel of its area, so damage reaching the area
  repaints all of it in one pass (merged with any area it overlaps), and the
  other passes leave it alone; damage elsewhere stays as small as it was.
- A filter is compiled into the program drawing its node's content, so dimming
  a window costs nothing beyond the window's own draw.
- A node with an effect draws its subtree into an offscreen target covering
  just its area, through a viewport offset so everything draws as it would on
  the output, then runs its shader over that area.
  What it contains is diffed, damaged and culled as usual; a non-local effect is
  repaired like a backdrop reader, whole.
- Offscreen targets (effects', blur's) are pooled and go two seconds after their
  last use, but the largest effect target of each role outside other effects and
  the blur chains stay at rest for five minutes unused, within 48 MB, and serve
  every effect they fit: the first use of a new output-sized target costs the
  driver several milliseconds in the frame starting an effect, and on a desktop
  effects come seconds apart. They go sooner when an output goes or changes size.
- A window's large shared-memory buffers (512 × 512 and up) go up where frames
  draw, between them and in their order: the commit only copies the pixels the
  client changed into memory of the compositor's own, which takes no driver
  lock, and the client gets its buffer back at once, as before. An upload on
  the main thread waits on the driver while a frame draws, and slows the frame
  in turn. Past 64 MB of copies queued, and without a render thread, buffers go
  up on the main thread at commit, a large one held back while it would make a
  frame late.
- A screenshot never holds the compositor's loop: what it shows is taken when
  asked, drawn between frames where frames draw, read back into a pixel buffer
  behind a fence, and written to its file on a thread of its own (GLES 3;
  without it, read back while the loop waits).
- Text is laid out once per change and rasterized per output at the scale it is
  seen; while a zoom is under way rasters step in half octaves, and the first
  still frame renders them exactly. Pango lays text out at its logical size and
  Cairo scales the outlines, since Pango told the scale would look the font up
  again for each one, at milliseconds a raster. Text whose scale changed is
  rasterized on the media worker thread, which also decodes images, while the
  raster at hand is drawn scaled; new or edited text is rasterized at once, up to
  3 ms a frame, and on the worker beyond that. Images release their textures a
  while after they were last on screen.
- A window drawn small, as a card, a thumbnail or zoomed out, is sampled from a
  half-size copy with mip levels, made once per commit and kept while a display
  shows it, so it stays smooth for one texture read per pixel. Other minified
  textures use a bounded box filter over each output pixel's footprint.
- An item under an opaque item painting all of a repair pass is not drawn; a
  large one partly under opaque items, like a window's shadow or the canvas under
  rooms, is drawn only in the bands around them.
- The cursor is wlroots', on the output's hardware cursor plane where it has
  one, so it moves without a frame being drawn: its place goes with the next
  commit of the output, a frame already drawn or an empty one. Without a plane,
  wlroots draws it over the frame as that is committed, and the frame repairs
  only where it was and is. Either way it is where the pointer is at the commit.
- Pointer input picks against the frame on screen while the next is on its way,
  so moving the pointer during an animation never rebuilds the display between
  frames.
- Commands go to the GPU every millisecond of drawing rather than when the frame
  ends, so the GPU draws while the CPU records the rest. Without a render
  thread, once frames follow each other at the display's rate, each starts as
  late as its measured cost still meets the next vblank, so input arriving
  meanwhile makes it into the frame. With one, a frame starts at the flip and
  may be built while the one before it draws, which keeps a heavy scene at
  the display's rate but shows what came in a refresh later.
  `PROSCENIUM_LATE_START=1` starts them as without a render thread, one at a
  time and as late as what starting to drawn took lately still meets the
  vblank, for as long as that fits a refresh (a heavier scene is pipelined as
  before): input then reaches the screen about a refresh sooner, but a frame
  that takes longer than it did lately misses its vblank. So frames are
  pipelined as before for a few refreshes where one is known to cost more: when
  nodes come into the scene (a menu, the lock, a window), whose first draw costs
  the driver more, and before the first slice of a large picture, which waits
  for a frame drawn ahead. Should frames started late still miss their vblank
  three times within two seconds, late starts pause on that output for ten
  seconds, twice as long each time they pause again within a minute, and the
  log says so once a pause (`frames start pipelined for N s`), so turning it on
  never leaves frames worse off for long. `PROSCENIUM_ONE_FRAME=1`
  only keeps a frame from starting while the one before it draws.
- Offscreen items are culled; windows join only outputs where they are visible,
  visible clients receive frame callbacks even when their pixels were not
  repainted, and pages nobody sees stop painting.
- A frame drawn ahead waits for the flip before it, and is committed a
  millisecond after the flip: msm sends the flip's event before the commit
  behind it is all done, and refuses (`EBUSY`) a commit made in between. A
  commit that fails anyway is made again with the same frame after 1, 2 and
  4 ms; only then is the frame dropped and the output repainted whole, by a
  frame a refresh later. Frames dropped in a row wait twice as long each time,
  up to a quarter of a second, so an output that keeps failing costs a few
  tries a second while input goes on as ever.
  `PROSCENIUM_FLIP_SETTLE` sets that wait in microseconds (1000 by default,
  0 for none, a quarter refresh at most); raise it when the journal still shows
  `commit failed … try 1 … N ms after the last flip` with N just above it.
- wlroots copies a client's shared-memory buffer into a texture as the commit
  is applied, on the main thread: only the damage when the texture can be
  updated in place, but all of it for a new size or while a frame still holds
  the texture, 5 to 25 ms for a large window. While something moves on an
  output, such a commit is applied at once only if its copy, as long as copies
  of its size took lately, ends before any output showing motion needs the
  loop again (a drawn frame's commit at the coming flip, or the start of the
  next frame in time for its vblank). Otherwise it is held back
  (`wlr_surface_lock_pending`), a frame is asked for where the window shows,
  and it is applied just after that frame has been handed to be drawn, in time
  for the frame after: one at each frame start, and more while they fit,
  windows shown first. So a hold costs a client one frame at most, and only
  when its copy would have made a frame late. The hold is bounded: none waits
  past 50 ms, one waiting 34 ms goes first, shown or not, a timer lets one go
  when no frame has started for 34 ms, and the window's next commit lets it go
  at once rather than queue behind it. Nothing moving, it is applied at once.
  So when every tile resizes at once, as one opens or leaves, the copies are
  spread over frames instead of stopping them.
- A picture is copied into a texture as soon as it is decoded, before a frame
  shows it; one of more than 2 MiB a slice of rows at a time, one slice just
  after each frame starts drawing, so no frame waits behind a copy of tens of
  milliseconds; when no frame has started for two refreshes slices go on their
  own, one every 4 ms, once the renderer has nothing else to do; and while
  nothing moves on any output they go back to back, 8 MiB at a time, so a
  wallpaper changed at rest is whole in a few tens of milliseconds. The first
  slice of a picture also waits for the driver to give its texture storage
  (10 to 25 ms for a screen-sized picture), so that the frame after it does
  not pay for it. A picture with nothing of it on screen yet is
  shown, and its load reported, once its texture is whole; one decoded again
  larger keeps showing the smaller meanwhile. Slices of a picture no node holds
  any more, or that a larger picture of it replaces, are dropped, and pictures
  a frame wants on screen go first.
- A shader's programs start building as the director defines it, on the
  driver's threads (`KHR_parallel_shader_compile`), so by its first use, which
  waits for them to be ready rather than draw a node without its shader, they
  mostly are. A driver without that builds them on the render thread, so they
  are built one at a time while nothing moves; the log says which at startup,
  and `PROSCENIUM_PARALLEL_COMPILE=0` takes the second way on any driver.
- An item a pass reached that drew nothing (a surface without a texture, a
  raster gone, an effect without its target) is repainted in the next frames,
  then every half second while it stays as it is, and logged; however many
  items do this, they cost a few frames a second at most.

When the screen looks wrong (rows gone black, a flicker, input that seems
stuck), run `pkill -USR1 -x proscenium` while it does, then look at the
journal: the compositor logs how each output's frames stand (frames queued and
drawn, retries, the last commit and flip, the buffers held, the cursor plane,
items skipped) and repaints every output whole. A glitch the repaint clears was
in pixels proscenium drew; one that stays more likely lies below it, in the
display engine or the panel. Failed commits, waits on the
render thread long enough to hold up input, and backoffs after failures are
logged as they happen, at most a line a second.

## Energy

A compositor runs all day, often on battery, so Proscenium does no work it does
not have to:

- When motion settles and clients are idle, nothing runs: no compositor frames,
  no timers, no director wakeups. There is no garbage collector or watchdog to
  wake the compositor either.
- Moving the pointer over a still desktop costs no frame where the output has a
  hardware cursor plane.
- The scene's display list and hit list are cached per output and rebuilt only
  when the scene can present differently: a commit, an animation step, a client
  or page frame.
- A moving camera wakes only its output, and endless loops, animations and
  timed effects only the outputs showing them.
- A shader its gate closes (a shadow without color, an effect at `amount: 0`)
  is skipped entirely; a `local` effect repaints only where its content
  changed.
- Reports to the director (pointer motion, drag progress, camera positions)
  are coalesced to at most one every quarter refresh (4 ms at 60 Hz): the
  first goes at once, and the latest position is never more than that late.
- `useIdle` costs one timer for the nearest threshold not yet reached; input
  only notes its time, which the timer reads when it fires, and the director
  hears only as a threshold is reached or left.
- The director runs esbuild only while it builds: its service process, which
  keeps waking up even when idle, is stopped a second after the last build.
- Pages no output shows stop painting, and while none is visible the Chromium
  helper is stopped (`SIGSTOP`) a few seconds after its last command; text and
  images keep textures only while they are on screen, and decoded pixels
  nothing draws are released.
- Screen shares capture only while a consumer streams and the source changed.

## Limitations

- Group `opacity` multiplies into each child, unless the group has an effect,
  which composites its content as a whole. Clipping is axis-aligned on screen.
- An effect clips what it contains to its box and extent, and pointer input
  ignores how its shader moves pixels.
- A node takes one filter: to dim and tint, write one filter doing both.
- Outputs form one horizontal row in arrival order.
- A press on compositor-drawn nodes does not dismiss a client's popup grab;
  clicking another window does.
- Text color animations re-rasterize the text on every frame they run.

## Tests

`cd sdk && npm test` runs the SDK tests: reconciler ops, prop normalization,
handler dispatch and bubbling, flexbox layout with measured text, nested text,
keyframes, shaders and decorations on the wire, replay after reconnect, tiling
layouts, updates that rewrite only the props that changed sending exactly what
normalizing each update in full sends, over random scenes, and commits merging
while the compositor reads slower than the world commits. `meson test -C build/meson` runs
[`tests/test-render.c`](../tests/test-render.c), which draws paints (quads,
rings and planes), backdrops, filters, effects, textures and mipmaps on a
windowless EGL context and reads the pixels back, and
[`tests/test-media.c`](../tests/test-media.c): text measuring and rasters, image
decoding and the media worker. Two more are built on request
(`ninja -C build/meson test-screencast test-web`):
[`test-screencast`](../tests/test-screencast.c), run under `dbus-run-session`,
plays the portal frontend against the ScreenCast backend, checks the frames
PipeWire delivers when a PipeWire daemon is reachable, refuses requests and
asserts that stopped shares leave no threads or file descriptors behind and an
idle backend does not wake; [`test-web`](../tests/test-web.c)
renders a page through the Chromium helper and checks its pixels, messages,
props and input, and that the helper pauses while no page is visible.

Whole sessions run headless. With `--headless` the compositor offers virtual
pointers and keyboards, and `build/meson/proscenium-drive` plays scripted input
through them on the display in `WAYLAND_DISPLAY`, one command per line on
standard input ([`tests/drive.c`](../tests/drive.c)): `move`, `glide`,
`down`/`up`/`click`, `wheel`, `key`, `chord`, `hold`/`release`, `type`, `spawn`
and `sleep`, so a session can be driven like a desktop. With
`PROSCENIUM_CHECK=1` the compositor compares every frame with a full redraw of
the same display, which damage tracking must reproduce pixel for pixel, and logs
the frames that differ; such frames are drawn while the main thread waits, and
`PROSCENIUM_CHECK=async` checks them on the render thread as they are drawn
instead. `PROSCENIUM_FAIL_COMMITS=N,K` takes K commits in a row of every N as
refused, to exercise the paths after a failed commit, and
`PROSCENIUM_FAIL_DRAWS=N` skips the paints whose key N divides, as if they had
no program, `PROSCENIUM_SLOW_SLICES=MS` makes each slice of a sliced picture
take MS longer where it is put in place, so slices queue up behind the main
thread, and `PROSCENIUM_SLOW_DRAWS=N,MS` makes every Nth frame take MS longer to
draw, as a frame meeting a driver's slow path does. Two experiments are off unless
asked for: `PROSCENIUM_CLIENT_UPLOADS=render` puts a window's large shared-memory
buffers in their textures on the render thread, in frame order, instead of on the
main thread at commit, and `PROSCENIUM_HOLD_COMMITS=1` holds a commit for up to a
frame when its copy on the main thread would make a frame late. Measured headless,
the first takes the worst frame gap with six large windows committing every 40 ms
from 118 ms to 92 ms and leaves one window at 60 Hz as it is; the second makes a
client that does not wait for frame callbacks late (7–9 gaps over 25 ms in 5 s
where there are none without it). Neither has run on real hardware. A frame that differs from
its full redraw is logged with the box the difference lies in and what the frame
repaired; `PROSCENIUM_CHECK_DUMP=DIR` also writes both, around the difference,
to DIR as portable pixmaps. To find where a frame went late, `PROSCENIUM_FRAME_LOG=1` logs each frame's
cost and how long after the frame before it started; `PROSCENIUM_TRACE_ANIM=1`
adds when input, director commits, configures, resized client commits and
frames happen, on one clock, with what each frame sampled, the offscreen
targets made, woken from rest and freed, and each screenshot's way (drawn, read,
written, answered); with it the SDK logs
when the director reads each event, has run its handlers, renders and sends its
ops, so one input can be followed hop by hop to the frame that shows it
(the input's own time, when it went to the director, when its ops were read and
applied, when the frame showing them started, was drawn and committed);
`PROSCENIUM_TRACE_STALLS=MS` logs every turn of the main loop and every render
thread job that kept its thread busy MS or longer, with where the thread was
every 2 ms of it (stack samples by frame records, as `module+offset`, which
`addr2line -f -e build/meson/proscenium` resolves; proscenium's own frames chain
only when it is built with `-fno-omit-frame-pointer`); and
`PROSCENIUM_TRACE_DIRECTOR=MS`, read by the SDK, logs each time the director's
event loop was held up MS or longer with what it was handling, and each
commit's layout or sending that took as long, on the compositor's clock. All
are off unless set, and cost nothing then.
[`tests/headless.sh`](../tests/headless.sh) puts these
together on a private session bus and scratch directories:
`tests/headless.sh examples/hypr.tsx tests/hypr.drive` types into terminals,
moves and resizes a window, switches workspaces and opens the launcher, then
reports the frame check.
