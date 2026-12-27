# Voice assistant

`Super+Shift+V` opens Voice. With an API key configured, it connects to Gemini Live and sends microphone audio immediately.

> **Desktop access.** Voice can take screenshots, read the clipboard and run shell commands as your user. Its background agents can edit files without approval prompts. Use **Demo** on the setup screen for a local microphone display without a Gemini connection.

## First connection

1. Install `pw-record` and `pw-play` for PipeWire, or `parec` and `paplay` for PulseAudio.
2. Press `Super+Shift+V`. If prompted, paste a Gemini API key and select **Connect**. Clipboard history may retain pasted keys.
3. Try “Switch to workspace 2” or “Set volume to 30 percent.” Press `Escape` to disconnect. Locking the screen also ends the session.

## Controls

| Action | Control |
| --- | --- |
| Open or close Voice | `Super+Shift+V` or `Super+Alt+V` |
| Mute or unmute the microphone | `Super+Shift+M` |
| Interrupt a spoken reply | Start speaking |
| Send screen frames periodically | Click the eye icon |
| Change the speaker | Click the voice name |
| Inspect a background task | Expand **Agent** |
| Cancel a running task | Click **×** on the Agent row |

The eye controls periodic sharing. The assistant can still request individual screenshots while it is off. Rich cards for diagrams, equations and code need the [Chromium helper](../getting-started/installation.md).

## API key and model

Voice checks these sources in order.

1. `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the process environment.
2. `~/.config/proscenium/gemini-key`, written by **Connect** with mode `0600`.
3. `~/.config/proscenium/env`, read directly as a fallback.

The login launcher loads `env` into the process environment before startup, so its assignments take first priority there. If you set `XDG_CONFIG_HOME`, it replaces `~/.config`.

Set `OMARCHY_GEMINI_VOICE_MODEL` or `GEMINI_LIVE_MODEL` to choose a Live model. The voice name is saved in `voice.json` alongside the key.

## Background tasks

Multi-step requests use the local `codex` command by default. `OMARCHY_VOICE_WORKER_BACKEND=agy` selects `agy`. The [launcher](https://github.com/SeungheonOh/proscenium/blob/master/examples/omarchy/system/voiceWorker.ts) disables approval prompts for both and runs Codex outside its sandbox. Use `OMARCHY_VOICE_WORKER_MODEL` to select a worker model available to your account.
