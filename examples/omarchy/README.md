# Omarchy

[`omarchy.tsx`](../omarchy.tsx) runs an [Omarchy](https://omarchy.org) desktop on Proscenium. Numbered workspaces can tile, float or scroll. A separate canvas holds windows and drawings.

After [building Proscenium](../../docs/getting-started/installation.md), run from the repository root.

```sh
build/meson/proscenium --script examples/omarchy.tsx
```

Press `Super+Return` to open `foot`, `Super+Alt+S` to send it to the canvas, then `Super+S` to follow it. `Super+K` searches shortcuts.

[First session](../../docs/omarchy/overview.md) · [Shortcuts](../../docs/omarchy/shortcuts.md) · [Configuration](../../docs/omarchy/configuration.md) · [Displays and remote access](../../docs/omarchy/displays-and-remote.md) · [Voice](../../docs/omarchy/voice.md)

## Optional dependencies

| Feature | What it uses |
| --- | --- |
| Wallpapers, logo, Nerd Font | `scripts/fetch-omarchy --install-fonts`. Without the assets, the stage uses a plain background with the Omarchy mark and a system font. |
| Setup and Update menus, emoji | Installed Omarchy files under `/usr/share/omarchy` or `OMARCHY_PATH` |
| Network, Bluetooth, audio | NetworkManager (`nmcli`), BlueZ, PipeWire |
| Notifications | Python 3 with PyGObject. If another daemon owns `org.freedesktop.Notifications`, app notifications go there. |
| Account lock | PAM or `unix_chkpwd` |
| Recording, text recognition, QR codes | `ffmpeg`, `tesseract`, `zbarimg` |
| Canvas drawing and rich voice cards | Proscenium's Chromium helper |

## Where to edit

Save [`config.ts`](config.ts) while the stage runs to try new settings. The [session](session.tsx) keeps the chosen theme, backgrounds and dock changes across restarts.

| Task | Start here |
| --- | --- |
| Add a shortcut or menu item | [Keys.tsx](Keys.tsx), [Apps.tsx](Apps.tsx), [menu/catalog.ts](menu/catalog.ts) |
| Change placement and resizing | [rules.ts](rules.ts), [layouts.ts](layouts.ts), [Desk.tsx](Desk.tsx), [Resize.tsx](Resize.tsx) |
| Change canvas behavior | [Canvas.tsx](Canvas.tsx), [Grouping.tsx](Grouping.tsx), [Paper.tsx](Paper.tsx) |
| Change colors or transitions | [themes.ts](themes.ts), [style.ts](style.ts), [effects.ts](effects.ts), [shaders.ts](shaders.ts) |
| Add a panel | [Bar.tsx](Bar.tsx), [popups/](popups/), [Center.tsx](Center.tsx), [system/](system/) |
| Inspect display and session handling | [Displays.tsx](Displays.tsx), [Share.tsx](Share.tsx), [Lock.tsx](Lock.tsx), [Idle.tsx](Idle.tsx) |

The workspace reducer lives in [`meta/`](../meta/). It uses [`hypr/`](../hypr/) for tiling and floating and [`niri/`](../niri/) for scrolling columns.

## Test without a desktop

The [headless harness](../../tests/headless.sh) creates a private session and prints its scratch directory. This drive file opens the control center and saves `shots/center.png` there.

```sh
drive=$(mktemp)
cat > "$drive" <<'EOF'
chord super+n
sleep 700
spawn touch "$OMARCHY_SHOTS/shoot-center"
sleep 500
EOF
OMARCHY_FIXTURES=1 tests/headless.sh examples/omarchy.tsx "$drive" 6
rm "$drive"
```

- `OMARCHY_FIXTURES=empty` or `many` exercises empty or long panel lists. `OMARCHY_OSD_FIXTURE=1` simulates volume and brightness changes.
- [`Dev.tsx`](Dev.tsx) watches `OMARCHY_SHOTS` for `shoot-NAME` and `burst-NAME-COUNT-MS` requests. For example, `burst-menu-8-50` captures eight frames 50 ms apart.
- `PROSCENIUM_TRACE_DIRECTOR=16` logs event-loop stalls and slow commits at a 16 ms threshold. For timing runs, `CHECK=0` skips the harness's full redraw comparison.
