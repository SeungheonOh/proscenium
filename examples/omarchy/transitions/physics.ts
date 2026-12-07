import type { Motion, Rectangle } from "proscenium";
import type { View } from "../Canvas.js";
import { bezierAt, flightEase } from "../style.js";

export interface Velocity {
  x: number;
  y: number;
  zoom: number;
}

export const still: Velocity = { x: 0, y: 0, zoom: 0 };

export interface Flight {
  from: View;
  to: View;
  startedAt: number;
  seconds: number;
  turn: { rate: number; velocity: Velocity } | null;
}

export interface Blend {
  layers: { room: number; weight: number }[];
  over: number;
  startedAt: number;
  seconds: number;
  count: number;
}

/** Symmetric ease-in-out curve for crossfades and background transitions. */
export const blendCurve: [number, number, number, number] = [0.42, 0, 0.58, 1];

export function along(flight: Flight, now: number, speed = true): { view: View; velocity: Velocity } {
  const { from, to, turn } = flight;
  const time = Math.max(now - flight.startedAt, 0) / 1000;
  const [low, high] = [Math.log(from.zoom), Math.log(to.zoom)];
  if (turn) {
    const { rate, velocity } = turn;
    const decay = Math.exp(-rate * time);
    const axis = (start: number, end: number, axisSpeed: number) => {
      const slope = axisSpeed + rate * (start - end);
      return { at: end + decay * (start - end + slope * time), speed: decay * (axisSpeed - rate * slope * time) };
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

export function turnSeconds(from: View, to: View, rate: number, velocity: Velocity): number {
  const flight: Flight = { from, to, startedAt: 0, seconds: Infinity, turn: { rate, velocity } };
  for (let time = 0; time < 2.5; time += 1 / 120) {
    const { view, velocity: speed } = along(flight, time * 1000);
    const near = Math.abs(view.x - to.x) < 0.5 && Math.abs(view.y - to.y) < 0.5 && Math.abs(Math.log(view.zoom / to.zoom)) < 2e-4;
    if (near && Math.abs(speed.x) < 0.5 * rate && Math.abs(speed.y) < 0.5 * rate && Math.abs(speed.zoom) < 2e-4 * rate) return time;
  }
  return 2.5;
}

export function sweepOf(flight: Flight, size: { width: number; height: number }): Rectangle {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index <= 48; index++) {
    const { x, y, zoom } = along(flight, flight.startedAt + (index / 48) * flight.seconds * 1000, false).view;
    const [half, tall] = [size.width / 2 / zoom, size.height / 2 / zoom];
    left = Math.min(left, x - half);
    right = Math.max(right, x + half);
    top = Math.min(top, y - tall);
    bottom = Math.max(bottom, y + tall);
  }
  const [marginX, marginY] = [size.width / 10, size.height / 10];
  return { x: left - marginX, y: top - marginY, width: right - left + 2 * marginX, height: bottom - top + 2 * marginY };
}

export function unionRect(a: Rectangle | null, b: Rectangle): Rectangle {
  if (!a) return b;
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

export function weightsAt(blend: Blend | null, now: number): { room: number; weight: number }[] {
  if (!blend) return [];
  const left = 1 - bezierAt(blendCurve, Math.min(Math.max((now - blend.startedAt) / 1000 / blend.seconds, 0), 1));
  return blend.layers.map(({ room, weight }) => ({ room, weight: weight * left }));
}

export function goneOf(layers: readonly { weight: number }[], index: number, at: number): number {
  const left = 1 - bezierAt(blendCurve, at);
  const above = layers.slice(index + 1).reduce((sum, layer) => sum + layer.weight, 0) * left;
  const share = layers[index]!.weight * left;
  return above >= 1 - 1e-6 ? 1 : 1 - Math.min(share / (1 - above), 1);
}

export function leavingFadeFromMotion(motion: Motion): Motion {
  return motion.type === "tween" && motion.duration > 0 ? motion : motion;
}
