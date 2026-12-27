# Security

[Report a vulnerability privately](https://github.com/SeungheonOh/proscenium/security/advisories/new). Include the affected version, reproduction steps and impact. Remove tokens and personal data from logs and screenshots.

## Remote control

A viewer can see the desktop and send keyboard and pointer input. **No token is required by default.**

| Launcher | Default listener |
| --- | --- |
| `proscenium` | Off |
| Login session (`proscenium-session`) | `127.0.0.1:8080` |
| `scripts/run-session` | Port 8080 on all interfaces |

Set `PROSCENIUM_REMOTE=off` when invoking `scripts/run-session` to disable the viewer. The login launcher reads the same setting from `~/.config/proscenium/env`.

For remote access, [bind to loopback and forward over SSH](docs/omarchy/displays-and-remote.md#browser-access). Set `PROSCENIUM_REMOTE_TOKEN` for a shared host or a network listener.

## Local access

- Stages run Node.js code as your desktop user. Review scripts before running them.
- For embedded web pages, [configure the Chromium sandbox](docs/getting-started/troubleshooting.md#chromium-sandbox).
- [Omarchy Voice](docs/omarchy/voice.md) stores its API key in `~/.config/proscenium/gemini-key`. Keep it out of bug reports.
