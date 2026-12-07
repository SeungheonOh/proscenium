/**
 * The desk: Omarchy's numbered workspaces.
 */

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, focus, Group, instant, type Rectangle } from "proscenium";
import { MetaProvider, useMeta } from "../meta/MetaProvider.js";
import { minimizedRoom } from "../meta/state.js";
import { CanvasProvider, canvasZoom, useCanvas } from "./Canvas.js";
import { config } from "./config.js";
import { MinimizedContext, type Minimized } from "./dockModel.js";
import { cancelGrouping, shownBoxes } from "./Grouping.js";
import { Ground } from "./Ground.js";
import { pruneInitialTitles, windowRule } from "./rules.js";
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

function Arrange() {
  const meta = useMeta();
  const { rooms, shift } = useCanvas();
  const { state, size, dispatch, focusOutput } = meta;
  const laidOut = useRef<string | null>(null);
  const roomsKey = rooms.map((room) => room.id).join();

  useEffect(() => {
    if (!focusOutput) return;
    const key = `${size.width}x${size.height}`;
    const resized = laidOut.current?.split(":")[0] !== key;
    const fresh = state.rooms.length === 1 && state.nextRoom === 2 && state.entered[focusOutput.name] === undefined;
    if (fresh) {
      for (let index = 1; index < config.workspaces; index++) {
        dispatch({ type: "addRoom", ...gridSpot(index, size), size });
      }
      dispatch({ type: "enter", output: focusOutput.name, room: state.rooms[0]!.id });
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
  }, [size.width, size.height, focusOutput?.name, roomsKey]);

  const shownRooms = meta.outputs.map((output) => meta.enteredRoom(output));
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

  return null;
}

/** Workspaces and the canvas, their state and their keys' sense of direction, for everything below. */
export function Desk({ children }: { children: ReactNode }) {
  return (
    <MetaProvider gap={0} tiling={{ gap: config.gapsIn * 2, outer: config.gapsOut }} rules={windowRule}>
      <CanvasProvider>
        <Arrange />
        <MinimizedWindows>
          <Changes>{children}</Changes>
        </MinimizedWindows>
      </CanvasProvider>
    </MetaProvider>
  );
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

/** The camera, and the ground under everything. */
export function DeskCamera() {
  const { outputs } = useMeta();
  const canvas = useCanvas();
  const { camera, transition } = useChange();
  const output = outputs[0];
  if (!output) return null;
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
  const { activeRoom, rectOf, size } = useMeta();
  const change = useChange();
  const { shown, sweep, fading } = change;
  const onCanvas = shown === null || shown === canvasRoom;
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
          const seen = room.id === shown || leaving !== undefined || inSight(rect);
          return (
            <Room
              key={room.id}
              room={room.id}
              shown={!onCanvas && seen}
              fading={fading}
              live={!onCanvas && room.id === shown && room.id === activeRoom && !leaving}
              going={leaving && over ? { ...leaving, dx: over.x - rect.x, dy: over.y - rect.y } : null}
              held={change.held?.room === room.id ? change.held : null}
            />
          );
        })}
      </Group>
      <Carried />
    </>
  );
});
