import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  focus,
  instant,
  Rect,
  scale,
  tween,
  Window,
  type Animation,
  type Motion,
  type Rectangle,
  type StageDragEvent,
  type StageResizeEvent,
} from "proscenium";
import type { Direction } from "../../lib/geometry.js";
import { config } from "../config.js";
import { chosenEffects, effectSpeed, shaderError, windowEffects } from "../effects.js";
import { OwnSize } from "../Canvas.js";
import type { useSession } from "../session.js";
import { alpha, useLook } from "../style.js";
import { canvasFades, workspaceMotion } from "../Transitions.js";
import { Beside } from "./Beside.js";

/** How long a window takes to go down into the dock, minimized. */
export const minimizeTime = 0.303;
/** Its fade on the way down into the dock. */
export const minimizeFade = tween(minimizeTime, [0.5, 0, 0.9, 0.55]);
/** Its trajectory into the dock. */
export const minimizeWay = tween(minimizeTime, [0.32, 0, 0.24, 1]);
/** Fade duration returning from the dock. */
export const restoreFade = tween(minimizeTime * 0.6, [0.23, 1, 0.32, 1]);
/** How long a tucked dock stays out for a minimize/restore animation. */
export const dockPeek = minimizeTime * 1000 + 650;
/** Windows coming back out of the dock until they arrive. */
export const fromDock = new Set<number>();

const liftedSize = 640;
const liftedAlpha = 0.92;
const pickUpMotion = tween(0.14, [0.23, 1, 0.32, 1]);
export const dropHold = 24;

export function bump([dx, dy]: Direction, key: number): Animation {
  const path = (distance: number) => [0, distance * 4, distance * -1, 0];
  return { ...(dx ? { x: path(dx) } : { y: path(dy) }), composite: "add", duration: 0.28, ease: "ease-out", key };
}

export const notifyShader: { current: ReturnType<typeof useSession>["notify"] } = { current: () => undefined };
export const pointer = { x: 0, y: 0 };
export const stripViews = new Map<number, { view: number; total: number; span: number }>();

let movedAt = 0;
export function markMovedNow(): void {
  movedAt = performance.now();
}

let pointerHeld = false;
export function setPointerHeld(held: boolean): void {
  pointerHeld = held;
}

let lifting: (() => void) | null = null;
export function setLifting(fn: (() => void) | null): void {
  lifting = fn;
}
export function liftingWindow(): boolean {
  return lifting !== null;
}
export function putDownLift(): void {
  lifting?.();
}

/** Suppresses focus-follows-mouse briefly when an overlay disappears under a stationary pointer. */
export function restPointer(): void {
  movedAt = performance.now();
}

export function inset(box: Rectangle, by: number): Rectangle {
  return { x: box.x + by, y: box.y + by, width: Math.max(1, box.width - 2 * by), height: Math.max(1, box.height - 2 * by) };
}

export function windowShadow(look: ReturnType<typeof useLook>, height: "flat" | "floating" | "lifted") {
  const card = look.elevation.card;
  const flat = { color: alpha(look.color.shadow, 0), blur: 0, y: 0 };
  if (height === "flat") return flat;
  if (height === "floating") return card ?? flat;
  return card ? { color: card.color, blur: (card.blur ?? 0) + 12, y: (card.y ?? 0) + 6 } : { color: look.color.shadow, blur: 36, y: 12 };
}

function growthHold(motion: Motion): number {
  return (("duration" in motion && typeof motion.duration === "number" ? motion.duration : 0.5) + 0.1) * 1000;
}

const sightHold = 120;

function underFade(motion: Motion): Motion {
  return tween(0.08, "linear", { delay: motion.type === "tween" ? motion.duration : 0.3 });
}

function openingGround(settled: number): Animation {
  const played = Math.max(settled - 0.4, 0.1);
  const duration = played + 0.28;
  return { opacity: [1, 1, 0], offsets: [0, played / duration, 1], duration, ease: "linear" };
}

function withOpacity(animation: Animation, by: number): Animation {
  const opacity = animation.opacity;
  return by === 1 || !Array.isArray(opacity) ? animation : { ...animation, opacity: opacity.map((value: number) => value * by) };
}

export interface TileProps {
  id: number;
  from: Rectangle | null;
  phone: boolean;
  box: Rectangle;
  floating: boolean;
  outer?: boolean;
  fullscreen: boolean;
  focused: boolean;
  hidden: boolean;
  shown: boolean;
  fading: boolean;
  live: boolean;
  entered: boolean;
  nudge: ReturnType<typeof bump> | null;
  clientFullscreen: boolean;
  alpha: number;
  ownAlpha: boolean;
  radius: number | null;
  noBorder: boolean;
  scrollTouchpad: number | null;
  followMouse: boolean;
  minimizing?: boolean;
  fromDock?: boolean;
  ride: Motion | null;
  under?: boolean;
  carried?: boolean;
  tracking: boolean;
  lifted: { x: number; y: number } | null;
  settling: boolean;
  resizable: boolean | "request";
  resizeBorder: number;
  onDragStart: (event: StageDragEvent) => void;
  onDrag: (event: StageDragEvent) => void;
  onDrop: (event: StageDragEvent) => void;
  onResizeStart: (event: StageResizeEvent) => void;
  onResize: (event: StageResizeEvent) => void;
  onResizeEnd: (event: StageResizeEvent) => void;
  onFullscreen: (value: boolean) => void;
  onActivate: () => void;
  onOwnSize?: ((width: number, height: number) => void) | null;
}

export const GhostTile = memo(function GhostTile({ id, box }: { id: number; box: Rectangle }) {
  const look = useLook();
  const minWay = look.reduced ? instant : minimizeWay;
  const minFade = look.reduced ? instant : minimizeFade;
  const borderWidth = config.border;
  const inner = borderWidth > 0 ? inset(box, borderWidth) : box;
  return (
    <Window
      window={id}
      {...inner}
      radius={look.radius}
      tiled
      interactive={false}
      opacity={0}
      border={{ width: borderWidth, color: look.color.inactiveBorder }}
      blur={config.blur}
      transition={{ opacity: minFade, x: minWay, y: minWay, width: minWay, height: minWay }}
    />
  );
});

export const Tile = memo(function Tile(props: TileProps) {
  const { id, floating, fullscreen, focused, hidden, shown, entered, nudge } = props;
  const bleed = props.phone && !floating && entered;
  const look = useLook();
  const { color } = look;
  const borderWidth = fullscreen || bleed || props.noBorder ? 0 : config.border;
  const framed = (!floating || Boolean(props.outer)) && borderWidth > 0;
  const box = framed ? inset(props.box, borderWidth) : props.box;
  const from = props.from && framed ? inset(props.from, borderWidth) : props.from;

  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 500);
    return () => clearTimeout(timer);
  }, []);

  const seen = !hidden && shown && !props.carried;
  const [backed, setBacked] = useState(false);
  useEffect(() => {
    if (props.tracking && !floating) {
      setBacked(true);
      return;
    }
    const timer = setTimeout(() => setBacked(false), 400);
    return () => clearTimeout(timer);
  }, [props.tracking, floating]);

  const sight = useRef({ seen, at: -Infinity });
  if (sight.current.seen !== seen) sight.current = { seen, at: performance.now() };
  const sightChanged = performance.now() - sight.current.at < sightHold;

  const under = Boolean(props.under);
  const leftUnder = useRef(-Infinity);
  const wasUnderRef = useRef(under);
  if (wasUnderRef.current && !under) leftUnder.current = performance.now();
  wasUnderRef.current = under;
  const wasUnder = performance.now() - leftUnder.current < sightHold;

  const minWay = look.reduced ? instant : minimizeWay;
  const minFade = look.reduced ? instant : minimizeFade;
  const restFade = look.reduced ? instant : restoreFade;
  const pickUp = look.reduced ? instant : pickUpMotion;

  const growth = useRef<{ from: Rectangle; at: number; until: number; count: number } | null>(null);
  const lastBox = useRef<Rectangle | null>(null);
  const was = lastBox.current;
  const boxMotion = props.tracking ? instant : props.minimizing ? minWay : (props.ride ?? look.motion.window);
  if (!was) {
    lastBox.current = box;
    if (from && seen && !props.fromDock && (from.width !== box.width || from.height !== box.height)) {
      growth.current = { from, at: performance.now(), until: performance.now() + growthHold(boxMotion), count: 1 };
    }
  } else if (was.width !== box.width || was.height !== box.height) {
    lastBox.current = box;
    const still = !props.tracking && !props.lifted && !props.settling && !props.minimizing && !props.fromDock;
    growth.current =
      still && seen && !fresh
        ? {
            from: growth.current?.from ?? was,
            at: performance.now(),
            until: performance.now() + growthHold(boxMotion),
            count: (growth.current?.count ?? 0) + 1,
          }
        : null;
  } else lastBox.current = box;

  const [, setGrown] = useState(0);
  useEffect(() => {
    if (!growth.current) return;
    const timer = setTimeout(() => {
      growth.current = null;
      setGrown((count) => count + 1);
    }, growth.current.until - performance.now());
    return () => clearTimeout(timer);
  }, [growth.current?.count]);

  const chosen = chosenEffects(config);
  const speed = effectSpeed(config);
  const fx = useMemo(
    () => windowEffects(look, chosen.open, chosen.close, config.border, 0.02, speed),
    [look, chosen.open, chosen.close, config.border, speed],
  );

  const [settling, setSettling] = useState(fx.settle !== null && !props.from);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), fx.settled * 1000);
    return () => clearTimeout(timer);
  }, []);

  const [opened] = useState(() => (settling && seen ? openingGround(fx.settled) : null));
  return (
    <>
      {opened && settling && (
        <Rect
          {...box}
          radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
          fill={alpha(look.color.background, props.ownAlpha ? config.terminalOpacity : 1)}
          opacity={0}
          initial={{ opacity: props.alpha }}
          animate={withOpacity(opened, props.alpha)}
          interactive={false}
          transition={{ default: look.motion.window, opacity: instant, fill: look.motion.theme }}
        />
      )}
      <Window
        window={id}
        {...box}
        radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
        tiled={!floating}
        frameFit={props.tracking || backed ? "anchor" : "auto"}
        fullscreen={(fullscreen || props.clientFullscreen) && !props.ownAlpha}
        movable={!fullscreen}
        resizable={props.resizable}
        resizeBorder={props.resizeBorder > 0 ? props.resizeBorder : undefined}
        scrollTouchpad={props.scrollTouchpad ?? undefined}
        interactive={props.live}
        opacity={hidden || !shown || props.minimizing || props.carried || under ? 0 : props.lifted ? props.alpha * liftedAlpha : props.alpha}
        border={{ width: borderWidth, color: focused ? color.activeBorder : color.inactiveBorder }}
        transform={[scale(props.lifted ? Math.min(0.95, liftedSize / Math.max(box.width, box.height)) : 1)]}
        originX={props.lifted?.x ?? 0.5}
        originY={props.lifted?.y ?? 0.5}
        shadow={windowShadow(look, props.lifted ? "lifted" : floating && !fullscreen && seen ? "floating" : "flat")}
        blur={config.blur}
        initial={from ? { ...from, opacity: props.fromDock || props.carried ? 0 : props.alpha, transform: scale(1) } : { ...box, ...fx.initial }}
        shaders={fx.shaders}
        exit={fx.exit}
        transition={{
          default: look.motion.window,
          shadow: sightChanged ? instant : look.motion.window,
          opacity: props.minimizing
            ? minFade
            : props.fromDock
              ? restFade
              : !props.fading && sightChanged
                ? instant
                : fresh
                  ? (fx.appear ?? look.motion.fade)
                  : props.fading
                    ? shown
                      ? canvasFades(look).windowsIn
                      : canvasFades(look).windowsOut
                    : sightChanged
                      ? instant
                      : fx.fadeOut === instant
                        ? look.motion.fade
                        : fx.fadeOut,
          border: sightChanged && workspaceMotion() === "none" ? instant : look.motion.border,
          ...(fresh ? fx.arrive : fx.depart),
          ...fx.transition,
          ...(settling && fx.settle ? { blur: fx.settle } : null),
          ...(props.lifted ? { transform: pickUp, opacity: pickUp, shadow: pickUp } : null),
          ...(under ? { opacity: look.reduced ? instant : underFade(look.motion.window) } : wasUnder ? { opacity: instant } : null),
          ...(props.settling && !props.lifted ? { opacity: look.motion.fade } : null),
          ...(props.minimizing ? { x: minWay, y: minWay, width: minWay, height: minWay } : null),
          ...(props.ride ? { x: props.ride, y: props.ride, width: props.ride, height: props.ride } : null),
          ...(props.tracking ? { x: instant, y: instant, width: instant, height: instant } : null),
        }}
        animate={nudge}
        onError={({ message }) => notifyShader.current({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
        onPointerEnter={({ worldX, worldY, warped }) => {
          pointer.x = worldX;
          pointer.y = worldY;
          if (entered && !focused && !warped && !pointerHeld && props.followMouse && performance.now() - movedAt > 450) focus(id);
        }}
        onPointerMove={({ worldX, worldY }) => {
          const moved = worldX !== pointer.x || worldY !== pointer.y;
          pointer.x = worldX;
          pointer.y = worldY;
          if (moved && entered && !focused && !pointerHeld && props.followMouse) focus(id);
        }}
        onDragStart={props.onDragStart}
        onDrag={props.onDrag}
        onDragEnd={props.onDrop}
        onResizeStart={props.onResizeStart}
        onResize={props.onResize}
        onResizeEnd={props.onResizeEnd}
        onFullscreenRequest={({ value }) => props.onFullscreen(Boolean(value))}
        onActivateRequest={props.onActivate}
      />
      {props.onOwnSize && <OwnSize id={id} box={box} onSize={props.onOwnSize} />}
      {(growth.current || backed) && (
        <Beside
          id={id}
          box={box}
          from={growth.current?.from ?? box}
          motion={boxMotion}
          since={growth.current?.at ?? null}
          radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
          alpha={props.alpha}
          ownAlpha={props.ownAlpha}
        />
      )}
    </>
  );
});
