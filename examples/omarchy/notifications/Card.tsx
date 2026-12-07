import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Image, Rect, Text, scale, type LayoutBox, type Motion, type StagePointerEvent } from "proscenium";
import { Expand } from "../Reveal.js";
import type { Notice } from "../session.js";
import { alpha, faint, measureMonospace, mouseButton, useLook } from "../style.js";
import { Card, Icon, ProgressBar, glyph, innerRadius } from "../ui.js";
import { ago, cardFont, type Measures, type Place } from "./layout.js";

/** How far a card drops in from; and how far it rises, or slides toward the edge, on its way out. */
export const notifyTravel = 24;
/** The longest a card waits for its picture before it comes in without it. */
const pictureWait = 200;

export interface NoticeCardProps {
  notice: Notice;
  x: number;
  y: number;
  place: Place;
  measures: Measures;
  /** Its deck is open. */
  open: boolean;
  hovered: boolean;
  /** The keyboard's card. */
  selected: boolean;
  /** The keyboard's button on it, by index. */
  button: number | null;
  now: number;
  initial?: { opacity: number; y: number };
  motion: Motion;
  /** Leaving, or out of the way of the control centre: unseen and untouchable. */
  away: boolean;
  onMeasure: (box: LayoutBox) => void;
  onEnter: () => void;
  onLeave: () => void;
  onActivate: () => void;
  onDismiss: () => void;
  onAction: (key: string) => void;
}

export function NoticeCard(props: NoticeCardProps) {
  const { notice, x, y, place, measures: m, open, hovered, selected, now, initial, motion, away } = props;
  const look = useLook();
  const { color } = look;
  const pressed = useRef<number | null>(null);
  const dim = faint(look, 1.4);
  const urgent = notice.urgency === 2;
  const low = notice.urgency === 0;
  const text = low ? faint(look, 1.15) : color.text;
  const tint = urgent ? color.urgent : low ? dim : color.accent;
  const body = notice.markup ?? notice.body;
  const hasBody = !!body;
  const actions = notice.actions ?? [];
  const hug = !hasBody && actions.length === 0 && notice.progress === undefined;
  const content = open || place.front;
  const actionsShown = actions.length > 0 && (open ? hovered || selected : place.front);
  const age = ago(notice.at, now);
  const font = cardFont(look.font);

  const pictured = !!(notice.image || notice.appIcon);
  const [ready, setReady] = useState(!pictured || !initial);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), pictureWait);
    return () => clearTimeout(timer);
  }, [ready]);

  const anonymous = !notice.app || notice.app === "notify-send";
  const glyphText = notice.glyph ?? (notice.icon ? glyph[notice.icon] : undefined);
  const compact = !notice.image && !notice.appIcon && !!glyphText && !hasBody;
  const lettered = !notice.image && !notice.appIcon && !glyphText && !anonymous;
  const [natural, setNatural] = useState({ title: 0, mark: 0 });

  let mark: ReactNode = null;
  if (notice.image || notice.appIcon) {
    mark = (
      <Image
        src={(notice.image ?? notice.appIcon)!}
        width={m.slot}
        height={m.slot}
        fit={notice.image ? "cover" : "contain"}
        radius={notice.image ? innerRadius(look) : 0}
        flexShrink={0}
        preload
        onLoad={() => setReady(true)}
        onError={() => setReady(true)}
      />
    );
  } else if (glyphText) {
    const iconPx = compact ? 14 : 28;
    mark = notice.glyph ? (
      <Box
        width={compact ? undefined : m.slot}
        height={compact ? undefined : m.slot}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
        onLayout={compact ? (box) => box.width !== natural.mark && setNatural((was) => ({ ...was, mark: box.width })) : undefined}
      >
        <Text font={`omarchy, ${look.font}`} size={look.px(iconPx)} color={text} maxLines={1} transition={{ color: look.motion.theme }}>
          {notice.glyph}
        </Text>
      </Box>
    ) : (
      <Box
        width={compact ? undefined : m.slot}
        height={compact ? undefined : m.slot}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
        onLayout={compact ? (box) => box.width !== natural.mark && setNatural((was) => ({ ...was, mark: box.width })) : undefined}
      >
        <Icon icon={notice.icon!} size={iconPx} slot={compact ? Math.round(look.px(iconPx) * 1.25) : m.slot} color={text} />
      </Box>
    );
  } else if (lettered) {
    mark = (
      <Box
        width={m.slot}
        height={m.slot}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
        radius={innerRadius(look)}
        fill={alpha(tint, 0.14)}
        transition={{ fill: look.motion.theme }}
      >
        <Text font={look.font} size={look.type.body} weight={600} color={dim} maxLines={1}>
          {notice.app!.slice(0, 1).toUpperCase()}
        </Text>
      </Box>
    );
  }

  // Only reserve trailing slot space when an age stamp is shown; otherwise keep left & right padding symmetric.
  const stampWidth = age ? measureMonospace(age, look.type.small) : 0;
  const closeWidth = look.px(16);
  const slotWidth = age ? Math.max(stampWidth, closeWidth) : 0;
  const fade = look.motion.dim;
  const alertSize = 12;
  const alertRoom = urgent ? Math.round(look.px(alertSize) * 1.25) + look.space.sm : 0;
  const markRoom = mark ? (compact ? natural.mark || Math.round(look.px(14) * 1.25) : m.slot) + (compact ? m.compactGap : m.gap) : 0;
  const trailingRoom = slotWidth > 0 ? m.stampGap + slotWidth : 0;
  // +4px slack keeps bold/italic ink overhang from clipping on hugged one-line cards.
  const hugged = 2 * (m.border + m.padX) + markRoom + alertRoom + Math.ceil(natural.title) + look.px(4) + trailingRoom;
  const cardWidth = hug ? Math.min(m.maxWidth, Math.max(m.minWidth, hugged)) : m.width;
  const innerCardWidth = Math.max(0, cardWidth - 2 * m.border);
  const innerPlaceWidth = Math.max(0, place.width - 2 * m.border);
  const innerPlaceHeight = Math.max(0, place.height - 2 * m.border);
  const headlineHeight = Math.round(m.titleSize * 1.35);

  const actionLines = Math.ceil(actions.length / 3);
  const actionsHeight =
    actions.length > 0
      ? actionLines * m.button + Math.max(0, actionLines - 1) * m.buttonGap + look.space.xl + m.padY
      : 0;

  const stop = (event: StagePointerEvent) => event.stopPropagation();

  return (
    <Card
      variant="popup"
      x={x}
      y={ready ? y : y - notifyTravel}
      width={place.width}
      height={place.height}
      padding={0}
      opacity={place.hidden || away || !ready ? 0 : place.opacity}
      transform={[scale(place.scale)]}
      originX={0.5}
      originY={0}
      clip
      interactive={!away && !place.hidden}
      initial={initial}
      {...(urgent ? { border: { width: m.border, color: color.urgent } } : null)}
      transition={{
        x: motion,
        y: motion,
        width: motion,
        height: motion,
        transform: motion,
        opacity: motion,
        fill: look.motion.theme,
        border: look.motion.theme,
      }}
      onPointerEnter={away ? undefined : props.onEnter}
      onPointerLeave={
        away
          ? undefined
          : () => {
              pressed.current = null;
              props.onLeave();
            }
      }
      onPointerDown={(event) => {
        pressed.current = event.button ?? mouseButton.left;
      }}
      onPointerUp={() => {
        const btn = pressed.current;
        pressed.current = null;
        if (btn === null) return;
        if (btn === mouseButton.left) props.onActivate();
        else props.onDismiss();
      }}
      cursor="pointer"
    >
      {/* Keyboard selection wash inset inside the Card's 2px border so it never paints over the border. */}
      <Rect
        position="absolute"
        x={m.border}
        y={m.border}
        width={innerPlaceWidth}
        height={innerPlaceHeight}
        radius={Math.max(0, look.radius - m.border)}
        fill={selected ? color.fillHover : alpha(color.text, 0)}
        transition={{ width: motion, height: motion, fill: look.motion.control }}
        interactive={false}
      />
      {hug && (
        <Text
          position="absolute"
          x={0}
          y={0}
          font={font}
          size={m.titleSize}
          weight={600}
          maxLines={1}
          opacity={0}
          interactive={false}
          onLayout={(box) => box.width !== natural.title && setNatural((was) => ({ ...was, title: box.width }))}
        >
          {notice.title}
        </Text>
      )}
      {/* Clipped inside the card border so content never bleeds over the 2px card edge during resize. */}
      <Box
        position="absolute"
        x={m.border}
        y={m.border}
        width={innerPlaceWidth}
        height={innerPlaceHeight}
        clip
        opacity={content ? 1 : 0}
        transition={{ width: motion, height: motion, opacity: content ? look.motion.dim : look.motion.notifyOut }}
      >
        <Box
          position="absolute"
          x={0}
          y={0}
          width={innerCardWidth}
          flexDirection="column"
          onLayout={(box) =>
            props.onMeasure({
              ...box,
              width: box.width + 2 * m.border,
              height: box.height + 2 * m.border,
            })
          }
        >
          <Box
            flexDirection="row"
            alignItems={compact ? "center" : "flex-start"}
            gap={compact ? m.compactGap : m.gap}
            paddingX={m.padX}
            paddingTop={m.padY}
            paddingBottom={actionsShown ? 0 : m.padY}
          >
            {mark}
            <Box
              flexDirection="column"
              flexGrow={1}
              flexShrink={1}
              flexBasis={0}
              gap={m.lineGap}
              minHeight={mark && !compact ? m.slot : undefined}
              justifyContent="center"
            >
              <Box flexDirection="row" alignItems="flex-start" gap={m.stampGap}>
                {urgent && (
                  <Box height={headlineHeight} justifyContent="center" flexShrink={0}>
                    <Icon icon="alert" size={alertSize} color={color.urgent} />
                  </Box>
                )}
                <Text
                  font={font}
                  size={m.titleSize}
                  weight={600}
                  color={text}
                  maxLines={2}
                  flexShrink={1}
                  flexGrow={1}
                  transition={{ color: look.motion.theme }}
                >
                  {notice.title}
                </Text>
                {slotWidth > 0 && (
                  <Box width={slotWidth} height={headlineHeight} flexShrink={0} alignItems="flex-end" justifyContent="center">
                    <Text
                      font={look.font}
                      size={look.type.small}
                      color={dim}
                      maxLines={1}
                      opacity={hovered ? 0 : 1}
                      transition={{ opacity: fade, color: look.motion.theme }}
                      interactive={false}
                    >
                      {age}
                    </Text>
                    <Close hovered={hovered} size={m.closeSize} dim={dim} fade={fade} backed={false} onPress={props.onDismiss} stop={stop} />
                  </Box>
                )}
              </Box>
              {hasBody && (
                <Text
                  font={font}
                  size={m.titleSize}
                  color={low ? dim : faint(look, 1.15)}
                  markup={notice.markup !== undefined}
                  maxLines={3}
                  transition={{ color: look.motion.theme }}
                >
                  {body}
                </Text>
              )}
              {notice.progress !== undefined && (
                <Box marginTop={look.space.sm}>
                  <ProgressBar value={notice.progress} height={look.px(4)} />
                </Box>
              )}
            </Box>
          </Box>
          {actions.length > 0 && (
            <Expand open={actionsShown} axis="y" size={actionsHeight} motion={motion}>
              <Actions
                actions={actions}
                measures={m}
                hints={selected}
                focused={props.button}
                onAction={props.onAction}
                stop={stop}
              />
            </Expand>
          )}
        </Box>
        {/* When no age stamp occupies a slot, overlay the hover close button in the top-right corner without reserving permanent dead space. */}
        {slotWidth === 0 && (
          <Box
            position="absolute"
            x={Math.max(0, innerPlaceWidth - m.padX - closeWidth)}
            y={m.padY + Math.max(0, Math.round((headlineHeight - closeWidth) / 2))}
            width={closeWidth}
            height={closeWidth}
          >
            <Close hovered={hovered} size={m.closeSize} dim={dim} fade={fade} backed onPress={props.onDismiss} stop={stop} />
          </Box>
        )}
      </Box>
    </Card>
  );
}

/** The ✕ that dismisses a card, there while the pointer is over it. */
function Close(props: {
  hovered: boolean;
  size: number;
  dim: string;
  fade: Motion;
  backed: boolean;
  onPress: () => void;
  stop: (event: StagePointerEvent) => void;
}) {
  const look = useLook();
  const [hot, setHot] = useState(false);
  const down = useRef(false);
  return (
    <Box
      position="absolute"
      x={0}
      y={0}
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent={props.backed ? "center" : "flex-end"}
      radius={props.backed ? innerRadius(look) : 0}
      fill={props.backed ? alpha(look.color.background, 0.9) : alpha(look.color.background, 0)}
      opacity={props.hovered ? 1 : 0}
      interactive={props.hovered}
      transition={{ opacity: props.fade, fill: look.motion.theme }}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => {
        setHot(false);
        down.current = false;
      }}
      onPointerDown={(event) => {
        props.stop(event);
        down.current = (event.button ?? mouseButton.left) === mouseButton.left;
      }}
      onPointerUp={(event) => {
        props.stop(event);
        if (down.current) props.onPress();
        down.current = false;
      }}
    >
      <Text
        font={look.font}
        size={props.size}
        color={hot ? look.color.text : props.dim}
        maxLines={1}
        transition={{ color: look.motion.control }}
        interactive={false}
      >
        ✕
      </Text>
    </Box>
  );
}

function Actions(props: {
  actions: readonly { key: string; label: string }[];
  measures: Measures;
  hints: boolean;
  focused: number | null;
  onAction: (key: string) => void;
  stop: (event: StagePointerEvent) => void;
}) {
  const { actions, measures: m } = props;
  const look = useLook();
  const lines: { key: string; label: string; index: number }[][] = [];
  actions.forEach((action, index) => {
    if (index % 3 === 0) lines.push([]);
    lines.at(-1)!.push({ ...action, index });
  });
  return (
    <Box flexDirection="column" gap={m.buttonGap} paddingX={m.padX} paddingTop={look.space.xl} paddingBottom={m.padY}>
      {lines.map((line, at) => (
        <Box key={at} flexDirection="row" gap={m.buttonGap} height={m.button}>
          {line.map((action) => (
            <Deed
              key={action.key}
              label={action.label}
              hint={props.hints && action.index < 9 ? String(action.index + 1) : ""}
              focused={props.focused === action.index}
              onPress={() => props.onAction(action.key)}
              stop={props.stop}
            />
          ))}
        </Box>
      ))}
    </Box>
  );
}

function Deed(props: {
  label: string;
  hint: string;
  focused: boolean;
  onPress: () => void;
  stop: (event: StagePointerEvent) => void;
}) {
  const look = useLook();
  const { color } = look;
  const [hot, setHot] = useState(false);
  const [held, setHeld] = useState(false);
  const lit = hot || props.focused;
  return (
    <Box
      flexGrow={1}
      flexBasis={0}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      gap={look.space.md}
      paddingX={look.size.controlPadX}
      clip
      radius={innerRadius(look)}
      fill={held ? color.fillPressed : lit ? color.fillHover : color.fill}
      border={{ width: 1, color: props.focused ? color.accent : hot ? color.lineHover : color.line }}
      transform={scale(held ? 0.97 : 1)}
      transition={{ default: look.motion.control, transform: look.motion.press }}
      cursor="pointer"
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => {
        setHot(false);
        setHeld(false);
      }}
      onPointerDown={(event) => {
        props.stop(event);
        setHeld((event.button ?? mouseButton.left) === mouseButton.left);
      }}
      onPointerUp={(event) => {
        props.stop(event);
        if (held) props.onPress();
        setHeld(false);
      }}
    >
      {props.hint && (
        <Text font={look.font} size={look.type.body} weight={600} color={color.accent} maxLines={1} flexShrink={0} interactive={false}>
          {props.hint}
        </Text>
      )}
      <Text
        font={cardFont(look.font)}
        size={look.type.body}
        color={color.text}
        maxLines={1}
        flexShrink={1}
        interactive={false}
        transition={{ color: look.motion.theme }}
      >
        {props.label}
      </Text>
    </Box>
  );
}
