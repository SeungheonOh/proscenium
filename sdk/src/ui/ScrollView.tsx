import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Box, Group, Rect } from "../components.js";
import type { StagePointerEvent, StageWheelEvent } from "../events.js";
import type { LayoutBox } from "../layout.js";
import { decay, instant, spring, type Motion } from "../motion.js";
import type { BoxProps, Style } from "../props.js";
import { useFocusable } from "./focus.js";
import { StyleSheet } from "./styles.js";
import { makeStyles, useTheme } from "./theme.js";

// Content larger than its viewport, scrolled with notched wheel acceleration,
// 1:1 touchpad tracking, inertial decay momentum, rubber-band overscroll,
// interactive draggable scrollbar, and optional keyboard navigation.

/** Ways to scroll from outside: `ref.current?.scrollToEnd()`. */
export interface ScrollViewHandle {
  scrollTo(offset: number, options?: { animated?: boolean }): void;
  scrollToEnd(options?: { animated?: boolean }): void;
}

export interface ScrollViewProps extends Omit<BoxProps, "children" | "onWheel" | "ref"> {
  children?: ReactNode;
  /** Scroll horizontally instead of vertically. */
  horizontal?: boolean;
  /** Show the overlay scrollbar thumb while scrolling or hovered. Defaults to true. */
  showsIndicator?: boolean;
  /** UIKit-style rubber-band overscroll past edges for touchpad/finger scrolls. Defaults to true. */
  bounces?: boolean;
  /** Allow keyboard focus for PageUp/PageDown/Home/End/Arrow scrolling. */
  focusable?: boolean;
  /** While the end is in view, keep it in view as the content grows: a chat or a log. */
  stickToEnd?: boolean;
  /** Called when the target scroll offset changes. */
  onScroll?: (offset: number) => void;
  /** Called only when the viewport transitions between being at the end vs scrolled away. */
  onAtEndChange?: (atEnd: boolean) => void;
  /** The Box holding the content. */
  contentStyle?: Style<BoxProps>;
  ref?: Ref<ScrollViewHandle>;
}

/** Base pixels per mouse wheel notch (120 Wayland value120 units); rapid clicks accelerate up to 2.4x. */
const notch = 72;
/** Pixels per full notch for high-res smooth-scroll mice (fractional value120 ticks). */
const highResNotch = 96;
/** Snappy critically-damped wheel scroll curve (crisp, never mushy). */
const wheelMotion = spring({ duration: 0.12, bounce: 0 });
/** Ultra-short smoothing for high-res smooth-scroll mouse ticks. */
const highResMotion = spring({ duration: 0.06, bounce: 0 });
/** Momentum time constant (seconds), matching the compositor's fling physics. */
const decayTau = 0.28;
const velocityWindowSec = 0.1;
const releaseSilenceMs = 90;
const flingMinVelocity = 110;
const flingMaxVelocity = 5200;

/** Memoized child slot so updating scroll offset never re-reconciles scrolled content. */
const ScrollChildren = memo(function ScrollChildren({ children }: { children?: ReactNode }) {
  return <>{children}</>;
});

/** UIKit rubber-band curve: pulls back firmly with diminishing stretch past edges. */
function rubberBand(overscroll: number, dimension: number): number {
  if (overscroll === 0) return 0;
  const dim = Math.min(Math.max(dimension, 100), 260);
  return (overscroll * 0.36 * dim) / (dim + 0.36 * Math.abs(overscroll));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

const useStyles = makeStyles(({ colors, motion }) => ({
  ...StyleSheet.create({
    viewport: { clip: true, flexDirection: "column" },
    verticalContent: { position: "absolute", x: 0, width: "100%", flexDirection: "column" },
    horizontalContent: { position: "absolute", y: 0, height: "100%", flexDirection: "row" },
    thumb: { position: "absolute", fill: colors.faint, transition: motion.pop },
    thumbActive: { fill: colors.muted },
    trackHit: { position: "absolute" },
    focusRing: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", border: { width: 2, color: colors.focusRing }, transition: motion.pop },
  }),
  motion,
}));

/** A Box whose content scrolls with native inertia, overscroll, and an interactive scrollbar. */
export function ScrollView({
  children,
  horizontal = false,
  showsIndicator = true,
  bounces = true,
  focusable = false,
  stickToEnd = false,
  onScroll,
  onAtEndChange,
  contentStyle,
  style,
  ref,
  onLayout,
  onPointerDown,
  ...box
}: ScrollViewProps) {
  const styles = useStyles();
  const { radii } = useTheme();
  const [viewport, setViewport] = useState<LayoutBox | null>(null);
  const [contentSize, setContentSize] = useState({ width: 0, height: 0 });
  const [offset, setOffset] = useState(0);
  const [axisMotion, setAxisMotion] = useState<Motion>(styles.motion.scroll);
  const [moving, setMoving] = useState(false);
  const [barHovered, setBarHovered] = useState(false);
  const [draggingBar, setDraggingBar] = useState(false);

  const atEnd = useRef(true);
  const reportedAtEndRef = useRef(true);
  const liveOffsetRef = useRef(0);
  const prevLayoutRef = useRef({ viewExtent: 0, viewCross: 0, contentExtent: 0 });
  const activeFlingRef = useRef<{ from: number; to: number; startedAt: number; tau: number } | null>(null);
  const rawOverscroll = useRef(0);
  const samples = useRef<{ time: number; delta: number }[]>([]);
  const lastWheelAt = useRef(0);
  const wheelAccel = useRef(1);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const barDrag = useRef<{ startPointer: number; startOffset: number } | null>(null);

  const viewExtent = horizontal ? (viewport?.width ?? 0) : (viewport?.height ?? 0);
  const viewCross = horizontal ? (viewport?.height ?? 0) : (viewport?.width ?? 0);
  const contentExtent = horizontal ? contentSize.width : contentSize.height;
  const max = Math.max(0, Math.round(contentExtent - viewExtent));
  const clamped = clamp(offset, 0, max);

  const latest = useRef({ offset, clamped, max, viewExtent, bounces, onScroll, onAtEndChange });
  latest.current = { offset, clamped, max, viewExtent, bounces, onScroll, onAtEndChange };

  const syncReportedAtEnd = (pos: number, curMax: number) => {
    const nearEnd = curMax <= 4 || pos >= curMax - 24;
    if (nearEnd !== reportedAtEndRef.current) {
      reportedAtEndRef.current = nearEnd;
      latest.current.onAtEndChange?.(nearEnd);
    }
  };

  const wakeIndicator = () => {
    setMoving(true);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setMoving(false), 900);
  };

  /** Estimates current visual scroll offset if a compositor decay fling is still in flight. */
  const visualOffsetNow = (): number => {
    const f = activeFlingRef.current;
    if (!f) return liveOffsetRef.current;
    const elapsed = Math.max(0, performance.now() / 1000 - f.startedAt);
    const factor = Math.exp(-elapsed / f.tau);
    if (Math.abs((f.to - f.from) * factor) < 1) {
      activeFlingRef.current = null;
      return f.to;
    }
    return f.to - (f.to - f.from) * factor;
  };

  const commitOffset = (
    next: number,
    motion: Motion,
    fling?: { from: number; to: number; tau: number } | null,
  ) => {
    activeFlingRef.current = fling
      ? { ...fling, startedAt: performance.now() / 1000 }
      : null;
    liveOffsetRef.current = next;
    atEnd.current = next >= latest.current.max - 6;
    syncReportedAtEnd(next, latest.current.max);
    setAxisMotion(motion);
    setOffset(next);
    latest.current.onScroll?.(next);
  };

  useEffect(() => {
    const prev = prevLayoutRef.current;
    const resized = prev.viewExtent !== viewExtent || prev.viewCross !== viewCross;
    const initial = prev.contentExtent === 0 || prev.viewExtent === 0;
    prevLayoutRef.current = { viewExtent, viewCross, contentExtent };

    if (stickToEnd && atEnd.current && clamped !== max) {
      rawOverscroll.current = 0;
      commitOffset(
        max,
        resized || initial ? instant : spring({ duration: 0.14, bounce: 0 }),
      );
      return;
    }

    if (liveOffsetRef.current > max) {
      rawOverscroll.current = 0;
      commitOffset(max, instant);
      return;
    }

    syncReportedAtEnd(liveOffsetRef.current, max);
  }, [contentExtent, viewExtent, viewCross]);

  useEffect(() => () => {
    clearTimeout(idleTimer.current);
    clearTimeout(releaseTimer.current);
  }, []);

  const scrollTo = (next: number, options?: { animated?: boolean }) => {
    rawOverscroll.current = 0;
    const to = Math.round(clamp(next, 0, latest.current.max));
    commitOffset(to, options?.animated === false ? instant : styles.motion.scroll);
  };

  useImperativeHandle(ref, () => ({
    scrollTo,
    scrollToEnd: (options) => scrollTo(Number.MAX_SAFE_INTEGER, options),
  }), [max]);

  const focus = useFocusable({
    disabled: !focusable,
    onKeyDown: (event) => {
      if (!event.pressed) return false;
      const page = Math.max(80, latest.current.viewExtent * 0.85);
      const step = 48;
      let target: number | null = null;
      if (event.key === "Page_Up") target = latest.current.clamped - page;
      else if (event.key === "Page_Down") target = latest.current.clamped + page;
      else if (event.key === "Home") target = 0;
      else if (event.key === "End") target = latest.current.max;
      else if (!horizontal && event.key === "Up") target = latest.current.clamped - step;
      else if (!horizontal && event.key === "Down") target = latest.current.clamped + step;
      else if (horizontal && event.key === "Left") target = latest.current.clamped - step;
      else if (horizontal && event.key === "Right") target = latest.current.clamped + step;
      if (target === null) return false;
      scrollTo(target, { animated: true });
      wakeIndicator();
      return true;
    },
  });

  const finishContinuous = () => {
    clearTimeout(releaseTimer.current);
    const cur = liveOffsetRef.current;
    const { max: curMax, bounces: canBounce } = latest.current;
    const now = performance.now() / 1000;
    const all = samples.current;
    samples.current = [];
    rawOverscroll.current = 0;

    let velocity = 0;
    if (all.length >= 2) {
      const last = all[all.length - 1]!;
      const recent = all.filter((s) => last.time - s.time <= velocityWindowSec);
      if (recent.length >= 2 && now - last.time <= 0.14) {
        const span = last.time - recent[0]!.time;
        if (span >= 0.008) {
          const sum = recent.reduce((acc, item) => acc + item.delta, 0);
          velocity = clamp(sum / span, -flingMaxVelocity, flingMaxVelocity);
        }
      }
    }

    // Snap back from rubber-band overscroll crisply with a critically damped spring.
    if (cur < 0 || cur > curMax) {
      const target = clamp(cur, 0, curMax);
      commitOffset(target, spring({ duration: 0.16, bounce: 0 }));
      return;
    }

    if (Math.abs(velocity) < flingMinVelocity || curMax === 0) return;

    const projected = cur + velocity * decayTau;
    if (projected >= 0 && projected <= curMax) {
      const target = Math.round(projected);
      commitOffset(target, decay(decayTau, { rest: 0.5 }), { from: cur, to: target, tau: decayTau });
    } else {
      const edge = projected < 0 ? 0 : curMax;
      commitOffset(edge, spring({ duration: 0.22, bounce: canBounce ? 0.04 : 0, velocity: clamp(-velocity, -1200, 1200) }));
    }
  };

  const wheel = (event: StageWheelEvent) => {
    const wanted = horizontal ? "horizontal" : "vertical";
    if (event.orientation !== wanted) return;
    if (max === 0 && !bounces) return;
    event.stopPropagation();
    wakeIndicator();

    const notched = event.source === "wheel" || event.source === "wheel-tilt";
    if (notched) {
      clearTimeout(releaseTimer.current);
      // Wayland wl_pointer.axis_value120 reports 120 units per wheel detent (15/30 for hi-res wheels).
      const notches = event.discrete
        ? event.discrete / 120
        : event.delta
          ? event.delta / 15
          : 0;
      if (notches === 0) return;
      const highRes = Math.abs(notches) < 0.85;
      let rawStep: number;
      if (highRes) {
        wheelAccel.current = 1;
        rawStep = notches * highResNotch;
      } else {
        const now = performance.now();
        if (lastWheelAt.current > 0 && now - lastWheelAt.current < 160) {
          wheelAccel.current = Math.min(2.4, wheelAccel.current + 0.25);
        } else {
          wheelAccel.current = 1;
        }
        lastWheelAt.current = now;
        rawStep = notches * notch * wheelAccel.current;
      }
      const base = clamp(visualOffsetNow(), 0, max);
      const to = Math.round(clamp(base + rawStep, 0, max));
      rawOverscroll.current = 0;
      commitOffset(to, highRes ? highResMotion : wheelMotion);
      return;
    }

    // Touchpad / continuous scrolling: delta === 0 signals Wayland axis_stop.
    if (event.delta === 0) {
      finishContinuous();
      return;
    }

    const now = performance.now() / 1000;
    samples.current.push({ time: now, delta: event.delta });
    while (samples.current.length > 16 || (samples.current.length > 0 && now - samples.current[0]!.time > velocityWindowSec)) {
      samples.current.shift();
    }
    clearTimeout(releaseTimer.current);
    releaseTimer.current = setTimeout(finishContinuous, releaseSilenceMs);

    const cur = rawOverscroll.current !== 0 ? rawOverscroll.current : visualOffsetNow();
    const rawNext = cur + event.delta;
    const maxRaw = Math.max(viewExtent, 200);
    if (rawNext < 0) {
      const clampedRaw = Math.max(rawNext, -maxRaw);
      rawOverscroll.current = clampedRaw;
      commitOffset(bounces ? rubberBand(clampedRaw, viewExtent) : 0, instant);
    } else if (rawNext > max) {
      const clampedRaw = Math.min(rawNext, max + maxRaw);
      rawOverscroll.current = clampedRaw;
      commitOffset(bounces ? max + rubberBand(clampedRaw - max, viewExtent) : max, instant);
    } else {
      rawOverscroll.current = 0;
      commitOffset(Math.round(rawNext), instant);
    }
  };

  const displayedOffset = bounces ? offset : clamped;
  const thumbSpan = max > 0 && viewExtent > 0
    ? Math.max(24, viewExtent * viewExtent / Math.max(contentExtent, 1))
    : 0;
  const thumbProgress = max > 0 ? clamp(displayedOffset / max, 0, 1) : 0;
  const thumbPos = max > 0 ? (viewExtent - thumbSpan) * thumbProgress : 0;
  const barVisible = showsIndicator && thumbSpan > 0 && (moving || barHovered || draggingBar);
  const thick = barHovered || draggingBar ? 7 : 4;

  const startBarDrag = (event: StagePointerEvent) => {
    event.stopPropagation();
    focus.markPressed();
    const coord = horizontal ? event.localX : event.localY;
    // Clicking the track outside the thumb jumps toward that spot, then drags.
    if (coord < thumbPos || coord > thumbPos + thumbSpan) {
      const ratio = viewExtent > thumbSpan ? clamp((coord - thumbSpan / 2) / (viewExtent - thumbSpan), 0, 1) : 0;
      const target = Math.round(ratio * max);
      commitOffset(target, styles.motion.scroll);
      barDrag.current = { startPointer: horizontal ? event.screenX : event.screenY, startOffset: target };
    } else {
      barDrag.current = { startPointer: horizontal ? event.screenX : event.screenY, startOffset: clamped };
    }
    setDraggingBar(true);
    wakeIndicator();
  };

  const moveBarDrag = (event: StagePointerEvent) => {
    if (!barDrag.current || viewExtent <= thumbSpan) return;
    const pointer = horizontal ? event.screenX : event.screenY;
    const deltaPointer = pointer - barDrag.current.startPointer;
    const deltaOffset = (deltaPointer / (viewExtent - thumbSpan)) * max;
    const next = Math.round(clamp(barDrag.current.startOffset + deltaOffset, 0, max));
    commitOffset(next, instant);
    wakeIndicator();
  };

  const endBarDrag = () => {
    barDrag.current = null;
    setDraggingBar(false);
    wakeIndicator();
  };

  const contentTransition = useMemo(
    () => ({
      default: instant,
      ...(horizontal ? { x: axisMotion } : { y: axisMotion }),
    }),
    [horizontal, axisMotion],
  );

  return (
    <Box
      {...box}
      style={[styles.viewport, style]}
      scrollAxis={max > 0 || bounces ? (horizontal ? "horizontal" : "vertical") : "none"}
      onLayout={(boxLayout) => {
        setViewport(boxLayout);
        onLayout?.(boxLayout);
      }}
      onPointerDown={
        focusable || onPointerDown
          ? (event) => {
              if (focusable) {
                focus.markPressed();
                focus.focus("pointer");
              }
              onPointerDown?.(event);
            }
          : undefined
      }
      onWheel={wheel}
    >
      <Box
        style={[horizontal ? styles.horizontalContent : styles.verticalContent, contentStyle]}
        x={horizontal ? -displayedOffset : undefined}
        y={horizontal ? undefined : -displayedOffset}
        transition={contentTransition}
        onLayout={(layout) => setContentSize({ width: layout.width, height: layout.height })}
      >
        <ScrollChildren>{children}</ScrollChildren>
      </Box>
      {showsIndicator && thumbSpan > 0 && (
        <>
          <Rect
            style={[styles.thumb, (barHovered || draggingBar) && styles.thumbActive]}
            x={horizontal ? thumbPos : Math.max(0, viewCross - thick - 2)}
            y={horizontal ? Math.max(0, viewCross - thick - 2) : thumbPos}
            width={horizontal ? thumbSpan : thick}
            height={horizontal ? thick : thumbSpan}
            // A pill, unless the theme's corners are sharper than that.
            radius={Math.min(thick / 2, radii.sm)}
            opacity={barVisible ? 1 : 0}
            interactive={false}
          />
          <Group
            style={styles.trackHit}
            scrollAxis="none"
            x={horizontal ? 0 : Math.max(0, viewCross - 14)}
            y={horizontal ? Math.max(0, viewCross - 14) : 0}
            width={horizontal ? viewExtent : 14}
            height={horizontal ? 14 : viewExtent}
            cursor="pointer"
            onPointerEnter={() => setBarHovered(true)}
            onPointerLeave={() => setBarHovered(false)}
            onPointerDown={startBarDrag}
            onPointerMove={draggingBar ? moveBarDrag : undefined}
            onPointerUp={draggingBar ? endBarDrag : undefined}
          />
        </>
      )}
      <Rect style={styles.focusRing} opacity={focus.focusVisible ? 1 : 0} interactive={false} />
    </Box>
  );
}
