# Web Views, Sharing & Remote

## Embedded Web Views (`<Web>`)

When built with `-Dweb=enabled`, `<Web>` embeds offscreen Chromium (CEF) pages as ordinary scene nodes sharing transforms, rounded clipping, blur, and input routing:

```tsx
// In stage:
<Web
  src="./panel.tsx"
  x={40}
  y={40}
  width={360}
  height={480}
  radius={14}
  blur={24}
  props={{ count }}
  onMessage={(name, value) => name === "increment" && setCount(count + 1)}
/>
```

```tsx
// panel.tsx (bundled with React DOM for the browser):
import { send } from "proscenium/page";
export default function Panel({ count }: { count: number }) {
  return <button onClick={() => send("increment")}>Clicked {count} times</button>;
}
```

- **Sources**: Relative `.tsx` modules (or `./page.tsx?url`), `.html` files, built directories, or URLs. Editing a `.tsx` page hot-reloads only that page.
- **Process lifecycle**: One `proscenium-web-helper` child process launches on demand when the first `<Web>` mounts and suspends (`SIGSTOP`) when no page is visible.
- **Synchronized frames**: Pages synchronizing geometry to scene transforms use `frameTag` + `tagFrames(tag)`.
- **Performance**: Frames arrive as dma-bufs with changed-rect damage. Reserve `<Web>` for discrete widgets, markdown/code viewers, or interactive tools; export static results as `<Image>` PNGs (as `examples/canvas.tsx` does when Excalidraw paper closes) instead of running continuous 60 fps HTML animations.

## Screen Sharing (`xdg-desktop-portal`)

On physical seats, Proscenium registers `org.freedesktop.impl.portal.desktop.proscenium` via `scripts/setup-desktop-session` (`--no-screen-sharing` disables it; off by default in `--headless`).

Pending and active requests arrive via `useShares()`:

- `acceptShare(id, source)` streams a `window`, an `output`, or an output `region`.
- `cancelShare(id)` declines or stops a stream.

Captured frames encode over PipeWire only while consumers are attached and the source changed (capped at `30` Hz, plus `4` Hz keepalive while static).

## Remote Access (`--remote`)

Starting with `--remote [ADDRESS:]PORT` (or `PROSCENIUM_REMOTE`) streams an output as low-latency H.264 over HTTPS using WebCodecs in browsers (`--remote-token` / `PROSCENIUM_REMOTE_TOKEN` enforces access authentication).

- A self-signed certificate is created once in `$XDG_STATE_HOME/proscenium/remote.pem`.
- Frames are scaled and converted to I420 on the GPU and encoded on a dedicated thread using hardware `h264_vaapi`, NVENC, or V4L2 when available, falling back to zero-latency `libx264`.
- Overrides: `PROSCENIUM_REMOTE_FPS` (default `60`), `PROSCENIUM_REMOTE_ENCODER`, `PROSCENIUM_REMOTE_BITRATE` (kbps), and `PROSCENIUM_REMOTE_OUTPUT`.

Stages can customize browser page metadata and PWA icons by exporting `remoteIdentity`:

```tsx
import type { RemoteIdentity } from "proscenium";

export const remoteIdentity: RemoteIdentity = {
  name: "Proscenium Remote",
  shortName: "Proscenium",
  icon: ["icons/192.png", "icons/512.png"],
};
```

## Computer Use MCP

Stages rendering `ComputerUseService` + `AgentSurface` from [`examples/lib/computer-use.ts`](../examples/lib/computer-use.ts) expose `$XDG_RUNTIME_DIR/proscenium-computer-use.sock` for [`scripts/computer-use-mcp.mjs`](../scripts/computer-use-mcp.mjs), giving agents isolated per-agent pointers (`injectPointer`), region screenshots, virtual keyboard typing, and shared surface drawing without taking over the user's pointer.
