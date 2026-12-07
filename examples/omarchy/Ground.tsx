/**
 * The ground: what the canvas's windows lie on, and what shows between two
 * workspaces as one slides to the next. On the canvas it is dragged to pan,
 * and it is alive: the dots near the pointer light up, a slow tide of the
 * accent drifts across, and where windows land a ring goes out through the
 * dots (`pulseGround`). Inside a workspace none of it shows, and none of it
 * is drawn.
 */

import { useSyncExternalStore } from "react";
import { Background, type StagePointerEvent } from "proscenium";
import { pickBackground } from "./backgrounds.js";
import { useSession } from "./session.js";
import { groundDot, groundGap, groundLight } from "./shaders.js";
import { alpha, mix, useLook, type Look } from "./style.js";

/** The ground's color. */
export function canvasGround(look: Look): string {
  return look.palette.mode === "dark" ? look.palette.darkerBackground : mix(look.color.background, "#000000", 0.08);
}

/** The last ring sent through the ground: where from, on the canvas, how long it waits, and which one it is. */
let pulse: { x: number; y: number; delay: number; count: number } = { x: 0, y: 0, delay: 0, count: 0 };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Seconds a ring takes to cross the ground and fade. */
const pulseTime = 0.7;

/**
 * Sends one ring out through the ground's dots from (X, Y) on the canvas: for
 * the moment windows land somewhere, e.g. gathered into a new workspace. It
 * leaves after DELAY seconds, for windows that are still on their way there.
 */
export function pulseGround(x: number, y: number, delay = 0): void {
  pulse = { x, y, delay, count: pulse.count + 1 };
  for (const listener of listeners) listener();
}

interface GroundProps {
  /** Whether the screen shows the canvas: only then is the ground lit, and dragged to pan. */
  canvas: boolean;
  onPointerDown?: (event: StagePointerEvent) => void;
}

/** Linux's code for the right button. */
const rightButton = 273;

export function Ground({ canvas, onPointerDown }: GroundProps) {
  const look = useLook();
  const session = useSession();
  const ring = useSyncExternalStore(subscribe, () => pulse);
  return (
    <Background
      fill={canvasGround(look)}
      grid={{ kind: "dots", color: alpha(look.color.text, canvas ? 0.26 : 0.14), spacing: groundGap, size: groundDot }}
      shaders={[groundLight(look, canvas, [ring.x, ring.y])]}
      // The ring: its reach played once from nothing to all the way out, slowing a little as it goes.
      animate={
        ring.count > 0
          ? { shaders: { life: { wave: [0, 1] } }, duration: pulseTime, delay: ring.delay, ease: [0.3, 0.5, 0.45, 1], key: ring.count }
          : null
      }
      pan={canvas}
      cursor={canvas ? "grab" : undefined}
      onPointerDown={(event) => {
        if (canvas) onPointerDown?.(event);
        // On a workspace's empty desktop, as on Omarchy's: a double press picks a background, a double right press a theme.
        else if (event.clickCount === 2 && !session.surface) {
          if (event.button === rightButton) session.open({ kind: "launcher", mode: "themes" });
          else pickBackground(session);
        }
      }}
      // The dots change with the ground: on a theme's change, and brighter as the screen goes out to the canvas.
      transition={{ fill: look.motion.theme, grid: look.motion.theme }}
    />
  );
}
