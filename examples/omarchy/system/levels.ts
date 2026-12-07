/**
 * What the media keys change, by Omarchy's rules (default/hypr/bindings/media.lua
 * and the scripts it runs): the output volume in 5% steps or 1 with Alt,
 * capped at 100 and unmuting as it goes (omarchy-audio-output-volume); the
 * display's backlight in 5% steps, 1% at or below 5%, 1% with Alt, all the way
 * with Shift, never below 1% (BrightnessModel.js); the keyboard's backlight in
 * tenths of its range (omarchy-brightness-keyboard); the microphone's mute
 * (omarchy-audio-input-mute). Each returns what to show, at once: the OSD
 * says the new level as the key lands, not when the device answers.
 *
 * Without a device (a headless session, a desktop with no backlight) each
 * says null and nothing shows. OMARCHY_OSD_FIXTURE=1 is for tests: every
 * level lives here in memory instead, starting at middling values, so the
 * OSD can be seen without hardware. Nothing is written to the system then.
 */

import { readdirSync, readFileSync } from "node:fs";
import { run } from "../../lib/system/source.js";
import { setBrightness, type BrightnessInfo } from "../../lib/system/brightness.js";
import { setVolume, toggleMute, type VolumeInfo } from "../../lib/system/sound.js";

/** Test fixture levels: on only with OMARCHY_OSD_FIXTURE=1. */
const fixture = process.env.OMARCHY_OSD_FIXTURE === "1" ? { volume: 50, muted: false, brightness: 60, keyboard: 30, mic: false } : null;

export interface LevelReading {
  /** 0..100. */
  percent: number;
  muted?: boolean;
}

/** The volume after ACTION ("raise", "lower", "+1", "-1", "mute"), from VOLUME as it is now. */
export function stepVolume(action: "raise" | "lower" | "+1" | "-1" | "mute", volume: VolumeInfo | null): LevelReading | null {
  if (fixture) {
    if (action === "mute") fixture.muted = !fixture.muted;
    else {
      fixture.volume = Math.max(0, Math.min(100, fixture.volume + stepOf(action)));
      fixture.muted = false;
    }
    return { percent: fixture.volume, muted: fixture.muted || fixture.volume === 0 };
  }
  if (!volume) return null;
  const current = Math.round(volume.volume * 100);
  if (action === "mute") {
    toggleMute();
    return { percent: Math.min(current, 100), muted: !volume.muted || current === 0 };
  }
  const next = Math.max(0, Math.min(100, current + stepOf(action)));
  setVolume(next / 100);
  if (volume.muted) toggleMute();
  return { percent: next, muted: next === 0 };
}

function stepOf(action: "raise" | "lower" | "+1" | "-1"): number {
  return { raise: 5, lower: -5, "+1": 1, "-1": -1 }[action];
}

/** omarchy-brightness-display's step for the keys: 1% at or below 5%, otherwise 5%, kept between 1% and 100%. */
function brightnessTarget(action: "raise" | "lower" | "+1" | "-1" | "max" | "min", current: number): number {
  if (action === "max") return 100;
  if (action === "min") return 1;
  if (action === "+1") return Math.min(current + 1, 100);
  if (action === "-1") return Math.max(current - 1, 1);
  if (action === "raise") return Math.min(current < 5 ? current + 1 : current + 5, 100);
  return Math.max(current <= 5 ? current - 1 : current - 5, 1);
}

/** The display's backlight after ACTION, from BRIGHTNESS as it is now. */
export function stepBrightness(action: "raise" | "lower" | "+1" | "-1" | "max" | "min", brightness: BrightnessInfo | null): LevelReading | null {
  if (fixture) {
    fixture.brightness = brightnessTarget(action, fixture.brightness);
    return { percent: fixture.brightness };
  }
  if (!brightness) return null;
  const target = brightnessTarget(action, brightness.percent);
  setBrightness(target, 1);
  return { percent: target };
}

/** The keyboard backlight's device under /sys/class/leds, or null. */
function keyboardDevice(): string | null {
  try {
    return readdirSync("/sys/class/leds").find((name) => name.includes("kbd_backlight")) ?? null;
  } catch {
    return null;
  }
}

/** The keyboard's backlight after ACTION: a tenth of its range a step, "cycle" wrapping to off past the top. */
export function stepKeyboard(action: "up" | "down" | "cycle"): LevelReading | null {
  if (fixture) {
    fixture.keyboard = action === "cycle" ? (fixture.keyboard >= 100 ? 0 : Math.min(100, fixture.keyboard + 10)) : Math.max(0, Math.min(100, fixture.keyboard + (action === "up" ? 10 : -10)));
    return { percent: fixture.keyboard };
  }
  const device = keyboardDevice();
  if (!device) return null;
  try {
    const read = (file: string) => Number(readFileSync(`/sys/class/leds/${device}/${file}`, "utf8"));
    const maximum = Math.max(1, read("max_brightness"));
    const current = read("brightness");
    const step = Math.max(1, Math.floor(maximum / 10));
    let next = current + (action === "down" ? -step : step);
    if (action === "cycle" && next > maximum) next = 0;
    next = Math.max(0, Math.min(maximum, next));
    // logind lets the session's own user set it, as the display's backlight.
    void run("busctl", ["call", "org.freedesktop.login1", "/org/freedesktop/login1/session/auto", "org.freedesktop.login1.Session", "SetBrightness", "ssu", "leds", device, String(next)]);
    return { percent: Math.floor((next * 100) / maximum) };
  } catch {
    return null;
  }
}

/** Toggles the microphone's mute; says whether it is muted now, or null without a microphone. */
export async function toggleMicrophone(): Promise<boolean | null> {
  if (fixture) return (fixture.mic = !fixture.mic);
  const source = "@DEFAULT_AUDIO_SOURCE@";
  // With no default source wpctl prints nothing to stdout: only a Volume: answer says there is one.
  if (!(await run("wpctl", ["get-volume", source]))?.startsWith("Volume:")) return null;
  await run("wpctl", ["set-mute", source, "toggle"]);
  return (await run("wpctl", ["get-volume", source]))?.includes("MUTED") ?? null;
}
