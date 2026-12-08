/**
 * Display configuration modal, external-monitor hotplug workflow, quick-setup
 * floating bar, and Identify HUD badges.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Rect,
  scale,
  Screen,
  useKeyboardGrab,
  useOutputs,
  type OutputInfo,
  type OutputTransform,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { focusNext, focusPrevious } from "proscenium/ui";
import { useSession, useSurfaceIs } from "./session.js";
import { alpha, useLook } from "./style.js";
import {
  applyDisplayConfig,
  computeArrangement,
  computeSmartScale,
  displayLabel,
  findSavedProfile,
  getDisplayState,
  isBuiltinOutput,
  keepDisplayChanges,
  profileToConfigs,
  resolvePrimaryOutput,
  revertDisplayChanges,
  setHotplugPrompt,
  setPrimaryDisplay,
  showDisplayIdentify,
  snapshotConfigs,
  syncInferredDisplayState,
  useDisplayState,
  type ArrangementPreset,
} from "./system/displays.js";
import {
  Button,
  Card,
  cardBorderWidth,
  Divider,
  Icon,
  IconButton,
  innerRadius,
  Label,
  SectionHeader,
} from "./ui.js";

const SCALE_OPTIONS = [1, 1.25, 1.5, 1.75, 2] as const;

const ROTATION_OPTIONS: { label: string; value: OutputTransform }[] = [
  { label: "0°", value: "normal" },
  { label: "90°", value: "90" },
  { label: "180°", value: "180" },
  { label: "270°", value: "270" },
];

function rotationDegrees(transform: OutputTransform): string {
  if (transform.includes("90")) return "90°";
  if (transform.includes("180")) return "180°";
  if (transform.includes("270")) return "270°";
  return "0°";
}

function formatHz(refreshMHz: number): string {
  const hz = refreshMHz / 1000;
  return Number.isInteger(hz) ? `${hz} Hz` : `${hz.toFixed(1)} Hz`;
}

function formatResKey(width: number, height: number): string {
  return `${width}×${height}`;
}

interface PlacedRect {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsOverlapStrict(a: PlacedRect, b: PlacedRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function snapAndResolvePosition(
  target: PlacedRect,
  others: readonly PlacedRect[],
  snapDist: number,
): { x: number; y: number } {
  let x = Math.round(target.x);
  let y = Math.round(target.y);
  let bestDx = snapDist + 1;
  let bestDy = snapDist + 1;

  for (const other of others) {
    const xCandidates: [number, number][] = [
      [x, other.x + other.width],
      [x + target.width, other.x],
      [x, other.x],
      [x + target.width, other.x + other.width],
    ];
    for (const [edge, snapEdge] of xCandidates) {
      const d = Math.abs(edge - snapEdge);
      if (d < bestDx) {
        bestDx = d;
        x = Math.round(x + (snapEdge - edge));
      }
    }

    const yCandidates: [number, number][] = [
      [y, other.y + other.height],
      [y + target.height, other.y],
      [y, other.y],
      [y + target.height, other.y + other.height],
    ];
    for (const [edge, snapEdge] of yCandidates) {
      const d = Math.abs(edge - snapEdge);
      if (d < bestDy) {
        bestDy = d;
        y = Math.round(y + (snapEdge - edge));
      }
    }
  }

  // Resolve any overlap by pushing along the axis of minimum penetration.
  for (const other of others) {
    const cur: PlacedRect = { ...target, x, y };
    if (!rectsOverlapStrict(cur, other)) continue;
    const pushLeft = other.x - target.width - x;
    const pushRight = other.x + other.width - x;
    const pushUp = other.y - target.height - y;
    const pushDown = other.y + other.height - y;
    const candidates: [number, number, number][] = [
      [Math.abs(pushLeft), pushLeft, 0],
      [Math.abs(pushRight), pushRight, 0],
      [Math.abs(pushUp), 0, pushUp],
      [Math.abs(pushDown), 0, pushDown],
    ];
    candidates.sort((a, b) => a[0] - b[0]);
    x = Math.round(x + candidates[0]![1]);
    y = Math.round(y + candidates[0]![2]);
  }

  return { x, y };
}

/**
 * Watches compositor output arrival/departure quietly:
 * - Never notifies on initial startup.
 * - Restores known topologies automatically on hotplug.
 * - Opens a non-blocking quick-setup bar when a new unknown external monitor connects.
 */
export function DisplayHotplugWatcher() {
  const outputs = useOutputs();
  const { notify } = useSession();
  const seenNames = useRef<Set<string> | null>(null);
  const prevSnapshot = useRef<Map<string, OutputInfo>>(new Map());

  useEffect(() => {
    syncInferredDisplayState(outputs);

    if (seenNames.current === null) {
      seenNames.current = new Set(outputs.map((o) => o.name));
      prevSnapshot.current = new Map(outputs.map((o) => [o.name, o]));
      return;
    }

    const currentNames = new Set(outputs.map((o) => o.name));
    const added = outputs.filter((o) => !seenNames.current!.has(o.name));
    const removed = [...seenNames.current].filter((name) => !currentNames.has(name));

    if (added.length > 0) {
      const saved = findSavedProfile(outputs);
      if (saved) {
        const { configs, primaryName } = profileToConfigs(outputs, saved);
        if (configs.length > 0) {
          applyDisplayConfig(outputs, configs, {
            mode: saved.mode,
            primaryName,
            save: false,
          });
        }
        const names = added.map(displayLabel).join(", ");
        notify({ icon: "monitor", title: "Display connected", body: `Restored layout for ${names}` });
      } else {
        const curState = getDisplayState();
        const target = added[0]!;
        const smartScale = computeSmartScale(target);
        const arranged = computeArrangement(outputs, curState.primaryName, "right");
        const configs = arranged.configs.map((cfg) =>
          added.some((a) => a.name === cfg.output) && Math.abs(smartScale - 1) > 0.01
            ? { ...cfg, scale: smartScale }
            : cfg,
        );
        applyDisplayConfig(outputs, configs, {
          mode: arranged.mode,
          primaryName: arranged.primaryName,
          save: true,
        });
        setHotplugPrompt({
          outputName: target.name,
          label: displayLabel(target),
          openedAt: Date.now(),
        });
      }
    }

    if (removed.length > 0) {
      const curState = getDisplayState();
      if (curState.hotplugPrompt && removed.includes(curState.hotplugPrompt.outputName)) {
        setHotplugPrompt(null);
      }
      // Ensure at least one remaining output is enabled if an exclusive monitor was unplugged.
      if (outputs.length > 0 && !outputs.some((o) => o.enabled)) {
        const fallback = outputs.find(isBuiltinOutput) ?? outputs[0]!;
        applyDisplayConfig(
          outputs,
          [{ output: fallback.name, enabled: true, x: 0, y: 0 }],
          { mode: "extend", primaryName: fallback.name, save: false },
        );
      }
      const labels = removed.map((n) => {
        const old = prevSnapshot.current.get(n);
        return old ? displayLabel(old) : n;
      });
      notify({ icon: "monitor", title: "Display disconnected", body: labels.join(", "), urgency: 0 });
    }

    seenNames.current = currentNames;
    prevSnapshot.current = new Map(outputs.map((o) => [o.name, o]));
  }, [outputs, notify]);

  return null;
}

/**
 * Floating Hotplug Quick-Setup bar at top-center + fullscreen Identify HUD badges
 * shown across every enabled output.
 */
export function DisplayQuickSetup() {
  const outputs = useOutputs();
  const displayState = useDisplayState();
  const session = useSession();
  const look = useLook();
  const { color } = look;
  const modalOpen = useSurfaceIs((s) => s?.kind === "displays");
  const [hovered, setHovered] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const identifying = displayState.identifyUntil > now;
  const prompt = !modalOpen ? displayState.hotplugPrompt : null;

  useEffect(() => {
    if (!identifying) return;
    const left = Math.max(0, displayState.identifyUntil - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), left + 20);
    return () => clearTimeout(timer);
  }, [identifying, displayState.identifyUntil]);

  useEffect(() => {
    if (!prompt || hovered) return;
    const timer = setTimeout(() => setHotplugPrompt(null), 12_000);
    return () => clearTimeout(timer);
  }, [prompt, hovered]);

  const primary = resolvePrimaryOutput(outputs, displayState.primaryName);
  const enabledOutputs = outputs.filter((o) => o.enabled);

  function choosePreset(preset: ArrangementPreset) {
    const arranged = computeArrangement(outputs, displayState.primaryName, preset);
    applyDisplayConfig(outputs, arranged.configs, {
      mode: arranged.mode,
      primaryName: arranged.primaryName,
      save: true,
    });
  }

  return (
    <>
      {identifying &&
        enabledOutputs.map((out, index) => (
          <Screen key={`identify:${out.name}`} output={out.name}>
            <Box width={out.width} height={out.height} alignItems="center" justifyContent="center" interactive={false}>
              <Card
                variant="menu"
                paddingX={look.space.xxl}
                paddingY={look.space.xl}
                flexDirection="row"
                alignItems="center"
                gap={look.space.lg}
                initial={{ opacity: 0, transform: scale(0.92) }}
                exit={{ opacity: 0, transform: scale(0.95) }}
                transition={{ default: look.motion.popupIn }}
                interactive={false}
              >
                <Box
                  width={look.px(36)}
                  height={look.px(36)}
                  radius={innerRadius(look)}
                  fill={color.accent}
                  alignItems="center"
                  justifyContent="center"
                  interactive={false}
                >
                  <Label role="title" color={color.onAccent} weight={700}>
                    {String(index + 1)}
                  </Label>
                </Box>
                <Box flexDirection="column" interactive={false}>
                  <Label role="subtitle" tone="bright" weight={600}>
                    {displayLabel(out)}
                  </Label>
                  <Label role="small" tone="dim">
                    {`${out.name} · ${out.currentMode.width}×${out.currentMode.height} @ ${formatHz(out.refresh)}`}
                  </Label>
                </Box>
              </Card>
            </Box>
          </Screen>
        ))}

      {prompt && primary && outputs.length > 1 && (
        <Screen output={primary.name}>
          <Box
            x={Math.round(Math.max(look.size.edgeMargin, (primary.width - Math.min(look.px(660), primary.width - 2 * look.size.edgeMargin)) / 2))}
            y={look.barHeight + look.size.edgeMargin}
            width={Math.min(look.px(660), primary.width - 2 * look.size.edgeMargin)}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
          >
            <Card
              variant="popup"
              padding={look.space.lg}
              flexDirection="column"
              gap={look.space.md}
              initial={{ opacity: 0, transform: scale(0.97) }}
              exit={{ opacity: 0, transform: scale(0.97), transition: look.motion.popupOut }}
              transition={{ default: look.motion.popupIn }}
            >
              <Box flexDirection="row" alignItems="center" gap={look.space.md}>
                <Icon icon="monitor" size={16} tone="accent" />
                <Label weight={600} tone="bright" flexGrow={1} maxLines={1}>
                  {`${prompt.label} connected (${prompt.outputName})`}
                </Label>
                <IconButton icon="close" size="sm" onPress={() => setHotplugPrompt(null)} />
              </Box>
              <Box flexDirection="row" flexWrap="wrap" gap={look.space.sm}>
                <Button label="Extend Right" onPress={() => choosePreset("right")} active={displayState.mode === "extend"} />
                <Button label="Extend Left" onPress={() => choosePreset("left")} />
                <Button label="Extend Above" onPress={() => choosePreset("above")} />
                <Button label="Mirror" onPress={() => choosePreset("mirror")} active={displayState.mode === "mirror"} />
                <Button label="External Only" onPress={() => choosePreset("external-only")} active={displayState.mode === "external-only"} />
                <Button
                  label="Configure…"
                  primary
                  onPress={() => {
                    setHotplugPrompt(null);
                    session.open({ kind: "displays" });
                  }}
                />
              </Box>
            </Card>
          </Box>
        </Screen>
      )}
    </>
  );
}

/** Full Displays configuration modal opened via Omarchy menu, Control Center, Bar icon, or Super+Shift+D. */
export function Displays() {
  const open = useSurfaceIs((surface) => surface?.kind === "displays");
  return open ? <DisplaysModal /> : null;
}

interface DragState {
  name: string;
  startScreenX: number;
  startScreenY: number;
  origX: number;
  origY: number;
  curX: number;
  curY: number;
  scaleF: number;
}

function DisplaysModal() {
  const session = useSession();
  const outputs = useOutputs();
  const displayState = useDisplayState();
  const look = useLook();
  const { color } = look;
  const output = resolvePrimaryOutput(outputs, displayState.primaryName) ?? session.output;

  const [selectedName, setSelectedName] = useState<string>(() => output.name);
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [countdownNow, setCountdownNow] = useState(() => Date.now());

  useEffect(() => {
    if (!outputs.some((o) => o.name === selectedName)) {
      const next = outputs[0]?.name;
      if (next) setSelectedName(next);
    }
  }, [outputs, selectedName]);

  useEffect(() => {
    if (!displayState.revertState) return;
    setCountdownNow(Date.now());
    const timer = setInterval(() => setCountdownNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [displayState.revertState]);

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Escape") session.close();
    else if (event.key === "ISO_Left_Tab" || (event.key === "Tab" && event.modifiers.includes("shift"))) focusPrevious();
    else if (event.key === "Tab") focusNext();
  });

  const selected = outputs.find((o) => o.name === selectedName) ?? outputs[0];
  const multi = outputs.length > 1;
  const enabledCount = outputs.filter((o) => o.enabled).length;

  const cardWidth = Math.min(look.px(660), output.width - 2 * look.size.edgeMargin);
  const border = cardBorderWidth("menu");
  const pad = look.space.xl;
  const innerWidth = Math.max(260, cardWidth - 2 * (pad + border));
  const stageHeight = look.px(196);

  // Build effective rects for stage preview (including live drag offset and disabled outputs docked right).
  const previewRects = useMemo(() => {
    let maxRight = 0;
    for (const o of outputs) {
      if (o.enabled) maxRight = Math.max(maxRight, o.x + o.width);
    }
    let disabledCursor = maxRight + 120;
    return outputs.map((o) => {
      if (drag && drag.name === o.name) {
        return { name: o.name, x: drag.curX, y: drag.curY, width: o.width, height: o.height };
      }
      if (!o.enabled) {
        const x = disabledCursor;
        disabledCursor += o.width + 80;
        return { name: o.name, x, y: 0, width: o.width, height: o.height };
      }
      return { name: o.name, x: o.x, y: o.y, width: o.width, height: o.height };
    });
  }, [outputs, drag]);

  const bounds = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of previewRects) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 1920, height: 1080 };
    return {
      minX,
      minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [previewRects]);

  const stagePad = look.px(22);
  const scaleF = Math.min(
    (innerWidth - stagePad * 2) / bounds.width,
    (stageHeight - stagePad * 2) / bounds.height,
  );
  const layoutW = Math.round(bounds.width * scaleF);
  const layoutH = Math.round(bounds.height * scaleF);
  const originX = Math.round((innerWidth - layoutW) / 2);
  const originY = Math.round((stageHeight - layoutH) / 2);

  function startDrag(out: OutputInfo, event: StagePointerEvent) {
    setSelectedName(out.name);
    if (!multi || !out.enabled || displayState.mode === "mirror") return;
    setDrag({
      name: out.name,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      origX: out.x,
      origY: out.y,
      curX: out.x,
      curY: out.y,
      scaleF,
    });
  }

  function moveDrag(event: StagePointerEvent) {
    if (!drag) return;
    const dx = (event.screenX - drag.startScreenX) / drag.scaleF;
    const dy = (event.screenY - drag.startScreenY) / drag.scaleF;
    const targetOut = outputs.find((o) => o.name === drag.name);
    if (!targetOut) return;
    const others: PlacedRect[] = previewRects.filter((r) => r.name !== drag.name);
    const snapDist = Math.round(14 / Math.max(0.01, drag.scaleF));
    const resolved = snapAndResolvePosition(
      { name: drag.name, x: drag.origX + dx, y: drag.origY + dy, width: targetOut.width, height: targetOut.height },
      others,
      snapDist,
    );
    setDrag({ ...drag, curX: resolved.x, curY: resolved.y });
  }

  function endDrag() {
    if (!drag) return;
    const finalX = Math.round(drag.curX);
    const finalY = Math.round(drag.curY);
    const moved = Math.abs(finalX - drag.origX) > 2 || Math.abs(finalY - drag.origY) > 2;
    const draggedName = drag.name;
    setDrag(null);
    if (!moved) return;

    const configs = snapshotConfigs(outputs).map((cfg) =>
      cfg.output === draggedName ? { ...cfg, x: finalX, y: finalY } : cfg,
    );
    applyDisplayConfig(outputs, configs, {
      mode: "extend",
      primaryName: displayState.primaryName,
      save: true,
    });
  }

  function applyModePreset(preset: ArrangementPreset) {
    const arranged = computeArrangement(outputs, displayState.primaryName, preset);
    const risky = preset === "external-only" || preset === "builtin-only";
    applyDisplayConfig(outputs, arranged.configs, {
      mode: arranged.mode,
      primaryName: arranged.primaryName,
      save: !risky,
      withRevert: risky,
    });
  }

  function updateSelectedOutput(
    patch: { mode?: { width: number; height: number; refresh?: number }; scale?: number; transform?: OutputTransform; enabled?: boolean },
    risky: boolean,
  ) {
    if (!selected) return;
    const configs = snapshotConfigs(outputs).map((cfg) => (cfg.output === selected.name ? { ...cfg, ...patch } : cfg));
    applyDisplayConfig(outputs, configs, {
      mode: displayState.mode,
      primaryName: displayState.primaryName,
      save: !risky,
      withRevert: risky,
    });
  }

  // Unique resolutions from selected.modes (sorted largest area first).
  const resolutions = useMemo(() => {
    if (!selected) return [];
    const map = new Map<string, { width: number; height: number; preferred: boolean; bestRefresh: number }>();
    for (const m of selected.modes) {
      const k = formatResKey(m.width, m.height);
      const prev = map.get(k);
      if (!prev) {
        map.set(k, { width: m.width, height: m.height, preferred: m.preferred, bestRefresh: m.refresh });
      } else {
        if (m.preferred) prev.preferred = true;
        if (m.refresh > prev.bestRefresh) prev.bestRefresh = m.refresh;
      }
    }
    return [...map.values()].sort((a, b) => b.width * b.height - a.width * a.height);
  }, [selected]);

  // Refresh rates available at the selected output's active resolution.
  const refreshes = useMemo(() => {
    if (!selected) return [];
    const list = selected.modes
      .filter((m) => m.width === selected.currentMode.width && m.height === selected.currentMode.height)
      .map((m) => m.refresh);
    const unique = [...new Set(list)].sort((a, b) => b - a);
    return unique.length > 0 ? unique : [selected.refresh];
  }, [selected]);

  const modalWidth = cardWidth;
  const approxHeight = multi ? look.px(630) : look.px(470);
  const modalX = Math.round((output.width - modalWidth) / 2);
  const modalY = Math.round(Math.max(look.barHeight + look.size.edgeMargin, (output.height - approxHeight) / 2));

  const revertSecsLeft = displayState.revertState
    ? Math.max(0, Math.ceil((displayState.revertState.deadline - countdownNow) / 1000))
    : 0;

  return (
    <Screen output={output.name}>
      <Rect
        x={0}
        y={0}
        width={output.width}
        height={output.height}
        fill={alpha(color.background, 0.4)}
        onPointerDown={session.close}
      />
      <Card
        variant="menu"
        x={modalX}
        y={modalY}
        width={modalWidth}
        padding={pad}
        flexDirection="column"
        gap={look.space.lg}
        initial={{ opacity: 0, transform: scale(0.97) }}
        exit={{ opacity: 0, transform: scale(0.97), transition: look.motion.popupOut }}
        transition={{ default: look.motion.popupIn }}
        onPointerDown={() => {}}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
      >
        {/* Header */}
        <Box flexDirection="row" alignItems="center" gap={look.space.md}>
          <Icon icon="monitor" size={18} tone="accent" />
          <Label role="title" tone="bright" weight={600}>
            Displays
          </Label>
          <Label role="small" tone="dim">
            {`${outputs.length} ${outputs.length === 1 ? "display" : "displays"}`}
          </Label>
          <Box flexGrow={1} />
          {multi && <Button label="Identify" icon="eye" onPress={() => showDisplayIdentify(2500)} />}
          <IconButton icon="close" onPress={session.close} />
        </Box>

        {/* Safety Revert Banner */}
        {displayState.revertState && (
          <Box
            padding={look.space.md}
            radius={innerRadius(look)}
            fill={alpha(color.accent, 0.14)}
            border={{ width: 1, color: alpha(color.accent, 0.5) }}
            flexDirection="row"
            alignItems="center"
            gap={look.space.md}
          >
            <Icon icon="alert" tone="accent" />
            <Label role="small" tone="bright" flexGrow={1}>
              {`Keep display changes? Reverting in ${revertSecsLeft}s`}
            </Label>
            <Button label="Revert" onPress={revertDisplayChanges} />
            <Button label="Keep" primary onPress={() => keepDisplayChanges(outputs)} />
          </Box>
        )}

        {/* Mode Switcher when multiple monitors are connected */}
        {multi && (
          <Box flexDirection="column" gap={look.space.sm}>
            <SectionHeader marginBottom={0}>Mode</SectionHeader>
            <Box flexDirection="row" gap={look.space.sm}>
              <Button label="Extend" flexGrow={1} active={displayState.mode === "extend"} onPress={() => applyModePreset("right")} />
              <Button label="Mirror" flexGrow={1} active={displayState.mode === "mirror"} onPress={() => applyModePreset("mirror")} />
              <Button label="External Only" flexGrow={1} active={displayState.mode === "external-only"} onPress={() => applyModePreset("external-only")} />
              <Button label="Built-in Only" flexGrow={1} active={displayState.mode === "builtin-only"} onPress={() => applyModePreset("builtin-only")} />
            </Box>
          </Box>
        )}

        {/* Interactive 2D Arrangement Stage */}
        <Box flexDirection="column" gap={look.space.sm}>
          <SectionHeader
            trailing={
              <Label role="caption" tone="dim">
                {multi ? (displayState.mode === "mirror" ? "Mirrored desktop" : "Drag to arrange") : "Single display"}
              </Label>
            }
            marginBottom={0}
          >
            Arrangement
          </SectionHeader>
          <Box
            width={innerWidth}
            height={stageHeight}
            radius={innerRadius(look)}
            fill={color.fill}
            border={{ width: 1, color: color.line }}
            position="relative"
            clip
          >
            {previewRects.map((rect, idx) => {
              const out = outputs.find((o) => o.name === rect.name)!;
              const isSelected = selected?.name === out.name;
              const isHovered = hoveredName === out.name;
              const isPrimary = resolvePrimaryOutput(outputs, displayState.primaryName)?.name === out.name;
              const tileX = originX + Math.round((rect.x - bounds.minX) * scaleF);
              const tileY = originY + Math.round((rect.y - bounds.minY) * scaleF);
              const tileW = Math.max(46, Math.round(rect.width * scaleF) - 2);
              const tileH = Math.max(34, Math.round(rect.height * scaleF) - 2);
              return (
                <Box
                  key={out.name}
                  position="absolute"
                  x={tileX}
                  y={tileY}
                  width={tileW}
                  height={tileH}
                  radius={innerRadius(look)}
                  fill={
                    !out.enabled
                      ? alpha(color.text, 0.04)
                      : isSelected
                        ? alpha(color.accent, 0.22)
                        : isHovered
                          ? alpha(color.text, 0.12)
                          : alpha(color.text, 0.07)
                  }
                  border={{
                    width: isSelected ? 2 : 1,
                    color: isSelected ? color.accent : out.enabled ? color.lineHover : color.line,
                  }}
                  opacity={out.enabled ? 1 : 0.55}
                  cursor={multi && out.enabled && displayState.mode !== "mirror" ? "grab" : "pointer"}
                  alignItems="center"
                  justifyContent="center"
                  padding={look.space.xs}
                  onPointerEnter={() => setHoveredName(out.name)}
                  onPointerLeave={() => setHoveredName((cur) => (cur === out.name ? null : cur))}
                  onPointerDown={(e) => startDrag(out, e)}
                >
                  <Label role="small" tone={isSelected ? "bright" : "text"} weight={600} maxLines={1}>
                    {`${idx + 1} · ${out.name}${isPrimary && multi ? " ★" : ""}`}
                  </Label>
                  <Label role="caption" tone="dim" maxLines={1}>
                    {out.enabled ? `${out.width}×${out.height}` : "Disabled"}
                  </Label>
                </Box>
              );
            })}
          </Box>

          {/* Quick relative placement pills */}
          {multi && displayState.mode === "extend" && enabledCount >= 2 && (
            <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
              <Label role="caption" tone="dim">
                Quick place:
              </Label>
              <Button label="Left" onPress={() => applyModePreset("left")} />
              <Button label="Right" onPress={() => applyModePreset("right")} />
              <Button label="Above" onPress={() => applyModePreset("above")} />
              <Button label="Below" onPress={() => applyModePreset("below")} />
            </Box>
          )}
        </Box>

        <Divider margin={0} />

        {/* Selected Display Inspector */}
        {selected && (
          <Box flexDirection="column" gap={look.space.md}>
            <Box flexDirection="row" alignItems="center" gap={look.space.md}>
              <Box flexDirection="column" flexGrow={1}>
                <Label role="subtitle" tone="bright" weight={600} maxLines={1}>
                  {`${displayLabel(selected)} (${selected.name})`}
                </Label>
                <Label role="caption" tone="dim" maxLines={1}>
                  {selected.physicalWidth > 0 && selected.physicalHeight > 0
                    ? `${selected.physicalWidth}×${selected.physicalHeight} mm · ${Math.round(selected.scale * 100)}% scale`
                    : `${Math.round(selected.scale * 100)}% scale`}
                </Label>
              </Box>
              {multi && (
                <>
                  <Button
                    label={resolvePrimaryOutput(outputs, displayState.primaryName)?.name === selected.name ? "Primary ★" : "Set Primary"}
                    active={resolvePrimaryOutput(outputs, displayState.primaryName)?.name === selected.name}
                    onPress={() => setPrimaryDisplay(outputs, selected.name)}
                  />
                  <Button
                    label={selected.enabled ? "Enabled" : "Disabled"}
                    active={selected.enabled}
                    disabled={selected.enabled && enabledCount <= 1}
                    onPress={() => updateSelectedOutput({ enabled: !selected.enabled }, selected.enabled)}
                  />
                </>
              )}
            </Box>

            {/* Resolution */}
            {resolutions.length > 0 && (
              <Box flexDirection="row" alignItems="center" gap={look.space.sm} flexWrap="wrap">
                <Label role="caption" tone="dim" width={look.px(74)}>
                  Resolution
                </Label>
                {resolutions.slice(0, 6).map((res) => {
                  const key = formatResKey(res.width, res.height);
                  const active = selected.currentMode.width === res.width && selected.currentMode.height === res.height;
                  return (
                    <Button
                      key={key}
                      label={res.preferred ? `${key} ★` : key}
                      active={active}
                      onPress={() =>
                        updateSelectedOutput({ mode: { width: res.width, height: res.height, refresh: res.bestRefresh } }, true)
                      }
                    />
                  );
                })}
              </Box>
            )}

            {/* Refresh Rate */}
            <Box flexDirection="row" alignItems="center" gap={look.space.sm} flexWrap="wrap">
              <Label role="caption" tone="dim" width={look.px(74)}>
                Refresh
              </Label>
              {refreshes.map((hz) => (
                <Button
                  key={hz}
                  label={formatHz(hz)}
                  active={Math.abs(selected.refresh - hz) < 500}
                  onPress={() =>
                    updateSelectedOutput(
                      { mode: { width: selected.currentMode.width, height: selected.currentMode.height, refresh: hz } },
                      true,
                    )
                  }
                />
              ))}
            </Box>

            {/* Scale & Rotation */}
            <Box flexDirection="row" alignItems="center" gap={look.space.sm} flexWrap="wrap">
              <Label role="caption" tone="dim" width={look.px(74)}>
                Scale
              </Label>
              {SCALE_OPTIONS.map((sc) => (
                <Button
                  key={sc}
                  label={`${sc}×`}
                  active={Math.abs(selected.scale - sc) < 0.02}
                  onPress={() => updateSelectedOutput({ scale: sc }, false)}
                />
              ))}
            </Box>

            <Box flexDirection="row" alignItems="center" gap={look.space.sm} flexWrap="wrap">
              <Label role="caption" tone="dim" width={look.px(74)}>
                Rotation
              </Label>
              {ROTATION_OPTIONS.map((rot) => (
                <Button
                  key={rot.value}
                  label={rot.label}
                  active={rotationDegrees(selected.transform) === rot.label}
                  onPress={() => updateSelectedOutput({ transform: rot.value }, false)}
                />
              ))}
            </Box>
          </Box>
        )}
      </Card>
    </Screen>
  );
}
