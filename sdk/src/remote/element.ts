// <proscenium-remote> Web Component: responsive desktop/mobile/Galaxy-Fold client
// with dynamic viewport resizing, trackpad/direct-touch modes, IME keyboard bridge, and Shadow DOM UI.

import {
  ProsceniumRemote,
  type ConnectionState,
  type RemoteSessionState,
  type RemoteStatsSample,
} from "./client.js";
import { deriveConnectionUiView } from "./connection-ui.js";
import {
  DEFAULT_HUD_ANCHOR,
  clampHudPosition,
  computeMenuPlacement,
  computeSoftKeyboardLayout,
  loadRemotePrefs,
  resolveHudRect,
  saveRemotePrefs,
  shouldAutoOpenKeyboardOnTap,
  snapHudToEdge,
  type HudAnchor,
  type KeyboardMode,
} from "./hud.js";
import { IME_SENTINEL, ImeTextBridge } from "./ime.js";
import {
  ModifierDeck,
  PointerInputController,
  type ModifierLatch,
  type ModifierName,
  type TouchMode,
} from "./input.js";
import {
  EVDEV_KEYS,
  MOUSE_BUTTONS,
  type RemoteInputKind,
  type RemoteOutputInfo,
  type RemotePeerState,
} from "./protocol.js";
import {
  detectPosture,
  resolveEffectivePosture,
  type FitMode,
  type PostureState,
  type QualityPreset,
  type ViewportSegment,
} from "./viewport.js";

const STYLES = `
:host {
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 240px;
  min-height: 240px;
  overflow: hidden;
  background: #0c0e13;
  color: #edf0f7;
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: none;
}
*, *::before, *::after {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}
.root {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #0c0e13;
}
.viewport {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  touch-action: none;
}
.stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: center center;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.viewport.zoom-active .stage {
  transition: none;
}
canvas {
  display: block;
  background: #000;
  outline: none;
  touch-action: none;
  -webkit-tap-highlight-color: transparent;
  opacity: 0;
  filter: none;
  transition:
    opacity 320ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 360ms ease;
}
.viewport.canvas-visible canvas {
  opacity: 1;
}
.viewport.canvas-stale canvas {
  filter: brightness(0.76) saturate(0.68);
}
canvas:focus, canvas:focus-visible { outline: none; }
.cursor {
  position: absolute;
  left: 0;
  top: 0;
  width: 22px;
  height: 22px;
  margin-left: -4px;
  margin-top: -3px;
  pointer-events: none;
  display: none;
  z-index: 4;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.75));
  transition: opacity 0.15s ease;
}
.cursor.shown { display: block; }
.cursor.clicked { transform: scale(0.86); }
.touch-ring {
  position: absolute;
  left: 0;
  top: 0;
  width: 34px;
  height: 34px;
  margin-left: -17px;
  margin-top: -17px;
  border-radius: 50%;
  pointer-events: none;
  opacity: 0;
  transform: scale(0.45);
  border: 2px solid rgba(122, 162, 255, 0.9);
  background: rgba(122, 162, 255, 0.14);
  z-index: 5;
}
.touch-ring.tap {
  animation: touch-tap 240ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.touch-ring.drag {
  opacity: 1;
  transform: scale(1.12);
  border-color: #7aa2ff;
  background: rgba(122, 162, 255, 0.22);
  box-shadow: 0 0 0 6px rgba(122, 162, 255, 0.14);
  transition: transform 0.14s ease, opacity 0.14s ease;
}
@keyframes touch-tap {
  0% { opacity: 0.9; transform: scale(0.45); }
  100% { opacity: 0; transform: scale(1.25); }
}

/* Multiplayer collaborative cursors & presence badge */
.peer-cursors {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 6;
}
.peer-cursor {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
  will-change: transform;
  transition: transform 32ms linear, opacity 140ms ease;
}
.peer-cursor svg {
  display: block;
  margin-left: -3px;
  margin-top: -2px;
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.55));
  transition: transform 110ms ease;
}
.peer-cursor.pressing svg {
  transform: scale(0.88);
}
.peer-ripple {
  position: absolute;
  left: -13px;
  top: -13px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid var(--peer-col, #0ea5e9);
  background: color-mix(in srgb, var(--peer-col, #0ea5e9) 24%, transparent);
  opacity: 0;
  transform: scale(0.45);
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease;
}
.peer-cursor.pressing .peer-ripple {
  opacity: 0.9;
  transform: scale(1.45);
}
.peer-tag {
  position: absolute;
  left: 14px;
  top: 15px;
  padding: 2px 8px;
  border-radius: 999px;
  font: 700 11px/1.25 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #ffffff;
  background: var(--peer-col, #0ea5e9);
  border: 1.5px solid rgba(255, 255, 255, 0.92);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
  white-space: nowrap;
}
.peers-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px 2px 4px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.42);
  color: #e8eef9;
  font: 700 10.5px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
}
.peers-chip:hover {
  background: rgba(16, 185, 129, 0.26);
}
.peers-chip.hidden { display: none; }
.peers-avatars {
  display: inline-flex;
  align-items: center;
}
.peer-dot {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  border: 1.5px solid #12151d;
  color: #fff;
  font: 700 9px/15px -apple-system, BlinkMacSystemFont, sans-serif;
  text-align: center;
  margin-left: -5px;
}
.peer-dot:first-child { margin-left: 0; }

/* Draggable, edge-snapping, hideable floating glass pill HUD */
.bar {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate3d(var(--hud-x, 0px), var(--hud-y, 0px), 0);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 8px;
  max-width: calc(100% - 20px);
  border-radius: 999px;
  background: rgba(16, 19, 27, 0.8);
  border: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(24px) saturate(165%);
  -webkit-backdrop-filter: blur(24px) saturate(165%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 10px 30px rgba(0, 0, 0, 0.44);
  z-index: 12;
  touch-action: none;
  cursor: grab;
  transition:
    transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.28s ease,
    border-color 0.28s ease,
    box-shadow 0.32s ease;
}
.bar.dimmed {
  opacity: 0.46;
}
.bar.dimmed:hover,
.bar.dimmed:focus-within {
  opacity: 1;
}
.bar[data-conn="connecting"] {
  border-color: rgba(122, 162, 255, 0.34);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 0 1px rgba(122, 162, 255, 0.12);
}
.bar[data-conn="syncing"] {
  border-color: rgba(94, 200, 255, 0.4);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 16px rgba(94, 200, 255, 0.16);
}
.bar[data-conn="reconnecting"] {
  border-color: rgba(255, 134, 96, 0.44);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 16px rgba(255, 110, 110, 0.18);
}
.bar[data-conn="connected"] {
  border-color: rgba(76, 217, 149, 0.56);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.42), 0 0 22px rgba(76, 217, 149, 0.26);
}
.root.mobile .bar {
  gap: 4px;
  padding: 4px 6px 4px 8px;
}
.bar.dragging {
  transition: none;
  cursor: grabbing;
}
.bar.collapsed [data-hide-collapsed] {
  display: none;
}
.bar.collapsed:not(.status-active) .status {
  max-width: 0;
  opacity: 0;
}
.bar.collapsed:not(.status-active) .status-hit {
  gap: 0;
}
.root.mobile .bar.collapsed [data-act="kbd"] {
  display: inline-grid;
}
.bar.collapsed {
  padding: 4px 5px 4px 7px;
  gap: 3px;
}
.bar.hidden {
  opacity: 0;
  pointer-events: none;
  transform: translate3d(var(--hud-x, 0px), var(--hud-y, 0px), 0) scale(0.92);
}
.bar-grip {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 22px;
  color: rgba(237, 240, 247, 0.38);
  flex: none;
  cursor: grab;
  transition: color 0.14s ease;
}
.bar:hover .bar-grip {
  color: rgba(237, 240, 247, 0.72);
}
.bar.dragging .bar-grip {
  cursor: grabbing;
  color: #7aa2ff;
}
.status-hit {
  appearance: none;
  border: 0;
  margin: 0;
  padding: 3px 6px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  min-width: 0;
  transition: background 0.14s ease, gap 0.22s ease;
}
.status-hit:hover {
  background: rgba(255, 255, 255, 0.08);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8d94a5;
  flex: none;
  transition: background 0.35s ease, box-shadow 0.35s ease, opacity 0.35s ease;
}
.dot.live {
  background: #4cd995;
  box-shadow: 0 0 8px rgba(76, 217, 149, 0.72);
}
.dot.live.warn {
  background: #f5b942;
  box-shadow: 0 0 8px rgba(245, 185, 66, 0.72);
}
.dot.live.poor {
  background: #ff7e5f;
  box-shadow: 0 0 8px rgba(255, 126, 95, 0.72);
}
.dot.connecting {
  background: #7aa2ff;
  box-shadow: 0 0 8px rgba(122, 162, 255, 0.7);
  animation: dot-breathe 2s ease-in-out infinite;
}
.dot.syncing {
  background: #5ec8ff;
  box-shadow: 0 0 8px rgba(94, 200, 255, 0.75);
  animation: dot-breathe 1.35s ease-in-out infinite;
}
.dot.reconnecting, .dot.disconnected {
  background: #ff8c5a;
  box-shadow: 0 0 8px rgba(255, 128, 92, 0.7);
  animation: dot-breathe 2.2s ease-in-out infinite;
}
.dot.down, .dot.auth_required, .dot.unsupported {
  background: #ff6e6e;
  box-shadow: 0 0 8px rgba(255, 110, 110, 0.6);
}
.dot.idle {
  background: #8d94a5;
}
@keyframes dot-breathe {
  0%, 100% { opacity: 0.52; }
  50% { opacity: 1; }
}
.status {
  color: #aeb5c5;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  opacity: 1;
  font-variant-numeric: tabular-nums;
  transition:
    max-width 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease,
    color 260ms ease;
}
.bar[data-conn="connected"] .status { color: #8af0be; }
.bar[data-conn="connecting"] .status { color: #c7d7ff; }
.bar[data-conn="syncing"] .status { color: #b5e7ff; }
.bar[data-conn="reconnecting"] .status { color: #ffc1a6; }
.root.compact .status { max-width: 128px; font-size: 11px; }
button.retry-chip {
  appearance: none;
  border: 1px solid rgba(255, 152, 108, 0.32);
  border-radius: 999px;
  margin: 0 2px;
  padding: 3px 9px;
  background: rgba(255, 140, 90, 0.14);
  color: #ffd3be;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex: none;
  transition: background 0.15s ease, border-color 0.15s ease;
}
button.retry-chip:hover {
  background: rgba(255, 140, 90, 0.26);
  border-color: rgba(255, 152, 108, 0.55);
}
button.retry-chip.hidden {
  display: none;
}

/* Whisper-thin edge handle when HUD pill is hidden */
.hud-tab {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 12;
  display: none;
  align-items: center;
  justify-content: center;
  touch-action: none;
  cursor: pointer;
  transform: translate3d(var(--tab-x, 0px), var(--tab-y, 0px), 0);
}
.hud-tab.shown {
  display: flex;
}
.hud-tab[data-edge="left"],
.hud-tab[data-edge="right"] {
  width: 22px;
  height: 56px;
}
.hud-tab[data-edge="top"],
.hud-tab[data-edge="bottom"] {
  width: 56px;
  height: 22px;
}
.hud-tab-pill {
  border-radius: 999px;
  background: rgba(237, 240, 247, 0.48);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
  opacity: 0.36;
  transition: opacity 0.16s ease, transform 0.16s ease, background 0.16s ease;
}
.hud-tab[data-edge="left"] .hud-tab-pill,
.hud-tab[data-edge="right"] .hud-tab-pill {
  width: 4px;
  height: 34px;
}
.hud-tab[data-edge="top"] .hud-tab-pill,
.hud-tab[data-edge="bottom"] .hud-tab-pill {
  width: 34px;
  height: 4px;
}
.hud-tab:hover .hud-tab-pill,
.hud-tab:active .hud-tab-pill,
.hud-tab.dragging .hud-tab-pill {
  opacity: 0.95;
  background: #7aa2ff;
  transform: scale(1.08);
}
.hud-tab[data-conn="connecting"] .hud-tab-pill,
.hud-tab[data-conn="syncing"] .hud-tab-pill {
  background: #7aa2ff;
  animation: dot-breathe 2s ease-in-out infinite;
}
.hud-tab[data-conn="reconnecting"] .hud-tab-pill {
  background: #ff8c5a;
  animation: dot-breathe 2.2s ease-in-out infinite;
}
.hud-tab[data-conn="connected"] .hud-tab-pill {
  background: #4cd995;
  opacity: 0.9;
}

/* Subtle Siri / Apple Intelligence style outer-edge perimeter glow */
.edge-glow {
  position: absolute;
  inset: 0;
  z-index: 11;
  pointer-events: none;
  overflow: hidden;
  opacity: 0;
  transition: opacity 560ms cubic-bezier(0.22, 1, 0.36, 1);
  --edge-speed: 4.4s;
}
.edge-glow.visible {
  opacity: 1;
}
.edge-glow[data-phase="syncing"] {
  --edge-speed: 2.6s;
}
.edge-glow[data-phase="reconnecting"] {
  --edge-speed: 5.6s;
}
.edge-glow[data-phase="connected"] {
  --edge-speed: 3.4s;
}
.edge-tone {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 420ms ease;
}
.edge-glow[data-tone="cool"] .edge-tone.tone-cool,
.edge-glow[data-tone="warm"] .edge-tone.tone-warm,
.edge-glow[data-tone="emerald"] .edge-tone.tone-emerald {
  opacity: 1;
}
.edge-bloom-wrap {
  position: absolute;
  inset: -4px;
  filter: blur(18px);
  opacity: 0.72;
}
.edge-bloom,
.edge-rim {
  position: absolute;
  inset: 0;
  overflow: hidden;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
}
.edge-bloom {
  padding: 10px;
}
.edge-rim {
  padding: 2px;
  opacity: 0.88;
}
.edge-bloom::before,
.edge-rim::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 155vmax;
  height: 155vmax;
  transform: translate(-50%, -50%) rotate(0deg);
  will-change: transform;
  animation: edge-orbit var(--edge-speed, 4.4s) linear infinite;
}
.edge-glow:not(.visible) .edge-bloom::before,
.edge-glow:not(.visible) .edge-rim::before {
  animation-play-state: paused;
}
.tone-cool .edge-bloom::before,
.tone-cool .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(84, 126, 255, 0.18) 0deg,
    #5e8bff 65deg,
    #9d8cff 135deg,
    #56d6ff 210deg,
    rgba(84, 126, 255, 0.22) 285deg,
    #6b96ff 335deg,
    rgba(84, 126, 255, 0.18) 360deg
  );
}
.tone-warm .edge-bloom::before,
.tone-warm .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(255, 130, 86, 0.12) 0deg,
    #ff995c 80deg,
    #ff6969 175deg,
    rgba(255, 130, 86, 0.15) 265deg,
    #ffb476 325deg,
    rgba(255, 130, 86, 0.12) 360deg
  );
}
.tone-emerald .edge-bloom::before,
.tone-emerald .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(76, 217, 149, 0.26) 0deg,
    #4cd995 90deg,
    #5eead4 180deg,
    #7ef0b8 270deg,
    rgba(76, 217, 149, 0.26) 360deg
  );
}
@keyframes edge-orbit {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  canvas,
  .edge-glow,
  .edge-tone,
  .edge-bloom::before,
  .edge-rim::before,
  .dot,
  .hud-tab-pill {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
}

button.icon-btn {
  appearance: none;
  border: 0;
  margin: 0;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: inline-grid;
  place-items: center;
  background: transparent;
  color: #edf0f7;
  cursor: pointer;
  flex: none;
  transition: background 0.14s ease, color 0.14s ease, transform 0.1s ease;
}
.root.mobile button.icon-btn { width: 34px; height: 34px; }
button.icon-btn:hover { background: rgba(255, 255, 255, 0.1); }
button.icon-btn:active { transform: scale(0.92); }
button.icon-btn[aria-pressed="true"] { background: #7aa2ff; color: #090b10; }
button.icon-btn svg { width: 15px; height: 15px; }

/* Settings drawer popover (dynamically anchored inward from HUD pill) */
.menu {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate3d(var(--menu-x, 0px), var(--menu-y, 0px), 0) scale(0.96);
  width: min(306px, calc(100% - 20px));
  max-height: calc(100% - 20px);
  overflow-y: auto;
  padding: 13px;
  border-radius: 16px;
  background: rgba(16, 19, 27, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.13);
  backdrop-filter: blur(26px) saturate(165%);
  -webkit-backdrop-filter: blur(26px) saturate(165%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 20px 52px rgba(0, 0, 0, 0.58);
  z-index: 15;
  display: flex;
  flex-direction: column;
  gap: 10px;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transition:
    opacity 160ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 180ms;
}
.menu.open {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transform: translate3d(var(--menu-x, 0px), var(--menu-y, 0px), 0) scale(1);
  transition:
    opacity 160ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 0s;
}
.menu-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.menu-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: #dfe4f0;
  font-variant-numeric: tabular-nums;
}
.menu-status {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.menu-head-btns {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.menu-mini-btn {
  appearance: none;
  border: 0;
  border-radius: 7px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.07);
  color: #cbd1df;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.menu-mini-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
.menu-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.menu-sec + .menu-sec {
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.menu-row { display: flex; flex-direction: column; gap: 5px; }
.menu-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #8f96a8;
}
.seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.06);
}
.seg button, .pill-btn {
  appearance: none;
  border: 0;
  padding: 6px 8px;
  border-radius: 7px;
  background: transparent;
  color: #cbd1df;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, transform 0.1s ease, box-shadow 0.14s ease;
}
.seg button:hover { color: #ffffff; background: rgba(255, 255, 255, 0.05); }
.seg button:active, .pill-btn:active { transform: scale(0.96); }
.seg button[aria-selected="true"],
.pill-btn[aria-pressed="true"] {
  background: rgba(122, 162, 255, 0.24);
  color: #ffffff;
  box-shadow: inset 0 0 0 1px rgba(122, 162, 255, 0.48);
}
.menu-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pill-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #edf0f7;
  text-align: center;
}
.pill-btn:hover { background: rgba(255, 255, 255, 0.14); }
.pill-btn[data-act="install"] {
  grid-column: 1 / -1;
  background: rgba(122, 162, 255, 0.22);
  color: #dbe6ff;
  box-shadow: inset 0 0 0 1px rgba(122, 162, 255, 0.42);
}
select.field {
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  padding: 7px 30px 7px 10px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background-color: rgba(255, 255, 255, 0.06);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='%239aa3b8' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.5l3 3 3-3'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 9px center;
  color: #edf0f7;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
select.field:hover {
  border-color: rgba(255, 255, 255, 0.22);
  background-color: rgba(255, 255, 255, 0.09);
}
select.field:focus {
  border-color: rgba(122, 162, 255, 0.65);
}
select.field option {
  background: #141822;
  color: #edf0f7;
}
.menu-hint {
  font-size: 11px;
  color: #7a8296;
  text-align: center;
  padding-top: 2px;
}
.root.mobile .menu-hint { display: none; }

/* Foldable Tabletop Deck (lower half when Galaxy Fold 8 is bent in flex mode) */
.fold-deck {
  display: none;
  flex: 0 0 auto;
  background: #0d1018;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  padding: 8px max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  flex-direction: column;
  gap: 8px;
  z-index: 10;
}
.root.fold-tabletop .fold-deck { display: flex; }
.fold-pad {
  flex: 1 1 auto;
  min-height: 110px;
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02));
  border: 1px solid rgba(255, 255, 255, 0.09);
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.28);
  font-size: 12px;
  touch-action: none;
}
.fold-buttons {
  display: grid;
  grid-template-columns: 1fr 0.6fr 1fr;
  gap: 8px;
}
.fold-buttons button {
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  color: #dfe4f0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.fold-buttons button:active { background: rgba(122, 162, 255, 0.25); }

/* Mobile Keyboard & Modifier Accessory Strip */
.kbd-strip {
  display: flex;
  flex-direction: column;
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  padding: 6px max(8px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
  background: rgba(14, 17, 25, 0.94);
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 -10px 28px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  gap: 6px;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transform: translate3d(0, 18px, 0);
  transition:
    opacity 150ms ease,
    transform 190ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 190ms;
}
.kbd-strip.open {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transform: translate3d(0, 0, 0);
  transition:
    opacity 150ms ease,
    transform 190ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 0s;
}
.kbd-compose {
  display: none;
  align-items: center;
  gap: 6px;
}
.kbd-compose.open { display: flex; }
.kbd-compose-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 36px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #f4f6fb;
  font: inherit;
  font-size: 14px;
  outline: none;
}
.kbd-compose-input:focus {
  border-color: rgba(122, 162, 255, 0.7);
  background: rgba(255, 255, 255, 0.09);
}
.kbd-compose-send {
  flex: none;
  height: 36px !important;
  padding: 0 12px !important;
  border-radius: 9px !important;
  background: #7aa2ff !important;
  border-color: #7aa2ff !important;
  color: #090b10 !important;
  font-weight: 700 !important;
}
.kbd-strip-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.kbd-strip-keys {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 4px 0 2px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 8px, #000 calc(100% - 14px), transparent 100%);
  mask-image: linear-gradient(90deg, transparent 0, #000 8px, #000 calc(100% - 14px), transparent 100%);
}
.kbd-strip-keys::-webkit-scrollbar { display: none; }
.kbd-sep {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.12);
  flex: none;
  margin: 0 1px;
}
.kbd-strip button {
  appearance: none;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.07);
  color: #eef1f8;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, transform 0.08s ease, border-color 0.12s ease;
}
.kbd-strip button:active {
  background: rgba(255, 255, 255, 0.18);
  transform: scale(0.94);
}
.kbd-strip button[aria-pressed="true"] {
  background: rgba(122, 162, 255, 0.24);
  border-color: rgba(122, 162, 255, 0.5);
  color: #fff;
}
.kbd-strip button[data-latch="oneshot"] {
  background: rgba(122, 162, 255, 0.28);
  border-color: #7aa2ff;
  color: #fff;
}
.kbd-strip button[data-latch="locked"] {
  background: #7aa2ff;
  border-color: #7aa2ff;
  color: #090b10;
  font-weight: 700;
}
.root.mobile .kbd-strip button {
  min-height: 36px;
  padding: 0 11px;
}
.kbd-done {
  background: rgba(122, 162, 255, 0.18) !important;
  border-color: rgba(122, 162, 255, 0.4) !important;
  color: #dbe6ff !important;
  font-weight: 600 !important;
}
.kbd-ime {
  position: fixed;
  left: 0;
  top: 0;
  width: 2px;
  height: 2px;
  opacity: 0.001;
  border: 0;
  padding: 0;
  margin: 0;
  pointer-events: none;
  font-size: 16px;
  resize: none;
  z-index: -1;
}

/* Floating micro-toast & zoom reset chip */
.toast {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translate3d(-50%, -8px, 0) scale(0.96);
  z-index: 22;
  pointer-events: none;
  padding: 6px 13px;
  border-radius: 999px;
  background: rgba(16, 19, 27, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(22px) saturate(165%);
  -webkit-backdrop-filter: blur(22px) saturate(165%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 10px 28px rgba(0, 0, 0, 0.45);
  color: #edf0f7;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
  opacity: 0;
  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.toast.open {
  opacity: 1;
  transform: translate3d(-50%, 0, 0) scale(1);
}
.zoom-chip {
  appearance: none;
  position: absolute;
  top: max(12px, env(safe-area-inset-top));
  right: max(12px, env(safe-area-inset-right));
  z-index: 13;
  display: none;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid rgba(122, 162, 255, 0.42);
  background: rgba(16, 19, 27, 0.86);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 8px 24px rgba(0, 0, 0, 0.42);
  color: #dbe6ff;
  font: 600 11.5px/1 ui-monospace, "SF Mono", Menlo, monospace;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background 0.14s ease, transform 0.1s ease;
}
.zoom-chip.shown { display: inline-flex; }
.zoom-chip:hover { background: rgba(122, 162, 255, 0.22); }
.zoom-chip:active { transform: scale(0.95); }
.safe-probe {
  position: fixed;
  top: env(safe-area-inset-top, 0px);
  right: env(safe-area-inset-right, 0px);
  bottom: env(safe-area-inset-bottom, 0px);
  left: env(safe-area-inset-left, 0px);
  pointer-events: none;
  visibility: hidden;
  z-index: -1;
}

/* Stats for nerds */
.stats {
  position: absolute;
  top: max(10px, env(safe-area-inset-top));
  left: max(10px, env(safe-area-inset-left));
  z-index: 14;
  padding: 10px 30px 10px 12px;
  max-width: calc(100% - 20px);
  background: rgba(14, 16, 23, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.09),
    0 14px 36px rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(20px) saturate(155%);
  -webkit-backdrop-filter: blur(20px) saturate(155%);
  color: #f1f1f1;
  font: 11px/1.55 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  border-radius: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transform: translate3d(0, -4px, 0);
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 180ms;
}
.stats.open {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transform: translate3d(0, 0, 0);
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 0s;
}
.stats .row { display: grid; grid-template-columns: 142px auto; column-gap: 8px; white-space: nowrap; }
.root.compact .stats .row { grid-template-columns: 108px auto; }
.stats .row > b { font-weight: 700; text-align: right; color: #fff; }
.stats .row > span { display: flex; align-items: center; gap: 6px; overflow: hidden; text-overflow: ellipsis; }
.stats .dim { color: #9ea6b8; }
.stats .graph { width: 108px; height: 12px; flex: none; }
.stats .value { min-width: 8ch; }
.stats .close {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #ccc;
  cursor: pointer;
}
.stats .close:hover { background: rgba(255, 255, 255, 0.14); }

/* Auth / notice overlay */
.overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  padding: 20px;
  background: radial-gradient(circle at 50% 35%, rgba(28, 38, 62, 0.52), rgba(9, 11, 16, 0.92) 72%);
  backdrop-filter: blur(22px) saturate(140%);
  -webkit-backdrop-filter: blur(22px) saturate(140%);
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transition: opacity 200ms ease, visibility 0s linear 200ms;
}
.overlay.open {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transition: opacity 200ms ease, visibility 0s linear 0s;
}
.card {
  width: min(400px, 100%);
  padding: 22px;
  border-radius: 18px;
  background: rgba(18, 22, 32, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 24px 60px rgba(0, 0, 0, 0.6);
}
.card-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  padding: 4px 9px;
  border-radius: 999px;
  background: rgba(122, 162, 255, 0.14);
  border: 1px solid rgba(122, 162, 255, 0.3);
  color: #b5ccff;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
}
.card h2 { margin: 0 0 6px; font-size: 17px; font-weight: 600; color: #fff; letter-spacing: -0.01em; }
.card p { margin: 0 0 15px; color: #a7aec0; font-size: 13px; line-height: 1.5; }
.card .auth-err { margin: -6px 0 12px; color: #ff8a80; font-size: 12px; }
.card a { color: #7aa2ff; }
.card form { display: flex; gap: 8px; }
.card input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font: inherit;
  outline: none;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.card input:focus {
  border-color: rgba(122, 162, 255, 0.7);
  background: rgba(0, 0, 0, 0.45);
}
.card button.primary {
  border: 0;
  padding: 10px 16px;
  border-radius: 10px;
  background: #7aa2ff;
  color: #090b10;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  transition: filter 0.14s ease, transform 0.1s ease;
}
.card button.primary:hover { filter: brightness(1.08); }
.card button.primary:active { transform: scale(0.96); }
`;

const PROFILES: Record<number, string> = {
  0x42: "Baseline",
  0x4d: "Main",
  0x58: "Extended",
  0x64: "High",
};

function describeCodec(codec?: string | null): string {
  const m = /^avc1\.([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(codec ?? "");
  if (!m) return codec || "–";
  const profile = parseInt(m[1]!, 16);
  const flags = parseInt(m[2]!, 16);
  const level = parseInt(m[3]!, 16);
  let name = PROFILES[profile] || `profile ${profile}`;
  if (profile === 0x42 && (flags & 0x40)) name = "Constrained Baseline";
  return `${codec} <span class="dim">(H.264 ${name}, L${(level / 10).toFixed(1)})</span>`;
}

function formatDuration(seconds: number): string {
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  return h
    ? `${h}h${String(m).padStart(2, "0")}m`
    : m
      ? `${m}m${String(s).padStart(2, "0")}s`
      : `${s}s`;
}

function formatBytes(n: number): string {
  return n > 1e9
    ? `${(n / 1e9).toFixed(2)} GB`
    : n > 1e6
      ? `${(n / 1e6).toFixed(1)} MB`
      : `${Math.round(n / 1e3)} KB`;
}

function sparkBars(svg: SVGSVGElement, values: number[], color: string, floor: number): void {
  const max = Math.max(floor, ...values);
  const width = 108 / 60;
  svg.innerHTML = values
    .map((v, i) => {
      const h = Math.max(0.5, (v / max) * 12);
      const x = 108 - (values.length - i) * width;
      return `<rect x="${x.toFixed(1)}" y="${(12 - h).toFixed(1)}" width="${(width - 0.35).toFixed(1)}" height="${h.toFixed(1)}" fill="${color}"/>`;
    })
    .join("");
}

const BaseHTMLElement = (
  typeof globalThis !== "undefined" && "HTMLElement" in globalThis
    ? globalThis.HTMLElement
    : class {}
) as typeof HTMLElement;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface WindowWithViewport {
  viewport?: { segments?: ViewportSegment[] };
  keyboard?: { lock(): Promise<void> };
}

export class ProsceniumRemoteElement extends BaseHTMLElement {
  static readonly observedAttributes = [
    "src",
    "token",
    "output",
    "quality",
    "touch-mode",
    "fit",
    "toolbar",
    "autoconnect",
    "name",
    "color",
    "app-name",
  ];

  private client!: ProsceniumRemote;
  private input!: PointerInputController;
  private mods!: ModifierDeck;
  private imeBridge!: ImeTextBridge;

  private rootEl!: HTMLDivElement;
  private viewportEl!: HTMLDivElement;
  private stageEl!: HTMLDivElement;
  private canvasEl!: HTMLCanvasElement;
  private cursorEl!: HTMLDivElement;
  private touchRingEl!: HTMLDivElement;
  private peerCursorsEl!: HTMLDivElement;
  private peersChipEl!: HTMLButtonElement;
  private sizeOwnerSelectEl!: HTMLSelectElement;
  private peerNodes = new Map<
    number,
    { el: HTMLDivElement; path: SVGPathElement; tag: HTMLSpanElement; color: string; name: string }
  >();
  private peersState: { selfId: number; peers: RemotePeerState[] } = { selfId: 0, peers: [] };
  private touchRingTimer: ReturnType<typeof setTimeout> | null = null;
  private nativeTouchDragging = false;
  private barEl!: HTMLDivElement;
  private dotEl!: HTMLSpanElement;
  private statusEl!: HTMLSpanElement;
  private hudTabEl!: HTMLDivElement;
  private menuEl!: HTMLDivElement;
  private menuDotEl!: HTMLSpanElement;
  private menuStatusEl!: HTMLSpanElement;
  private foldDeckEl!: HTMLDivElement;
  private foldPadEl!: HTMLDivElement;
  private kbdStripEl!: HTMLDivElement;
  private composeEl!: HTMLDivElement;
  private composeInputEl!: HTMLInputElement;
  private imeEl!: HTMLTextAreaElement;
  private statsEl!: HTMLDivElement;
  private overlayEl!: HTMLDivElement;
  private outputSelectEl!: HTMLSelectElement;
  private edgeGlowEl!: HTMLDivElement;
  private retryChipEl!: HTMLButtonElement;
  private toastEl!: HTMLDivElement;
  private zoomChipEl!: HTMLButtonElement;
  private safeProbeEl!: HTMLDivElement;

  private quality: QualityPreset = "auto";
  private fit: FitMode = "match";
  private kbdMode: KeyboardMode = "direct";
  private composeOpen = false;
  private barCollapsed = false;
  private toolbarMode: "auto" | "always" | "hidden" = "auto";
  private hudAnchor: HudAnchor = { ...DEFAULT_HUD_ANCHOR };
  private hudRect = { left: 10, top: 10 };
  private isDraggingHud = false;
  private suppressBarClickUntil = 0;
  private suppressTabClickUntil = 0;
  private suppressStripClick = false;
  private lastSyncedClip = "";
  private streamSize = { width: 0, height: 0 };
  private logicalSize = { width: 0, height: 0 };
  private zoomState = { scale: 1, panX: 0, panY: 0 };
  private postureState: PostureState = { posture: "desktop", segments: [], compact: false };
  private softKeyboardOpen = false;
  private wasSoftKeyboardOpen = false;
  private keyboardRequested = false;
  private lastKeyboardCssHeight = 0;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private authAttempted = false;
  private linkHealth: "good" | "warn" | "poor" = "good";
  private resizeObserver: ResizeObserver | null = null;
  private barResizeObserver: ResizeObserver | null = null;
  private dragCleanup: (() => void) | null = null;
  private kbdRepeatCleanup: (() => void) | null = null;
  private gestureCleanup: (() => void) | null = null;
  private installPrompt: BeforeInstallPromptEvent | null = null;
  private prefsLoaded = false;
  private rendered = false;
  private swipeWheel = false;
  private smartKbd = true;
  private remoteCursor = "default";
  private remoteInputKind: RemoteInputKind = "none";
  private pendingTouchFocus = false;
  private sessionState: RemoteSessionState = {
    viewers: 1,
    activeViewers: 1,
    sizeLocked: false,
    sizeOwnerId: 0,
    isController: true,
  };

  private connState: ConnectionState = "idle";
  private connAttempt = 0;
  private connRetryInMs: number | undefined = undefined;
  private retryDeadlineAt = 0;
  private hasRenderedFrame = false;
  private frameReadyThisConnection = false;
  private warmSession = false;
  private celebratingConnected = false;
  private celebrateTimer: ReturnType<typeof setTimeout> | null = null;
  private retryCountdownTimer: ReturnType<typeof setInterval> | null = null;

  get remote(): ProsceniumRemote {
    return this.client;
  }

  connectedCallback(): void {
    if (!this.rendered) {
      this.renderShadow();
      this.rendered = true;
    }
    this.syncAttributes();
    this.attachObservers();
    if (this.getAttribute("autoconnect") !== "false") {
      this.client.connect();
    } else {
      this.updateConnectionUI();
    }
  }

  disconnectedCallback(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.barResizeObserver?.disconnect();
    this.barResizeObserver = null;
    this.clearConnectionTimers();
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.dragCleanup?.();
    this.dragCleanup = null;
    this.kbdRepeatCleanup?.();
    this.kbdRepeatCleanup = null;
    this.gestureCleanup?.();
    this.gestureCleanup = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.visualViewport?.removeEventListener("resize", this.onVisualViewportResize);
      window.visualViewport?.removeEventListener("scroll", this.onVisualViewportScroll);
      window.removeEventListener("keydown", this.onWindowKeyDown, { capture: true });
      window.removeEventListener("keyup", this.onWindowKeyUp);
      window.removeEventListener("blur", this.onWindowBlur);
      window.removeEventListener("focus", this.onWindowFocus);
      window.removeEventListener("beforeinstallprompt", this.onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", this.onAppInstalled);
    }
    this.client?.destroy();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (!this.rendered) return;
    if (name === "src" || name === "token" || name === "output") {
      this.client.configureSource({
        src: this.getAttribute("src") ?? "",
        token: this.getAttribute("token") ?? "",
        output: this.getAttribute("output") ?? "",
      });
    } else if (name === "quality") {
      this.quality = (value as QualityPreset) || "auto";
      this.syncViewport(true);
      this.updateControlsUI();
    } else if (name === "touch-mode") {
      const m: TouchMode = value === "direct" ? "direct" : "trackpad";
      this.input.setMode(m);
      this.updateControlsUI();
      this.syncViewerState();
    } else if (name === "fit") {
      this.fit = (value as FitMode) || "match";
      this.input.setLocalZoomActive(this.fit === "zoom");
      if (this.fit !== "zoom") this.zoomState = { scale: 1, panX: 0, panY: 0 };
      this.layoutStream();
      this.syncViewport(true);
      this.updateControlsUI();
    } else if (name === "toolbar") {
      this.toolbarMode = (value as "auto" | "always" | "hidden") || "auto";
      this.applyHudVisibility();
    } else if (name === "name" || name === "color") {
      this.syncPresence();
    } else if (name === "app-name") {
      this.nameCard();
    }
  }

  private renderShadow(): void {
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>${STYLES}</style>
      <div class="root">
        <div class="viewport">
          <div class="stage">
            <canvas tabindex="0"></canvas>
            <div class="cursor">
              <svg viewBox="0 0 24 24" width="22" height="22">
                <path d="M4 2l14 10-6.2 1.2L15 20l-2.8 1.2L9 14.3 4 18V2z"
                      fill="#fff" stroke="#0b0c10" stroke-width="1.8" stroke-linejoin="round"/>
              </svg>
            </div>
            <div class="touch-ring"></div>
            <div class="peer-cursors" aria-hidden="true"></div>
          </div>
          <div class="edge-glow" data-phase="idle" data-tone="none" aria-hidden="true">
            <div class="edge-tone tone-cool">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
            <div class="edge-tone tone-warm">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
            <div class="edge-tone tone-emerald">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
          </div>
          <div class="bar">
            <span class="bar-grip" title="Drag pill to any edge">
              <svg viewBox="0 0 10 16" width="10" height="14" fill="currentColor">
                <circle cx="3" cy="3.5" r="1.1"/><circle cx="7" cy="3.5" r="1.1"/>
                <circle cx="3" cy="8" r="1.1"/><circle cx="7" cy="8" r="1.1"/>
                <circle cx="3" cy="12.5" r="1.1"/><circle cx="7" cy="12.5" r="1.1"/>
              </svg>
            </span>
            <button class="status-hit" data-act="collapse" title="Expand / Collapse status">
              <span class="dot"></span>
              <span class="status">Connecting…</span>
            </button>
            <button class="peers-chip hidden" data-act="menu" title="Multiplayer viewers · click to lock viewport size to a guest"></button>
            <button class="retry-chip hidden" data-act="retry" title="Reconnect now">Retry</button>
            <button class="icon-btn" data-act="kbd" data-hide-collapsed title="Toggle Keyboard / IME">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <rect x="1.5" y="3.5" width="13" height="9" rx="1.6"/>
                <path d="M4 6.5h1M7.5 6.5h1M11 6.5h1M4 9.5h8"/>
              </svg>
            </button>
            <button class="icon-btn" data-act="menu" title="Stream & Input Settings">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>
                <circle cx="6" cy="4.5" r="1.4" fill="#12151d"/>
                <circle cx="10.5" cy="8" r="1.4" fill="#12151d"/>
                <circle cx="5.5" cy="11.5" r="1.4" fill="#12151d"/>
              </svg>
            </button>
            <button class="icon-btn" data-act="hide" title="Hide HUD (Ctrl+Alt+Shift+H)">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <path d="M3 8h10M10.5 5.5L13 8l-2.5 2.5"/>
              </svg>
            </button>
          </div>
          <div class="hud-tab" data-edge="bottom" title="Show HUD">
            <span class="hud-tab-pill"></span>
          </div>
          <div class="toast" role="status" aria-live="polite"></div>
          <button class="zoom-chip" data-act="reset-zoom" title="Reset zoom to 100%">1.0× · Reset</button>
          <div class="safe-probe" aria-hidden="true"></div>
          <div class="menu">
            <div class="menu-head">
              <div class="menu-title">
                <span class="dot menu-dot"></span>
                <span class="menu-status">Connecting…</span>
              </div>
              <div class="menu-head-btns">
                <button class="menu-mini-btn" data-act="hide" title="Hide HUD (Ctrl+Alt+Shift+H)">Hide</button>
                <button class="menu-mini-btn" data-act="close-menu" title="Close">✕</button>
              </div>
            </div>
            <div class="menu-sec">
              <div class="menu-row">
                <div class="menu-label">Viewport</div>
                <div class="seg" data-group="fit">
                  <button data-val="match" aria-selected="true">Match</button>
                  <button data-val="contain" aria-selected="false">Fit</button>
                  <button data-val="zoom" aria-selected="false">Zoom</button>
                </div>
              </div>
              <div class="menu-row">
                <div class="menu-label">Quality</div>
                <div class="seg" data-group="quality">
                  <button data-val="auto" aria-selected="true">Auto</button>
                  <button data-val="crisp" aria-selected="false">Crisp</button>
                  <button data-val="balanced" aria-selected="false">Bal</button>
                  <button data-val="cellular" aria-selected="false">Low</button>
                </div>
              </div>
              <div class="menu-row" data-row="outputs">
                <div class="menu-label">Output</div>
                <select class="field" data-field="output"></select>
              </div>
              <div class="menu-row" data-row="size-owner">
                <div class="menu-label">Size Lock</div>
                <select class="field" data-field="size-owner" title="Lock viewport size to one guest so it stops resizing back and forth"></select>
              </div>
            </div>
            <div class="menu-sec">
              <div class="menu-row">
                <div class="menu-label">Touch</div>
                <div class="seg" data-group="touch">
                  <button data-val="direct" aria-selected="true">Direct</button>
                  <button data-val="trackpad" aria-selected="false">Trackpad</button>
                </div>
              </div>
              <div class="menu-row">
                <div class="menu-label">Keyboard</div>
                <div class="seg" data-group="kbd-mode">
                  <button data-val="direct" aria-selected="true">Direct</button>
                  <button data-val="ime" aria-selected="false">IME</button>
                </div>
              </div>
              <div class="menu-actions">
                <button class="pill-btn" data-act="paste">Send Clipboard</button>
                <button class="pill-btn" data-act="lock-size" title="Keep output size fixed across viewers">Lock Size</button>
                <button class="pill-btn" data-act="smart-kbd">Smart Tap Kbd</button>
                <button class="pill-btn" data-act="swipe-wheel">3-Finger Wheel</button>
                <button class="pill-btn" data-act="stats">Stats</button>
                <button class="pill-btn" data-act="full">Fullscreen</button>
                <button class="pill-btn" data-act="install" style="display:none">Install App</button>
              </div>
            </div>
            <div class="menu-hint">Drag pill to any edge · Ctrl+Alt+Shift+H hides</div>
          </div>
          <div class="stats">
            <button class="close" title="Close">✕</button>
            <div class="row"><b>Session</b><span data-s="session">–</span></div>
            <div class="row"><b>Encoder</b><span data-s="encoder">–</span></div>
            <div class="row"><b>Codec</b><span data-s="codec">–</span></div>
            <div class="row"><b>Stream / View</b><span data-s="size">–</span></div>
            <div class="row"><b>Frames</b><span data-s="frames">–</span></div>
            <div class="row"><b>Frame rate</b><span><span class="value" data-s="fps">–</span><svg class="graph" data-g="fps" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Frame gap</b><span data-s="interval">–</span></div>
            <div class="row"><b>Bit rate</b><span><span class="value" data-s="rate">–</span><svg class="graph" data-g="rate" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Latency</b><span><span class="value" data-s="latency">–</span><svg class="graph" data-g="latency" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Enc / Net / Dec</b><span data-s="split">–</span></div>
            <div class="row"><b>Round trip</b><span data-s="rtt">–</span></div>
          </div>
          <div class="overlay"></div>
        </div>
        <div class="fold-deck">
          <div class="fold-pad">Precision Trackpad · 1-finger move/tap · 2-finger scroll/right-click</div>
          <div class="fold-buttons">
            <button data-btn="0">Left Click</button>
            <button data-btn="1">Middle</button>
            <button data-btn="2">Right Click</button>
          </div>
        </div>
        <div class="kbd-strip">
          <div class="kbd-compose">
            <input class="kbd-compose-input" type="text" placeholder="Type or dictate prompt…" enterkeyhint="send" autocomplete="off" />
            <button class="kbd-compose-send" data-act="kbd-compose-send">Send ↵</button>
          </div>
          <div class="kbd-strip-row">
            <div class="kbd-strip-keys">
              <button data-act="kbd-compose" title="Toggle Prompt Compose Bar">Prompt</button>
              <span class="kbd-sep"></span>
              <button data-k="Escape">Esc</button>
              <button data-k="Tab">Tab</button>
              <button data-k="Backspace" data-repeat="true">⌫</button>
              <button data-k="Enter">↵</button>
              <span class="kbd-sep"></span>
              <button data-mod="ctrl" data-latch="off">Ctrl</button>
              <button data-mod="alt" data-latch="off">Alt</button>
              <button data-mod="super" data-latch="off">Super</button>
              <button data-mod="shift" data-latch="off">Shift</button>
              <span class="kbd-sep"></span>
              <button data-combo="ControlLeft+KeyC">^C</button>
              <button data-combo="ControlLeft+KeyD">^D</button>
              <button data-combo="ControlLeft+KeyL">^L</button>
              <button data-combo="ControlLeft+KeyK">^K</button>
              <span class="kbd-sep"></span>
              <button data-k="ArrowLeft" data-repeat="true">←</button>
              <button data-k="ArrowDown" data-repeat="true">↓</button>
              <button data-k="ArrowUp" data-repeat="true">↑</button>
              <button data-k="ArrowRight" data-repeat="true">→</button>
              <span class="kbd-sep"></span>
              <button data-k="Home">Home</button>
              <button data-k="End">End</button>
              <button data-k="PageUp">PgUp</button>
              <button data-k="PageDown">PgDn</button>
              <button data-k="Delete" data-repeat="true">Del</button>
              <span class="kbd-sep"></span>
              <button data-act="kbd-paste">Paste</button>
            </div>
            <button class="kbd-done" data-act="kbd-done">Done</button>
          </div>
        </div>
        <textarea class="kbd-ime" inputmode="text" enterkeyhint="enter" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
      </div>
    `;

    this.rootEl = shadow.querySelector(".root")!;
    this.viewportEl = shadow.querySelector(".viewport")!;
    this.stageEl = shadow.querySelector(".stage")!;
    this.canvasEl = shadow.querySelector("canvas")!;
    this.cursorEl = shadow.querySelector(".cursor")!;
    this.touchRingEl = shadow.querySelector(".touch-ring")!;
    this.peerCursorsEl = shadow.querySelector(".peer-cursors")!;
    this.peersChipEl = shadow.querySelector(".peers-chip")!;
    this.barEl = shadow.querySelector(".bar")!;
    this.dotEl = shadow.querySelector(".dot")!;
    this.statusEl = shadow.querySelector(".status")!;
    this.hudTabEl = shadow.querySelector(".hud-tab")!;
    this.menuEl = shadow.querySelector(".menu")!;
    this.menuDotEl = shadow.querySelector(".menu-dot")!;
    this.menuStatusEl = shadow.querySelector(".menu-status")!;
    this.foldDeckEl = shadow.querySelector(".fold-deck")!;
    this.foldPadEl = shadow.querySelector(".fold-pad")!;
    this.kbdStripEl = shadow.querySelector(".kbd-strip")!;
    this.composeEl = shadow.querySelector(".kbd-compose")!;
    this.composeInputEl = shadow.querySelector(".kbd-compose-input")!;
    this.imeEl = shadow.querySelector(".kbd-ime")!;
    this.statsEl = shadow.querySelector(".stats")!;
    this.overlayEl = shadow.querySelector(".overlay")!;
    this.outputSelectEl = shadow.querySelector('select[data-field="output"]')!;
    this.sizeOwnerSelectEl = shadow.querySelector('select[data-field="size-owner"]')!;
    this.edgeGlowEl = shadow.querySelector(".edge-glow")!;
    this.retryChipEl = shadow.querySelector(".retry-chip")!;
    this.toastEl = shadow.querySelector(".toast")!;
    this.zoomChipEl = shadow.querySelector(".zoom-chip")!;
    this.safeProbeEl = shadow.querySelector(".safe-probe")!;

    this.client = new ProsceniumRemote({ canvas: this.canvasEl });
    this.mods = new ModifierDeck(
      (pressed, code) => this.client.sendKey(pressed, code),
      (states) => this.syncModifierButtons(states),
    );
    this.imeBridge = new ImeTextBridge({
      sendText: (text) => this.client.sendText(text),
      sendKey: (pressed, code) => this.client.sendKey(pressed, code),
      sendShortcut: (codes) => this.client.sendShortcut(codes),
      hasNonShiftModifier: () => this.mods.hasNonShiftActive(),
      isShiftModifierActive: () => this.mods.isShiftActive(),
      isModifierActive: (mod) => this.mods.isActive(mod),
      consumeOneshot: () => this.mods.consumeOneshot(),
    });
    this.input = new PointerInputController({
      transport: {
        sendMotion: this.client.sendMotion,
        sendButton: this.client.sendButton,
        sendScroll: this.client.sendScroll,
        sendTouch: this.client.sendTouch,
        sendKey: this.client.sendKey,
        sendSwipe: this.client.sendSwipe,
        sendPinch: this.client.sendPinch,
        sendRelease: this.client.sendRelease,
        onVirtualCursor: (x, y, active) => this.drawVirtualCursor(x, y, active),
        onHaptic: (kind) => {
          try {
            navigator.vibrate?.(kind === "longpress" ? 18 : 8);
          } catch {}
          if (this.input.getMode() === "trackpad") {
            this.cursorEl.classList.add("clicked");
            setTimeout(() => this.cursorEl.classList.remove("clicked"), 110);
          }
        },
        onTouchFeedback: (kind, x, y) => this.drawTouchFeedback(kind, x, y),
        onLocalZoom: (ratio, panDx, panDy) => {
          this.zoomState.scale = Math.min(4, Math.max(1, this.zoomState.scale * ratio));
          if (this.zoomState.scale <= 1.01) {
            this.zoomState = { scale: 1, panX: 0, panY: 0 };
          } else {
            this.zoomState.panX += panDx;
            this.zoomState.panY += panDy;
          }
          this.layoutStream();
        },
        onThreeFingerTap: () => {
          const next = !(this.keyboardRequested || this.softKeyboardOpen);
          this.pendingTouchFocus = next;
          this.toggleSoftKeyboard(next);
        },
        onTouchTap: (_x, _y, info) => {
          if (
            shouldAutoOpenKeyboardOnTap({
              enabled: this.smartKbd,
              keyboardAlreadyOpen: this.keyboardRequested || this.softKeyboardOpen,
              inputKind: this.remoteInputKind,
              cursor: this.remoteCursor,
              tapCount: info.tapCount,
            })
          ) {
            this.pendingTouchFocus = true;
            this.toggleSoftKeyboard(true);
          }
        },
      },
      getRect: () => this.canvasEl.getBoundingClientRect(),
      getStreamSize: () => this.streamSize,
      getLogicalSize: () => this.logicalSize,
      mode: "direct",
    });

    this.wireCanvasEvents();
    this.wireFoldDeck();
    this.wireMenuAndBar();
    this.wireKeyboardAndIME();
    this.wireClientEvents();
  }

  private syncAttributes(): void {
    if (!this.prefsLoaded) {
      this.prefsLoaded = true;
      const prefs = loadRemotePrefs();
      if (prefs.quality) this.quality = prefs.quality;
      if (prefs.fit) this.fit = prefs.fit;
      if (prefs.touchMode) this.input.setMode(prefs.touchMode);
      if (typeof prefs.swipeWheel === "boolean") {
        this.swipeWheel = prefs.swipeWheel;
        this.input.setSwipeWheelMode(this.swipeWheel);
      }
      if (prefs.kbdMode) this.kbdMode = prefs.kbdMode;
      if (typeof prefs.smartKbd === "boolean") this.smartKbd = prefs.smartKbd;
      if (prefs.hud) this.hudAnchor = { ...prefs.hud };
    }

    const q = this.getAttribute("quality") as QualityPreset | null;
    if (q) this.quality = q;
    const fit = this.getAttribute("fit") as FitMode | null;
    if (fit) this.fit = fit;
    const tm = this.getAttribute("touch-mode");
    if (tm === "trackpad" || tm === "direct") {
      this.input.setMode(tm);
    }
    this.input.setLocalZoomActive(this.fit === "zoom");
    this.client.configureSource({
      src: this.getAttribute("src") ?? "",
      token: this.getAttribute("token") ?? "",
      output: this.getAttribute("output") ?? "",
    });
    this.toolbarMode = (this.getAttribute("toolbar") as "auto" | "always" | "hidden") || "auto";
    this.applyHudVisibility();
    this.updateControlsUI();
    this.positionHud();
  }

  private savePrefs(): void {
    saveRemotePrefs({
      quality: this.quality,
      fit: this.fit,
      touchMode: this.input.getMode(),
      swipeWheel: this.swipeWheel,
      kbdMode: this.kbdMode,
      smartKbd: this.smartKbd,
      hud: this.hudAnchor,
    });
  }

  private attachObservers(): void {
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.onContainerResize());
      this.resizeObserver.observe(this);
      this.barResizeObserver = new ResizeObserver(() => {
        if (!this.isDraggingHud) {
          this.positionHud();
          this.positionMenu();
        }
      });
      this.barResizeObserver.observe(this.barEl);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.visualViewport?.addEventListener("resize", this.onVisualViewportResize);
      window.visualViewport?.addEventListener("scroll", this.onVisualViewportScroll);
      window.addEventListener("keydown", this.onWindowKeyDown, { capture: true });
      window.addEventListener("keyup", this.onWindowKeyUp);
      window.addEventListener("blur", this.onWindowBlur);
      window.addEventListener("focus", this.onWindowFocus);
      window.addEventListener("beforeinstallprompt", this.onBeforeInstallPrompt);
      window.addEventListener("appinstalled", this.onAppInstalled);
    }
    this.onContainerResize();
    this.showBar();
  }

  private isCoarsePointer(): boolean {
    return typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  }

  private onContainerResize(): void {
    const rect = this.getBoundingClientRect();
    const coarse = this.isCoarsePointer();
    const segments = (window as unknown as WindowWithViewport).viewport?.segments;
    const detected = detectPosture({
      width: rect.width || window.innerWidth,
      height: rect.height || window.innerHeight,
      dpr: window.devicePixelRatio || 1,
      coarsePointer: coarse,
      segments,
    });
    this.postureState = resolveEffectivePosture(detected, "auto");

    const isMobile = coarse || this.postureState.posture !== "desktop";
    this.rootEl.classList.toggle("mobile", isMobile);
    this.rootEl.classList.toggle("compact", this.postureState.compact);
    this.rootEl.classList.toggle("fold-tabletop", this.postureState.posture === "fold-tabletop");
    if (isMobile && !this.barCollapsed) {
      this.barCollapsed = true;
      this.barEl.classList.add("collapsed");
      this.updateControlsUI();
    }

    if (this.postureState.posture === "fold-tabletop" && this.postureState.foldSplitY) {
      const topH = Math.max(180, this.postureState.foldSplitY - rect.top);
      this.foldDeckEl.style.height = `${Math.max(150, (rect.height || window.innerHeight) - topH)}px`;
    } else {
      this.foldDeckEl.style.height = "";
    }

    this.layoutStream();
    this.positionHud();
    this.positionMenu();
    this.syncViewport(false);
    this.syncViewerState();
  }

  private onVisualViewportResize = (): void => {
    this.updateVisualViewport(true);
  };

  private onVisualViewportScroll = (): void => {
    this.updateVisualViewport(false);
  };

  private updateVisualViewport(isResize: boolean): void {
    const vv = window.visualViewport;
    if (!vv) {
      this.syncViewerState();
      return;
    }
    const layout = computeSoftKeyboardLayout({
      innerHeight: window.innerHeight,
      vvHeight: vv.height,
      vvOffsetTop: vv.offsetTop,
      wasSoftKeyboardOpen: this.wasSoftKeyboardOpen,
      keyboardRequested: this.keyboardRequested,
      isResize,
    });
    this.wasSoftKeyboardOpen = layout.softKeyboardOpen;
    this.softKeyboardOpen = layout.softKeyboardOpen;
    if (layout.dismissedByUser) {
      this.keyboardRequested = false;
      this.composeOpen = false;
      this.composeEl.classList.remove("open");
      this.imeEl.blur();
      this.composeInputEl.blur();
      this.mods.clearAll();
      this.updateControlsUI();
    }
    const stripOpen = this.keyboardRequested || this.softKeyboardOpen;
    this.kbdStripEl.classList.toggle("open", stripOpen);
    if (stripOpen) {
      this.kbdStripEl.style.bottom = `${layout.stripBottom}px`;
      const stripH = this.kbdStripEl.offsetHeight || 46;
      const availH = Math.max(180, Math.floor(vv.height - stripH));
      this.rootEl.style.height = `${availH}px`;
      this.lastKeyboardCssHeight = Math.max(0, Math.round(window.innerHeight - availH));
    } else {
      this.rootEl.style.height = "";
      this.kbdStripEl.style.height = "";
      this.kbdStripEl.style.bottom = "0px";
      this.lastKeyboardCssHeight = 0;
    }
    this.layoutStream();
    this.positionHud();
    this.positionMenu();
    this.syncViewport(true);
    this.syncViewerState();
  }

  private syncViewport(immediate: boolean): void {
    const vrect = this.viewportEl.getBoundingClientRect();
    if (!vrect.width || !vrect.height) return;
    this.client.setViewport({
      width: vrect.width,
      height: vrect.height,
      dpr: window.devicePixelRatio || 1,
      quality: this.quality,
      fit: this.fit,
      posture: this.postureState.posture,
      immediate,
    });
  }

  private syncViewerState(): void {
    const vr = this.viewportEl.getBoundingClientRect();
    const vpH = vr.height || this.clientHeight || 0;
    const canvasH = this.stageEl.clientHeight || 0;
    const logicalH = this.logicalSize.height || this.streamSize.height || 0;
    const keyboardOpen = this.softKeyboardOpen || this.keyboardRequested;
    const keyboardHeight = keyboardOpen ? this.lastKeyboardCssHeight : 0;
    let foldSplitY = 0;
    if (
      this.postureState.posture === "fold-tabletop" &&
      this.postureState.foldSplitY &&
      canvasH > 0 &&
      logicalH > 0
    ) {
      const canvasTop = Math.max(0, (vpH - canvasH) / 2);
      const localSplit = this.postureState.foldSplitY - vr.top - canvasTop;
      foldSplitY = Math.max(0, Math.min(logicalH, Math.round((localSplit * logicalH) / canvasH)));
    }
    this.client.setViewerState({
      posture: this.postureState.posture,
      touchMode: this.input.getMode(),
      compact: this.postureState.compact,
      keyboardOpen,
      keyboardHeight,
      foldSplitY,
    });
  }

  private layoutStream(): void {
    if (!this.streamSize.width || !this.streamSize.height) return;
    const vr = this.viewportEl.getBoundingClientRect();
    const vw = vr.width || this.clientWidth || 1;
    const vh = vr.height || this.clientHeight || 1;
    const scale = Math.min(vw / this.streamSize.width, vh / this.streamSize.height);
    const cssW = Math.floor(this.streamSize.width * scale);
    const cssH = Math.floor(this.streamSize.height * scale);
    this.canvasEl.style.width = `${cssW}px`;
    this.canvasEl.style.height = `${cssH}px`;
    this.stageEl.style.width = `${cssW}px`;
    this.stageEl.style.height = `${cssH}px`;
    const isZoomed = this.fit === "zoom" && this.zoomState.scale > 1.02;
    this.viewportEl.classList.toggle("zoom-active", isZoomed);
    if (isZoomed) {
      this.stageEl.style.transform = `translate3d(${this.zoomState.panX}px, ${this.zoomState.panY}px, 0) scale(${this.zoomState.scale})`;
      this.zoomChipEl.textContent = `${this.zoomState.scale.toFixed(1)}× · Reset`;
      this.zoomChipEl.classList.add("shown");
    } else {
      this.stageEl.style.transform = "";
      this.zoomChipEl.classList.remove("shown");
    }
    const pos = this.input.getVirtualCursor();
    this.drawVirtualCursor(pos.x, pos.y, this.input.getMode() === "trackpad");
    this.renderPeers();
  }

  private syncPresence(): void {
    const name = this.getAttribute("name")?.trim();
    const color = this.getAttribute("color")?.trim();
    if (name || color) {
      this.client.setPresence({
        ...(name ? { name } : {}),
        ...(color ? { color } : {}),
      });
    }
  }

  private renderPeers(): void {
    const { selfId, peers } = this.peersState;
    const w = this.stageEl?.clientWidth || 1;
    const h = this.stageEl?.clientHeight || 1;
    const liveIds = new Set<number>();

    for (const p of peers) {
      if (p.id === selfId || !p.hasCursor) continue;
      liveIds.add(p.id);
      let entry = this.peerNodes.get(p.id);
      if (!entry) {
        const el = document.createElement("div");
        el.className = "peer-cursor";
        el.innerHTML =
          `<div class="peer-ripple"></div>` +
          `<svg viewBox="0 0 24 24" width="22" height="22">` +
          `<path d="M4 2l14 10-6.2 1.2L15 20l-2.8 1.2L9 14.3 4 18V2z" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>` +
          `</svg>` +
          `<span class="peer-tag"></span>`;
        this.peerCursorsEl.appendChild(el);
        entry = {
          el,
          path: el.querySelector("path")!,
          tag: el.querySelector(".peer-tag")!,
          color: "",
          name: "",
        };
        this.peerNodes.set(p.id, entry);
      }
      const col = p.color || "#0ea5e9";
      if (entry.color !== col) {
        entry.color = col;
        entry.el.style.setProperty("--peer-col", col);
        entry.path.setAttribute("fill", col);
      }
      if (entry.name !== p.name) {
        entry.name = p.name;
        entry.tag.textContent = p.name;
      }
      entry.el.classList.toggle("pressing", p.pressing);
      entry.el.style.transform = `translate3d(${(p.x * w).toFixed(1)}px, ${(p.y * h).toFixed(1)}px, 0)`;
    }

    for (const [id, entry] of this.peerNodes) {
      if (!liveIds.has(id)) {
        entry.el.remove();
        this.peerNodes.delete(id);
      }
    }

    const ownerId = this.sessionState.sizeOwnerId || 0;
    const ownerPeer = ownerId ? peers.find((p) => p.id === ownerId) : undefined;
    if (peers.length > 1 || ownerId > 0 || this.sessionState.sizeLocked) {
      this.peersChipEl.classList.remove("hidden");
      const chipKey =
        `${peers.length}|${ownerId}|${this.sessionState.sizeLocked ? 1 : 0}|` +
        peers.slice(0, 4).map((p) => `${p.id}:${p.name}:${p.color}`).join(",");
      if (this.peersChipEl.dataset.chipKey !== chipKey) {
        this.peersChipEl.dataset.chipKey = chipKey;
        this.peersChipEl.textContent = "";
        if (peers.length > 0) {
          const avatars = document.createElement("span");
          avatars.className = "peers-avatars";
          for (const p of peers.slice(0, 4)) {
            const dot = document.createElement("span");
            dot.className = "peer-dot";
            dot.style.background = /^#[0-9a-fA-F]{3,8}$/.test(p.color) ? p.color : "#0ea5e9";
            dot.textContent = (p.name?.[0] || "G").toUpperCase();
            avatars.appendChild(dot);
          }
          this.peersChipEl.appendChild(avatars);
        }
        const lockSuffix = ownerPeer
          ? ` · 🔒 ${ownerPeer.name}`
          : this.sessionState.sizeLocked
            ? " · 🔒 Fixed"
            : "";
        const liveText = peers.length > 1 ? `${peers.length} LIVE` : "SIZE";
        const label = document.createElement("span");
        label.textContent = `${liveText}${lockSuffix}`;
        this.peersChipEl.appendChild(label);
      }
    } else {
      this.peersChipEl.classList.add("hidden");
    }
    this.updateSizeOwnerDropdown();
  }

  private updateSizeOwnerDropdown(): void {
    const sel = this.sizeOwnerSelectEl;
    if (!sel) return;
    const { selfId, peers } = this.peersState;
    const ownerId = this.sessionState.sizeOwnerId || 0;
    const desiredVal = this.sessionState.sizeLocked
      ? "freeze"
      : ownerId > 0
        ? `peer:${ownerId}`
        : "auto";

    const opts: Array<{ val: string; label: string }> = [
      { val: "auto", label: "Auto (follow active)" },
      { val: "freeze", label: "Freeze current size" },
    ];
    for (const p of peers) {
      const me = p.id === selfId ? " (You)" : "";
      opts.push({ val: `peer:${p.id}`, label: `Lock to ${p.name}${me}` });
    }

    const key = opts.map((o) => `${o.val}=${o.label}`).join("|");
    if (sel.dataset.optsKey !== key) {
      sel.dataset.optsKey = key;
      sel.innerHTML = "";
      for (const o of opts) {
        const opt = document.createElement("option");
        opt.value = o.val;
        opt.textContent = o.label;
        sel.appendChild(opt);
      }
    }
    if (sel.value !== desiredVal) {
      sel.value = desiredVal;
    }
  }

  private drawVirtualCursor(x: number, y: number, active: boolean): void {
    const show = active && this.client.getState() === "live";
    this.cursorEl.classList.toggle("shown", show);
    if (!show) return;
    const w = this.stageEl.clientWidth || 1;
    const h = this.stageEl.clientHeight || 1;
    this.cursorEl.style.left = `${(x * w).toFixed(1)}px`;
    this.cursorEl.style.top = `${(y * h).toFixed(1)}px`;
  }

  private drawTouchFeedback(
    kind: "tap" | "drag-start" | "drag-move" | "drag-end",
    x: number,
    y: number,
  ): void {
    const w = this.stageEl.clientWidth || 1;
    const h = this.stageEl.clientHeight || 1;
    this.touchRingEl.style.left = `${(x * w).toFixed(1)}px`;
    this.touchRingEl.style.top = `${(y * h).toFixed(1)}px`;
    if (kind === "drag-end") {
      this.touchRingEl.classList.remove("drag");
      return;
    }
    if (kind === "drag-start" || kind === "drag-move") {
      this.touchRingEl.classList.remove("tap");
      this.touchRingEl.classList.add("drag");
      return;
    }
    if (this.touchRingTimer !== null) {
      clearTimeout(this.touchRingTimer);
    }
    this.touchRingEl.classList.remove("drag", "tap");
    void this.touchRingEl.offsetWidth;
    this.touchRingEl.classList.add("tap");
    this.touchRingTimer = setTimeout(() => {
      this.touchRingEl.classList.remove("tap");
      this.touchRingTimer = null;
    }, 250);
  }

  private showToast(message: string, durationMs = 1650): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add("open");
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastEl.classList.remove("open");
    }, durationMs);
  }

  private scheduleHudDim(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    const shouldDim =
      this.connState === "live" &&
      this.frameReadyThisConnection &&
      !this.celebratingConnected &&
      this.barCollapsed &&
      !this.hudAnchor.hidden &&
      !this.isDraggingHud &&
      !this.menuEl.classList.contains("open");
    if (!shouldDim) {
      this.barEl.classList.remove("dimmed");
      return;
    }
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (
        this.connState === "live" &&
        this.barCollapsed &&
        !this.isDraggingHud &&
        !this.menuEl.classList.contains("open")
      ) {
        this.barEl.classList.add("dimmed");
      }
    }, 3400);
  }

  private showBar(): void {
    this.barEl.classList.remove("dimmed");
    this.applyHudVisibility();
    this.scheduleHudDim();
  }

  private applyHudVisibility(): void {
    if (this.toolbarMode === "hidden") {
      this.barEl.style.display = "none";
      this.hudTabEl.classList.remove("shown");
      this.menuEl.classList.remove("open");
      return;
    }
    this.barEl.style.display = "";
    const hidden = this.hudAnchor.hidden;
    this.barEl.classList.toggle("hidden", hidden);
    this.hudTabEl.classList.toggle("shown", hidden);
    if (hidden) {
      this.menuEl.classList.remove("open");
    }
    this.positionHud();
  }

  private setHudHidden(hidden: boolean): void {
    this.hudAnchor = { ...this.hudAnchor, hidden };
    this.applyHudVisibility();
    this.savePrefs();
    if (hidden) {
      this.showToast(
        this.isCoarsePointer()
          ? "HUD hidden · tap edge bar to restore"
          : "HUD hidden · Ctrl+Alt+Shift+H to restore",
        2200,
      );
    } else {
      this.showBar();
    }
    this.focusInputTarget();
  }

  private toggleHudHidden(): void {
    if (this.toolbarMode === "hidden") return;
    this.setHudHidden(!this.hudAnchor.hidden);
  }

  private getSafeInsets(): { top: number; right: number; bottom: number; left: number } {
    if (!this.safeProbeEl || typeof window === "undefined") {
      return { top: 0, right: 0, bottom: 0, left: 0 };
    }
    const r = this.safeProbeEl.getBoundingClientRect();
    const w = window.innerWidth || 0;
    const h = window.innerHeight || 0;
    if (w <= 0 || h <= 0) return { top: 0, right: 0, bottom: 0, left: 0 };
    return {
      top: Math.max(0, Math.round(r.top)),
      left: Math.max(0, Math.round(r.left)),
      right: Math.max(0, Math.round(w - r.right)),
      bottom: Math.max(0, Math.round(h - r.bottom)),
    };
  }

  private positionHud(): void {
    if (this.isDraggingHud) return;
    const vr = this.viewportEl.getBoundingClientRect();
    const vpW = vr.width || this.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 0);
    const vpH = vr.height || this.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 0);
    if (vpW <= 0 || vpH <= 0) return;

    const safe = this.getSafeInsets();
    const margin = Math.max(10, Math.min(28, Math.max(safe.top, safe.bottom, safe.left, safe.right) + 8));
    const barW = this.barEl.offsetWidth || 120;
    const barH = this.barEl.offsetHeight || 38;
    const pos = resolveHudRect(this.hudAnchor, barW, barH, vpW, vpH, margin);
    this.hudRect = pos;
    this.barEl.style.setProperty("--hud-x", `${pos.left}px`);
    this.barEl.style.setProperty("--hud-y", `${pos.top}px`);

    const edge = this.hudAnchor.edge;
    const ratio = Math.min(1, Math.max(0, this.hudAnchor.ratio));
    const vertical = edge === "left" || edge === "right";
    const tabW = vertical ? 22 : 56;
    const tabH = vertical ? 56 : 22;
    const tabMargin = 12;
    const tabX =
      edge === "left"
        ? safe.left
        : edge === "right"
          ? Math.max(0, vpW - tabW - safe.right)
          : Math.round(tabMargin + ratio * Math.max(0, vpW - tabW - 2 * tabMargin));
    const tabY =
      edge === "top"
        ? safe.top
        : edge === "bottom"
          ? Math.max(0, vpH - tabH - safe.bottom)
          : Math.round(tabMargin + ratio * Math.max(0, vpH - tabH - 2 * tabMargin));

    this.hudTabEl.dataset.edge = edge;
    this.hudTabEl.style.setProperty("--tab-x", `${tabX}px`);
    this.hudTabEl.style.setProperty("--tab-y", `${tabY}px`);
  }

  private positionMenu(): void {
    if (!this.menuEl.classList.contains("open")) return;
    const vr = this.viewportEl.getBoundingClientRect();
    const vpW = vr.width || this.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 0);
    const vpH = vr.height || this.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 0);
    if (vpW <= 0 || vpH <= 0) return;

    const barW = this.barEl.offsetWidth || 120;
    const barH = this.barEl.offsetHeight || 38;
    const menuW = this.menuEl.offsetWidth || 300;
    const menuH = this.menuEl.offsetHeight || 320;
    const placed = computeMenuPlacement(
      { left: this.hudRect.left, top: this.hudRect.top, width: barW, height: barH },
      menuW,
      menuH,
      vpW,
      vpH,
      8,
      10,
    );
    this.menuEl.style.setProperty("--menu-x", `${placed.left}px`);
    this.menuEl.style.setProperty("--menu-y", `${placed.top}px`);
  }

  private focusCanvas(): void {
    if (this.overlayEl.classList.contains("open")) return;
    try {
      this.canvasEl.focus({ preventScroll: true });
    } catch {
      this.canvasEl.focus();
    }
  }

  private resetImeBuffer(val = IME_SENTINEL): void {
    if (this.imeEl.value !== val) {
      this.imeEl.value = val;
    }
    try {
      const len = val.length;
      this.imeEl.setSelectionRange(len, len);
    } catch {}
  }

  private focusIme(): void {
    if (this.overlayEl.classList.contains("open")) return;
    this.resetImeBuffer(IME_SENTINEL);
    try {
      this.imeEl.focus({ preventScroll: true });
    } catch {
      this.imeEl.focus();
    }
    this.resetImeBuffer(IME_SENTINEL);
  }

  private focusInputTarget(allowSoftIme = false): void {
    if (this.overlayEl.classList.contains("open")) return;
    if (this.keyboardRequested || (!this.isCoarsePointer() && this.kbdMode === "ime") || allowSoftIme) {
      this.focusIme();
    } else {
      this.focusCanvas();
    }
  }

  private wireCanvasEvents(): void {
    this.canvasEl.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch") {
        this.focusInputTarget();
      }
      try {
        this.canvasEl.setPointerCapture(e.pointerId);
      } catch {}
      e.preventDefault();
      if (this.menuEl.classList.contains("open")) {
        this.menuEl.classList.remove("open");
        this.scheduleHudDim();
      }
      this.input.handlePointerDown({
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        now: e.timeStamp || performance.now(),
      });
    });
    this.canvasEl.addEventListener("pointermove", (e) => {
      this.input.handlePointerMove({
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        clientX: e.clientX,
        clientY: e.clientY,
        now: e.timeStamp || performance.now(),
      });
      if (e.pointerType === "touch" && this.nativeTouchDragging) {
        const pos = this.input.getVirtualCursor();
        this.drawTouchFeedback("drag-move", pos.x, pos.y);
      }
    });
    const up = (e: PointerEvent) => {
      e.preventDefault();
      this.input.handlePointerUp({
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        cancelled: e.type === "pointercancel",
        now: e.timeStamp || performance.now(),
      });
      if (e.pointerType === "touch" && this.nativeTouchDragging) {
        this.nativeTouchDragging = false;
        const pos = this.input.getVirtualCursor();
        this.drawTouchFeedback("drag-end", pos.x, pos.y);
      }
    };
    this.canvasEl.addEventListener("pointerup", up);
    this.canvasEl.addEventListener("pointercancel", up);
    // Reinforce IME focus inside touchend for iOS Safari / Android Chrome user-gesture rules.
    this.canvasEl.addEventListener(
      "touchend",
      () => {
        if (!this.pendingTouchFocus) return;
        this.pendingTouchFocus = false;
        if (this.keyboardRequested) {
          if (this.composeOpen) this.composeInputEl.focus({ preventScroll: true });
          else this.focusIme();
        }
      },
      { passive: true },
    );
    this.canvasEl.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvasEl.addEventListener("auxclick", (e) => e.preventDefault());
    this.canvasEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const we = e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
        this.input.handleWheel({
          deltaX: we.deltaX,
          deltaY: we.deltaY,
          deltaMode: we.deltaMode,
          ctrlKey: we.ctrlKey,
          wheelDeltaX: we.wheelDeltaX,
          wheelDeltaY: we.wheelDeltaY,
        });
      },
      { passive: false },
    );

    const doc = this.ownerDocument;
    let angle = 0;
    const onStart = (ev: Event) => {
      const ge = ev as Event & { scale?: number; rotation?: number };
      ev.preventDefault();
      angle = 0;
      this.input.handleSafariGesture("start", ge.scale ?? 1, ge.rotation ?? angle);
    };
    const onChange = (ev: Event) => {
      const ge = ev as Event & { scale?: number; rotation?: number };
      ev.preventDefault();
      this.input.handleSafariGesture("change", ge.scale ?? 1, ge.rotation ?? angle);
      angle = ge.rotation ?? angle;
    };
    const onEnd = (ev: Event) => {
      const ge = ev as Event & { scale?: number; rotation?: number };
      ev.preventDefault();
      this.input.handleSafariGesture("end", ge.scale ?? 1, ge.rotation ?? angle);
    };
    doc.addEventListener("gesturestart", onStart);
    doc.addEventListener("gesturechange", onChange);
    doc.addEventListener("gestureend", onEnd);
    this.gestureCleanup = () => {
      doc.removeEventListener("gesturestart", onStart);
      doc.removeEventListener("gesturechange", onChange);
      doc.removeEventListener("gestureend", onEnd);
    };
  }

  private wireFoldDeck(): void {
    this.foldPadEl.addEventListener("pointerdown", (e) => {
      try {
        this.foldPadEl.setPointerCapture(e.pointerId);
      } catch {}
      e.preventDefault();
      this.input.handlePointerDown({
        pointerId: e.pointerId,
        pointerType: "touch",
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        now: e.timeStamp || performance.now(),
        forceTrackpad: true,
      });
    });
    this.foldPadEl.addEventListener("pointermove", (e) => {
      this.input.handlePointerMove({
        pointerId: e.pointerId,
        pointerType: "touch",
        clientX: e.clientX,
        clientY: e.clientY,
        now: e.timeStamp || performance.now(),
        forceTrackpad: true,
      });
    });
    const padUp = (e: PointerEvent) => {
      e.preventDefault();
      this.input.handlePointerUp({
        pointerId: e.pointerId,
        pointerType: "touch",
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        cancelled: e.type === "pointercancel",
        now: e.timeStamp || performance.now(),
        forceTrackpad: true,
      });
    };
    this.foldPadEl.addEventListener("pointerup", padUp);
    this.foldPadEl.addEventListener("pointercancel", padUp);
    this.foldPadEl.addEventListener(
      "touchend",
      () => {
        if (!this.pendingTouchFocus) return;
        this.pendingTouchFocus = false;
        if (this.keyboardRequested) {
          if (this.composeOpen) this.composeInputEl.focus({ preventScroll: true });
          else this.focusIme();
        }
      },
      { passive: true },
    );

    this.foldDeckEl.querySelectorAll<HTMLButtonElement>("button[data-btn]").forEach((btn) => {
      const index = Number(btn.dataset.btn);
      const code = MOUSE_BUTTONS[index];
      if (!code) return;
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.client.sendButton(true, code);
      });
      const rel = (e: PointerEvent) => {
        e.preventDefault();
        this.client.sendButton(false, code);
      };
      btn.addEventListener("pointerup", rel);
      btn.addEventListener("pointercancel", rel);
    });
  }

  private wireMenuAndBar(): void {
    // Allow dragging the HUD pill smoothly to any viewport edge without blocking normal button clicks.
    this.barEl.addEventListener("pointerdown", (e) => {
      if (e.button === 2) return;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const startLeft = this.hudRect.left;
      const startTop = this.hudRect.top;
      let moved = false;

      const finish = (cancelled: boolean) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        this.dragCleanup = null;
        if (!moved) return;
        this.isDraggingHud = false;
        this.barEl.classList.remove("dragging");
        const vr = this.viewportEl.getBoundingClientRect();
        const vpW = vr.width || window.innerWidth;
        const vpH = vr.height || window.innerHeight;
        const barW = this.barEl.offsetWidth || 120;
        const barH = this.barEl.offsetHeight || 38;
        if (!cancelled) {
          const snapped = snapHudToEdge(this.hudRect.left, this.hudRect.top, barW, barH, vpW, vpH, 10);
          this.hudAnchor = { edge: snapped.edge, ratio: snapped.ratio, hidden: false };
          this.savePrefs();
        }
        this.positionHud();
        this.suppressBarClickUntil = performance.now() + 80;
        this.focusInputTarget();
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved) {
          if (Math.hypot(dx, dy) <= 6) return;
          moved = true;
          this.isDraggingHud = true;
          this.barEl.classList.add("dragging");
          this.menuEl.classList.remove("open");
        }
        const vr = this.viewportEl.getBoundingClientRect();
        const vpW = vr.width || window.innerWidth;
        const vpH = vr.height || window.innerHeight;
        const barW = this.barEl.offsetWidth || 120;
        const barH = this.barEl.offsetHeight || 38;
        const next = clampHudPosition(startLeft + dx, startTop + dy, barW, barH, vpW, vpH, 10);
        this.hudRect = next;
        this.barEl.style.setProperty("--hud-x", `${next.left}px`);
        this.barEl.style.setProperty("--hud-y", `${next.top}px`);
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(false);
      };
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(true);
      };

      this.dragCleanup?.();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      this.dragCleanup = () => finish(true);
    });

    // Hidden edge handle: tap reveals the HUD pill; drag slides it along its edge.
    this.hudTabEl.addEventListener("pointerdown", (e) => {
      if (e.button === 2) return;
      e.preventDefault();
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const startRatio = this.hudAnchor.ratio;
      let moved = false;

      const finish = (cancelled: boolean) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        this.dragCleanup = null;
        this.hudTabEl.classList.remove("dragging");
        if (moved) {
          if (!cancelled) this.savePrefs();
          this.suppressTabClickUntil = performance.now() + 80;
          this.focusInputTarget();
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved) {
          if (Math.hypot(dx, dy) <= 6) return;
          moved = true;
          this.hudTabEl.classList.add("dragging");
        }
        const vr = this.viewportEl.getBoundingClientRect();
        const vpW = vr.width || window.innerWidth;
        const vpH = vr.height || window.innerHeight;
        const vertical = this.hudAnchor.edge === "left" || this.hudAnchor.edge === "right";
        const span = vertical ? Math.max(1, vpH - 56 - 24) : Math.max(1, vpW - 56 - 24);
        const delta = vertical ? dy : dx;
        this.hudAnchor = {
          ...this.hudAnchor,
          ratio: Math.min(1, Math.max(0, startRatio + delta / span)),
        };
        this.positionHud();
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(false);
      };
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(true);
      };

      this.dragCleanup?.();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      this.dragCleanup = () => finish(true);
    });

    this.hudTabEl.addEventListener("click", () => {
      if (performance.now() < this.suppressTabClickUntil) return;
      this.setHudHidden(false);
    });

    this.zoomChipEl.addEventListener("click", () => {
      this.zoomState = { scale: 1, panX: 0, panY: 0 };
      this.layoutStream();
      this.focusInputTarget();
    });

    this.barEl.addEventListener("pointerenter", () => {
      this.barEl.classList.remove("dimmed");
    });
    this.barEl.addEventListener("pointerleave", () => {
      this.scheduleHudDim();
    });

    this.barEl.addEventListener("click", (e) => {
      if (performance.now() < this.suppressBarClickUntil) return;
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
      if (!btn) return;
      this.barEl.classList.remove("dimmed");
      const act = btn.dataset.act;
      if (act === "kbd") {
        this.toggleSoftKeyboard();
        return;
      } else if (act === "retry") {
        this.client.reconnect();
        return;
      } else if (act === "collapse") {
        this.barCollapsed = !this.barCollapsed;
        this.barEl.classList.toggle("collapsed", this.barCollapsed);
        this.updateControlsUI();
        this.positionHud();
        this.positionMenu();
        this.scheduleHudDim();
        this.focusInputTarget();
      } else if (act === "menu") {
        const opening = !this.menuEl.classList.contains("open");
        this.menuEl.classList.toggle("open", opening);
        this.showBar();
        if (opening) this.positionMenu();
        else this.focusInputTarget();
      } else if (act === "hide") {
        this.setHudHidden(true);
      }
    });

    this.menuEl.addEventListener("click", async (e) => {
      const segBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(".seg button");
      if (segBtn) {
        const group = segBtn.parentElement?.dataset.group;
        const val = segBtn.dataset.val ?? "";
        if (group === "fit") {
          this.fit = val as FitMode;
          this.input.setLocalZoomActive(this.fit === "zoom");
          if (this.fit !== "zoom") this.zoomState = { scale: 1, panX: 0, panY: 0 };
          this.layoutStream();
          this.syncViewport(true);
          this.showToast(`Viewport: ${segBtn.textContent}`);
        } else if (group === "touch") {
          this.input.setMode(val as TouchMode);
          this.syncViewerState();
          this.showToast(`Touch: ${segBtn.textContent}`);
        } else if (group === "quality") {
          this.quality = val as QualityPreset;
          this.syncViewport(true);
          this.showToast(`Quality: ${segBtn.textContent}`);
        } else if (group === "kbd-mode") {
          this.kbdMode = val === "ime" ? "ime" : "direct";
          this.showToast(`Keyboard: ${segBtn.textContent}`);
        }
        this.updateControlsUI();
        this.savePrefs();
        this.focusInputTarget(this.kbdMode === "ime" && !this.isCoarsePointer());
        return;
      }

      const actBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
      if (!actBtn) return;
      const act = actBtn.dataset.act;
      if (act === "close-menu") {
        this.menuEl.classList.remove("open");
        this.scheduleHudDim();
        this.focusInputTarget();
      } else if (act === "hide") {
        this.setHudHidden(true);
      } else if (act === "stats") {
        const open = this.statsEl.classList.toggle("open");
        this.menuEl.classList.remove("open");
        this.updateControlsUI();
        this.scheduleHudDim();
        this.showToast(open ? "Stats overlay on" : "Stats overlay off");
        this.focusInputTarget();
      } else if (act === "swipe-wheel") {
        this.swipeWheel = !this.swipeWheel;
        this.input.setSwipeWheelMode(this.swipeWheel);
        this.updateControlsUI();
        this.savePrefs();
        this.showToast(this.swipeWheel ? "3-finger wheel enabled" : "3-finger gestures enabled");
        this.focusInputTarget();
      } else if (act === "smart-kbd") {
        this.smartKbd = !this.smartKbd;
        this.updateControlsUI();
        this.savePrefs();
        this.showToast(this.smartKbd ? "Smart tap keyboard on" : "Smart tap keyboard off");
        this.focusInputTarget();
      } else if (act === "lock-size") {
        const hasLock = this.sessionState.sizeLocked || (this.sessionState.sizeOwnerId || 0) > 0;
        if (hasLock) {
          this.client.setSizeLocked(false);
          this.showToast("Viewport size unlocked");
        } else if (this.peersState.selfId > 0 && this.peersState.peers.length > 1) {
          this.client.setSizeOwner(this.peersState.selfId);
          this.showToast("Viewport size locked to you");
        } else {
          this.client.setSizeLocked(true);
          this.showToast("Viewport size frozen");
        }
        this.focusInputTarget();
      } else if (act === "full") {
        this.menuEl.classList.remove("open");
        this.scheduleHudDim();
        if (document.fullscreenElement) await document.exitFullscreen();
        else {
          await this.requestFullscreen();
          try {
            await (navigator as unknown as WindowWithViewport).keyboard?.lock();
          } catch {}
        }
        this.updateControlsUI();
        this.focusInputTarget();
      } else if (act === "paste") {
        await this.pasteClipboard(false);
        this.menuEl.classList.remove("open");
        this.scheduleHudDim();
        this.focusInputTarget();
      } else if (act === "install") {
        const promptEvent = this.installPrompt;
        if (promptEvent) {
          this.menuEl.classList.remove("open");
          try {
            await promptEvent.prompt();
            const choice = await promptEvent.userChoice;
            if (choice.outcome === "accepted") {
              this.installPrompt = null;
            }
          } catch {}
          this.updateControlsUI();
        }
        this.focusInputTarget();
      }
    });

    this.outputSelectEl.addEventListener("change", () => {
      if (this.outputSelectEl.value) {
        this.client.selectOutput(this.outputSelectEl.value);
      }
      this.focusInputTarget();
    });

    this.sizeOwnerSelectEl.addEventListener("change", () => {
      const val = this.sizeOwnerSelectEl.value;
      if (val === "auto") {
        this.client.setSizeLocked(false);
      } else if (val === "freeze") {
        this.client.setSizeLocked(true);
      } else if (val.startsWith("peer:")) {
        const id = Number(val.slice(5));
        if (Number.isFinite(id) && id > 0) this.client.setSizeOwner(id);
      }
      this.focusInputTarget();
    });

    this.statsEl.querySelector(".close")!.addEventListener("click", () => {
      this.statsEl.classList.remove("open");
      this.updateControlsUI();
      this.focusInputTarget();
    });
  }

  private async pasteClipboard(typeDirectly: boolean): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        this.showToast("Clipboard is empty");
        return;
      }
      if (typeDirectly) {
        this.client.sendText(text);
        this.mods.consumeOneshot();
        this.showToast("Pasted into host");
      } else {
        this.client.sendClipboard(text);
        this.showToast("Clipboard sent to host");
      }
    } catch {
      this.showToast("Clipboard access blocked by browser");
    }
  }

  private toggleSoftKeyboard(force?: boolean): void {
    const next = force ?? !this.keyboardRequested;
    this.keyboardRequested = next;
    this.kbdStripEl.classList.toggle("open", next || this.softKeyboardOpen);
    if (next) {
      if (this.composeOpen) {
        this.composeInputEl.focus({ preventScroll: true });
      } else {
        this.focusIme();
      }
    } else {
      this.composeOpen = false;
      this.composeEl.classList.remove("open");
      this.imeEl.blur();
      this.composeInputEl.blur();
      this.mods.clearAll();
      this.focusInputTarget();
    }
    this.updateControlsUI();
    this.updateVisualViewport(false);
  }

  private sendComposeText(): void {
    const text = this.composeInputEl.value;
    if (text) {
      this.client.sendText(text);
    }
    this.client.sendShortcut(["Enter"]);
    this.mods.consumeOneshot();
    this.composeInputEl.value = "";
    this.composeInputEl.focus({ preventScroll: true });
  }

  private wireKeyboardAndIME(): void {
    this.imeEl.value = this.imeBridge.initialValue();

    this.imeEl.addEventListener("focus", () => {
      if (!this.imeBridge.isComposing()) {
        this.resetImeBuffer(IME_SENTINEL);
      }
    });

    this.imeEl.addEventListener("compositionstart", () => {
      this.imeBridge.onCompositionStart();
    });

    this.imeEl.addEventListener("compositionupdate", () => {
      this.imeBridge.onCompositionUpdate(this.imeEl.value);
    });

    this.imeEl.addEventListener("compositionend", () => {
      const next = this.imeBridge.onCompositionEnd(this.imeEl.value);
      this.resetImeBuffer(next);
    });

    this.composeInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.sendComposeText();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.composeOpen = false;
        this.composeEl.classList.remove("open");
        this.updateControlsUI();
        this.updateVisualViewport(false);
        this.focusIme();
      }
    });

    this.imeEl.addEventListener("beforeinput", (e) => {
      const res = this.imeBridge.onBeforeInput(e.inputType, e.data);
      if (res.handled) {
        e.preventDefault();
        if (res.nextValue !== undefined) {
          this.resetImeBuffer(res.nextValue);
        }
      }
    });

    this.imeEl.addEventListener("input", () => {
      const next = this.imeBridge.onInput(this.imeEl.value);
      if (next !== null) {
        this.resetImeBuffer(next);
      }
    });

    this.imeEl.addEventListener("keydown", (e) => {
      const res = this.imeBridge.onKeyDown(e);
      if (res.handled) {
        e.preventDefault();
      }
    });

    this.imeEl.addEventListener("paste", (e) => {
      const text = e.clipboardData?.getData("text");
      if (text) {
        e.preventDefault();
        this.client.sendText(text);
        this.mods.consumeOneshot();
        this.resetImeBuffer(IME_SENTINEL);
      }
    });

    const fireStripKey = (btn: HTMLButtonElement): void => {
      if (btn.dataset.k) {
        this.client.sendShortcut([btn.dataset.k]);
        this.mods.consumeOneshot();
      }
    };

    const stopRepeat = () => {
      this.kbdRepeatCleanup?.();
      this.kbdRepeatCleanup = null;
    };

    this.kbdStripEl.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button")) {
        e.preventDefault();
      }
    });

    this.kbdStripEl.addEventListener("pointerdown", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
      if (!btn) return;
      // Keep focus on imeEl so tapping accessory keys never dismisses the OS soft keyboard.
      e.preventDefault();
      if (btn.dataset.repeat !== "true" || !btn.dataset.k) return;

      stopRepeat();
      this.suppressStripClick = true;
      fireStripKey(btn);
      let interval: ReturnType<typeof setInterval> | null = null;
      const delay = setTimeout(() => {
        interval = setInterval(() => fireStripKey(btn), 55);
      }, 380);
      const done = () => {
        clearTimeout(delay);
        if (interval !== null) clearInterval(interval);
        btn.removeEventListener("pointerup", done);
        btn.removeEventListener("pointercancel", done);
        btn.removeEventListener("pointerleave", done);
        window.removeEventListener("blur", done);
        if (this.kbdRepeatCleanup === done) this.kbdRepeatCleanup = null;
      };
      btn.addEventListener("pointerup", done);
      btn.addEventListener("pointercancel", done);
      btn.addEventListener("pointerleave", done);
      window.addEventListener("blur", done);
      this.kbdRepeatCleanup = done;
    });

    this.kbdStripEl.addEventListener("click", async (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
      if (!btn) return;
      if (this.suppressStripClick && btn.dataset.repeat === "true") {
        this.suppressStripClick = false;
        if (this.keyboardRequested) {
          if (this.composeOpen && this.shadowRoot?.activeElement !== this.composeInputEl) {
            this.composeInputEl.focus({ preventScroll: true });
          } else if (!this.composeOpen && this.shadowRoot?.activeElement !== this.imeEl) {
            this.focusIme();
          }
        }
        return;
      }
      this.suppressStripClick = false;
      try {
        navigator.vibrate?.(6);
      } catch {}
      if (btn.dataset.mod) {
        this.mods.cycle(btn.dataset.mod as ModifierName);
      } else if (btn.dataset.combo) {
        this.client.sendShortcut(btn.dataset.combo.split("+"));
        this.mods.consumeOneshot();
      } else if (btn.dataset.k) {
        fireStripKey(btn);
      } else if (btn.dataset.act === "kbd-compose") {
        this.composeOpen = !this.composeOpen;
        this.composeEl.classList.toggle("open", this.composeOpen);
        this.updateControlsUI();
        this.updateVisualViewport(false);
        if (this.composeOpen) {
          this.composeInputEl.focus({ preventScroll: true });
        } else {
          this.focusIme();
        }
        return;
      } else if (btn.dataset.act === "kbd-compose-send") {
        this.sendComposeText();
        return;
      } else if (btn.dataset.act === "kbd-paste") {
        await this.pasteClipboard(true);
      } else if (btn.dataset.act === "kbd-done") {
        this.toggleSoftKeyboard(false);
        return;
      }
      if (this.keyboardRequested) {
        if (this.composeOpen && this.shadowRoot?.activeElement !== this.composeInputEl) {
          this.composeInputEl.focus({ preventScroll: true });
        } else if (!this.composeOpen && this.shadowRoot?.activeElement !== this.imeEl) {
          this.focusIme();
        }
      }
    });
  }

  private handleGlobalShortcut(e: KeyboardEvent): boolean {
    if (e.ctrlKey && e.shiftKey && e.altKey) {
      if (e.code === "KeyS") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.statsEl.classList.toggle("open");
        this.updateControlsUI();
        return true;
      }
      if (e.code === "KeyH") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.toggleHudHidden();
        return true;
      }
      if (e.code === "KeyV") {
        e.preventDefault();
        e.stopImmediatePropagation();
        void this.pasteClipboard(true);
        return true;
      }
      if (e.code === "KeyK") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.kbdMode = this.kbdMode === "ime" ? "direct" : "ime";
        this.updateControlsUI();
        this.savePrefs();
        this.focusInputTarget(this.kbdMode === "ime" && !this.isCoarsePointer());
        return true;
      }
    }
    if (e.code === "Escape" || e.key === "Escape") {
      if (this.menuEl.classList.contains("open")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.menuEl.classList.remove("open");
        this.scheduleHudDim();
        this.focusInputTarget();
        return true;
      }
      if (this.statsEl.classList.contains("open")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.statsEl.classList.remove("open");
        this.updateControlsUI();
        this.focusInputTarget();
        return true;
      }
    }
    return false;
  }

  private resolveKeyCode(e: KeyboardEvent): string {
    if (e.code && EVDEV_KEYS[e.code]) return e.code;
    if (e.key && EVDEV_KEYS[e.key]) return e.key;
    return e.code;
  }

  private onWindowKeyDown = (e: KeyboardEvent): void => {
    if (this.handleGlobalShortcut(e)) return;
    if (this.overlayEl.classList.contains("open")) return;
    if (e.isComposing || e.keyCode === 229) return;
    const path = e.composedPath();
    if (
      path.includes(this.imeEl) ||
      path.some(
        (n) =>
          n instanceof HTMLInputElement ||
          n instanceof HTMLTextAreaElement ||
          n instanceof HTMLSelectElement ||
          (n instanceof HTMLElement && n.isContentEditable),
      )
    ) {
      return;
    }
    const active = document.activeElement;
    const focusedWithin =
      active === this ||
      active === document.body ||
      active === document.documentElement ||
      path.includes(this.canvasEl);
    if (!focusedWithin) return;
    const code = this.resolveKeyCode(e);
    if (this.input.handleKeyEvent(code, true, e.repeat)) {
      e.preventDefault();
    }
  };

  private onWindowKeyUp = (e: KeyboardEvent): void => {
    const path = e.composedPath();
    if (path.includes(this.imeEl)) return;
    const code = this.resolveKeyCode(e);
    if (this.input.handleKeyEvent(code, false, false)) {
      e.preventDefault();
    }
  };

  private onWindowBlur = (): void => {
    this.kbdRepeatCleanup?.();
    this.mods.clearAll();
    this.input.releaseAll();
  };

  private onVisibilityChange = (): void => {
    if (typeof document !== "undefined" && document.hidden) {
      this.kbdRepeatCleanup?.();
      this.mods.clearAll();
      this.input.releaseAll();
    }
  };

  private onWindowFocus = async (): Promise<void> => {
    try {
      const perms = navigator.permissions as { query(d: { name: string }): Promise<PermissionStatus> } | undefined;
      if (!perms) return;
      const st = await perms.query({ name: "clipboard-read" });
      if (st.state !== "granted") return;
      const text = await navigator.clipboard.readText();
      if (text && text !== this.lastSyncedClip) {
        this.lastSyncedClip = text;
        this.client.sendClipboard(text);
      }
    } catch {}
  };

  private syncModifierButtons(states: Record<ModifierName, ModifierLatch>): void {
    this.kbdStripEl.querySelectorAll<HTMLButtonElement>("button[data-mod]").forEach((btn) => {
      btn.dataset.latch = states[btn.dataset.mod as ModifierName] ?? "off";
    });
  }

  private updateControlsUI(): void {
    const kbdBtn = this.barEl.querySelector<HTMLButtonElement>('button[data-act="kbd"]')!;
    kbdBtn.setAttribute("aria-pressed", String(this.keyboardRequested || this.kbdMode === "ime"));

    const composeBtn = this.kbdStripEl.querySelector<HTMLButtonElement>('button[data-act="kbd-compose"]');
    if (composeBtn) composeBtn.setAttribute("aria-pressed", String(this.composeOpen));

    this.menuEl.querySelectorAll<HTMLDivElement>(".seg").forEach((seg) => {
      const group = seg.dataset.group;
      const active =
        group === "fit"
          ? this.fit
          : group === "touch"
            ? this.input.getMode()
            : group === "kbd-mode"
              ? this.kbdMode
              : this.quality;
      seg.querySelectorAll<HTMLButtonElement>("button").forEach((btn) => {
        btn.setAttribute("aria-selected", String(btn.dataset.val === active));
      });
    });

    const swipeBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="swipe-wheel"]');
    if (swipeBtn) swipeBtn.setAttribute("aria-pressed", String(this.swipeWheel));
    const smartKbdBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="smart-kbd"]');
    if (smartKbdBtn) smartKbdBtn.setAttribute("aria-pressed", String(this.smartKbd));
    const lockSizeBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="lock-size"]');
    if (lockSizeBtn) {
      const lockedAny = this.sessionState.sizeLocked || (this.sessionState.sizeOwnerId || 0) > 0;
      lockSizeBtn.setAttribute("aria-pressed", String(lockedAny));
      const ownerPeer = this.sessionState.sizeOwnerId
        ? this.peersState.peers.find((p) => p.id === this.sessionState.sizeOwnerId)
        : undefined;
      lockSizeBtn.textContent = ownerPeer
        ? `Locked: ${ownerPeer.name}`
        : this.sessionState.sizeLocked
          ? "Size Frozen"
          : "Lock Size";
    }
    this.renderPeers();
    const statsBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="stats"]');
    if (statsBtn) statsBtn.setAttribute("aria-pressed", String(this.statsEl.classList.contains("open")));
    const fullBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="full"]');
    if (fullBtn) {
      const isFull = typeof document !== "undefined" && Boolean(document.fullscreenElement);
      fullBtn.setAttribute("aria-pressed", String(isFull));
    }
    const installBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="install"]');
    if (installBtn) {
      installBtn.style.display = this.installPrompt ? "" : "none";
    }
  }

  private onBeforeInstallPrompt = (e: Event): void => {
    e.preventDefault();
    this.installPrompt = e as BeforeInstallPromptEvent;
    this.updateControlsUI();
  };

  private onAppInstalled = (): void => {
    this.installPrompt = null;
    this.updateControlsUI();
  };

  private clearConnectionTimers(): void {
    if (this.celebrateTimer !== null) {
      clearTimeout(this.celebrateTimer);
      this.celebrateTimer = null;
    }
    if (this.retryCountdownTimer !== null) {
      clearInterval(this.retryCountdownTimer);
      this.retryCountdownTimer = null;
    }
  }

  private startRetryCountdown(retryInMs?: number): void {
    if (this.retryCountdownTimer !== null) {
      clearInterval(this.retryCountdownTimer);
      this.retryCountdownTimer = null;
    }
    if (!retryInMs || retryInMs <= 0) {
      this.retryDeadlineAt = 0;
      return;
    }
    this.retryDeadlineAt = performance.now() + retryInMs;
    this.retryCountdownTimer = setInterval(() => {
      const remaining = Math.max(0, this.retryDeadlineAt - performance.now());
      this.connRetryInMs = remaining;
      this.updateConnectionUI();
      if (remaining <= 0 && this.retryCountdownTimer !== null) {
        clearInterval(this.retryCountdownTimer);
        this.retryCountdownTimer = null;
      }
    }, 250);
  }

  private setStatusText(text: string, state?: string): void {
    this.statusEl.textContent = text;
    this.menuStatusEl.textContent = text;
    if (state) {
      this.dotEl.className = `dot ${state}`;
      this.menuDotEl.className = `dot menu-dot ${state}`;
    }
  }

  private updateConnectionUI(): void {
    const view = deriveConnectionUiView({
      state: this.connState,
      hasRenderedFrame: this.hasRenderedFrame,
      frameReadyThisConnection: this.frameReadyThisConnection,
      celebratingConnected: this.celebratingConnected,
      warmSession: this.warmSession,
      attempt: this.connAttempt,
      retryInMs: this.connRetryInMs,
    });

    this.viewportEl.classList.toggle("canvas-visible", view.canvasVisible);
    this.viewportEl.classList.toggle("canvas-stale", view.canvasStale);

    this.edgeGlowEl.dataset.phase = view.phase;
    if (view.edgeGlow !== "none") {
      this.edgeGlowEl.dataset.tone = view.edgeGlow;
    }
    this.edgeGlowEl.classList.toggle("visible", view.edgeVisible);

    const statusActive =
      view.phase === "connecting" ||
      view.phase === "syncing" ||
      view.phase === "reconnecting" ||
      view.phase === "connected";
    this.barEl.dataset.conn = view.phase;
    this.barEl.classList.toggle("status-active", statusActive);
    this.hudTabEl.dataset.conn = view.phase;
    this.retryChipEl.classList.toggle("hidden", !view.showRetry);

    if (view.phase !== "live") {
      this.setStatusText(view.hudText, view.dotState);
    } else {
      const healthCls = this.linkHealth === "good" ? "" : ` ${this.linkHealth}`;
      this.dotEl.className = `dot ${view.dotState}${healthCls}`;
      this.menuDotEl.className = `dot menu-dot ${view.dotState}${healthCls}`;
    }
  }

  private wireClientEvents(): void {
    this.client.addEventListener("state", (e) => {
      const { state, reason, attempt, retryInMs } = e.detail;
      this.connState = state;
      this.connAttempt = attempt ?? 0;
      this.connRetryInMs = retryInMs;

      if (this.celebrateTimer !== null) {
        clearTimeout(this.celebrateTimer);
        this.celebrateTimer = null;
      }
      this.celebratingConnected = false;

      if (state === "connecting") {
        this.frameReadyThisConnection = false;
        this.startRetryCountdown(undefined);
        this.overlayEl.classList.remove("open");
      } else if (state === "live") {
        this.authAttempted = false;
        this.linkHealth = "good";
        this.startRetryCountdown(undefined);
        this.overlayEl.classList.remove("open");
        this.menuEl.classList.remove("open");
        this.syncPresence();
        this.syncViewerState();
        this.updateControlsUI();
        this.showBar();
        if (!this.isCoarsePointer()) this.focusInputTarget();
      } else if (state === "disconnected") {
        this.frameReadyThisConnection = false;
        this.startRetryCountdown(retryInMs);
        this.showBar();
      } else if (state === "idle") {
        this.frameReadyThisConnection = false;
        this.startRetryCountdown(undefined);
      } else if (state === "auth_required") {
        this.frameReadyThisConnection = false;
        this.startRetryCountdown(undefined);
        this.showAuthPrompt();
      } else if (state === "unsupported") {
        this.frameReadyThisConnection = false;
        this.startRetryCountdown(undefined);
        const secureUrl =
          typeof location !== "undefined"
            ? `https://${location.hostname}:${location.port || 443}/`
            : "";
        this.overlayEl.innerHTML = `<div class="card"><div class="card-badge"></div><h2>${
          reason === "insecure-context" ? "Open the secure address" : "Unsupported Browser"
        }</h2><p>${
          reason === "insecure-context"
            ? `WebCodecs requires HTTPS on remote hosts. Open <a href="${secureUrl}">${secureUrl}</a> and accept the certificate.`
            : "This browser does not support WebCodecs VideoDecoder (H.264)."
        }</p></div>`;
        this.nameCard();
        this.overlayEl.classList.add("open");
      }

      this.updateConnectionUI();
      this.drawVirtualCursor(
        this.input.getVirtualCursor().x,
        this.input.getVirtualCursor().y,
        this.input.getMode() === "trackpad",
      );
    });

    this.client.addEventListener("ready", () => {
      this.hasRenderedFrame = true;
      this.frameReadyThisConnection = true;
      this.celebratingConnected = true;
      this.syncPresence();
      this.updateConnectionUI();

      if (this.celebrateTimer !== null) {
        clearTimeout(this.celebrateTimer);
      }
      this.celebrateTimer = setTimeout(() => {
        this.celebrateTimer = null;
        this.celebratingConnected = false;
        this.warmSession = true;
        this.barCollapsed = true;
        this.barEl.classList.add("collapsed");
        this.updateControlsUI();
        this.updateConnectionUI();
        this.scheduleHudDim();
      }, 720);
    });

    this.client.addEventListener("config", (e) => {
      const cfg = e.detail;
      this.logicalSize = {
        width: cfg.logicalWidth ?? cfg.width,
        height: cfg.logicalHeight ?? cfg.height,
      };
      if (
        !this.hasRenderedFrame ||
        (this.canvasEl.width === cfg.width && this.canvasEl.height === cfg.height)
      ) {
        this.streamSize = { width: cfg.width, height: cfg.height };
        this.layoutStream();
      }
      this.syncViewerState();
    });

    this.client.addEventListener("frame-size", (e) => {
      this.streamSize = { width: e.detail.width, height: e.detail.height };
      this.layoutStream();
      this.syncViewerState();
    });

    this.client.addEventListener("session", (e) => {
      this.sessionState = e.detail;
      this.updateControlsUI();
    });

    this.client.addEventListener("peers", (e) => {
      this.peersState = e.detail;
      this.renderPeers();
    });

    this.client.addEventListener("outputs", (e) => {
      this.updateOutputsDropdown(e.detail.outputs, e.detail.activeOutput);
    });

    this.client.addEventListener("cursor", (e) => {
      this.remoteCursor = e.detail.name;
      this.canvasEl.style.cursor = e.detail.name;
    });

    this.client.addEventListener("input", (e) => {
      this.remoteInputKind = e.detail.kind;
    });

    this.client.addEventListener("touch", (e) => {
      if (e.detail.kind === "drag-start") {
        this.nativeTouchDragging = true;
        try {
          navigator.vibrate?.(18);
        } catch {}
        const pos = this.input.getVirtualCursor();
        this.drawTouchFeedback("drag-start", pos.x, pos.y);
      } else if (e.detail.kind === "drag-end") {
        this.nativeTouchDragging = false;
        const pos = this.input.getVirtualCursor();
        this.drawTouchFeedback("drag-end", pos.x, pos.y);
      }
    });

    this.client.addEventListener("clipboard", async (e) => {
      try {
        if (document.hasFocus()) {
          await navigator.clipboard.writeText(e.detail.text);
          this.lastSyncedClip = e.detail.text;
          this.showToast("Copied from host");
        }
      } catch {}
    });

    this.client.addEventListener("stats", (e) => this.renderStats(e.detail));
  }

  /** The overlay card's badge says what the page is called: its `app-name`, which the compositor's page carries. */
  private nameCard(): void {
    const badge = this.overlayEl.querySelector(".card-badge");
    if (badge) badge.textContent = this.getAttribute("app-name")?.trim() || "Proscenium Remote";
  }

  private showAuthPrompt(): void {
    const rejected = this.authAttempted;
    this.overlayEl.innerHTML = `
      <div class="card">
        <div class="card-badge"></div>
        <h2>Authentication Required</h2>
        <p>Enter the remote access token for this compositor session.</p>
        ${rejected ? '<div class="auth-err">Token was rejected. Please check and try again.</div>' : ""}
        <form>
          <input type="password" placeholder="Access token" autocomplete="off" required />
          <button class="primary" type="submit">Connect</button>
        </form>
      </div>
    `;
    this.nameCard();
    this.overlayEl.classList.add("open");
    const form = this.overlayEl.querySelector("form")!;
    const inp = this.overlayEl.querySelector("input")!;
    setTimeout(() => inp.focus(), 20);
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const tok = inp.value.trim();
      if (!tok) return;
      this.authAttempted = true;
      this.setAttribute("token", tok);
      this.client.configureSource({ token: tok });
      this.client.connect();
    });
  }

  private updateOutputsDropdown(outputs: RemoteOutputInfo[], active: string): void {
    const row = this.menuEl.querySelector<HTMLDivElement>('[data-row="outputs"]')!;
    row.style.display = outputs.length > 0 ? "flex" : "none";
    this.outputSelectEl.replaceChildren(
      ...outputs.map((o) => {
        const opt = document.createElement("option");
        opt.value = o.name;
        opt.textContent = `${o.name} (${o.width}×${o.height} @ ${o.scale}x)`;
        opt.selected = o.name === active;
        return opt;
      }),
    );
  }

  private renderStats(sample: RemoteStatsSample): void {
    const q = (key: string) => this.statsEl.querySelector<HTMLElement>(`[data-s="${key}"]`)!;
    const ms = (v: number | null) =>
      v === null ? "–" : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;

    if (sample.state === "live" && sample.config && this.frameReadyThisConnection && !this.celebratingConnected) {
      const cfg = sample.config;
      const lat = sample.latencyMs !== null ? ` · ~${Math.round(sample.latencyMs)} ms` : "";
      this.setStatusText(`${cfg.logicalWidth ?? cfg.width}×${cfg.logicalHeight ?? cfg.height} · ${sample.fps} fps${lat}`);
      const nextHealth: "good" | "warn" | "poor" =
        sample.latencyMs !== null && sample.latencyMs > 150
          ? "poor"
          : sample.latencyMs !== null && sample.latencyMs > 65
            ? "warn"
            : "good";
      if (nextHealth !== this.linkHealth) {
        this.linkHealth = nextHealth;
        this.updateConnectionUI();
      }
    }

    const sessionParts: string[] = [sample.state];
    if (sample.session.viewers > 1) {
      sessionParts.push(
        `${sample.session.viewers} viewers${sample.session.isController ? " · control" : ""}`,
      );
    }
    if (sample.session.sizeLocked) {
      sessionParts.push("size locked");
    }
    const up = sample.totals.uptimeSeconds
      ? ` <span class="dim">· ${formatDuration(sample.totals.uptimeSeconds)}</span>`
      : "";
    q("session").innerHTML = `${sessionParts.join(' <span class="dim">·</span> ')}${up}`;

    if (sample.config) {
      const cfg = sample.config;
      const hw = /vaapi|nvenc|v4l2m2m|qsv|vulkan|videotoolbox/.test(cfg.encoder);
      const modeLabel = hw ? (cfg.zeroCopy ? "hw · zero-copy" : "hw") : "sw";
      q("encoder").innerHTML = `${cfg.encoder} <span class="dim">(${modeLabel})</span>`;
      q("codec").innerHTML = describeCodec(cfg.codec);
      const rect = this.canvasEl.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      q("size").textContent =
        `${cfg.width}×${cfg.height} / ${Math.round(rect.width * dpr)}×${Math.round(rect.height * dpr)}@${dpr}x`;
    }
    q("frames").textContent =
      `${sample.totals.frames} ok / ${sample.totals.dropped} drop / ${sample.totals.keys} key (${formatBytes(sample.totals.bytes)})`;
    q("fps").textContent = `${sample.fps} fps`;
    q("interval").textContent =
      sample.gapAvgMs === null
        ? "– (still)"
        : `avg ${sample.gapAvgMs.toFixed(1)} ms · max ${Math.round(sample.gapMaxMs)} ms`;
    const targetNote =
      sample.config?.bitrate
        ? ` / ${(sample.config.bitrate / 1000).toFixed(1)}`
        : "";
    const adaptNote =
      sample.adaptiveScale < 0.99 ? ` (${Math.round(sample.adaptiveScale * 100)}%)` : "";
    q("rate").textContent =
      `${sample.mbps >= 10 ? sample.mbps.toFixed(0) : sample.mbps.toFixed(2)}${targetNote} Mb/s${adaptNote}`;
    q("latency").textContent = sample.latencyMs === null ? "–" : `${Math.round(sample.latencyMs)} ms`;
    const net = sample.roundTripMs === null ? null : sample.roundTripMs / 2;
    q("split").textContent = `${ms(sample.serverMs)} / ${ms(net)} / ${ms(sample.decodeMs)}`;
    q("rtt").textContent = ms(sample.roundTripMs);

    sparkBars(this.statsEl.querySelector<SVGSVGElement>('[data-g="fps"]')!, sample.history.fps, "#3ea6ff", 30);
    sparkBars(this.statsEl.querySelector<SVGSVGElement>('[data-g="rate"]')!, sample.history.rate, "#ff4e45", 1);
    sparkBars(this.statsEl.querySelector<SVGSVGElement>('[data-g="latency"]')!, sample.history.latency, "#ffd23f", 30);
  }
}

export function registerRemoteElement(tagName = "proscenium-remote"): void {
  if (typeof customElements !== "undefined" && !customElements.get(tagName)) {
    customElements.define(tagName, ProsceniumRemoteElement);
  }
}
