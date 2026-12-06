/**
 * The lock: Super+Ctrl+L, as Omarchy binds it, or System › Lock in the menu.
 *
 * Locked, every output is covered above everything else. The desktop is still
 * there, as a picture that has lost its keyframe: binned into coarse blocks and
 * drawn in two of the theme's colors, so what was on screen has its shape and
 * none of its text (shaders.ts, `lockVeil`). Over it are the time, the date and
 * a field for the password, which shows a block for each character typed and
 * never the characters. The keyboard is held and every press of the pointer
 * stops here; the shell's keys stand down (Keys.tsx) but for the media keys.
 *
 * The password is the account's: it goes to PAM's own helper, unix_chkpwd,
 * which answers yes or no and works without privileges for the caller's own
 * account. If OMARCHY_LOCK_PHRASE is set and not empty, that phrase is the
 * password instead and the helper is not asked: for a kiosk or a demo, where
 * the account's password is not to be typed. With neither, the shell does not
 * lock, and says so: there is no lock without a way back. What is typed is
 * kept only until it is checked; it is never logged, stored or drawn.
 *
 * Being locked survives a reload and a restart of the shell. This is the
 * shell's lock, as strong as the shell: a session that must hold against
 * someone at its keyboard also wants the compositor to stay up.
 */

import { memo, useEffect, useRef, useState } from "react";
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { userInfo } from "node:os";
import {
  Box,
  instant,
  Rect,
  scale,
  Screen,
  Text,
  translate,
  tween,
  useKeyboardGrab,
  useOutputs,
  usePersistentState,
  type OutputInfo,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { useTime } from "../lib/system/clock.js";
import { restPointer } from "./Desk.js";
import { monthNames, weekdayIndex, weekdayNames } from "./popups/calendar.js";
import { useSession } from "./session.js";
import { lockArrive, lockGlyphs, lockLeave, lockSeconds, lockVeil, unlockSeconds } from "./shaders.js";
import { alpha, useLook } from "./style.js";
import { Label } from "./ui.js";

/** PAM's helper that checks a password of the account that runs it. */
const helper = "/usr/sbin/unix_chkpwd";

/** The phrase that unlocks in place of the account's password, if one is set. */
const phrase = () => process.env.OMARCHY_LOCK_PHRASE ?? "";

/** Whether the helper can be run and can read what it checks against (it is setuid or setgid). */
function helperWorks(): boolean {
  try {
    accessSync(helper, constants.X_OK);
    const { mode, uid } = statSync(helper);
    return (mode & 0o6000) !== 0 || uid === process.getuid?.();
  } catch {
    return false;
  }
}

/** Whether a password can be checked here at all: without that, nothing locks. */
function canUnlock(): boolean {
  return phrase() !== "" || helperWorks();
}

/** Whether A and B are the same text, taking as long whichever they are. */
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Whether TYPED unlocks: the phrase if one is set, else the account's password by PAM's helper. */
function check(typed: string): Promise<boolean> {
  const expected = phrase();
  if (expected !== "") return Promise.resolve(sameText(typed, expected));
  return new Promise((resolve) => {
    // The helper reads the password and a NUL from a pipe, and answers by its exit status.
    const child = spawn(helper, [userInfo().username, "nullok"], { stdio: ["pipe", "ignore", "ignore"], timeout: 10_000 });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.concat([Buffer.from(typed, "utf8"), Buffer.from([0])]));
  });
}

/** The state every user of the lock shares, kept across reloads and restarts. */
function useLockState() {
  return usePersistentState("omarchy.locked", false);
}

/** Whether the session is locked: the shell's keys and bindings stand down while it is. */
export function useLocked(): boolean {
  return useLockState()[0];
}

/** What the mounted lock locks with, for whoever asks from outside React. */
let engage: (() => void) | null = null;

/** Locks the session, if a password can be checked here. */
export function lockSession(): void {
  engage?.();
}

/** The longest password taken. */
const longest = 256;
/** How long a refusal stays on the field if nothing is typed, in milliseconds. */
const refusalStays = 1800;

/** What a key does to the field. */
type Stroke = { kind: "type"; text: string } | { kind: "erase" } | { kind: "clear" } | { kind: "submit" } | null;

function strokeOf(event: StageKeyEvent): Stroke {
  if (!event.pressed) return null;
  const held = event.modifiers;
  const control = held.includes("control");
  if (event.key === "Return" || event.key === "KP_Enter") return event.repeat ? null : { kind: "submit" };
  if (event.key === "BackSpace") return control ? { kind: "clear" } : { kind: "erase" };
  if (event.key === "Escape" || (control && event.key.toLowerCase() === "u")) return { kind: "clear" };
  // A held key does not type a password, and a chord types nothing.
  if (event.repeat || control || held.includes("alt") || held.includes("logo")) return null;
  const text = event.text;
  if (text === "" || text < " " || text === "\u007f") return null;
  return { kind: "type", text };
}

/** Whether the lock is away, holds the session, or is leaving after the right password. */
type Stage = "away" | "held" | "leaving";

export function Lock() {
  const session = useSession();
  const outputs = useOutputs();
  const [locked, setLocked] = useLockState();
  const [stage, setStage] = useState<Stage>(locked ? "held" : "away");
  // Whether it came by being locked just now, and so arrives; what a reload finds locked is simply there.
  const arrives = useRef(false);
  // What has been typed. Only its length is ever rendered.
  const typed = useRef("");
  const [count, setCount] = useState(0);
  const [checking, setChecking] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const [refused, setRefused] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      typed.current = "";
    };
  }, []);

  const latest = useRef({ session, locked });
  latest.current = { session, locked };
  useEffect(() => {
    engage = () => {
      const { session, locked } = latest.current;
      if (locked) return;
      if (!canUnlock()) {
        session.notify({ icon: "lock", title: "Not locked", body: "No password can be checked here" });
        return;
      }
      session.close();
      arrives.current = true;
      typed.current = "";
      setCount(0);
      setRefused(false);
      setLocked(true);
      setStage("held");
    };
    return () => {
      engage = null;
    };
  }, [setLocked]);

  // Found locked with no way to check a password (the phrase it was locked with is gone): it lets go.
  useEffect(() => {
    if (!locked || canUnlock()) return;
    setLocked(false);
    setStage("away");
    session.notify({ icon: "lock", title: "Unlocked", body: "No password can be checked here" });
  }, [locked]);

  // The picture comes back for the length of the showpiece, and then nothing of the lock is left.
  useEffect(() => {
    if (stage !== "leaving") return;
    const timer = setTimeout(() => setStage("away"), unlockSeconds * 1000 + 100);
    return () => clearTimeout(timer);
  }, [stage]);

  // A refusal clears by itself, or at the next key.
  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(() => setRefused(false), refusalStays);
    return () => clearTimeout(timer);
  }, [refused, refusals]);

  function submit() {
    const attempt = typed.current;
    typed.current = "";
    if (attempt === "") return;
    setChecking(true);
    void check(attempt).then((right) => {
      if (!mounted.current) return;
      setChecking(false);
      setCount(0);
      if (!right) {
        setRefusals((times) => times + 1);
        setRefused(true);
        return;
      }
      // The pointer finds itself over a window without having moved: that window does not take focus for it.
      restPointer();
      arrives.current = false;
      setLocked(false);
      setStage("leaving");
    });
  }

  function onKey(event: StageKeyEvent) {
    const stroke = strokeOf(event);
    if (!stroke || checking) return;
    if (stroke.kind === "submit") return submit();
    if (stroke.kind === "type") typed.current = (typed.current + stroke.text).slice(0, longest);
    else if (stroke.kind === "erase") typed.current = [...typed.current].slice(0, -1).join("");
    else typed.current = "";
    setCount([...typed.current].length);
    setRefused(false);
  }

  // The keyboard is taken one commit after locking, so that whatever gives it up or takes it as the
  // open surface closes has done so: the latest grab is the one that holds.
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(locked), [locked]);
  useKeyboardGrab(locked && armed ? onKey : null);

  if (stage === "away") return null;
  const leaving = stage === "leaving";
  return (
    <>
      {outputs.map((output) => (
        <Screen key={output.name} output={output.name}>
          <Veil output={output} leaving={leaving} arrives={arrives.current} />
          {output.name === session.output.name && (
            <Face
              output={output}
              leaving={leaving}
              arrives={arrives.current}
              count={count}
              checking={checking}
              refused={refused}
              refusals={refusals}
            />
          )}
        </Screen>
      ))}
    </>
  );
}

/** Where the face of the lock stands on OUTPUT: its middle, and the half sizes of the calm around it. */
function calmOf(output: OutputInfo, px: (length: number) => number): [number, number, number, number] {
  return [output.width / 2, output.height / 2, px(360), px(230)];
}

const stop = (event: StagePointerEvent) => event.stopPropagation();

interface VeilProps {
  output: OutputInfo;
  leaving: boolean;
  arrives: boolean;
}

/**
 * The desktop behind the lock, as `lockVeil` draws it, over one output. It
 * takes every press, move and turn of the wheel while the lock holds, and lets
 * them through again from the moment the right password is given.
 */
function Veil({ output, leaving, arrives }: VeilProps) {
  const look = useLook();
  const { color, motion } = look;
  return (
    <Rect
      width={output.width}
      height={output.height}
      interactive={!leaving}
      cursor="default"
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      onWheel={(event) => event.stopPropagation()}
      shaders={[
        {
          id: "veil",
          shader: lockVeil,
          uniforms: {
            veil: 1,
            thaw: leaving ? 1 : 0,
            paper: color.background,
            ink: color.accent,
            calm: calmOf(output, look.px),
            hush: leaving ? 0 : 1,
          },
          transition: {
            default: instant,
            veil: tween(lockSeconds, "linear"),
            // Locked again while it was still coming back, it goes back the way it came, faster.
            thaw: leaving ? tween(unlockSeconds, "linear") : tween(0.3, "linear"),
            paper: motion.theme,
            ink: motion.theme,
            hush: leaving ? lockLeave : lockArrive,
          },
        },
      ]}
      initial={arrives ? { shaders: { veil: { veil: 0, hush: 0 } } } : undefined}
    />
  );
}

interface FaceProps extends VeilProps {
  count: number;
  checking: boolean;
  refused: boolean;
  /** How many passwords were refused: each shakes the field once. */
  refusals: number;
}

/** A head shaking no: four swings that die down, as Omarchy's field shakes. */
const shake = [0, -14, 12, -8, 4, 0].map((x) => translate(x, 0));

/**
 * The face of the lock, in the middle of its output: the time, the date and
 * the field. It resolves out of blocks as the lock arrives, once the front has
 * passed it, and breaks into them as it leaves (`lockGlyphs`).
 */
function Face({ output, leaving, arrives, count, checking, refused, refusals }: FaceProps) {
  const look = useLook();
  const { color, motion } = look;
  const width = Math.min(look.px(320), output.width - 2 * look.px(20));
  const height = look.px(46);
  const inner = width - 2 * look.px(16);
  // A block for each character; a long password's blocks narrow to stay in the field.
  const pitch = Math.min(look.px(15), Math.floor(inner / Math.max(1, count)));
  const block = Math.max(2, Math.round((pitch * 8) / 15));
  return (
    <Box x={0} y={0} width={output.width} height={output.height} alignItems="center" justifyContent="center" interactive={false}>
      <Box
        flexDirection="column"
        alignItems="center"
        interactive={false}
        shaders={[
          {
            id: "glyphs",
            shader: lockGlyphs,
            uniforms: { gone: leaving ? 1 : 0 },
            transition: leaving ? lockLeave : lockArrive,
          },
        ]}
        initial={arrives ? { shaders: { glyphs: { gone: 1 } } } : undefined}
      >
        <Clock />
        <Box
          width={width}
          height={height}
          marginTop={look.px(26)}
          flexDirection="row"
          alignItems="center"
          justifyContent="center"
          gap={pitch - block}
          radius={look.radius}
          fill={alpha(color.background, 0.8)}
          border={{ width: 2, color: refused ? color.red : color.popupBorder }}
          clip
          interactive={false}
          animate={refusals > 0 ? { transform: shake, composite: "add", duration: 0.25, key: refusals } : undefined}
          transition={{ default: motion.quick, fill: motion.theme, border: refused ? motion.quick : motion.theme }}
        >
          {count === 0 ? (
            <Label key={refused ? "refused" : "ask"} role="title" tone={refused ? "red" : "dim"} initial={{ opacity: 0 }} transition={motion.quick}>
              {refused ? "Wrong password" : "Enter Password"}
            </Label>
          ) : (
            <>
              {Array.from({ length: count }, (_, index) => (
                <Rect
                  key={index}
                  width={block}
                  height={block}
                  radius={Math.min(look.radius, block / 2)}
                  fill={color.bright}
                  opacity={checking ? 0.45 : 1}
                  flexShrink={0}
                  interactive={false}
                  initial={{ opacity: 0, transform: scale(0.4) }}
                  transition={{ default: motion.quick, fill: motion.theme }}
                />
              ))}
              <Rect
                key="caret"
                width={2}
                height={look.px(16)}
                fill={color.text}
                opacity={checking ? 0 : 1}
                flexShrink={0}
                interactive={false}
                transition={{ default: motion.quick, fill: motion.theme }}
              />
            </>
          )}
        </Box>
      </Box>
    </Box>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** The time and the date: what changes by itself, once a minute, so it renders alone. */
const Clock = memo(function Clock() {
  const look = useLook();
  const { color, motion } = look;
  const now = useTime();
  return (
    <>
      <Text font={look.font} size={look.px(72)} weight={300} color={color.bright} maxLines={1} transition={{ color: motion.theme }}>
        {`${pad(now.getHours())}:${pad(now.getMinutes())}`}
      </Text>
      <Label role="heading" tone="text" marginTop={look.px(2)}>
        {`${weekdayNames[weekdayIndex(now)]} ${now.getDate()} ${monthNames[now.getMonth()]}`}
      </Label>
    </>
  );
});
