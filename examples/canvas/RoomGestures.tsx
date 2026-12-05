/**
 * Touch, touchpad, and wheel interaction while the camera is in a room:
 *
 *   Pinch in (< 0.8)                leave the room
 *   2-finger drag (anywhere)        niri: 1:1 column scroll sideways, workspaces up/down;
 *                                   hypr: switch to the neighbouring room
 *   3-finger swipe                  niri: sideways columns, up/down workspaces; hypr: next room
 *   Super+wheel                     niri: up/down workspace, sideways column; hypr: next room
 *   Bottom touch dock               1-tap columns, workspaces, width, maximize, stack/split, leave
 */

import { useRef } from "react";
import {
  Box,
  focus,
  GestureBinding,
  Rect,
  scale,
  Screen,
  Text,
  WheelBinding,
  type OutputInfo,
  type StageGestureEvent,
  type StagePointerEvent,
  type StageWheelEvent,
} from "proscenium";
import { colors, motion } from "../lib/theme.js";
import type { Direction } from "../lib/geometry.js";
import { roomOutput } from "../meta/worlds.js";
import { ViewGesture, WorkspaceGesture } from "../niri/interaction.js";
import type { NiriAction } from "../niri/state.js";
import type { CanvasRoom, Rooms } from "./useRooms.js";

/** A pinch that ends below this scale leaves the room. */
const pinchOut = 0.8;
/** Scale change that commits a 2-finger gesture to pinching rather than panning. */
const pinchCommit = 0.14;
/** How far a swipe must travel to change rooms in Hyprland. */
const swipeThreshold = 100;
/** Travel before a swipe's direction is decided. */
const decide = 16;
/** Smooth-scroll travel that counts as one wheel notch. */
const notch = 50;

export function RoomGestures({ rooms }: { rooms: Rooms }) {
  const swipe = useRef<{ x: number; y: number; view: ViewGesture | WorkspaceGesture | null; decided: boolean } | null>(null);
  const pinch = useRef<{
    x: number;
    y: number;
    mode: "pending" | "pinch" | "pan";
    view: ViewGesture | WorkspaceGesture | null;
    minScale: number;
  } | null>(null);
  const wheel = useRef(0);
  const entered = rooms.rooms.find((room) => room.id === rooms.entered);
  if (!entered) return null;
  const niri = entered.world.kind === "niri";

  function toward(direction: Direction) {
    const next = rooms.roomToward(direction);
    if (next !== null) rooms.enter(next);
  }

  function startNiriGesture(horizontal: boolean, touchpad: boolean): ViewGesture | WorkspaceGesture | null {
    const host = niri ? rooms.gestureHost() : null;
    if (!host) return null;
    const live = () => rooms.gestureHost() ?? host;
    return horizontal
      ? ViewGesture.begin(live, roomOutput, touchpad)
      : WorkspaceGesture.begin(live, roomOutput, touchpad);
  }

  function begin() {
    swipe.current = { x: 0, y: 0, view: null, decided: false };
  }

  function update(event: StageGestureEvent) {
    const now = swipe.current;
    if (!now) return;
    now.x += event.dx;
    now.y += event.dy;
    if (!now.decided) {
      if (now.x ** 2 + now.y ** 2 < decide ** 2) return;
      now.decided = true;
      now.view = startNiriGesture(Math.abs(now.x) > Math.abs(now.y), true);
      return;
    }
    // Content follows the fingers.
    if (now.view instanceof ViewGesture) now.view.update(-event.dx);
    else now.view?.update(-event.dy);
  }

  function end(event: StageGestureEvent) {
    const now = swipe.current;
    swipe.current = null;
    if (!now) return;
    if (now.view) {
      now.view.end();
      return;
    }
    if (event.cancelled || Math.max(Math.abs(now.x), Math.abs(now.y)) < swipeThreshold) return;
    // A swipe left brings in the room to the right.
    toward(Math.abs(now.x) > Math.abs(now.y) ? [-Math.sign(now.x), 0] : [0, -Math.sign(now.y)]);
  }

  function pinchBegin() {
    pinch.current = { x: 0, y: 0, mode: "pending", view: null, minScale: 1 };
  }

  function pinchUpdate(event: StageGestureEvent) {
    const now = pinch.current;
    if (!now) return;
    now.x += event.dx;
    now.y += event.dy;
    const s = event.scale ?? 1;
    if (s < now.minScale) now.minScale = s;
    if (now.mode === "pending") {
      if (Math.abs(s - 1) >= pinchCommit) {
        now.mode = "pinch";
        return;
      }
      if (Math.hypot(now.x, now.y) >= decide) {
        now.mode = "pan";
        now.view = startNiriGesture(Math.abs(now.x) > Math.abs(now.y), false);
      }
      return;
    }
    if (now.mode === "pan" && now.view) {
      if (now.view instanceof ViewGesture) now.view.update(-event.dx);
      else now.view.update(-event.dy);
    }
  }

  function pinchEnd(event: StageGestureEvent) {
    const now = pinch.current;
    pinch.current = null;
    if (!now) return;
    if (now.view) {
      now.view.end();
      return;
    }
    if (now.mode === "pan" && !niri && !event.cancelled && Math.max(Math.abs(now.x), Math.abs(now.y)) >= swipeThreshold) {
      toward(Math.abs(now.x) > Math.abs(now.y) ? [-Math.sign(now.x), 0] : [0, -Math.sign(now.y)]);
      return;
    }
    const finalScale = event.scale ?? now.minScale;
    if (!event.cancelled && Math.min(finalScale, now.minScale) < pinchOut) rooms.leave();
  }

  function onWheel(event: StageWheelEvent) {
    // Notches count one each; smooth scrolling, once it has gone a notch's way.
    const notched = event.source === "wheel" || event.source === "wheel-tilt";
    wheel.current += notched ? (event.discrete || Math.sign(event.delta)) * notch : event.delta;
    if (Math.abs(wheel.current) < notch) return;
    const step = Math.sign(wheel.current) as 1 | -1;
    wheel.current = 0;
    if (niri) {
      const focused = rooms.act(entered!.id, {
        kind: "niri",
        action: event.orientation === "vertical"
          ? { type: "focusWorkspaceRelative", direction: step, output: roomOutput }
          : { type: "focusColumn", to: step > 0 ? "right" : "left" },
      });
      if (focused !== null) focus(focused);
    } else {
      // Rooms in reading order.
      const order = [...rooms.rooms].sort((a, b) => a.y - b.y || a.x - b.x);
      const next = order[order.findIndex((room) => room.id === entered!.id) + step];
      if (next) rooms.enter(next.id);
    }
  }

  return (
    <>
      <GestureBinding gesture="pinch" fingers={2} onBegin={pinchBegin} onUpdate={pinchUpdate} onEnd={pinchEnd} />
      <GestureBinding gesture="swipe" fingers={3} onBegin={begin} onUpdate={update} onEnd={end} />
      <WheelBinding modifiers="super" onWheel={onWheel} />
    </>
  );
}

/** 1-finger drag handler for empty space inside an entered niri room: scrolls columns or workspaces 1:1. */
export function useNiriBackgroundSwipe(rooms: Rooms) {
  const drag = useRef<{
    lastX: number;
    lastY: number;
    dx: number;
    dy: number;
    decided: boolean;
    view: ViewGesture | WorkspaceGesture | null;
  } | null>(null);

  return {
    onPointerDown(event: StagePointerEvent) {
      drag.current = { lastX: event.screenX, lastY: event.screenY, dx: 0, dy: 0, decided: false, view: null };
    },
    onPointerMove(event: StagePointerEvent) {
      const d = drag.current;
      if (!d) return;
      const sx = event.screenX - d.lastX;
      const sy = event.screenY - d.lastY;
      d.lastX = event.screenX;
      d.lastY = event.screenY;
      d.dx += sx;
      d.dy += sy;
      if (!d.decided) {
        if (Math.hypot(d.dx, d.dy) < decide) return;
        d.decided = true;
        const host = rooms.gestureHost();
        if (!host) return;
        const live = () => rooms.gestureHost() ?? host;
        d.view = Math.abs(d.dx) > Math.abs(d.dy)
          ? ViewGesture.begin(live, roomOutput, false)
          : WorkspaceGesture.begin(live, roomOutput, false);
        return;
      }
      if (d.view instanceof ViewGesture) d.view.update(-sx);
      else d.view?.update(-sy);
    },
    onPointerUp() {
      const d = drag.current;
      drag.current = null;
      d?.view?.end();
    },
  };
}

function DockChip({
  label,
  accent = false,
  paddingX = 10,
  onPress,
}: {
  label: string;
  accent?: boolean;
  paddingX?: number;
  onPress: () => void;
}) {
  return (
    <Box
      height={32}
      paddingX={paddingX}
      radius={9}
      alignItems="center"
      justifyContent="center"
      fill={accent ? colors.accent : "#0000000b"}
      border={{ width: 1, color: accent ? colors.accent : "#00000014" }}
      cursor="pointer"
      scrollAxis="none"
      transition={motion.pop}
      onPointerDown={onPress}
    >
      <Text size={12} weight={600} color={accent ? colors.onAccent : colors.ink}>
        {label}
      </Text>
    </Box>
  );
}

/** Compact floating bottom touch dock shown while inside a room (niri or Hyprland). */
export function RoomTouchBar({
  rooms,
  output,
  onToggleHyprLayout,
}: {
  rooms: Rooms;
  output: OutputInfo | undefined;
  onToggleHyprLayout: () => void;
}) {
  const scrub = useRef<{ lastX: number; view: ViewGesture | null } | null>(null);
  const entered: CanvasRoom | undefined = rooms.rooms.find((r) => r.id === rooms.entered);
  if (!entered || !output) return null;

  const niriState = entered.world.kind === "niri" ? entered.world.state : undefined;
  const isNiri = niriState !== undefined;
  const monitor = niriState?.monitors[roomOutput];
  const wsIndex = monitor ? monitor.active + 1 : 1;
  const wsCount = monitor ? monitor.workspaces.length : 1;
  const activeWs = monitor?.workspaces[monitor.active];
  const activeCol = activeWs?.columns[activeWs.active];
  const stackedInCol = (activeCol?.tiles.length ?? 0) > 1;

  function actNiri(action: NiriAction) {
    const next = rooms.act(entered!.id, { kind: "niri", action });
    if (next !== null) focus(next);
  }

  const fitScale = Math.min(1, (output.width - 20) / (isNiri ? 520 : 220));

  return (
    <Screen output={output.name}>
      <Box
        width={output.width}
        y={output.height - 56}
        flexDirection="row"
        justifyContent="center"
        interactive={false}
      >
        <Box
          height={44}
          flexDirection="row"
          alignItems="center"
          gap={5}
          paddingX={8}
          radius={14}
          fill="#ffffffe8"
          border={{ width: 1, color: "#00000018" }}
          shadow={{ color: "#00000024", blur: 18, y: 6 }}
          scrollAxis="none"
          transform={scale(fitScale)}
          initial={{ opacity: 0, transform: scale(fitScale * 0.92) }}
          exit={{ opacity: 0 }}
          transition={motion.pop}
        >
          {isNiri ? (
            <>
              <DockChip label="◀" paddingX={10} onPress={() => actNiri({ type: "focusColumn", to: "left" })} />
              <Box
                height={32}
                paddingX={10}
                radius={9}
                alignItems="center"
                justifyContent="center"
                fill="#00000008"
                border={{ width: 1, color: "#00000012" }}
                cursor="grab"
                scrollAxis="none"
                onPointerDown={(e) => {
                  const host = rooms.gestureHost();
                  const live = host ? () => rooms.gestureHost() ?? host : null;
                  scrub.current = {
                    lastX: e.screenX,
                    view: live ? ViewGesture.begin(live, roomOutput, false) : null,
                  };
                }}
                onPointerMove={(e) => {
                  const s = scrub.current;
                  if (!s?.view) return;
                  const dx = e.screenX - s.lastX;
                  s.lastX = e.screenX;
                  s.view.update(-dx * 1.4);
                }}
                onPointerUp={() => {
                  scrub.current?.view?.end();
                  scrub.current = null;
                }}
              >
                <Text size={11} weight={600} color={colors.muted} interactive={false}>
                  {`Col ${(activeWs?.active ?? 0) + 1}/${Math.max(1, activeWs?.columns.length ?? 1)}`}
                </Text>
              </Box>
              <DockChip label="▶" paddingX={10} onPress={() => actNiri({ type: "focusColumn", to: "right" })} />
              <Rect width={1} height={22} fill={colors.line} />
              <DockChip label="▲" paddingX={9} onPress={() => actNiri({ type: "focusWorkspaceRelative", direction: -1, output: roomOutput })} />
              <Text size={11} weight={600} color={colors.muted}>{`W${wsIndex}/${wsCount}`}</Text>
              <DockChip label="▼" paddingX={9} onPress={() => actNiri({ type: "focusWorkspaceRelative", direction: 1, output: roomOutput })} />
              <Rect width={1} height={22} fill={colors.line} />
              <DockChip label="Width" paddingX={9} onPress={() => actNiri({ type: "presetWidth", direction: 1 })} />
              <DockChip label="Max" paddingX={9} onPress={() => actNiri({ type: "maximizeColumn" })} />
              <DockChip
                label={stackedInCol ? "Split" : "Stack"}
                paddingX={9}
                onPress={() => actNiri(stackedInCol ? { type: "expel" } : { type: "consume" })}
              />
              <Rect width={1} height={22} fill={colors.line} />
              <DockChip label="Leave" accent paddingX={11} onPress={rooms.leave} />
            </>
          ) : (
            <>
              <DockChip label="Layout" onPress={onToggleHyprLayout} />
              <Rect width={1} height={22} fill={colors.line} />
              <DockChip label="Leave" accent paddingX={12} onPress={rooms.leave} />
            </>
          )}
        </Box>
      </Box>
    </Screen>
  );
}
