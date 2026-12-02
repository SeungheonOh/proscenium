// Pure connection status presentation model for <proscenium-remote>.

import type { ConnectionState } from "./client.js";

export type ConnectionUiPhase =
  | "idle"
  | "connecting"
  | "syncing"
  | "connected"
  | "live"
  | "reconnecting"
  | "hidden";

export type ConnectionDotState =
  | "idle"
  | "connecting"
  | "syncing"
  | "live"
  | "reconnecting"
  | "down";

export type EdgeGlowTone = "none" | "cool" | "warm" | "emerald";

export interface ConnectionUiInput {
  state: ConnectionState;
  /** True once at least one video frame has been drawn in this element's lifetime. */
  hasRenderedFrame: boolean;
  /** True once the current WebSocket connection has rendered its first video frame. */
  frameReadyThisConnection: boolean;
  /** True during the brief post-connect edge bloom after first frame renders. */
  celebratingConnected: boolean;
  /** True once the initial cold-connect transition has finished settling into live. */
  warmSession: boolean;
  /** Current reconnect attempt counter (0 on initial cold attempt). */
  attempt?: number;
  /** Milliseconds until next automatic reconnect attempt (when waiting in disconnected). */
  retryInMs?: number;
}

export interface ConnectionUiView {
  phase: ConnectionUiPhase;
  edgeGlow: EdgeGlowTone;
  edgeVisible: boolean;
  canvasStale: boolean;
  canvasVisible: boolean;
  hudText: string;
  dotState: ConnectionDotState;
  showRetry: boolean;
}

export function formatRetryDelay(retryInMs?: number): string {
  if (!retryInMs || retryInMs <= 0) return "";
  if (retryInMs < 1000) return `${(retryInMs / 1000).toFixed(1)}s`;
  return `${Math.ceil(retryInMs / 1000)}s`;
}

export function deriveConnectionUiView(input: ConnectionUiInput): ConnectionUiView {
  const {
    state,
    hasRenderedFrame,
    frameReadyThisConnection,
    celebratingConnected,
    warmSession,
    attempt = 0,
    retryInMs,
  } = input;

  if (state === "auth_required" || state === "unsupported") {
    return {
      phase: "hidden",
      edgeGlow: "none",
      edgeVisible: false,
      canvasStale: false,
      canvasVisible: hasRenderedFrame,
      hudText: state === "auth_required" ? "Auth required" : "Unsupported",
      dotState: "down",
      showRetry: false,
    };
  }

  if (state === "idle") {
    return {
      phase: "idle",
      edgeGlow: "none",
      edgeVisible: false,
      canvasStale: hasRenderedFrame,
      canvasVisible: hasRenderedFrame,
      hudText: "Disconnected",
      dotState: "idle",
      showRetry: true,
    };
  }

  if (state === "disconnected") {
    const delayStr = formatRetryDelay(retryInMs);
    return {
      phase: "reconnecting",
      edgeGlow: "warm",
      edgeVisible: true,
      canvasStale: hasRenderedFrame,
      canvasVisible: hasRenderedFrame,
      hudText: delayStr ? `Reconnecting · ${delayStr}` : "Reconnecting…",
      dotState: "reconnecting",
      showRetry: true,
    };
  }

  if (state === "connecting") {
    const isReconnectCycle = warmSession || hasRenderedFrame || attempt > 0;
    if (isReconnectCycle) {
      return {
        phase: "reconnecting",
        edgeGlow: "warm",
        edgeVisible: true,
        canvasStale: hasRenderedFrame,
        canvasVisible: hasRenderedFrame,
        hudText: attempt > 1 ? `Reconnecting #${attempt}…` : "Reconnecting…",
        dotState: "reconnecting",
        showRetry: false,
      };
    }
    return {
      phase: "connecting",
      edgeGlow: "cool",
      edgeVisible: true,
      canvasStale: false,
      canvasVisible: false,
      hudText: "Connecting…",
      dotState: "connecting",
      showRetry: false,
    };
  }

  // state === "live"
  if (!frameReadyThisConnection) {
    return {
      phase: "syncing",
      edgeGlow: "cool",
      edgeVisible: true,
      canvasStale: hasRenderedFrame,
      canvasVisible: hasRenderedFrame,
      hudText: warmSession ? "Resuming…" : "Syncing…",
      dotState: "syncing",
      showRetry: false,
    };
  }

  if (celebratingConnected) {
    return {
      phase: "connected",
      edgeGlow: "emerald",
      edgeVisible: true,
      canvasStale: false,
      canvasVisible: true,
      hudText: "Connected",
      dotState: "live",
      showRetry: false,
    };
  }

  return {
    phase: "live",
    edgeGlow: "none",
    edgeVisible: false,
    canvasStale: false,
    canvasVisible: true,
    hudText: "Live",
    dotState: "live",
    showRetry: false,
  };
}
