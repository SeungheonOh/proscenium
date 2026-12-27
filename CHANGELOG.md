# Changelog

## [Unreleased]

- The compositor supports explicit client synchronization through `wp_linux_drm_syncobj_v1`.
- [Documentation](docs/GUIDE.md) includes a first stage, Omarchy shortcuts and a protocol v3 reference.

## [0.1.0] - 2026-12-09

The first release runs on Linux with wlroots 0.20, GLES2 and Node.js 22+. Prebuilt archives target Omarchy 4.6 on `x86_64` and `aarch64`.

- Write and reload a React stage while Wayland and Xwayland clients keep running. The compositor can display windows on its own if the director exits.
- Arrange windows with Yoga layouts. Animate them with springs, keyframes and GLSL shaders.
- Save display layouts and configure rotation, scale, mirroring and power.
- Share windows or screens through PipeWire. The optional remote viewer streams H.264 to a browser.
- Try the [included stages](https://github.com/SeungheonOh/proscenium/tree/v0.1.0/examples) or write a director using [protocol v3](https://github.com/SeungheonOh/proscenium/blob/v0.1.0/docs/PROTOCOL.md).

Embedded web views require the optional Chromium helper. Install the example dependencies with `npm --prefix examples ci` before starting Omarchy.

[Unreleased]: https://github.com/SeungheonOh/proscenium/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/SeungheonOh/proscenium/releases/tag/v0.1.0
