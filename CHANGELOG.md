# Changelog

All notable changes to Proscenium are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-09

Initial public release of Proscenium — a Wayland compositor (`wlroots 0.20` + GLES2) whose scene graph, layout, shaders, and bindings are declared as a hot-reloading React/TSX **stage**.

### Highlights

- **Hot-reloading TSX stages with C fallback**: edit a running stage without dropping Wayland or Xwayland clients; if the Node director exits or fails to compile, the compositor falls back to an interactive window cascade until a working stage reconnects.
- **Native motion, layout, and shaders**: springs, keyframes, decay physics, partial-damage tracking, Yoga flex layout, and GLSL ES 1.0 paint/filter/effect shaders paced to the output refresh inside C.
- **Multi-display management**: hotplug detection, per-topology saved layouts, rotation/transform, scaling, mirroring/extension, and `wlr-output-power-management` DPMS.
- **Screen sharing and remote desktop**: built-in `xdg-desktop-portal` ScreenCast backend (PipeWire) with an interactive window/output picker, plus `--remote` HTTPS H.264 browser streaming with touch, trackpad, and IME input.
- **Included stages**: `omarchy`, `deck`, `hypr`, `niri`, `shelf`, `cube`, `meta`, `canvas`, `herdr`, and `persona`.
- **Omarchy 4.6 packaging and installer**: self-contained `x86_64` and `aarch64` release archives plus a one-stop `install.sh` with SHA-256 verification and Display Manager session registration.
- **Documentation and agent specs**: VitePress documentation site with SDK Reference, Protocol v3 specs, vector architecture diagrams, and plain-text `.md`, `/llms.txt`, and `/llms-full.txt` endpoints.

### Compatibility & Notes

- Prebuilt release archives target **Omarchy 4.6** (`wlroots0.20`, `ffmpeg`, `openssl`, `pipewire`, `nodejs >= 22`, GLES2).
- Optional `<Web>` views (`canvas.tsx`, `herdr.tsx`, and voice assistant rich cards) require building the CEF helper (`-Dweb=enabled`) and running `npm ci` inside `examples/`.

[Unreleased]: https://github.com/SeungheonOh/proscenium/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/SeungheonOh/proscenium/releases/tag/v0.1.0
