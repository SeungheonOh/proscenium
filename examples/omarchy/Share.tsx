/**
 * Desktop portal ScreenCast chooser modal and active screen-sharing bar chip
 * (`org.freedesktop.portal.ScreenCast`), matching Omarchy's modal card and
 * recording chip patterns.
 */

import { useEffect, useMemo, useState } from "react";
import {
  acceptShare,
  Box,
  cancelShare,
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
import { Pressable } from "proscenium/ui";
import { PanelScroll, SectionHeader } from "./popups/parts.js";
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
  | { kind: "output"; key: string; icon: GlyphName; label: string; detail: string; output: string }
  | { kind: "area"; key: string; icon: GlyphName; label: string; detail: string }
  | { kind: "window"; key: string; icon: GlyphName; label: string; detail: string; windowId: number };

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
    const chosen = clampedAreaTo(out, event);
    setStart(null);
    setArea(null);
    if (chosen && chosen.width >= minimumAreaSize && chosen.height >= minimumAreaSize) {
      acceptShare(pending.id, {
        output: chosen.output,
        region: { x: chosen.x, y: chosen.y, width: chosen.width, height: chosen.height },
      });
    }
    onDone();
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
            justifyContent="center"
            alignItems="center"
            fill={alpha(look.color.background, 0.45)}
            cursor="crosshair"
            initial={look.reduced ? undefined : { opacity: 0 }}
            transition={{ default: look.motion.popupIn }}
            onPointerDown={(event) => {
              event.stopPropagation();
              if ((event.button ?? mouseButton.left) !== mouseButton.left) return;
              const x = Math.max(0, Math.min(out.width, Math.round(event.screenX)));
              const y = Math.max(0, Math.min(out.height, Math.round(event.screenY)));
              setStart({ output: out.name, x, y });
              setArea({ output: out.name, x, y, width: 0, height: 0 });
            }}
            onPointerMove={start?.output === out.name ? (event) => setArea(clampedAreaTo(out, event)) : undefined}
            onPointerUp={(event) => handlePointerUp(out, event)}
            onWheel={(event) => event.stopPropagation()}
          >
            {area?.output === out.name ? (
              <Rect
                position="absolute"
                x={area.x}
                y={area.y}
                width={area.width}
                height={area.height}
                radius={innerRadius(look)}
                fill={alpha(look.color.accent, 0.14)}
                border={{ width: 2, color: look.color.accent }}
                interactive={false}
              />
            ) : (
              <Label role="body" weight={600} color={look.color.bright}>
                Drag an area to share · Esc to go back
              </Label>
            )}
          </Box>
        </Screen>
      ))}
    </>
  );
}

function ShareChoiceRow({
  choice,
  selected,
  width,
  onSelect,
  onActivate,
}: {
  choice: ShareChoice;
  selected: boolean;
  width: number;
  onSelect: () => void;
  onActivate: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const labelWidth = Math.max(80, Math.round(width * 0.6));
  const detailWidth = Math.max(40, width - labelWidth - look.px(38));

  return (
    <Pressable
      onPress={onActivate}
      onHoverChange={(hovered) => {
        if (hovered) onSelect();
      }}
      focusable={false}
      style={({ pressed }) => ({
        width,
        height: look.px(36),
        paddingX: look.space.lg,
        flexDirection: "row",
        alignItems: "center",
        gap: look.space.md,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : selected ? color.fillHover : "transparent",
        border: { width: 1, color: selected ? alpha(color.accent, 0.55) : "transparent" },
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
        width={labelWidth}
      >
        {choice.label}
      </Label>
      {choice.detail !== "" && (
        <Label role="caption" color={color.dim} maxLines={1} align="end" width={detailWidth} flexShrink={0}>
          {choice.detail}
        </Label>
      )}
    </Pressable>
  );
}

function ShareCard({
  pending,
  width,
  height,
  onPickArea,
}: {
  pending: ShareInfo;
  width: number;
  height: number;
  onPickArea: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const outputs = useOutputs();
  const windows = useWindows();

  const { screenChoices, windowChoices, allChoices } = useMemo(() => {
    const screens: ShareChoice[] =
      pending.types.includes("screen") && outputs.length > 0
        ? [
            ...outputs.map((out) => ({
              kind: "output" as const,
              key: `output:${out.name}`,
              icon: "monitor" as const,
              label: outputs.length === 1 ? "Entire screen" : out.name,
              detail: `${out.width}×${out.height}`,
              output: out.name,
            })),
            {
              kind: "area" as const,
              key: "area",
              icon: "square" as const,
              label: "Select an area…",
              detail: "Drag region",
            },
          ]
        : [];

    const wins: ShareChoice[] = pending.types.includes("window")
      ? windows.map((win) => {
          const title = win.title.trim();
          const appId = win.appId.trim();
          const label = title || appId || "Untitled window";
          const detail = title && appId && appId !== title ? appId : "";
          return {
            kind: "window" as const,
            key: `window:${win.id}`,
            icon: "window" as const,
            label,
            detail,
            windowId: win.id,
          };
        })
      : [];

    return {
      screenChoices: screens,
      windowChoices: wins,
      allChoices: [...screens, ...wins],
    };
  }, [pending.types, outputs, windows]);

  const [selected, setSelected] = useState(0);

  useEffect(() => {
    setSelected(0);
  }, [pending.id]);

  const clampedSelected = allChoices.length > 0 ? Math.max(0, Math.min(selected, allChoices.length - 1)) : 0;

  const activate = (choice: ShareChoice | undefined) => {
    if (!choice) return;
    if (choice.kind === "output") acceptShare(pending.id, { output: choice.output });
    else if (choice.kind === "area") onPickArea();
    else acceptShare(pending.id, { window: choice.windowId });
  };

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Escape" && !event.repeat) {
      cancelShare(pending.id);
      return;
    }
    if (allChoices.length === 0) return;
    if (event.key === "Up" || event.key === "ArrowUp") {
      setSelected((clampedSelected - 1 + allChoices.length) % allChoices.length);
    } else if (event.key === "Down" || event.key === "ArrowDown") {
      setSelected((clampedSelected + 1) % allChoices.length);
    } else if ((event.key === "Return" || event.key === "KP_Enter") && !event.repeat) {
      activate(allChoices[clampedSelected]);
    }
  });

  const borderEdge = cardBorderWidth("menu");
  const pad = look.size.panelPad;
  const cardWidth = Math.min(look.px(440), width - 2 * look.px(24));
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const badgeSize = look.px(36);
  const headerTextWidth = Math.max(80, innerWidth - badgeSize - look.space.lg);
  const listMaxHeight = Math.min(look.px(340), Math.max(look.px(160), height - look.px(240)));

  const hasScreens = screenChoices.length > 0;
  const hasWindows = windowChoices.length > 0;
  const showSections = hasScreens && hasWindows;
  const title = pending.types.includes("screen") ? "Share your screen" : "Share a window";
  const subtitle = pending.app ? `${pending.app} wants to view your screen` : "Choose what to share";

  return (
    <Card
      variant="menu"
      width={cardWidth}
      padding={pad + borderEdge}
      initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.96) }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(event) => event.stopPropagation()}
    >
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
      </Box>

      <Box width={innerWidth} marginTop={look.space.xl}>
        {allChoices.length === 0 ? (
          <Label role="body" color={color.dim}>
            No screens or windows available to share
          </Label>
        ) : (
          <PanelScroll maxHeight={listMaxHeight}>
            <Box width={innerWidth} flexDirection="column" gap={look.px(4)}>
              {hasScreens && (
                <>
                  {showSections && <SectionHeader title="Screens" />}
                  {screenChoices.map((choice, index) => (
                    <ShareChoiceRow
                      key={choice.key}
                      choice={choice}
                      selected={clampedSelected === index}
                      width={innerWidth}
                      onSelect={() => setSelected(index)}
                      onActivate={() => activate(choice)}
                    />
                  ))}
                </>
              )}
              {hasWindows && (
                <>
                  {showSections && (
                    <Box width={innerWidth} marginTop={look.space.sm}>
                      <SectionHeader title="Windows" />
                    </Box>
                  )}
                  {windowChoices.map((choice, index) => {
                    const flatIndex = screenChoices.length + index;
                    return (
                      <ShareChoiceRow
                        key={choice.key}
                        choice={choice}
                        selected={clampedSelected === flatIndex}
                        width={innerWidth}
                        onSelect={() => setSelected(flatIndex)}
                        onActivate={() => activate(choice)}
                      />
                    );
                  })}
                </>
              )}
            </Box>
          </PanelScroll>
        )}
      </Box>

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
        <Pressable
          onPress={() => cancelShare(pending.id)}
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
  const pending = shares.find((share) => share.source === null);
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
              cancelShare(pending.id);
            }}
            onWheel={(event) => event.stopPropagation()}
          >
            {out.name === output.name && (
              <ShareCard
                pending={pending}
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
