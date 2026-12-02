// Device posture classification (desktop, Galaxy Fold cover/inner/tabletop) and
// dynamic compositor viewport / stream quality negotiation.

export type Posture =
  | "desktop"
  | "mobile-cover"
  | "mobile-unfolded"
  | "fold-tabletop"
  | "fold-book";

export type QualityPreset = "auto" | "crisp" | "balanced" | "cellular";
export type FitMode = "match" | "contain" | "zoom";
export type UiMode = "auto" | "mobile" | "desktop";

export interface ViewportSegment {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PostureEnvironment {
  width: number;
  height: number;
  dpr: number;
  coarsePointer?: boolean;
  segments?: readonly ViewportSegment[];
}

export interface PostureState {
  posture: Posture;
  segments: ViewportSegment[];
  compact: boolean;
  foldSplitY?: number;
}

export interface NetworkHints {
  effectiveType?: string;
  saveData?: boolean;
  downlinkMbps?: number;
}

export interface QualityCap {
  maxWidth: number;
  maxHeight: number;
  fps: number;
  bitrate: number;
  maxScale: number;
}

export interface ViewportRequest {
  width?: number;
  height?: number;
  scale?: number;
  maxWidth: number;
  maxHeight: number;
  fps: number;
  bitrate: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function detectPosture(env: PostureEnvironment): PostureState {
  const width = Math.max(1, env.width);
  const height = Math.max(1, env.height);
  const segments = (env.segments ?? []).map((s) => ({ ...s }));

  if (segments.length === 2) {
    const [a, b] = segments;
    if (a && b) {
      if (b.top >= a.top + a.height - 12 || a.top >= b.top + b.height - 12) {
        const topSeg = a.top <= b.top ? a : b;
        return {
          posture: "fold-tabletop",
          segments,
          compact: false,
          foldSplitY: Math.round(topSeg.top + topSeg.height),
        };
      }
      if (b.left >= a.left + a.width - 12 || a.left >= b.left + b.width - 12) {
        return { posture: "fold-book", segments, compact: false };
      }
    }
  }

  const aspect = height / width;
  const mobile = Boolean(env.coarsePointer) || width <= 960;
  if (mobile) {
    // Narrow cover screen (e.g. Galaxy Fold 8 outer screen ~412x915 portrait or small portrait phone).
    if (width <= 520 && aspect >= 1.35) {
      return { posture: "mobile-cover", segments, compact: true };
    }
    // Unfolded inner screen (~720-920px near-square) or landscape phone.
    return { posture: "mobile-unfolded", segments, compact: height < 500 };
  }

  return { posture: "desktop", segments, compact: false };
}

export function resolveEffectivePosture(detected: PostureState, uiMode: UiMode): PostureState {
  if (uiMode === "desktop") {
    return { posture: "desktop", segments: [], compact: false };
  }
  if (uiMode === "mobile") {
    if (detected.posture === "fold-tabletop" || detected.posture === "fold-book") {
      return detected;
    }
    return {
      posture: detected.compact ? "mobile-cover" : "mobile-unfolded",
      segments: detected.segments,
      compact: detected.compact,
    };
  }
  return detected;
}

export function resolveQualityCap(
  preset: QualityPreset,
  posture: Posture,
  net?: NetworkHints,
): QualityCap {
  let effective = preset;
  if (effective === "auto") {
    const slow =
      Boolean(net?.saveData) ||
      net?.effectiveType === "slow-2g" ||
      net?.effectiveType === "2g" ||
      net?.effectiveType === "3g" ||
      (typeof net?.downlinkMbps === "number" && net.downlinkMbps > 0 && net.downlinkMbps < 3);
    if (slow) effective = "cellular";
    else effective = "crisp";
  }

  switch (effective) {
    case "cellular":
      return { maxWidth: 1280, maxHeight: 1280, fps: 30, bitrate: 2000, maxScale: 1.5 };
    case "balanced":
      return { maxWidth: 1920, maxHeight: 1600, fps: 60, bitrate: 6000, maxScale: 2.0 };
    case "crisp":
    default: {
      if (preset === "auto" && posture !== "desktop") {
        // Android Chrome caps navigator.connection.downlink at 10; keep mobile Auto caps sustainable.
        const isCover = posture === "mobile-cover";
        return {
          maxWidth: isCover ? 1600 : 1920,
          maxHeight: 1600,
          fps: 60,
          bitrate: isCover ? 3500 : 4500,
          maxScale: 1.75,
        };
      }
      return {
        maxWidth: 2560,
        maxHeight: 1600,
        fps: 60,
        bitrate: posture === "desktop" ? 16000 : 8000,
        maxScale: 2.5,
      };
    }
  }
}

export function quantizeScale(dpr: number, maxScale = 2.5): number {
  const clamped = clamp(Number.isFinite(dpr) ? dpr : 1, 1, maxScale);
  return clamp(Math.round(clamped * 4) / 4, 1, maxScale);
}

export function computeViewportRequest(opts: {
  width: number;
  height: number;
  dpr: number;
  quality: QualityPreset;
  fit: FitMode;
  posture: Posture;
  net?: NetworkHints;
}): ViewportRequest {
  const cap = resolveQualityCap(opts.quality, opts.posture, opts.net);
  if (opts.fit !== "match") {
    return {
      maxWidth: cap.maxWidth,
      maxHeight: cap.maxHeight,
      fps: cap.fps,
      bitrate: cap.bitrate,
    };
  }

  const logicalW = clamp(Math.round(opts.width), 320, 3840);
  const logicalH = clamp(Math.round(opts.height), 320, 2160);
  let scale = quantizeScale(opts.dpr, cap.maxScale);

  // Lower scale in 0.25 increments if needed so physical output stays crisp within H.264 encoder limits
  // without causing secondary box downscaling on tall mobile displays (e.g. Fold cover screen).
  while (
    scale > 1.0 &&
    (Math.round(logicalW * scale) > cap.maxWidth || Math.round(logicalH * scale) > cap.maxHeight)
  ) {
    scale = Math.max(1.0, scale - 0.25);
  }

  return {
    width: logicalW,
    height: logicalH,
    scale,
    maxWidth: cap.maxWidth,
    maxHeight: cap.maxHeight,
    fps: cap.fps,
    bitrate: cap.bitrate,
  };
}

export interface AdaptiveBitrateState {
  scale: number;
  healthySeconds: number;
  cooldownSeconds: number;
}

export interface AdaptiveBitrateSample {
  roundTripMs: number | null;
  queueSize: number;
  droppedDelta: number;
  dtSeconds: number;
}

export const INITIAL_ADAPTIVE_BITRATE_STATE: AdaptiveBitrateState = {
  scale: 1,
  healthySeconds: 0,
  cooldownSeconds: 2,
};

export function stepAdaptiveBitrate(
  state: AdaptiveBitrateState,
  sample: AdaptiveBitrateSample,
): AdaptiveBitrateState {
  const dt = Math.max(0, Number.isFinite(sample.dtSeconds) ? sample.dtSeconds : 1);
  const cooldown = Math.max(0, state.cooldownSeconds - dt);
  const rtt = sample.roundTripMs;
  const severe =
    sample.droppedDelta >= 2 || sample.queueSize >= 4 || (rtt !== null && rtt >= 220);
  const mild =
    sample.droppedDelta >= 1 || sample.queueSize >= 2 || (rtt !== null && rtt >= 140);

  if (severe) {
    if (cooldown <= 0) {
      const nextScale = clamp(Math.round(state.scale * 0.72 * 100) / 100, 0.35, 1);
      return { scale: nextScale, healthySeconds: 0, cooldownSeconds: 3 };
    }
    return { scale: state.scale, healthySeconds: 0, cooldownSeconds: cooldown };
  }

  if (mild) {
    if (cooldown <= 0 && (sample.droppedDelta >= 1 || (rtt !== null && rtt >= 165))) {
      const nextScale = clamp(Math.round(state.scale * 0.85 * 100) / 100, 0.45, 1);
      return { scale: nextScale, healthySeconds: 0, cooldownSeconds: 4 };
    }
    return { scale: state.scale, healthySeconds: 0, cooldownSeconds: cooldown };
  }

  const healthy =
    sample.droppedDelta === 0 && sample.queueSize <= 1 && (rtt === null || rtt < 85);
  if (!healthy) {
    return { scale: state.scale, healthySeconds: 0, cooldownSeconds: cooldown };
  }

  const nextHealthy = state.healthySeconds + dt;
  if (state.scale < 1 && cooldown <= 0 && nextHealthy >= 6) {
    const nextScale = clamp(Math.round((state.scale + 0.15) * 100) / 100, 0.35, 1);
    return { scale: nextScale, healthySeconds: 0, cooldownSeconds: 3 };
  }
  return { scale: state.scale, healthySeconds: nextHealthy, cooldownSeconds: cooldown };
}

export function computeAdaptedBitrate(baseBitrateKbps: number, scale: number): number {
  const raw = clamp(baseBitrateKbps, 500, 40000) * clamp(scale, 0.35, 1);
  const quantized = Math.round(raw / 200) * 200;
  return clamp(quantized, 800, 40000);
}
