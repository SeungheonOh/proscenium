# Voice Assistant

The Omarchy stage embeds a voice and vision overlay backed by the Gemini Live WebSocket API.

## Controls

- **`Super+Shift+V`** / **`Super+Alt+V`**: Open or close the overlay.
- **`Super+Shift+M`**: Mute or unmute microphone capture while open.
- **Speak over audio**: Interrupts current speech output immediately.
- **`Escape`**: Close the overlay (when not editing the API key).

## API Key and Model

Keys resolve in the following order:

1. `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the process environment or `~/.config/proscenium/env`.
2. Saved key in `~/.config/proscenium/gemini-key` (`0600`), editable via the inline key card the first time you open Voice.

Override the default Gemini Live model with `OMARCHY_GEMINI_VOICE_MODEL` or `GEMINI_LIVE_MODEL`.

## Capabilities

- **Desktop control**: Adjust volume, brightness, theme, night light, workspaces, or windows by voice.
- **Visual cards (`push_ui`)**: Renders frosted cards containing LaTeX math, Mermaid diagrams, tables, or highlighted code.
- **Live vision**: Toggle **Vision** in the toolbar to stream screen frames during the session (automatically disabled if the session locks).
- **Background workers**: Delegates multi-step coding, file edits, or web/GUI tasks asynchronously while keeping voice interactive.
- **Voice selection**: Switch between `Aoede`, `Puck`, `Kore`, `Fenrir`, `Charon`, and `Zephyr` in the toolbar (persisted to `~/.config/proscenium/voice.json`).
