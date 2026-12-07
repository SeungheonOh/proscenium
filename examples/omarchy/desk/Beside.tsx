import { useRef } from "react";
import { Group, instant, Rect, useWindow, type Animation, type Motion, type Rectangle } from "proscenium";
import { config } from "../config.js";
import { alpha, bezierAt, useLook } from "../style.js";

function groundIn(motion: Motion, since: number, now: number, a: number): Animation | undefined {
  if (motion.type !== "tween" || !motion.ease) return { opacity: [0, 1], duration: 0.12, ease: "linear", key: now };
  const ease = motion.ease;
  const duration = motion.duration;
  const start = Math.min(Math.max((now - since) / 1000, 0), duration);
  const left = duration - start;
  if (left < 0.02) return { opacity: [1, 1], duration: 0.02, ease: "linear", key: now };
  const at = (time: number) => bezierAt(ease, Math.min(time / duration, 1));
  const before = at(start);
  const steps = 10;
  const opacity: number[] = [];
  const offsets: number[] = [];
  for (let step = 0; step <= steps; step++) {
    const way = before >= 1 ? 1 : (at(start + (left * step) / steps) - before) / (1 - before);
    const shown = 1 - (1 - way) ** 3;
    opacity.push(step === steps ? 1 : Math.min(1, Math.max(0, (1 - (1 - a) / (1 - a * shown)) / a)));
    offsets.push(step / steps);
  }
  return { opacity, offsets, duration: left, ease: "linear", key: now };
}

function groundFade(motion: Motion, since: number, now: number): Animation | undefined {
  if (motion.type !== "tween" || !motion.ease) return { opacity: [1, 0], duration: 0.12, ease: "linear", key: now };
  const ease = motion.ease;
  const duration = motion.duration;
  const start = Math.min(Math.max((now - since) / 1000, 0), duration);
  const left = duration - start;
  if (left < 0.02) return { opacity: [1, 0], duration: 0.06, ease: "linear", key: now };
  const at = (time: number) => bezierAt(ease, Math.min(time / duration, 1));
  const before = at(start);
  const steps = 10;
  const opacity: number[] = [];
  const offsets: number[] = [];
  for (let step = 0; step <= steps; step++) {
    const way = before >= 1 ? 1 : (at(start + (left * step) / steps) - before) / (1 - before);
    const shown = 1 - (1 - way) ** 3;
    opacity.push(step === steps ? 0 : (200 * (1 - shown)) / (200 - 188 * shown));
    offsets.push(step / steps);
  }
  return { opacity, offsets, duration: left, ease: "linear", key: now };
}

/**
 * Fills exposed space beside a window's last committed frame while its box resizes
 * faster than the client draws, preventing bare wallpaper flashes.
 */
export function Beside(props: {
  id: number;
  box: Rectangle;
  from: Rectangle;
  motion: Motion;
  since: number | null;
  radius: number;
  alpha: number;
  ownAlpha: boolean;
}) {
  const { box, from, motion, since } = props;
  const look = useLook();
  const drawn = useWindow(props.id);
  const live = {
    width: drawn && drawn.width > 0 ? drawn.width : Infinity,
    height: drawn && drawn.height > 0 ? drawn.height : Infinity,
  };
  const reached = live.width >= box.width && live.height >= box.height;
  const held = useRef(live);
  const fade = useRef<{ at: number; animation: Animation | undefined } | null>(null);
  if (!reached || since === null) {
    held.current = live;
    fade.current = null;
  } else if (!fade.current) {
    fade.current = { at: performance.now(), animation: groundFade(motion, since, performance.now()) };
  }
  const { width, height } = since === null ? live : held.current;
  const [across, down] = [Math.max(box.width, from.width), Math.max(box.height, from.height)];
  const shrinking =
    since !== null &&
    drawn !== null &&
    ((live.width < from.width && box.width < from.width) || (live.height < from.height && box.height < from.height));
  const shrunk = useRef<{ at: number; animation: Animation | undefined } | null>(null);
  if (!shrinking) shrunk.current = null;
  else if (!shrunk.current) {
    shrunk.current = { at: performance.now(), animation: groundIn(motion, since, performance.now(), props.ownAlpha ? config.terminalOpacity : 1) };
  }
  if (since === null && reached) return null;
  const ground = {
    fill: alpha(look.color.background, props.ownAlpha ? config.terminalOpacity : 1),
    interactive: false,
    transition: { default: instant, fill: look.motion.theme },
  };
  const fading = fade.current?.animation;
  const coming = shrunk.current?.animation;
  return (
    <Group {...box} initial={from} radius={props.radius} clip opacity={props.alpha} interactive={false} transition={{ default: motion, opacity: instant }}>
      {width < across && <Rect key="right" x={width} y={0} width={across - width} height={down} {...ground} animate={fading} />}
      {height < down && <Rect key="below" x={0} y={height} width={Math.min(width, across)} height={down - height} {...ground} animate={fading} />}
      {shrinking && live.width < from.width && (
        <Rect key="past-right" x={live.width} y={0} width={from.width - live.width} height={from.height} {...ground} opacity={coming ? 0 : 1} animate={coming} />
      )}
      {shrinking && live.height < from.height && (
        <Rect
          key="past-below"
          x={0}
          y={live.height}
          width={Math.min(live.width, from.width)}
          height={from.height - live.height}
          {...ground}
          opacity={coming ? 0 : 1}
          animate={coming}
        />
      )}
    </Group>
  );
}
