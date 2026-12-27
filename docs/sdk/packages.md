# SDK imports

The stage runtime resolves `proscenium` and its subpaths from the [local SDK](../getting-started/installation.md). Import [components](./components.md), [hooks and actions](./hooks-and-actions.md) and [layout helpers](./motion-shaders-layouts.md#layouts) from `proscenium` itself.

## UI

`proscenium/ui` supplies native controls. Wrap a subtree in `ThemeProvider` to change its appearance.

```tsx
import { launch } from "proscenium";
import { Button, ThemeProvider, paperTheme } from "proscenium/ui";

export function Launcher() {
  return (
    <ThemeProvider theme={paperTheme}>
      <Button label="Terminal" onPress={() => launch(["foot"])} />
    </ThemeProvider>
  );
}
```

| Task | Exports |
| --- | --- |
| Arrange content | `Surface`, `Row`, `Column`, `Spacer`, `Divider` |
| Label items | `Label`, `Badge`, `Pill`, `Icon`, `Kbd` |
| Accept input | `Pressable`, `Button`, `IconButton`, `Switch`, `Checkbox`, `Slider`, `SegmentedControl` |
| Show progress | `ProgressBar`, `Toast`, `useToast`, `useRetained` |
| Edit or select text | `TextField`, `blurTextFields`, `SelectableText` |
| Scroll long lists | `ScrollView`, `VirtualList`, `computeVirtualWindow` |
| Move focus | `FocusScope`, `useFocusable`, `focusNext`, `focusPrevious`, `blurAll` |
| Show overlays | `Menu`, `Dialog`, `Tooltip`, `CommandPalette`, `fuzzyMatchCommand` |
| Build panels | `StatusBar`, `StatusBarItem`, `TabBar`, `SplitPane`, `computeSplitRects`, `DockLayout` |

<details>
<summary>Themes and styles</summary>

Read tokens with `useTheme()`. Presets are `darkTheme`, `lightTheme`, `obsidianTheme`, `paperTheme`, `slateTheme` and `crispLightTheme`. Customize them with `createTheme` or `withDensity`.

Build styles with `makeStyles`, `StyleSheet.create`, `variants` and `resolveStyle`. See [theme definitions](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/ui/theme.ts) for `colors`, `space`, `type`, `radii`, `shadows`, `motion`, `font`, `glassBorder` and `breathe`.

</details>

<details>
<summary>Docking and dragging</summary>

- Create and inspect panes with `createPane`, `layoutDockTree`, `listDockPanes`, `findDockPane` and `findTabPane`.
- Edit tabs with `addDockTab`, `dropDockTab`, `removeDockTab`, `reorderDockTab` and `setDockActiveTab`.
- Change splits with `setDockSplitRatio`, `toggleDockSplitOrientation` and `mergeAllDockPanes`.
- Handle drops with `computeDockDropZone`, `DragProvider`, `DragOverlay`, `useDraggable`, `useDropZone` and `useDragContext`.

</details>

## Page

Import `proscenium/page` **inside** a [Web module](../guide/web-and-remote.md#embed-a-web-page). The runtime calls `mount(Page)` on its default export.

- `send(name, value?)` calls the stage’s `onMessage` handler.
- `tagFrames(tag)` pairs a redraw with the matching `frameTag`.
- `webBaseCss` supplies base styles for shared HTML components.

## Generated UI

`proscenium/genui` renders [cards and apps](../guide/generated-ui.md) from JSON specifications. Apply patches to a `Surface` and render the result with `GeneratedView`. This `Surface` holds state. The one in `proscenium/ui` draws a panel.

| Task | Exports |
| --- | --- |
| Describe components | `catalog`, `catalogPrompt`, `schema`, `componentNames` |
| Read state | `SurfaceState`, `parsePointer`, `ownStatePath` |
| Format text | `MarkdownView`, `inlineMarkup`, `markdownBlocks` |
| Compare revisions | `diffLines`, `diffTexts`, `hunksOf`, `parsePatch` |

## Runtime

Use `run({ entry, socket?, watch? })` from `proscenium/runtime` to start a director from Node. `entry` points to the stage module. Defaults are `$PROSCENIUM_SOCKET` and `watch: true`. A failed reload falls back to the last working version.

## Remote

Import `proscenium/remote` in a browser to register `<proscenium-remote>`. It displays the [remote desktop](../guide/web-and-remote.md#control-a-session-from-a-browser) using WebCodecs and H.264. The [remote module](https://github.com/SeungheonOh/proscenium/tree/master/sdk/src/remote) also exports `ProsceniumRemote`, `ProsceniumRemoteElement`, `registerRemoteElement`, input handlers and protocol codecs.
