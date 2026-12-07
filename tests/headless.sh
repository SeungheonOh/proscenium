#!/bin/sh
# Run a world headless and drive it, comparing every frame with a full redraw:
#
#   tests/headless.sh WORLD.tsx DRIVE [SECONDS]
#
# DRIVE holds proscenium-drive commands (tests/drive.c). The session gets its
# own runtime, state and config directories and a private session bus, so its
# clients and the services they activate never reach the desktop it runs in.
# Screenshots land in the scratch directory, which the log line at the end names.
# Env: OUTPUTS=N for more outputs, SIZE=WxH for their size, XWAYLAND=1 to start X11 support,
# CHECK=0 to leave the frame check out, which slows every frame, when a motion is to be pictured,
# MEMORY=4G for the run's memory limit.
# The Omarchy world writes the pictures a drive file asks for (examples/omarchy/Dev.tsx) to
# the scratch directory's shots/, which OMARCHY_SHOTS names for the drive file's `spawn`.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
# A run gets a memory limit of its own (MEMORY=3G unless set) and is the first to go when the
# machine runs short, so that a client that runs away cannot take the desktop it runs in down with it.
if [ -z "${PROSCENIUM_TEST_SCRATCH:-}" ] && [ -z "${PROSCENIUM_TEST_SCOPED:-}" ]; then
    export PROSCENIUM_TEST_SCOPED=1
    if command -v systemd-run > /dev/null && systemd-run --user --scope -q -- true 2> /dev/null; then
        exec systemd-run --user --scope -q -p MemoryMax="${MEMORY:-3G}" -p MemorySwapMax=0 -- "$0" "$@"
    fi
fi
echo 1000 > /proc/$$/oom_score_adj 2> /dev/null
if [ -z "${PROSCENIUM_TEST_SCRATCH:-}" ]; then
    # Unix socket paths are short, so the scratch directory lives right under /tmp.
    # TAG=name puts the name in the directory, so that whoever shares the machine can tell their runs apart.
    # ONCE=1 loads the world once and never reloads it, for when someone is saving its files during the run.
    scratch=$(mktemp -d "/tmp/prosc-${TAG:+$TAG-}XXXXXX")
    mkdir -p "$scratch/run" "$scratch/state" "$scratch/config" "$scratch/pictures"
    chmod 700 "$scratch/run"
    export PROSCENIUM_TEST_SCRATCH="$scratch" XDG_RUNTIME_DIR="$scratch/run" XDG_STATE_HOME="$scratch/state"
    export XDG_CONFIG_HOME="$scratch/config" XDG_PICTURES_DIR="$scratch/pictures" WAYLAND_DISPLAY=wayland-0
    # Test pages run without Chromium's sandbox, which needs scripts/install-web-sandbox.
    printf '#!/bin/sh\nexec "%s" "$@" --no-sandbox\n' "$root/build/meson/web/proscenium-web-helper" > "$scratch/web-helper"
    chmod +x "$scratch/web-helper"
    export PROSCENIUM_WEB_HELPER="$scratch/web-helper"
    export OMARCHY_SHOTS="$scratch/shots"
    # A desktop this runs inside leaves its own director socket in the environment, and a
    # world started by a drive file's `spawn` would connect to that desktop and replace its world.
    unset DISPLAY DBUS_SESSION_BUS_ADDRESS PROSCENIUM_SOCKET PROSCENIUM_PARENT PROSCENIUM_WORLD
    exec dbus-run-session -- "$0" "$@"
fi
scratch=$PROSCENIUM_TEST_SCRATCH
world=$(realpath "$1") drive=$(realpath "$2") seconds=${3:-30}
xwayland=--no-xwayland
[ "${XWAYLAND:-0}" = 1 ] && xwayland=
PROSCENIUM_CHECK="${CHECK:-1}" "$root/build/meson/proscenium" --headless ${SIZE:+--size "$SIZE"} --outputs "${OUTPUTS:-1}" $xwayland \
    ${ONCE:+--once} --run-for "$seconds" --script "$world" > "$scratch/log" 2>&1 &
compositor=$!
# What the drive file spawns talks to this session only.
export PROSCENIUM_SOCKET="$scratch/run/proscenium-$compositor.sock"
for _ in $(seq 50); do [ -S "$scratch/run/wayland-0" ] && break; sleep 0.1; done
sleep 1.5
display=$(sed -n 's/.* DISPLAY=\(:[0-9]*\).*/\1/p' "$scratch/log" | head -1)
[ -n "$display" ] && export DISPLAY="$display"
"$root/build/meson/proscenium-drive" < "$drive"
status=$?
wait $compositor
status=$((status | $?))
grep "check:" "$scratch/log"
echo "log and screenshots: $scratch"
exit $status
