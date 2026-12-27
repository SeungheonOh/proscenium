# Troubleshooting

Start with the terminal that launched Proscenium. For a TTY session, read `~/.local/state/proscenium/run.log`. For a login session, check `journalctl --user -b`.

## No terminal

- Check `command -v foot` on the host. The [first stage](./quickstart.md) launches it with **F8**. The other stages have [their own shortcuts](./running.md#example-stages).
- Click inside the nested window. If your host intercepts the key, [start a client on the printed Wayland display](./running.md#inside-your-desktop).
- Look for `[stage] loaded` in the log. If you see a build error, fix the first failed import and save again.

## Missing JavaScript package

Check `node -v` for Node.js 22 or newer. If Omarchy reports `Could not resolve "fractional-indexing"` after a package install, run the following.

```sh
npm --prefix ~/.local/share/proscenium/examples ci
```

From a source checkout, run `npm --prefix examples ci`. After SDK changes, rebuild with `npm --prefix sdk run build`. Restart the stage.

## Missing native libraries

Meson looks for `wlroots-0.20.pc`. If you installed wlroots under `/usr/local`, check the version and run setup in the same shell.

```sh
export PKG_CONFIG_PATH="/usr/local/lib/pkgconfig:/usr/local/lib/$(gcc -dumpmachine)/pkgconfig:$PKG_CONFIG_PATH"
pkg-config --modversion wlroots-0.20
meson setup build/meson
```

For missing Pango, Cairo, GdkPixbuf or PipeWire headers on Debian or Ubuntu, `scripts/fetch-deps` unpacks local headers into `build/deps/root`. Rerun Meson after fetching.

If the prebuilt executable reports a missing shared library, check `ldd ~/.local/bin/proscenium`. [Build against your system libraries](./installation.md#build-from-source) if the versions differ.

## Chromium sandbox

Check that you [built the helper](./installation.md#chromium-helper). On systems that restrict unprivileged user namespaces, install its sandbox from the checkout.

```sh
sudo scripts/install-web-sandbox
```

## Missing screen picker

In a [desktop session](./running.md#screen-sharing), check that `xdg-desktop-portal` and `xdg-desktop-portal-gtk` are installed and sharing is enabled. Inspect the activation environment.

```sh
systemctl --user show-environment | grep -E 'WAYLAND_DISPLAY|XDG_CURRENT_DESKTOP|XDG_DESKTOP_PORTAL_DIR'
```

Look for `XDG_CURRENT_DESKTOP=proscenium` and the correct display. If present, restart the portal with `systemctl --user restart xdg-desktop-portal.service`.

## Displays and rendering

In Omarchy, press **Super+Shift+D** to [check the layout](../omarchy/displays-and-remote.md). Back up `~/.config/proscenium/displays.json` before resetting saved settings.

Set `PROSCENIUM_DEBUG=1` for wlroots logs. For a flicker or stale frame, see [frame diagnostics](../guide/architecture.md#diagnose-a-bad-frame).

<details>
<summary>Adreno and driver overrides</summary>

Proscenium needs the GLES2 renderer. On `freedreno` it draws on the main thread by default. On `msm` it uses software cursors.

| Setting | Effect |
| --- | --- |
| `PROSCENIUM_RENDER_THREAD=0` or `1` | Use the main thread or request the render thread. |
| `PROSCENIUM_HARDWARE_CURSOR=0` or `1` | Disable or allow hardware cursors. |
| `PROSCENIUM_FLIP_SETTLE=NS` | Override the delay after a page flip in nanoseconds. |

</details>
