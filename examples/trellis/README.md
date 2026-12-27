# Trellis

[`trellis.tsx`](../trellis.tsx) arranges windows in nested panels on the first display. Zoom in on a panel or step back to see the whole layout.

```sh
build/meson/proscenium --script examples/trellis.tsx
```

Press `Super+Return` twice to open two terminals. Hold `Super` and drag one to the screen edge to dock it. Drop the other on the docked panel's edge for a split or in its center for tabs. Drag a divider to resize both sides, or double-click it to even them out.

## Navigate

| Action | Shortcut |
| --- | --- |
| Toggle the whole layout | `Ctrl+Alt+Space` |
| Frame the focused window | `Ctrl+Alt+Return` |
| Step out or in one level | `Ctrl+Alt+Up` or `Ctrl+Alt+Down` |
| Visit a neighboring space | `Ctrl+Alt+Left` or `Ctrl+Alt+Right` |
| Go back or forward | `Ctrl+Alt+[` or `Ctrl+Alt+]` |
| Save a view in slots 1–9 | `Ctrl+Alt+Shift+number` |
| Recall a view | `Ctrl+Alt+number` |

Pinch or hold `Super` and scroll to zoom. Swipe with three fingers to pan. `Super+Shift` + drag frames a region. See [Keybindings.tsx](Keybindings.tsx) for window commands. The app launcher (`Super+D`) requires the [Chromium helper](../../docs/getting-started/installation.md).

## Credits and license

This example adapts the layout tree, docking rules, navigation and animation timings from [TrellisUI](https://github.com/DanFessler/trellis) by [Dan Fessler](https://github.com/DanFessler) and takes inspiration from [TrellisWM](https://trelliswm.app). See [Dan's two-minute demo](https://www.youtube.com/watch?v=Kd9AbKawwhg).

**Non-commercial use only.** [TrellisUI's license](https://github.com/DanFessler/trellis/blob/main/LICENSE.md) covers `trellis.tsx` and this directory in place of Proscenium's BSD 3-Clause license. Commercial use requires a license from Dan Fessler through [GitHub Sponsors](https://github.com/sponsors/danfessler).
