#!/usr/bin/env bash
# One-stop installer for Proscenium (targeting Omarchy 4.6 on x86_64 and aarch64).
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/SeungheonOh/proscenium/master/install.sh | bash
set -euo pipefail

REPO_SLUG="SeungheonOh/proscenium"
REPO_URL="https://github.com/${REPO_SLUG}.git"
API_BASE="https://api.github.com/repos/${REPO_SLUG}/releases"
TARGET_TAG="omarchy4.6"

version=""
prefix="${HOME}/.local/share/proscenium"
bin_dir="${HOME}/.local/bin"
stage_arg="omarchy"
install_session=1
install_assets=1
install_deps=1
from_source=0
tarball_path=""
uninstall=0

RUNTIME_DEPS=(
  wlroots0.20 wayland libxkbcommon libinput pixman
  libxcb xcb-util-wm libglvnd
  glib2 pango cairo gdk-pixbuf2 pipewire ffmpeg openssl
  nodejs xorg-xwayland xdg-desktop-portal-gtk
)

BUILD_DEPS=(
  base-devel meson ninja pkgconf python npm git wayland-protocols
)

usage() {
  cat <<'EOF'
Install Proscenium (Omarchy 4.6 x86_64 / aarch64 prebuilt binaries or source build).

Usage:
  install.sh [OPTIONS]

Options:
  --version TAG     Install a specific release tag (default: latest release)
  --prefix DIR      Install directory (default: ~/.local/share/proscenium)
  --bin-dir DIR     Symlink directory for CLI binaries (default: ~/.local/bin)
  --system          System-wide paths (--prefix /opt/proscenium --bin-dir /usr/local/bin)
  --stage NAME|PATH Default stage for the login session (default: omarchy)
  --no-session      Skip registering /usr/share/wayland-sessions/proscenium.desktop
  --no-assets       Skip downloading Omarchy wallpapers and Nerd Fonts
  --skip-deps       Skip checking/installing Arch packages via pacman
  --from-source     Clone, build with Meson/Ninja/npm, and install locally
  --tarball PATH    Install directly from a local release .tar.gz archive
  --uninstall       Remove Proscenium from --prefix, --bin-dir, and login sessions
  -h, --help        Show this help text and exit
EOF
}

log() {
  printf '[proscenium] %s\n' "$*"
}

warn() {
  printf '[proscenium] warning: %s\n' "$*" >&2
}

die() {
  printf '[proscenium] error: %s\n' "$*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      [ "$#" -ge 2 ] || die "--version requires a tag"
      version="$2"
      shift 2
      ;;
    --prefix)
      [ "$#" -ge 2 ] || die "--prefix requires a directory"
      prefix="$2"
      shift 2
      ;;
    --bin-dir)
      [ "$#" -ge 2 ] || die "--bin-dir requires a directory"
      bin_dir="$2"
      shift 2
      ;;
    --system)
      prefix="/opt/proscenium"
      bin_dir="/usr/local/bin"
      shift
      ;;
    --stage|--world)
      [ "$#" -ge 2 ] || die "$1 requires a stage name or path"
      stage_arg="$2"
      shift 2
      ;;
    --no-session)
      install_session=0
      shift
      ;;
    --no-assets)
      install_assets=0
      shift
      ;;
    --skip-deps)
      install_deps=0
      shift
      ;;
    --from-source)
      from_source=1
      shift
      ;;
    --tarball)
      [ "$#" -ge 2 ] || die "--tarball requires a file path"
      tarball_path="$2"
      shift 2
      ;;
    --uninstall)
      uninstall=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown option: $1 (run with --help for usage)"
      ;;
  esac
done

prefix=$(realpath -m "$prefix")
bin_dir=$(realpath -m "$bin_dir")
if [ -n "$tarball_path" ]; then
  tarball_path=$(realpath -m "$tarball_path")
fi

can_sudo() {
  [ "${EUID:-$(id -u)}" -eq 0 ] && return 0
  command -v sudo >/dev/null 2>&1 || return 1
  sudo -n true >/dev/null 2>&1 && return 0
  ( : </dev/tty ) 2>/dev/null
}

run_root() {
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    "$@"
  else
    can_sudo || return 1
    sudo "$@"
  fi
}

if [ "$uninstall" -eq 1 ]; then
  if [ "$install_session" -eq 1 ] && [ -e /usr/share/wayland-sessions/proscenium.desktop ]; then
    if [ -x "$prefix/scripts/install-session" ]; then
      if run_root "$prefix/scripts/install-session" --uninstall; then
        :
      else
        warn "could not elevate privileges; run manually: sudo $prefix/scripts/install-session --uninstall"
      fi
    elif can_sudo; then
      run_root rm -f /usr/share/wayland-sessions/proscenium.desktop /usr/local/bin/proscenium-session
    else
      warn "remove system session entry manually: sudo rm -f /usr/share/wayland-sessions/proscenium.desktop /usr/local/bin/proscenium-session"
    fi
  fi

  for tool in proscenium proscenium-drive; do
    if [ -L "$bin_dir/$tool" ] || [ -e "$bin_dir/$tool" ]; then
      rm -f "$bin_dir/$tool" && log "Removed $bin_dir/$tool"
    fi
  done

  if [ -d "$prefix" ]; then
    rm -rf "$prefix"
    log "Removed $prefix"
  fi
  log "Uninstall complete."
  exit 0
fi

arch=$(uname -m)
case "$arch" in
  x86_64|aarch64) ;;
  *) die "unsupported CPU architecture: $arch (expected x86_64 or aarch64)" ;;
esac

# Check OS / Omarchy version when using prebuilt binaries.
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
else
  ID=""
  ID_LIKE=""
  VERSION_ID=""
fi

if [ "$from_source" -eq 0 ] && [ -z "$tarball_path" ]; then
  if [ "${ID:-}" != "omarchy" ] && [ "${ID_LIKE:-}" != "arch" ]; then
    warn "detected OS '${ID:-unknown}'; prebuilt releases target Omarchy 4.6. Pass --from-source to compile locally."
  elif [ "${ID:-}" = "omarchy" ] && [ -n "${VERSION_ID:-}" ] && [[ "${VERSION_ID}" != 4.6* ]]; then
    warn "detected Omarchy ${VERSION_ID}; prebuilt binaries are built against Omarchy 4.6."
  fi
fi

ensure_pacman_deps() {
  local pkgs=("$@")
  command -v pacman >/dev/null 2>&1 || die "pacman not found; install dependencies manually and re-run with --skip-deps"
  local missing_raw
  missing_raw=$(pacman -T "${pkgs[@]}" 2>/dev/null || true)
  [ -z "$missing_raw" ] && return 0

  # Strip optional version constraints from pacman -T output (e.g. pkg>=1.0 -> pkg).
  local missing=()
  local item
  while IFS= read -r item; do
    item="${item%%[<>=]*}"
    [ -n "$item" ] && missing+=("$item")
  done <<< "$missing_raw"
  [ "${#missing[@]}" -eq 0 ] && return 0

  log "Installing missing system packages via pacman: ${missing[*]}"
  run_root pacman -S --needed --noconfirm "${missing[@]}" || \
    die "failed to install packages. Run: sudo pacman -S --needed ${missing[*]}"
}

if [ "$install_deps" -eq 1 ]; then
  if command -v pacman >/dev/null 2>&1; then
    if [ "$from_source" -eq 1 ]; then
      ensure_pacman_deps "${RUNTIME_DEPS[@]}" "${BUILD_DEPS[@]}"
    else
      ensure_pacman_deps "${RUNTIME_DEPS[@]}"
    fi
  else
    warn "pacman is not available; assuming dependencies are installed (--skip-deps)."
  fi
fi

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

fetch_and_verify_release() {
  local api_url json http_code body archive_name archive_url sums_url sha_file
  if [ -n "$version" ]; then
    api_url="${API_BASE}/tags/${version}"
  else
    api_url="${API_BASE}/latest"
  fi

  log "Querying GitHub Releases (${version:-latest}) for ${TARGET_TAG}-${arch}..."
  if ! body=$(curl -fsSL -w '\n%{http_code}' -H 'Accept: application/vnd.github+json' "$api_url" 2>"$tmp_dir/curl.err"); then
    if grep -q '404' "$tmp_dir/curl.err" 2>/dev/null; then
      die "no matching release found at ${api_url}. Re-run with --from-source to build directly from git master."
    fi
    cat "$tmp_dir/curl.err" >&2 || true
    die "failed to query GitHub Releases (${api_url}). Check connectivity or pass --from-source."
  fi

  http_code=$(printf '%s\n' "$body" | tail -n 1)
  json=$(printf '%s\n' "$body" | sed '$d')
  [ "$http_code" = "200" ] || die "GitHub Releases returned HTTP $http_code (${api_url}). Pass --from-source to build from source."

  printf '%s' "$json" > "$tmp_dir/release.json"

  local parsed
  if command -v python3 >/dev/null 2>&1; then
    parsed=$(python3 - "$tmp_dir/release.json" "$TARGET_TAG" "$arch" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
target, arch = sys.argv[2], sys.argv[3]
suffix = f"-{target}-{arch}.tar.gz"
tag = data.get("tag_name", "")
archive_url = ""
archive_name = ""
archive_sha_url = ""
sums_url = ""
for asset in data.get("assets", []):
    name = asset.get("name", "")
    url = asset.get("browser_download_url", "")
    if name.endswith(suffix):
        archive_name = name
        archive_url = url
    elif name.endswith(suffix + ".sha256"):
        archive_sha_url = url
    elif name == "SHA256SUMS.txt":
        sums_url = url
print(tag)
print(archive_name)
print(archive_url)
print(archive_sha_url or sums_url)
PY
)
  else
    local tag
    tag=$(grep -o '"tag_name":[[:space:]]*"[^"]*"' "$tmp_dir/release.json" | head -n 1 | cut -d'"' -f4)
    archive_url=$(grep -o '"browser_download_url":[[:space:]]*"[^"]*-'"${TARGET_TAG}-${arch}"'\.tar\.gz"' "$tmp_dir/release.json" | head -n 1 | cut -d'"' -f4)
    archive_name=$(basename "${archive_url:-}")
    sums_url=$(grep -o '"browser_download_url":[[:space:]]*"[^"]*SHA256SUMS\.txt"' "$tmp_dir/release.json" | head -n 1 | cut -d'"' -f4 || true)
    if [ -z "$sums_url" ]; then
      sums_url=$(grep -o '"browser_download_url":[[:space:]]*"[^"]*-'"${TARGET_TAG}-${arch}"'\.tar\.gz\.sha256"' "$tmp_dir/release.json" | head -n 1 | cut -d'"' -f4 || true)
    fi
    parsed=$(printf '%s\n%s\n%s\n%s\n' "$tag" "$archive_name" "$archive_url" "$sums_url")
  fi

  version=$(printf '%s\n' "$parsed" | sed -n '1p')
  archive_name=$(printf '%s\n' "$parsed" | sed -n '2p')
  archive_url=$(printf '%s\n' "$parsed" | sed -n '3p')
  sums_url=$(printf '%s\n' "$parsed" | sed -n '4p')

  [ -n "$archive_url" ] || die "release '${version:-unknown}' has no asset for ${TARGET_TAG}-${arch}. Re-run with --from-source."

  log "Downloading ${archive_name} (${version})..."
  curl -fL --progress-bar -o "$tmp_dir/$archive_name" "$archive_url"

  if [ -n "$sums_url" ]; then
    sha_file="$tmp_dir/checksum.txt"
    curl -fsSL -o "$sha_file" "$sums_url"
    if grep -q "$archive_name" "$sha_file"; then
      log "Verifying SHA256 checksum..."
      (cd "$tmp_dir" && grep "  $archive_name\$" "$sha_file" | sha256sum -c -)
    else
      warn "checksum file did not list $archive_name; skipping verification"
    fi
  else
    warn "no checksum asset attached to release ${version}"
  fi

  tarball_path="$tmp_dir/$archive_name"
}

build_from_source() {
  local src_dir="$tmp_dir/src"
  local clone_args=(--depth 1)
  if [ -n "$version" ]; then
    clone_args+=(--branch "$version")
  fi
  log "Cloning Proscenium source..."
  git clone "${clone_args[@]}" "$REPO_URL" "$src_dir"
  log "Building SDK..."
  (cd "$src_dir/sdk" && npm ci && npm run build)
  log "Building compositor with Meson & Ninja..."
  meson setup "$src_dir/build/meson" "$src_dir" --buildtype=debugoptimized
  ninja -C "$src_dir/build/meson"
  local pkg_ver="${version:-source-$(git -C "$src_dir" rev-parse --short=7 HEAD)}"
  "$src_dir/scripts/package-release" \
    --version "$pkg_ver" \
    --arch "$arch" \
    --target "$TARGET_TAG" \
    --build-dir "$src_dir/build/meson" \
    --out-dir "$tmp_dir/pkg"
  tarball_path=$(ls "$tmp_dir"/pkg/proscenium-*.tar.gz | head -n 1)
  version="$pkg_ver"
}

if [ -n "$tarball_path" ]; then
  [ -f "$tarball_path" ] || die "tarball not found: $tarball_path"
elif [ "$from_source" -eq 1 ]; then
  build_from_source
else
  fetch_and_verify_release
fi

unpack_dir="$tmp_dir/unpack"
mkdir -p "$unpack_dir"
tar -xzf "$tarball_path" -C "$unpack_dir"
bundle_root=$(find "$unpack_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)
[ -n "$bundle_root" ] && [ -x "$bundle_root/bin/proscenium" ] || die "invalid release archive: $tarball_path"

if command -v ldd >/dev/null 2>&1; then
  missing_libs=$(ldd "$bundle_root/bin/proscenium" | grep "not found" || true)
  if [ -n "$missing_libs" ]; then
    printf '%s\n' "$missing_libs" >&2
    die "shared libraries required by bin/proscenium are missing on this system. Install runtime deps or pass --from-source."
  fi
fi

# Install atomically while preserving existing fetched Omarchy assets across upgrades.
install_parent=$(dirname "$prefix")
mkdir -p "$install_parent" "$bin_dir"
stage_dest="$install_parent/.proscenium-install.$$"
trap 'rm -rf "$tmp_dir" "$stage_dest"' EXIT
mv "$bundle_root" "$stage_dest"

if [ -d "$prefix/examples/omarchy/assets" ] && [ ! -d "$stage_dest/examples/omarchy/assets" ]; then
  mv "$prefix/examples/omarchy/assets" "$stage_dest/examples/omarchy/assets"
fi

rm -rf "$prefix"
mv "$stage_dest" "$prefix"

ln -sf "$prefix/bin/proscenium" "$bin_dir/proscenium"
if [ -x "$prefix/bin/proscenium-drive" ]; then
  ln -sf "$prefix/bin/proscenium-drive" "$bin_dir/proscenium-drive"
fi

installed_version=$(cat "$prefix/VERSION" 2>/dev/null || printf '%s' "${version:-unknown}")
log "Installed Proscenium ($installed_version) to $prefix"

if [ "$install_assets" -eq 1 ] && [ ! -f "$prefix/examples/omarchy/assets/logo.svg" ]; then
  if command -v python3 >/dev/null 2>&1; then
    log "Fetching Omarchy assets and JetBrainsMono Nerd Font (already-installed themes are skipped)..."
    if ! python3 "$prefix/scripts/fetch-omarchy" --install-fonts; then
      warn "could not fetch Omarchy assets (Omarchy stage still runs with system fallback fonts)"
    fi
  else
    warn "python3 not found; skipping Omarchy asset download"
  fi
fi

session_installed=0
if [ "$install_session" -eq 1 ]; then
  if [ -f "$stage_arg" ]; then
    resolved_stage=$(realpath "$stage_arg")
  elif [ -f "$prefix/examples/${stage_arg}.tsx" ]; then
    resolved_stage="$prefix/examples/${stage_arg}.tsx"
  else
    die "stage '$stage_arg' not found (expected a .tsx path or example name like 'omarchy' or 'deck')"
  fi

  if can_sudo; then
    log "Registering Wayland login session (default stage: $resolved_stage)..."
    if run_root "$prefix/scripts/install-session" --stage "$resolved_stage"; then
      session_installed=1
    else
      warn "failed to register Wayland login session; you can run manually: sudo $prefix/scripts/install-session --stage $resolved_stage"
    fi
  else
    warn "privilege elevation unavailable; register login session manually with: sudo $prefix/scripts/install-session --stage $resolved_stage"
  fi
fi

cat <<EOF

Proscenium $installed_version is ready.
  Install root:  $prefix
  Binary:        $bin_dir/proscenium
EOF

case ":${PATH}:" in
  *":${bin_dir}:"*) ;;
  *)
    cat <<EOF
  Note:          Add $bin_dir to your PATH:
                   export PATH="$bin_dir:\$PATH"
EOF
    ;;
esac

cat <<EOF

Try nested inside your current session:
  $bin_dir/proscenium --script $prefix/examples/deck.tsx
  $bin_dir/proscenium --script $prefix/examples/omarchy.tsx

EOF

if [ "$session_installed" -eq 1 ]; then
  cat <<EOF
Display Manager Session:
  Select "Proscenium (Omarchy)" on your login screen (GDM / SDDM / greetd).
  Customize env overrides in ~/.config/proscenium/env (PROSCENIUM_STAGE, PROSCENIUM_REMOTE, WLR_RENDERER).

EOF
fi

if [ -f "$0" ]; then
  uninstall_cmd="$0 --uninstall"
else
  uninstall_cmd="curl -fsSL https://raw.githubusercontent.com/${REPO_SLUG}/master/install.sh | bash -s -- --uninstall"
fi
if [ "$prefix" != "${HOME}/.local/share/proscenium" ] || [ "$bin_dir" != "${HOME}/.local/bin" ]; then
  uninstall_cmd+=" --prefix $prefix --bin-dir $bin_dir"
fi

cat <<EOF
Uninstall anytime:
  $uninstall_cmd
EOF
