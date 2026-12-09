# Subpath Packages (`proscenium/*`)

## `proscenium/ui`

Themed UI primitives built on compositor scene nodes (`Box`, `Rect`, `Text`), `StyleSheet` rules, and compositor-driven `transition`s. Styles resolve once per theme; hover and press states stay localized to each control without triggering parent re-renders.

### Theme & Styling

- `ThemeProvider`, `useTheme()`, `createTheme(overrides?)`, `withDensity(theme, density)`
- Built-in themes: `darkTheme`, `lightTheme`, `obsidianTheme`, `paperTheme`, `slateTheme`, `crispLightTheme`
- Tokens & helpers: `colors`, `font`, `radii`, `shadows`, `space`, `type`, `motion`, `breathe`, `glassBorder`, `makeStyles`, `StyleSheet`, `variants`, `resolveStyle`

### Views & Controls

- **Layout & typography**: `Surface` (`SurfaceVariant`), `Row`, `Column`, `Divider`, `Label` (`LabelVariant`), `Badge`, `Pill`, `Icon`, `Kbd`, `Spacer`
- **Interactive controls**: `Pressable` (`PressState`), `Button` (`ButtonVariant`), `IconButton`, `Switch`, `Checkbox`, `Slider`, `SegmentedControl`, `ProgressBar`
- **Focus**: `FocusScope`, `useFocusable`, `focusNext()`, `focusPrevious()`, `blurAll()`

### Text, Scrolling & Virtualization

- `TextField` (`TextFieldHandle`, `TextFieldProps`, cursor/selection/undo backed by Pango `text-query`), `blurTextFields()`
- `SelectableText`
- `ScrollView` (`ScrollViewHandle`, momentum + rubber-band wheel/touchpad scroll)
- `VirtualList` (`VirtualListHandle`), `computeVirtualWindow()`

### Overlays, Menus & Desktop Shells

- `Menu`, `Dialog`, `Tooltip`, `CommandPalette`, `fuzzyMatchCommand()`
- `Toast`, `useToast()`, `useRetained()`
- `StatusBar`, `StatusBarItem`
- `SplitPane`, `computeSplitRects()`
- `TabBar`, `DockLayout`, and pure dock-tree transforms (`createPane`, `layoutDockTree`, `addDockTab`, `dropDockTab`, `removeDockTab`, `reorderDockTab`, `findDockPane`, `findTabPane`, `listDockPanes`, `setDockActiveTab`, `setDockSplitRatio`, `toggleDockSplitOrientation`, `mergeAllDockPanes`, `computeDockDropZone`)
- `DragProvider`, `DragOverlay`, `useDraggable`, `useDropZone`, `useDragContext`

---

## `proscenium/page`

Browser-side runtime bundled automatically into React DOM modules loaded via `<Web src="./panel.tsx" />`:

```ts
export function mount(Page: ComponentType<Record<string, unknown>>): void;
export function send(name: string, value?: unknown): void; // delivers to <Web onMessage>
export function tagFrames(tag: number): void;             // sync frame tag 1..4095 for <Web frameTag>
export const webBaseCss: string;                          // CSS reset matching html.ts scene defaults
```

---

## `proscenium/genui`

Renders structured streaming UI specs from [`@json-render/core`](https://github.com/vercel-labs/json-render) directly onto compositor nodes:

- `catalog`, `catalogPrompt()`, `schema`, `componentNames`
- `Surface`, `SurfaceState`, `parsePointer()`, `ownStatePath`
- `GeneratedView`, `MarkdownView`
- `inlineMarkup()`, `markdownBlocks()`, `diffLines()`, `diffTexts()`, `hunksOf()`, `parsePatch()`

---

## `proscenium/runtime`

Executes stages with esbuild bundling, `inotify` watching, hot-reload preservation, and crash/syntax fallback isolation:

```ts
export interface RunOptions {
  entry: string;   // stage module whose default export is the root component
  socket?: string; // defaults to $PROSCENIUM_SOCKET
  watch?: boolean; // hot-reload on file changes (default true)
}
```

CLI entrypoint (`sdk/bin/proscenium.mjs`): spawned automatically when `proscenium --script STAGE.tsx` runs, or invoked standalone with `--socket PATH`, `--once`, or `--dev`.

---

## `proscenium/remote`

Browser client bundle and TypeScript primitives driving Proscenium's HTTPS `--remote` desktop viewer:

- `ProsceniumRemoteElement`, `registerRemoteElement()` (`<proscenium-remote>` Web Component auto-registered in browsers)
- `client.ts`: WebCodecs H.264 decoder, WebSocket framing, adaptive bitrate stepping, multi-viewer session state
- `input.ts` & `ime.ts`: Desktop + mobile direct/trackpad pointer controller, multi-touch promotion, modifier deck, soft-keyboard IME diffing
- `viewport.ts` & `hud.ts`: Foldable/tablet posture detection (`desktop`, `mobile-cover`, `mobile-unfolded`, `fold-tabletop`, `fold-book`), viewport scaling, HUD positioning
- `connection-ui.ts` & `protocol.ts`: Connection state visuals and binary/text remote wire codecs
