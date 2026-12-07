import { useEffect, useMemo, useState } from "react";
import { Box, Image, Rect, instant, launch, scale, translate, tween, type Rectangle } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession } from "../session.js";
import { after, alpha, iconSize, measureMonospace, useLook } from "../style.js";
import { clearTaken, openTaken, secondAction, type Taken } from "../system/capture.js";
import { Card, Icon, cardBorderWidth, controlPaint, innerRadius, Label } from "../ui.js";

const thumbMost = { width: 248, height: 156 };

export function TakenCard({ taken, hidden }: { taken: Taken; hidden: boolean }) {
  const session = useSession();
  const look = useLook();
  const { from } = taken;
  const margin = look.size.edgeMargin;
  const border = cardBorderWidth("popup");
  const pad = look.px(6);
  const caption = look.px(28);
  const line = look.px(2);
  const below = look.px(4);

  const fit = Math.min(look.px(thumbMost.width) / from.width, look.px(thumbMost.height) / from.height, 1);
  const thumb = { width: Math.max(1, Math.round(from.width * fit)), height: Math.max(1, Math.round(from.height * fit)) };
  const inset = Math.max(pad, look.radius + below);
  const said = taken.kind === "picture" ? "Screenshot saved and copied" : "Screen recording saved";
  const actions = [
    { label: "Open", run: () => openTaken(taken.path) },
    ...[secondAction(taken.kind)].flatMap((second) =>
      second ? [{ label: second.label, run: () => launch(second.command(taken.path)) }] : [],
    ),
  ];
  const [hovered, setHovered] = useState(false);
  const actionHeight = look.px(20);
  const actionWidths = actions.map((action) => measureMonospace(action.label, look.type.small) + 1 + 2 * look.space.lg);
  const actionsWidth = actionWidths.reduce((sum, width) => sum + width, 0) + look.space.sm * (actions.length - 1);
  const captionWidth =
    2 * inset +
    Math.round(look.px(12) * 1.25) +
    measureMonospace(said, look.type.body) +
    1 +
    Math.max(measureMonospace(taken.detail, look.type.small) + 1, actionsWidth) +
    3 * look.space.md;
  const well = {
    width: Math.max(thumb.width, captionWidth - 2 * pad, look.px(196)),
    height: Math.max(thumb.height, look.px(48)),
  };
  const card = {
    width: well.width + 2 * (pad + border),
    height: well.height + pad + caption + line + below + 2 * border,
  };
  const x = session.output.width - margin - card.width;
  const y = session.output.height - margin - card.height;
  const thumbX = x + border + pad + Math.round((well.width - thumb.width) / 2);
  const thumbY = y + border + pad + Math.round((well.height - thumb.height) / 2);

  const picture = taken.kind === "picture";
  const shutter = look.palette.mode === "dark" ? look.color.bright : look.color.background;
  const flight = useMemo(
    () => (look.reduced ? instant : tween(0.44, [0.33, 1, 0.68, 1], { delay: picture ? 0.05 : 0 })),
    [picture, look.reduced],
  );
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), look.reduced ? 0 : 700);
    return () => clearTimeout(timer);
  }, [look.reduced]);
  const arrive = useMemo(() => after(look.motion.popupIn, 0.24), [look.motion.popupIn]);
  const away = translate(look.px(24), 0);
  const playMark = look.px(28);
  const settled = useMemo(() => after(look.motion.popupIn, 0.46), [look.motion.popupIn]);
  const seconds = taken.kind === "picture" ? 5 : 10;
  const countdown = useMemo(() => (look.reduced ? instant : tween(seconds, "linear")), [seconds, look.reduced]);

  const inFlight = {
    x: thumbX,
    y: thumbY,
    width: thumb.width,
    height: thumb.height,
    interactive: false,
    opacity: hidden ? 0 : 1,
    initial: { x: from.x, y: from.y, width: from.width, height: from.height, opacity: picture ? 1 : 0 },
    exit: { opacity: 0, transform: away, transition: look.motion.popupOut },
    transition: {
      default: landed ? look.motion.popupIn : flight,
      opacity: hidden ? instant : look.motion.popupIn,
      border: look.motion.theme,
    },
  };

  return (
    <>
      <Card
        x={x}
        y={y}
        width={card.width}
        height={card.height}
        padding={border}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        opacity={hidden ? 0 : 1}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transform: away, transition: look.motion.popupOut }}
        transition={{
          default: look.motion.resize,
          opacity: hidden ? instant : landed ? look.motion.popupIn : arrive,
          transform: look.motion.popupIn,
          fill: look.motion.theme,
          border: look.motion.theme,
        }}
      >
        <Pressable
          onPress={() => {
            openTaken(taken.path);
            clearTaken();
          }}
          style={{ flexGrow: 1, flexDirection: "column", cursor: "pointer" }}
        >
          <Rect
            marginLeft={pad}
            marginTop={pad}
            width={well.width}
            height={well.height}
            radius={innerRadius(look)}
            fill={look.color.sunken}
            interactive={false}
          />
          <Box height={caption} flexDirection="row" alignItems="center" gap={look.space.md} paddingX={inset} interactive={false}>
            <Icon
              icon={taken.kind === "picture" ? "check" : "circle"}
              size={iconSize.small}
              tone={taken.kind === "picture" ? "green" : "red"}
              flexShrink={0}
            />
            <Label tone="bright" weight={600} flexShrink={1}>
              {said}
            </Label>
            <Box flexGrow={1} />
            <Label
              role="small"
              tone="dim"
              flexShrink={0}
              opacity={hovered ? 0 : 1}
              transition={{ default: look.motion.control, color: look.motion.theme }}
            >
              {taken.detail}
            </Label>
          </Box>
        </Pressable>
        <Box
          position="absolute"
          x={card.width - border - inset - actionsWidth}
          y={border + pad + well.height + Math.round((caption - actionHeight) / 2)}
          height={actionHeight}
          flexDirection="row"
          gap={look.space.sm}
          opacity={hovered ? 1 : 0}
          interactive={hovered}
          transition={{ opacity: look.motion.control }}
        >
          {actions.map((action, index) => (
            <Pressable
              key={action.label}
              onPress={() => {
                action.run();
                clearTaken();
              }}
              style={({ hovered: over, pressed }) => {
                const paint = controlPaint(look, { hovered: over, pressed });
                return {
                  width: actionWidths[index],
                  height: actionHeight,
                  alignItems: "center",
                  justifyContent: "center",
                  radius: innerRadius(look),
                  cursor: "pointer",
                  fill: paint.fill,
                  border: { width: 1, color: paint.border },
                  transform: scale(paint.scale),
                  transition: { default: look.motion.control, transform: look.motion.press },
                };
              }}
            >
              <Label role="small" tone="bright">
                {action.label}
              </Label>
            </Pressable>
          ))}
        </Box>
        <Rect
          position="absolute"
          x={inset + border}
          y={card.height - border - below - line}
          width={0}
          height={line}
          fill={taken.kind === "picture" ? look.color.value : look.color.urgent}
          interactive={false}
          initial={{ width: card.width - 2 * (inset + border) }}
          transition={{ width: countdown, fill: look.motion.theme }}
        />
      </Card>
      <Image src={taken.thumb} fit="fill" {...inFlight} />
      <Box border={{ width: 1, color: alpha(look.color.bright, 0.45) }} {...inFlight} />
      {!picture && (
        <Box
          x={thumbX + Math.round((thumb.width - playMark) / 2)}
          y={thumbY + Math.round((thumb.height - playMark) / 2)}
          width={playMark}
          height={playMark}
          radius={innerRadius(look)}
          fill={alpha(look.color.background, 0.78)}
          border={{ width: 1, color: alpha(look.color.bright, 0.45) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          opacity={hidden ? 0 : 1}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0, transform: away, transition: look.motion.popupOut }}
          transition={{
            default: look.motion.popupIn,
            opacity: hidden ? instant : landed ? look.motion.popupIn : settled,
          }}
        >
          <Icon icon="play" size={iconSize.small} tone="bright" />
        </Box>
      )}
      {picture && (
        <Rect
          {...from}
          fill={shutter}
          opacity={0}
          initial={{ opacity: 0.6 }}
          transition={{ opacity: look.motion.shutter }}
          interactive={false}
        />
      )}
    </>
  );
}

export function RecordingEdge({ area }: { area: Rectangle }) {
  const look = useLook();
  const edge = 2;
  const sides: Rectangle[] = [
    { x: area.x - edge, y: area.y - edge, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y + area.height, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y, width: edge, height: area.height },
    { x: area.x + area.width, y: area.y, width: edge, height: area.height },
  ];
  return (
    <>
      {sides.map((side, index) => (
        <Rect
          key={index}
          {...side}
          fill={look.color.urgent}
          interactive={false}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0, transition: look.motion.popupOut }}
          transition={{ opacity: look.motion.popupIn, fill: look.motion.theme }}
        />
      ))}
    </>
  );
}
