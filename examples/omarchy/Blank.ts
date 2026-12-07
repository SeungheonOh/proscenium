/**
 * The displays going dark under the lock, as Omarchy's lock does it
 * (shell/plugins/lock/Service.qml: idleBlankTimer and lockIdleMonitor, then
 * omarchy-brightness-display off, which is Hyprland's DPMS):
 * config.idleBlank seconds (5) after the lock comes, or after the last input
 * under it, every display goes dark, whatever inhibits idling, unless a password
 * is being checked. Any key, pointer motion, click, wheel, touch or gesture
 * lights them again in the compositor itself, and still goes to the lock,
 * as Hyprland's key_press_enables_dpms and mouse_move_enables_dpms (input.lua).
 * A check ending, as Omarchy's runWake, starts the wait again; the lock opening lights them.
 *
 * Unlocked, nothing goes dark: Omarchy's idle service only locks, and its lock blanks.
 * A compositor without "output-power" keeps them lit.
 */

import { useEffect, useRef } from "react";
import { setOutputPower, useFeature, useIdle, useOutputs } from "proscenium";
import { config } from "./config.js";

export function useBlank(locked: boolean, checking: boolean): void {
  const powers = useFeature("output-power");
  const dark = useOutputs().some((output) => !output.power);
  const seconds = Number.isFinite(config.idleBlank) ? Math.max(0, config.idleBlank) : 0;
  const idle = useIdle(Math.max(1, seconds));
  // When the wait began: the lock coming, or a check ending.
  const since = useRef(0);
  useEffect(() => {
    since.current = performance.now();
  }, [locked, checking]);
  useEffect(() => {
    if (!powers || !locked || checking || !idle || seconds === 0) return;
    const timer = setTimeout(() => setOutputPower(undefined, false), Math.max(0, since.current + seconds * 1000 - performance.now()));
    return () => clearTimeout(timer);
  }, [powers, locked, checking, idle, seconds]);
  // Opened, or a password on its way to be checked: lit.
  useEffect(() => {
    if (powers && dark && (!locked || checking)) setOutputPower(undefined, true);
  }, [powers, dark, locked, checking]);
}
