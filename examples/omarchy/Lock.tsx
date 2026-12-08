/**
 * The lock: Super+Ctrl+L, as Omarchy binds it, or System › Lock in the menu.
 *
 * Locked, every output is covered above everything else. The desktop is still
 * there, as a picture that has lost its keyframe: binned into coarse blocks and
 * drawn in two of the theme's colors, so what was on screen has its shape and
 * none of its text (shaders.ts, `lockVeil`). Over it are the time and the date,
 * and Omarchy's field for the password: 381 by 67 with a 3 pixel edge, "Enter
 * Password" until something is typed, a dot for each character and never the
 * characters, "Checking…" while PAM answers, and "Authentication failed (N)"
 * until the next key, with the field shaking its head. The keyboard is held
 * from the first frame and every press of the pointer stops here; the shell's
 * keys stand down (Keys.tsx) but for the media keys.
 *
 * The password is checked as Omarchy's lock checks it: by PAM, through the
 * omarchy-lock-password service where Omarchy installed one (system-auth
 * elsewhere), so pam_unix's pause after a wrong password and pam_faillock's
 * count hold here too. That runs in a process of its own (system/pamcheck.py),
 * never in the shell's. Without PAM to ask it is PAM's own helper, unix_chkpwd,
 * which answers yes or no for the caller's own account, with the same pause
 * after a wrong password added here. If OMARCHY_LOCK_PHRASE is set and not
 * empty, that phrase is the password instead and neither is asked: for a kiosk
 * or a demo, where the account's password is not to be typed; the log says so
 * at every lock. With no way to check a password, the shell does not lock, and
 * says so: there is no lock without a way back. What is typed is kept only
 * until it is checked; it is never logged, stored or drawn.
 *
 * Being locked survives a reload and a restart of the shell, and a part of the
 * shell that fails while locked takes only itself down (`LockGuard`), not the
 * lock. Where the compositor can (`session-lock`), it holds the session locked
 * too: no window hears a key or the pointer, and the session stays locked if
 * the shell fails to load or its process dies, until this lock opens it. A
 * shell that finds the session locked takes the lock up again. Elsewhere this
 * is the shell's lock, as strong as the shell.
 */

import { Component, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import {
  Box,
  instant,
  Rect,
  Screen,
  Text,
  translate,
  tween,
  useKeyboardGrab,
  useOutputs,
  usePersistentState,
  useSessionLock,
  useSessionLocked,
  type OutputInfo,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { useTime } from "../lib/system/clock.js";
import { useBlank } from "./Blank.js";
import { closeVoice } from "./system/voice.js";
import { restPointer } from "./Desk.js";
import { monthNames, weekdayIndex, weekdayNames } from "./popups/calendar.js";
import { useSession, useSurfaceIs } from "./session.js";
import { lockArrive, lockGlyphs, lockLeave, lockSeconds, lockVeil, unlockSeconds } from "./shaders.js";
import { alpha, useLook } from "./style.js";
import { pad2 } from "./system/store.js";
import pamHelper from "./system/pamcheck.py?url";
import { cardBorderWidth, Label } from "./ui.js";

/** PAM's helper that checks a password of the account that runs it. */
const helper = "/usr/sbin/unix_chkpwd";

/** The PAM service the password is checked by: Omarchy's lock's own, or the system's. Null without either. */
function pamService(): string | null {
  for (const name of ["omarchy-lock-password", "system-auth"]) {
    if (existsSync(`/etc/pam.d/${name}`) || existsSync(`/usr/lib/pam.d/${name}`)) return name;
  }
  return null;
}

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
  return phrase() !== "" || pamService() !== null || helperWorks();
}

/** Whether A and B are the same text, taking as long whichever they are. */
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** How long a wrong password holds the field when PAM is not there to pause: pam_unix's own pause. */
const refusalPause = 2000;

/** Runs COMMAND with TYPED and a NUL on its input; resolves with its exit status, or null if it could not run. */
function ask(command: string, args: string[], typed: string): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], timeout: 30_000 });
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code));
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.concat([Buffer.from(typed, "utf8"), Buffer.from([0])]));
  });
}

/**
 * Whether TYPED unlocks: the phrase if one is set, else the account's password,
 * by PAM, or by PAM's helper where PAM cannot be asked. Never on the shell's
 * own thread: each is a process of its own.
 */
async function check(typed: string): Promise<boolean> {
  const expected = phrase();
  if (expected !== "") {
    const right = sameText(typed, expected);
    if (!right) await new Promise((resolve) => setTimeout(resolve, refusalPause));
    return right;
  }
  const user = userInfo().username;
  const service = pamService();
  if (service) {
    // 0 yes, 1 no, as PAM says; anything else is PAM not answering, and the helper is asked instead.
    const answer = await ask("python3", ["-I", pamHelper, service, user], typed);
    if (answer === 0 || answer === 1) return answer === 0;
  }
  const right = (await ask(helper, [user, "nullok"], typed)) === 0;
  if (!right) await new Promise((resolve) => setTimeout(resolve, refusalPause));
  return right;
}

/** The state every user of the lock shares, kept across reloads and restarts. */
function useLockState() {
  return usePersistentState("omarchy.locked", false);
}

/** Whether the session is locked: the shell's keys and bindings stand down while it is. */
export function useLocked(): boolean {
  return useLockState()[0];
}

/** What the mounted lock locks with, for whoever asks from outside React: whether it locked. */
let engage: ((instantly: boolean) => boolean) | null = null;

/** Locks the session, if a password can be checked here: the desktop goes behind the lock as it comes. */
export function lockSession(): void {
  engage?.(false);
}

/**
 * Locks the session at once, with nothing played on the way: for locking on
 * idle or before sleep, where no one is watching and the lock must simply be
 * there. Returns whether the session is locked (it may already have been).
 */
export function lockSessionNow(): boolean {
  return engage?.(true) ?? false;
}

/**
 * Keeps the lock up when another part of the shell fails while it is locked.
 * Everything but the lock goes inside it: a failure there, while locked,
 * leaves the lock alone over an empty desktop, and the failure is passed on to
 * the world's own guard once the lock is opened. Unlocked, a failure is passed
 * on at once, as if this were not here.
 */
export class LockGuard extends Component<{ locked: boolean; children: ReactNode }, { failure: { error: unknown } | null }> {
  override state: { failure: { error: unknown } | null } = { failure: null };

  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } };
  }

  override componentDidCatch(error: unknown) {
    if (this.props.locked) console.error(`[omarchy] the shell failed while locked; the lock holds: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (this.props.locked) return null;
    return <Rethrow error={failure.error} />;
  }
}

function Rethrow({ error }: { error: unknown }): null {
  throw error;
}

/** The guard as the world mounts it: around everything but the lock. */
export function Guarded({ children }: { children: ReactNode }) {
  return <LockGuard locked={useLocked()}>{children}</LockGuard>;
}

/** The longest password taken. */
const longest = 256;

/** What a key does to the field. */
type Stroke = { kind: "type"; text: string } | { kind: "erase" } | { kind: "clear" } | { kind: "submit" } | null;

function strokeOf(event: StageKeyEvent): Stroke {
  if (!event.pressed) return null;
  const held = event.modifiers;
  const control = held.includes("control");
  if (event.key === "Return" || event.key === "KP_Enter") return event.repeat ? null : { kind: "submit" };
  // Of a held key only erasing repeats, as under Omarchy: a key held while the screen wakes types nothing.
  if (event.key === "BackSpace" || event.key === "Delete") return control ? { kind: "clear" } : { kind: "erase" };
  if (event.key === "Escape" || (control && event.key.toLowerCase() === "u")) return event.repeat ? null : { kind: "clear" };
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
  // Only while locked does what opens matter here.
  const anyOpen = useSurfaceIs((surface) => locked && surface !== null);
  const [stage, setStage] = useState<Stage>(locked ? "held" : "away");
  // Whether it came by being locked just now, and so arrives; what a reload finds locked is simply there.
  const [arrives, setArrives] = useState(false);
  // What has been typed. Only its length is ever rendered.
  const typed = useRef("");
  const [count, setCount] = useState(0);
  const [checking, setChecking] = useState(false);
  // Wrong passwords since the lock came: the field says how many, and shakes once for each.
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
    engage = (instantly) => {
      const { session, locked } = latest.current;
      if (locked) return true;
      if (!canUnlock()) {
        session.notify({ icon: "lock", title: "Not locked", body: "No password can be checked here" });
        return false;
      }
      if (phrase() !== "") console.error("[omarchy] lock: OMARCHY_LOCK_PHRASE is set, so the lock opens with that phrase and not the account's password");
      session.close();
      closeVoice();
      setArrives(!instantly);
      typed.current = "";
      setCount(0);
      setChecking(false);
      setRefused(false);
      setRefusals(0);
      setLocked(true);
      setStage("held");
      latest.current = { session, locked: true };
      return true;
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

  // The compositor holds the session locked from the commit that shows the lock to the one that takes it away.
  useSessionLock(locked);
  // The displays go dark a while into the lock, as Omarchy's do.
  useBlank(locked, checking);
  // A session found locked (the shell's state lost, or another shell locked it) is this lock's to hold and open.
  const sessionLocked = useSessionLocked();
  useEffect(() => {
    if (!sessionLocked || latest.current.locked) return;
    closeVoice();
    setLocked(true);
    setStage("held");
  }, [sessionLocked]);

  // Whatever opens over the desktop while locked (a timer, a recording ending) is closed at once:
  // the lock's hold on the keyboard is the only one.
  useEffect(() => {
    if (locked) closeVoice();
    if (locked && anyOpen) session.close();
  }, [locked, anyOpen]);

  // Once it has come, an output plugged in meanwhile is simply covered, not played to.
  useEffect(() => {
    if (!arrives) return;
    const timer = setTimeout(() => setArrives(false), (lockSeconds + 0.9) * 1000);
    return () => clearTimeout(timer);
  }, [arrives]);

  // The picture comes back for the length of the showpiece, and then nothing of the lock is left.
  useEffect(() => {
    if (stage !== "leaving") return;
    const timer = setTimeout(() => setStage("away"), unlockSeconds * 1000 + 100);
    return () => clearTimeout(timer);
  }, [stage]);

  function submit() {
    const attempt = typed.current;
    typed.current = "";
    // An empty field is not a password: nothing is asked, and nothing changes.
    if (attempt === "") return;
    setCount(0);
    setRefused(false);
    setChecking(true);
    void check(attempt).then((right) => {
      if (!mounted.current) return;
      if (!right) {
        setChecking(false);
        setRefusals((times) => times + 1);
        setRefused(true);
        return;
      }
      // Right, the field keeps its "Checking…" as it leaves, rather than saying "Enter Password" again for the
      // frames before the lock is seen to go.
      // The pointer finds itself over a window without having moved: that window does not take focus for it.
      restPointer();
      setArrives(false);
      setRefusals(0);
      setLocked(false);
      setStage("leaving");
    });
  }

  function onKey(event: StageKeyEvent) {
    const stroke = strokeOf(event);
    // While PAM answers the field takes nothing, as Omarchy's is read-only then.
    if (!stroke || checking) return;
    if (stroke.kind === "submit") return submit();
    if (stroke.kind === "type") typed.current = (typed.current + stroke.text).slice(0, longest);
    else if (stroke.kind === "erase") typed.current = [...typed.current].slice(0, -1).join("");
    else typed.current = "";
    setCount([...typed.current].length);
    // The refusal stays until the next key, whatever it is.
    setRefused(false);
  }

  // The keyboard is the lock's from the commit that locks: what closed in the same commit has let go of it first.
  useKeyboardGrab(locked ? onKey : null);

  if (stage === "away") return <Warm output={session.output.name} />;
  const leaving = stage === "leaving";
  return (
    <>
      {outputs.map((output) => (
        <Screen key={output.name} output={output.name}>
          <Veil output={output} leaving={leaving} arrives={arrives} />
          {output.name === session.output.name && (
            <Face output={output} leaving={leaving} arrives={arrives} count={count} checking={checking} refused={refused} refusals={refusals} />
          )}
        </Screen>
      ))}
    </>
  );
}

/**
 * The lock's shaders, in use while it is away so that they are built: a
 * shader is built on the driver's threads after the first commit that uses
 * it, and a node draws without it meanwhile. Unbuilt, the lock's face showed
 * whole for a frame as it came, before its blocks hid it to arrive. Here the
 * veil's gate is closed and the glyphs' effect has nothing to break up, so
 * nothing is drawn.
 */
function Warm({ output }: { output: string }) {
  return (
    <Screen output={output}>
      <Box x={0} y={0} width={1} height={1} interactive={false} shaders={[{ id: "glyphs", shader: lockGlyphs, uniforms: { gone: 1 } }]} />
      <Rect x={0} y={0} width={1} height={1} interactive={false} shaders={[{ id: "veil", shader: lockVeil, uniforms: { veil: 0, thaw: 0, hush: 0 } }]} />
    </Screen>
  );
}

/** Where the face of the lock stands on OUTPUT: its middle, and the half sizes of the calm around it. */
function calmOf(output: OutputInfo, px: (length: number) => number): [number, number, number, number] {
  return [output.width / 2, output.height / 2 - px(40), px(360), px(250)];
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
  /** How many passwords were refused: each shakes the field once, and the field counts them. */
  refusals: number;
}

const fieldBase = { width: 381, height: 67, inset: 18 } as const;

/**
 * A head shaking no, as Omarchy's field does: to −14 in 45 ms easing out, then
 * 12, −8 and 4, each swing easing in and out, and home in 40 ms, 250 ms in all.
 * Each swing is sampled along its own ease, so the motion between keyframes is
 * the curve and not a straight line.
 */
const shake = (() => {
  const outQuad = (t: number) => 1 - (1 - t) * (1 - t);
  const inOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
  const swings: [number, number, (t: number) => number][] = [
    [-14, 45, outQuad],
    [12, 65, inOutSine],
    [-8, 55, inOutSine],
    [4, 45, inOutSine],
    [0, 40, outQuad],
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

/**
 * The dot for a character, as large as Omarchy's 21 pixel "●" draws its ink, with as much space again before the
 * next: dots that read as separate at a glance, a count rather than a bar.
 */
const dot = { size: 12, pitch: 24 } as const;

/**
 * The face of the lock, in the middle of its output: the field where Omarchy
 * has it, dead center, and the time and the date above it. It resolves out of
 * blocks as the lock arrives, once the front has passed it, and breaks into
 * them as it leaves (`lockGlyphs`).
 */
function Face({ output, leaving, arrives, count, checking, refused, refusals }: FaceProps) {
  const look = useLook();
  const { color, motion } = look;
  const borderEdge = cardBorderWidth("menu");
  const fieldHeight = look.px(fieldBase.height);
  const fieldInset = look.px(fieldBase.inset);
  const width = Math.min(look.px(fieldBase.width), output.width - 2 * look.px(20));
  const inner = width - 2 * (borderEdge + fieldInset);
  // A long password's dots shrink to stay in the field, as Omarchy's do.
  const fits = Math.min(1, inner / Math.max(1, count * dot.pitch));
  // Whole pixels, so every dot lands on the grid and none is drawn soft.
  const pitch = Math.floor(dot.pitch * fits);
  const size = Math.max(2, Math.round(dot.size * fits));
  const text = Math.round(look.type.heading * 1.125);
  const words = checking ? "Checking…" : refused ? `Authentication failed (${refusals})` : "Enter Password";
  const tone = checking ? color.text : refused ? color.red : color.dim;
  const left = Math.round((output.width - width) / 2);
  const top = Math.round((output.height - fieldHeight) / 2);
  const glyphUniforms = useMemo(() => ({ gone: leaving ? 1 : 0 }), [leaving]);
  const shakeAnimate = useMemo(
    () => (!look.reduced && refusals > 0 ? { ...shake, composite: "add" as const, key: refusals } : undefined),
    [look.reduced, refusals],
  );
  const dotStyle = useMemo(
    () => ({ default: motion.quick, fill: motion.theme }),
    [motion.quick, motion.theme],
  );
  const dotInitial = useMemo(() => (look.reduced ? undefined : { opacity: 0 }), [look.reduced]);
  return (
    <Box
      x={0}
      y={0}
      width={output.width}
      height={output.height}
      interactive={false}
      shaders={
        look.reduced
          ? undefined
          : [
              {
                id: "glyphs",
                shader: lockGlyphs,
                uniforms: glyphUniforms,
                transition: leaving ? lockLeave : lockArrive,
              },
            ]
      }
      initial={arrives && !look.reduced ? { shaders: { glyphs: { gone: 1 } } } : undefined}
    >
      <Box position="absolute" x={0} y={0} width={output.width} height={top - look.px(34)} flexDirection="column" alignItems="center" justifyContent="flex-end" interactive={false}>
        <Clock />
      </Box>
      <Box
        position="absolute"
        x={left}
        y={top}
        width={width}
        height={fieldHeight}
        paddingX={borderEdge + fieldInset}
        flexDirection="row"
        alignItems="center"
        justifyContent="center"
        radius={look.radius}
        fill={alpha(color.background, 0.8)}
        border={{ width: borderEdge, color: refused ? color.red : color.activeBorder }}
        clip
        interactive={false}
        animate={shakeAnimate}
        transition={{ default: motion.quick, fill: motion.theme, border: refused ? motion.quick : motion.theme }}
      >
        {count === 0 ? (
          <Text
            key={words}
            font={look.font}
            size={text}
            weight={400}
            italic={refused && !checking}
            color={tone}
            maxLines={1}
            width={inner}
            align="center"
            initial={dotInitial}
            transition={{ default: motion.quick, color: motion.theme }}
          >
            {words}
          </Text>
        ) : (
          <>
            {Array.from({ length: count }, (_, index) => (
              <Rect
                key={index}
                width={size}
                height={size}
                marginLeft={index === 0 ? 0 : Math.max(0, pitch - size)}
                radius={size / 2}
                fill={color.text}
                flexShrink={0}
                interactive={false}
                initial={dotInitial}
                transition={dotStyle}
              />
            ))}
            <Rect key="caret" width={2} height={look.px(24)} marginLeft={look.px(4)} fill={color.text} flexShrink={0} interactive={false} transition={{ fill: motion.theme }} />
          </>
        )}
      </Box>
    </Box>
  );
}

/** The time and the date: what changes by itself, once a minute, so it renders alone. */
const Clock = memo(function Clock() {
  const look = useLook();
  const { color, motion } = look;
  const now = useTime();
  return (
    <>
      <Text font={look.font} size={look.px(72)} weight={300} color={color.bright} maxLines={1} transition={{ color: motion.theme }}>
        {`${pad2(now.getHours())}:${pad2(now.getMinutes())}`}
      </Text>
      <Label role="heading" tone="text" marginTop={look.px(2)}>
        {`${weekdayNames[weekdayIndex(now)]} ${now.getDate()} ${monthNames[now.getMonth()]}`}
      </Label>
    </>
  );
});
