// Stateful WebSocket + WebCodecs H.264 remote client with adaptive viewport & quality sync.

import {
  EVDEV_KEYS,
  encodeButton,
  encodeGesture,
  encodeKey,
  encodeKeyframe,
  encodeMotion,
  encodePing,
  encodeRelease,
  encodeScroll,
  encodeTouch,
  needsDecoderReconfigure,
  parseVideoFrame,
  resolveRemoteUrls,
  type ClientControlMessage,
  type RemoteInfoResponse,
  type RemoteInputKind,
  type RemoteOutputInfo,
  type RemotePeerState,
  type ServerTextMessage,
  type StreamConfigMessage,
  type ViewerStatePayload,
} from "./protocol.js";
import {
  INITIAL_ADAPTIVE_BITRATE_STATE,
  computeAdaptedBitrate,
  computeViewportRequest,
  stepAdaptiveBitrate,
  type AdaptiveBitrateState,
  type FitMode,
  type NetworkHints,
  type Posture,
  type QualityPreset,
  type ViewportRequest,
} from "./viewport.js";

export type ConnectionState =
  | "idle"
  | "connecting"
  | "live"
  | "disconnected"
  | "auth_required"
  | "unsupported";

export interface RemoteSessionState {
  clientId?: number;
  viewers: number;
  activeViewers: number;
  sizeLocked: boolean;
  sizeOwnerId: number;
  isController: boolean;
}

export interface RemoteStatsSample {
  state: ConnectionState;
  wsUrl: string;
  config: StreamConfigMessage | null;
  session: RemoteSessionState;
  adaptiveScale: number;
  fps: number;
  mbps: number;
  serverMs: number | null;
  decodeMs: number | null;
  roundTripMs: number | null;
  latencyMs: number | null;
  gapAvgMs: number | null;
  gapMaxMs: number;
  queueSize: number;
  decoderMode: "hw" | "sw";
  cursor: string;
  totals: {
    frames: number;
    dropped: number;
    keys: number;
    bytes: number;
    uptimeSeconds: number;
  };
  history: {
    fps: number[];
    rate: number[];
    latency: number[];
  };
}

export interface ProsceniumRemoteOptions {
  src?: string;
  token?: string;
  output?: string;
  canvas?: HTMLCanvasElement | null;
  autoReconnect?: boolean;
}

export interface ProsceniumRemoteEventMap {
  state: CustomEvent<{
    state: ConnectionState;
    reason?: string;
    attempt?: number;
    retryInMs?: number;
  }>;
  ready: CustomEvent<{ config: StreamConfigMessage | null; elapsedMs: number }>;
  config: CustomEvent<StreamConfigMessage>;
  "frame-size": CustomEvent<{ width: number; height: number }>;
  session: CustomEvent<RemoteSessionState>;
  peers: CustomEvent<{ selfId: number; peers: RemotePeerState[] }>;
  outputs: CustomEvent<{ activeOutput: string; outputs: RemoteOutputInfo[] }>;
  cursor: CustomEvent<{ name: string }>;
  input: CustomEvent<{ kind: RemoteInputKind }>;
  touch: CustomEvent<{ kind: "drag-start" | "drag-end" }>;
  clipboard: CustomEvent<{ text: string }>;
  stats: CustomEvent<RemoteStatsSample>;
}

interface NavigatorExtra {
  connection?: {
    effectiveType?: string;
    saveData?: boolean;
    downlink?: number;
  };
  wakeLock?: {
    request(type: "screen"): Promise<{ release(): Promise<void> }>;
  };
}

export class ProsceniumRemote extends EventTarget {
  private src: string;
  private token: string;
  private wantedOutput: string;
  private canvas: HTMLCanvasElement | null;
  private ctx: CanvasRenderingContext2D | null = null;
  private autoReconnect: boolean;

  private socket: WebSocket | null = null;
  private decoder: VideoDecoder | null = null;
  private config: StreamConfigMessage | null = null;
  private waitingForKey = true;
  private state: ConnectionState = "idle";
  private destroyed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 500;
  private reconnectAttempt = 0;
  private hasFrameThisConnection = false;
  private connectStartedAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeSentinel: { release(): Promise<void> } | null = null;

  private outputs: RemoteOutputInfo[] = [];
  private activeOutput = "";
  private cursorName = "default";
  private inputKind: RemoteInputKind = "none";
  private lastWsUrl = "";
  private sessionState: RemoteSessionState = {
    viewers: 1,
    activeViewers: 1,
    sizeLocked: false,
    sizeOwnerId: 0,
    isController: true,
  };
  private peerState: { selfId: number; peers: RemotePeerState[] } = { selfId: 0, peers: [] };

  // Viewport & quality debounced desired state.
  private desiredViewport: ViewportRequest | null = null;
  private currentQualityPreset: QualityPreset = "auto";
  private adaptiveState: AdaptiveBitrateState = { ...INITIAL_ADAPTIVE_BITRATE_STATE };
  private prevDroppedTotal = 0;
  private lastSentViewportKey = "";
  private desiredViewerState: ViewerStatePayload | null = null;
  private lastSentViewerKey = "";

  // Telemetry & watchdog state.
  private pings = new Map<number, number>();
  private pingId = 0;
  private roundTrip: number | null = null;
  private lastServerActivityAt = 0;
  private lastKeyframeAt = -Infinity;
  private decoderPreferenceIndex = 0;
  private decoderGeneration = 0;
  private chunksSinceConfig = 0;
  private framesSinceConfig = 0;
  private firstChunkAt = 0;
  private decoderMode: "hw" | "sw" = "hw";
  private sentAt = new Map<number, number>();
  private lastServerMs: number | null = null;
  private lastDecodeMs: number | null = null;
  private stats = {
    frames: 0,
    bytes: 0,
    decodeMs: 0,
    decoded: 0,
    serverMs: 0,
    served: 0,
    since: performance.now(),
  };
  private totals = { frames: 0, dropped: 0, keys: 0, bytes: 0, connectedAt: 0 };
  private gaps = { last: 0, max: 0, sum: 0, count: 0 };
  private history = { fps: [] as number[], rate: [] as number[], latency: [] as number[] };

  private readonly onVisibility = (): void => {
    if (typeof document === "undefined") return;
    if (document.hidden) {
      this.sendRelease();
      this.setPaused(true);
    } else {
      this.setPaused(false);
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.requestKeyframe();
        void this.acquireWakeLock();
      } else if (this.state === "disconnected") {
        this.connect();
      }
    }
  };

  private readonly onOnline = (): void => {
    if (!this.destroyed && this.state === "disconnected") {
      this.reconnectDelay = 500;
      this.connect();
    }
  };

  constructor(options: ProsceniumRemoteOptions = {}) {
    super();
    this.src = options.src ?? "";
    this.token = options.token ?? "";
    this.wantedOutput = options.output ?? "";
    this.autoReconnect = options.autoReconnect ?? true;
    this.canvas = options.canvas ?? null;
    if (this.canvas) {
      // Do not set desynchronized:true; Android Chrome uses single-buffered AHardwareBuffer that stalls on VideoFrame drawImage.
      this.ctx = this.canvas.getContext("2d", { alpha: false });
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibility);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
    }
  }

  override addEventListener<K extends keyof ProsceniumRemoteEventMap>(
    type: K,
    listener: ((ev: ProsceniumRemoteEventMap[K]) => void) | EventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, listener, options);
  }

  private emit<K extends keyof ProsceniumRemoteEventMap>(
    type: K,
    detail: ProsceniumRemoteEventMap[K]["detail"],
  ): void {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  private setState(
    next: ConnectionState,
    reason?: string,
    meta?: { attempt?: number; retryInMs?: number },
  ): void {
    this.state = next;
    this.emit("state", { state: next, reason, ...meta });
    if (next !== "live") this.emitStats(null);
  }

  getState(): ConnectionState {
    return this.state;
  }

  getConfig(): StreamConfigMessage | null {
    return this.config;
  }

  getOutputs(): { activeOutput: string; outputs: RemoteOutputInfo[] } {
    return { activeOutput: this.activeOutput, outputs: this.outputs };
  }

  getInputKind(): RemoteInputKind {
    return this.inputKind;
  }

  getSession(): RemoteSessionState {
    return { ...this.sessionState };
  }

  getPeers(): { selfId: number; peers: RemotePeerState[] } {
    return { selfId: this.peerState.selfId, peers: this.peerState.peers.map((p) => ({ ...p })) };
  }

  setPresence(presence: { name?: string; color?: string }): void {
    this.sendControl({ type: "presence", ...presence });
  }

  setViewerState(state: ViewerStatePayload): void {
    this.desiredViewerState = { ...state };
    const key = `${state.posture ?? ""}|${state.touchMode ?? ""}|${state.compact ? 1 : 0}|${
      state.keyboardOpen ? 1 : 0
    }|${state.keyboardHeight ?? 0}|${state.foldSplitY ?? 0}`;
    if (key === this.lastSentViewerKey) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.lastSentViewerKey = key;
      this.sendControl({ type: "viewer", ...state });
    }
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    if (this.config) {
      this.canvas.width = this.config.width;
      this.canvas.height = this.config.height;
    }
  }

  configureSource(opts: { src?: string; token?: string; output?: string }): void {
    const nextSrc = opts.src !== undefined ? opts.src : this.src;
    const nextToken = opts.token !== undefined ? opts.token : this.token;
    const nextOutput = opts.output !== undefined ? opts.output : this.wantedOutput;
    const reconnectNeeded = nextSrc !== this.src || nextToken !== this.token;
    this.src = nextSrc;
    this.token = nextToken;
    if (nextOutput !== this.wantedOutput) {
      this.wantedOutput = nextOutput;
      if (!reconnectNeeded && nextOutput && this.socket?.readyState === WebSocket.OPEN) {
        this.selectOutput(nextOutput);
      }
    }
    if (reconnectNeeded && this.socket) {
      this.reconnectDelay = 500;
      this.connect();
    }
  }

  async fetchInfo(): Promise<RemoteInfoResponse> {
    const { infoUrl } = resolveRemoteUrls(this.src, this.token);
    const headers: Record<string, string> = {};
    if (this.token.trim()) headers.Authorization = `Bearer ${this.token.trim()}`;
    const res = await fetch(infoUrl, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as RemoteInfoResponse;
  }

  connect(): void {
    if (this.destroyed) return;
    if (typeof VideoDecoder === "undefined") {
      const reason =
        typeof window !== "undefined" && !window.isSecureContext
          ? "insecure-context"
          : "no-webcodecs";
      this.setState("unsupported", reason);
      return;
    }

    this.closeSocketOnly();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const resolved = resolveRemoteUrls(this.src, this.token);
    this.lastWsUrl = resolved.wsUrl;
    this.hasFrameThisConnection = false;
    this.connectStartedAt = performance.now();
    this.setState("connecting", undefined, { attempt: this.reconnectAttempt });

    let opened = false;
    const ws = new WebSocket(resolved.wsUrl, resolved.wsProtocols);
    ws.binaryType = "arraybuffer";
    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) return;
      opened = true;
      this.reconnectDelay = 500;
      this.reconnectAttempt = 0;
      this.lastServerActivityAt = performance.now();
      this.lastKeyframeAt = -Infinity;
      this.decoderPreferenceIndex = 0;
      this.lastSentViewportKey = "";
      this.lastSentViewerKey = "";
      this.adaptiveState = { ...INITIAL_ADAPTIVE_BITRATE_STATE };
      this.prevDroppedTotal = 0;
      this.totals = { frames: 0, dropped: 0, keys: 0, bytes: 0, connectedAt: performance.now() };
      this.stats = {
        frames: 0,
        bytes: 0,
        decodeMs: 0,
        decoded: 0,
        serverMs: 0,
        served: 0,
        since: performance.now(),
      };
      this.startTimers();
      this.setState("live");
      void this.acquireWakeLock();
      if (this.wantedOutput) {
        this.sendControl({ type: "output", name: this.wantedOutput });
      }
      if (this.desiredViewport) {
        this.flushViewportControl();
      }
      if (this.desiredViewerState) {
        this.setViewerState(this.desiredViewerState);
      }
      if (typeof document !== "undefined" && document.hidden) {
        this.setPaused(true);
      }
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws) return;
      this.lastServerActivityAt = performance.now();
      if (typeof event.data === "string") this.onTextMessage(event.data);
      else if (event.data instanceof ArrayBuffer) this.onBinaryMessage(event.data);
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.stopTimers();
      this.roundTrip = null;
      this.pings.clear();
      this.config = null;
      if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
      this.decoder = null;
      void this.releaseWakeLock();

      if (this.destroyed) return;
      if (!opened) {
        void this.diagnoseFailure();
      } else {
        this.enterDisconnected();
      }
    };
  }

  reconnect(): void {
    this.reconnectDelay = 500;
    this.connect();
  }

  disconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.hasFrameThisConnection = false;
    this.closeSocketOnly();
    void this.releaseWakeLock();
    this.setState("idle");
  }

  destroy(): void {
    this.destroyed = true;
    this.disconnect();
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
    }
  }

  private async diagnoseFailure(): Promise<void> {
    try {
      const info = await this.fetchInfo();
      if (info.authRequired && !info.authenticated) {
        this.setState("auth_required");
        return;
      }
    } catch {
      // Network offline or unreachable: fall through to backoff reconnect.
    }
    if (this.destroyed) return;
    this.enterDisconnected();
  }

  private enterDisconnected(): void {
    this.hasFrameThisConnection = false;
    if (this.peerState.peers.length > 0 || this.peerState.selfId !== 0) {
      this.peerState = { selfId: 0, peers: [] };
      this.emit("peers", this.getPeers());
    }
    if (!this.autoReconnect || this.destroyed) {
      this.setState("disconnected");
      return;
    }
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(5000, Math.round(this.reconnectDelay * 1.6));
    this.reconnectAttempt++;
    this.setState("disconnected", undefined, {
      attempt: this.reconnectAttempt,
      retryInMs: delay,
    });
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private closeSocketOnly(): void {
    this.stopTimers();
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
  }

  private startTimers(): void {
    this.stopTimers();
    this.pingTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      if (this.lastServerActivityAt > 0 && now - this.lastServerActivityAt > 5000) {
        // Stalled Tailscale / cellular socket: force close cleanly so reconnect kicks in immediately.
        this.socket.close();
        return;
      }
      // Recover if a hardware VideoDecoder silently swallows encoded chunks without outputting frames.
      if (
        this.config &&
        this.chunksSinceConfig >= 1 &&
        this.framesSinceConfig === 0 &&
        this.firstChunkAt > 0 &&
        now - this.firstChunkAt > 1500
      ) {
        console.warn("proscenium-remote decoder stall detected; falling back to software/compat config");
        this.decoderPreferenceIndex++;
        this.configureDecoder(this.config);
        this.requestKeyframe(true);
      }
      this.pingId = (this.pingId + 1) >>> 0;
      this.pings.set(this.pingId, now);
      if (this.pings.size > 10) {
        const oldest = this.pings.keys().next().value;
        if (oldest !== undefined) this.pings.delete(oldest);
      }
      this.sendBinary(encodePing(this.pingId));
    }, 1000);

    this.statsTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.config) return;
      const now = performance.now();
      const seconds = Math.max(0.001, (now - this.stats.since) / 1000);
      const fps = Math.round(this.stats.frames / seconds);
      const mbps = (this.stats.bytes * 8) / seconds / 1e6;
      if (this.stats.served) this.lastServerMs = this.stats.serverMs / this.stats.served;
      if (this.stats.decoded) this.lastDecodeMs = this.stats.decodeMs / this.stats.decoded;

      const network = this.roundTrip === null ? null : this.roundTrip / 2;
      const known = [this.lastServerMs, network, this.lastDecodeMs].filter(
        (v): v is number => v !== null,
      );
      const latencyMs = known.length ? known.reduce((a, b) => a + b, 0) : null;

      if (latencyMs !== null) this.history.latency.push(latencyMs);
      this.history.fps.push(fps);
      this.history.rate.push(mbps);
      for (const list of Object.values(this.history)) {
        while (list.length > 60) list.shift();
      }

      const gapAvgMs = this.gaps.count ? this.gaps.sum / this.gaps.count : null;
      const gapMaxMs = this.gaps.max;
      this.gaps.max = 0;
      this.gaps.sum = 0;
      this.gaps.count = 0;

      const queueSize = this.decoder?.state === "configured" ? this.decoder.decodeQueueSize : 0;
      const droppedDelta = Math.max(0, this.totals.dropped - this.prevDroppedTotal);
      this.prevDroppedTotal = this.totals.dropped;

      if (this.currentQualityPreset === "auto" && this.desiredViewport) {
        const nextAdaptive = stepAdaptiveBitrate(this.adaptiveState, {
          roundTripMs: this.roundTrip,
          queueSize,
          droppedDelta,
          dtSeconds: seconds,
        });
        const prevBitrate = computeAdaptedBitrate(
          this.desiredViewport.bitrate,
          this.adaptiveState.scale,
        );
        const nextBitrate = computeAdaptedBitrate(this.desiredViewport.bitrate, nextAdaptive.scale);
        this.adaptiveState = nextAdaptive;
        if (nextBitrate !== prevBitrate) {
          this.sendControl({
            type: "quality",
            maxWidth: this.desiredViewport.maxWidth,
            maxHeight: this.desiredViewport.maxHeight,
            fps: this.desiredViewport.fps,
            bitrate: nextBitrate,
          });
        }
      }

      this.emitStats({
        state: this.state,
        wsUrl: this.lastWsUrl,
        config: this.config,
        session: { ...this.sessionState },
        adaptiveScale: this.currentQualityPreset === "auto" ? this.adaptiveState.scale : 1,
        fps,
        mbps,
        serverMs: this.lastServerMs,
        decodeMs: this.lastDecodeMs,
        roundTripMs: this.roundTrip,
        latencyMs,
        gapAvgMs,
        gapMaxMs,
        queueSize,
        decoderMode: this.decoderMode,
        cursor: this.cursorName,
        totals: {
          frames: this.totals.frames,
          dropped: this.totals.dropped,
          keys: this.totals.keys,
          bytes: this.totals.bytes,
          uptimeSeconds: this.totals.connectedAt ? (now - this.totals.connectedAt) / 1000 : 0,
        },
        history: {
          fps: [...this.history.fps],
          rate: [...this.history.rate],
          latency: [...this.history.latency],
        },
      });

      this.stats = {
        frames: 0,
        bytes: 0,
        decodeMs: 0,
        decoded: 0,
        serverMs: 0,
        served: 0,
        since: now,
      };
    }, 1000);
  }

  private stopTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private emitStats(sample: RemoteStatsSample | null): void {
    if (sample) {
      this.emit("stats", sample);
      return;
    }
    this.emit("stats", {
      state: this.state,
      wsUrl: this.lastWsUrl,
      config: this.config,
      session: { ...this.sessionState },
      adaptiveScale: this.currentQualityPreset === "auto" ? this.adaptiveState.scale : 1,
      fps: 0,
      mbps: 0,
      serverMs: this.lastServerMs,
      decodeMs: this.lastDecodeMs,
      roundTripMs: this.roundTrip,
      latencyMs: null,
      gapAvgMs: null,
      gapMaxMs: 0,
      queueSize: 0,
      decoderMode: this.decoderMode,
      cursor: this.cursorName,
      totals: {
        frames: this.totals.frames,
        dropped: this.totals.dropped,
        keys: this.totals.keys,
        bytes: this.totals.bytes,
        uptimeSeconds: 0,
      },
      history: {
        fps: [...this.history.fps],
        rate: [...this.history.rate],
        latency: [...this.history.latency],
      },
    });
  }

  private async acquireWakeLock(): Promise<void> {
    if (this.wakeSentinel || typeof navigator === "undefined") return;
    try {
      const wl = (navigator as unknown as NavigatorExtra).wakeLock;
      if (wl) this.wakeSentinel = await wl.request("screen");
    } catch {
      // Optional enhancement.
    }
  }

  private async releaseWakeLock(): Promise<void> {
    const s = this.wakeSentinel;
    this.wakeSentinel = null;
    if (s) {
      try {
        await s.release();
      } catch {
        // Ignore.
      }
    }
  }

  // Video pipeline.

  /** Decoded frames waiting for their refresh of the display, oldest first. */
  private waiting: VideoFrame[] = [];
  private presenting = 0;

  /**
   * Shows FRAME at the display's next refresh, one frame to a refresh. Frames
   * reach the decoder in uneven bursts; painted as they come, two in one
   * refresh show only the second and the next refresh repeats it, which reads
   * as a dropped frame in every pan. No more than two wait, so a display slower
   * than the stream skips ahead instead of falling behind.
   */
  private present(frame: VideoFrame): void {
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (hidden || typeof requestAnimationFrame !== "function") {
      // A hidden page gets no refreshes: it keeps the newest frame for when it shows again.
      for (const stale of this.waiting.splice(0)) stale.close();
      this.paint(frame);
      return;
    }
    this.waiting.push(frame);
    // Not counted as dropped: that count is the network's, and steers the bitrate.
    while (this.waiting.length > 2) this.waiting.shift()!.close();
    if (!this.presenting) this.presenting = requestAnimationFrame(this.presentNext);
  }

  private presentNext = (): void => {
    this.presenting = 0;
    const frame = this.waiting.shift();
    if (frame) this.paint(frame);
    if (this.waiting.length > 0) this.presenting = requestAnimationFrame(this.presentNext);
  };

  private paint(frame: VideoFrame): void {
    const frameW = frame.displayWidth || frame.codedWidth || this.config?.width || 0;
    const frameH = frame.displayHeight || frame.codedHeight || this.config?.height || 0;
    let resized = false;
    if (
      this.canvas &&
      frameW > 0 &&
      frameH > 0 &&
      (this.canvas.width !== frameW || this.canvas.height !== frameH)
    ) {
      this.canvas.width = frameW;
      this.canvas.height = frameH;
      resized = true;
    }
    if (this.ctx) {
      this.ctx.drawImage(frame, 0, 0);
    }
    frame.close();
    if (resized) {
      this.emit("frame-size", { width: frameW, height: frameH });
    }
  }

  private onFrameDecoded = (frame: VideoFrame): void => {
    this.framesSinceConfig++;
    const started = this.sentAt.get(frame.timestamp);
    if (started !== undefined) {
      this.stats.decodeMs += performance.now() - started;
      this.stats.decoded++;
      this.sentAt.delete(frame.timestamp);
    }
    this.present(frame);
    this.stats.frames++;
    this.totals.frames++;
    const now = performance.now();
    if (!this.hasFrameThisConnection) {
      this.hasFrameThisConnection = true;
      this.emit("ready", {
        config: this.config,
        elapsedMs: this.connectStartedAt > 0 ? Math.max(0, Math.round(now - this.connectStartedAt)) : 0,
      });
    }
    if (this.gaps.last) {
      const gap = now - this.gaps.last;
      if (gap < 1000) {
        this.gaps.max = Math.max(this.gaps.max, gap);
        this.gaps.sum += gap;
        this.gaps.count++;
      }
    }
    this.gaps.last = now;
  };

  private configureDecoder(next: StreamConfigMessage): void {
    this.config = next;
    this.chunksSinceConfig = 0;
    this.framesSinceConfig = 0;
    this.firstChunkAt = 0;
    const gen = ++this.decoderGeneration;
    if (this.decoder && this.decoder.state !== "closed") {
      try {
        this.decoder.close();
      } catch {}
    }

    const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
    // Android MediaCodec frequently stalls or drops frames when optimizeForLatency:true is set.
    const candidates: VideoDecoderConfig[] = isAndroid
      ? [
          { codec: next.codec, codedWidth: next.width, codedHeight: next.height },
          {
            codec: next.codec,
            codedWidth: next.width,
            codedHeight: next.height,
            hardwareAcceleration: "prefer-software",
          },
          { codec: next.codec, codedWidth: next.width, codedHeight: next.height, optimizeForLatency: true },
        ]
      : [
          { codec: next.codec, codedWidth: next.width, codedHeight: next.height, optimizeForLatency: true },
          { codec: next.codec, codedWidth: next.width, codedHeight: next.height },
          {
            codec: next.codec,
            codedWidth: next.width,
            codedHeight: next.height,
            hardwareAcceleration: "prefer-software",
          },
        ];
    const pref = candidates[this.decoderPreferenceIndex % candidates.length]!;
    this.decoderMode = pref.hardwareAcceleration === "prefer-software" ? "sw" : "hw";

    const dec = new VideoDecoder({
      output: this.onFrameDecoded,
      error: (err) => {
        console.warn("proscenium-remote decoder:", err);
        if (gen !== this.decoderGeneration || this.destroyed) return;
        this.decoderPreferenceIndex = (this.decoderPreferenceIndex + 1) % candidates.length;
        setTimeout(() => {
          if (gen === this.decoderGeneration && !this.destroyed && this.config) {
            this.configureDecoder(this.config);
            this.requestKeyframe(true);
          }
        }, 400);
      },
    });
    try {
      dec.configure(pref);
    } catch (err) {
      console.warn("proscenium-remote decoder.configure:", err);
      this.decoderPreferenceIndex = (this.decoderPreferenceIndex + 1) % candidates.length;
      const fallback = candidates[this.decoderPreferenceIndex]!;
      this.decoderMode = fallback.hardwareAcceleration === "prefer-software" ? "sw" : "hw";
      dec.configure(fallback);
    }
    this.decoder = dec;
    // Defer canvas width/height resize until onFrameDecoded so the previous frame stays painted
    // with zero black flash during window resizes, phone rotations, or soft-keyboard transitions.
    this.waitingForKey = true;
    this.emit("config", next);
  }

  private onBinaryMessage(data: ArrayBuffer): void {
    const parsed = parseVideoFrame(data);
    if (!parsed) return;
    this.stats.bytes += data.byteLength;
    this.totals.bytes += data.byteLength;
    if (parsed.serverMs > 0) {
      this.stats.serverMs += parsed.serverMs;
      this.stats.served++;
    }
    if (parsed.key) this.totals.keys++;
    if (!this.decoder || this.decoder.state !== "configured") return;
    if (this.waitingForKey && !parsed.key) {
      this.totals.dropped++;
      return;
    }
    // Android MediaCodec hardware decoders often buffer 2-4 frames in DPB; avoid premature drops.
    if (!parsed.key && this.decoder.decodeQueueSize > 6) {
      this.totals.dropped++;
      this.requestKeyframe(false);
      return;
    }
    this.waitingForKey = false;
    if (this.chunksSinceConfig === 0) this.firstChunkAt = performance.now();
    this.chunksSinceConfig++;
    this.sentAt.set(parsed.timestampUs, performance.now());
    if (this.sentAt.size > 120) {
      const oldest = this.sentAt.keys().next().value;
      if (oldest !== undefined) this.sentAt.delete(oldest);
    }
    try {
      this.decoder.decode(
        new EncodedVideoChunk({
          type: parsed.key ? "key" : "delta",
          timestamp: parsed.timestampUs,
          data: parsed.payload,
        }),
      );
    } catch (err) {
      console.warn("proscenium-remote decode:", err);
      this.requestKeyframe(false);
    }
  }

  private onTextMessage(raw: string): void {
    let msg: ServerTextMessage;
    try {
      msg = JSON.parse(raw) as ServerTextMessage;
    } catch {
      return;
    }
    if (msg.type === "config") {
      if (needsDecoderReconfigure(this.config, msg, this.decoder?.state)) {
        this.configureDecoder(msg);
      } else {
        this.config = msg;
        this.emit("config", msg);
      }
    } else if (msg.type === "session") {
      this.sessionState = {
        ...(typeof msg.clientId === "number" ? { clientId: msg.clientId } : {}),
        viewers: msg.viewers,
        activeViewers: msg.activeViewers,
        sizeLocked: Boolean(msg.sizeLocked),
        sizeOwnerId: typeof msg.sizeOwnerId === "number" ? msg.sizeOwnerId : 0,
        isController: Boolean(msg.isController),
      };
      this.emit("session", { ...this.sessionState });
    } else if (msg.type === "peers") {
      this.peerState = { selfId: msg.selfId, peers: msg.peers ?? [] };
      this.emit("peers", this.getPeers());
    } else if (msg.type === "outputs") {
      this.outputs = msg.outputs;
      this.activeOutput = msg.activeOutput;
      this.emit("outputs", { activeOutput: msg.activeOutput, outputs: msg.outputs });
    } else if (msg.type === "cursor") {
      this.cursorName = msg.name;
      this.emit("cursor", { name: msg.name });
    } else if (msg.type === "input") {
      const kind: RemoteInputKind =
        msg.kind === "text" || msg.kind === "terminal" ? msg.kind : "none";
      this.inputKind = kind;
      this.emit("input", { kind });
    } else if (msg.type === "touch") {
      this.emit("touch", { kind: msg.kind });
    } else if (msg.type === "clipboard") {
      this.emit("clipboard", { text: msg.text });
    } else if (msg.type === "pong" && this.pings.has(msg.id)) {
      const rtt = performance.now() - this.pings.get(msg.id)!;
      this.pings.delete(msg.id);
      this.roundTrip = this.roundTrip === null ? rtt : this.roundTrip * 0.7 + rtt * 0.3;
    }
  }

  // Outbound transport helpers.

  sendBinary(buffer: ArrayBuffer): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(buffer);
    }
  }

  sendControl(message: ClientControlMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  sendMotion = (x: number, y: number): void => this.sendBinary(encodeMotion(x, y));
  sendButton = (pressed: boolean, code: number): void => this.sendBinary(encodeButton(pressed, code));
  sendScroll = (discrete: boolean, dx: number, dy: number, dtMs = 0): void =>
    this.sendBinary(encodeScroll(discrete, dx, dy, dtMs));
  sendTouch = (phase: number, id: number, x: number, y: number, dtMs = 0): void =>
    this.sendBinary(encodeTouch(phase, id, x, y, dtMs));
  sendKey = (pressed: boolean, code: number): void => this.sendBinary(encodeKey(pressed, code));
  sendSwipe = (phase: number, fingers: number, dx = 0, dy = 0): void =>
    this.sendBinary(encodeGesture(7, phase, fingers, [dx, dy]));
  sendPinch = (phase: number, fingers: number, scale = 1, rotation = 0, dx = 0, dy = 0): void =>
    this.sendBinary(encodeGesture(8, phase, fingers, [scale, rotation, dx, dy]));
  sendRelease = (): void => this.sendBinary(encodeRelease());

  requestKeyframe(force = false): void {
    const now = performance.now();
    this.waitingForKey = true;
    if (!force && now - this.lastKeyframeAt < 1500) return;
    this.lastKeyframeAt = now;
    this.sendBinary(encodeKeyframe());
  }

  sendText(text: string): void {
    if (!text) return;
    this.sendControl({ type: "text", text });
  }

  sendShortcut(codeNames: string[]): void {
    const codes = codeNames.map((n) => EVDEV_KEYS[n]).filter((c): c is number => typeof c === "number");
    for (const c of codes) this.sendKey(true, c);
    for (let i = codes.length - 1; i >= 0; i--) this.sendKey(false, codes[i]!);
  }

  selectOutput(name: string): void {
    this.wantedOutput = name;
    this.sendControl({ type: "output", name });
  }

  sendClipboard(text: string): void {
    this.sendControl({ type: "clipboard", text });
  }

  setPaused(paused: boolean): void {
    this.sendControl({ type: "pause", paused });
  }

  setSizeLocked(locked: boolean): void {
    this.sendControl({ type: "lockSize", locked });
  }

  /** Pin compositor viewport resizing exclusively to one guest (or 0/null for auto). */
  setSizeOwner(ownerId: number | null): void {
    this.sendControl({ type: "lockSize", ownerId: ownerId ?? 0 });
  }

  setViewport(opts: {
    width: number;
    height: number;
    dpr: number;
    quality: QualityPreset;
    fit: FitMode;
    posture: Posture;
    immediate?: boolean;
  }): void {
    const navConn =
      typeof navigator !== "undefined"
        ? (navigator as unknown as NavigatorExtra).connection
        : undefined;
    const net: NetworkHints | undefined = navConn
      ? {
          effectiveType: navConn.effectiveType,
          saveData: navConn.saveData,
          downlinkMbps: navConn.downlink,
        }
      : undefined;

    if (opts.quality !== this.currentQualityPreset) {
      this.currentQualityPreset = opts.quality;
      this.adaptiveState = { ...INITIAL_ADAPTIVE_BITRATE_STATE };
    }
    this.desiredViewport = computeViewportRequest({ ...opts, net });
    if (this.resizeTimer !== null) {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (opts.immediate) {
      this.flushViewportControl();
    } else {
      this.resizeTimer = setTimeout(() => {
        this.resizeTimer = null;
        this.flushViewportControl();
      }, 120);
    }
  }

  private flushViewportControl(): void {
    const req = this.desiredViewport;
    if (!req || this.socket?.readyState !== WebSocket.OPEN) return;
    const effectiveBitrate =
      this.currentQualityPreset === "auto"
        ? computeAdaptedBitrate(req.bitrate, this.adaptiveState.scale)
        : req.bitrate;
    const key = `${req.width ?? ""}x${req.height ?? ""}@${req.scale ?? ""}|${req.maxWidth}x${req.maxHeight}@${req.fps}:${effectiveBitrate}`;
    if (key === this.lastSentViewportKey) return;
    this.lastSentViewportKey = key;
    if (req.width && req.height) {
      this.sendControl({ type: "viewport", ...req, bitrate: effectiveBitrate });
    } else {
      this.sendControl({
        type: "quality",
        maxWidth: req.maxWidth,
        maxHeight: req.maxHeight,
        fps: req.fps,
        bitrate: effectiveBitrate,
      });
    }
  }
}
