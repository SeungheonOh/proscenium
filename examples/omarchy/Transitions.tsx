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
import { getCamera, instant, Rect, Screen, tween, type Animation, type Motion, type Rectangle, type Shading } from "proscenium";
import { roomCamera } from "../meta/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas, type View } from "./Canvas.js";
import { config } from "./config.js";
import { switchCrest, switchKind, switchShading, workspaceKind } from "./shaders.js";
import { effectSpeed, shaderError } from "./effects.js";
import { useSession } from "./session.js";
import { bezierAt, easeOut, flightAt, flightEase, flightMotion, flightSeconds, turnMotion, turnRate, useLook, type Look } from "./style.js";

/** How the screen gets from one workspace to another: config.ts's `workspaceMotion`, unless the environment says. */
export type WorkspaceMotion = "slide" | "fade" | "none";

/** The values already warned of: the motion is read on every change. */
const motionWarned = new Set<string>();

export function workspaceMotion(): WorkspaceMotion {
  const motion = process.env.OMARCHY_WORKSPACE_MOTION ?? config.workspaceMotion;
  if (motion === "slide" || motion === "fade" || motion === "none") return motion;
  if (!motionWarned.has(motion)) {
    motionWarned.add(motion);
    console.error(`[omarchy] workspaceMotion: "${motion}" is none of slide, fade, none; using slide`);
  }
  return "slide";
}

/** Seconds of the crossfade of a fade, at speed 1; and of the one under an effect, which hides most of it. */
const fadeSeconds = 0.2;
const underEffectSeconds = 0.16;
/** The crossfade's curve: in and out evenly, so under an effect its middle sits at the effect's height. */
const blendCurve: [number, number, number, number] = [0.42, 0, 0.58, 1];
/**
 * How long after its end, by this clock, a motion is taken to be over: the compositor starts it at the
 * frame after it hears of it, so it ends that much later. What is in sight for it stays a little longer.
 */
const slack = 120;
/** How long a workspace's windows take to fade out of sight as the screen goes out to the canvas, at speed 1 (canvasFades). */
const canvasFade = 400;

/** How the workspaces and the canvas's windows come and go as the screen goes out to the canvas and back. */
export interface CanvasFades {
  /** A workspace's windows and its wallpaper coming back into sight: the windows first, so the wallpaper never shows bare. */
  windowsIn: Motion;
  wallpaperIn: Motion;
  /** And going out of sight: the wallpaper first, the windows after it, with the camera. */
  wallpaperOut: Motion;
  windowsOut: Motion;
  /** The canvas's windows rising as it comes on screen, and sinking as it goes. */
  canvasIn: Motion;
  canvasOut: Motion;
}

/** In and out evenly: a fade that starts with the camera, gently, rather than dropping in its first frame. */
const evenly: [number, number, number, number] = [0.4, 0, 0.6, 1];
const fadesOf = new WeakMap<Look, Map<number, CanvasFades>>();

/** The fades to and from the canvas, at the effects' speed, as the camera flies (config.ts's `effectSpeed`); with motion off, none. */
export function canvasFades(look: Look): CanvasFades {
  const speed = effectSpeed(config);
  const known = fadesOf.get(look) ?? new Map<number, CanvasFades>();
  fadesOf.set(look, known);
  let fades = known.get(speed);
  if (!fades) {
    const fade = (seconds: number, curve: [number, number, number, number]) => (look.reduced ? instant : tween(seconds / speed, curve));
    fades = {
      windowsIn: fade(0.18, easeOut),
      wallpaperIn: fade(0.4, evenly),
      wallpaperOut: fade(0.22, evenly),
      windowsOut: fade(canvasFade / 1000, evenly),
      canvasIn: fade(0.36, easeOut),
      canvasOut: fade(0.2, evenly),
    };
    known.set(speed, fades);
  }
  return fades;
}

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
  /** Where in it the picture is best hidden (SwitchKind's `swap`). */
  swap: number;
  startedAt: number;
  /** Which play it is: a new one plays anew. */
  count: number;
}

/** A workspace that went, drawn over the one on screen, where that one lies, while it fades out. */
export interface Going {
  room: number;
  /** The workspace it is drawn over. */
  over: number;
  /** Its fade, from where it is: its `going` shader's `gone` to 1. */
  animation: Animation;
}

/** A workspace still fading out of sight that keeps its place on screen, by DX and DY, while the workspaces are moved. */
export interface Held {
  room: number;
  dx: number;
  dy: number;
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
  /** A workspace going out of sight with the canvas that stays where it is seen while the others move. */
  held: Held | null;
  /** Whether the workspaces come and go with the canvas: they then fade as the camera moves. */
  fading: boolean;
  play: Play | null;
}

/** How fast the camera goes: across and down in world units a second, and its zoom's logarithm a second. */
export interface Velocity {
  x: number;
  y: number;
  zoom: number;
}

const still: Velocity = { x: 0, y: 0, zoom: 0 };

/**
 * The camera's flight, as it was asked for: from FROM to TO, from STARTEDAT, over SECONDS. From rest it is
 * the eased flight; one that takes over from a flight under way is a turn, a critically damped spring on each
 * axis that starts at the speed the camera has, so a change of course bends the way instead of making a kink.
 */
interface Flight {
  from: View;
  to: View;
  startedAt: number;
  /** For a turn, until it is within half a pixel. */
  seconds: number;
  turn: { rate: number; velocity: Velocity } | null;
}

/** Where FLIGHT has the camera at NOW, and how fast it goes there (or, without SPEED, still: it costs two more samples). */
function along(flight: Flight, now: number, speed = true): { view: View; velocity: Velocity } {
  const { from, to, turn } = flight;
  const time = Math.max(now - flight.startedAt, 0) / 1000;
  const [low, high] = [Math.log(from.zoom), Math.log(to.zoom)];
  if (turn) {
    // As the compositor runs a critically damped spring: from where the turn began, at the speed it had.
    const { rate, velocity } = turn;
    const decay = Math.exp(-rate * time);
    const axis = (start: number, end: number, speed: number) => {
      const slope = speed + rate * (start - end);
      return { at: end + decay * (start - end + slope * time), speed: decay * (speed - rate * slope * time) };
    };
    const [x, y, zoom] = [axis(from.x, to.x, velocity.x), axis(from.y, to.y, velocity.y), axis(low, high, velocity.zoom)];
    return { view: { x: x.at, y: y.at, zoom: Math.exp(zoom.at) }, velocity: { x: x.speed, y: y.speed, zoom: zoom.speed } };
  }
  const progress = Math.min(time / flight.seconds, 1);
  const at = (p: number) => {
    const eased = flightEase(p);
    return { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, zoom: low + (high - low) * eased };
  };
  const here = at(progress);
  const view = { x: here.x, y: here.y, zoom: Math.exp(here.zoom) };
  if (progress >= 1 || !speed) return { view, velocity: still };
  const step = 1 / 240;
  const [a, b] = [at(Math.max(progress - step, 0)), at(Math.min(progress + step, 1))];
  const span = (Math.min(progress + step, 1) - Math.max(progress - step, 0)) * flight.seconds;
  return { view, velocity: { x: (b.x - a.x) / span, y: (b.y - a.y) / span, zoom: (b.zoom - a.zoom) / span } };
}

/** How long a turn from FROM to TO, starting at VELOCITY and closing in at RATE, takes to be within half a pixel. */
function turnSeconds(from: View, to: View, rate: number, velocity: Velocity): number {
  const flight: Flight = { from, to, startedAt: 0, seconds: Infinity, turn: { rate, velocity } };
  for (let time = 0; time < 2.5; time += 1 / 120) {
    const { view, velocity: speed } = along(flight, time * 1000);
    const near = Math.abs(view.x - to.x) < 0.5 && Math.abs(view.y - to.y) < 0.5 && Math.abs(Math.log(view.zoom / to.zoom)) < 2e-4;
    if (near && Math.abs(speed.x) < 0.5 * rate && Math.abs(speed.y) < 0.5 * rate && Math.abs(speed.zoom) < 2e-4 * rate) return time;
  }
  return 2.5;
}

/** The box of the world on screen anywhere along FLIGHT, for a screen of SIZE. */
function sweepOf(flight: Flight, size: { width: number; height: number }): Rectangle {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index <= 48; index++) {
    const { x, y, zoom } = along(flight, flight.startedAt + (index / 48) * flight.seconds * 1000, false).view;
    const [half, tall] = [size.width / 2 / zoom, size.height / 2 / zoom];
    left = Math.min(left, x - half);
    right = Math.max(right, x + half);
    top = Math.min(top, y - tall);
    bottom = Math.max(bottom, y + tall);
  }
  // The compositor's camera runs a frame or so behind this clock, and a turn starts where it is: a margin
  // keeps what it shows then drawn.
  const [marginX, marginY] = [size.width / 10, size.height / 10];
  return { x: left - marginX, y: top - marginY, width: right - left + 2 * marginX, height: bottom - top + 2 * marginY };
}

function union(a: Rectangle | null, b: Rectangle): Rectangle {
  if (!a) return b;
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/**
 * A crossfade: the pictures left, drawn over the one on screen, lowest first, with how much of the whole
 * picture each was as it started. They go out together, as the one picture they made, so the screen is
 * at every moment a blend of the workspaces in it, never darker or lighter than one, however many there are.
 */
interface Blend {
  layers: { room: number; weight: number }[];
  /** The workspace they are drawn over: the one the picture changed to. */
  over: number;
  startedAt: number;
  seconds: number;
  count: number;
}

/** How much of the whole picture each of BLEND's layers is at NOW. */
function weightsAt(blend: Blend | null, now: number): { room: number; weight: number }[] {
  if (!blend) return [];
  const left = 1 - bezierAt(blendCurve, Math.min(Math.max((now - blend.startedAt) / 1000 / blend.seconds, 0), 1));
  return blend.layers.map(({ room, weight }) => ({ room, weight: weight * left }));
}

/**
 * How far gone layer INDEX of LAYERS is AT of the way through their fade: drawn over those below it, it is
 * given just what makes its share of the picture its weight, whatever lies over it.
 */
function goneOf(layers: readonly { weight: number }[], index: number, at: number): number {
  const left = 1 - bezierAt(blendCurve, at);
  const above = layers.slice(index + 1).reduce((sum, layer) => sum + layer.weight, 0) * left;
  const share = layers[index]!.weight * left;
  return above >= 1 - 1e-6 ? 1 : 1 - Math.min(share / (1 - above), 1);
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
  blend: Blend | null;
  /** The workspace left for the canvas, and how far the workspaces are drawn from their places, as last seen. */
  leftFor: number | null;
  offset: { x: number; y: number };
  held: Held | null;
  heldUntil: number;
  play: Play | null;
  count: number;
}

/** The desk's changes, for the canvas to ask where the camera is. There is one desk. */
let charge: { kept: Kept; output: string | undefined } | null = null;

/**
 * Where the camera is now, how fast it goes, and whether a change still flies it: read from the flight it
 * was sent on, since the compositor tells only where a camera is headed. Null with no camera yet.
 */
/** How long until every change on screen has played out, in milliseconds: no workspace in sight should go before then. */
export function unsettledFor(): number {
  if (!charge) return 0;
  const { kept } = charge;
  const blendEnd = kept.blend ? kept.blend.startedAt + kept.blend.seconds * 1000 : 0;
  return Math.max(0, kept.transitionUntil, kept.sweepUntil, kept.fadingUntil, blendEnd, kept.swap?.at ?? 0) - performance.now();
}

/**
 * The motion the camera flies on, while a slide under way flies it, and until when: what rides along with it, as a
 * window sent to the workspace it goes to, moves on it, so on the screen it goes straight from where it was to its
 * new place. Null at rest, and where the picture changes in place.
 */
export function cameraRide(): { motion: Motion; until: number } | null {
  if (!charge) return null;
  const { flight, transition, transitionUntil } = charge.kept;
  const now = performance.now();
  return flight && now < flight.startedAt + flight.seconds * 1000 ? { motion: transition, until: transitionUntil } : null;
}

export function cameraNow(): { view: View; velocity: Velocity; flying: boolean } | null {
  if (!charge) return null;
  const now = performance.now();
  const { flight } = charge.kept;
  if (flight && now < flight.startedAt + flight.seconds * 1000) return { ...along(flight, now), flying: true };
  const camera = charge.output ? getCamera(charge.output) : undefined;
  return camera ? { view: { x: camera.x, y: camera.y, zoom: camera.zoom }, velocity: still, flying: false } : null;
}

/**
 * Where a camera HERE with VELOCITY comes to rest when the next change sends it there: so far on that a turn
 * to it glides there and settles, with no coming back.
 */
export function restingPlace(here: View, velocity: Velocity): View {
  const rate = turnRate(flightSeconds(1, effectSpeed(config)));
  return { x: here.x + velocity.x / rate, y: here.y + velocity.y / rate, zoom: here.zoom };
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
    blend: null,
    leftFor: null,
    offset,
    held: null,
    heldUntil: 0,
    play: null,
    count: 0,
  }).current;
  charge = { kept, output: output?.name };

  /** Where the camera is now and how fast it goes: along its flight, or at rest where it was last sent. */
  function cameraHere(): { view: View; velocity: Velocity } | null {
    if (kept.flight && now < kept.flight.startedAt + kept.flight.seconds * 1000) return along(kept.flight, now);
    const camera = output ? getCamera(output.name) : undefined;
    return camera ? { view: { x: camera.x, y: camera.y, zoom: camera.zoom }, velocity: still } : null;
  }

  /** Sends the camera to TO from where it is: from rest on the eased flight, under way on a turn from the speed it has. */
  function fly(to: View) {
    const here = cameraHere();
    const from = here?.view ?? to;
    const screens = Math.hypot((to.x - from.x) / size.width, (to.y - from.y) / size.height) + Math.abs(Math.log2(to.zoom / from.zoom));
    // With motion off (config.reducedMotion) it is there at once.
    const seconds = look.reduced ? 0 : flightSeconds(screens, speed);
    const velocity = here?.velocity ?? still;
    // Slower than this, a few pixels a frame, it may as well leave from rest.
    const moving = Math.hypot(velocity.x / size.width, velocity.y / size.height) + Math.abs(velocity.zoom) > 0.05;
    if (seconds === 0) {
      kept.flight = null;
      kept.transition = instant;
    } else if (moving) {
      const rate = turnRate(seconds);
      kept.flight = { from, to, startedAt: now, seconds: turnSeconds(from, to, rate, velocity), turn: { rate, velocity } };
      kept.transition = turnMotion(rate);
    } else {
      kept.flight = { from, to, startedAt: now, seconds, turn: null };
      kept.transition = flightMotion(seconds);
    }
    kept.transitionUntil = now + (kept.flight?.seconds ?? 0) * 1000 + slack;
  }

  if (kept.last !== activeRoom) {
    const from = kept.last;
    kept.last = activeRoom;
    const crossing = canvasRoom !== null && (from === canvasRoom || activeRoom === canvasRoom);
    if (activeRoom !== null && activeRoom === canvasRoom) {
      kept.canvasView = canvas.entering();
      kept.leftFor = from;
    }
    if (from !== null && activeRoom !== null && canvasRoom !== null) {
      // The effect, over the change; with motion off, none.
      const workspace = workspaceKind(process.env.OMARCHY_WORKSPACE_EFFECT ?? config.workspaceEffect);
      const effect = look.reduced ? null : crossing ? switchKind(process.env.OMARCHY_CANVAS_EFFECT ?? config.canvasEffect) : workspace;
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
          swap: effect.swap ?? switchCrest,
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
        if (crossing || kept.fadingUntil > now) kept.fadingUntil = Math.max(kept.fadingUntil, kept.transitionUntil, now + canvasFade / speed + slack);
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
          // Under an effect, where it hides most, in a fade centred there.
          const seconds = Math.max(fade, underEffectSeconds / speed);
          const crest = play.startedAt + Math.max(play.swap - play.from, 0) * play.seconds * 1000;
          kept.swap = { room: activeRoom, at: Math.max(now, crest - (seconds * 1000) / 2), seconds };
        } else kept.swap = { room: activeRoom, at: now, seconds: fade };
      }
    } else {
      // The first workspace coming on screen as the shell starts.
      kept.shown = activeRoom;
      kept.swap = null;
    }
  }

  // The workspaces moved under the camera (going into one from the canvas): one still fading out with the canvas
  // stays where it is seen.
  if (kept.offset.x !== offset.x || kept.offset.y !== offset.y) {
    const room = kept.leftFor;
    if (room !== null && room !== kept.shown && now < kept.fadingUntil) {
      const was = kept.held?.room === room ? kept.held : { room, dx: 0, dy: 0 };
      kept.held = { room, dx: was.dx + kept.offset.x - offset.x, dy: was.dy + kept.offset.y - offset.y };
      kept.heldUntil = Math.max(kept.fadingUntil, now + canvasFade / speed + slack);
    }
    kept.offset = offset;
  }
  if (kept.held && (now >= kept.heldUntil || kept.held.room === kept.shown)) kept.held = null;

  // The picture changes: the camera jumps to the new workspace, and what was on screen is drawn over it there,
  // fading out as the one picture it was.
  if (kept.swap && now >= kept.swap.at) {
    const { room, seconds } = kept.swap;
    const left = kept.shown;
    kept.swap = null;
    const before = weightsAt(kept.blend, now);
    const layers = [{ room: left ?? room, weight: 1 - before.reduce((sum, layer) => sum + layer.weight, 0) }, ...before].filter(
      (layer) => layer.room !== room && layer.weight > 1e-3,
    );
    kept.blend = seconds > 0 && layers.length > 0 ? { layers, over: room, startedAt: now, seconds, count: ++kept.count } : null;
    kept.shown = room;
    kept.flight = null;
    kept.transition = instant;
    kept.transitionUntil = now + 200;
  }
  const blendEnd = kept.blend ? kept.blend.startedAt + kept.blend.seconds * 1000 + slack : 0;
  if (kept.blend && now >= blendEnd) kept.blend = null;
  if (now >= kept.transitionUntil) kept.transition = plain;
  if (first.current && kept.transitionUntil === Infinity) kept.transitionUntil = now + 500;
  first.current = false;

  // Rendered again at the next moment anything here changes.
  const next = Math.min(
    ...[kept.swap?.at ?? 0, blendEnd, kept.transitionUntil, kept.sweepUntil, kept.fadingUntil, kept.held ? kept.heldUntil : 0].filter((at) => at > now),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(tick, Math.max(next - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  });

  const blend = kept.blend;
  const going = useMemo(
    () =>
      blend
        ? blend.layers.map(({ room }, index, layers) => ({
            room,
            over: blend.over,
            animation: { shaders: { going: { gone: (at: number) => goneOf(layers, index, at) } }, duration: blend.seconds, ease: "linear", key: blend.count } satisfies Animation,
          }))
        : [],
    [blend],
  );
  const value: Change = {
    shown: kept.shown,
    camera: kept.shown !== null ? viewOf(kept.shown, kept) : null,
    transition: kept.transition,
    sweep: kept.sweepUntil > now ? kept.sweep : null,
    going,
    held: kept.held,
    fading: kept.fadingUntil > now,
    play: kept.play,
  };
  return <ChangeContext.Provider value={value}>{children}</ChangeContext.Provider>;
}

/** Where a play that is AT of the way through is taken up again, so the change that interrupts it starts as strong as it left off. */
function takenUp(at: number): number {
  if (at >= 1) return 0;
  return at < switchCrest ? at : (switchCrest * (1 - at)) / (1 - switchCrest);
}

export function SwitchEffects() {
  const { focusOutput } = useMeta();
  const look = useLook();
  const { notify } = useSession();
  const { play } = useChange();
  // Read as this renders, so a saved config.ts is followed at once.
  const workspace = workspaceKind(process.env.OMARCHY_WORKSPACE_EFFECT ?? config.workspaceEffect);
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
