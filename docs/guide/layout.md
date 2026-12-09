# Layout & HTML

## Flexbox Layout (`<Box>`)

`<Box>` lays out its children using [Yoga](https://www.yogalayout.dev/) with web defaults (`flexDirection: "row"`, `alignItems: "stretch"`):

- **Container props**: `flexDirection`, `justifyContent`, `alignItems`, `alignContent`, `flexWrap`, `gap` / `rowGap` / `columnGap`, and `padding` (`paddingX`, `paddingY`, `paddingTop`, ...).
- **Child props**: `flexGrow`, `flexShrink`, `flexBasis`, `alignSelf`, `margin`, `minWidth` / `maxWidth`, `minHeight` / `maxHeight`, `aspectRatio`, `width` / `height` (pixels or `%`), `display="none"`, and `position="absolute"` with `x` / `y`.
- **`<Spacer>`**: Fills available free space along the container's main axis.

Any visual node can sit inside a `<Box>`. Only `<Box>` computes flex layout for its children; a `<Rect>` or `<Group>` places its own children by explicit `x` / `y`.

```tsx
<Box x={8} y={8} width={output.width - 16} height={34} paddingX={8} alignItems="center"
     radius={12} fill="#ffffffc7" blur={22}>
  <WorkspacePills />
  <Spacer />
  <Image src={volumeIcon} width={16} height={16} />
  <Text size={13} maxLines={1} marginLeft={6}>{`${volume}%`}</Text>
</Box>
```

Layout resolves in the director before each commit and arrives in the compositor as plain `x`, `y`, `width`, and `height` numbers, so `transition` animates layout changes like any other prop. Unmeasured `<Text>` blocks are measured by the compositor's Pango worker in one round trip and cached so text never jumps after first paint. `onLayout` reports the final computed box after commit.

## Web Elements

Components written with standard React DOM tags (`div`, `span`, `img`, `button`, `p`, `h1`–`h6`) and inline `style` objects also render directly as scene nodes via [`sdk/src/html.ts`](../sdk/src/html.ts), letting one UI module run inside both the compositor and a browser ([`examples/html.tsx`](../examples/html.tsx)):

```tsx
<div style={{ width: 320, padding: 16, borderRadius: 12, backgroundColor: "#fff", boxShadow: "0 8px 24px #0003" }}>
  <h2 style={{ fontSize: 17, fontWeight: 700 }}>Title</h2>
  <p style={{ lineHeight: 1.5 }}>Some <b>bold</b> text.</p>
  <button style={{ padding: "8px 14px" }} onClick={save}>Save</button>
</div>
```

Supported subset:

- **Containers** (`div`, `section`, `button`, `ul`, `li`, ...): Block containers (`flexDirection: "column"`) by default, or flex containers with `display: "flex"`. Border-box sizing, `position: "absolute"`, `left` / `top` / `right` / `bottom`, margins, padding, gaps, and flex properties apply.
- **Text** (`span`, `p`, `h1`–`h6`, `b`, `i`, `a`, `code`, ...): Inline text spans with `<br>` line breaks and inherited `color`, `font*`, `lineHeight`, `textAlign`, and `whiteSpace: "nowrap"`.
- **Styling**: `backgroundColor` (or two-stop `linear-gradient`), uniform `border`, `borderRadius`, first `boxShadow`, `opacity`, `transform`, `overflow: "hidden"`, `backdropFilter: "blur()"`, `cursor`, and `transition` of opacity, transform, colors, shadow, and radius.
- **Events**: `onClick`, `onContextMenu`, `onMouse*`, `onPointer*`, and `onWheel` with `clientX` / `clientY`, `button`, and modifier flags.

CSS cascades (`className`, external stylesheets, `:hover`, grid, floats, form controls, scrolling) are not translated and log a one-time warning. When rendering the same module in a browser, import `webBaseCss` from `"proscenium/page"` inside a `<style>` tag so default spacing matches.

## Tiling Helpers

The SDK exports pure tiling functions (`dwindle`, `masterStack`, `columns`, `grid`, `inset`) that map window IDs and a `workArea` box to target rectangles:

```ts
const boxes = dwindle(ids, output.workArea, { gap: 8, ratios });
```
