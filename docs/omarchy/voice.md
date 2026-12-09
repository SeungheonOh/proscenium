# Voice Assistant

Omarchy includes a native voice assistant overlay powered by the **Gemini Live** bidirectional audio/vision API.

## Starting & Stopping

- **`Super+Shift+V`** (or **`Super+Alt+V`**): Open or close the Voice Assistant overlay.
- **`Super+Shift+M`**: Mute or unmute your microphone while the assistant is open.
- **Speak over the assistant**: Interrupts the current spoken reply cleanly so you can redirect mid-sentence.
- **`Escape`**: Close the overlay (while not editing your API key).

## Setting Up Your API Key

You can provide a Gemini API key in any of three ways (checked in this order):

1. Export `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) in the environment or `~/.config/proscenium/env`.
2. Enter your key directly in the **inline API key card** the first time you open the Voice Assistant—it is saved with `0600` permissions in `~/.config/proscenium/gemini-key`.

::: info Model Selection
The default live model can be overridden with `OMARCHY_GEMINI_VOICE_MODEL` or `GEMINI_LIVE_MODEL`.
:::

## Capabilities

- **Desktop Controls**: Change themes, toggle Night Light, adjust volume/brightness, switch workspaces, launch apps, or manage windows by voice.
- **Visual Cards (`push_ui`)**: Ask for formulas, tables, diagrams, or code examples and the assistant renders a rich frosted card (`LaTeX` math, Mermaid diagrams, tables, syntax-highlighted code) alongside its spoken summary.
- **Live Vision Sharing**: Toggle **Vision** in the floating toolbar to stream scaled frames of your screen so the assistant can see what you are looking at (automatically disabled again if your screen locks).
- **Autonomous Background Tasks**: Complex multi-step requests (coding, file edits, research, web/GUI tasks) can be delegated to background agent workers while you continue talking.
- **Voice Selection**: Cycle between `Aoede`, `Puck`, `Kore`, `Fenrir`, `Charon`, and `Zephyr` from the toolbar; your preference persists in `~/.config/proscenium/voice.json`.
