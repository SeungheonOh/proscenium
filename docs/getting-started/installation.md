# Installation

Proscenium builds from source on Linux with Meson, Ninja, a C17 compiler, `wlroots-0.20`, and Node.js 22 or newer.

## Requirements

- **OS & GPU**: Linux with DRM/KMS and OpenGL ES 2 (`WLR_RENDERER=gles2`). Runs nested inside Wayland/X11, on a TTY via DRM, or headless.
- **Build tools**: `meson >= 1.3`, `ninja`, `pkgconf`, C17 compiler (`gcc` or `clang`), `python3`, `node >= 22`, `npm`.
- **Native libraries**: `wlroots-0.20` (with Xwayland and GLES2 renderer), `wayland-server`, `wayland-client`, `wayland-scanner`, `xkbcommon`, `libinput`, `pixman-1`, `egl`, `glesv2`, `xcb`, `xcb-icccm`, `glib-2.0`, `gobject-2.0`, `gio-2.0`, `gio-unix-2.0`, `pangocairo`, `cairo`, `gdk-pixbuf-2.0`, `libpipewire-0.3`, `libavcodec`, `libavutil`, `libswscale`, `openssl`.
- **Optional runtime/test tools**: `dbus-run-session` (`meson test`), `xdg-desktop-portal-gtk` (seat portal fallback).

## System Packages

### Arch Linux / Omarchy

```sh
sudo pacman -S --needed \
  base-devel meson ninja pkgconf python nodejs npm \
  wlroots wayland wayland-protocols libxkbcommon libinput pixman \
  libxcb xcb-util-wm libglvnd \
  glib2 pango cairo gdk-pixbuf2 pipewire ffmpeg openssl \
  xorg-xwayland xdg-desktop-portal-gtk
```

### Ubuntu / Debian

```sh
sudo apt-get update
sudo apt-get install -y \
  build-essential meson ninja-build pkg-config python3 \
  libwayland-dev wayland-protocols libxkbcommon-dev libinput-dev \
  libpixman-1-dev libegl-dev libgles-dev libxcb1-dev libxcb-icccm4-dev \
  libglib2.0-dev libpango1.0-dev libcairo2-dev libgdk-pixbuf-2.0-dev \
  libpipewire-0.3-dev libavcodec-dev libavutil-dev libswscale-dev libssl-dev \
  xwayland xdg-desktop-portal-gtk
```

If your Debian/Ubuntu system lacks `libpango1.0-dev`, `libcairo2-dev`, `libgdk-pixbuf-2.0-dev`, or `libpipewire-0.3-dev` globally, `scripts/fetch-deps` unpacks their development headers under `build/deps/root` without modifying system packages; Meson uses them when system packages are absent.

### Fedora

```sh
sudo dnf install -y \
  gcc meson ninja-build pkgconf-pkg-config python3 nodejs npm \
  wlroots-devel wayland-devel wayland-protocols-devel \
  libxkbcommon-devel libinput-devel pixman-devel \
  libglvnd-devel libxcb-devel xcb-util-wm-devel \
  glib2-devel pango-devel cairo-devel gdk-pixbuf2-devel \
  pipewire-devel ffmpeg-free-devel openssl-devel \
  xorg-x11-server-Xwayland xdg-desktop-portal-gtk
```

Meson requires `wlroots-0.20` (`wlroots-0.20.pc`). If your distribution packages an older version, build wlroots 0.20 into `/usr/local` and pass `PKG_CONFIG_PATH` to `meson setup`. Check `node -v` as well and upgrade to Node 22+ if needed.

## Build

```sh
git clone https://github.com/SeungheonOh/proscenium.git
cd proscenium

meson setup build/meson
ninja -C build/meson

(cd sdk && npm ci && npm run build)
(cd examples && npm ci)
```

## Optional Components

### Omarchy Assets and Fonts

`examples/omarchy.tsx` runs without downloaded assets (using system monospace fonts and a generated fallback wallpaper). To fetch Omarchy's wallpapers, mark, `fastfetch` config, and `JetBrainsMono Nerd Font`:

```sh
scripts/fetch-omarchy --install-fonts
```

If `/usr/share/omarchy` is already present, `scripts/fetch-omarchy` skips wallpapers already installed there.

### Chromium `<Web>` Helper

Stages that embed `<Web>` views (`examples/html.tsx`, `examples/canvas.tsx`, rich Voice Assistant cards) require the CMake + Chromium Embedded Framework helper:

```sh
scripts/fetch-cef
meson configure build/meson -Dweb=enabled
ninja -C build/meson

# Needed on Ubuntu 24.04+ and AppArmor userns-restricted kernels:
sudo scripts/install-web-sandbox
```

### Persona 3 Reload Assets

For `examples/persona.tsx`:

```sh
scripts/fetch-persona
```

## Verify

```sh
meson test -C build/meson
(cd sdk && npm test)
tests/headless.sh examples/hypr.tsx tests/hypr.drive
```

Next: [Running Proscenium](/getting-started/running).
