# Subpath Packages (`proscenium/*`)

Beyond the core `"proscenium"` renderer, the SDK ships specialized subpath packages for themed UI widgets, `<Web>` page runtimes, streaming generated interfaces, standalone runtime embedding, and browser remote access.

## Native graphics

- [`proscenium/gpu`](../GPU.md) exports a retained viewport, UI surfaces, live window textures and typed draw lists.
- [`proscenium/three` and `proscenium/three/fiber`](../THREE.md) integrate Three.js r187 and its optional Fiber host. Worlds using the base SDK load neither dependency.

## `proscenium/ui`

High-level desktop controls built directly over `<Box>`, `<Rect>`, and `<Text>` with theme-cached `StyleSheet` rules and localized hover/press states (interactions animate in C and never trigger parent stage re-renders).

### Styling & Themes

- **`ThemeProvider` / `useTheme()`**: Injects and reads `Theme` tokens (`colors`, `space`, `type`, `radii`, `shadows`, `motion`, `font`).
- **Built-in presets**: `darkTheme`, `lightTheme`, `obsidianTheme`, `paperTheme`, `slateTheme`, `crispLightTheme`.
- **Customization**: `createTheme(overrides?)`, `withDensity(theme, density)`, `makeStyles(fn)`, `StyleSheet.create(...)`, `variants(...)`, `resolveStyle(...)`, `glassBorder`, `breathe`.

### Controls, Focus & Containers

| Category | Exports |
| --- | --- |
| Layout & display | `Surface`, `Row`, `Column`, `Divider`, `Label`, `Badge`, `Pill`, `Icon`, `Kbd`, `Spacer` |
| Interactive inputs | `Pressable`, `Button`, `IconButton`, `Switch`, `Checkbox`, `Slider`, `SegmentedControl`, `ProgressBar` |
| Focus engine | `FocusScope`, `useFocusable`, `focusNext()`, `focusPrevious()`, `blurAll()` |
| Text & lists | `TextField` (Pango `text-query` caret/selection/undo), `blurTextFields()`, `SelectableText`, `ScrollView`, `VirtualList`, `computeVirtualWindow()` |
| Overlays | `Menu`, `Dialog`, `Tooltip`, `CommandPalette`, `fuzzyMatchCommand()`, `Toast`, `useToast()`, `useRetained()` |
| Desktop shell chrome | `StatusBar`, `StatusBarItem`, `TabBar`, `SplitPane`, `computeSplitRects()` |
| Dock tree & DnD | `DockLayout` + pure tree helpers (`createPane`, `layoutDockTree`, `addDockTab`, `dropDockTab`, `removeDockTab`, `reorderDockTab`, `findDockPane`, `findTabPane`, `listDockPanes`, `setDockActiveTab`, `setDockSplitRatio`, `toggleDockSplitOrientation`, `mergeAllDockPanes`, `computeDockDropZone`), `DragProvider`, `DragOverlay`, `useDraggable`, `useDropZone`, `useDragContext` |

---

## `proscenium/page`

Lightweight runtime bundled automatically into React DOM `.tsx` modules rendered inside `<Web>` nodes:

```tsx
import { send, tagFrames, webBaseCss } from "proscenium/page";
```

| Export | Purpose |
| --- | --- |
| `mount(Page)` | Mounts root React DOM component receiving live `props` updates from `<Web props={...} />` |
| `send(name, value?)` | Posts structured event to the host stage's `<Web onMessage={(name, value) => ...} />` |
| `tagFrames(tag)` | Writes a hidden 2×2 pixel sync header (`1..4095`) synchronizing Web frame swaps with `<Web frameTag={tag} />` moves |
| `webBaseCss` | Baseline reset aligning browser typography/box defaults with `sdk/src/html.ts` |

---

## `proscenium/genui`

Renders structured `@json-render/core` UI specifications natively onto `proscenium/ui` primitives:

- **Schema & prompt**: `catalog`, `catalogPrompt()`, `schema`, `componentNames`.
- **State & views**: `Surface`, `SurfaceState`, `parsePointer()`, `ownStatePath`, `GeneratedView`, `MarkdownView`.
- **Formatting utilities**: `inlineMarkup()`, `markdownBlocks()`, `diffLines()`, `diffTexts()`, `hunksOf()`, `parsePatch()`.

---

## `proscenium/runtime`

Drives `sdk/bin/proscenium.mjs` and allows embedding the director lifecycle programmatically:

- Bundles stage entrypoints with `esbuild`, intercepts workspace edits via `inotify` for live hot-reload without restarting clients, isolates runtime throws with React error boundaries, and stops the background esbuild service automatically once builds settle.
- `RunOptions`: `{ entry: string; socket?: string; watch?: boolean }`.

---

## `proscenium/remote`

Powers Proscenium's built-in HTTPS H.264 remote viewer:

- Auto-registers the `<proscenium-remote>` Web Component (`ProsceniumRemoteElement`, `registerRemoteElement`) in browser contexts.
- Exports `client` (WebCodecs video decoder, adaptive bitrate, multi-viewer session tracking), `input` & `ime` (trackpad/direct multi-touch pointer synthesis, modifier deck, soft keyboard diffing), `viewport` & `hud` (foldable/mobile posture detection & HUD snapping), `connection-ui`, and wire `protocol` codecs.
