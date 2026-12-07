/**
 * How a change of what the screen shows goes: config.ts's `workspaceMotion`
 * and `workspaceEffect` for going from one workspace to another, and
 * `canvasEffect` for going out to the canvas and back.
 *
 * Every change is worked out here, once, as it happens: where the camera goes
 * and how, what it passes over on the way, and, for a workspace that does not
 * travel, when the picture changes and what fades. The desk (Desk.tsx) draws
 * it and points the camera, in the same commit, so what is in sight and where
 * the camera is never disagree for a frame.
 *
 * A slide flies the camera from where it is, at the speed it has, so a change
 * that interrupts another carries on from it. A fade or no motion keeps the
 * camera still and swaps the picture: at once, or with an effect at its height,
 * where it hides the swap. The workspace left is then drawn over the new one,
 * where the new one is, and fades out as one picture.
 *
 * The effects themselves (`glitch`, `pixel`, `dither`, `warp`, `dots` and the
 * rest; shaders.ts's `SwitchEffect` names them all, or GLSL written in the
 * config) are a paint over the whole output, under the bar, that shows what is
 * behind it through the effect. The compositor plays one on its own frame
 * clock, with no word from here while it runs. It starts and ends on the
 * untouched picture, and between changes it waits behind its gate, where it
 * costs nothing and asks for no frame.
 */

import { createContext, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { getCamera, instant, Rect, Screen, type Animation, type Motion, type Rectangle, type Shading } from "proscenium";
import { roomCamera } from "../meta/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas, type View } from "./Canvas.js";
import { config } from "./config.js";
import { switchCrest, switchKind, switchShading } from "./shaders.js";
import { effectSpeed, shaderError } from "./effects.js";
import { useSession } from "./session.js";
import { flightAt, flightEase, flightMotion, flightSeconds, useLook } from "./style.js";

/** How the screen gets from one workspace to another: config.ts's `workspaceMotion`, unless the environment says. */
export type WorkspaceMotion = "slide" | "fade" | "none";

export function workspaceMotion(): WorkspaceMotion {
  const motion = process.env.OMARCHY_WORKSPACE_MOTION ?? config.workspaceMotion;
  return motion === "fade" || motion === "none" ? motion : "slide";
}

/** Seconds of the crossfade of a fade, at speed 1; and of the one under an effect, which hides most of it. */
const fadeSeconds = 0.2;
const underEffectSeconds = 0.16;
/**
 * How long after its end, by this clock, a motion is taken to be over: the compositor starts it at the
 * frame after it hears of it, so it ends that much later. What is in sight for it stays a little longer.
 */
const slack = 120;

/** An effect being played, or the last one played. */
export interface Play {
  /** Which of the two effects: also the id of its use on the node. */
  kind: "workspace" | "canvas";
  /** The way the camera travels across the screen. */
  aim: readonly [number, number];
  /** Out to the canvas (1), back from it (-1), or neither (0). */
  leap: number;
  /** Where in its play it started: 0, unless it took over from one still playing. */
  from: number;
  /** How long a whole play takes, in seconds. */
  seconds: number;
  startedAt: number;
  /** Which play it is: a new one plays anew. */
  count: number;
}

/** A workspace that went, drawn over the one on screen while it fades out. */
export interface Going {
  room: number;
  /** How far gone it was when its fade started, from 0 to 1, and when that was. */
  from: number;
  startedAt: number;
  /** How long a whole fade, from 0 to 1, takes, in seconds. */
  seconds: number;
  /** The workspace it is drawn over, where that one lies. */
  over: number;
  /** Which fade it is: a new one plays anew. */
  count: number;
}

export interface Change {
  /** The workspace the screen shows, or the canvas's room; the one the keyboard is in may differ for a moment. */
  shown: number | null;
  /** Where the camera is to be, and how it goes there. */
  camera: View | null;
  transition: Motion;
  /** What of the world the camera passes over before it lands, or null: every workspace in it is in sight. */
  sweep: Rectangle | null;
  /** Workspaces left, fading out over the one shown, lowest first. */
  going: readonly Going[];
  /** Whether the workspaces come and go with the canvas: they then fade as the camera moves. */
  fading: boolean;
  play: Play | null;
}

/** How far gone GOING is at NOW. */
function goneAt(going: Going, now: number): number {
  return Math.min(1, going.from + (now - going.startedAt) / 1000 / going.seconds);
}

/** When GOING is out of sight. */
function goneBy(going: Going): number {
  return going.startedAt + (1 - going.from) * going.seconds * 1000;
}

/** Where a play that is AT of the way through is taken up again, so the change that interrupts it starts as strong as it left off. */
function takenUp(at: number): number {
  if (at >= 1) return 0;
  return at < switchCrest ? at : (switchCrest * (1 - at)) / (1 - switchCrest);
}

/** The camera's flight, as it was asked for: from FROM to TO, eased, from STARTEDAT for SECONDS. */
interface Flight {
  from: View;
  to: View;
  startedAt: number;
  seconds: number;
  ease: (progress: number) => number;
}

/** Where FLIGHT has the camera at NOW, and how fast it goes there, in world units a second. */
function along(flight: Flight, now: number): { view: View; speed: { x: number; y: number } } {
  const { from, to, seconds, ease } = flight;
  const progress = Math.min(Math.max((now - flight.startedAt) / 1000 / seconds, 0), 1);
  const at = (p: number) => ({
    x: from.x + (to.x - from.x) * ease(p),
    y: from.y + (to.y - from.y) * ease(p),
    zoom: from.zoom * (to.zoom / from.zoom) ** ease(p),
  });
  const step = 1 / 240;
  const [a, b] = progress >= 1 ? [at(1), at(1)] : [at(Math.max(progress - step, 0)), at(Math.min(progress + step, 1))];
  const span = (Math.min(progress + step, 1) - Math.max(progress - step, 0)) * seconds || 1;
  return { view: at(progress), speed: { x: (b.x - a.x) / span, y: (b.y - a.y) / span } };
}

/** The box of the world on screen anywhere along FLIGHT, for a screen of SIZE. */
function sweepOf(flight: Flight, size: { width: number; height: number }): Rectangle {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index <= 32; index++) {
    const { x, y, zoom } = along(flight, flight.startedAt + (index / 32) * flight.seconds * 1000).view;
    const [half, tall] = [size.width / 2 / zoom, size.height / 2 / zoom];
    left = Math.min(left, x - half);
    right = Math.max(right, x + half);
    top = Math.min(top, y - tall);
    bottom = Math.max(bottom, y + tall);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function union(a: Rectangle | null, b: Rectangle): Rectangle {
  if (!a) return b;
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** What the changes keep between renders. */
interface Kept {
  /** The room with the keyboard, as last seen. */
  last: number | null;
  shown: number | null;
  /** The view the canvas came on screen with, kept while it is there: the camera is the canvas's own then. */
  canvasView: View | null;
  flight: Flight | null;
  /** How the camera goes to where it is declared, and until when; then the plain flight again. */
  transition: Motion;
  transitionUntil: number;
  sweep: Rectangle | null;
  sweepUntil: number;
  fadingUntil: number;
  /** A workspace that does not travel: which one the picture changes to, when, and over how long. */
  swap: { room: number; at: number; seconds: number } | null;
  going: Going[];
  play: Play | null;
  count: number;
}

const ChangeContext = createContext<Change | null>(null);

/** The change of workspace under way, or the last one: what is in sight and where the camera goes. */
export function useChange(): Change {
  const value = useContext(ChangeContext);
  if (!value) throw new Error("useChange must be used inside <Changes>.");
  return value;
}

/** Works out every change of what the screen shows, for the desk, the camera and the effects below. */
export function Changes({ children }: { children: ReactNode }) {
  const meta = useMeta();
  const canvas = useCanvas();
  const look = useLook();
  const { activeRoom, rectOf, outputs, size } = meta;
  const { room: canvasRoom, offset } = canvas;
  const output = outputs[0];
  const speed = effectSpeed(config);
  const plain = flightAt(look, speed);
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const now = performance.now();

  /** Where the camera shows ROOM: a workspace filling the screen, or the canvas as it comes on screen. */
  function viewOf(room: number, kept: Kept): View | null {
    if (room === canvasRoom) return kept.canvasView;
    if (!output) return null;
    const rect = rectOf(room);
    const { x, y, zoom } = roomCamera({ ...rect, x: rect.x + offset.x, y: rect.y + offset.y }, output);
    return { x: x ?? 0, y: y ?? 0, zoom: zoom ?? 1 };
  }

  const first = useRef(true);
  const kept = useRef<Kept>({
    last: activeRoom,
    shown: activeRoom,
    canvasView: activeRoom !== null && activeRoom === canvasRoom ? canvas.entering() : null,
    flight: null,
    // A reload finds the camera where it was: nothing flies.
    transition: instant,
    transitionUntil: Infinity,
    sweep: null,
    sweepUntil: 0,
    fadingUntil: 0,
    swap: null,
    going: [],
    play: null,
    count: 0,
  }).current;

  /** Where the camera is now: along its flight, or where it was last sent, or the canvas's own view. */
  function cameraNow(): View | null {
    if (kept.flight && now < kept.flight.startedAt + kept.flight.seconds * 1000) return along(kept.flight, now).view;
    const camera = output ? getCamera(output.name) : undefined;
    return camera ? { x: camera.x, y: camera.y, zoom: camera.zoom } : null;
  }

  /** Sends the camera to TO from where it is, carrying on at the speed it has along the way. */
  function fly(to: View) {
    const here = cameraNow() ?? to;
    const [dx, dy] = [to.x - here.x, to.y - here.y];
    const distance = Math.hypot(dx, dy);
    const screens = Math.hypot(dx / size.width, dy / size.height) + Math.abs(Math.log2(to.zoom / here.zoom));
    // With motion off (config.reducedMotion) it is there at once.
    const seconds = look.reduced ? 0 : flightSeconds(screens, speed);
    let lead = 0;
    if (kept.flight && distance > 1) {
      const { speed: velocity } = along(kept.flight, now);
      lead = Math.min(Math.max(((velocity.x * dx + velocity.y * dy) / distance) * (seconds / distance), -2), 3);
      if (Math.abs(lead) < 0.02) lead = 0;
    }
    kept.flight = seconds > 0 ? { from: here, to, startedAt: now, seconds, ease: flightEase(lead) } : null;
    kept.transition = seconds > 0 ? flightMotion(seconds, lead) : instant;
    kept.transitionUntil = now + seconds * 1000 + slack;
  }

  if (kept.last !== activeRoom) {
    const from = kept.last;
    kept.last = activeRoom;
    const crossing = canvasRoom !== null && (from === canvasRoom || activeRoom === canvasRoom);
    if (activeRoom !== null && activeRoom === canvasRoom) kept.canvasView = canvas.entering();
    if (from !== null && activeRoom !== null && canvasRoom !== null) {
      // The effect, over the change.
      const workspace = switchKind(process.env.OMARCHY_WORKSPACE_EFFECT ?? config.workspaceEffect);
      const effect = crossing ? switchKind(process.env.OMARCHY_CANVAS_EFFECT ?? config.canvasEffect) : workspace;
      const [here, there] = [rectOf(from), rectOf(activeRoom)];
      const travel = crossing ? 1 : Math.hypot(there.x - here.x, there.y - here.y);
      if (effect && travel > 0) {
        const before = kept.play;
        kept.play = {
          kind: crossing ? "canvas" : "workspace",
          aim: crossing ? [1, 0] : [(there.x - here.x) / travel, (there.y - here.y) / travel],
          leap: crossing ? (activeRoom === canvasRoom ? 1 : -1) : 0,
          from: before ? takenUp(before.from + (now - before.startedAt) / 1000 / before.seconds) : 0,
          seconds: effect.seconds / speed,
          startedAt: now,
          count: (before?.count ?? 0) + 1,
        };
      }
      // Into a workspace from the canvas, or with the camera still on its way in, the camera flies, whatever the motion.
      const flying = kept.flight !== null && now < kept.flight.startedAt + kept.flight.seconds * 1000 && kept.fadingUntil > now;
      if (crossing || workspaceMotion() === "slide" || flying) {
        kept.swap = null;
        const to = viewOf(activeRoom, kept);
        if (to) fly(to);
        kept.shown = activeRoom;
        if (crossing || kept.fadingUntil > now) kept.fadingUntil = Math.max(kept.fadingUntil, kept.transitionUntil);
        else if (kept.flight) {
          // Every workspace the camera passes over is in sight until it lands; and those it was over already.
          kept.sweep = union(kept.sweepUntil > now ? kept.sweep : null, sweepOf(kept.flight, size));
          kept.sweepUntil = kept.transitionUntil;
        }
      } else if (activeRoom === kept.shown) {
        // Back before the picture changed: it stays as it is, under what is left of the effect.
        kept.swap = null;
      } else {
        const fade = (workspaceMotion() === "fade" && !look.reduced ? fadeSeconds : 0) / speed;
        const play = kept.play?.kind === "workspace" && kept.play.startedAt === now ? kept.play : null;
        if (play) {
          // Under an effect, at its height, in a fade centred there.
          const seconds = look.reduced ? 0 : Math.max(fade, underEffectSeconds / speed);
          const crest = play.startedAt + Math.max(switchCrest - play.from, 0) * play.seconds * 1000;
          kept.swap = { room: activeRoom, at: Math.max(now, crest - (seconds * 1000) / 2), seconds };
        } else kept.swap = { room: activeRoom, at: now, seconds: fade };
      }
    } else {
      // The first workspace coming on screen as the shell starts.
      kept.shown = activeRoom;
      kept.swap = null;
    }
  }

  // The picture changes: the camera jumps to the new workspace, and the one left is drawn over it there, fading.
  if (kept.swap && now >= kept.swap.at) {
    const { room, seconds } = kept.swap;
    const left = kept.shown;
    kept.swap = null;
    const was = kept.going.find((going) => going.room === room);
    kept.going = kept.going.filter((going) => going.room !== room && going.room !== left);
    if (left !== null && left !== room && seconds > 0) {
      // Back to one still fading out over it: the one left now fades out over it from the same blend.
      kept.going.unshift({ room: left, from: was ? 1 - goneAt(was, now) : 0, startedAt: now, seconds, over: room, count: ++kept.count });
    }
    for (const going of kept.going) going.over = room;
    kept.shown = room;
    kept.flight = null;
    kept.transition = instant;
    kept.transitionUntil = now + 200;
  }
  kept.going = kept.going.filter((going) => now < goneBy(going) + slack && going.room !== kept.shown);
  if (now >= kept.transitionUntil) kept.transition = plain;
  if (first.current && kept.transitionUntil === Infinity) kept.transitionUntil = now + 500;
  first.current = false;

  // Rendered again at the next moment anything here changes.
  const next = Math.min(
    ...[kept.swap?.at ?? 0, ...kept.going.map((going) => goneBy(going) + slack), kept.transitionUntil, kept.sweepUntil, kept.fadingUntil].filter(
      (at) => at > now,
    ),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(tick, Math.max(next - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  });

  const value: Change = {
    shown: kept.shown,
    camera: kept.shown !== null ? viewOf(kept.shown, kept) : null,
    transition: kept.transition,
    sweep: kept.sweepUntil > now ? kept.sweep : null,
    going: kept.going.map((going) => ({ ...going })),
    fading: kept.fadingUntil > now,
    play: kept.play,
  };
  return <ChangeContext.Provider value={value}>{children}</ChangeContext.Provider>;
}

export function SwitchEffects() {
  const { focusOutput } = useMeta();
  const look = useLook();
  const { notify } = useSession();
  const { play } = useChange();
  // Read as this renders, so a saved config.ts is followed at once.
  const workspace = switchKind(process.env.OMARCHY_WORKSPACE_EFFECT ?? config.workspaceEffect);
  const canvas = switchKind(process.env.OMARCHY_CANVAS_EFFECT ?? config.canvasEffect);

  const { kind, aim, leap, from, seconds, startedAt, count } = play ?? { kind: null, aim: null, leap: 1, from: 0, seconds: 0, startedAt: 0, count: 0 };
  const uses = useMemo(() => {
    const uses: Shading[] = [];
    if (workspace) uses.push(switchShading(look, workspace.shader, "workspace", kind === "workspace" && aim ? aim : [1, 0], 0));
    if (canvas) uses.push(switchShading(look, canvas.shader, "canvas", [1, 0], kind === "canvas" ? leap : 1));
    return uses;
  }, [look, workspace?.shader, canvas?.shader, kind, aim, leap]);

  if (!focusOutput || uses.length === 0) return null;
  // The play: `go` from where it starts to the end, in even time; over, the use is back at 0 and behind its gate.
  const live = kind !== null && uses.some((use) => use.id === kind) && performance.now() - startedAt < seconds * 1000 + 250;
  const animate: Animation | undefined = live
    ? { shaders: { [kind]: { go: [from, 1] } }, duration: seconds * (1 - from), ease: "linear", key: count }
    : undefined;
  return (
    <Screen output={focusOutput.name}>
      <Rect
        width={focusOutput.width}
        height={focusOutput.height}
        interactive={false}
        shaders={uses}
        animate={animate}
        // A shader written in the config that does not compile: the change is then the plain one.
        onError={({ message }) => notify({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
      />
    </Screen>
  );
}
