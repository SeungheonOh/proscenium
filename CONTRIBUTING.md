# Contributing to Proscenium

Thank you for contributing to Proscenium!

## Development Setup

Follow the [Installation Guide](docs/getting-started/installation.md) to install system dependencies (`wlroots-0.20`, Wayland, `libinput`, Pango/Cairo, PipeWire, FFmpeg, OpenSSL, Meson >= 1.3, Node.js >= 22) and build locally:

```sh
meson setup build/meson
ninja -C build/meson
(cd sdk && npm ci && npm run build)
(cd examples && npm ci)
```

## Code Style & Architecture

- **C (`src/`, `tests/`)**: Formatted with [`.clang-format`](.clang-format) (`clang-format -i` on touched files). Read [`docs/DESIGN.md`](docs/DESIGN.md) for threading, allocation, damage tracking, and performance invariants.
- **TypeScript / TSX (`sdk/`, `examples/`)**: Keep strict TypeScript passing (`./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit`) and match [`examples/.prettierrc.json`](examples/.prettierrc.json) formatting where applicable.
- **Stages terminology**: Refer to TSX compositor programs in `examples/` and user guides as **stages**.

## Verification Before Opening a Pull Request

Run the relevant checks after your final edit:

```sh
# Native compositor tests
ninja -C build/meson
meson test -C build/meson

# SDK tests & examples typecheck
(cd sdk && npm test)
./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit

# Headless session + pixel-exact damage comparison
tests/headless.sh examples/hypr.tsx tests/hypr.drive

# Documentation build (if docs changed)
(cd docs && npm ci && npm run build)
```

## Pull Requests

- Keep changes focused and well-scoped; avoid mixing unrelated cleanups into functional fixes.
- Describe what changed, why, and which tests/checks you ran locally.
- For visual or compositor rendering changes, test in nested or headless mode (`tests/headless.sh`) so `PROSCENIUM_CHECK=1` verifies damage tracking.
