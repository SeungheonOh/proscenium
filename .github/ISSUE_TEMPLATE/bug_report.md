---
name: Bug report
about: Report a crash, rendering glitch, or unexpected compositor/SDK behavior
title: "[Bug]: "
labels: bug
---

## Summary
A concise description of what happened and what you expected instead.

## Reproduction Steps
1. Build / launch command (e.g. `build/meson/proscenium --script examples/omarchy.tsx`)
2. Actions taken
3. Observed result

## Environment
- **Distro & Kernel**:
- **CPU / GPU & Mesa driver**:
- **wlroots version** (`pkg-config --modversion wlroots-0.20`):
- **Node.js version** (`node -v`):
- **Session mode**: (nested / TTY / display manager / headless)
- **Stage file**: (e.g. `examples/deck.tsx`, `examples/omarchy.tsx`, custom)

## Logs / Screenshots
Attach relevant lines from `PROSCENIUM_DEBUG=1` or `~/.local/state/proscenium/run.log`.
