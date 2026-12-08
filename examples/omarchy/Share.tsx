/**
 * Desktop portal ScreenCast chooser modal and active screen-sharing bar chip
 * (`org.freedesktop.portal.ScreenCast`), matching Omarchy's modal card and
 * recording chip patterns with live window Mirror previews and spotlight area picking.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  acceptShare,
  Box,
  cancelShare,
  Mirror,
  Rect,
  scale,
  Screen,
  Text,
  translate,
  useKeyboardGrab,
  useOutputs,
  useShares,
  useWindows,
  type OutputInfo,
  type Rectangle,
  type ShareInfo,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { Pressable, ScrollView, type ScrollViewHandle } from "proscenium/ui";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas } from "./Canvas.js";
import { useWorkspaces } from "./Desk.js";
import { useSession } from "./session.js";
import { alpha, mouseButton, useLook, type Look } from "./style.js";
import { Card, cardBorderWidth, cardInnerSize, controlPaint, Icon, innerRadius, Label, type GlyphName } from "./ui.js";

const pulseAnimation = {
  opacity: [1, 0.35, 1],
  duration: 1.4,
  iterations: Infinity,
  ease: "ease-in-out" as const,
};

const minimumAreaSize = 8;

type ShareChoice =
  | {
      kind: "output";
      key: string;
      icon: GlyphName;
      label: string;
      detail: string;
      badge: string;
      output: string;
      width: number;
      height: number;
      scale: number;
    }
  | {
      kind: "area";
      key: string;
      icon: GlyphName;
      label: string;
      detail: string;
      badge: string;
    }
  | {
      kind: "window";
      key: string;
      icon: GlyphName;
      label: string;
      appName: string;
      detail: string;
      badge: string;
      focused: boolean;
      windowId: number;
      width: number;
      height: number;
    };

function formatAppName(app: string): string {
  const raw = app.trim();
  if (!raw) return "An application";
  if (raw.includes(".") && !/\s/.test(raw)) {
    const tail = raw.split(".").filter(Boolean).pop() ?? raw;
    return tail === tail.toLowerCase() ? tail.slice(0, 1).toUpperCase() + tail.slice(1) : tail;
  }
  return raw;
}

function fitAspect(srcW: number, srcH: number, maxW: number, maxH: number): { width: number; height: number } {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const ratio = Math.min(maxW / safeW, maxH / safeH);
  return {
    width: Math.max(24, Math.round(safeW * ratio)),
    height: Math.max(18, Math.round(safeH * ratio)),
  };
}

export const sharingChipWidth = (look: Look, count = 1): number => look.px(count > 1 ? 88 : 74);

/** Bar chip shown while one or more portal screen-sharing streams are active. */
export function SharingChip() {
  const shares = useShares();
  const active = shares.filter((share) => share.source !== null);
  return <>{active.length > 0 && <ActiveSharingChip key="sharing" active={active} />}</>;
}

function ActiveSharingChip({ active }: { active: readonly ShareInfo[] }) {
  const look = useLook();
  const height = look.barHeight - 2 * look.px(4);
  const light = look.px(8);
  const label = active.length > 1 ? `Share (${active.length})` : "Sharing";
  return (
    <Pressable
      onPress={() => {
        for (const share of active) cancelShare(share.id);
      }}
      style={({ hovered }) => ({
        width: sharingChipWidth(look, active.length),
        height,
        flexShrink: 0,
        radius: innerRadius(look),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.md,
        cursor: "pointer",
        fill: hovered ? look.color.red : alpha(look.color.red, 0.24),
        border: { width: look.size.barChipBorder, color: hovered ? look.color.red : alpha(look.color.red, 0.8) },
        initial: { opacity: 0, transform: translate(0, -look.px(8)) },
        exit: { opacity: 0, transform: translate(0, -look.px(8)), transition: look.motion.popupOut },
        transition: {
          default: look.motion.control,
          opacity: look.motion.popupIn,
          transform: look.motion.popupIn,
        },
      })}
    >
      {({ hovered }) => (
        <>
          <Rect
            width={light}
            height={light}
            radius={hovered ? 1 : light / 2}
            fill={hovered ? look.color.onAccent : look.color.red}
            animate={hovered || look.reduced ? undefined : pulseAnimation}
            interactive={false}
            transition={{ default: look.motion.control }}
          />
          <Label role="small" color={hovered ? look.color.onAccent : look.color.bright} weight={600}>
            {hovered ? "Stop" : label}
          </Label>
        </>
      )}
    </Pressable>
  );
}

function AreaPicker({
  pending,
  outputs,
  onDone,
}: {
  pending: ShareInfo;
  outputs: readonly OutputInfo[];
  onDone: () => void;
}) {
  const look = useLook();
  const [start, setStart] = useState<{ output: string; x: number; y: number } | null>(null);
  const [area, setArea] = useState<(Rectangle & { output: string }) | null>(null);
  const areaRef = useRef<(Rectangle & { output: string }) | null>(null);

  const updateArea = (next: (Rectangle & { output: string }) | null) => {
    areaRef.current = next;
    setArea(next);
  };

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed || event.repeat) return;
    if (event.key === "Escape") onDone();
  });

  function clampedAreaTo(out: OutputInfo, event: StagePointerEvent): (Rectangle & { output: string }) | null {
    if (!start || start.output !== out.name) return null;
    const x0 = Math.max(0, Math.min(out.width, Math.round(Math.min(start.x, event.screenX))));
    const y0 = Math.max(0, Math.min(out.height, Math.round(Math.min(start.y, event.screenY))));
    const x1 = Math.max(0, Math.min(out.width, Math.round(Math.max(start.x, event.screenX))));
    const y1 = Math.max(0, Math.min(out.height, Math.round(Math.max(start.y, event.screenY))));
    return { output: out.name, x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  function handlePointerUp(out: OutputInfo, event: StagePointerEvent) {
    if (!start) return;
    const chosen = start.output === out.name ? clampedAreaTo(out, event) : areaRef.current;
    setStart(null);
    updateArea(null);
    if (chosen && chosen.width >= minimumAreaSize && chosen.height >= minimumAreaSize) {
      acceptShare(pending.id, {
        output: chosen.output,
        region: { x: chosen.x, y: chosen.y, width: chosen.width, height: chosen.height },
      });
    }
    onDone();
  }

  const scrim = alpha(look.color.background, 0.56);

  return (
    <>
      {outputs.map((out) => {
        const activeOnOut = area?.output === out.name ? area : null;
        const valid = Boolean(activeOnOut && activeOnOut.width >= minimumAreaSize && activeOnOut.height >= minimumAreaSize);
        const pillW = look.px(96);
        const pillH = look.px(24);
        const pillX = activeOnOut ? Math.max(look.px(8), Math.min(out.width - pillW - look.px(8), activeOnOut.x + activeOnOut.width - pillW)) : 0;
        const pillY = activeOnOut
          ? activeOnOut.y + activeOnOut.height + look.px(8) + pillH <= out.height
            ? activeOnOut.y + activeOnOut.height + look.px(8)
            : Math.max(look.px(8), activeOnOut.y - pillH - look.px(8))
          : 0;

        return (
          <Screen key={out.name} output={out.name}>
            <Box
              x={0}
              y={0}
              width={out.width}
              height={out.height}
              justifyContent="center"
              alignItems="center"
              fill={activeOnOut ? "transparent" : alpha(look.color.background, 0.45)}
              cursor="crosshair"
              initial={look.reduced ? undefined : { opacity: 0 }}
              transition={{ default: look.motion.popupIn }}
              onPointerDown={(event) => {
                event.stopPropagation();
                if ((event.button ?? mouseButton.left) !== mouseButton.left) return;
                const x = Math.max(0, Math.min(out.width, Math.round(event.screenX)));
                const y = Math.max(0, Math.min(out.height, Math.round(event.screenY)));
                setStart({ output: out.name, x, y });
                updateArea({ output: out.name, x, y, width: 0, height: 0 });
              }}
              onPointerMove={start?.output === out.name ? (event) => updateArea(clampedAreaTo(out, event)) : undefined}
              onPointerUp={(event) => handlePointerUp(out, event)}
              onWheel={(event) => event.stopPropagation()}
            >
              {activeOnOut ? (
                <>
                  {/* 4-rect spotlight scrim so the selected region stays at full brightness */}
                  {activeOnOut.y > 0 && <Rect position="absolute" x={0} y={0} width={out.width} height={activeOnOut.y} fill={scrim} interactive={false} />}
                  {activeOnOut.y + activeOnOut.height < out.height && (
                    <Rect
                      position="absolute"
                      x={0}
                      y={activeOnOut.y + activeOnOut.height}
                      width={out.width}
                      height={out.height - (activeOnOut.y + activeOnOut.height)}
                      fill={scrim}
                      interactive={false}
                    />
                  )}
                  {activeOnOut.x > 0 && (
                    <Rect
                      position="absolute"
                      x={0}
                      y={activeOnOut.y}
                      width={activeOnOut.x}
                      height={activeOnOut.height}
                      fill={scrim}
                      interactive={false}
                    />
                  )}
                  {activeOnOut.x + activeOnOut.width < out.width && (
                    <Rect
                      position="absolute"
                      x={activeOnOut.x + activeOnOut.width}
                      y={activeOnOut.y}
                      width={out.width - (activeOnOut.x + activeOnOut.width)}
                      height={activeOnOut.height}
                      fill={scrim}
                      interactive={false}
                    />
                  )}
                  <Rect
                    position="absolute"
                    x={activeOnOut.x}
                    y={activeOnOut.y}
                    width={activeOnOut.width}
                    height={activeOnOut.height}
                    radius={innerRadius(look)}
                    fill="transparent"
                    border={{ width: 2, color: valid ? look.color.accent : alpha(look.color.text, 0.45) }}
                    interactive={false}
                  />
                  <Box
                    position="absolute"
                    x={pillX}
                    y={pillY}
                    width={pillW}
                    height={pillH}
                    radius={innerRadius(look)}
                    fill={look.color.background}
                    border={{ width: 1, color: valid ? alpha(look.color.accent, 0.65) : look.color.line }}
                    alignItems="center"
                    justifyContent="center"
                    interactive={false}
                  >
                    <Label role="caption" weight={600} color={valid ? look.color.bright : look.color.dim}>
                      {`${activeOnOut.width} × ${activeOnOut.height}`}
                    </Label>
                  </Box>
                </>
              ) : (
                <Card
                  variant="menu"
                  paddingX={look.space.xl}
                  paddingY={look.space.md}
                  flexDirection="row"
                  alignItems="center"
                  gap={look.space.md}
                  interactive={false}
                >
                  <Icon icon="square" size={14} color={look.color.accent} />
                  <Label role="body" weight={600} color={look.color.bright}>
                    Drag an area to share · Esc to go back
                  </Label>
                </Card>
              )}
            </Box>
          </Screen>
        );
      })}
    </>
  );
}

function ShareChoiceRow({
  choice,
  selected,
  width,
  height,
  onSelect,
  onActivate,
}: {
  choice: ShareChoice;
  selected: boolean;
  width: number;
  height: number;
  onSelect: () => void;
  onActivate: () => void;
}) {
  const look = useLook();
  const { color } = look;

  return (
    <Pressable
      onPress={onSelect}
      onDoublePress={onActivate}
      focusable={false}
      style={({ hovered, pressed }) => ({
        width,
        height,
        paddingX: look.space.md,
        flexDirection: "row",
        alignItems: "center",
        gap: look.space.sm,
        clip: true,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : selected ? alpha(color.accent, 0.14) : hovered ? color.fillHover : "transparent",
        border: { width: 1, color: selected ? alpha(color.accent, 0.6) : "transparent" },
        cursor: "pointer",
        transition: { default: look.motion.control },
      })}
    >
      <Icon icon={choice.icon} size={15} color={selected ? color.accent : color.text} />
      <Label
        role="body"
        color={selected ? color.bright : color.text}
        weight={selected ? 600 : 400}
        maxLines={1}
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
      >
        {choice.label}
      </Label>
      {choice.badge !== "" && (
        <Box
          paddingX={look.px(6)}
          paddingY={look.px(2)}
          radius={innerRadius(look)}
          fill={selected ? alpha(color.accent, 0.16) : alpha(color.text, 0.06)}
          border={{ width: 1, color: selected ? alpha(color.accent, 0.35) : alpha(color.text, 0.1) }}
          flexShrink={0}
        >
          <Label role="caption" color={selected ? color.accent : color.dim} weight={selected ? 600 : 400}>
            {choice.badge}
          </Label>
        </Box>
      )}
    </Pressable>
  );
}

function PreviewPane({
  choice,
  outputs,
  width,
  height,
}: {
  choice: ShareChoice | undefined;
  outputs: readonly OutputInfo[];
  width: number;
  height: number;
}) {
  const look = useLook();
  const { color } = look;
  const pad = look.space.lg;
  const innerW = Math.max(80, width - 2 * pad);
  const footerH = look.px(36);
  const stageH = Math.max(96, height - 2 * pad - footerH - look.space.md);

  let visual: ReturnType<typeof Box> | null = null;
  let captionTitle = "No source selected";
  let captionMeta = "";

  if (choice?.kind === "window") {
    const fitted = fitAspect(choice.width, choice.height, innerW - look.px(12), stageH - look.px(12));
    captionTitle = choice.label;
    captionMeta = [choice.badge, choice.appName, `${choice.width}×${choice.height}`].filter(Boolean).join(" · ");
    visual = (
      <Box
        width={fitted.width}
        height={fitted.height}
        radius={innerRadius(look)}
        border={{ width: 1, color: alpha(color.accent, 0.45) }}
        clip
        interactive={false}
      >
        <Mirror window={choice.windowId} width={fitted.width} height={fitted.height} radius={innerRadius(look)} />
      </Box>
    );
  } else if (choice?.kind === "output") {
    captionTitle = choice.label;
    captionMeta = [choice.output, `${choice.width}×${choice.height}`, choice.scale !== 1 ? `${choice.scale}×` : ""]
      .filter(Boolean)
      .join(" · ");
    if (outputs.length > 1) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const out of outputs) {
        minX = Math.min(minX, out.x);
        minY = Math.min(minY, out.y);
        maxX = Math.max(maxX, out.x + out.width);
        maxY = Math.max(maxY, out.y + out.height);
      }
      const totalW = Math.max(1, maxX - minX);
      const totalH = Math.max(1, maxY - minY);
      const boxMaxW = innerW - look.px(16);
      const boxMaxH = stageH - look.px(16);
      const scaleF = Math.min(boxMaxW / totalW, boxMaxH / totalH);
      const layoutW = Math.max(40, Math.round(totalW * scaleF));
      const layoutH = Math.max(30, Math.round(totalH * scaleF));
      visual = (
        <Box width={layoutW} height={layoutH} position="relative" interactive={false}>
          {outputs.map((out) => {
            const active = out.name === choice.output;
            const mw = Math.max(16, Math.round(out.width * scaleF) - 2);
            const mh = Math.max(12, Math.round(out.height * scaleF) - 2);
            return (
              <Box
                key={out.name}
                position="absolute"
                x={Math.round((out.x - minX) * scaleF)}
                y={Math.round((out.y - minY) * scaleF)}
                width={mw}
                height={mh}
                radius={innerRadius(look)}
                fill={active ? alpha(color.accent, 0.2) : alpha(color.text, 0.06)}
                border={{ width: active ? 2 : 1, color: active ? color.accent : alpha(color.text, 0.2) }}
                alignItems="center"
                justifyContent="center"
                interactive={false}
              >
                <Label role="caption" color={active ? color.bright : color.dim} weight={active ? 600 : 400}>
                  {out.name}
                </Label>
              </Box>
            );
          })}
        </Box>
      );
    } else {
      const fitted = fitAspect(choice.width, choice.height, innerW - look.px(24), stageH - look.px(24));
      visual = (
        <Box
          width={fitted.width}
          height={fitted.height}
          radius={innerRadius(look)}
          fill={alpha(color.accent, 0.14)}
          border={{ width: 2, color: alpha(color.accent, 0.65) }}
          flexDirection="column"
          clip
          interactive={false}
        >
          <Rect width={fitted.width} height={look.px(8)} fill={alpha(color.accent, 0.32)} interactive={false} />
          <Box flexGrow={1} alignItems="center" justifyContent="center" interactive={false}>
            <Icon icon="monitor" size={24} color={color.accent} />
          </Box>
        </Box>
      );
    }
  } else if (choice?.kind === "area") {
    const refOut = outputs[0];
    const fitted = fitAspect(refOut?.width ?? 16, refOut?.height ?? 10, innerW - look.px(24), stageH - look.px(24));
    const selW = Math.round(fitted.width * 0.56);
    const selH = Math.round(fitted.height * 0.54);
    captionTitle = "Custom region";
    captionMeta = "Drag any area on screen after confirming";
    visual = (
      <Box
        width={fitted.width}
        height={fitted.height}
        radius={innerRadius(look)}
        fill={alpha(color.text, 0.05)}
        border={{ width: 1, color: alpha(color.text, 0.2) }}
        alignItems="center"
        justifyContent="center"
        interactive={false}
      >
        <Box
          width={selW}
          height={selH}
          radius={innerRadius(look)}
          fill={alpha(color.accent, 0.16)}
          border={{ width: 2, color: color.accent }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
        >
          <Icon icon="square" size={18} color={color.accent} />
        </Box>
      </Box>
    );
  }

  return (
    <Box
      width={width}
      height={height}
      padding={pad}
      radius={innerRadius(look)}
      fill={alpha(color.text, 0.04)}
      border={{ width: 1, color: alpha(color.text, 0.12) }}
      flexDirection="column"
      justifyContent="space-between"
      interactive={false}
    >
      <Box width={innerW} height={stageH} alignItems="center" justifyContent="center" interactive={false}>
        {visual}
      </Box>
      <Box width={innerW} height={footerH} flexDirection="column" justifyContent="center" gap={look.px(2)} interactive={false}>
        <Text font={look.font} size={look.type.body} weight={600} color={color.bright} maxLines={1} width={innerW}>
          {captionTitle}
        </Text>
        {captionMeta !== "" && (
          <Text font={look.font} size={look.type.caption} color={color.dim} maxLines={1} width={innerW}>
            {captionMeta}
          </Text>
        )}
      </Box>
    </Box>
  );
}

function ShareCard({
  pending,
  pendingCount,
  width,
  height,
  onPickArea,
}: {
  pending: ShareInfo;
  pendingCount: number;
  width: number;
  height: number;
  onPickArea: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const outputs = useOutputs();
  const windows = useWindows();
  const meta = useMeta();
  const workspaces = useWorkspaces();
  const canvas = useCanvas();

  const rowHeight = look.px(38);
  const rowGap = look.px(4);
  const sectionHeight = look.px(22);
  const sectionGap = look.space.sm;

  const { screenChoices, windowChoices, allChoices, rowOffsets, contentHeight } = useMemo(() => {
    const screens: ShareChoice[] =
      pending.types.includes("screen") && outputs.length > 0
        ? [
            ...outputs.map((out) => ({
              kind: "output" as const,
              key: `output:${out.name}`,
              icon: "monitor" as const,
              label: outputs.length === 1 ? "Entire screen" : out.name,
              detail: `${out.width}×${out.height}`,
              badge: `${out.width}×${out.height}`,
              output: out.name,
              width: out.width,
              height: out.height,
              scale: out.scale,
            })),
            {
              kind: "area" as const,
              key: "area",
              icon: "square" as const,
              label: "Select an area…",
              detail: "Drag region",
              badge: "Region",
            },
          ]
        : [];

    const wsByRoom = new Map<number, { number: number; active: boolean }>();
    for (const ws of workspaces.list) wsByRoom.set(ws.id, ws);

    type RankedWindow = {
      choice: Extract<ShareChoice, { kind: "window" }>;
      priority: number;
      wsOrder: number;
    };

    const rankedWindows: RankedWindow[] = pending.types.includes("window")
      ? windows.map((win) => {
          const title = win.title.trim();
          const rawApp = win.appId.trim();
          const appName = rawApp ? formatAppName(rawApp) : "";
          const label = title || appName || "Untitled window";
          const detail = title && appName && appName.toLowerCase() !== title.toLowerCase() ? appName : "";
          const roomId = meta.state.roomOf[win.id];
          const ws = roomId !== undefined ? wsByRoom.get(roomId) : undefined;
          const onCanvas = roomId !== undefined && roomId === canvas.room;
          const badge = ws ? `WS ${ws.number}` : onCanvas ? "Canvas" : "";
          const focused = win.id === meta.focused;
          const box = meta.boxes.get(win.id);
          const priority = focused ? 0 : ws?.active ? 1 : ws ? 2 : 3;
          return {
            choice: {
              kind: "window",
              key: `window:${win.id}`,
              icon: "window",
              label,
              appName,
              detail,
              badge,
              focused,
              windowId: win.id,
              width: Math.max(1, Math.round(box?.width ?? win.width)),
              height: Math.max(1, Math.round(box?.height ?? win.height)),
            },
            priority,
            wsOrder: ws?.number ?? 999,
          };
        })
      : [];

    rankedWindows.sort(
      (a, b) => a.priority - b.priority || a.wsOrder - b.wsOrder || a.choice.label.localeCompare(b.choice.label),
    );
    const wins = rankedWindows.map((item) => item.choice);
    const all = [...screens, ...wins];

    const showSections = screens.length > 0 && wins.length > 0;
    const offsets: number[] = [];
    let y = 0;
    if (screens.length > 0) {
      if (showSections) y += sectionHeight + rowGap;
      for (let i = 0; i < screens.length; i++) {
        offsets.push(y);
        y += rowHeight + (i < screens.length - 1 ? rowGap : 0);
      }
    }
    if (wins.length > 0) {
      if (screens.length > 0) y += rowGap;
      if (showSections) y += (screens.length > 0 ? sectionGap : 0) + sectionHeight + rowGap;
      for (let i = 0; i < wins.length; i++) {
        offsets.push(y);
        y += rowHeight + (i < wins.length - 1 ? rowGap : 0);
      }
    }

    return {
      screenChoices: screens,
      windowChoices: wins,
      allChoices: all,
      rowOffsets: offsets,
      contentHeight: y,
    };
  }, [
    pending.types,
    outputs,
    windows,
    workspaces.list,
    meta.state.roomOf,
    meta.focused,
    meta.boxes,
    canvas.room,
    rowHeight,
    rowGap,
    sectionHeight,
    sectionGap,
  ]);

  const [selected, setSelected] = useState(0);
  const submittedRef = useRef(false);
  const scrollRef = useRef<ScrollViewHandle>(null);
  const scrollOffsetRef = useRef(0);

  useEffect(() => {
    setSelected(0);
    submittedRef.current = false;
    scrollOffsetRef.current = 0;
    scrollRef.current?.scrollTo(0, { animated: false });
  }, [pending.id]);

  const clampedSelected = allChoices.length > 0 ? Math.max(0, Math.min(selected, allChoices.length - 1)) : 0;
  const activeChoice = allChoices[clampedSelected];

  const listMaxHeight = Math.min(look.px(320), Math.max(look.px(160), height - look.px(250)));
  const viewHeight = allChoices.length > 0 ? Math.min(contentHeight, listMaxHeight) : look.px(48);

  useEffect(() => {
    if (allChoices.length === 0) return;
    const rowTop = rowOffsets[clampedSelected] ?? 0;
    const rowBottom = rowTop + rowHeight;
    const top = scrollOffsetRef.current;
    const bottom = top + viewHeight;
    if (rowTop < top) {
      scrollRef.current?.scrollTo(rowTop, { animated: !look.reduced });
    } else if (rowBottom > bottom) {
      scrollRef.current?.scrollTo(Math.max(0, rowBottom - viewHeight), { animated: !look.reduced });
    }
  }, [clampedSelected, rowOffsets, rowHeight, viewHeight, allChoices.length, look.reduced]);

  const confirmChoice = (choice: ShareChoice | undefined) => {
    if (!choice || submittedRef.current) return;
    if (choice.kind === "area") {
      onPickArea();
      return;
    }
    submittedRef.current = true;
    if (choice.kind === "output") acceptShare(pending.id, { output: choice.output });
    else acceptShare(pending.id, { window: choice.windowId });
  };

  const cancel = () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    cancelShare(pending.id);
  };

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Escape" && !event.repeat) {
      cancel();
      return;
    }
    if (allChoices.length === 0) return;
    if (event.key === "Up" || event.key === "ArrowUp" || event.key === "k") {
      setSelected((clampedSelected - 1 + allChoices.length) % allChoices.length);
    } else if (event.key === "Down" || event.key === "ArrowDown" || event.key === "j") {
      setSelected((clampedSelected + 1) % allChoices.length);
    } else if (event.key === "Home") {
      setSelected(0);
    } else if (event.key === "End") {
      setSelected(allChoices.length - 1);
    } else if (event.key === "Tab" && !event.repeat && screenChoices.length > 0 && windowChoices.length > 0) {
      setSelected(clampedSelected < screenChoices.length ? screenChoices.length : 0);
    } else if ((event.key === "Return" || event.key === "KP_Enter" || event.key === "space") && !event.repeat) {
      confirmChoice(activeChoice);
    }
  });

  const wide = width >= 720;
  const borderEdge = cardBorderWidth("menu");
  const pad = look.size.panelPad;
  const cardWidth = Math.min(look.px(wide ? 660 : 440), width - 2 * look.px(24));
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const colGap = look.space.xl;
  const listWidth = wide ? Math.round(innerWidth * 0.54) : innerWidth;
  const previewWidth = wide ? innerWidth - listWidth - colGap : 0;
  const previewHeight = Math.max(look.px(210), viewHeight);

  const badgeSize = look.px(36);
  const headerTextWidth = Math.max(80, innerWidth - badgeSize - look.space.lg - (pendingCount > 1 ? look.px(56) : 0));

  const hasScreens = screenChoices.length > 0;
  const hasWindows = windowChoices.length > 0;
  const showSections = hasScreens && hasWindows;
  const title = pending.types.includes("screen") ? "Share your screen" : "Share a window";
  const appDisplay = formatAppName(pending.app);
  const subtitle = pending.app ? `${appDisplay} wants to view your screen` : "Choose what to share";
  const primaryLabel = activeChoice?.kind === "area" ? "Select area…" : "Share";
  const actionDisabled = allChoices.length === 0;

  return (
    <Card
      variant="menu"
      width={cardWidth}
      padding={pad + borderEdge}
      initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.96) }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* Header */}
      <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.lg}>
        <Box
          width={badgeSize}
          height={badgeSize}
          flexShrink={0}
          alignItems="center"
          justifyContent="center"
          radius={innerRadius(look)}
          fill={alpha(color.accent, 0.14)}
          border={{ width: 1, color: alpha(color.accent, 0.35) }}
          transition={{ fill: look.motion.theme, border: look.motion.theme }}
        >
          <Icon icon="cast" size={16} color={color.accent} />
        </Box>
        <Box width={headerTextWidth} flexDirection="column" gap={look.px(2)}>
          <Text
            font={look.font}
            size={look.type.title}
            weight={600}
            color={color.bright}
            maxLines={1}
            width={headerTextWidth}
            transition={{ color: look.motion.theme }}
          >
            {title}
          </Text>
          <Text
            font={look.font}
            size={look.type.caption}
            color={color.dim}
            maxLines={2}
            width={headerTextWidth}
            transition={{ color: look.motion.theme }}
          >
            {subtitle}
          </Text>
        </Box>
        {pendingCount > 1 && (
          <Box
            paddingX={look.space.sm}
            paddingY={look.px(3)}
            radius={innerRadius(look)}
            fill={alpha(color.accent, 0.14)}
            border={{ width: 1, color: alpha(color.accent, 0.3) }}
            flexShrink={0}
          >
            <Label role="caption" color={color.accent} weight={600}>
              {`1 of ${pendingCount}`}
            </Label>
          </Box>
        )}
      </Box>

      {/* Source list + live Mirror preview */}
      <Box width={innerWidth} marginTop={look.space.xl} flexDirection="row" alignItems="flex-start" gap={colGap}>
        <Box width={listWidth} flexDirection="column">
          {allChoices.length === 0 ? (
            <Box width={listWidth} height={viewHeight} alignItems="center" justifyContent="center">
              <Label role="body" color={color.dim}>
                No screens or windows available to share
              </Label>
            </Box>
          ) : (
            <ScrollView
              ref={scrollRef}
              width={listWidth}
              height={viewHeight}
              flexShrink={0}
              onScroll={(offset) => {
                scrollOffsetRef.current = offset;
              }}
            >
              <Box width={listWidth} flexDirection="column" gap={rowGap} flexShrink={0}>
                {hasScreens && (
                  <>
                    {showSections && (
                      <Box width={listWidth} height={sectionHeight} justifyContent="center" paddingX={look.px(2)} flexShrink={0}>
                        <Label role="caption" color={color.dim} weight={700}>
                          SCREENS
                        </Label>
                      </Box>
                    )}
                    {screenChoices.map((choice, index) => (
                      <ShareChoiceRow
                        key={choice.key}
                        choice={choice}
                        selected={clampedSelected === index}
                        width={listWidth}
                        height={rowHeight}
                        onSelect={() => setSelected(index)}
                        onActivate={() => confirmChoice(choice)}
                      />
                    ))}
                  </>
                )}
                {hasWindows && (
                  <>
                    {showSections && (
                      <Box
                        width={listWidth}
                        height={sectionHeight}
                        marginTop={hasScreens ? sectionGap : 0}
                        justifyContent="center"
                        paddingX={look.px(2)}
                        flexShrink={0}
                      >
                        <Label role="caption" color={color.dim} weight={700}>
                          WINDOWS
                        </Label>
                      </Box>
                    )}
                    {windowChoices.map((choice, index) => {
                      const flatIndex = screenChoices.length + index;
                      return (
                        <ShareChoiceRow
                          key={choice.key}
                          choice={choice}
                          selected={clampedSelected === flatIndex}
                          width={listWidth}
                          height={rowHeight}
                          onSelect={() => setSelected(flatIndex)}
                          onActivate={() => confirmChoice(choice)}
                        />
                      );
                    })}
                  </>
                )}
              </Box>
            </ScrollView>
          )}
        </Box>

        {wide && <PreviewPane choice={activeChoice} outputs={outputs} width={previewWidth} height={previewHeight} />}
      </Box>

      {/* Footer */}
      <Box
        width={innerWidth}
        marginTop={look.space.xl}
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        gap={look.space.md}
      >
        <Label role="caption" color={color.dim}>
          ↑↓ Choose · Enter Share · Esc Cancel
        </Label>
        <Box flexDirection="row" alignItems="center" gap={look.space.md}>
          <Pressable
            onPress={cancel}
            focusable={false}
            style={({ hovered, pressed }) => {
              const paint = controlPaint(look, { hovered, pressed });
              return {
                height: look.size.control,
                paddingX: look.space.xl,
                alignItems: "center",
                justifyContent: "center",
                radius: innerRadius(look),
                fill: paint.fill,
                border: { width: 1, color: paint.border },
                cursor: "pointer",
                transition: { default: look.motion.control },
              };
            }}
          >
            <Text font={look.font} size={look.type.body} color={color.text} maxLines={1} transition={{ color: look.motion.theme }}>
              Cancel
            </Text>
          </Pressable>
          <Pressable
            onPress={() => confirmChoice(activeChoice)}
            disabled={actionDisabled}
            focusable={false}
            style={({ hovered, pressed }) => ({
              height: look.size.control,
              paddingX: look.space.xl,
              alignItems: "center",
              justifyContent: "center",
              radius: innerRadius(look),
              fill: alpha(color.accent, pressed && !actionDisabled ? 0.28 : hovered && !actionDisabled ? 0.22 : 0.16),
              border: { width: 1, color: actionDisabled ? color.line : color.accent },
              opacity: actionDisabled ? 0.6 : 1,
              cursor: actionDisabled ? "default" : "pointer",
              transition: { default: look.motion.control },
            })}
          >
            <Text font={look.font} size={look.type.body} weight={600} color={actionDisabled ? color.dim : color.bright} maxLines={1}>
              {primaryLabel}
            </Text>
          </Pressable>
        </Box>
      </Box>
    </Card>
  );
}

/** Mounted inside the guarded world so desktop portal ScreenCast requests prompt on screen. */
export function Share() {
  const look = useLook();
  const { output } = useSession();
  const outputs = useOutputs();
  const shares = useShares();
  const pendingList = shares.filter((share) => share.source === null);
  const pending = pendingList[0];
  const [pickingArea, setPickingArea] = useState(false);

  const pendingId = pending?.id ?? null;
  useEffect(() => {
    setPickingArea(false);
  }, [pendingId]);

  if (!pending) return null;

  if (pickingArea && pending.types.includes("screen")) {
    return <AreaPicker pending={pending} outputs={outputs} onDone={() => setPickingArea(false)} />;
  }

  return (
    <>
      {outputs.map((out) => (
        <Screen key={out.name} output={out.name}>
          <Box
            x={0}
            y={0}
            width={out.width}
            height={out.height}
            fill={alpha(look.color.background, 0.52)}
            alignItems="center"
            justifyContent="center"
            onPointerDown={(event) => {
              event.stopPropagation();
              if ((event.button ?? mouseButton.left) !== mouseButton.left) return;
              cancelShare(pending.id);
            }}
            onWheel={(event) => event.stopPropagation()}
          >
            {out.name === output.name && (
              <ShareCard
                pending={pending}
                pendingCount={pendingList.length}
                width={out.width}
                height={out.height}
                onPickArea={() => setPickingArea(true)}
              />
            )}
          </Box>
        </Screen>
      ))}
    </>
  );
}
