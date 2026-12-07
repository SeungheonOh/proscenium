/**
 * Graphical Polkit / PAM authentication dialog: overlays the desktop with an
 * exclusive keyboard grab when polkit asks for authentication (pkexec, systemctl,
 * disk actions, etc.), matching Omarchy's modal card design.
 */

import { userInfo } from "node:os";
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Rect, scale, Screen, Text, translate, useKeyboardGrab, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession } from "./session.js";
import { alpha, useLook } from "./style.js";
import { cancelPolkitRequest, parsePolkitMessage, submitPolkitResponse, usePolkit, type PolkitPrompt } from "./system/polkit.js";
import { Card, cardBorderWidth, cardInnerSize, controlPaint, Icon, innerRadius } from "./ui.js";

const longest = 256;

const shake = (() => {
  const outQuad = (t: number) => 1 - (1 - t) * (1 - t);
  const inOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
  const swings: [number, number, (t: number) => number][] = [
    [-12, 45, outQuad],
    [10, 60, inOutSine],
    [-6, 50, inOutSine],
    [3, 40, inOutSine],
    [0, 35, outQuad],
  ];
  const total = swings.reduce((sum, [, ms]) => sum + ms, 0);
  const values = [0];
  const offsets = [0];
  let from = 0;
  let at = 0;
  for (const [to, ms, ease] of swings) {
    for (let step = 1; step <= 4; step++) {
      values.push(from + (to - from) * ease(step / 4));
      offsets.push((at + (ms * step) / 4) / total);
    }
    from = to;
    at += ms;
  }
  return { transform: values.map((x) => translate(x, 0)), offsets, duration: total / 1000, ease: "linear" as const };
})();

type Stroke = { kind: "type"; text: string } | { kind: "erase" } | { kind: "clear" } | { kind: "submit" } | { kind: "cancel" } | null;

function strokeOf(event: StageKeyEvent): Stroke {
  if (!event.pressed) return null;
  const held = event.modifiers;
  const control = held.includes("control");
  if (event.key === "Escape") return event.repeat ? null : { kind: "cancel" };
  if (event.key === "Return" || event.key === "KP_Enter") return event.repeat ? null : { kind: "submit" };
  if (event.key === "BackSpace" || event.key === "Delete") return control ? { kind: "clear" } : { kind: "erase" };
  if (control && event.key.toLowerCase() === "u") return event.repeat ? null : { kind: "clear" };
  if (event.repeat || control || held.includes("alt") || held.includes("logo")) return null;
  const text = event.text;
  if (text === "" || text < " " || text === "\u007f") return null;
  return { kind: "type", text };
}

function PolkitCard({ prompt, width }: { prompt: PolkitPrompt; width: number }) {
  const look = useLook();
  const { color } = look;
  const typed = useRef("");
  const [count, setCount] = useState(0);
  const [echoText, setEchoText] = useState("");
  const [errorFlash, setErrorFlash] = useState(false);

  const resetInput = () => {
    typed.current = "";
    setCount(0);
    setEchoText("");
  };

  useEffect(() => {
    resetInput();
    setErrorFlash(false);
  }, [prompt.cookie]);

  useEffect(() => {
    if (prompt.failedCount === 0) return;
    resetInput();
    setErrorFlash(true);
    const timer = setTimeout(() => setErrorFlash(false), 1400);
    return () => clearTimeout(timer);
  }, [prompt.failedCount]);

  const submitCurrent = () => {
    if (prompt.submitted || !prompt.responseRequired) return;
    const secret = typed.current;
    resetInput();
    submitPolkitResponse(secret);
  };

  const handleKey = (event: StageKeyEvent) => {
    const stroke = strokeOf(event);
    if (!stroke) return;
    if (stroke.kind === "cancel") {
      resetInput();
      cancelPolkitRequest();
      return;
    }
    if (prompt.submitted || !prompt.responseRequired) return;
    if (stroke.kind === "submit") {
      submitCurrent();
      return;
    }
    if (stroke.kind === "type") typed.current = (typed.current + stroke.text).slice(0, longest);
    else if (stroke.kind === "erase") typed.current = [...typed.current].slice(0, -1).join("");
    else typed.current = "";
    setCount([...typed.current].length);
    setEchoText(prompt.echo ? typed.current : "");
    if (errorFlash) setErrorFlash(false);
  };

  useKeyboardGrab(handleKey);

  const { title, program } = parsePolkitMessage(prompt.message, prompt.agent);
  const currentUser = useMemo(() => {
    try {
      return userInfo().username;
    } catch {
      return "";
    }
  }, []);
  const otherUser = Boolean(prompt.user && currentUser && prompt.user !== currentUser);
  const subtitle = [program, otherUser ? `as ${prompt.user}` : ""].filter(Boolean).join(" · ");

  const borderEdge = cardBorderWidth("menu");
  const pad = look.size.panelPad;
  const cardWidth = Math.min(look.px(400), width - 2 * look.px(24));
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const badgeSize = look.px(36);
  const headerTextWidth = Math.max(80, innerWidth - badgeSize - look.space.lg);
  const fieldHeight = look.px(44);
  const fieldInner = Math.max(40, innerWidth - 2 * look.space.lg - 2);
  const dotBase = look.px(8);
  const pitchBase = look.px(13);
  const caretReserve = look.px(8);
  const fit = Math.min(1, (fieldInner - caretReserve) / Math.max(1, count * pitchBase));
  const pitch = Math.max(4, Math.floor(pitchBase * fit));
  const dotSize = Math.max(3, Math.round(dotBase * fit));

  const shakeAnimate = useMemo(
    () => (!look.reduced && prompt.failedCount > 0 ? { ...shake, composite: "add" as const, key: prompt.failedCount } : undefined),
    [look.reduced, prompt.failedCount],
  );

  const statusColor = errorFlash ? color.red : color.accent;
  const fieldBorder = errorFlash ? color.red : prompt.submitted ? color.line : color.accent;
  const placeholder = errorFlash
    ? "Wrong password"
    : prompt.submitted
      ? "Checking…"
      : prompt.prompt.replace(/:?\s*$/, "") || "Enter password";
  const notice = prompt.error || prompt.info;
  const actionDisabled = prompt.submitted || !prompt.responseRequired;

  return (
    <Card
      variant="menu"
      width={cardWidth}
      padding={pad + borderEdge}
      initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.96) }}
      animate={shakeAnimate}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* Header: icon badge + title / command subtitle */}
      <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.lg}>
        <Box
          width={badgeSize}
          height={badgeSize}
          flexShrink={0}
          alignItems="center"
          justifyContent="center"
          radius={innerRadius(look)}
          fill={alpha(statusColor, 0.14)}
          border={{ width: 1, color: alpha(statusColor, 0.35) }}
          transition={{ fill: look.motion.control, border: look.motion.control }}
        >
          <Icon icon="lock" size={16} color={statusColor} />
        </Box>
        <Box width={headerTextWidth} flexDirection="column" gap={look.px(2)}>
          <Text font={look.font} size={look.type.title} weight={600} color={color.bright} maxLines={2} width={headerTextWidth} transition={{ color: look.motion.theme }}>
            {title}
          </Text>
          {subtitle !== "" && (
            <Text font={look.font} size={look.type.caption} color={color.dim} maxLines={2} width={headerTextWidth} transition={{ color: look.motion.theme }}>
              {subtitle}
            </Text>
          )}
        </Box>
      </Box>

      {/* Password input box */}
      <Box
        width={innerWidth}
        height={fieldHeight}
        marginTop={look.space.xl}
        paddingX={look.space.lg}
        flexDirection="row"
        alignItems="center"
        radius={innerRadius(look)}
        fill={color.fill}
        border={{ width: 1, color: fieldBorder }}
        transition={{ fill: look.motion.theme, border: look.motion.control }}
        clip
      >
        {count === 0 ? (
          <Text
            font={look.font}
            size={look.type.body}
            color={errorFlash ? color.red : alpha(color.text, 0.55)}
            maxLines={1}
            width={fieldInner}
            transition={{ color: look.motion.theme }}
          >
            {placeholder}
          </Text>
        ) : prompt.echo ? (
          <Box width={fieldInner} flexDirection="row" alignItems="center" clip>
            <Text font={look.font} size={look.type.body} color={color.bright} maxLines={1} flexShrink={1} transition={{ color: look.motion.theme }}>
              {echoText}
            </Text>
            <Rect width={2} height={look.px(18)} marginLeft={look.px(2)} fill={color.accent} flexShrink={0} />
          </Box>
        ) : (
          <Box width={fieldInner} flexDirection="row" alignItems="center" clip>
            {Array.from({ length: count }, (_, idx) => (
              <Rect
                key={idx}
                width={dotSize}
                height={dotSize}
                marginLeft={idx === 0 ? 0 : Math.max(1, pitch - dotSize)}
                radius={dotSize / 2}
                fill={color.bright}
                flexShrink={0}
              />
            ))}
            <Rect key="caret" width={2} height={look.px(18)} marginLeft={look.px(4)} fill={color.accent} flexShrink={0} />
          </Box>
        )}
      </Box>

      {/* Inline PAM error / info message */}
      {notice !== "" && (
        <Text
          font={look.font}
          size={look.type.caption}
          color={prompt.error ? color.red : color.dim}
          maxLines={2}
          width={innerWidth}
          marginTop={look.space.sm}
          transition={{ color: look.motion.theme }}
        >
          {notice}
        </Text>
      )}

      {/* Action buttons */}
      <Box width={innerWidth} marginTop={look.space.xl} flexDirection="row" justifyContent="flex-end" alignItems="center" gap={look.space.md}>
        <Pressable
          onPress={cancelPolkitRequest}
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
          onPress={submitCurrent}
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
          <Text font={look.font} size={look.type.body} weight={600} color={actionDisabled ? color.dim : color.bright} maxLines={1} transition={{ color: look.motion.theme }}>
            {prompt.submitted ? "Checking…" : "Authenticate"}
          </Text>
        </Pressable>
      </Box>
    </Card>
  );
}

/** Mounted inside the guarded world so PAM/PolicyKit requests prompt graphically on screen. */
export function Polkit() {
  const look = useLook();
  const { output } = useSession();
  const outputs = useOutputs();
  const prompt = usePolkit();

  if (!prompt) return null;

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
            }}
            onWheel={(event) => event.stopPropagation()}
          >
            {out.name === output.name && <PolkitCard prompt={prompt} width={out.width} />}
          </Box>
        </Screen>
      ))}
    </>
  );
}
