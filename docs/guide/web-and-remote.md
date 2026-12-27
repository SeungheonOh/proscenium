# Web views and remote access

Use `Web` to put a browser **inside a stage**. Use [remote access](#control-a-session-from-a-browser) to show the **desktop in a browser**. For video calls and recording, use [screen sharing](#handle-a-screen-share).

## Embed a web page

[Build the Chromium helper](../getting-started/installation.md) with `-Dweb=enabled`. Save these files side by side in `examples/`.

```tsx
// counter.tsx
import { useState } from "react";
import { Web } from "proscenium";

export default function Counter() {
  const [count, setCount] = useState(0);
  return (
    <Web src="./panel.tsx" width={320} height={160} props={{ count }}
      onMessage={(name) => {
        if (name === "increment") setCount(n => n + 1);
      }}
    />
  );
}
```

```tsx
// panel.tsx
import { send } from "proscenium/page";

export default function Panel({ count = 0 }: { count?: number }) {
  return <button onClick={() => send("increment")}>Count {count}</button>;
}
```

Run `build/meson/proscenium --script examples/counter.tsx`. Each click sends a message to the stage. The new count returns as JSON in `props`. Saving `panel.tsx` reloads only the page.

`src` accepts a URL, HTML file, built directory or React module. Paths resolve from the stage entry. Inside another module, use `import panel from "./panel.tsx?url"` for a path relative to that module.

### Keep drawings aligned

When a page redraws for a new location, give `Web` a new `frameTag` from 1 to 4095. Pass the number in `props` too. Call `tagFrames(tag)` from `proscenium/page` in the same task that draws the new content. The compositor remembers the last four placements to match arriving frames.

[Canvas paper](https://github.com/SeungheonOh/proscenium/blob/master/examples/canvas/paper/Paper.tsx) uses this to keep lines aligned with windows during a pan.

## Control a session from a browser

For a local test, set `PROSCENIUM_REMOTE_TOKEN` in your shell. Start Hypr from the repo root with a listener on loopback.

```sh
PROSCENIUM_REMOTE_TOKEN="${PROSCENIUM_REMOTE_TOKEN:?Set a remote access token first}" \
  build/meson/proscenium --script examples/hypr.tsx --remote 127.0.0.1:8080
```

Open `http://127.0.0.1:8080/` and enter the token. The viewer needs WebCodecs with H.264 decoding. It can send pointer, keyboard and touch input.

**A bare port listens on all interfaces.** Without a token, anyone who can reach the listener can control the desktop. For another host, use HTTPS or forward the loopback port over SSH. See [Omarchy's launcher settings](../omarchy/displays-and-remote.md#browser-access).

| Environment variable | Purpose |
| --- | --- |
| `PROSCENIUM_REMOTE` | Listen address and port, like `--remote` |
| `PROSCENIUM_REMOTE_OUTPUT` | Output name, defaulting to the first |
| `PROSCENIUM_REMOTE_FPS` | Frame rate limit, 60 by default |
| `PROSCENIUM_REMOTE_ENCODER` | Force an encoder such as `h264_vaapi` |
| `PROSCENIUM_REMOTE_BITRATE` | Target kilobits per second |
| `PROSCENIUM_REMOTE_CERT` and `PROSCENIUM_REMOTE_KEY` | TLS certificate and key. The default self-signed pair lives in `$XDG_STATE_HOME/proscenium/remote.pem`. |

To customize the viewer's name and icons, export [`remoteIdentity`](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/system/remote.ts) from the stage. To embed it in another page, use [`proscenium/remote`](../sdk/packages.md).

## Handle a screen share

The desktop portal sends PipeWire sharing requests to the stage through `useShares()`. A pending request has `source === null`. Show the user a picker for the allowed `types`, as in [ShareChooser](https://github.com/SeungheonOh/proscenium/blob/master/examples/components/ShareChooser.tsx).

| User choice | Call |
| --- | --- |
| Window, even if covered | `acceptShare(id, { window })` |
| Whole output | `acceptShare(id, { output })` |
| Area in output logical pixels | `acceptShare(id, { output, region })` |
| Decline or stop | `cancelShare(id)` |

`--no-screen-sharing` disables the portal backend. Headless sessions leave it off by default. See [portal setup](https://github.com/SeungheonOh/proscenium/blob/master/data/README.md).
