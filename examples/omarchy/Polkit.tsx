/**
 * Graphical Polkit / PAM authentication dialog: overlays the desktop with an
 * exclusive keyboard grab when polkit asks for authentication (pkexec, systemctl,
 * disk actions, etc.), matching Omarchy's polkit card aesthetics.
 */

import { userInfo } from "node:os";
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Rect, scale, Screen, translate, useKeyboardGrab, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession } from "./session.js";
import { alpha, useLook } from "./style.js";
import { cancelPolkitRequest, parsePolkitMessage, submitPolkitResponse, usePolkit, type PolkitPrompt } from "./system/polkit.js";
import { cardBorderWidth, Icon, innerRadius, Label } from "./ui.js";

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
      const secret = typed.current;
      resetInput();
      submitPolkitResponse(secret);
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

  const borderEdge = cardBorderWidth("menu");
  const cardWidth = Math.min(look.px(350), width - 2 * look.px(24));
  const fieldHeight = look.px(48);
  const padX = look.space.xl;
  const iconSlot = look.px(22);
  const innerWidth = Math.max(80, cardWidth - 2 * (borderEdge + padX) - iconSlot - look.space.lg);
  const dotSize = look.px(8);
  const dotPitch = look.px(14);
  const fit = Math.min(1, innerWidth / Math.max(1, count * dotPitch));
  const scaledPitch = Math.max(4, Math.floor(dotPitch * fit));
  const scaledDot = Math.max(3, Math.round(dotSize * fit));

  const shakeAnimate = useMemo(
    () => (!look.reduced && prompt.failedCount > 0 ? { ...shake, composite: "add" as const, key: prompt.failedCount } : undefined),
    [look.reduced, prompt.failedCount],
  );

  const borderColor = errorFlash ? color.red : prompt.submitted ? color.line : color.accent;
  const placeholder = errorFlash
    ? "Wrong password"
    : prompt.submitted
      ? "Checking…"
      : prompt.prompt.replace(/:?\s*$/, "") || "Enter password";

  return (
    <Box
      flexDirection="column"
      alignItems="center"
      gap={look.space.md}
      initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.96) }}
      transition={{ default: look.motion.popupIn }}
    >
      {/* Justification pill */}
      <Box
        maxWidth={Math.min(look.px(520), width - 2 * look.px(24))}
        flexDirection="column"
        alignItems="center"
        gap={look.px(3)}
        paddingX={look.space.xl}
        paddingY={look.space.md}
        radius={innerRadius(look)}
        fill={alpha(color.background, 0.94)}
        border={{ width: 1, color: color.line }}
      >
        <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
          <Label role="body" weight={600} tone="bright" align="center" flexShrink={1}>
            {title}
          </Label>
          {otherUser && (
            <Label role="caption" weight={600} tone="accent">
              {`as ${prompt.user}`}
            </Label>
          )}
        </Box>
        {program !== "" && (
          <Label role="small" tone="dim" align="center" flexShrink={1}>
            {program}
          </Label>
        )}
      </Box>

      {/* Main password field card */}
      <Box
        width={cardWidth}
        height={fieldHeight + 2 * borderEdge}
        flexDirection="row"
        alignItems="center"
        gap={look.space.lg}
        paddingX={padX}
        radius={look.radius}
        fill={alpha(color.background, 0.96)}
        border={{ width: borderEdge, color: borderColor }}
        animate={shakeAnimate}
        transition={{ border: look.motion.control }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Box width={iconSlot} alignItems="center" flexShrink={0}>
          <Icon icon="lock" size={16} color={errorFlash ? color.red : color.accent} />
        </Box>
        <Box flexGrow={1} flexShrink={1} height={fieldHeight} justifyContent="center" clip>
          {prompt.echo && count > 0 ? (
            <Label role="subtitle" tone="bright">
              {echoText}
            </Label>
          ) : count > 0 ? (
            <Box flexDirection="row" alignItems="center">
              {Array.from({ length: count }, (_, idx) => (
                <Box key={idx} width={scaledPitch} alignItems="center" justifyContent="center">
                  <Rect width={scaledDot} height={scaledDot} radius={scaledDot / 2} fill={color.bright} />
                </Box>
              ))}
            </Box>
          ) : (
            <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
              {!prompt.submitted && !errorFlash && prompt.responseRequired && (
                <Rect width={Math.max(1, look.px(2))} height={look.px(18)} fill={color.accent} />
              )}
              <Label role="subtitle" color={errorFlash ? color.red : alpha(color.text, 0.55)}>
                {placeholder}
              </Label>
            </Box>
          )}
        </Box>
      </Box>

      {/* PAM info / error notice */}
      {(prompt.error || prompt.info) !== "" && (
        <Box
          paddingX={look.space.lg}
          paddingY={look.space.xs}
          radius={innerRadius(look)}
          fill={alpha(color.background, 0.92)}
          border={{ width: 1, color: prompt.error ? color.red : color.line }}
        >
          <Label role="caption" color={prompt.error ? color.red : color.dim}>
            {prompt.error || prompt.info}
          </Label>
        </Box>
      )}

      {/* Cancel button pill */}
      <Pressable
        onPress={cancelPolkitRequest}
        focusable={false}
        style={({ hovered, pressed }) => ({
          paddingX: look.space.lg,
          paddingY: look.space.xs,
          radius: innerRadius(look),
          fill: pressed ? color.fillPressed : hovered ? color.fillHover : alpha(color.background, 0.9),
          border: { width: 1, color: hovered ? color.lineHover : color.line },
          transform: scale(pressed ? 0.97 : 1),
          cursor: "pointer",
          transition: { default: look.motion.control, transform: look.motion.press },
        })}
      >
        <Label role="caption" tone="text">
          Cancel · Esc
        </Label>
      </Pressable>
    </Box>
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
            fill={alpha(look.color.background, 0.56)}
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
