import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box,
  GestureBinding,
  Group,
  Rect,
  Spacer,
  Text,
  WheelBinding,
  Window,
  paintShader,
  scale,
  spring,
  translate,
  usePeers,
  type StageGestureEvent,
  type StagePointerEvent,
  type StageWheelEvent,
  type WindowInfo,
} from "proscenium";
import { Column, Icon, Pressable, Row } from "proscenium/ui";
import type { Session } from "../herdr/client.js";
import { AgentChatView } from "./AgentChatView.js";
import {
  AttentionBanner,
  StatusDot,
  formatElapsed,
  getShellPalette,
  shortText,
  statusColor,
  statusLabel,
  type ThemePresetId,
} from "./components.js";
import { icons, PERSONA_ICONS } from "./icons.js";
import { AGENT_PERSONAS, LAUNCHABLE_PERSONAS, parseAgentAppId, type AgentKind } from "./personas.js";
import { compactPath, type AgentStatus, type AgentTelemetry } from "./runtime.js";

export interface CanvasCardRect {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface CanvasCamera {
  /** World coordinate currently centered in the viewport. */
  cx: number;
  cy: number;
  zoom: number;
}

export const CANVAS_CARD_HEADER_H = 34;
export const CANVAS_MIN_ZOOM = 0.18;
export const CANVAS_MAX_ZOOM = 1.5;

const cameraSpring = spring({ stiffness: 280, damping: 30 });
const cardSpring = spring({ stiffness: 320, damping: 30 });

interface VelocityState {
  vx: number;
  vy: number;
  lastAt: number;
}

function stepVelocity(v: VelocityState, dx: number, dy: number, now: number): void {
  const dt = (now - v.lastAt) / 1000;
  if (dt >= 0.002 && dt < 0.09) {
    v.vx = v.vx * 0.45 + Math.max(-2800, Math.min(2800, dx / dt)) * 0.55;
    v.vy = v.vy * 0.45 + Math.max(-2800, Math.min(2800, dy / dt)) * 0.55;
  } else if (dt >= 0.09) {
    v.vx = 0;
    v.vy = 0;
  }
  v.lastAt = now;
}

/** Raise `id` strictly above every other card (handles tied maxZ and unseeded cards). */
export function raiseCanvasCardZ(
  prev: Record<string, CanvasCardRect>,
  id: string,
): Record<string, CanvasCardRect> {
  const cur = prev[id] ?? (id === "code" ? defaultCodeCardRect() : null);
  if (!cur) return prev;
  let maxOtherZ = 0;
  for (const [k, r] of Object.entries(prev)) {
    if (k !== id && r.z > maxOtherZ) maxOtherZ = r.z;
  }
  if (prev[id] && cur.z > maxOtherZ) return prev;
  return { ...prev, [id]: { ...cur, z: Math.max(cur.z, maxOtherZ) + 1 } };
}

/** Adaptive GPU dot-grid + major crosshair backdrop shader synced to canvas camera (cx, cy, zoom). */
const canvasGridShader = paintShader({
  uniforms: {
    light: 1,
    camX: 1,
    camY: 1,
    zoom: 1,
    bg: 4,
    accent: 4,
  },
  source: `
vec4 paint(vec2 position) {
  vec2 halfSize = size * 0.5;
  vec2 world = (position - halfSize) / max(zoom, 0.05) + vec2(camX, camY);

  // Minor 36px world dots (fade out gently when zoomed far out)
  float minorFade = smoothstep(0.32, 0.68, zoom);
  vec2 mCell = mod(world + 18.0, 36.0) - 18.0;
  float mDist = length(mCell) * zoom;
  float minorDot = (1.0 - smoothstep(0.75, 1.45, mDist)) * minorFade;

  // Major 180px world dots (always visible even at bird's-eye zoom)
  vec2 MCell = mod(world + 90.0, 180.0) - 90.0;
  float MDist = length(MCell) * zoom;
  float majorDot = 1.0 - smoothstep(1.05, 1.85, MDist);

  // Subtle origin crosshair at world (0, 0)
  vec2 oPx = abs(world) * zoom;
  float originCross = (exp(-oPx.x * 1.4) * exp(-oPx.y * 0.06) + exp(-oPx.y * 1.4) * exp(-oPx.x * 0.06)) * 0.25;

  vec2 uv = position / max(size, vec2(1.0));
  float vig = dot((uv - 0.5) * vec2(1.15, 1.35), (uv - 0.5) * vec2(1.15, 1.35));
  vec3 base = bg.rgb * mix(1.0 - vig * 0.18, 1.0 - vig * 0.03, light);
  vec3 dotCol = mix(vec3(0.78, 0.84, 0.94), vec3(0.14, 0.16, 0.22), light);

  vec3 col = mix(base, dotCol, clamp(minorDot * mix(0.14, 0.11, light) + majorDot * mix(0.24, 0.18, light), 0.0, 0.45));
  col = mix(col, accent.rgb, clamp(originCross, 0.0, 0.35));
  return vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
});

/** Crisp analytic SDF multiplayer pointer arrow for live remote sessions. */
const peerArrowShader = paintShader({
  uniforms: { fillCol: 4 },
  source: `
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
float mapCursor(vec2 p) {
  return min(sdTri(p, vec2(3.5, 3.5), vec2(6.8, 22.8), vec2(11.9, 16.4)),
             sdTri(p, vec2(3.5, 3.5), vec2(11.9, 16.4), vec2(20.6, 14.2)));
}
vec4 paint(vec2 position) {
  float aa = max(pixel, 0.75);
  float d = mapCursor(position);
  float dSh = mapCursor(position - vec2(1.0, 2.0));
  float sh = exp(-max(dSh - 1.4, 0.0) * 0.55) * 0.30;
  vec4 outCol = vec4(0.0, 0.0, 0.0, sh);
  float borderMask = clamp(0.5 - (d - 1.65) / aa, 0.0, 1.0);
  float fillMask = clamp(0.5 - d / aa, 0.0, 1.0);
  vec3 fg = mix(vec3(1.0), fillCol.rgb, fillMask);
  return vec4(fg * borderMask, borderMask) + outCol * (1.0 - borderMask);
}
`,
});

interface AlignmentGuide {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}

/** Figma-style magnetic edge, center, and tidy-gap alignment guides while dragging a card. */
function snapCardWithGuides(
  movingId: string,
  rawX: number,
  rawY: number,
  w: number,
  h: number,
  entries: ReadonlyArray<{ id: string; rect: CanvasCardRect }>,
  zoom: number,
): { x: number; y: number; guides: AlignmentGuide[] } {
  const thresh = Math.min(14, Math.max(7, 9 / Math.max(CANVAS_MIN_ZOOM, zoom)));
  let bestDx = Infinity;
  let snapX = rawX;
  let guideX: AlignmentGuide | null = null;
  let bestDy = Infinity;
  let snapY = rawY;
  let guideY: AlignmentGuide | null = null;

  for (const { id, rect: o } of entries) {
    if (id === movingId) continue;
    const xChecks: Array<[number, number, number]> = [
      [rawX, o.x, o.x],
      [rawX + w, o.x + o.w, o.x + o.w],
      [rawX + w * 0.5, o.x + o.w * 0.5, o.x + o.w * 0.5],
      [rawX, o.x + o.w + 44, o.x + o.w + 44],
      [rawX + w, o.x - 44, o.x - 44],
    ];
    for (const [mVal, tVal, gPos] of xChecks) {
      const diff = tVal - mVal;
      if (Math.abs(diff) <= thresh && Math.abs(diff) < Math.abs(bestDx)) {
        bestDx = diff;
        snapX = rawX + diff;
        guideX = {
          axis: "x",
          pos: gPos,
          from: Math.min(rawY, o.y) - 24,
          to: Math.max(rawY + h, o.y + o.h) + 24,
        };
      }
    }

    const yChecks: Array<[number, number, number]> = [
      [rawY, o.y, o.y],
      [rawY + h, o.y + o.h, o.y + o.h],
      [rawY + h * 0.5, o.y + o.h * 0.5, o.y + o.h * 0.5],
      [rawY, o.y + o.h + 40, o.y + o.h + 40],
      [rawY + h, o.y - 40, o.y - 40],
    ];
    for (const [mVal, tVal, gPos] of yChecks) {
      const diff = tVal - mVal;
      if (Math.abs(diff) <= thresh && Math.abs(diff) < Math.abs(bestDy)) {
        bestDy = diff;
        snapY = rawY + diff;
        guideY = {
          axis: "y",
          pos: gPos,
          from: Math.min(snapX, o.x) - 24,
          to: Math.max(snapX + w, o.x + o.w) + 24,
        };
      }
    }
  }

  const guides: AlignmentGuide[] = [];
  if (guideX) guides.push(guideX);
  if (guideY) guides.push(guideY);
  return { x: snapX, y: snapY, guides };
}

export function defaultCodeCardRect(): CanvasCardRect {
  return { x: -560, y: -310, w: 620, h: 560, z: 1 };
}

/** Deterministic non-overlapping auto-arrangement of Code + all live agent/herdr cards. */
export function computeTidyCanvasLayout(cardIds: readonly string[]): Record<string, CanvasCardRect> {
  const out: Record<string, CanvasCardRect> = {};
  const hasCode = cardIds.includes("code");
  const others = cardIds.filter((id) => id !== "code");
  const colGap = 44;
  const rowGap = 40;
  const codeW = 640;
  const codeH = 580;
  const agentW = 580;
  const agentH = 440;

  if (hasCode) {
    out.code = { x: -Math.round(codeW * 0.5) - (others.length > 0 ? Math.round((agentW + colGap) * 0.5) : 0), y: -Math.round(codeH * 0.5), w: codeW, h: codeH, z: 1 };
  }

  const baseRightX = hasCode ? out.code!.x + codeW + colGap : -Math.round(((Math.min(others.length, 2) * agentW) + Math.max(0, Math.min(others.length, 2) - 1) * colGap) * 0.5);
  const cols = others.length <= 2 ? 1 : 2;
  const totalRows = Math.max(1, Math.ceil(others.length / cols));
  const totalH = totalRows * agentH + (totalRows - 1) * rowGap;
  const startY = -Math.round(totalH * 0.5);

  others.forEach((id, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    out[id] = {
      x: baseRightX + col * (agentW + colGap),
      y: startY + row * (agentH + rowGap),
      w: agentW,
      h: agentH,
      z: idx + 2,
    };
  });

  return out;
}

/** Compute a camera that cleanly frames every visible card inside `stageW x stageH`. */
export function computeFitCamera(
  rects: readonly CanvasCardRect[],
  stageW: number,
  stageH: number,
): CanvasCamera {
  if (rects.length === 0) return { cx: 0, cy: 0, zoom: 0.92 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  const padX = 76;
  const padTop = 56;
  const padBottom = 104;
  const spanW = Math.max(200, maxX - minX);
  const spanH = Math.max(200, maxY - minY);
  const availW = Math.max(240, stageW - padX * 2);
  const availH = Math.max(200, stageH - padTop - padBottom);
  const zoom = Number(
    Math.max(CANVAS_MIN_ZOOM, Math.min(1.0, Math.min(availW / spanW, availH / spanH))).toFixed(3),
  );
  return {
    cx: Math.round((minX + maxX) * 0.5),
    cy: Math.round((minY + maxY) * 0.5 + (padBottom - padTop) * 0.18 / zoom),
    zoom,
  };
}

/** Place a newly arrived card neatly next to existing cards without overlapping them. */
export function placeNewCanvasCard(
  id: string,
  existing: Record<string, CanvasCardRect>,
  camera: CanvasCamera,
): CanvasCardRect {
  if (id === "code") return defaultCodeCardRect();
  const rects = Object.values(existing);
  const maxZ = rects.reduce((m, r) => Math.max(m, r.z), 1);
  const w = 580;
  const h = 440;
  const gap = 36;

  if (rects.length === 0) {
    return { x: Math.round(camera.cx - w * 0.5), y: Math.round(camera.cy - h * 0.5), w, h, z: maxZ + 1 };
  }

  // Try neat slots to the right of Code or rightmost card
  const code = existing.code;
  const anchorX = code ? code.x + code.w + gap : Math.round(camera.cx - w * 0.5);
  const anchorY = code ? code.y : Math.round(camera.cy - h * 0.5);

  const overlaps = (cx: number, cy: number) =>
    rects.some((r) => cx < r.x + r.w + 16 && cx + w + 16 > r.x && cy < r.y + r.h + 16 && cy + h + 16 > r.y);

  for (let col = 0; col < 5; col++) {
    for (let row = 0; row < 4; row++) {
      const tx = anchorX + col * (w + gap);
      const ty = anchorY + row * (h + gap);
      if (!overlaps(tx, ty)) {
        return { x: tx, y: ty, w, h, z: maxZ + 1 };
      }
    }
  }
  return { x: Math.round(camera.cx - w * 0.5 + 40), y: Math.round(camera.cy - h * 0.5 + 40), w, h, z: maxZ + 1 };
}

export interface CanvasHerdrCardItem {
  key: string;
  session: Session;
  paneId: string;
  title: string;
  kind: AgentKind;
  cwd: string;
  status: "blocked" | "done" | "idle" | "unknown" | AgentStatus;
  window: WindowInfo | null;
  hasAgent: boolean;
}

export interface CanvasWindowMeta {
  label: string;
  kind: AgentKind;
  accent: string;
  sessionId: string | null;
}

export interface AgentCanvasStageProps {
  active: boolean;
  codeWeb: ReactNode;
  stageRect: { x: number; y: number; width: number; height: number };
  compact: boolean;
  isDark: boolean;
  themePreset: ThemePresetId;
  accent: string;
  repoTitle: string;
  branchLabel: string | null;
  activeFilePath: string | null;
  activeRepoRoot: string;
  windows: readonly WindowInfo[];
  windowMetaById: ReadonlyMap<number, CanvasWindowMeta>;
  herdrCards: readonly CanvasHerdrCardItem[];
  telemetries: Record<string, AgentTelemetry>;
  sessionDirs: Record<string, string>;
  workingSince: Record<string, number>;
  nowTick: number;
  activeCardId: string | null;
  modalCoveringStage: boolean;
  camera: CanvasCamera;
  cards: Record<string, CanvasCardRect>;
  nativeChatTabs: Record<string, boolean>;
  chatSourceByTab: Record<string, string>;
  onChangeCamera: (next: CanvasCamera | ((prev: CanvasCamera) => CanvasCamera)) => void;
  onChangeCards: (next: Record<string, CanvasCardRect> | ((prev: Record<string, CanvasCardRect>) => Record<string, CanvasCardRect>)) => void;
  onFocusCard: (cardId: string) => void;
  onCloseWindow: (windowId: number) => void;
  onToggleChatMode: (tabId: string) => void;
  onSelectChatSource: (tabId: string, sourceKey: string) => void;
  onOpenFileFromTranscript: (filePath: string, line?: number) => void;
  onCopyText: (text: string) => void;
  onSendAgentPrompt: (sessionId: string, text: string) => Promise<void>;
  onSendAgentKey: (sessionId: string, key: string) => Promise<void>;
  onSendHerdr: (session: Session, paneId: string, text: string, isAgent: boolean) => Promise<void>;
  onLaunchAgent: (kind: AgentKind, worldPos?: { x: number; y: number }) => void;
  onOpenWindowMenu: (windowId: number, x: number, y: number) => void;
  onOpenCodeFinder: () => void;
}

/** Isolated live collaborative peer cursors overlay (zero re-renders on AgentCanvasStage!). */
const CanvasPeersOverlay = memo(function CanvasPeersOverlay({
  stageRect,
}: {
  stageRect: { x: number; y: number; width: number; height: number };
}) {
  const peers = usePeers();
  const active = peers.filter((p) => p.hasCursor);
  if (peers.length < 2 || active.length === 0) return null;

  return (
    <Box x={0} y={0} width={stageRect.width} height={stageRect.height} interactive={false}>
      <Group>
        {active.map((peer) => {
          const lx = Math.round(peer.x - stageRect.x);
          const ly = Math.round(peer.y - stageRect.y);
          if (lx < -40 || ly < -40 || lx > stageRect.width + 40 || ly > stageRect.height + 40) return null;
          return (
            <Box key={`canvas-peer-${peer.id}`} x={lx - 4} y={ly - 4} width={160} height={46} interactive={false}>
              <Group>
                <Box
                  x={0}
                  y={0}
                  width={26}
                  height={26}
                  interactive={false}
                  shaders={[{ id: `canvas-peer-arr-${peer.id}`, shader: peerArrowShader, uniforms: { fillCol: peer.color } }]}
                />
                <Box
                  x={16}
                  y={17}
                  height={20}
                  paddingX={8}
                  radius={999}
                  interactive={false}
                  alignItems="center"
                  justifyContent="center"
                  fill={peer.color}
                  border={{ width: 1.5, color: "#ffffffeb" }}
                >
                  <Text size={10} weight="bold" color="#ffffff">
                    {peer.name}
                  </Text>
                </Box>
              </Group>
            </Box>
          );
        })}
      </Group>
    </Box>
  );
});

export function AgentCanvasStage({
  active,
  codeWeb,
  stageRect,
  compact,
  isDark,
  themePreset,
  accent,
  repoTitle,
  branchLabel,
  activeFilePath,
  activeRepoRoot,
  windows,
  windowMetaById,
  herdrCards,
  telemetries,
  sessionDirs,
  workingSince,
  nowTick,
  activeCardId,
  modalCoveringStage,
  camera,
  cards,
  nativeChatTabs,
  chatSourceByTab,
  onChangeCamera,
  onChangeCards,
  onFocusCard,
  onCloseWindow,
  onToggleChatMode,
  onSelectChatSource,
  onOpenFileFromTranscript,
  onCopyText,
  onSendAgentPrompt,
  onSendAgentKey,
  onSendHerdr,
  onLaunchAgent,
  onOpenWindowMenu,
  onOpenCodeFinder,
}: AgentCanvasStageProps) {
  const p = getShellPalette(themePreset);

  const [panning, setPanning] = useState(false);
  const panRef = useRef<{
    sx: number;
    sy: number;
    lastX: number;
    lastY: number;
    lastAt: number;
    vx: number;
    vy: number;
    moved: number;
  } | null>(null);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const cardDragRef = useRef<{
    id: string;
    sx: number;
    sy: number;
    rawX: number;
    rawY: number;
    lastX: number;
    lastY: number;
    tapToFly?: boolean;
    moved: boolean;
  } | null>(null);
  const [resizingCardId, setResizingCardId] = useState<string | null>(null);
  const cardResizeRef = useRef<{ id: string; lastX: number; lastY: number } | null>(null);
  const lastHeaderClickRef = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  const lastBackdropClickRef = useRef<{ x: number; y: number; at: number }>({ x: 0, y: 0, at: 0 });
  const [activeGuides, setActiveGuides] = useState<AlignmentGuide[]>([]);
  const [quickMenu, setQuickMenu] = useState<{ sx: number; sy: number; wx: number; wy: number } | null>(null);
  const [minimapDragging, setMinimapDragging] = useState(false);
  const minimapDragBoundsRef = useRef<{ minX: number; minY: number; s: number; ox: number; oy: number } | null>(null);
  const [gesturing, setGesturing] = useState(false);
  const [wheelActive, setWheelActive] = useState(false);
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const stageRectRef = useRef(stageRect);
  stageRectRef.current = stageRect;
  const pinchRef = useRef<{
    startZoom: number;
    mx: number;
    my: number;
    vx: number;
    vy: number;
    lastAt: number;
  } | null>(null);
  const swipeRef = useRef<VelocityState | null>(null);
  const tapFlyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPendingTimers = () => {
    if (tapFlyTimerRef.current) {
      clearTimeout(tapFlyTimerRef.current);
      tapFlyTimerRef.current = null;
    }
    if (flingTimerRef.current) {
      clearTimeout(flingTimerRef.current);
      flingTimerRef.current = null;
    }
    if (wheelTimerRef.current) {
      clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
  };

  const resetAllInteractions = () => {
    cancelPendingTimers();
    panRef.current = null;
    cardDragRef.current = null;
    cardResizeRef.current = null;
    minimapDragBoundsRef.current = null;
    pinchRef.current = null;
    swipeRef.current = null;
    setPanning(false);
    setDraggingCardId(null);
    setResizingCardId(null);
    setMinimapDragging(false);
    setGesturing(false);
    setWheelActive(false);
    setActiveGuides([]);
    setQuickMenu(null);
  };

  const interacting =
    active &&
    (panning || draggingCardId !== null || resizingCardId !== null || minimapDragging || gesturing || wheelActive);

  // Clear all interaction states whenever Canvas deactivates, a modal opens, or the component unmounts
  useEffect(() => {
    if (!active || modalCoveringStage) resetAllInteractions();
  }, [active, modalCoveringStage]);

  useEffect(() => () => cancelPendingTimers(), []);

  const bumpWheelActive = () => {
    setWheelActive(true);
    if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = setTimeout(() => {
      wheelTimerRef.current = null;
      setWheelActive(false);
    }, 120);
  };

  const tx = stageRect.width * 0.5 - camera.cx * camera.zoom;
  const ty = stageRect.height * 0.5 - camera.cy * camera.zoom;

  const winById = useMemo(() => {
    const m = new Map<number, WindowInfo>();
    for (const w of windows) m.set(w.id, w);
    return m;
  }, [windows]);

  const herdrByKey = useMemo(() => {
    const m = new Map<string, CanvasHerdrCardItem>();
    for (const h of herdrCards) m.set(h.key, h);
    return m;
  }, [herdrCards]);

  // All card IDs currently alive on this canvas (Code + Wayland Agents + Herdr Panes)
  const liveCardIds = useMemo(() => {
    const ids: string[] = ["code"];
    for (const w of windows) ids.push(`win:${w.id}`);
    for (const h of herdrCards) ids.push(`herdr:${h.key}`);
    return ids;
  }, [windows, herdrCards]);

  useEffect(() => {
    if (draggingCardId && !liveCardIds.includes(draggingCardId)) {
      cardDragRef.current = null;
      setDraggingCardId(null);
      setActiveGuides([]);
    }
    if (resizingCardId && !liveCardIds.includes(resizingCardId)) {
      cardResizeRef.current = null;
      setResizingCardId(null);
    }
  }, [liveCardIds, draggingCardId, resizingCardId]);

  const cardEntries = useMemo(() => {
    const list: Array<{ id: string; rect: CanvasCardRect }> = [];
    for (const id of liveCardIds) {
      const r = cards[id] ?? (id === "code" ? defaultCodeCardRect() : { x: 100, y: -220, w: 580, h: 440, z: 2 });
      list.push({ id, rect: r });
    }
    return list.sort((a, b) => a.rect.z - b.rect.z);
  }, [liveCardIds, cards]);

  const bringToFront = (id: string) => {
    onFocusCard(id);
    onChangeCards((prev) => raiseCanvasCardZ(prev, id));
  };

  const flyToCard = (id: string) => {
    const r = cardsRef.current[id] ?? (id === "code" ? defaultCodeCardRect() : null);
    if (!r) return;
    const sr = stageRectRef.current;
    bringToFront(id);
    const padX = compact ? 24 : 72;
    const padTop = 28;
    const padBottom = 84;
    const targetZoom = Number(
      Math.max(
        CANVAS_MIN_ZOOM,
        Math.min(
          1.0,
          Math.min(
            Math.max(120, sr.width - padX * 2) / Math.max(200, r.w),
            Math.max(120, sr.height - padTop - padBottom) / Math.max(200, r.h),
          ),
        ),
      ).toFixed(3),
    );
    onChangeCamera({
      cx: r.x + r.w * 0.5,
      cy: r.y + r.h * 0.5 + ((padBottom - padTop) * 0.35) / targetZoom,
      zoom: targetZoom,
    });
  };

  const applyMomentumGlide = (vx: number, vy: number, factor: number) => {
    onChangeCamera((prev) => {
      const z = Math.max(CANVAS_MIN_ZOOM, prev.zoom);
      return {
        ...prev,
        cx: prev.cx - (vx * factor) / z,
        cy: prev.cy - (vy * factor) / z,
      };
    });
  };

  const handleHeaderDown = (id: string, rect: CanvasCardRect, e: StagePointerEvent, tapToFly = false) => {
    if (e.button !== 272) return;
    e.stopPropagation();
    setQuickMenu(null);
    if (tapFlyTimerRef.current) {
      clearTimeout(tapFlyTimerRef.current);
      tapFlyTimerRef.current = null;
    }
    const now = Date.now();
    const isDouble = !tapToFly && lastHeaderClickRef.current.id === id && now - lastHeaderClickRef.current.at < 320;
    lastHeaderClickRef.current = isDouble ? { id: "", at: 0 } : { id, at: now };
    bringToFront(id);
    if (isDouble) {
      flyToCard(id);
      return;
    }
    cardDragRef.current = {
      id,
      sx: e.screenX,
      sy: e.screenY,
      rawX: rect.x,
      rawY: rect.y,
      lastX: e.screenX,
      lastY: e.screenY,
      tapToFly,
      moved: false,
    };
    setDraggingCardId(id);
  };

  const handleHeaderMove = (e: StagePointerEvent) => {
    const d = cardDragRef.current;
    if (!d) return;
    e.stopPropagation();
    if (!d.moved) {
      if (Math.hypot(e.screenX - d.sx, e.screenY - d.sy) < (d.tapToFly ? 7 : 2)) return;
      d.moved = true;
    }
    const dx = e.screenX - d.lastX;
    const dy = e.screenY - d.lastY;
    d.lastX = e.screenX;
    d.lastY = e.screenY;
    const z = Math.max(CANVAS_MIN_ZOOM, cameraRef.current.zoom);
    d.rawX += dx / z;
    d.rawY += dy / z;

    const curRect = cardsRef.current[d.id] ?? (d.id === "code" ? defaultCodeCardRect() : { x: d.rawX, y: d.rawY, w: 580, h: 440, z: 2 });
    const snapped = snapCardWithGuides(d.id, d.rawX, d.rawY, curRect.w, curRect.h, cardEntries, z);
    setActiveGuides(snapped.guides);

    onChangeCards((prev) => {
      const cur = prev[d.id] ?? curRect;
      return { ...prev, [d.id]: { ...cur, x: snapped.x, y: snapped.y } };
    });
  };

  const handleHeaderUp = () => {
    const d = cardDragRef.current;
    if (!d) return;
    cardDragRef.current = null;
    setDraggingCardId(null);
    setActiveGuides([]);

    if (d.tapToFly && !d.moved) {
      if (tapFlyTimerRef.current) clearTimeout(tapFlyTimerRef.current);
      const targetId = d.id;
      // Short 45ms debounce so a 2nd finger landing for pinch-zoom cancels tap-to-fly cleanly.
      tapFlyTimerRef.current = setTimeout(() => {
        tapFlyTimerRef.current = null;
        if (!pinchRef.current) flyToCard(targetId);
      }, 45);
    }
  };

  // Native 2-finger pinch-zoom + simultaneous 2-finger pan (touchscreen & trackpad)
  const handlePinchBegin = (e: StageGestureEvent) => {
    cancelPendingTimers();
    panRef.current = null;
    cardDragRef.current = null;
    cardResizeRef.current = null;
    minimapDragBoundsRef.current = null;
    swipeRef.current = null;
    setPanning(false);
    setDraggingCardId(null);
    setResizingCardId(null);
    setMinimapDragging(false);
    setWheelActive(false);
    const cx = stageRect.x + stageRect.width * 0.5;
    const cy = stageRect.y + stageRect.height * 0.5;
    pinchRef.current = {
      startZoom: cameraRef.current.zoom,
      mx: e.screenX ?? cx,
      my: e.screenY ?? cy,
      vx: 0,
      vy: 0,
      lastAt: Date.now(),
    };
    setGesturing(true);
  };

  const handlePinchUpdate = (e: StageGestureEvent) => {
    const g = pinchRef.current;
    if (!g) return;
    const prevMx = g.mx;
    const prevMy = g.my;
    const dx = e.dx || 0;
    const dy = e.dy || 0;
    const nextMx = prevMx + dx;
    const nextMy = prevMy + dy;
    stepVelocity(g, dx, dy, Date.now());
    g.mx = nextMx;
    g.my = nextMy;

    const targetZoom = Number(
      Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, g.startZoom * (e.scale || 1))).toFixed(3),
    );
    const centerX = stageRect.x + stageRect.width * 0.5;
    const centerY = stageRect.y + stageRect.height * 0.5;
    onChangeCamera((prev) => {
      const wx = prev.cx + (prevMx - centerX) / Math.max(CANVAS_MIN_ZOOM, prev.zoom);
      const wy = prev.cy + (prevMy - centerY) / Math.max(CANVAS_MIN_ZOOM, prev.zoom);
      return {
        cx: wx - (nextMx - centerX) / targetZoom,
        cy: wy - (nextMy - centerY) / targetZoom,
        zoom: targetZoom,
      };
    });
  };

  const handlePinchEnd = (e: StageGestureEvent) => {
    const g = pinchRef.current;
    pinchRef.current = null;
    setGesturing(false);
    if (!g || e.cancelled) return;
    if (Math.abs((e.scale || 1) - 1) < 0.08 && Math.hypot(g.vx, g.vy) >= 240 && Date.now() - g.lastAt < 85) {
      applyMomentumGlide(g.vx, g.vy, 0.13);
    }
  };

  // Native 3-finger trackpad swipe pan with momentum
  const handleSwipeBegin = () => {
    cancelPendingTimers();
    panRef.current = null;
    cardDragRef.current = null;
    cardResizeRef.current = null;
    minimapDragBoundsRef.current = null;
    pinchRef.current = null;
    setPanning(false);
    setDraggingCardId(null);
    setResizingCardId(null);
    setMinimapDragging(false);
    setWheelActive(false);
    swipeRef.current = { vx: 0, vy: 0, lastAt: Date.now() };
    setGesturing(true);
  };

  const handleSwipeUpdate = (e: StageGestureEvent) => {
    const s = swipeRef.current;
    if (!s) return;
    const dx = e.dx || 0;
    const dy = e.dy || 0;
    stepVelocity(s, dx, dy, Date.now());
    onChangeCamera((prev) => {
      const z = Math.max(CANVAS_MIN_ZOOM, prev.zoom);
      return { ...prev, cx: prev.cx - dx / z, cy: prev.cy - dy / z };
    });
  };

  const handleSwipeEnd = (e: StageGestureEvent) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    setGesturing(false);
    if (!s || e.cancelled) return;
    if (Math.hypot(s.vx, s.vy) >= 240 && Date.now() - s.lastAt < 85) {
      applyMomentumGlide(s.vx, s.vy, 0.14);
    }
  };

  // Mouse wheel / Super+wheel / Ctrl+wheel zooms smoothly around pointer without spring fight
  const handleZoomWheel = (e: StageWheelEvent) => {
    bumpWheelActive();
    const raw = e.discrete ? -e.discrete * 14 : -e.delta;
    const factor = Math.max(0.78, Math.min(1.28, Math.exp(raw * 0.0085)));
    onChangeCamera((prev) => {
      const nextZoom = Number(Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, prev.zoom * factor)).toFixed(3));
      if (Math.abs(nextZoom - prev.zoom) < 0.001) return prev;
      const lx = e.screenX - stageRect.x - stageRect.width * 0.5;
      const ly = e.screenY - stageRect.y - stageRect.height * 0.5;
      const wx = prev.cx + lx / prev.zoom;
      const wy = prev.cy + ly / prev.zoom;
      return {
        cx: wx - lx / nextZoom,
        cy: wy - ly / nextZoom,
        zoom: nextZoom,
      };
    });
  };

  const handleResizeDown = (id: string, _rect: CanvasCardRect, e: StagePointerEvent) => {
    if (e.button !== 272) return;
    e.stopPropagation();
    if (tapFlyTimerRef.current) {
      clearTimeout(tapFlyTimerRef.current);
      tapFlyTimerRef.current = null;
    }
    bringToFront(id);
    cardResizeRef.current = { id, lastX: e.screenX, lastY: e.screenY };
    setResizingCardId(id);
  };

  const handleResizeMove = (e: StagePointerEvent) => {
    const d = cardResizeRef.current;
    if (!d) return;
    e.stopPropagation();
    const dx = e.screenX - d.lastX;
    const dy = e.screenY - d.lastY;
    d.lastX = e.screenX;
    d.lastY = e.screenY;
    const z = Math.max(CANVAS_MIN_ZOOM, cameraRef.current.zoom);
    onChangeCards((prev) => {
      const cur = prev[d.id] ?? (d.id === "code" ? defaultCodeCardRect() : null);
      if (!cur) return prev;
      const nw = Math.max(340, Math.min(1600, Math.round(cur.w + dx / z)));
      const nh = Math.max(240, Math.min(1200, Math.round(cur.h + dy / z)));
      if (nw === cur.w && nh === cur.h) return prev;
      return { ...prev, [d.id]: { ...cur, w: nw, h: nh } };
    });
  };

  const handleResizeUp = () => {
    if (!cardResizeRef.current) return;
    cardResizeRef.current = null;
    setResizingCardId(null);
  };

  const stepZoom = (factor: number) => {
    onChangeCamera((prev) => {
      const nextZoom = Number(Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, prev.zoom * factor)).toFixed(3));
      return Math.abs(nextZoom - prev.zoom) < 0.001 ? prev : { ...prev, zoom: nextZoom };
    });
  };

  const fitAll = () => {
    onChangeCamera(computeFitCamera(cardEntries.map((c) => c.rect), stageRect.width, stageRect.height));
  };

  const tidyAll = () => {
    const laid = computeTidyCanvasLayout(liveCardIds);
    onChangeCards(laid);
    onChangeCamera(computeFitCamera(Object.values(laid), stageRect.width, stageRect.height));
  };

  // Spatial Minimap: strictly shown on comfortable desktop viewports (zero overlap with HUD or short screens)
  const showMinimap = !compact && stageRect.width >= 920 && stageRect.height >= 500;
  const minimapW = 176;
  const minimapH = 108;
  const minimapBounds = useMemo(() => {
    if (!showMinimap) return null;
    let minX = camera.cx - (stageRect.width * 0.5) / camera.zoom;
    let maxX = camera.cx + (stageRect.width * 0.5) / camera.zoom;
    let minY = camera.cy - (stageRect.height * 0.5) / camera.zoom;
    let maxY = camera.cy + (stageRect.height * 0.5) / camera.zoom;
    for (const { rect } of cardEntries) {
      minX = Math.min(minX, rect.x - 140);
      minY = Math.min(minY, rect.y - 140);
      maxX = Math.max(maxX, rect.x + rect.w + 140);
      maxY = Math.max(maxY, rect.y + rect.h + 140);
    }
    const spanW = Math.max(600, maxX - minX);
    const spanH = Math.max(400, maxY - minY);
    const s = Math.min((minimapW - 14) / spanW, (minimapH - 14) / spanH);
    const ox = (minimapW - spanW * s) * 0.5;
    const oy = (minimapH - spanH * s) * 0.5;
    return { minX, minY, s, ox, oy };
  }, [showMinimap, cardEntries, camera, stageRect.width, stageRect.height]);

  const jumpFromMinimap = (e: StagePointerEvent) => {
    const b = minimapDragBoundsRef.current ?? minimapBounds;
    if (!b) return;
    const lx = e.localX ?? minimapW * 0.5;
    const ly = e.localY ?? minimapH * 0.5;
    const wx = b.minX + (lx - b.ox) / b.s;
    const wy = b.minY + (ly - b.oy) / b.s;
    onChangeCamera((prev) => ({ ...prev, cx: wx, cy: wy }));
  };

  const birdEye = camera.zoom < 0.62;
  const gripSize = compact ? 34 : 26;

  // Build flat world children array: Z-sorted cards (including `<Group key="canvas-card-code">` wrapping persistent `<Web>`).
  // Both Dock (`!active`) and Canvas (`active`) render `<Group key="canvas-card-code">{codeWeb}</Group>` inside the exact same
  // flat child array under `<Group key="canvas-world">`, so toggling Dock <-> Canvas or changing Z-order NEVER unmounts `<Web>`.
  const worldNodes: ReactNode[] = !active
    ? [<Group key="canvas-card-code">{codeWeb}</Group>]
    : [
        ...cardEntries.map(({ id, rect }) => {
          const isCardFocused = activeCardId === id;
          const isMoving = draggingCardId === id || resizingCardId === id;
          const cardRadius = 10;
          const cardTransition = interacting || isMoving ? undefined : cardSpring;

          // --- CODE & DIFF VIEWER CARD (Atomic world-space Group framing persistent <Web> — zero desync, zero reload!) ---
          if (id === "code") {
            const fileShort = activeFilePath ? activeFilePath.split("/").pop() ?? activeFilePath : "Explorer";
            return (
              <Group key="canvas-card-code" x={rect.x} y={rect.y} transition={cardTransition}>
                <Box
                  key="code-frame"
                  x={0}
                  y={0}
                  width={rect.w}
                  height={rect.h}
                  radius={cardRadius}
                  fill={p.codeBg}
                  interactive={false}
                  border={{ width: isCardFocused ? 1.5 : 1, color: isCardFocused ? accent : p.hairline }}
                  shadow={{ y: isCardFocused ? 18 : 10, blur: isCardFocused ? 40 : 24, color: isDark ? "#00000066" : "#0f172a1e" }}
                />

                {/* Persistent real CodeMirror 6 <Web> at local (1, 35) — inherits exact parent matrix & spring! */}
                {codeWeb}

                {/* Draggable Card Header Bar */}
                <Box
                  key="code-header"
                  x={1}
                  y={1}
                  width={rect.w - 2}
                  height={CANVAS_CARD_HEADER_H}
                  clip
                  radius={cardRadius - 1}
                >
                  <Group>
                    <Box
                      x={0}
                      y={0}
                      width={rect.w - 2}
                      height={CANVAS_CARD_HEADER_H + 10}
                      paddingX={12}
                      paddingBottom={10}
                      flexDirection="row"
                      alignItems="center"
                      gap={8}
                      fill={p.bar}
                      scrollAxis="none"
                      cursor={draggingCardId === id ? "grabbing" : "grab"}
                      onPointerDown={(e: StagePointerEvent) => handleHeaderDown(id, rect, e)}
                      onPointerMove={handleHeaderMove}
                      onPointerUp={handleHeaderUp}
                    >
                      <Icon src={icons.code} size={13.5} tint={accent} />
                      <Text size={12} weight="bold" color={p.ink} maxLines={1} flexShrink={1} minWidth={0}>
                        {repoTitle}
                      </Text>
                      {branchLabel && (
                        <Text font="monospace" size={10.5} color={p.muted} maxLines={1} flexShrink={1} minWidth={0}>
                          {shortText(branchLabel, 16)}
                        </Text>
                      )}
                      <Text size={10.5} color={p.faint} maxLines={1} flexShrink={1} minWidth={0}>
                        {`· ${shortText(fileShort, 20)}`}
                      </Text>
                      <Spacer />
                      <Row
                        gap={2}
                        alignItems="center"
                        flexShrink={0}
                        onPointerDown={(e: StagePointerEvent) => e.stopPropagation()}
                      >
                        <Pressable
                          clearHoverOnPress
                          onPress={onOpenCodeFinder}
                          style={({ hovered }) => ({
                            height: 24,
                            paddingX: 7,
                            radius: 5,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 4,
                            fill: hovered ? p.hover : "#00000000",
                          })}
                        >
                          <Icon src={icons.search} size={11} tint={p.muted} />
                          <Text size={10} color={p.muted}>
                            Files
                          </Text>
                        </Pressable>
                        <Pressable
                          clearHoverOnPress
                          onPress={() => flyToCard(id)}
                          style={({ hovered }) => ({
                            height: 24,
                            paddingX: 7,
                            radius: 5,
                            alignItems: "center",
                            justifyContent: "center",
                            fill: hovered ? p.hover : "#00000000",
                          })}
                        >
                          <Text font="monospace" size={10} color={p.muted}>
                            Focus
                          </Text>
                        </Pressable>
                      </Row>
                    </Box>
                    <Rect x={0} y={CANVAS_CARD_HEADER_H - 1} width={rect.w - 2} height={1} fill={p.hairline} interactive={false} />
                  </Group>
                </Box>

                {/* Bird's-eye full-card touch/click shield */}
                {birdEye && (
                  <Rect
                    key="code-birdeye"
                    x={0}
                    y={0}
                    width={rect.w}
                    height={rect.h}
                    radius={cardRadius}
                    scrollAxis="none"
                    cursor={draggingCardId === id ? "grabbing" : "pointer"}
                    onPointerDown={(e: StagePointerEvent) => handleHeaderDown(id, rect, e, true)}
                    onPointerMove={handleHeaderMove}
                    onPointerUp={handleHeaderUp}
                  />
                )}

                {/* Bottom-Right Resize Grip */}
                <Box
                  key="code-resize"
                  x={rect.w - gripSize}
                  y={rect.h - gripSize}
                  width={gripSize}
                  height={gripSize}
                  alignItems="center"
                  justifyContent="center"
                  scrollAxis="none"
                  cursor="nwse-resize"
                  onPointerDown={(e: StagePointerEvent) => handleResizeDown(id, rect, e)}
                  onPointerMove={handleResizeMove}
                  onPointerUp={handleResizeUp}
                >
                  <Box width={7} height={7} radius={2} fill={resizingCardId === id ? accent : p.faint} />
                </Box>
              </Group>
            );
          }

          // --- REAL WAYLAND AGENT / APP WINDOW CARD ---
          if (id.startsWith("win:")) {
            const winId = Number(id.slice(4));
            const win = winById.get(winId);
            if (!win) return null;
            const info = parseAgentAppId(win.appId, win.title);
            const meta = windowMetaById.get(win.id);
            const effectiveKind: AgentKind = meta?.kind ?? info.kind;
            const pers = AGENT_PERSONAS[effectiveKind];
            const cardLabel = meta?.label ?? (info.kind !== "app" ? pers.shortName : shortText(win.title || win.appId || "Window", 20));
            const sid = meta?.sessionId ?? info.sessionId;
            const tel = sid ? telemetries[sid] : undefined;
            const st = tel?.status ?? "ready";
            const stCol = statusColor(st);
            const cwd = tel?.cwd || (sid ? sessionDirs[sid] : "") || activeRepoRoot;
            const isChatMode = Boolean(nativeChatTabs[id]) && info.kind !== "app";
            const needsApproval = st === "needs_input" && Boolean(sid);
            const showTopApproval = needsApproval && !isChatMode;
            const attH = showTopApproval ? 40 : 0;
            const bodyH = Math.max(100, rect.h - CANVAS_CARD_HEADER_H - 1 - attH);
            const started = sid ? workingSince[sid] : undefined;
            const statusBadge =
              st === "working" && started
                ? `${statusLabel(st)} · ${formatElapsed(nowTick - started)}`
                : statusLabel(st);
            const borderCol = needsApproval
              ? "#f59e0b"
              : isCardFocused
                ? pers.accent
                : st === "working"
                  ? `${pers.accent}99`
                  : p.hairline;

            return (
              <Box
                key={`canvas-card-${id}`}
                x={rect.x}
                y={rect.y}
                width={rect.w}
                height={rect.h}
                radius={cardRadius}
                clip
                fill={p.panel}
                border={{ width: needsApproval || isCardFocused ? (birdEye ? 2.5 : 1.5) : 1, color: borderCol }}
                shadow={{ y: isCardFocused ? 18 : 10, blur: isCardFocused ? 40 : 24, color: isDark ? "#00000068" : "#0f172a20" }}
                transition={cardTransition}
                onPointerDown={() => bringToFront(id)}
              >
                  <Group>
                    {/* Card Header (Drag to move, double-click to fly-to) */}
                    <Box
                      x={0}
                      y={0}
                      width={rect.w}
                      height={CANVAS_CARD_HEADER_H}
                      paddingX={11}
                      flexDirection="row"
                      alignItems="center"
                      gap={7}
                      fill={p.bar}
                      scrollAxis="none"
                      cursor={draggingCardId === id ? "grabbing" : "grab"}
                      onPointerDown={(e: StagePointerEvent) => {
                        if (e.button === 273) {
                          e.stopPropagation();
                          onOpenWindowMenu(win.id, e.screenX, e.screenY);
                          return;
                        }
                        handleHeaderDown(id, rect, e);
                      }}
                      onPointerMove={handleHeaderMove}
                      onPointerUp={handleHeaderUp}
                    >
                      <StatusDot color={stCol} pulse={st === "working" || st === "needs_input"} size={7} />
                      <Icon src={PERSONA_ICONS[effectiveKind]} size={13.5} tint={pers.accent} />
                      <Text size={12} weight="bold" color={p.ink} maxLines={1}>
                        {cardLabel}
                      </Text>
                      <Text size={10.5} color={p.muted} maxLines={1} flexShrink={1}>
                        {compactPath(cwd)}
                      </Text>
                      <Spacer />
                      <Box
                        paddingX={6}
                        height={18}
                        radius={999}
                        alignItems="center"
                        justifyContent="center"
                        fill={needsApproval ? "#f59e0b28" : st === "working" ? `${pers.accent}22` : p.elevated}
                      >
                        <Text
                          font="monospace"
                          size={9.5}
                          weight="bold"
                          color={needsApproval ? (isDark ? "#fbbf24" : "#b45309") : st === "working" ? pers.accent : p.muted}
                          maxLines={1}
                        >
                          {statusBadge}
                        </Text>
                      </Box>
                      <Row
                        gap={2}
                        alignItems="center"
                        flexShrink={0}
                        onPointerDown={(e: StagePointerEvent) => e.stopPropagation()}
                      >
                        {info.kind !== "app" && (
                          <Pressable
                            clearHoverOnPress
                            onPress={() => onToggleChatMode(id)}
                            style={({ hovered }) => ({
                              height: 24,
                              paddingX: 6,
                              radius: 5,
                              alignItems: "center",
                              justifyContent: "center",
                              fill: isChatMode ? p.selected : hovered ? p.hover : "#00000000",
                            })}
                          >
                            <Text font="monospace" size={9.5} weight={600} color={isChatMode ? p.ink : p.muted}>
                              {isChatMode ? "Term" : "Chat"}
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          clearHoverOnPress
                          onPress={() => onCloseWindow(win.id)}
                          style={({ hovered }) => ({
                            width: 24,
                            height: 24,
                            radius: 5,
                            alignItems: "center",
                            justifyContent: "center",
                            fill: hovered ? p.hover : "#00000000",
                          })}
                        >
                          <Icon src={icons.close} size={11} tint={p.muted} />
                        </Pressable>
                      </Row>
                    </Box>

                    <Rect x={0} y={CANVAS_CARD_HEADER_H} width={rect.w} height={1} fill={p.hairline} interactive={false} />

                    {/* Inline Approval Banner right on the Spatial Card (Terminal mode only; ChatView renders its own) */}
                    {showTopApproval && sid && (
                      <Box x={0} y={CANVAS_CARD_HEADER_H + 1} width={rect.w} height={attH}>
                        <AttentionBanner
                          line={tel?.attentionLine || `${pers.shortName} is waiting for input`}
                          busy={false}
                          compact={rect.w < 440}
                          isDark={isDark}
                          onApprove={() => void onSendAgentKey(sid, "y")}
                          onDeny={() => void onSendAgentKey(sid, "n")}
                          onStop={() => void onSendAgentKey(sid, "Escape")}
                        />
                      </Box>
                    )}

                    {/* Card Body: Native <AgentChatView> OR Real Wayland <Window> */}
                    {isChatMode ? (
                      <AgentChatView
                        x={0}
                        y={CANVAS_CARD_HEADER_H + 1 + attH}
                        width={rect.w}
                        height={bodyH}
                        persona={pers}
                        cwd={cwd}
                        tmuxSessionId={sid ?? undefined}
                        pinnedSessionId={tel?.pinnedTranscriptId ?? null}
                        preferLiveCli={effectiveKind === "shell"}
                        selectedSourceKey={chatSourceByTab[id] ?? "auto"}
                        onSelectSourceKey={(nextKey) => onSelectChatSource(id, nextKey)}
                        status={st}
                        attentionLine={tel?.attentionLine ?? null}
                        isDark={isDark}
                        themePreset={themePreset}
                        compact={rect.w < 460}
                        onOpenFile={onOpenFileFromTranscript}
                        onCopyText={onCopyText}
                        onSendPrompt={async (text) => {
                          if (sid) await onSendAgentPrompt(sid, text);
                        }}
                        onSendKey={async (key) => {
                          if (sid) await onSendAgentKey(sid, key);
                        }}
                      />
                    ) : (
                      <Box x={0} y={CANVAS_CARD_HEADER_H + 1 + attH} width={rect.w} height={bodyH} clip>
                        <Window
                          window={win.id}
                          x={0}
                          y={0}
                          width={rect.w}
                          height={bodyH}
                          radius={0}
                          tiled
                          interactive={!modalCoveringStage && !interacting}
                          onPointerDown={(e: StagePointerEvent) => {
                            e.stopPropagation();
                            bringToFront(id);
                          }}
                          onActivateRequest={() => bringToFront(id)}
                        />
                      </Box>
                    )}

                    {/* Bird's-eye full-card touch/click shield: tap zooms into card, drag moves it effortlessly */}
                    {birdEye && (
                      <Rect
                        x={0}
                        y={0}
                        width={rect.w}
                        height={rect.h}
                        radius={cardRadius}
                        scrollAxis="none"
                        cursor={draggingCardId === id ? "grabbing" : "pointer"}
                        onPointerDown={(e: StagePointerEvent) => handleHeaderDown(id, rect, e, true)}
                        onPointerMove={handleHeaderMove}
                        onPointerUp={handleHeaderUp}
                      />
                    )}

                    {/* Bottom-Right Resize Grip */}
                    <Box
                      x={rect.w - gripSize}
                      y={rect.h - gripSize}
                      width={gripSize}
                      height={gripSize}
                      alignItems="center"
                      justifyContent="center"
                      scrollAxis="none"
                      cursor="nwse-resize"
                      onPointerDown={(e: StagePointerEvent) => handleResizeDown(id, rect, e)}
                      onPointerMove={handleResizeMove}
                      onPointerUp={handleResizeUp}
                    >
                      <Box width={7} height={7} radius={2} fill={resizingCardId === id ? accent : p.faint} />
                    </Box>
                  </Group>
                </Box>
              );
            }

            // --- HERDR PANE SPATIAL CARD ---
            if (id.startsWith("herdr:")) {
              const key = id.slice(6);
              const h = herdrByKey.get(key);
              if (!h) return null;
              const pers = AGENT_PERSONAS[h.kind];
              const stCol = statusColor(h.status);
              const blocked = h.status === "blocked";
              const attH = blocked ? 40 : 0;
              const bodyH = Math.max(100, rect.h - CANVAS_CARD_HEADER_H - 1 - attH);

              return (
                <Box
                  key={`canvas-card-${id}`}
                  x={rect.x}
                  y={rect.y}
                  width={rect.w}
                  height={rect.h}
                  radius={cardRadius}
                  clip
                  fill={p.panel}
                  border={{ width: blocked || isCardFocused ? 1.5 : 1, color: blocked ? "#f59e0b" : isCardFocused ? pers.accent : p.hairline }}
                  shadow={{ y: 12, blur: 28, color: isDark ? "#00000060" : "#0f172a1c" }}
                  transition={cardTransition}
                  onPointerDown={() => bringToFront(id)}
                >
                  <Group>
                    <Box
                      x={0}
                      y={0}
                      width={rect.w}
                      height={CANVAS_CARD_HEADER_H}
                      paddingX={11}
                      flexDirection="row"
                      alignItems="center"
                      gap={7}
                      fill={p.bar}
                      scrollAxis="none"
                      cursor={draggingCardId === id ? "grabbing" : "grab"}
                      onPointerDown={(e: StagePointerEvent) => handleHeaderDown(id, rect, e)}
                      onPointerMove={handleHeaderMove}
                      onPointerUp={handleHeaderUp}
                    >
                      <StatusDot color={stCol} pulse={h.status === "working" || blocked} size={7} />
                      <Icon src={PERSONA_ICONS[h.kind]} size={13.5} tint={pers.accent} />
                      <Text size={12} weight="bold" color={p.ink} maxLines={1}>
                        {shortText(h.title, 22)}
                      </Text>
                      <Text size={10.5} color={p.muted} maxLines={1} flexShrink={1}>
                        {compactPath(h.cwd)}
                      </Text>
                      <Spacer />
                      <Text font="monospace" size={9.5} color={p.muted}>
                        {h.session.name}
                      </Text>
                    </Box>

                    <Rect x={0} y={CANVAS_CARD_HEADER_H} width={rect.w} height={1} fill={p.hairline} interactive={false} />

                    {blocked && (
                      <Box x={0} y={CANVAS_CARD_HEADER_H + 1} width={rect.w} height={attH}>
                        <AttentionBanner
                          line={`Herdr "${h.title}" needs confirmation`}
                          busy={false}
                          compact={rect.w < 440}
                          isDark={isDark}
                          onApprove={() => void onSendHerdr(h.session, h.paneId, "y", h.hasAgent)}
                          onDeny={() => void onSendHerdr(h.session, h.paneId, "n", h.hasAgent)}
                          onStop={() => void onSendHerdr(h.session, h.paneId, "Escape", h.hasAgent)}
                        />
                      </Box>
                    )}

                    {h.window ? (
                      <Box x={0} y={CANVAS_CARD_HEADER_H + 1 + attH} width={rect.w} height={bodyH} clip>
                        <Window
                          window={h.window.id}
                          x={0}
                          y={0}
                          width={rect.w}
                          height={bodyH}
                          radius={0}
                          tiled
                          interactive={!modalCoveringStage && !interacting}
                          onPointerDown={(e: StagePointerEvent) => {
                            e.stopPropagation();
                            bringToFront(id);
                          }}
                          onActivateRequest={() => bringToFront(id)}
                        />
                      </Box>
                    ) : (
                      <Column
                        x={0}
                        y={CANVAS_CARD_HEADER_H + 1 + attH}
                        width={rect.w}
                        height={bodyH}
                        alignItems="center"
                        justifyContent="center"
                        gap={6}
                        cursor="pointer"
                      >
                        <Text size={12} weight="bold" color={p.ink}>
                          {h.title}
                        </Text>
                        <Text size={10.5} color={p.muted}>
                          Click to attach live Herdr console
                        </Text>
                      </Column>
                    )}

                    {birdEye && (
                      <Rect
                        x={0}
                        y={0}
                        width={rect.w}
                        height={rect.h}
                        radius={cardRadius}
                        scrollAxis="none"
                        cursor={draggingCardId === id ? "grabbing" : "pointer"}
                        onPointerDown={(e: StagePointerEvent) => handleHeaderDown(id, rect, e, true)}
                        onPointerMove={handleHeaderMove}
                        onPointerUp={handleHeaderUp}
                      />
                    )}

                    <Box
                      x={rect.w - gripSize}
                      y={rect.h - gripSize}
                      width={gripSize}
                      height={gripSize}
                      alignItems="center"
                      justifyContent="center"
                      scrollAxis="none"
                      cursor="nwse-resize"
                      onPointerDown={(e: StagePointerEvent) => handleResizeDown(id, rect, e)}
                      onPointerMove={handleResizeMove}
                      onPointerUp={handleResizeUp}
                    >
                      <Box width={7} height={7} radius={2} fill={resizingCardId === id ? accent : p.faint} />
                    </Box>
                  </Group>
                </Box>
              );
            }

            return null;
          }),
        // Crisp Figma-style magnetic alignment laser guides (only visible while dragging a card!)
        ...activeGuides.map((g, idx) =>
          g.axis === "x" ? (
            <Rect
              key={`guide-x-${idx}`}
              x={g.pos}
              y={g.from}
              width={1.25 / Math.max(CANVAS_MIN_ZOOM, camera.zoom)}
              height={Math.max(1, g.to - g.from)}
              fill={`${accent}cc`}
              interactive={false}
            />
          ) : (
            <Rect
              key={`guide-y-${idx}`}
              x={g.from}
              y={g.pos}
              width={Math.max(1, g.to - g.from)}
              height={1.25 / Math.max(CANVAS_MIN_ZOOM, camera.zoom)}
              fill={`${accent}cc`}
              interactive={false}
            />
          ),
        ),
      ];

  return (
    <Box
      x={stageRect.x}
      y={stageRect.y}
      width={stageRect.width}
      height={stageRect.height}
      clip
    >
      <Group>
        {/* Layer 0: Infinite GPU Dot-Grid + 1-finger pan + momentum + touchpad scroll pan / mouse zoom */}
        {active && (
          <Box
            key="canvas-backdrop"
            x={0}
            y={0}
            width={stageRect.width}
            height={stageRect.height}
            scrollAxis="none"
            cursor={panning ? "grabbing" : "grab"}
            shaders={[
              {
                id: "agent-canvas-grid",
                shader: canvasGridShader,
                uniforms: {
                  light: isDark ? 0 : 1,
                  camX: camera.cx,
                  camY: camera.cy,
                  zoom: camera.zoom,
                  bg: p.bg,
                  accent,
                },
                transition: interacting ? undefined : cameraSpring,
              },
            ]}
            onPointerDown={(e: StagePointerEvent) => {
              if (modalCoveringStage) return;
              // Right-click anywhere on empty canvas opens the Spatial Quick-Create Popover at that exact world spot
              if (e.button === 273) {
                const lx = e.screenX - stageRect.x;
                const ly = e.screenY - stageRect.y;
                const wx = camera.cx + (lx - stageRect.width * 0.5) / Math.max(CANVAS_MIN_ZOOM, camera.zoom);
                const wy = camera.cy + (ly - stageRect.height * 0.5) / Math.max(CANVAS_MIN_ZOOM, camera.zoom);
                setQuickMenu({ sx: lx, sy: ly, wx, wy });
                return;
              }
              if (e.button !== 272) return;
              setQuickMenu(null);
              const now = Date.now();
              const prevTap = lastBackdropClickRef.current;
              const isDoubleEmpty =
                now - prevTap.at < 320 && Math.hypot(e.screenX - prevTap.x, e.screenY - prevTap.y) < 28;
              lastBackdropClickRef.current = isDoubleEmpty
                ? { x: 0, y: 0, at: 0 }
                : { x: e.screenX, y: e.screenY, at: now };
              if (isDoubleEmpty) {
                const lx = e.screenX - stageRect.x;
                const ly = e.screenY - stageRect.y;
                const wx = camera.cx + (lx - stageRect.width * 0.5) / Math.max(CANVAS_MIN_ZOOM, camera.zoom);
                const wy = camera.cy + (ly - stageRect.height * 0.5) / Math.max(CANVAS_MIN_ZOOM, camera.zoom);
                setQuickMenu({ sx: lx, sy: ly, wx, wy });
                return;
              }
              if (tapFlyTimerRef.current) {
                clearTimeout(tapFlyTimerRef.current);
                tapFlyTimerRef.current = null;
              }
              if (flingTimerRef.current) {
                clearTimeout(flingTimerRef.current);
                flingTimerRef.current = null;
              }
              panRef.current = {
                sx: e.screenX,
                sy: e.screenY,
                lastX: e.screenX,
                lastY: e.screenY,
                lastAt: now,
                vx: 0,
                vy: 0,
                moved: 0,
              };
              setPanning(true);
            }}
            onPointerMove={(e: StagePointerEvent) => {
              if (modalCoveringStage) return;
              const d = panRef.current;
              if (!d) return;
              const dx = e.screenX - d.lastX;
              const dy = e.screenY - d.lastY;
              stepVelocity(d, dx, dy, Date.now());
              d.lastX = e.screenX;
              d.lastY = e.screenY;
              d.moved = Math.hypot(e.screenX - d.sx, e.screenY - d.sy);
              onChangeCamera((prev) => {
                const z = Math.max(CANVAS_MIN_ZOOM, prev.zoom);
                return { ...prev, cx: prev.cx - dx / z, cy: prev.cy - dy / z };
              });
            }}
            onPointerUp={() => {
              const d = panRef.current;
              if (!d) return;
              panRef.current = null;
              setPanning(false);
              const speed = Math.hypot(d.vx, d.vy);
              if (d.moved >= 24 && speed >= 220 && Date.now() - d.lastAt < 85 && !pinchRef.current) {
                const vx = d.vx;
                const vy = d.vy;
                // 20ms defer so a 2-finger pinch cancelling this slot cancels the fling cleanly
                flingTimerRef.current = setTimeout(() => {
                  flingTimerRef.current = null;
                  if (!pinchRef.current && !panRef.current) applyMomentumGlide(vx, vy, 0.14);
                }, 20);
              }
            }}
            onWheel={(e: StageWheelEvent) => {
              if (modalCoveringStage) return;
              if (e.source === "finger") {
                bumpWheelActive();
                onChangeCamera((prev) => {
                  const z = Math.max(CANVAS_MIN_ZOOM, prev.zoom);
                  return e.orientation === "horizontal"
                    ? { ...prev, cx: prev.cx + e.delta / z }
                    : { ...prev, cy: prev.cy + e.delta / z };
                });
                return;
              }
              handleZoomWheel(e);
            }}
          />
        )}

        {/* Layer 1: Single Atomic World Plane (Z-sorted Cards including persistent Code <Web>) */}
        <Group
          key="canvas-world"
          originX={0}
          originY={0}
          transform={active ? [translate(tx, ty), scale(camera.zoom)] : undefined}
          transition={active && !interacting ? cameraSpring : undefined}
        >
          {worldNodes}
        </Group>

        {/* Layer 2: Minimal Floating Canvas HUD (Bottom-Center: Spawn Agents + Fit + Tidy + Zoom) */}
        {active && (() => {
          const hudW = compact ? Math.min(stageRect.width - 20, 340) : 458;
          const hudH = 40;
          const hudX = Math.round((stageRect.width - hudW) * 0.5);
          const hudY = stageRect.height - hudH - 14;
          return (
            <Row
              x={hudX}
              y={hudY}
              width={hudW}
              height={hudH}
              paddingX={10}
              gap={6}
              radius={12}
              alignItems="center"
              scrollAxis="none"
              fill={p.bar}
              border={{ width: 1, color: p.hairline }}
              shadow={{ y: 8, blur: 24, color: isDark ? "#00000066" : "#0f172a1c" }}
            >
              {/* Quick-launch agents directly onto canvas */}
              {!compact && (
                <>
                  <Row gap={2} alignItems="center">
                    {LAUNCHABLE_PERSONAS.map((persona) => (
                      <Pressable
                        key={persona.id}
                        clearHoverOnPress
                        onPress={() => onLaunchAgent(persona.id)}
                        style={({ hovered }) => ({
                          width: 28,
                          height: 28,
                          radius: 7,
                          alignItems: "center",
                          justifyContent: "center",
                          fill: hovered ? p.hover : "#00000000",
                        })}
                      >
                        <Icon src={PERSONA_ICONS[persona.id]} size={13.5} tint={persona.accent} />
                      </Pressable>
                    ))}
                  </Row>
                  <Rect width={1} height={18} fill={p.hairline} />
                </>
              )}

              <Pressable
                clearHoverOnPress
                onPress={fitAll}
                style={({ hovered }) => ({
                  height: 26,
                  paddingX: 9,
                  radius: 6,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? p.hover : "#00000000",
                })}
              >
                <Text size={11} weight={600} color={p.ink}>
                  Fit
                </Text>
              </Pressable>
              <Pressable
                clearHoverOnPress
                onPress={tidyAll}
                style={({ hovered }) => ({
                  height: 26,
                  paddingX: 9,
                  radius: 6,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? p.hover : "#00000000",
                })}
              >
                <Text size={11} weight={600} color={p.ink}>
                  Tidy
                </Text>
              </Pressable>

              <Spacer />

              <Row gap={2} alignItems="center">
                <Pressable
                  clearHoverOnPress
                  onPress={() => stepZoom(0.82)}
                  style={({ hovered }) => ({
                    width: 28,
                    height: 28,
                    radius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? p.hover : "#00000000",
                  })}
                >
                  <Text font="monospace" size={13} weight="bold" color={p.muted}>
                    -
                  </Text>
                </Pressable>
                <Pressable
                  clearHoverOnPress
                  onPress={() => onChangeCamera((prev) => ({ ...prev, zoom: 1.0 }))}
                  style={({ hovered }) => ({
                    height: 28,
                    paddingX: 7,
                    radius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? p.hover : "#00000000",
                  })}
                >
                  <Text font="monospace" size={10.5} weight="bold" color={p.ink}>
                    {`${Math.round(camera.zoom * 100)}%`}
                  </Text>
                </Pressable>
                <Pressable
                  clearHoverOnPress
                  onPress={() => stepZoom(1.22)}
                  style={({ hovered }) => ({
                    width: 28,
                    height: 28,
                    radius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? p.hover : "#00000000",
                  })}
                >
                  <Text font="monospace" size={13} weight="bold" color={p.muted}>
                    +
                  </Text>
                </Pressable>
              </Row>
            </Row>
          );
        })()}

        {/* Layer 3: Interactive Spatial Minimap (Bottom-Right, strictly on comfortable desktop viewports) */}
        {active && showMinimap && minimapBounds && (() => {
          const activeBounds = minimapDragBoundsRef.current ?? minimapBounds;
          const mx = stageRect.width - minimapW - 14;
          const my = stageRect.height - minimapH - 14;
          const vpW = stageRect.width / camera.zoom;
          const vpH = stageRect.height / camera.zoom;
          const vpX = camera.cx - vpW * 0.5;
          const vpY = camera.cy - vpH * 0.5;
          const vx = activeBounds.ox + (vpX - activeBounds.minX) * activeBounds.s;
          const vy = activeBounds.oy + (vpY - activeBounds.minY) * activeBounds.s;
          const vw = Math.max(12, vpW * activeBounds.s);
          const vh = Math.max(8, vpH * activeBounds.s);

          return (
            <Box
              x={mx}
              y={my}
              width={minimapW}
              height={minimapH}
              radius={10}
              clip
              scrollAxis="none"
              fill={p.bar}
              border={{ width: 1, color: p.hairline }}
              shadow={{ y: 8, blur: 20, color: isDark ? "#00000060" : "#0f172a18" }}
              cursor="pointer"
              onPointerDown={(e: StagePointerEvent) => {
                if (e.button !== 272) return;
                e.stopPropagation();
                minimapDragBoundsRef.current = minimapBounds;
                setMinimapDragging(true);
                jumpFromMinimap(e);
              }}
              onPointerMove={(e: StagePointerEvent) => {
                if (!minimapDragBoundsRef.current) return;
                e.stopPropagation();
                jumpFromMinimap(e);
              }}
              onPointerUp={() => {
                minimapDragBoundsRef.current = null;
                setMinimapDragging(false);
              }}
            >
              <Group interactive={false}>
                {cardEntries.map(({ id, rect }) => {
                  const rx = activeBounds.ox + (rect.x - activeBounds.minX) * activeBounds.s;
                  const ry = activeBounds.oy + (rect.y - activeBounds.minY) * activeBounds.s;
                  const rw = Math.max(5, rect.w * activeBounds.s);
                  const rh = Math.max(4, rect.h * activeBounds.s);
                  let fillCol = id === "code" ? `${accent}88` : isDark ? "#64748b88" : "#94a3b888";
                  if (id.startsWith("win:")) {
                    const win = winById.get(Number(id.slice(4)));
                    if (win) {
                      const meta = windowMetaById.get(win.id);
                      const parsed = parseAgentAppId(win.appId, win.title);
                      const sid = meta?.sessionId ?? parsed.sessionId;
                      const tel = sid ? telemetries[sid] : undefined;
                      fillCol =
                        tel?.status === "needs_input"
                          ? "#f59e0bcc"
                          : `${meta?.accent ?? AGENT_PERSONAS[parsed.kind].accent}aa`;
                    }
                  } else if (id.startsWith("herdr:")) {
                    const h = herdrByKey.get(id.slice(6));
                    if (h) {
                      fillCol = h.status === "blocked" ? "#f59e0bcc" : `${AGENT_PERSONAS[h.kind].accent}aa`;
                    }
                  }
                  return <Box key={`mm-${id}`} x={rx} y={ry} width={rw} height={rh} radius={2} fill={fillCol} />;
                })}
                <Box
                  x={vx}
                  y={vy}
                  width={vw}
                  height={vh}
                  radius={3}
                  fill={`${accent}14`}
                  border={{ width: 1.2, color: accent }}
                />
              </Group>
            </Box>
          );
        })()}

        {/* Layer 3B: Right-Click / Double-Click Spatial Quick-Create Popover */}
        {active && quickMenu && (() => {
          const popW = 216;
          const popH = 112;
          const px = Math.max(10, Math.min(stageRect.width - popW - 10, Math.round(quickMenu.sx - popW * 0.5)));
          const py = Math.max(10, Math.min(stageRect.height - popH - 66, Math.round(quickMenu.sy - 18)));
          return (
            <Column
              key="canvas-quick-menu"
              x={px}
              y={py}
              width={popW}
              padding={8}
              gap={6}
              radius={12}
              scrollAxis="none"
              fill={p.bar}
              border={{ width: 1, color: p.hairline }}
              shadow={{ y: 12, blur: 32, color: isDark ? "#00000080" : "#0f172a28" }}
            >
              <Box paddingX={4}>
                <Text size={10} weight="bold" color={p.faint}>
                  SPAWN HERE
                </Text>
              </Box>
              <Row gap={4} alignItems="center" justifyContent="space-between">
                {LAUNCHABLE_PERSONAS.map((persona) => (
                  <Pressable
                    key={`qm-${persona.id}`}
                    clearHoverOnPress
                    onPress={() => {
                      const { wx, wy } = quickMenu;
                      setQuickMenu(null);
                      onLaunchAgent(persona.id, { x: wx, y: wy });
                    }}
                    style={({ hovered }) => ({
                      width: 34,
                      height: 32,
                      radius: 7,
                      alignItems: "center",
                      justifyContent: "center",
                      fill: hovered ? p.hover : p.panel,
                      border: { width: 1, color: hovered ? persona.accent : p.hairline },
                    })}
                  >
                    <Icon src={PERSONA_ICONS[persona.id]} size={14} tint={persona.accent} />
                  </Pressable>
                ))}
              </Row>
              <Row gap={6}>
                <Pressable
                  clearHoverOnPress
                  onPress={() => {
                    setQuickMenu(null);
                    fitAll();
                  }}
                  style={({ hovered }) => ({
                    flexGrow: 1,
                    height: 26,
                    radius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? p.hover : p.panel,
                  })}
                >
                  <Text size={10.5} weight={600} color={p.muted}>
                    Fit All
                  </Text>
                </Pressable>
                <Pressable
                  clearHoverOnPress
                  onPress={() => {
                    setQuickMenu(null);
                    tidyAll();
                  }}
                  style={({ hovered }) => ({
                    flexGrow: 1,
                    height: 26,
                    radius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? p.hover : p.panel,
                  })}
                >
                  <Text size={10.5} weight={600} color={p.muted}>
                    Tidy
                  </Text>
                </Pressable>
              </Row>
            </Column>
          );
        })()}

        {/* Layer 4: Live Multi-User Remote Cursors */}
        {active && <CanvasPeersOverlay stageRect={stageRect} />}

        {/* Native Touch & Trackpad Gesture Bindings (activates compositor 2-finger pinch + 2-finger pan in src/input.c!) */}
        {active && !modalCoveringStage && (
          <>
            <GestureBinding
              gesture="pinch"
              fingers={2}
              onBegin={handlePinchBegin}
              onUpdate={handlePinchUpdate}
              onEnd={handlePinchEnd}
            />
            <GestureBinding
              gesture="swipe"
              fingers={3}
              onBegin={handleSwipeBegin}
              onUpdate={handleSwipeUpdate}
              onEnd={handleSwipeEnd}
            />
            <WheelBinding modifiers="super" onWheel={handleZoomWheel} />
            <WheelBinding modifiers="ctrl" onWheel={handleZoomWheel} />
          </>
        )}
      </Group>
    </Box>
  );
}
