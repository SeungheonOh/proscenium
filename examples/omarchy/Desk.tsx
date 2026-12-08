/**
 * The desk: Omarchy's numbered workspaces.
 */

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, crossfade, focus, Group, instant, type OutputInfo, type Rectangle } from "proscenium";
import { MetaProvider, useMeta } from "../meta/MetaProvider.js";
import { minimizedRoom } from "../meta/state.js";
import { CanvasProvider, canvasZoom, useCanvas } from "./Canvas.js";
import { config } from "./config.js";
import { MinimizedContext, type Minimized } from "./dockModel.js";
import { cancelGrouping, shownBoxes } from "./Grouping.js";
import { Ground } from "./Ground.js";
import { pruneInitialTitles, resolveRules, windowRule } from "./rules.js";
import { useSession } from "./session.js";
import { themeFade } from "./style.js";
import { isTerminal, recolorTerminals } from "./terminal.js";
import { resolvePrimaryOutput, useDisplayState } from "./system/displays.js";
import { Changes, unsettledFor, useChange } from "./Transitions.js";
import { Carried, dockBox, lowerWindow, peekForMinimize, Room } from "./desk/Room.js";
import { fromDock, liftingWindow, putDownLift, restPointer, stripViews } from "./desk/Tile.js";
import { Wallpaper } from "./desk/Wallpaper.js";
import { columns, gridSpot, useWorkspaces, type WorkspaceInfo, type Workspaces } from "./desk/workspaces.js";

export {
  gridSpot,
  liftingWindow,
  lowerWindow,
  peekForMinimize,
  putDownLift,
  restPointer,
  stripViews,
  useWorkspaces,
  type WorkspaceInfo,
  type Workspaces,
};

function centeredBox(area: Rectangle, boxSize: { width: number; height: number }): Rectangle {
  const width = Math.round(Math.min(boxSize.width, area.width));
  const height = Math.round(Math.min(boxSize.height, area.height));
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}

function Arrange() {
  const meta = useMeta();
  const { theme } = useSession();
  const canvas = useCanvas();
  const { rooms, shift } = canvas;
  const { state, size, dispatch, focusOutput, act, activeRoom, focused, worldOf, windows } = meta;
  const laidOut = useRef<string | null>(null);
  const roomsKey = rooms.map((room) => room.id).join();

  useEffect(() => {
    const primary = meta.primaryOutput ?? focusOutput;
    if (!primary) return;
    const key = `${size.width}x${size.height}`;
    const resized = laidOut.current?.split(":")[0] !== key;
    const fresh = state.rooms.length === 1 && state.nextRoom === 2 && state.entered[primary.name] === undefined;
    if (fresh) {
      for (let index = 1; index < config.workspaces; index++) {
        dispatch({ type: "addRoom", ...gridSpot(index, size), size });
      }
      dispatch({ type: "enter", output: primary.name, room: state.rooms[0]!.id });
    } else if (laidOut.current !== `${key}:${roomsKey}`) {
      const far = 1e6;
      const misplaced = rooms.some((room, index) => {
        const spot = gridSpot(index, size);
        return room.x !== spot.x || room.y !== spot.y;
      });
      if (misplaced) {
        rooms.forEach((room, index) => {
          const spot = gridSpot(index, size);
          dispatch({ type: "placeRoom", room: room.id, x: spot.x + far, y: spot.y + far, size });
        });
        rooms.forEach((room, index) => dispatch({ type: "placeRoom", room: room.id, ...gridSpot(index, size), size }));
        const shown = rooms.findIndex((room) => room.id === meta.activeRoom);
        const spot = gridSpot(shown, size);
        if (!resized && shown >= 0) shift(rooms[shown]!.x - spot.x, rooms[shown]!.y - spot.y);
      }
    }
    laidOut.current = `${key}:${roomsKey}`;
  }, [size.width, size.height, meta.primaryOutput?.name, focusOutput?.name, roomsKey]);

  const shownRooms = meta.outputs.filter((o) => o.enabled).map((output) => meta.enteredRoom(output));
  const extra = rooms.slice(config.workspaces);
  const lastKept = extra.findLastIndex(({ id }) => meta.windowsOf(id).length > 0 || shownRooms.includes(id));
  const emptyKey = extra
    .slice(lastKept + 1)
    .map(({ id }) => id)
    .join();
  const [settled, settle] = useState(0);
  useEffect(() => {
    if (!emptyKey) return;
    const wait = unsettledFor();
    if (wait > 0) {
      const timer = setTimeout(() => settle((count) => count + 1), wait);
      return () => clearTimeout(timer);
    }
    for (const room of emptyKey.split(",").map(Number).reverse()) dispatch({ type: "removeRoom", room });
  }, [emptyKey, settled]);
  useEffect(() => {
    pruneInitialTitles(meta.present);
  }, [meta.present]);

  // Recolor open terminals live on theme switch, crossfading from their current frame.
  const themed = useRef(theme.id);
  useEffect(() => {
    if (themed.current === theme.id) return;
    themed.current = theme.id;
    for (const [id, info] of windows) {
      if (isTerminal(info.appId)) crossfade(id, themeFade);
    }
    recolorTerminals(theme);
  }, [theme]);

  // Auto-float new windows on scrolling workspaces per Omarchy's window rules.
  const floated = useRef(new Set<number>());
  useEffect(() => {
    for (const id of floated.current) if (!windows.has(id)) floated.current.delete(id);
    for (const [id, info] of windows) {
      const room = state.roomOf[id];
      if (floated.current.has(id) || room === undefined) continue;
      floated.current.add(id);
      const rule = resolveRules(info);
      if (worldOf(room).kind !== "niri" || !rule.float || rule.tile) continue;
      const targetSize = rule.size?.(size) ?? { width: info.width, height: info.height };
      const box = centeredBox(meta.area, targetSize);
      act(room, { kind: "niri", action: { type: "toggleFloating", window: id } });
      act(room, { kind: "niri", action: { type: "placeFloating", window: id, ...box } });
    }
  }, [windows, state.roomOf]);

  // Pinned windows follow workspace changes on hypr workspaces and keep keyboard focus if they had it.
  const pinned = rooms.flatMap(({ id }) => {
    const world = worldOf(id);
    return world.kind === "hypr" ? world.state.pinned.map((window) => [window, id] as const) : [];
  });
  const focusBefore = useRef<{ room: number | null; window: number | null }>({ room: activeRoom, window: focused });
  useEffect(() => {
    if (focusBefore.current.room === activeRoom) focusBefore.current.window = focused;
  }, [focused]);
  const inRoom = activeRoom !== null && !canvas.on;
  useEffect(() => {
    const had = focusBefore.current.window;
    focusBefore.current = { room: activeRoom, window: focused };
    if (!inRoom || worldOf(activeRoom).kind !== "hypr") return;
    for (const [window, room] of pinned) {
      const world = worldOf(room);
      const box = world.kind === "hypr" ? world.state.floating[window] : undefined;
      if (room === activeRoom || !box) continue;
      dispatch({ type: "move", window, room: activeRoom });
      act(activeRoom, { kind: "hypr", action: { type: "pin", window, box } });
      if (window === had) focus(window);
    }
  }, [activeRoom, inRoom, pinned.join()]);

  return null;
}

/** Workspaces and the canvas, their state and their keys' sense of direction, for everything below. */
export function Desk({ children }: { children: ReactNode }) {
  const { output } = useSession();
  return (
    <MetaProvider gap={0} primaryOutput={output.name} tiling={{ gap: config.gapsIn * 2, outer: config.gapsOut }} rules={windowRule}>
      <CanvasProvider>
        <Arrange />
        <MinimizedWindows>
          <Changes>{children}</Changes>
        </MinimizedWindows>
      </CanvasProvider>
    </MetaProvider>
  );
}

/** Isolated world stage origin for each secondary extended display (away from primary grid & canvas). */
function secondaryStageOrigin(index: number): { x: number; y: number } {
  return { x: 0, y: -(index + 1) * 100_000 };
}

function MinimizedWindows({ children }: { children: ReactNode }) {
  const meta = useMeta();
  const { offset } = useCanvas();
  const { state, present, dispatch, activeRoom, rectOf, size } = meta;
  const list = state.minimized ?? [];
  const key = list.map(({ window }) => window).filter((id) => present.has(id)).join();
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );
  const value = useMemo<Minimized>(
    () => ({
      windows: key === "" ? [] : key.split(",").map(Number),
      restore: (window) => {
        if (state.roomOf[window] !== minimizedRoom) return;
        const room = activeRoom ?? state.current;
        const rect = rectOf(room);
        const box = dockBox(window, state.minimized?.find((each) => each.window === window)?.floating ?? { x: 0, y: 0, ...size });
        shownBoxes.set(window, { ...box, x: rect.x + offset.x + box.x, y: rect.y + offset.y + box.y });
        fromDock.add(window);
        peekForMinimize();
        dispatch({ type: "restore", window, room });
        if (focusTimer.current) clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => {
          focusTimer.current = null;
          focus(window);
        }, 0);
      },
    }),
    [key, state, activeRoom, rectOf, size, offset, dispatch],
  );
  return <MinimizedContext.Provider value={value}>{children}</MinimizedContext.Provider>;
}

type SecondaryCameraPlan =
  | { kind: "mirror-primary"; output: OutputInfo }
  | { kind: "mirror-stage"; output: OutputInfo; target: OutputInfo; originY: number }
  | { kind: "stage"; output: OutputInfo; originY: number };

function resolveSecondaryStages(
  outputs: readonly OutputInfo[],
  primary: OutputInfo,
  primaryRoom: number | null,
  mirror: boolean,
  enteredRoom: (output: OutputInfo) => number | null,
): {
  cameras: SecondaryCameraPlan[];
  stageByRoom: Map<number, { output: OutputInfo; originY: number }>;
} {
  const secondary = outputs.filter((each) => each.enabled && each.name !== primary.name);
  const stageByRoom = new Map<number, { output: OutputInfo; originY: number }>();
  const cameras: SecondaryCameraPlan[] = [];
  secondary.forEach((sec, secIndex) => {
    const secRoom = enteredRoom(sec);
    if (mirror || (secRoom !== null && secRoom === primaryRoom)) {
      cameras.push({ kind: "mirror-primary", output: sec });
      return;
    }
    if (secRoom !== null) {
      const existing = stageByRoom.get(secRoom);
      if (existing) {
        cameras.push({ kind: "mirror-stage", output: sec, target: existing.output, originY: existing.originY });
        return;
      }
    }
    const originY = secondaryStageOrigin(secIndex).y;
    if (secRoom !== null) stageByRoom.set(secRoom, { output: sec, originY });
    cameras.push({ kind: "stage", output: sec, originY });
  });
  return { cameras, stageByRoom };
}

/** The camera, and the ground under everything. */
export function DeskCamera() {
  const { outputs, enteredRoom } = useMeta();
  const canvas = useCanvas();
  const { camera, transition } = useChange();
  const displayState = useDisplayState();
  const output = resolvePrimaryOutput(outputs, displayState.primaryName);
  if (!output) return null;
  const primaryRoom = enteredRoom(output);
  const mirror = displayState.mode === "mirror";
  const { cameras } = resolveSecondaryStages(outputs, output, primaryRoom, mirror, enteredRoom);
  return (
    <>
      <Camera
        output={output.name}
        x={camera?.x}
        y={camera?.y}
        zoom={camera?.zoom}
        minZoom={canvasZoom.min}
        maxZoom={canvasZoom.max}
        transition={transition}
      />
      {cameras.map((entry) => {
        if (entry.kind === "mirror-primary") {
          const mirrorZoom = (camera?.zoom ?? 1) * Math.min(entry.output.width / output.width, entry.output.height / output.height);
          return (
            <Camera
              key={entry.output.name}
              output={entry.output.name}
              x={camera?.x}
              y={camera?.y}
              zoom={mirrorZoom}
              transition={transition}
            />
          );
        }
        if (entry.kind === "mirror-stage") {
          const mirrorZoom = Math.min(entry.output.width / entry.target.width, entry.output.height / entry.target.height);
          return (
            <Camera
              key={entry.output.name}
              output={entry.output.name}
              x={entry.target.width / 2}
              y={entry.originY + entry.target.height / 2}
              zoom={mirrorZoom}
              transition={instant}
            />
          );
        }
        return (
          <Camera
            key={entry.output.name}
            output={entry.output.name}
            x={entry.output.width / 2}
            y={entry.originY + entry.output.height / 2}
            zoom={1}
            transition={instant}
          />
        );
      })}
      <Ground canvas={canvas.on} onPointerDown={() => cancelGrouping()} />
    </>
  );
}

function overlaps(a: Rectangle, b: Rectangle): boolean {
  const sliver = 0.5;
  return a.x + sliver < b.x + b.width && b.x + sliver < a.x + a.width && a.y + sliver < b.y + b.height && b.y + sliver < a.y + a.height;
}

/** Every numbered workspace, drawn where the canvas was last looked at from. */
export const DeskRooms = memo(function DeskRooms() {
  const { rooms, room: canvasRoom, offset } = useCanvas();
  const { activeRoom, enteredRoom, outputs, rectOf, size } = useMeta();
  const change = useChange();
  const { shown, sweep, fading } = change;
  const onCanvas = shown === null || shown === canvasRoom;
  const displayState = useDisplayState();
  const primary = resolvePrimaryOutput(outputs, displayState.primaryName);
  const primaryRoom = primary ? enteredRoom(primary) : null;
  const secondaryByRoom = primary
    ? resolveSecondaryStages(outputs, primary, primaryRoom, displayState.mode === "mirror", enteredRoom).stageByRoom
    : new Map<number, { output: OutputInfo; originY: number }>();
  const going = new Map(change.going.map((each) => [each.room, each]));
  const inSight = (rect: Rectangle) => sweep !== null && overlaps(sweep, { ...rect, x: rect.x + offset.x, y: rect.y + offset.y });

  const rank = (room: number) => (going.has(room) ? 2 + change.going.findIndex((each) => each.room === room) : room === shown ? 1 : 0);
  const ordered = [...rooms].sort((a, b) => rank(a.id) - rank(b.id));

  const taken = new Set(rooms.map((room) => `${room.x}:${room.y}`));
  const places = Array.from({ length: Math.ceil(Math.max(rooms.length, 1) / columns) * columns }, (_, index) => gridSpot(index, size));
  const empty = places.filter((spot) => !taken.has(`${spot.x}:${spot.y}`));
  return (
    <>
      <Group x={offset.x} y={offset.y}>
        {empty.map((spot) => (
          <Group
            key={`place:${spot.x}:${spot.y}`}
            x={spot.x}
            y={spot.y}
            interactive={false}
            opacity={!onCanvas && inSight({ ...spot, width: size.width, height: size.height }) ? 1 : 0}
            transition={{ default: instant }}
          >
            <Wallpaper name={`place:${spot.x}:${spot.y}`} width={size.width} height={size.height} radius={0} />
          </Group>
        ))}
        {ordered.map((room) => {
          const leaving = going.get(room.id);
          const rect = rectOf(room.id);
          const over = leaving ? rectOf(leaving.over) : null;
          const secEntry = secondaryByRoom.get(room.id) ?? null;
          const seen = room.id === shown || leaving !== undefined || inSight(rect);
          return (
            <Room
              key={room.id}
              room={room.id}
              shown={(!onCanvas && seen) || secEntry !== null}
              fading={fading}
              live={(!onCanvas && room.id === shown && room.id === activeRoom && !leaving) || secEntry !== null}
              going={leaving && over ? { ...leaving, dx: over.x - rect.x, dy: over.y - rect.y } : null}
              held={change.held?.room === room.id ? change.held : null}
              secondaryOutput={secEntry?.output ?? null}
              secondaryOriginY={secEntry?.originY ?? null}
            />
          );
        })}
      </Group>
      <Carried />
    </>
  );
});
