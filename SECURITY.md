# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Proscenium, please **do not** open a public GitHub issue. Instead, report it privately via [GitHub Security Advisories](https://github.com/SeungheonOh/proscenium/security/advisories/new) with reproduction details, affected files/versions, and potential impact.

## Security Boundaries & Operational Guidance

- **Seat & DRM access**: Running on a TTY or via a display manager operates under the logged-in user's Wayland session and portal boundaries.
- **Remote Browser Access (`--remote`)**: Anyone who can connect to the `--remote` port and authenticate can view the desktop and inject keyboard/pointer input.
  - Session launchers (`scripts/run-session`, `scripts/install-session`) default to loopback (`127.0.0.1:8080`), intended for local use or encrypted tunnels (SSH, Tailscale).
  - Always set `--remote-token` / `PROSCENIUM_REMOTE_TOKEN` when binding to a reachable network interface, or set `PROSCENIUM_REMOTE=off` to disable the server.
- **Chromium `<Web>` Helper Sandbox**: When building with `-Dweb=enabled`, install the Chromium sandbox helper (`sudo scripts/install-web-sandbox`) so web renderers remain isolated rather than running un-sandboxed.
- **Local Credentials**: API keys stored via the Omarchy Voice Assistant (`~/.config/proscenium/gemini-key`) and preferences (`voice.json`) are written with `0600` file permissions.
