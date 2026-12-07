/**
 * The timer: set from the control center, counted down on the bar beside the
 * clock, and told with a notification when it is up, do not disturb or not.
 * One at a time. It runs on through a reload of the world: saving config.ts
 * does not stop the tea.
 */

import { useEffect, useState } from "react";
import { scale, translate } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession, type SessionValue } from "./session.js";
import { alpha, iconSize, mix, useLook, type Look } from "./style.js";
import { createProcessStore, pad2 } from "./system/store.js";
import { Icon, Label } from "./ui.js";

/** The timer under way: when it is up, as `Date.now()` counts, and how long it was set for, in seconds. */
export interface Timer {
  endsAt: number;
  seconds: number;
}

interface TimerState {
  timer: Timer | null;
  alarm: ReturnType<typeof setTimeout> | null;
}

// Kept on the process, not the module: a reload of the world loads this file anew.
const timerStore = createProcessStore<TimerState>("omarchyTimer", { timer: null, alarm: null });

function set(timer: Timer | null, tell?: SessionValue["notify"]): void {
  const prev = timerStore.get();
  if (prev.alarm) clearTimeout(prev.alarm);
  let alarm: ReturnType<typeof setTimeout> | null = null;
  if (timer && tell) {
    const minutes = Math.round(timer.seconds / 60);
    alarm = setTimeout(() => {
      timerStore.set({ timer: null, alarm: null });
      tell({ icon: "timer", title: "Time is up", body: `${minutes} ${minutes === 1 ? "minute" : "minutes"} have passed` }, true);
    }, Math.max(0, timer.endsAt - Date.now()));
  }
  timerStore.set({ timer, alarm });
}

/** The timer under way, or null. */
export function useTimer(): Timer | null {
  return timerStore.useStore().timer;
}

/** Starts a timer of MINUTES, in place of the one under way. */
export function startTimer(session: SessionValue, minutes: number): void {
  set({ endsAt: Date.now() + minutes * 60_000, seconds: minutes * 60 }, session.notify);
}

/** Gives the timer under way MINUTES more. */
export function extendTimer(session: SessionValue, minutes: number): void {
  const { timer } = timerStore.get();
  if (timer) set({ endsAt: timer.endsAt + minutes * 60_000, seconds: timer.seconds + minutes * 60 }, session.notify);
}

export function stopTimer(): void {
  set(null);
}

/** "24:59", or "1:02:03" from an hour up. */
export function remaining(timer: Timer, now = Date.now()): string {
  const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  const [hours, minutes, seconds] = [Math.floor(left / 3600), Math.floor((left % 3600) / 60), left % 60];
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`;
}

/** Draws its caller anew as the seconds of a running timer pass. */
export function useSeconds(running: boolean): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, [running]);
}

/** How wide the timer's chip is: as wide as its digits, an hour's worth being three more. The bar keeps that room by its clock. */
export function timerChipWidth(look: Look, timer: Timer, now = Date.now()): number {
  return look.px(timer.endsAt - now > 3_600_000 ? 78 : 62);
}

/** The timer's chip on the bar: what is left of it. A press opens the control center, where it is set. */
export function TimerChip() {
  const timer = useTimer();
  return <>{timer && <Chip key="timer" timer={timer} />}</>;
}

function Chip({ timer }: { timer: Timer }) {
  const session = useSession();
  const look = useLook();
  useSeconds(true);
  const { color } = look;
  const text = remaining(timer);
  return (
    <Pressable
      onPress={() => session.toggle({ kind: "center" })}
      style={({ hovered, pressed }) => ({
        height: look.barHeight - 2 * look.px(4),
        width: timerChipWidth(look, timer),
        flexShrink: 0,
        radius: look.radius,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.sm,
        cursor: "pointer",
        // A chip of the bar's own: its background, a hairline, and the controls' washes over them.
        fill: pressed ? mix(color.background, color.text, 0.22) : hovered ? mix(color.background, color.text, 0.08) : alpha(color.background, 0.55),
        border: { width: look.size.barChipBorder, color: hovered || pressed ? color.lineHover : alpha(color.text, 0.3) },
        transform: [translate(0, 0), scale(pressed ? 0.97 : 1)],
        // It comes down out of the bar's top edge, and goes back up into it.
        initial: { opacity: 0, transform: [translate(0, -look.px(8)), scale(1)] },
        exit: { opacity: 0, transform: [translate(0, -look.px(8)), scale(1)], transition: look.motion.popupOut },
        transition: { default: look.motion.control, opacity: look.motion.popupIn, transform: look.motion.popupIn },
      })}
    >
      <Icon icon="timer" size={iconSize.small} tone="accent" />
      <Label role="small" weight={600}>
        {text}
      </Label>
    </Pressable>
  );
}
