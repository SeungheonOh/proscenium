import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  focus,
  Group,
  instant,
  Mirror,
  Rect,
  Screen,
  Shortcut,
  translate,
  tween,
  useFeature,
  type Animation,
  type Motion,
  type Rectangle,
  type StageDragEvent,
  type StageResizeEvent,
} from "proscenium";
import type { Edge } from "../../hypr/dwindle.js";
import type { HyprAction, HyprState } from "../../hypr/state.js";
import { tileWorkspace, workspaceWindows } from "../../hypr/tiling.js";
import { boxAt } from "../../lib/geometry.js";
import { moved } from "../../meta/geometry.js";
import { useMeta } from "../../meta/MetaProvider.js";
import { minimizedRoom } from "../../meta/state.js";
import { hyprWorkspace, reduceWorld, type World, type WorldAction } from "../../meta/worlds.js";
import { workspaceFocus } from "../../niri/model.js";
import type { NiriAction } from "../../niri/state.js";
import { useCanvas } from "../Canvas.js";
import { config } from "../config.js";
import { dockSlotOf, peekDock } from "../dockModel.js";
import { shownBoxes } from "../Grouping.js";
import { followView, fullscreenOf, layoutOf, scrollLayout, stripOf } from "../layouts.js";
import { useLocked } from "../Lock.js";
import { Dividers, lineAt, linesOf, tileMinimum, type Line } from "../Resize.js";
import { resolveRules, windowAlpha } from "../rules.js";
import { currentSurface, SurfaceWatch, useSession, type Surface } from "../session.js";
import { workspaceGoing } from "../shaders.js";
import { alpha, useLook } from "../style.js";
import { cameraRide, canvasFades, workspaceMotion, type Going } from "../Transitions.js";
import { isTerminal } from "../terminal.js";
import {
  bump,
  dockPeek,
  dropHold,
  fromDock,
  inset,
  markMovedNow,
  minimizeTime,
  notifyShader,
  pointer,
  putDownLift,
  setLifting,
  setPointerHeld,
  stripViews,
  Tile,
} from "./Tile.js";
import { Wallpaper } from "./Wallpaper.js";

/** Where a minimized window goes down to in the dock. */
export function dockBox(window: number, box: Rectangle): Rectangle {
  const slot = dockSlotOf(window);
  const into = slot ?? { x: box.x + box.width * 0.2, y: box.y + box.height * 0.2, width: box.width * 0.6, height: box.height * 0.6 };
  const fit = Math.min(into.width / Math.max(1, box.width), into.height / Math.max(1, box.height));
  const width = Math.max(1, Math.round(box.width * fit));
  const height = Math.max(1, Math.round(box.height * fit));
  return { x: Math.round(into.x + (into.width - width) / 2), y: Math.round(into.y + (into.height - height) / 2), width, height };
}

/** Brings the dock out for a window going into it or coming back out of it. */
export function peekForMinimize(): void {
  peekDock(dockPeek);
}

function tile(state: HyprState, area: Rectangle, present: ReadonlySet<number>, focused: number | null): Map<number, Rectangle> {
  const boxes = new Map<number, Rectangle>();
  const windows = workspaceWindows(state, hyprWorkspace, present);
  const tiled = windows.filter((id) => !state.floating[id]);
  if (area.width < 720 && tiled.length > 0) {
    const outer = 0;
    const shown = Math.max(0, tiled.indexOf(focused ?? -1) === -1 ? tiled.length - 1 : tiled.indexOf(focused!));
    tiled.forEach((id, index) => {
      boxes.set(id, {
        x: area.x + outer + (index - shown) * area.width,
        y: area.y + outer,
        width: area.width - 2 * outer,
        height: area.height - 2 * outer,
      });
    });
  } else {
    const full = state.fullscreen;
    const laid =
      full !== null && present.has(full) && state.workspaces[full] === hyprWorkspace && !state.floating[full]
        ? state.order.filter((id) => id === full || windows.includes(id))
        : windows;
    for (const [id, box] of tileWorkspace(state, hyprWorkspace, laid, area, { gap: config.gapsIn * 2, outer: config.gapsOut })) boxes.set(id, box);
  }
  for (const id of windows) {
    const box = state.floating[id];
    if (box) boxes.set(id, box);
  }
  return boxes;
}

type Held =
  | { kind: "resize"; world: World }
  | { kind: "lift"; world: World; window: number; box: Rectangle; grab: { x: number; y: number }; drop: Drop | null };

interface Drop {
  at: number;
  first: boolean;
  box: Rectangle;
}

interface Gesture {
  base: World;
  structure: string;
  actions: WorldAction[];
  lines?: { line: Line; offset: number }[];
  edges?: { line: Line; edge: Edge; start: number }[];
  start?: Rectangle;
  floating?: { window: number; start: Rectangle; edges: number };
}

const stackRank = new Map<number, number>();
let stackTop = 0;
let stackBottom = 0;

/** Puts WINDOW under every other window it overlaps. */
export function lowerWindow(window: number) {
  stackRank.set(window, --stackBottom);
}

const shownInRoom = new Map<number, Rectangle>();

interface Carry {
  from: Rectangle;
  to: Rectangle;
  border: number;
  alpha: number;
  until: number;
  count: number;
  leaving?: boolean;
}

const carried = new Map<number, Carry>();
let carryCount = 0;
const carryTime = 340;

function leavingFade(motion: Motion): Motion {
  return motion.type === "tween" && motion.duration > 0 ? tween(motion.duration, [0.55, 0, 0.8, 0.2]) : motion;
}

/** Windows being carried over a change of workspace above the workspaces and under overlays. */
export function Carried() {
  const look = useLook();
  const [, tick] = useState(0);
  const now = performance.now();
  for (const [id, carry] of carried) if (carry.until <= now) carried.delete(id);
  const next = Math.min(...[...carried.values()].map((carry) => carry.until));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick((count) => count + 1), Math.max(next - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  });
  if (carried.size === 0) return null;
  return (
    <Screen>
      {[...carried].map(([id, carry]) => (
        <Mirror
          key={`carried:${id}:${carry.count}`}
          window={id}
          {...carry.to}
          radius={look.radius}
          border={{ width: carry.border, color: look.color.activeBorder }}
          blur={config.blur}
          opacity={carry.leaving ? 0 : carry.alpha}
          initial={{ ...carry.from, opacity: carry.alpha }}
          exit={{ opacity: 0, transition: instant }}
          transition={{ default: look.motion.window, ...(carry.leaving ? { opacity: leavingFade(look.motion.window) } : null) }}
        />
      ))}
    </Screen>
  );
}

let vacatedCount = 0;

function vacatedGround(motion: Motion): Animation {
  const duration = motion.type === "tween" ? motion.duration : 0.3;
  return { opacity: [1, 1, 0], offsets: [0, 0.4, 1], duration, ease: "linear" };
}

const linesSlot = -1;

function edgeOf(box: Rectangle, edge: Edge): number {
  return edge === "left" ? box.x : edge === "right" ? box.x + box.width : edge === "top" ? box.y : box.y + box.height;
}

const anyOpen = (surface: Surface | null) => surface !== null;

export interface RoomProps {
  room: number;
  shown: boolean;
  fading: boolean;
  live: boolean;
  going: (Going & { dx: number; dy: number }) | null;
  held: { dx: number; dy: number } | null;
}

export const Room = memo(function Room({ room, shown, fading, live, going, held }: RoomProps) {
  const meta = useMeta();
  const look = useLook();
  const session = useSession();
  notifyShader.current = session.notify;
  const { offset } = useCanvas();
  const { size, area, env, outputs, present, focused, bumped, keyRoom, windows: infos } = meta;
  const { rectOf, enteredRoom, worldOf, windowsOf, act, reveal } = meta;
  const [lifted, setLifted] = useState<number | null>(null);
  const dragStart = useRef({ x: 0, y: 0 });
  const grab = useRef({ x: 0, y: 0 });
  const view = useRef(0);
  const keptView = useRef<string | null>(null);
  const lastIndex = useRef(0);
  const locked = useLocked();
  const requests = useFeature("resize-border");
  const [drag, setDrag] = useState<Held | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [settling, setSettling] = useState<number | null>(null);
  const homing = useRef(false);

  const rect = rectOf(room);
  const origin = { x: rect.x + offset.x, y: rect.y + offset.y };
  const entered = outputs.some((output) => enteredRoom(output) === room);
  const saved = worldOf(room);
  const world = drag?.world ?? saved;
  const strip = stripOf(world);
  const members = windowsOf(room);
  const membersKey = members.join();
  const full = fullscreenOf(world);
  const fullscreen = full !== null && members.includes(full) ? full : null;

  const hyprBoxes = useMemo(
    () => (world.kind === "hypr" ? tile(world.state, area, present, focused) : null),
    [world, area, present, focused, config.gapsIn, config.gapsOut],
  );
  let scroll: ReturnType<typeof scrollLayout> | null = null;
  if (world.kind === "niri") {
    if (drag?.kind !== "resize") {
      const laid = scrollLayout(strip, area, env, 0);
      const key = strip?.columns.map((column) => column.tiles.map((tile) => tile.window).join("+")).join() ?? "";
      if (keptView.current === "held") keptView.current = key;
      view.current = followView(keptView.current === key ? { ...laid, total: Infinity } : laid, view.current);
      if (keptView.current !== key) keptView.current = null;
    }
    scroll = scrollLayout(strip, area, env, view.current);
    stripViews.set(room, { view: view.current, total: scroll.total, span: scroll.span });
  } else stripViews.delete(room);
  const boxes = new Map(scroll?.boxes ?? hyprBoxes ?? []);
  if (fullscreen !== null) boxes.set(fullscreen, { x: 0, y: 0, width: size.width, height: size.height });
  const floatsIn = (some: World, id: number) =>
    some.kind === "hypr" ? Boolean(some.state.floating[id]) : Boolean(stripOf(some)?.floating.some((each) => each.window === id));
  const liftedTile = drag?.kind === "lift" ? drag.window : null;
  if (liftedTile !== null && drag?.kind === "lift") boxes.set(liftedTile, drag.box);
  const isFloating = (id: number) => id !== liftedTile && floatsIn(world, id);

  const arrived = useRef(new Set<number>());
  const cameFrom = new Map<number, Rectangle>();
  const rides = useRef(new Map<number, { motion: Motion; until: number }>());
  const followed = meta.activeRoom === room;
  for (const id of members) {
    const was = shownBoxes.get(id);
    if (!was || arrived.current.has(id)) continue;
    const onScreen = shownInRoom.get(id);
    const there = boxes.get(id);
    if (workspaceMotion() !== "slide" && there && !fromDock.has(id) && (followed || workspaceMotion() === "none")) {
      cameFrom.set(id, there);
      rides.current.set(id, { motion: instant, until: performance.now() + 200 });
    } else if (workspaceMotion() !== "slide" && onScreen && !fromDock.has(id)) {
      cameFrom.set(id, onScreen);
    } else {
      cameFrom.set(id, { ...was, x: was.x - origin.x, y: was.y - origin.y });
      const ride = followed ? cameraRide() : null;
      if (ride) rides.current.set(id, ride);
    }
  }
  for (const [id, ride] of rides.current) if (ride.until <= performance.now() || !members.includes(id)) rides.current.delete(id);
  for (const [id, box] of boxes) {
    shownBoxes.set(id, { ...box, x: origin.x + box.x, y: origin.y + box.y });
    shownInRoom.set(id, box);
  }

  const ghosts = useRef(new Map<number, { box: Rectangle; until: number }>());
  const lastBoxes = useRef(new Map<number, Rectangle>());
  const lastMembers = useRef(members);
  const lastTiled = useRef(new Set<number>());
  const lastWorld = useRef(world);
  const now = performance.now();
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    if (box && !members.includes(id) && meta.state.roomOf[id] === minimizedRoom && !ghosts.current.has(id)) {
      ghosts.current.set(id, { box: dockBox(id, box), until: now + (look.reduced ? 0 : minimizeTime * 1000) });
    }
  }
  for (const [id, ghost] of ghosts.current) if (ghost.until <= now || members.includes(id)) ghosts.current.delete(id);

  const away = meta.activeRoom === room && shown && !fading;
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    const to = meta.state.roomOf[id];
    if (!away || !box || members.includes(id) || to === undefined || to === minimizedRoom || to === room || !present.has(id)) continue;
    if (workspaceMotion() === "none") continue;
    if (carried.has(id) || outputs.some((output) => enteredRoom(output) === to)) continue;
    const there = rectOf(to);
    const [dx, dy] = [Math.sign(there.x - rect.x), Math.sign(there.y - rect.y)];
    const framed = (!floatsIn(saved, id) || saved.kind === "niri") && config.border > 0 && id !== full;
    const from = box;
    const shifted = { ...from, x: from.x + dx * Math.round(size.width / 10), y: from.y + dy * Math.round(size.height / 10) };
    const info = infos.get(id);
    carried.set(id, {
      from: framed ? inset(from, config.border) : from,
      to: framed ? inset(shifted, config.border) : shifted,
      border: id === full ? 0 : config.border,
      alpha: info ? windowAlpha(info, meta.state.tags?.[id] ?? [], true) : 1,
      until: now + (look.reduced ? 0 : carryTime),
      count: ++carryCount,
      leaving: true,
    });
  }

  const vacated = useRef(new Map<number, { box: Rectangle; count: number; until: number; moved?: boolean }>());
  const vacatedFor = () => now + (vacatedGround(look.motion.window).duration ?? 0) * 1000 + 30;
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    if (!box || members.includes(id) || !present.has(id) || !shown || fading || floatsIn(saved, id) || id === full) continue;
    if (!members.some((other) => !floatsIn(saved, other))) continue;
    vacated.current.set(id, { box, count: ++vacatedCount, until: vacatedFor() });
  }
  const maxed = world.kind === "hypr" ? world.state.maximized : null;
  for (const id of members) {
    const was = lastBoxes.current.get(id);
    const box = boxes.get(id);
    if (!was || !box || !shown || fading || drag || area.width < 720 || id === settling || isFloating(id) || id === full || id === maxed) continue;
    const across = Math.max(0, Math.min(was.x + was.width, box.x + box.width) - Math.max(was.x, box.x));
    const down = Math.max(0, Math.min(was.y + was.height, box.y + box.height) - Math.max(was.y, box.y));
    if (across * down >= (was.width * was.height) / 2) continue;
    const tiled = lastTiled.current.has(id);
    if (tiled || floatsIn(lastWorld.current, id)) vacated.current.set(id, { box: tiled ? was : box, count: ++vacatedCount, until: vacatedFor(), moved: true });
  }
  for (const [id, place] of vacated.current) if ((members.includes(id) && !place.moved) || place.until <= now) vacated.current.delete(id);
  const [, setVacatedTick] = useState(0);
  const vacatedUntil = Math.min(...[...vacated.current.values()].map((place) => place.until));
  useEffect(() => {
    if (!Number.isFinite(vacatedUntil)) return;
    const timer = setTimeout(() => setVacatedTick((tick) => tick + 1), Math.max(vacatedUntil - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  }, [vacatedUntil]);
  lastMembers.current = members;
  lastBoxes.current = boxes;
  lastWorld.current = world;
  lastTiled.current = new Set([...boxes.keys()].filter((id) => !isFloating(id) && id !== full && id !== maxed && id !== liftedTile));
  const [, setGhostTick] = useState(0);
  const ghostKey = [...ghosts.current.keys()].join();
  useEffect(() => {
    if (ghostKey === "") return;
    const timer = setTimeout(() => setGhostTick((tick) => tick + 1), look.reduced ? 0 : minimizeTime * 1000 + 30);
    return () => clearTimeout(timer);
  }, [ghostKey, look.reduced]);

  const carriedHere = members.filter((id) => {
    const carry = carried.get(id);
    return carry !== undefined && !carry.leaving && carry.until > now;
  });
  const [, setHandedOver] = useState(0);
  const handOver = Math.min(...carriedHere.map((id) => carried.get(id)!.until));
  useEffect(() => {
    if (!Number.isFinite(handOver)) return;
    const timer = setTimeout(() => setHandedOver((count) => count + 1), Math.max(handOver - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  }, [handOver]);
  const boxesKey = [...boxes].map(([id, box]) => `${id}:${box.x}:${box.y}:${box.width}:${box.height}`).join();
  useEffect(() => {
    markMovedNow();
  }, [boxesKey]);

  const hyprAct = (action: HyprAction) => act(room, { kind: "hypr", action });
  const niriAct = (action: NiriAction) => act(room, { kind: "niri", action });

  const minimum = tileMinimum(infos);
  const structure = `${saved.kind}:${layoutOf(saved)}:${membersKey}`;
  const padOf = (id: number) => {
    if (world.kind !== "niri" || config.border <= 0 || id === fullscreen || !isFloating(id)) return 0;
    const info = infos.get(id);
    return info && resolveRules(info, meta.state.tags?.[id] ?? []).noBorder ? 0 : config.border;
  };
  const floatAction = (window: number, box: Rectangle): WorldAction => {
    if (saved.kind === "hypr") return { kind: "hypr", action: { type: "float", window, box } };
    const pad = padOf(window);
    return { kind: "niri", action: { type: "placeFloating", window, x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad } };
  };
  function preview(g: Gesture, actions: WorldAction[]) {
    g.actions = actions;
    const next = actions.reduce((each, action) => reduceWorld(each, action, env), g.base);
    setDrag((was) => (was?.kind === "lift" ? { ...was, world: next } : { kind: "resize", world: next }));
  }
  function begin(taken: Omit<Gesture, "base" | "structure" | "actions">) {
    gesture.current = { base: saved, structure, actions: [], ...taken };
    setPointerHeld(true);
    setDrag({ kind: "resize", world: saved });
  }
  function end(cancel = false) {
    const g = gesture.current;
    gesture.current = null;
    setPointerHeld(false);
    setLifting(null);
    if (g && !cancel) for (const action of g.actions) act(room, action);
    if (g && !cancel && g.lines && g.base.kind === "niri") keptView.current = "held";
    setDrag(null);
  }
  const along = (line: Line, x: number, y: number) => (line.axis === "x" ? x : y);
  const within = (line: Line, position: number) => Math.min(Math.max(position, line.min), line.max);
  function grabLines(taken: Line[], x: number, y: number) {
    begin({ lines: taken.map((line) => ({ line, offset: line.position - along(line, x, y) })) });
  }
  function moveLines(x: number, y: number) {
    const g = gesture.current;
    if (g?.lines) preview(g, g.lines.flatMap(({ line, offset }) => line.place(within(line, along(line, x, y) + offset))));
  }
  function resetLines(taken: Line[]) {
    for (const line of taken) for (const action of line.place(line.rest)) act(room, action);
  }
  function floatingBox({ window, start, edges }: NonNullable<Gesture["floating"]>, asked: Rectangle): Rectangle {
    const info = infos.get(window);
    const clamp = (value: number, least: number, most: number) => Math.round(Math.min(Math.max(value, least), most > 0 ? most : Infinity));
    const width = edges & 12 ? clamp(asked.width, Math.max(120, info?.minWidth ?? 0), info?.maxWidth ?? 0) : start.width;
    const height = edges & 3 ? clamp(asked.height, Math.max(80, info?.minHeight ?? 0), info?.maxHeight ?? 0) : start.height;
    return { x: edges & 4 ? start.x + start.width - width : start.x, y: edges & 1 ? start.y + start.height - height : start.y, width, height };
  }
  function resizeStart(id: number, event: StageResizeEvent) {
    const edges = event.edges ?? 0;
    const start = { x: event.x, y: event.y, width: event.width, height: event.height };
    if (isFloating(id)) {
      begin({ floating: { window: id, start, edges } });
      return;
    }
    const box = boxes.get(id);
    if (!box) return;
    const taken = linesOf(saved, area, present, minimum, scroll);
    const picked: NonNullable<Gesture["edges"]> = [];
    const pick = (edge: Edge, other: Edge) => {
      const line = lineAt(taken, box, edge) ?? lineAt(taken, box, other);
      if (line) picked.push({ line, edge, start: line.position });
    };
    if (edges & 4) pick("left", "right");
    else if (edges & 8) pick("right", "left");
    if (edges & 1) pick("top", "bottom");
    else if (edges & 2) pick("bottom", "top");
    begin({ edges: picked, start });
  }
  function resizeMove(event: StageResizeEvent) {
    const g = gesture.current;
    if (g?.floating) preview(g, [floatAction(g.floating.window, floatingBox(g.floating, event))]);
    else if (g?.edges && g.start) {
      const start = g.start;
      preview(g, g.edges.flatMap(({ line, edge, start: at }) => line.place(within(line, at + edgeOf(event, edge) - edgeOf(start, edge)))));
    }
  }
  function resizeEnd(event: StageResizeEvent) {
    resizeMove(event);
    end();
  }

  useEffect(() => {
    if (!gesture.current) return;
    if (gesture.current.structure !== structure) end(true);
    else if (!live || locked) end(drag?.kind === "lift");
  }, [structure, live, locked]);
  useEffect(
    () => () => {
      if (gesture.current) setPointerHeld(false);
    },
    [],
  );
  useEffect(() => {
    if (settling === null) return;
    const timer = setTimeout(() => setSettling(null), 700);
    return () => clearTimeout(timer);
  }, [settling]);

  const desired = strip ? workspaceFocus(strip) : null;
  useEffect(() => {
    if (keyRoom === room && desired !== null && desired !== focused) focus(desired);
  }, [desired]);
  useEffect(() => {
    if (strip && focused !== null && members.includes(focused) && focused !== desired) {
      niriAct({ type: "activate", window: focused });
    }
  }, [focused]);

  const [arriving, setArriving] = useState(0);
  useEffect(() => {
    const fresh = members.some((id) => !arrived.current.has(id));
    arrived.current = new Set(members);
    for (const id of members) fromDock.delete(id);
    if (!fresh) return;
    setArriving((count) => count + 1);
    const timer = setTimeout(() => setArriving((count) => count - 1), 520);
    return () => clearTimeout(timer);
  }, [membersKey]);

  const maximized = world.kind === "hypr" && world.state.maximized !== null && members.includes(world.state.maximized) ? world.state.maximized : null;
  const known = useRef(new Set(members));
  useEffect(() => {
    const fresh = members.filter((id) => !known.current.has(id) && infos.get(id)?.parent == null);
    known.current = new Set(members);
    if (world.kind === "hypr") {
      const tiled = fresh.find((id) => !world.state.floating[id]);
      if (tiled === undefined) return;
      if (fullscreen !== null) hyprAct({ type: "fullscreen", window: tiled });
      else if (maximized !== null) hyprAct({ type: "maximize", window: tiled });
      return;
    }
    if (fullscreen === null || !fresh.some((id) => id !== fullscreen)) return;
    niriAct({ type: "fullscreen", window: fullscreen, value: false });
  }, [membersKey]);
  useEffect(() => {
    if (world.kind !== "hypr" || focused === null || !members.includes(focused) || world.state.floating[focused]) return;
    if (fullscreen !== null && focused !== fullscreen) hyprAct({ type: "fullscreen", window: focused });
    else if (maximized !== null && focused !== maximized) hyprAct({ type: "maximize", window: focused });
  }, [focused]);

  const tiledOrder = world.kind === "hypr" ? workspaceWindows(world.state, hyprWorkspace, present) : [];
  const orderKey = tiledOrder.join();
  const lastFocused = useRef<number | null>(null);
  const wasEntered = useRef(entered);
  const coming = useRef(false);
  const keepFocus = (overlay: boolean) => {
    if (wasEntered.current !== entered) coming.current = entered;
    wasEntered.current = entered;
    if (!entered || overlay || world.kind !== "hypr") return;
    if (focused !== null) {
      const index = tiledOrder.indexOf(focused);
      if (index >= 0) lastIndex.current = index;
      lastFocused.current = focused;
      if (members.includes(focused)) coming.current = false;
      return;
    }
    if (coming.current) return;
    const open = tiledOrder.filter((id) => id !== lastFocused.current);
    const next = fullscreen !== lastFocused.current ? fullscreen : null;
    const chosen =
      next ??
      (tiledOrder[lastIndex.current] === lastFocused.current
        ? open[Math.min(lastIndex.current, open.length - 1)]
        : tiledOrder[Math.min(lastIndex.current, tiledOrder.length - 1)]);
    if (chosen !== undefined) focus(chosen);
  };
  useEffect(() => keepFocus(currentSurface() !== null), [focused, orderKey, entered]);

  const [raised, setRaised] = useState(focused);
  useEffect(() => {
    const timer = setTimeout(() => setRaised(focused), 150);
    return () => clearTimeout(timer);
  }, [focused]);
  const lastRaised = useRef<number | null>(null);
  if (raised !== lastRaised.current) {
    lastRaised.current = raised;
    if (raised !== null) stackRank.set(raised, ++stackTop);
  }
  if (world.kind === "deck") return null;

  const pinned = world.kind === "hypr" ? world.state.pinned : [];
  const windows = [...boxes.keys()].sort(
    (a, b) =>
      Number(pinned.includes(a)) - Number(pinned.includes(b)) ||
      Number(a === fullscreen) - Number(b === fullscreen) ||
      Number(isFloating(a)) - Number(isFloating(b)) ||
      Number(a === maximized) - Number(b === maximized) ||
      (stackRank.get(a) ?? 0) - (stackRank.get(b) ?? 0) ||
      Number(a === lifted) - Number(b === lifted),
  );

  function lift(id: number, box: Rectangle, { x, y, grabX, grabY }: StageDragEvent) {
    dragStart.current = { x, y };
    grab.current = {
      x: Math.min(Math.max(grabX ?? pointer.x - origin.x - box.x, 0), box.width),
      y: Math.min(Math.max(grabY ?? pointer.y - origin.y - box.y, 0), box.height),
    };
    setLifted(id);
    if (floatsIn(saved, id) || id === fullscreen || id === maximized) return;
    gesture.current = { base: saved, structure, actions: [] };
    setPointerHeld(true);
    homing.current = false;
    setLifting(() => {
      const g = gesture.current;
      if (!g) return;
      g.actions = [];
      homing.current = true;
      setDrag((was) => (was?.kind === "lift" ? { ...was, world: g.base, drop: { at: id, first: false, box } } : was));
    });
    const out = saved.kind === "hypr" && layoutOf(saved) === "dwindle" ? reduceWorld(saved, floatAction(id, box), env) : saved;
    setDrag({ kind: "lift", world: out, window: id, box, grab: grab.current, drop: null });
  }

  function dropAt(id: number, x: number, y: number, previous: Drop | null = null): Drop | null {
    const base = gesture.current?.base;
    if (!base) return null;
    const tiles = new Map(windows.filter((other) => other !== id && !isFloating(other) && other !== fullscreen).map((other) => [other, boxes.get(other)!]));
    const near = (box: Rectangle, by: number) => x >= box.x - by && x <= box.x + box.width + by && y >= box.y - by && y <= box.y + box.height + by;
    const held = previous && tiles.has(previous.at) && near(tiles.get(previous.at)!, dropHold) ? previous.at : null;
    const over = boxAt(tiles, x, y, id);
    const at = over ?? held;
    if (at === null) return null;
    const target = tiles.get(at)!;
    if (base.kind === "hypr" && layoutOf(base) === "dwindle") {
      const across = target.width > target.height;
      const past = across ? x - (target.x + target.width / 2) : y - (target.y + target.height / 2);
      const first = previous?.at === at && Math.abs(past) < dropHold ? previous.first : past < 0;
      const next = reduceWorld(base, { kind: "hypr", action: { type: "insertBeside", window: id, at, first } }, env);
      const box = next.kind === "hypr" ? tile(next.state, area, present, focused).get(id) : undefined;
      return box ? { at, first, box } : null;
    }
    return { at, first: false, box: target };
  }

  function dragging(id: number, { x, y, grabX, grabY }: StageDragEvent) {
    if (liftedTile !== id || homing.current) return;
    const drop = dropAt(id, x + (grabX ?? grab.current.x), y + (grabY ?? grab.current.y), drag?.kind === "lift" ? drag.drop : null);
    setDrag((was) => {
      if (was?.kind !== "lift" || was.window !== id) return was;
      const same = was.drop === drop || (was.drop && drop && was.drop.at === drop.at && was.drop.first === drop.first);
      return same ? was : { ...was, drop };
    });
  }

  function drop(id: number, box: Rectangle, { x, y, grabX, grabY }: StageDragEvent) {
    setLifted(null);
    if (!floatsIn(saved, id) && id !== fullscreen && id !== maximized) {
      const g = gesture.current;
      const target =
        g && !homing.current && moved(dragStart.current, { x, y })
          ? dropAt(id, x + (grabX ?? grab.current.x), y + (grabY ?? grab.current.y), drag?.kind === "lift" ? drag.drop : null)
          : null;
      gesture.current = null;
      setPointerHeld(false);
      setLifting(null);
      homing.current = false;
      setDrag(null);
      setSettling(id);
      if (!target) return;
      if (g!.base.kind === "hypr" && layoutOf(g!.base) === "dwindle") hyprAct({ type: "insertBeside", window: id, at: target.at, first: target.first });
      else if (world.kind === "hypr") hyprAct({ type: "swap", first: id, second: target.at });
      else {
        const cols = strip?.columns ?? [];
        const from = cols.findIndex((column) => column.tiles.some((each) => each.window === id));
        const to = cols.findIndex((column) => column.tiles.some((each) => each.window === target.at));
        if (from < 0 || to < 0 || cols[from]!.tiles.length > 1) return;
        niriAct({ type: "activate", window: id });
        for (let step = 0; step < Math.abs(to - from); step++) niriAct({ type: "moveColumn", to: to > from ? "right" : "left" });
      }
      return;
    }
    if (!moved(dragStart.current, { x, y })) return;
    if (world.kind === "hypr") hyprAct({ type: "float", window: id, box: { ...box, x, y } });
    else niriAct({ type: "placeFloating", window: id, x: x - padOf(id), y: y - padOf(id) });
  }

  const lines =
    live && !locked && config.resizeOnBorder && area.width >= 720 && fullscreen === null && maximized === null && drag?.kind !== "lift"
      ? linesOf(world, area, present, minimum, scroll)
      : [];
  const fixedSize = (id: number) => {
    const info = infos.get(id);
    return !!info && info.minWidth > 0 && info.minWidth === info.maxWidth && info.minHeight > 0 && info.minHeight === info.maxHeight;
  };
  const resizableOf = (id: number): boolean | "request" =>
    !live || id === fullscreen || id === maximized || id === liftedTile || fixedSize(id) ? false : requests ? "request" : isFloating(id);
  const covering = (id: number) => isFloating(id) || id === fullscreen || id === maximized || id === liftedTile || pinned.includes(id);
  const dropHint = drag?.kind === "lift" ? drag.drop : null;
  const clipped = arriving === 0 && (scroll !== null || area.width < 720);

  return (
    <Group
      layoutId={`workspace:${room}`}
      x={rect.x}
      y={rect.y}
      width={rect.width}
      height={rect.height}
      interactive={false}
      transform={[translate(going?.dx ?? held?.dx ?? 0, going?.dy ?? held?.dy ?? 0)]}
      shaders={[{ id: "going", shader: workspaceGoing, uniforms: { gone: going ? 1 : 0 } }]}
      animate={going?.animation}
      transition={{ default: instant }}
    >
      <Group
        width={rect.width}
        height={rect.height}
        clip
        interactive={false}
        opacity={shown ? 1 : 0}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ opacity: fading ? (shown ? canvasFades(look).wallpaperIn : canvasFades(look).wallpaperOut) : instant }}
      >
        <Wallpaper name={String(room)} width={rect.width} height={rect.height} radius={0} />
      </Group>
      <Group width={rect.width} height={rect.height} clip={clipped}>
        {[...vacated.current].map(([id, { box, count }]) => (
          <Rect
            key={`vacated:${id}:${count}`}
            {...(config.border > 0 ? inset(box, config.border) : box)}
            radius={look.radius}
            fill={alpha(look.color.background, config.terminalOpacity)}
            opacity={0}
            initial={{ opacity: 1 }}
            animate={vacatedGround(look.motion.window)}
            interactive={false}
            transition={{ default: instant, fill: look.motion.theme }}
          />
        ))}
        {[...windows.filter((id) => !covering(id)), linesSlot, ...windows.filter(covering), ...ghosts.current.keys()].map((id) => {
          if (id === linesSlot) {
            return [
              <Dividers key="lines" lines={lines} area={area} onGrab={grabLines} onMove={moveLines} onRelease={() => end()} onReset={resetLines} />,
              dropHint && (
                <Rect
                  key="drop"
                  {...dropHint.box}
                  radius={look.radius}
                  fill={alpha(look.color.accent, 0.14)}
                  border={{ width: config.border, color: look.color.activeBorder }}
                  initial={{ opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ default: look.motion.window, opacity: look.motion.fade }}
                />
              ),
            ];
          }
          const ghost = ghosts.current.get(id);
          if (ghost) {
            return (
              <Tile
                key={id}
                id={id}
                box={ghost.box}
                floating={false}
                fullscreen={false}
                focused={false}
                hidden={false}
                shown={shown}
                fading={fading}
                live={false}
                entered={entered}
                from={null}
                phone={area.width < 720}
                nudge={null}
                clientFullscreen={false}
                alpha={0}
                ownAlpha={false}
                radius={null}
                noBorder={false}
                scrollTouchpad={null}
                followMouse={false}
                minimizing
                ride={null}
                tracking={false}
                lifted={null}
                settling={false}
                resizable={false}
                resizeBorder={0}
                onDragStart={() => undefined}
                onDrag={() => undefined}
                onDrop={() => undefined}
                onResizeStart={() => undefined}
                onResize={() => undefined}
                onResizeEnd={() => undefined}
                onFullscreen={() => undefined}
                onActivate={() => undefined}
              />
            );
          }
          const box = boxes.get(id)!;
          const outside = box.x < 0 || box.x + box.width > rect.width;
          const info = infos.get(id);
          const tags = meta.state.tags?.[id] ?? [];
          const rule = info ? resolveRules(info, tags) : null;
          return (
            <Tile
              key={id}
              id={id}
              box={box}
              floating={isFloating(id)}
              outer={padOf(id) > 0}
              fullscreen={id === fullscreen}
              focused={id === focused}
              hidden={scroll !== null && arriving > 0 && !isFloating(id) && outside}
              shown={shown}
              fading={fading}
              live={live}
              entered={entered}
              from={cameFrom.get(id) ?? null}
              phone={area.width < 720}
              nudge={bumped?.window === id ? bump(bumped.direction, bumped.count) : null}
              clientFullscreen={world.kind === "hypr" && world.state.clientFullscreen.includes(id)}
              alpha={info ? windowAlpha(info, tags, id === focused) : 1}
              ownAlpha={Boolean(info && isTerminal(info.appId)) && config.terminalOpacity < 1}
              radius={tags.includes("pop") ? 8 : (rule?.rounding ?? null)}
              noBorder={Boolean(rule?.noBorder)}
              scrollTouchpad={rule?.scrollTouchpad ?? null}
              followMouse={!rule?.noFollowMouse}
              tracking={drag?.kind === "resize"}
              lifted={id === liftedTile ? { x: grab.current.x / Math.max(1, box.width), y: grab.current.y / Math.max(1, box.height) } : null}
              settling={id === settling}
              resizable={resizableOf(id)}
              resizeBorder={config.resizeOnBorder && isFloating(id) && resizableOf(id) ? config.border + config.borderGrabArea : 0}
              onDragStart={(event) => lift(id, box, event)}
              onDrag={(event) => dragging(id, event)}
              onDrop={(event) => drop(id, box, event)}
              onResizeStart={(event) => resizeStart(id, event)}
              onResize={resizeMove}
              onResizeEnd={resizeEnd}
              onFullscreen={(value) =>
                world.kind === "hypr"
                  ? hyprAct({ type: "fullscreen", window: value ? id : null })
                  : niriAct({ type: "fullscreen", window: id, value })
              }
              onActivate={() => reveal(id)}
              onOwnSize={
                live && isFloating(id) && !drag && id !== lifted && id !== fullscreen
                  ? (width, height) => act(room, floatAction(id, { x: box.x + padOf(id), y: box.y + padOf(id), width, height }))
                  : null
              }
              fromDock={cameFrom.has(id) && fromDock.has(id)}
              ride={rides.current.get(id)?.motion ?? null}
              under={(fullscreen !== null || maximized !== null) && id !== fullscreen && id !== maximized && !isFloating(id) && !pinned.includes(id)}
              carried={carriedHere.includes(id)}
            />
          );
        })}
      </Group>
      {drag && live && <Shortcut keys="Escape" onPress={() => (drag.kind === "lift" ? putDownLift() : end(true))} />}
      <SurfaceWatch select={anyOpen} run={keepFocus} />
    </Group>
  );
});
