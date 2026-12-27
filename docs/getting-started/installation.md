# Install Proscenium

Use the [prebuilt release](#omarchy-package) on Omarchy 4.6 or [build from source](#build-from-source) on Linux. Both paths let you try a stage inside your current desktop.

## Omarchy package

For `x86_64` and `aarch64`. Run as your normal user. The [installer](https://github.com/SeungheonOh/proscenium/blob/master/install.sh) can ask for sudo to install missing packages and register a login session.

```sh
curl -fsSLo install.sh \
  https://raw.githubusercontent.com/SeungheonOh/proscenium/master/install.sh
bash install.sh
```

**Before logging in**, install the example dependencies. The v0.1.0 archive omits them and the Omarchy stage needs `fractional-indexing`. Repeat this step after replacing the install directory.

```sh
sudo pacman -S --needed npm foot
npm --prefix ~/.local/share/proscenium/examples ci
```

Try the desktop in a window first. Press **Super+Return** to open a terminal.

```sh
cd ~/.local/share/proscenium
~/.local/bin/proscenium --script examples/omarchy.tsx
```

<details>
<summary>Installer options and removal</summary>

Pass options to `bash install.sh`. For example, `bash install.sh --no-session --no-assets` skips the login entry and the wallpaper and font downloads.

| Option | Effect |
| --- | --- |
| `--version v0.1.0` | Pin a [release](https://github.com/SeungheonOh/proscenium/releases). |
| `--stage deck` | Start Deck at login. Also accepts a TSX path. |
| `--prefix DIR`, `--bin-dir DIR` | Change the install and command directories. |
| `--system` | Use `/opt/proscenium` and `/usr/local/bin`. Requires write access to both. |
| `--skip-deps` | Skip the pacman check. |
| `--tarball PATH` | Install a local archive. Verify it against `SHA256SUMS.txt` first. |
| `--from-source` | Compile and package a fresh checkout. |
| `--uninstall` | Remove the install directory, command links and login entry. |

Use a dedicated install directory. Upgrades replace it, so keep custom stages elsewhere. To remove a custom install, pass the same path options to `--uninstall`.

</details>

## Build from source

You need Node.js 22+, Meson 1.3+, a C17 compiler and wlroots 0.20 with GLES2 and Xwayland support. Choose the package list for your distribution.

<details>
<summary>Arch Linux and Omarchy</summary>

```sh
sudo pacman -S --needed git base-devel meson ninja pkgconf python nodejs npm \
  wlroots0.20 wayland wayland-protocols libxkbcommon libinput libdrm pixman \
  libxcb xcb-util-wm libglvnd glib2 pango cairo gdk-pixbuf2 pipewire \
  ffmpeg openssl xorg-xwayland xdg-desktop-portal-gtk foot
```

</details>

<details>
<summary>Debian and Ubuntu</summary>

Install the development package providing `wlroots-0.20.pc` separately if your distribution offers it. Otherwise build wlroots 0.20 first.

```sh
sudo apt-get update
sudo apt-get install git build-essential meson ninja-build pkg-config python3 \
  nodejs npm libwayland-dev wayland-protocols libxkbcommon-dev libinput-dev \
  libdrm-dev libpixman-1-dev libegl-dev libgles-dev libxcb1-dev libxcb-icccm4-dev \
  libglib2.0-dev libpango1.0-dev libcairo2-dev libgdk-pixbuf-2.0-dev \
  libpipewire-0.3-dev libavcodec-dev libavutil-dev libswscale-dev libssl-dev \
  xwayland xdg-desktop-portal-gtk foot
```

</details>

<details>
<summary>Fedora</summary>

```sh
sudo dnf install git gcc meson ninja-build pkgconf-pkg-config python3 nodejs npm \
  wlroots-devel wayland-devel wayland-protocols-devel libdrm-devel \
  libxkbcommon-devel libinput-devel pixman-devel libglvnd-devel \
  libxcb-devel xcb-util-wm-devel glib2-devel pango-devel cairo-devel \
  gdk-pixbuf2-devel pipewire-devel ffmpeg-free-devel openssl-devel \
  xorg-x11-server-Xwayland xdg-desktop-portal-gtk foot
```

</details>

Check `node -v` and `pkg-config --modversion wlroots-0.20` before building. If either version is missing, see [Troubleshooting](./troubleshooting.md).

```sh
git clone https://github.com/SeungheonOh/proscenium.git
cd proscenium
npm --prefix sdk ci
npm --prefix sdk run build
npm --prefix examples ci
meson setup build/meson
ninja -C build/meson
```

Start the [Hypr stage](./running.md). Press **Super+Return** twice to split the screen.

```sh
build/meson/proscenium --script examples/hypr.tsx
```

## Optional extras

- `scripts/fetch-omarchy --install-fonts` downloads wallpapers, the Omarchy logo and JetBrains Mono Nerd Font. [Omarchy](../omarchy/overview.md) also runs with system fonts.
- For [Persona](https://github.com/SeungheonOh/proscenium/tree/master/examples/persona), run `scripts/fetch-persona`.

### Chromium helper

[Web views](../guide/web-and-remote.md) need CMake, a C++ compiler and the Chromium Embedded Framework. From a source build, run these commands to enable embedded pages, including the canvas drawing tools.

```sh
scripts/fetch-cef
meson configure build/meson -Dweb=enabled
ninja -C build/meson
```

On systems that restrict unprivileged user namespaces, see [Chromium sandbox setup](./troubleshooting.md#chromium-sandbox).
