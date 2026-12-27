# Proscenium

Proscenium is a Wayland compositor for Linux. Write your desktop in React, save the TSX file and see the layout change while your apps keep running.

[Documentation](docs/GUIDE.md) · [Installation](docs/getting-started/installation.md) · [Your first stage](docs/getting-started/quickstart.md) · [SDK](docs/sdk/components.md)

[![Hypr tiles a landscape, a terminal and a wireframe knot](docs/public/images/hypr-stage.png)](examples/hypr.tsx)

A **stage** is the React component that places windows and handles shortcuts. [Hypr](examples/hypr.tsx) tiles them, [Niri](examples/niri.tsx) puts them in columns, and [Deck](examples/deck.tsx) deals them out like cards. The C compositor handles input, drawing and animation between React updates.

## Try it in a window

On **Omarchy 4.6** (`x86_64` or `aarch64`), the [installer](install.sh) downloads the latest [release](https://github.com/SeungheonOh/proscenium/releases). Use `--no-session` to try it without adding a login entry.

```sh
curl -fsSLo install.sh \
  https://raw.githubusercontent.com/SeungheonOh/proscenium/master/install.sh
bash install.sh --no-session
sudo pacman -S --needed npm foot
cd ~/.local/share/proscenium
npm --prefix examples ci
~/.local/bin/proscenium --script examples/hypr.tsx
```

Press **Super+Return** twice to split the screen, then **Super+T** to switch layouts. If your host catches the shortcut, [launch a client from another terminal](docs/getting-started/running.md#inside-your-desktop).

## Build from source

Install the [Linux dependencies](docs/getting-started/installation.md#build-from-source), including wlroots 0.20, Meson 1.3+ and Node.js 22+. From the repository root, run the following.

```sh
npm --prefix sdk ci
npm --prefix sdk run build
npm --prefix examples ci
meson setup build/meson
ninja -C build/meson
build/meson/proscenium --script examples/hypr.tsx
```

[Examples](examples) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md) · [Security](SECURITY.md) · [BSD 3-Clause](LICENSE)
