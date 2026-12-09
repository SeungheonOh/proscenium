# Installation

Proscenium builds from source on Linux with Meson, Ninja, GCC or Clang, `wlroots-0.20`, and Node.js 22+.

## System Requirements

- **OS / Graphics**: Linux with DRM/KMS and OpenGL ES 2 (`WLR_RENDERER=gles2`). Runs nested inside an existing Wayland/X11 desktop, on a TTY via DRM, or headless for automated tests.
- **Compiler & Build Tools**: `meson >= 1.3`, `ninja`, `pkgconf`, C17 compiler, `python3`.
- **Node.js**: `>= 22.0.0` with `npm`.
- **Native Libraries**:
  - `wlroots-0.20` (with Xwayland and GLES2 renderer), `wayland-server`, `wayland-client`, `wayland-scanner`
  - `xkbcommon`, `libinput`, `pixman-1`, `egl`, `glesv2`, `xcb`, `xcb-icccm`
  - `glib-2.0`, `gobject-2.0`, `gio-2.0`, `gio-unix-2.0`
  - `pangocairo`, `cairo`, `gdk-pixbuf-2.0`
  - `libpipewire-0.3`
  - `libavcodec`, `libavutil`, `libswscale`, `openssl`
  - Optional test/session tools: `dbus-run-session` (`meson test`), `xdg-desktop-portal-gtk` (seat screen sharing fallback)

## 1. Install Dependencies

::: code-group

```sh [Arch Linux / Omarchy]
sudo pacman -S --needed \
  base-devel meson ninja pkgconf python nodejs npm \
  wlroots wayland wayland-protocols libxkbcommon libinput pixman \
  libxcb xcb-util-wm libglvnd \
  glib2 pango cairo gdk-pixbuf2 pipewire ffmpeg openssl \
  xorg-xwayland xdg-desktop-portal-gtk
```

```sh [Ubuntu / Debian]
sudo apt-get update
sudo apt-get install -y \
  build-essential meson ninja-build pkg-config python3 \
  libwayland-dev wayland-protocols libxkbcommon-dev libinput-dev \
  libpixman-1-dev libegl-dev libgles-dev libxcb1-dev libxcb-icccm4-dev \
  libglib2.0-dev libpango1.0-dev libcairo2-dev libgdk-pixbuf-2.0-dev \
  libpipewire-0.3-dev libavcodec-dev libavutil-dev libswscale-dev libssl-dev \
  xwayland xdg-desktop-portal-gtk
```

```sh [Fedora]
sudo dnf install -y \
  gcc meson ninja-build pkgconf-pkg-config python3 nodejs npm \
  wlroots-devel wayland-devel wayland-protocols-devel \
  libxkbcommon-devel libinput-devel pixman-devel \
  libglvnd-devel libxcb-devel xcb-util-wm-devel \
  glib2-devel pango-devel cairo-devel gdk-pixbuf2-devel \
  pipewire-devel ffmpeg-free-devel openssl-devel \
  xorg-x11-server-Xwayland xdg-desktop-portal-gtk
```

:::

::: tip `wlroots-0.20` and Missing Headers
- **wlroots version**: Meson requires `wlroots-0.20` (`wlroots-0.20.pc`). If your distro ships an older wlroots or installs `wlroots-0.20` under `/usr/local`, build/install wlroots 0.20 and point `PKG_CONFIG_PATH` at it before running `meson setup`.
- **Debian / Ubuntu fallback headers**: If you don't want to install Pango/Cairo/gdk-pixbuf/PipeWire `-dev` packages globally, `scripts/fetch-deps` unpacks their development headers locally under `build/deps/root` without modifying system packages. Meson detects and uses them automatically when system headers are absent.
- **Node.js 22+**: Check `node -v`. If your distro repository carries an older Node release, install Node 22+ via [NodeSource](https://github.com/nodesource/distributions), `nvm`, or `fnm`.
:::

## 2. Clone & Build

```sh
git clone https://github.com/SeungheonOh/proscenium.git
cd proscenium

# Build the C compositor (set PKG_CONFIG_PATH if wlroots-0.20 is in a custom prefix)
meson setup build/meson
ninja -C build/meson

# Build the React/TSX SDK and director runtime
(cd sdk && npm ci && npm run build)

# Install dependencies for example stages (Deck, Omarchy, Canvas, Herdr, Agents)
(cd examples && npm ci)
```

## 3. Optional Components

### Omarchy Assets & Fonts (Recommended)

The Omarchy desktop stage (`examples/omarchy.tsx`) works out of the box using system fonts and a fallback geometric wallpaper, or you can fetch Omarchy's official wallpapers, mark, `fastfetch` config, and `JetBrainsMono Nerd Font`:

```sh
scripts/fetch-omarchy --install-fonts
```

If Omarchy is already installed on your machine (`/usr/share/omarchy`), `fetch-omarchy` automatically skips downloading theme wallpapers that are already present locally.

### Chromium `<Web>` Helper (Optional)

Stages that render embedded `<Web>` pages (such as `examples/html.tsx`, `examples/canvas.tsx`, or rich Voice Assistant math/diagram cards) use a Chromium Embedded Framework (CEF) helper built via CMake:

```sh
scripts/fetch-cef
meson configure build/meson -Dweb=enabled
ninja -C build/meson

# Required on Ubuntu / Debian systems with unprivileged userns restrictions:
sudo scripts/install-web-sandbox
```

### Persona 3 Reload Assets (Optional)

To run the `examples/persona.tsx` showcase stage:

```sh
scripts/fetch-persona
```

## 4. Verify the Build

Run the native compositor unit tests and SDK tests:

```sh
meson test -C build/meson
(cd sdk && npm test)
```

You can also verify headless frame rendering and pixel-exact damage tracking:

```sh
tests/headless.sh examples/hypr.tsx tests/hypr.drive
```

If all checks pass, continue to [Running Proscenium](/getting-started/running) to launch your first session.
