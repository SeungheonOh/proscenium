/**
 * How input behaves: config.ts's `input` (Omarchy's input.lua), applied as the
 * world starts and again when config.ts is saved; and the pointer following
 * the keyboard, as Hyprland moves it under Omarchy's cursor settings
 * (looknfeel.lua: warp_on_change_workspace, no_warps left off).
 *
 * The pointer goes to the middle of the window the keyboard went to when a key
 * moved it there: focus moved that way (Super+arrow), Alt+Tab, a window swapped
 * (Super+Shift+arrow, which it follows), and a change of workspace, by a key,
 * the bar or Super+scroll, to the window focused there. Never when a window
 * opens or closes, on the canvas, for a swipe, or when the pointer is already
 * in the window. What the pointer lands on as the windows still glide does not
 * take focus for it (restPointer).
 */

import { useEffect, useRef } from "react";
import { setInput, useFeature, useInput, useModifiers, warpPointer, type Modifier, type StageInputEvent } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas } from "./Canvas.js";
import { config } from "./config.js";
import { restPointer } from "./Desk.js";
import { useLocked } from "./Lock.js";

/** How soon after its key a change counts as the key's doing. */
const keyWindow = 500;
const arrows = new Set(["Left", "Right", "Up", "Down"]);

export function Input() {
  // Kept by the SDK and sent again to a compositor that restarts; an older one without "set-input" is sent nothing.
  useEffect(() => setInput(config.input), [config.input]);
  return <PointerFollows />;
}

interface Last {
  at: number;
  kind: StageInputEvent["kind"] | null;
  key: string;
  modifiers: readonly Modifier[];
}

function PointerFollows() {
  const meta = useMeta();
  const canvas = useCanvas();
  const locked = useLocked();
  const warps = useFeature("warp-window");
  const modifiers = useModifiers();
  const held = useRef(modifiers);
  held.current = modifiers;
  const last = useRef<Last>({ at: 0, kind: null, key: "", modifiers: [] });
  useInput(warps ? (event) => (last.current = { at: performance.now(), kind: event.kind, key: event.key ?? "", modifiers: held.current }) : null);

  const { focused, activeRoom, present } = meta;
  const room = focused !== null ? meta.state.roomOf[focused] : undefined;
  const box = focused !== null ? meta.boxes.get(focused) : undefined;
  const boxKey = box ? `${box.x},${box.y},${box.width},${box.height}` : "";
  const before = useRef({ focused, activeRoom, present, boxKey });
  // A change of workspace whose window has yet to take the keyboard there.
  const pending = useRef<{ room: number; until: number } | null>(null);

  useEffect(() => {
    const prev = before.current;
    before.current = { focused, activeRoom, present, boxKey };
    if (!warps || locked || canvas.on || activeRoom === null) {
      pending.current = null;
      return;
    }
    const now = performance.now();
    const input = last.current;
    const byKey = input.kind === "key" && now - input.at < keyWindow;
    if (prev.activeRoom !== activeRoom && prev.activeRoom !== null) {
      // A swipe changes workspace as Hyprland's gesture does, which does not move the pointer.
      pending.current = input.kind === "gesture" && now - input.at < 2000 ? null : { room: activeRoom, until: now + 600 };
    }
    if (focused === null || room !== activeRoom) return;
    let warp = false;
    const wanted = pending.current;
    if (wanted && wanted.room === activeRoom) {
      pending.current = null;
      warp = now < wanted.until;
    } else if (prev.focused !== focused) {
      // Focus moved by a key between windows that were there before and still are: not a window opening or closing.
      warp = byKey && prev.focused !== null && present.has(prev.focused) && prev.present.has(focused);
    } else if (prev.boxKey !== boxKey && prev.boxKey !== "") {
      // The window swapped with a neighbour (Super+Shift+arrow): the pointer goes with it.
      warp = byKey && arrows.has(input.key) && input.modifiers.includes("logo") && input.modifiers.includes("shift");
    }
    if (!warp) return;
    const target = focused;
    // After the commit that moved the windows went out, so the compositor knows where the window is headed.
    const timer = setTimeout(() => {
      restPointer();
      warpPointer(target);
    }, 0);
    return () => clearTimeout(timer);
  }, [focused, activeRoom, boxKey, warps, locked, canvas.on]);

  return null;
}
