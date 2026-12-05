/**
 * Infinite Canvas Widgets & Spatial Geometry Helpers for the Hyprland & Omarchy Suite.
 *
 * Isolates `useCamera(outputName)` inside leaf components (`CanvasMinimap`, `CanvasHudPill`,
 * `CanvasAlignmentGuides`) so 60-120fps compositor panning & zooming never re-renders the
 * root desktop component and maintains 0% idle GPU cost.
 */
import { memo, useRef } from "react";
import {
  Group,
  Rect,
  Text,
  getCamera,
  instant,
  moveCamera,
  spring,
  useCamera,
  type OutputInfo,
  type Rectangle,
  type StagePointerEvent,
} from "proscenium";
import { Pressable, Row, Surface } from "proscenium/ui";
import type { Guide } from "../canvas/snapping.js";
import { crystalGlass } from "./glass.js";
import type { MaterialPalette, RiceArchitecture } from "./themes.js";
import type { ShellInsets } from "./Bars.js";

const MINIMAP_W = 204;
const MINIMAP_H = 128;
const MINIMAP_HEADER_H = 20;
const MINIMAP_PAD = 8;
const minimapTrack = spring({ duration: 0.16 });

export function unionRects(rects: readonly Rectangle[]): Rectangle | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/**
 * Compute camera `{ x, y, zoom }` framing all given world rectangles inside the
 * visible output area (respecting active shell insets & leaving room for the HUD pill).
 */
export function fitCameraToBoxes(
  boxes: readonly Rectangle[],
  outputW: number,
  outputH: number,
  insets: ShellInsets,
): { x: number; y: number; zoom: number } {
  const u = unionRects(boxes);
  if (!u) return { x: outputW / 2, y: outputH / 2, zoom: 1 };
  const availW = Math.max(320, outputW - insets.left - insets.right - 72);
  const availH = Math.max(240, outputH - insets.top - insets.bottom - 122);
  const rawZoom = Math.min(availW / u.width, availH / u.height);
  const zoom = Math.max(0.22, Math.min(1.0, Number(rawZoom.toFixed(3))));
  // Shift camera center slightly to account for asymmetric shell insets & bottom HUD pill
  const insetOffsetX = (insets.right - insets.left) / (2 * zoom);
  const insetOffsetY = (insets.bottom + 24 - insets.top) / (2 * zoom);
  return {
    x: u.x + u.width / 2 + insetOffsetX,
    y: u.y + u.height / 2 + insetOffsetY,
    zoom,
  };
}

/**
 * Arrange all windows into a crisp, balanced spatial grid centered around `(anchorX, anchorY)`.
 */
export function tidyCanvasGrid(
  ids: readonly number[],
  current: Record<number, Rectangle>,
  anchorX: number,
  anchorY: number,
  gap: number,
): Record<number, Rectangle> {
  if (ids.length === 0) return {};
  const cols = ids.length <= 2 ? ids.length : Math.ceil(Math.sqrt(ids.length));
  const spacing = Math.max(22, gap + 12);
  const rows: number[][] = [];
  for (let i = 0; i < ids.length; i += cols) {
    rows.push(ids.slice(i, i + cols));
  }

  const rowMetrics = rows.map((row) => {
    const boxes = row.map((id) => current[id] ?? { x: 0, y: 0, width: 640, height: 420 });
    const rowW = boxes.reduce((acc, b) => acc + b.width, 0) + spacing * Math.max(0, boxes.length - 1);
    const rowH = boxes.reduce((acc, b) => Math.max(acc, b.height), 0);
    return { row, boxes, rowW, rowH };
  });

  const totalH = rowMetrics.reduce((acc, m) => acc + m.rowH, 0) + spacing * Math.max(0, rowMetrics.length - 1);
  let y = Math.round(anchorY - totalH / 2);
  const next: Record<number, Rectangle> = {};

  for (const m of rowMetrics) {
    let x = Math.round(anchorX - m.rowW / 2);
    for (let i = 0; i < m.row.length; i++) {
      const id = m.row[i]!;
      const b = m.boxes[i]!;
      next[id] = {
        x,
        y: Math.round(y + (m.rowH - b.height) / 2),
        width: b.width,
        height: b.height,
      };
      x += b.width + spacing;
    }
    y += m.rowH + spacing;
  }
  return next;
}

/**
 * Find the nearest canvas window in a cardinal 2D direction from `fromId`.
 */
export function findNearestCanvasWindow(
  fromId: number | null,
  boxes: ReadonlyMap<number, Rectangle>,
  dir: "left" | "right" | "up" | "down",
): number | null {
  if (boxes.size === 0) return null;
  if (fromId === null || !boxes.has(fromId)) {
    return boxes.keys().next().value ?? null;
  }
  const src = boxes.get(fromId)!;
  const sx = src.x + src.width / 2;
  const sy = src.y + src.height / 2;

  let bestId: number | null = null;
  let bestScore = Infinity;

  for (const [id, box] of boxes) {
    if (id === fromId) continue;
    const dx = box.x + box.width / 2 - sx;
    const dy = box.y + box.height / 2 - sy;
    const primary =
      dir === "right" ? dx : dir === "left" ? -dx : dir === "down" ? dy : -dy;
    const cross = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    if (primary <= 16) continue;
    // Prefer windows aligned along the cardinal cone
    const score = primary + cross * 2.2;
    if (score < bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

/**
 * World-space magnetic alignment & gap dimension guides, rendered at a crisp
 * zoom-compensated screen pixel thickness whenever dragging a canvas window.
 */
export const CanvasAlignmentGuides = memo(function CanvasAlignmentGuides({
  outputName,
  guides,
  color,
}: {
  outputName: string;
  guides: readonly Guide[];
  color: string;
}) {
  const cam = useCamera(outputName);
  if (guides.length === 0) return null;
  const px = 1 / Math.max(0.15, cam?.zoom ?? 1);
  const lineW = 1.6 * px;
  const tick = 4.5 * px;
  const rects: Rectangle[] = [];

  for (const g of guides) {
    const { from, to } = g;
    const horizontal = Math.abs(from.y - to.y) < 0.5;
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    rects.push(
      horizontal
        ? { x, y: y - lineW / 2, width: Math.max(lineW, Math.abs(to.x - from.x)), height: lineW }
        : { x: x - lineW / 2, y, width: lineW, height: Math.max(lineW, Math.abs(to.y - from.y)) },
    );
    if (g.kind === "gap") {
      for (const end of [from, to]) {
        rects.push(
          horizontal
            ? { x: end.x - lineW / 2, y: end.y - tick, width: lineW, height: tick * 2 }
            : { x: end.x - tick, y: end.y - lineW / 2, width: tick * 2, height: lineW },
        );
      }
    }
  }

  return (
    <Group interactive={false}>
      {rects.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.width} height={r.height} fill={color} interactive={false} />
      ))}
    </Group>
  );
});

/**
 * Interactive themed Minimap for Infinite Canvas mode.
 * Lives inside `<Screen>` so it stays pinned in the bottom-right corner above any dock.
 * Click or drag anywhere on the minimap to pan the infinite canvas at 0ms lag!
 */
export const CanvasMinimap = memo(function CanvasMinimap({
  output,
  insets,
  rice,
  pal,
  places,
  showpiecePlaces,
  focusedId,
}: {
  output: OutputInfo;
  insets: ShellInsets;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  places: ReadonlyMap<number, Rectangle>;
  showpiecePlaces?: ReadonlyMap<string, Rectangle>;
  focusedId: number | null;
}) {
  const cam = useCamera(output.name);
  const draggingRef = useRef(false);
  if (!cam) return null;

  const sharp = rice.windowRadius === 0;
  const isGlass = rice.id === "hyprglass";
  const mapR = sharp ? 0 : isGlass ? 16 : 12;

  const mapX = Math.round(output.width - insets.right - MINIMAP_W - 14);
  const mapY = Math.round(output.height - insets.bottom - MINIMAP_H - 14);

  const view: Rectangle = {
    x: cam.x - output.width / 2 / cam.zoom,
    y: cam.y - output.height / 2 / cam.zoom,
    width: output.width / cam.zoom,
    height: output.height / cam.zoom,
  };

  // Pad world bounds slightly so windows near edges never kiss the border
  const spList = showpiecePlaces ? [...showpiecePlaces.values()] : [];
  const rawBounds = unionRects([...places.values(), ...spList, view]) ?? view;
  const padWorld = Math.max(120, Math.max(rawBounds.width, rawBounds.height) * 0.08);
  const bounds: Rectangle = {
    x: rawBounds.x - padWorld,
    y: rawBounds.y - padWorld,
    width: rawBounds.width + padWorld * 2,
    height: rawBounds.height + padWorld * 2,
  };

  const innerW = MINIMAP_W - MINIMAP_PAD * 2;
  const innerH = MINIMAP_H - MINIMAP_HEADER_H - MINIMAP_PAD * 2;
  const sc = Math.min(innerW / bounds.width, innerH / bounds.height);
  const contentW = bounds.width * sc;
  const contentH = bounds.height * sc;
  const offsetX = MINIMAP_PAD + (innerW - contentW) / 2;
  const offsetY = MINIMAP_HEADER_H + MINIMAP_PAD + (innerH - contentH) / 2;

  const toMap = (box: Rectangle): Rectangle => ({
    x: offsetX + (box.x - bounds.x) * sc,
    y: offsetY + (box.y - bounds.y) * sc,
    width: Math.max(3, box.width * sc),
    height: Math.max(3, box.height * sc),
  });

  const panToPointer = (e: StagePointerEvent, immediate: boolean) => {
    const localX = e.screenX - mapX - offsetX;
    const localY = e.screenY - mapY - offsetY;
    const worldX = bounds.x + localX / sc;
    const worldY = bounds.y + localY / sc;
    moveCamera(
      { x: worldX, y: worldY },
      { output: output.name, transition: immediate ? instant : rice.motion.workspace },
    );
  };

  const mapMotion = draggingRef.current ? instant : minimapTrack;
  const viewRect = toMap(view);
  const relX = Math.round(cam.x - output.width / 2);
  const relY = Math.round(cam.y - output.height / 2);

  return (
    <Group x={mapX} y={mapY} initial={{ opacity: 0 }} exit={{ opacity: 0 }} transition={rice.motion.snappy}>
      {/* Interactive Minimap Surface */}
      <Rect
        x={0}
        y={0}
        width={MINIMAP_W}
        height={MINIMAP_H}
        radius={mapR}
        fill={isGlass ? "#ffffff08" : `${pal.bezel}e2`}
        border={{ width: 1, color: isGlass ? "#ffffff40" : pal.outlineVariant }}
        shadow={{ color: "#0000005c", blur: sharp ? 10 : 24, y: sharp ? 4 : 10 }}
        shaders={
          isGlass
            ? crystalGlass("canvas-minimap-glass", `${pal.bezel}b8`, { refract: 15, dispersion: 0.11, frost: 1.8 })
            : undefined
        }
        cursor="crosshair"
        onPointerDown={(e: StagePointerEvent) => {
          if (e.button !== 272) return;
          draggingRef.current = true;
          panToPointer(e, false);
        }}
        onPointerMove={(e: StagePointerEvent) => {
          if (draggingRef.current) panToPointer(e, true);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      />

      {/* Crisp Header Strip */}
      <Row
        x={10}
        y={0}
        width={MINIMAP_W - 20}
        height={MINIMAP_HEADER_H + 2}
        alignItems="center"
        justifyContent="space-between"
        interactive={false}
      >
        <Row alignItems="center" gap={5}>
          <Rect width={5} height={5} radius={sharp ? 0 : 2.5} fill={pal.primary} />
          <Text font="monospace" size={8.5} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
            {`MAP · ${places.size + spList.length} CARDS`}
          </Text>
        </Row>
        <Text font="monospace" size={8.5} lineHeight={1.1} color={pal.outline} maxLines={1}>
          {`${relX >= 0 ? "+" : ""}${relX}, ${relY >= 0 ? "+" : ""}${relY}`}
        </Text>
      </Row>
      <Rect x={8} y={MINIMAP_HEADER_H} width={MINIMAP_W - 16} height={1} fill={`${pal.outlineVariant}66`} interactive={false} />

      {/* Showpiece Studio Cards on Map */}
      {showpiecePlaces &&
        [...showpiecePlaces.entries()].map(([spId, box]) => {
          const m = toMap(box);
          return (
            <Rect
              key={`mm-sp-${spId}`}
              x={m.x}
              y={m.y}
              width={m.width}
              height={m.height}
              radius={sharp ? 0 : 2.5}
              fill={`${pal.secondary}66`}
              border={{ width: 1, color: `${pal.secondary}cc` }}
              interactive={false}
              transition={mapMotion}
            />
          );
        })}

      {/* Canvas Windows on Map */}
      {[...places.entries()].map(([id, box]) => {
        const m = toMap(box);
        const isFocused = id === focusedId;
        return (
          <Rect
            key={`mm-win-${id}`}
            x={m.x}
            y={m.y}
            width={m.width}
            height={m.height}
            radius={sharp ? 0 : 2.5}
            fill={isFocused ? `${pal.primary}88` : `${pal.containerHighest}cc`}
            border={{ width: 1, color: isFocused ? pal.primary : `${pal.outline}88` }}
            interactive={false}
            transition={mapMotion}
          />
        );
      })}

      {/* Live Viewport Frame */}
      <Rect
        x={viewRect.x}
        y={viewRect.y}
        width={viewRect.width}
        height={viewRect.height}
        radius={sharp ? 0 : 3}
        fill={`${pal.secondary}18`}
        border={{ width: 1.5, color: pal.secondary }}
        interactive={false}
        transition={mapMotion}
      />
    </Group>
  );
});

/**
 * Sleek bottom-center Infinite Canvas Control Pill (Zoom −/100%/+, Fit All, Center, Tidy Grid, Snap Guides, + Win).
 * Uses `useCamera(output.name)` internally so live zoom readout updates smoothly without re-rendering the root.
 */
export const CanvasHudPill = memo(function CanvasHudPill({
  output,
  insets,
  rice,
  pal,
  selectMode,
  guidesEnabled,
  magnetEnabled,
  latencyOn,
  onToggleSelect,
  onZoomStep,
  onResetZoom,
  onFitAll,
  onTidyGrid,
  onToggleGuides,
  onToggleMagnet,
  onToggleLatency,
  onSpawnWindow,
}: {
  output: OutputInfo;
  insets: ShellInsets;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  selectMode: boolean;
  guidesEnabled: boolean;
  magnetEnabled: boolean;
  latencyOn: boolean;
  onToggleSelect: () => void;
  onZoomStep: (factor: number) => void;
  onResetZoom: () => void;
  onFitAll: () => void;
  onTidyGrid: () => void;
  onToggleGuides: () => void;
  onToggleMagnet: () => void;
  onToggleLatency: () => void;
  onSpawnWindow: () => void;
}) {
  const cam = useCamera(output.name);
  const zoomPct = Math.round((cam?.zoom ?? getCamera(output.name)?.zoom ?? 1) * 100);
  const sharp = rice.windowRadius === 0;
  const isGlass = rice.id === "hyprglass";
  const pillR = sharp ? 0 : 14;
  const btnR = sharp ? 0 : 9;

  const usableX = insets.left;
  const usableW = Math.max(320, output.width - insets.left - insets.right);
  // Shift slightly left of the minimap if viewport is narrow so HUD pill & Minimap NEVER collide!
  const hudY = Math.round(output.height - insets.bottom - 38);
  const maxRightBeforeMinimap = output.width - insets.right - MINIMAP_W - 26;
  const hudAreaW = Math.min(usableW, Math.max(460, maxRightBeforeMinimap - usableX));

  return (
    <Row
      x={usableX}
      y={hudY}
      width={usableW > 960 ? usableW : hudAreaW}
      height={28}
      alignItems="center"
      justifyContent="center"
      interactive={false}
    >
      <Surface
        variant="glass"
        height={28}
        paddingX={9}
        gap={5}
        radius={pillR}
        fill={isGlass ? "#ffffff0a" : undefined}
        border={isGlass ? { width: 1, color: "#ffffff38" } : undefined}
        flexDirection="row"
        alignItems="center"
        shaders={
          isGlass
            ? crystalGlass("canvas-hud-glass", `${pal.bezel}b0`, { refract: 16, dispersion: 0.12, frost: 1.6 })
            : undefined
        }
      >
        <Row alignItems="center" gap={5} style={{ flexShrink: 0 }}>
          <Rect width={6} height={6} radius={sharp ? 0 : 3} fill={pal.primary} />
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1} style={{ flexShrink: 0 }}>
            CANVAS
          </Text>
        </Row>

        <Rect width={1} height={13} fill={pal.outlineVariant} />

        {/* Zoom − / 100% / + */}
        <Pressable
          onPress={() => onZoomStep(1 / 1.25)}
          style={({ hovered }) => ({
            width: 20,
            height: 19,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.containerHighest : pal.container,
            flexShrink: 0,
          })}
        >
          <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
            −
          </Text>
        </Pressable>

        <Pressable
          onPress={onResetZoom}
          style={({ hovered }) => ({
            width: 44,
            height: 19,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1}>
            {`${zoomPct}%`}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => onZoomStep(1.25)}
          style={({ hovered }) => ({
            width: 20,
            height: 19,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.containerHighest : pal.container,
            flexShrink: 0,
          })}
        >
          <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
            +
          </Text>
        </Pressable>

        <Rect width={1} height={13} fill={pal.outlineVariant} />

        {/* Select Mode (Tap windows or drag box to Stack / Create Hypr or Niri Room!) */}
        <Pressable
          onPress={onToggleSelect}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: selectMode ? pal.primary : hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={selectMode ? pal.onPrimary : pal.primary}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            SELECT
          </Text>
        </Pressable>

        {/* Fit All */}
        <Pressable
          onPress={onFitAll}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1} style={{ flexShrink: 0 }}>
            FIT ALL
          </Text>
        </Pressable>

        {/* Tidy Spatial Grid */}
        <Pressable
          onPress={onTidyGrid}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.secondary} maxLines={1} style={{ flexShrink: 0 }}>
            TIDY
          </Text>
        </Pressable>

        {/* Snap Alignment Guides Toggle */}
        <Pressable
          onPress={onToggleGuides}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: guidesEnabled ? pal.primary : hovered ? pal.containerHighest : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={guidesEnabled ? pal.onPrimary : pal.onSurfaceVariant}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            SNAP
          </Text>
        </Pressable>

        {/* Magnetic Pushing Toggle */}
        <Pressable
          onPress={onToggleMagnet}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: magnetEnabled ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={magnetEnabled ? pal.onPrimaryContainer : pal.onSurfaceVariant}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            MAGNET
          </Text>
        </Pressable>

        {/* 3D Latency Ridgeline Panel Toggle */}
        <Pressable
          onPress={onToggleLatency}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: latencyOn ? pal.primaryContainer : hovered ? pal.containerHighest : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={latencyOn ? pal.onPrimaryContainer : pal.onSurfaceVariant}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            LATENCY
          </Text>
        </Pressable>

        <Rect width={1} height={13} fill={pal.outlineVariant} />

        {/* Spawn Window at Camera Center */}
        <Pressable
          onPress={onSpawnWindow}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 8,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={pal.primary}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            + WIN
          </Text>
        </Pressable>
      </Surface>
    </Row>
  );
});

/**
 * 100%-Themed Entered-Room HUD Pill (replaces the off-theme white RoomTouchBar!).
 * Matches Caelestia, Illogical Impulse, HyprGlass Liquid Glass, and Omarchy 0px sharp,
 * positioned cleanly in the exact same dock-safe bottom-center slot.
 */
export const CanvasRoomHudPill = memo(function CanvasRoomHudPill({
  output,
  insets,
  rice,
  pal,
  kind,
  colIndex,
  colCount,
  wsIndex,
  wsCount,
  stackedInCol,
  onToggleHyprLayout,
  onNiriPrevCol,
  onNiriNextCol,
  onNiriPrevWs,
  onNiriNextWs,
  onNiriPresetWidth,
  onNiriToggleStack,
  onLeaveRoom,
}: {
  output: OutputInfo;
  insets: ShellInsets;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  kind: "hypr" | "niri";
  colIndex: number;
  colCount: number;
  wsIndex: number;
  wsCount: number;
  stackedInCol: boolean;
  onToggleHyprLayout: () => void;
  onNiriPrevCol: () => void;
  onNiriNextCol: () => void;
  onNiriPrevWs: () => void;
  onNiriNextWs: () => void;
  onNiriPresetWidth: () => void;
  onNiriToggleStack: () => void;
  onLeaveRoom: () => void;
}) {
  const sharp = rice.windowRadius === 0;
  const isGlass = rice.id === "hyprglass";
  const pillR = sharp ? 0 : 14;
  const btnR = sharp ? 0 : 9;

  const usableX = insets.left;
  const usableW = Math.max(320, output.width - insets.left - insets.right);
  const hudY = Math.round(output.height - insets.bottom - 38);
  const maxRightBeforeMinimap = output.width - insets.right - MINIMAP_W - 26;
  const hudAreaW = Math.min(usableW, Math.max(420, maxRightBeforeMinimap - usableX));

  return (
    <Row
      x={usableX}
      y={hudY}
      width={usableW > 960 ? usableW : hudAreaW}
      height={28}
      alignItems="center"
      justifyContent="center"
      interactive={false}
    >
      <Surface
        variant="glass"
        height={28}
        paddingX={10}
        gap={6}
        radius={pillR}
        fill={isGlass ? "#ffffff0a" : undefined}
        border={isGlass ? { width: 1, color: "#ffffff38" } : undefined}
        flexDirection="row"
        alignItems="center"
        shaders={
          isGlass
            ? crystalGlass("canvas-room-hud-glass", `${pal.bezel}b0`, { refract: 16, dispersion: 0.12, frost: 1.6 })
            : undefined
        }
      >
        <Row alignItems="center" gap={5} style={{ flexShrink: 0 }}>
          <Rect width={6} height={6} radius={sharp ? 0 : 3} fill={pal.primary} />
          <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1} style={{ flexShrink: 0 }}>
            {kind === "niri" ? "NIRI ROOM" : "HYPR ROOM"}
          </Text>
        </Row>

        <Rect width={1} height={13} fill={pal.outlineVariant} />

        {kind === "niri" ? (
          <>
            <Pressable
              onPress={onNiriPrevCol}
              style={({ hovered }) => ({
                width: 20,
                height: 19,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
                ←
              </Text>
            </Pressable>
            <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurface} maxLines={1} style={{ flexShrink: 0 }}>
              {`COL ${colIndex}/${colCount}`}
            </Text>
            <Pressable
              onPress={onNiriNextCol}
              style={({ hovered }) => ({
                width: 20,
                height: 19,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
                →
              </Text>
            </Pressable>

            <Rect width={1} height={13} fill={pal.outlineVariant} />

            <Pressable
              onPress={onNiriPrevWs}
              style={({ hovered }) => ({
                width: 20,
                height: 19,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
                ↑
              </Text>
            </Pressable>
            <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.outline} maxLines={1} style={{ flexShrink: 0 }}>
              {`WS ${wsIndex}/${wsCount}`}
            </Text>
            <Pressable
              onPress={onNiriNextWs}
              style={({ hovered }) => ({
                width: 20,
                height: 19,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.containerHighest : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.onSurfaceVariant} maxLines={1}>
                ↓
              </Text>
            </Pressable>

            <Rect width={1} height={13} fill={pal.outlineVariant} />

            <Pressable
              onPress={onNiriPresetWidth}
              style={({ hovered }) => ({
                height: 19,
                paddingX: 8,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.primaryContainer : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1} style={{ flexShrink: 0 }}>
                WIDTH
              </Text>
            </Pressable>

            <Pressable
              onPress={onNiriToggleStack}
              style={({ hovered }) => ({
                height: 19,
                paddingX: 8,
                radius: btnR,
                alignItems: "center",
                justifyContent: "center",
                fill: hovered ? pal.primaryContainer : pal.container,
                flexShrink: 0,
              })}
            >
              <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.secondary} maxLines={1} style={{ flexShrink: 0 }}>
                {stackedInCol ? "EXPEL" : "V-SPLIT"}
              </Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            onPress={onToggleHyprLayout}
            style={({ hovered }) => ({
              height: 19,
              paddingX: 9,
              radius: btnR,
              alignItems: "center",
              justifyContent: "center",
              fill: hovered ? pal.primaryContainer : pal.container,
              flexShrink: 0,
            })}
          >
            <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.secondary} maxLines={1} style={{ flexShrink: 0 }}>
              DWINDLE ⇄ MASTER
            </Text>
          </Pressable>
        )}

        <Rect width={1} height={13} fill={pal.outlineVariant} />

        <Pressable
          onPress={onLeaveRoom}
          style={({ hovered }) => ({
            height: 19,
            paddingX: 9,
            radius: btnR,
            alignItems: "center",
            justifyContent: "center",
            fill: hovered ? pal.primaryContainer : pal.container,
            flexShrink: 0,
          })}
        >
          <Text
            font="monospace"
            size={9}
            weight="bold"
            lineHeight={1.1}
            color={pal.primary}
            maxLines={1}
            style={{ flexShrink: 0 }}
          >
            CANVAS ⎋
          </Text>
        </Pressable>
      </Surface>
    </Row>
  );
});
