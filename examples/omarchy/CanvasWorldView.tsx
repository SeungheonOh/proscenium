/**
 * Full Proscenium Canvas World ported natively into the Hyprland & Omarchy Suite.
 *
 * Includes every signature Canvas World capability with zero window drag-bar clutter:
 *   - Rubber-band selection (`Super+Drag` / `Alt+Drag` on empty canvas, or `SELECT` mode)
 *   - Grouping windows into Decks/Stacks (`Super+S`, `Alt+Tab` 3D card fan, cycle, spread)
 *   - Grouping windows into live **Hyprland** or **Niri** World Rooms right on the canvas
 *     (`SelectionMenu` -> Hyprland / niri), dragging windows IN/OUT of rooms, dragging whole
 *     rooms around, and **Entering a Room** (`Super+E` or clicking Enter) with full native
 *     Hyprland/Niri keybindings, gestures & touch dock (`Super+Escape` / pinch-out to leave!)
 *   - Magnetic pushing (`Super+M`), alignment snapping guides (`Super+G`), Undo (`Super+Shift+Z`),
 *     Tidy (`Super+A`), and column presets (`Ctrl+Alt+1..3`)
 *   - Optional 3D Joy Division Request Latency Ridgeline panel (`Super+X` / `LATENCY` pill)
 */
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import {
  Background,
  Box,
  Camera,
  GestureBinding,
  Image,
  PointerBinding,
  Rect,
  Screen,
  Shortcut,
  Text,
  WheelBinding,
  Window,
  focus,
  getCamera,
  instant,
  moveCamera,
  rotate,
  scale,
  spring,
  useFocusedWindow,
  useWindowIds,
  type ModifierName,
  type OutputInfo,
  type Rectangle,
  type StagePointerEvent,
  type StageRequestEvent,
  type StageResizeEvent,
  type Transition,
} from "proscenium";
import { Row, Spacer, type ToastMessage } from "proscenium/ui";
import { Guides } from "../canvas/Guides.js";
import { strengths } from "../canvas/magnetism.js";
import { NiriRoomKeys } from "../canvas/NiriRoomKeys.js";
import { RoomFrames, RoomHeaders, SelectionMenu } from "../canvas/RoomFrames.js";
import { RoomGestures, RoomTouchBar, useNiriBackgroundSwipe } from "../canvas/RoomGestures.js";
import { RoomStrip } from "../canvas/RoomStrip.js";
import { Selection } from "../canvas/Selection.js";
import { closure, type FanPose } from "../canvas/stacks.js";
import { arrangements, presetKeys, titles, type Preset } from "../canvas/tiling.js";
import {
  useArrange,
  useArrangeSettings,
  type ArrangeEvent,
  type ArrangeSettings,
  type Links,
} from "../canvas/useArrange.js";
import { useCameraActions } from "../canvas/useCameraActions.js";
import { useFan } from "../canvas/useFan.js";
import { useOpenings } from "../canvas/useOpenings.js";
import { useHistory, usePlacement } from "../canvas/usePlacement.js";
import { usePlaces } from "../canvas/usePlaces.js";
import { boundsOf, kindNames, useRooms } from "../canvas/useRooms.js";
import { useSelection } from "../canvas/useSelection.js";
import { useShuffle } from "../canvas/useShuffle.js";
import { useStackingOrder } from "../canvas/useStackingOrder.js";
import { useStacks } from "../canvas/useStacks.js";
import { directions, neighbour } from "../lib/geometry.js";
import { motion } from "../lib/theme.js";
import { hyprWorkspace } from "../meta/worlds.js";
import { buildSpawnEffectUse, type SpawnEffectId } from "../spawn_effects.js";
import type { ShellInsets } from "./Bars.js";
import { CanvasHudPill, CanvasMinimap, fitCameraToBoxes } from "./CanvasWidgets.js";
import type { SwayOsdState } from "./Overlays.js";
import { latencyRidgelineShader } from "./showpieceShaders.js";
import type { MaterialPalette, RiceArchitecture } from "./themes.js";

  const cameraMotion = spring({ duration: 0.45, bounce: 0.08 });
const arrowKeys = ["Left", "Right", "Up", "Down"] as const;
// Support BOTH Super and Alt modifiers so remote browser sessions drag & select effortlessly!
const dragModifiers: ModifierName[][] = [["super"], ["super", "alt"], ["alt"]];
const joinedLabels = { added: "Added to stack", started: "New stack", merged: "Stacks merged" };

function ignore() {}

function strengthName(value: number): string {
  return strengths.find((x) => x.value === value)?.name ?? "";
}

function swingingOut(ids: readonly number[], window: number): number | null {
  if (window === ids.at(-2)) return ids.at(-1)!;
  if (window === ids[0]) return window;
  return null;
}

function cycle<T>(values: readonly T[], current: T): T {
  return values[(values.indexOf(current) + 1) % values.length]!;
}

function isFromPointer(event: StageRequestEvent): event is StagePointerEvent {
  const { screenX, screenY, worldX, worldY } = event;
  return screenX !== undefined && screenY !== undefined && worldX !== undefined && worldY !== undefined;
}

/** Crisp 3D Joy Division Request Latency Ridgeline panel (no drag bar clutter; drag anywhere on it!) */
const LatencyRidgelinePanel = memo(function LatencyRidgelinePanel({
  box,
  rice,
  pal,
  radius,
  dragging,
  onStartMove,
  onMove,
  onEndMove,
}: {
  box: Rectangle;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  radius: number;
  dragging: boolean;
  onStartMove: (e: StagePointerEvent) => void;
  onMove: (e: StagePointerEvent) => void;
  onEndMove: () => void;
}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 1000), 900);
    return () => clearInterval(id);
  }, []);
  const p50 = 41 + ((tick * 3) % 9);
  const p99 = 794 + ((tick * 29) % 98);
  const rps = (10240 + ((tick * 173) % 980)).toLocaleString("en-US");
  const sharp = rice.windowRadius === 0;
  const r = sharp ? 0 : Math.max(10, radius);

  return (
    <Box
      x={box.x}
      y={box.y}
      width={box.width}
      height={box.height}
      radius={r}
      clip
      border={{ width: 1, color: pal.inactiveBorder }}
      shadow={{ color: "#0000005c", blur: sharp ? 10 : 28, y: sharp ? 4 : 10 }}
      transition={dragging ? instant : rice.motion.window}
      onPointerDown={(e: StagePointerEvent) => {
        if (e.button !== 272) return;
        e.stopPropagation();
        onStartMove(e);
      }}
      onPointerMove={onMove}
      onPointerUp={onEndMove}
    >
      <Rect
        x={0}
        y={0}
        width={box.width}
        height={box.height}
        radius={r}
        shaders={[{ id: "latency-ridgeline", shader: latencyRidgelineShader, uniforms: { accent: pal.primary } }]}
      />
      <Row
        position="absolute"
        x={14}
        y={10}
        width={Math.max(120, box.width - 28)}
        alignItems="center"
        gap={10}
        interactive={false}
      >
        <Row alignItems="center" gap={5} style={{ flexShrink: 0 }}>
          <Text font="monospace" size={9.5} lineHeight={1.1} color="#94a3b8" maxLines={1}>
            p50
          </Text>
          <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color="#f8fafc" maxLines={1}>
            {`${p50} ms`}
          </Text>
        </Row>
        <Spacer />
        <Row alignItems="center" gap={5} style={{ flexShrink: 0 }}>
          <Text font="monospace" size={9.5} lineHeight={1.1} color="#f59e0b" maxLines={1}>
            p99
          </Text>
          <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color="#fbbf24" maxLines={1}>
            {`${p99} ms`}
          </Text>
        </Row>
        <Spacer />
        <Text font="monospace" size={10} weight="bold" lineHeight={1.1} color={pal.primary} maxLines={1} style={{ flexShrink: 0 }}>
          {`${rps} req/s`}
        </Text>
      </Row>
      <Row
        position="absolute"
        x={14}
        y={box.height - 20}
        width={Math.max(120, box.width - 28)}
        alignItems="center"
        justifyContent="space-between"
        interactive={false}
      >
        {["1ms", "40ms", "200ms", "1s", "5s"].map((label) => (
          <Text
            key={label}
            font="monospace"
            size={8.5}
            weight={label === "1s" ? "bold" : 500}
            lineHeight={1.1}
            color={label === "1s" ? "#fbbf24" : "#64748b"}
            maxLines={1}
          >
            {label}
          </Text>
        ))}
      </Row>
    </Box>
  );
});

/** Clean frameless themed Canvas window — zero drag bars or corner dots! */
const ThemedCanvasWindow = memo(function ThemedCanvasWindow({
  id,
  box,
  transition,
  focused,
  grabbed,
  lifted,
  tilt,
  rice,
  pal,
  radius,
  dimInactive,
  multiWindow,
  spawnEffect,
  opening,
  closing,
  opacity = 1,
  onPress,
  onHover,
  onRelease,
  onSelectTap,
  onPickUp,
  onCarry,
  onLetGo,
  onResizeStart,
  onResize,
  onResizeEnd,
}: {
  id: number;
  box: Rectangle;
  transition: Transition;
  focused: boolean;
  grabbed: boolean;
  lifted: boolean;
  tilt?: FanPose | undefined;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  radius: number;
  dimInactive: boolean;
  multiWindow: boolean;
  spawnEffect: SpawnEffectId;
  opening: boolean;
  closing: boolean;
  opacity?: number;
  onPress?: ((window: number, event: StagePointerEvent) => void) | undefined;
  onHover?: ((window: number, event: StagePointerEvent) => void) | undefined;
  onRelease?: (() => void) | undefined;
  onSelectTap?: ((window: number) => void) | undefined;
  onPickUp: (window: number, event: StagePointerEvent) => void;
  onCarry: (event: StagePointerEvent) => void;
  onLetGo: (event: StagePointerEvent) => void;
  onResizeStart: (window: number) => void;
  onResize: (window: number, event: StageResizeEvent) => void;
  onResizeEnd: (window: number, event: StageResizeEvent) => void;
}) {
  const sharp = rice.windowRadius === 0;
  const transform = [rotate(tilt?.angle ?? 0), scale(tilt?.scale ?? 1)];
  const spawnFx = buildSpawnEffectUse(spawnEffect, closing ? 1 : 0, 96, opening && !closing);

  return (
    <>
      <Window
        window={id}
        layoutId={`window:${id}`}
        {...box}
        radius={radius}
        tiled
        resizable
        transform={transform}
        opacity={opacity}
        dim={dimInactive && !focused && multiWindow ? 0.1 : 0}
        border={{
          width: focused ? Math.max(1.8, rice.borderWidth) : 1,
          color: focused ? pal.activeBorder : pal.inactiveBorder,
        }}
        shadow={
          lifted
            ? { color: "#00000088", blur: sharp ? 18 : 56, y: sharp ? 8 : 22 }
            : focused
              ? { color: "#00000068", blur: sharp ? 12 : 34, y: sharp ? 5 : 13 }
              : { color: "#0000003a", blur: sharp ? 6 : 20, y: sharp ? 2 : 7 }
        }
        shaders={[spawnFx.use]}
        initial={opening ? spawnFx.hidden : undefined}
        transition={transition}
        onMoveRequest={(event) => {
          if (isFromPointer(event)) onPickUp(id, event);
        }}
        onPointerMove={grabbed ? onCarry : undefined}
        onPointerUp={onLetGo}
        onResizeStart={() => onResizeStart(id)}
        onResize={(event) => onResize(id, event)}
        onResizeEnd={(event) => onResizeEnd(id, event)}
      />
      {onPress && (
        <Rect
          {...(tilt?.reach ?? box)}
          transform={transform}
          transition={transition}
          cursor="pointer"
          scrollAxis="none"
          onPointerDown={(event) => onPress(id, event)}
          onPointerMove={onHover ? (event) => onHover(id, event) : undefined}
          onPointerUp={onRelease}
        />
      )}
      {!onPress && onSelectTap && (
        <Rect
          {...box}
          radius={radius}
          transform={transform}
          transition={transition}
          cursor="pointer"
          scrollAxis="none"
          onPointerDown={() => onSelectTap(id)}
        />
      )}
    </>
  );
});

export interface CanvasWorldHandle {
  fitAll: () => void;
  tidy: () => void;
  flyToWindow: (id: number) => void;
  toggleLatency: () => void;
}

export interface CanvasWorldViewProps {
  worldRef: RefObject<CanvasWorldHandle | null>;
  output: OutputInfo;
  insets: ShellInsets;
  rice: RiceArchitecture;
  pal: MaterialPalette;
  radius: number;
  dimInactive: boolean;
  spawnEffect: SpawnEffectId;
  closingFx: Record<number, SpawnEffectId>;
  overviewOpen: boolean;
  onSay: (msg: ToastMessage) => void;
  onFlashOsd: (osd: SwayOsdState, ms?: number) => void;
  onSpawnTerminal: () => void;
  onContextMenu: (x: number, y: number) => void;
  onDismissMenu: () => void;
}

export function CanvasWorldView({
  worldRef,
  output,
  insets,
  rice,
  pal,
  radius,
  dimInactive,
  spawnEffect,
  closingFx,
  overviewOpen,
  onSay,
  onFlashOsd,
  onSpawnTerminal,
  onContextMenu,
  onDismissMenu,
}: CanvasWorldViewProps) {
  const allWindows = useWindowIds();
  const focused = useFocusedWindow();
  const [places, , placeWindows] = usePlaces(output);
  const stacks = useStacks(places);
  const [stacked, raise] = useStackingOrder(allWindows, focused, stacks.of);
  const opening = useOpenings(allWindows);
  const { flyTo } = useCameraActions(places, output, focused);
  const [settings, setArrangement] = useArrangeSettings();
  const [selectMode, setSelectMode] = useState(false);

  // Clean optional 3D Latency Ridgeline widget (parked cleanly below initial windows — never occluded!)
  const [latencyOn, setLatencyOn] = useState(true);
  const [latencyBox, setLatencyBox] = useState<Rectangle>(() => ({
    x: 490,
    y: 784,
    width: 460,
    height: 264,
  }));
  const [draggingLatency, setDraggingLatency] = useState(false);
  const latencyDragRef = useRef<{ startWorldX: number; startWorldY: number; startBox: Rectangle } | null>(null);

  const selection = useSelection(places, () => getCamera(output.name)?.zoom ?? 1);
  const selected = (id: number) => (selection.has(id) ? [...selection.ids] : []);

  const links: Links = {
    together: (window) => closure(window, [stacks.of, selected]),
    release: (window) => {
      const inSelection = selection.has(window);
      selection.remove(window);
      return inSelection;
    },
    leave: (window) => {
      links.release(window);
      stacks.leave(window);
    },
    snapshot: () => {
      const all = stacks.all;
      return () => stacks.restore(all);
    },
  };

  function onArranged(event: ArrangeEvent) {
    switch (event.type) {
      case "pulledOut":
        onSay({ label: "Pulled out", detail: "out of the selection", dot: "off" });
        break;
      case "joined":
        raise(event.stack);
        onSay({
          label: joinedLabels[event.how],
          detail: `${event.stack.length} windows · Alt+Tab fans deck`,
          dot: "on",
        });
        break;
      case "left":
        onSay({ label: "Out of the stack", dot: "off" });
        break;
    }
  }

  const history = useHistory(places, placeWindows);
  const arrange = useArrange(places, placeWindows, output, history, links, stacks, onArranged);
  const rooms = useRooms(places, placeWindows, output);
  const enteredRoom = rooms.rooms.find((room) => room.id === rooms.entered);
  const inNiriRoom = enteredRoom?.world.kind === "niri";
  const niriBgSwipe = useNiriBackgroundSwipe(rooms);
  const keyRoom = enteredRoom ?? (focused === null ? undefined : rooms.roomOf(focused));
  const niriRoom = keyRoom?.world.kind === "niri" ? keyRoom : undefined;
  const placement = usePlacement(places, placeWindows, output, focused ?? stacked.at(-1), history, stacks, links);
  const shown = arrange.shown;

  const { swing, shuffle } = useShuffle(raise, focus);

  function bringToFront(window: number, quick: boolean) {
    const ids = stacks.of(window);
    const turned = placement.bringToFront(window);
    if (!turned) return;
    const swinging = swingingOut(ids, window);
    if (quick && swinging !== null) {
      const front = places.get(ids.at(-1)!)!;
      shuffle(turned, swinging, { ...places.get(swinging)!, x: front.x + 64, y: front.y + 16 });
      return;
    }
    raise(turned);
    focus(window);
  }

  function reorder(order: readonly number[]) {
    const turned = [...order].reverse();
    placement.restack(turned);
    raise(turned);
    focus(turned.at(-1)!);
  }

  function pullFromDeck(window: number, rect: Rectangle) {
    const remaining = stacks.of(window).filter((id) => id !== window);
    stacks.leave(window);
    if (remaining.length >= 2) placement.restack(remaining);
    placeWindows(new Map([[window, rect]]));
    raise([window]);
    focus(window);
    onSay({ label: "Out of the deck", dot: "off" });
  }

  const fan = useFan(shown, bringToFront, reorder, pullFromDeck);
  const poses = fan.poses;
  const boxes = new Map(shown);
  if (swing) boxes.set(swing.window, swing.rect);
  for (const [id, pose] of poses ?? []) boxes.set(id, pose.rect);
  const picked = fan.fan?.order[fan.fan.at];
  const layers = fan.layers;
  const drawn = layers ? [...stacked.filter((id) => !layers.includes(id)), ...layers] : stacked;
  const withPills = poses ? stacks.all.filter((ids) => !poses.has(ids[0]!)) : stacks.all;

  function changeSettings(change: (s: ArrangeSettings) => ArrangeSettings, describe: (s: ArrangeSettings) => ToastMessage) {
    const next = change(settings);
    setArrangement(next);
    onSay(describe(next));
  }

  function toggleGuides() {
    changeSettings(
      (s) => ({ ...s, snapping: !s.snapping }),
      (s) => ({ label: "Snap Guides", detail: s.snapping ? "On · edges snap to neighbours" : "Off", dot: s.snapping ? "on" : "off" }),
    );
  }

  function toggleMagnet() {
    changeSettings(
      (s) => ({ ...s, magnet: !s.magnet }),
      (s) => ({ label: "Magnet", detail: s.magnet ? `On · ${strengthName(s.strength)}` : "Off", dot: s.magnet ? "on" : "off" }),
    );
  }

  function cycleMagnetStrength() {
    changeSettings(
      (s) => ({ ...s, magnet: true, strength: cycle(strengths.map((x) => x.value), s.strength) }),
      (s) => ({ label: "Magnet", detail: strengthName(s.strength), dot: "on" }),
    );
  }

  function undo() {
    onSay(history.undo() ? { label: "Undone" } : { label: "Nothing to undo", dot: "off" });
  }

  function fanStack(step: 1 | -1) {
    if (fan.fan) {
      fan.step(step);
      return;
    }
    const ids = focused === null ? [] : stacks.of(focused);
    if (ids.length < 2) {
      onSay({ label: "Alt+Tab fans a stack", detail: "Group 2+ windows into a deck first", dot: "off" });
      return;
    }
    const order = [...ids].reverse();
    fan.open(order, step === 1 ? 1 : order.length - 1, "keys");
  }

  function stackSelection() {
    const ids = stacked.filter((id) => selection.has(id) && id !== focused);
    if (focused !== null && selection.has(focused)) ids.push(focused);
    if (ids.length < 2) {
      onSay({ label: "Select windows to stack", detail: "Click SELECT or Super/Alt+drag a box", dot: "off" });
      return;
    }
    placement.stack(ids);
    raise(ids);
    focus(ids.at(-1)!);
    selection.clear();
    setSelectMode(false);
    onSay({ label: "Deck created", detail: `${ids.length} windows · Alt+Tab or click pill to fan`, dot: "on" });
  }

  function spreadStack(top: number) {
    const n = placement.expand(top);
    onSay({ label: "Spread out", detail: `${n} windows`, dot: "off" });
  }

  function stackOrSpread() {
    if (focused !== null && stacks.of(focused).length > 1) {
      spreadStack(focused);
      return;
    }
    stackSelection();
  }

  function openStack(top: number) {
    fan.open([...stacks.of(top)].reverse(), 0, "pill");
  }

  function cycleStack(top: number) {
    const ids = stacks.of(top);
    if (ids.length < 2) return;
    bringToFront(ids.at(-2)!, true);
  }

  function toggleSelectMode() {
    setSelectMode((on) => {
      const next = !on;
      if (!next) selection.clear();
      else onSay({ label: "Select Mode", detail: "Click windows or drag a box to create a Deck or Hypr/Niri Room", dot: "on" });
      return next;
    });
  }

  function enterRoom(id: number) {
    const room = rooms.rooms.find((r) => r.id === id);
    rooms.enter(id);
    if (room) {
      const title = kindNames[room.world.kind as keyof typeof kindNames] ?? "Room";
      onSay({ label: `Entered ${title}`, detail: "Super+Escape or Leave to exit room", dot: "on" });
    }
  }

  function enterOrLeave() {
    if (rooms.entered !== null) {
      rooms.leave();
      onSay({ label: "Left Room", detail: "Back on Infinite Canvas", dot: "off" });
      return;
    }
    const room = focused === null ? undefined : rooms.roomOf(focused);
    if (room) enterRoom(room.id);
    else onSay({ label: "No room focused", detail: "Select windows and pick Hyprland or niri to create a room", dot: "off" });
  }

  function makeRoom(kind: "hypr" | "niri") {
    const ids = [...selection.ids];
    const bounds = boundsOf(ids, places);
    if (!bounds) return;
    rooms.create(kind, ids, bounds);
    selection.clear();
    setSelectMode(false);
    onSay({ label: `${kindNames[kind]} Created`, detail: `${ids.length} windows · Super+E to enter, Super+Esc to leave`, dot: "on" });
  }

  function roomKey(key: "T" | "F") {
    const room = enteredRoom ?? (focused === null ? undefined : rooms.roomOf(focused));
    if (!room) return;
    if (key === "T" && room.world.kind === "hypr") {
      rooms.act(room.id, { kind: "hypr", action: { type: "toggleLayout", workspace: hyprWorkspace } });
      onSay({ label: "Hyprland room layout", detail: "dwindle ⇄ master" });
    }
    if (key === "F" && room.world.kind === "niri") {
      rooms.act(room.id, { kind: "niri", action: { type: "maximizeColumn" } });
    }
  }

  function roomPlaces(members: readonly number[]) {
    return new Map(members.flatMap((id) => (places.has(id) ? [[id, places.get(id)!] as const] : [])));
  }

  function focusToward(key: (typeof arrowKeys)[number]) {
    const room = focused === null ? undefined : rooms.roomOf(focused);
    if (room && focused !== null) {
      if (room.world.kind === "niri") {
        const horizontal = key === "Left" || key === "Right";
        const next = rooms.act(room.id, {
          kind: "niri",
          action: horizontal
            ? { type: "focusColumn", to: key === "Left" ? "left" : "right" }
            : { type: "focusWindow", direction: key === "Up" ? -1 : 1, orWorkspace: true },
        });
        if (next !== null) focus(next);
      } else {
        const next = neighbour(roomPlaces(room.members), focused, directions[key]!);
        if (next !== null) focus(next);
      }
      return;
    }
    const next = focused === null ? allWindows[0] : neighbour(places, focused, directions[key]!);
    if (next == null) return;
    focus(next);
    flyTo(next);
  }

  function moveInRoom(key: (typeof arrowKeys)[number]) {
    const room = focused === null ? undefined : rooms.roomOf(focused);
    if (!room || focused === null) return;
    if (room.world.kind === "niri") {
      const horizontal = key === "Left" || key === "Right";
      rooms.act(room.id, {
        kind: "niri",
        action: horizontal
          ? { type: "moveColumn", to: key === "Left" ? "left" : "right" }
          : { type: "moveWindow", direction: key === "Up" ? -1 : 1 },
      });
      return;
    }
    const other = neighbour(roomPlaces(room.members), focused, directions[key]!);
    if (other !== null) rooms.act(room.id, { kind: "hypr", action: { type: "swap", first: focused, second: other } });
  }

  function niriWorkspace(kind: "focus" | "moveColumn" | "move", direction: 1 | -1) {
    const room = focused === null ? undefined : rooms.roomOf(focused);
    if (!room || room.world.kind !== "niri") return;
    const next = rooms.act(room.id, {
      kind: "niri",
      action:
        kind === "focus"
          ? { type: "focusWorkspaceRelative", direction }
          : kind === "moveColumn"
            ? { type: "moveColumnToWorkspace", direction }
            : { type: "moveWorkspace", direction },
    });
    if (next !== null) focus(next);
  }

  function tilePreset(preset: Preset) {
    const placed = placement.tile(preset);
    if (placed) onSay({ label: titles[placed] });
  }

  function arrangeColumns(columns: number) {
    placement.arrange(columns);
    onSay({ label: "Arrange", detail: `${columns} columns` });
  }

  const fitAll = useCallback(
    (silent = false) => {
      if (rooms.entered !== null) rooms.leave();
      const allRects = [...boxes.values(), ...(latencyOn ? [latencyBox] : [])];
      const target = fitCameraToBoxes(allRects, output.width, output.height, insets);
      moveCamera(target, { output: output.name, transition: cameraMotion });
      if (!silent) {
        onFlashOsd(
          { kind: "metric", label: "FIT ALL", valueText: `${Math.round(target.zoom * 100)}%`, progress: Math.min(1, target.zoom / 1.5) },
          900,
        );
      }
    },
    [rooms, boxes, latencyOn, latencyBox, output.width, output.height, output.name, insets, onFlashOsd],
  );

  const tidyAll = useCallback(() => {
    placement.tidy();
    // Keep the optional Latency Ridgeline panel neatly parked underneath the tidied windows
    const b = boundsOf([...places.keys()], places);
    if (b) {
      setLatencyBox((cur) => ({
        ...cur,
        x: Math.round(b.x + (b.width - cur.width) / 2),
        y: Math.round(b.y + b.height + 32),
      }));
    }
    onSay({ label: "Tidy", detail: "Windows arranged cleanly on canvas" });
  }, [placement, places, onSay]);

  const zoomStep = useCallback(
    (factor: number) => {
      const cur = getCamera(output.name)?.zoom ?? 1;
      const next = Math.max(0.15, Math.min(3.5, Number((cur * factor).toFixed(3))));
      moveCamera({ zoom: next }, { output: output.name, transition: rice.motion.snappy });
      onFlashOsd({ kind: "metric", label: "ZOOM", valueText: `${Math.round(next * 100)}%`, progress: (next - 0.15) / 3.35 }, 850);
    },
    [output.name, rice.motion.snappy, onFlashOsd],
  );

  const resetZoom = useCallback(() => {
    const cam = getCamera(output.name);
    moveCamera({ x: cam?.x ?? output.width / 2, y: cam?.y ?? output.height / 2, zoom: 1 }, { output: output.name, transition: cameraMotion });
    onFlashOsd({ kind: "metric", label: "ZOOM", valueText: "100%", progress: 0.33 }, 850);
  }, [output.name, output.width, output.height, onFlashOsd]);

  const toggleLatency = useCallback(() => {
    setLatencyOn((prev) => {
      const next = !prev;
      onSay({
        label: next ? "Latency Ridgeline On" : "Latency Ridgeline Off",
        detail: next ? "Hover across ridges to spike anomaly · Super+X to hide" : "0% idle GPU",
      });
      return next;
    });
  }, [onSay]);

  useImperativeHandle(
    worldRef,
    () => ({
      fitAll: () => fitAll(false),
      tidy: tidyAll,
      flyToWindow: (id: number) => {
        focus(id);
        flyTo(id, 1);
      },
      toggleLatency,
    }),
    [fitAll, tidyAll, flyTo, toggleLatency],
  );

  // Super/Alt+Left-Drag: picks up window/stack/room, OR draws rubber-band selection box on empty canvas!
  function pressWithMod(event: StagePointerEvent) {
    if (event.window != null && rooms.grabWindow(event.window, event.worldX, event.worldY)) return;
    if (event.window != null) arrange.startDrag(event.window, event);
    else selection.begin(event.worldX, event.worldY);
  }

  function dragWithMod(event: StagePointerEvent) {
    if (rooms.carry(event.worldX, event.worldY)) return;
    if (!selection.move(event.worldX, event.worldY)) arrange.moveDrag(event);
  }

  function releaseWithMod(event: StagePointerEvent) {
    if (rooms.letGo(event.worldX, event.worldY)) return;
    if (!selection.end()) arrange.endDrag(event);
  }

  function transitionOf(id: number): Transition {
    const inRoom = rooms.motionOf(id);
    if (inRoom) return inRoom;
    if (fan.dragging === id) return instant;
    if (poses?.has(id)) return motion.glide;
    if (swing?.window === id) return motion.pop;
    return arrange.motionOf(id);
  }

  function isLifted(id: number) {
    return rooms.held === id || arrange.held === id || swing?.window === id || (poses !== null && id === picked);
  }

  function renderWindow(id: number, box: Rectangle) {
    const fanned = poses?.has(id) ?? false;
    return (
      <ThemedCanvasWindow
        key={id}
        id={id}
        box={box}
        tilt={poses?.get(id)}
        transition={transitionOf(id)}
        focused={poses ? id === picked : id === focused}
        grabbed={arrange.grabbed === id || rooms.held === id}
        lifted={isLifted(id)}
        rice={rice}
        pal={pal}
        radius={radius}
        dimInactive={dimInactive}
        multiWindow={drawn.length > 1}
        spawnEffect={closingFx[id] ?? spawnEffect}
        opening={opening.has(id)}
        closing={id in closingFx}
        opacity={rooms.opacityOf(id)}
        onPress={fanned ? fan.press : undefined}
        onHover={fanned ? fan.hover : undefined}
        onRelease={fanned ? fan.release : undefined}
        onSelectTap={selectMode ? selection.toggle : undefined}
        onPickUp={(window, event) => {
          if (!rooms.grabWindow(window, event.worldX, event.worldY)) arrange.startDrag(window, event);
        }}
        onCarry={(event) => {
          if (!rooms.carry(event.worldX, event.worldY)) arrange.moveDrag(event);
        }}
        onLetGo={(event) => {
          if (!rooms.letGo(event.worldX, event.worldY)) arrange.endDrag(event);
        }}
        onResizeStart={rooms.roomOf(id) ? ignore : arrange.startResize}
        onResize={(window, event) => {
          if (!rooms.resize(window, event)) arrange.resize(window, event);
        }}
        onResizeEnd={(window, event) => {
          if (!rooms.resize(window, event)) arrange.endResize(window, event);
        }}
      />
    );
  }

  const inStrip = new Set(rooms.strips.flatMap((strip) => [...strip.windows.keys()]));
  const extraMinimap = useMemo(() => {
    const m = new Map<string, Rectangle>();
    if (latencyOn) m.set("latency", latencyBox);
    return m;
  }, [latencyOn, latencyBox]);

  return (
    <>
      {/* Layer 0: Fixed 4K Wallpaper breathing softly behind the Infinite Canvas */}
      {pal.src && (
        <Screen output={output.name}>
          <Image src={pal.src} width={output.width} height={output.height} fit="cover" interactive={false} />
          <Rect x={0} y={0} width={output.width} height={output.height} fill={pal.scrim} interactive={false} />
        </Screen>
      )}

      {/* Layer 1: Infinite Canvas Camera + Dot Plane + Rooms + Windows + Selection + Guides */}
      <Camera output={output.name} minZoom={0.12} maxZoom={3.5} transition={cameraMotion} />
      <Background
        fill={pal.src ? `${pal.surface}a6` : pal.surface}
        grid={{
          kind: "dots",
          color: pal.src ? `${pal.primary}46` : `${pal.outline}38`,
          spacing: 28,
          size: 1.25,
        }}
        pan={rooms.entered === null && !selectMode}
        cursor={selectMode ? "crosshair" : rooms.entered === null ? "grab" : inNiriRoom ? "grab" : "default"}
        onPointerDown={(event: StagePointerEvent) => {
          if (event.button === 273) {
            onContextMenu(Math.round(event.screenX), Math.round(event.screenY));
            return;
          }
          onDismissMenu();
          if (selectMode) selection.begin(event.worldX, event.worldY);
          else if (inNiriRoom) niriBgSwipe.onPointerDown(event);
        }}
        onPointerMove={(event: StagePointerEvent) => {
          if (selectMode) selection.move(event.worldX, event.worldY);
          else if (inNiriRoom) niriBgSwipe.onPointerMove(event);
        }}
        onPointerUp={() => {
          if (selectMode) selection.end();
          else if (inNiriRoom) niriBgSwipe.onPointerUp();
        }}
      />

      {/* Optional 3D Latency Ridgeline Panel on the Canvas */}
      {latencyOn && (
        <LatencyRidgelinePanel
          box={latencyBox}
          rice={rice}
          pal={pal}
          radius={radius}
          dragging={draggingLatency}
          onStartMove={(e) => {
            setDraggingLatency(true);
            latencyDragRef.current = { startWorldX: e.worldX, startWorldY: e.worldY, startBox: latencyBox };
          }}
          onMove={(e) => {
            const st = latencyDragRef.current;
            if (!st) return;
            setLatencyBox({
              ...st.startBox,
              x: Math.round(st.startBox.x + (e.worldX - st.startWorldX)),
              y: Math.round(st.startBox.y + (e.worldY - st.startWorldY)),
            });
          }}
          onEndMove={() => {
            latencyDragRef.current = null;
            setDraggingLatency(false);
          }}
        />
      )}

      {/* Room Frames (Hyprland & Niri worlds living right on the Infinite Canvas!) */}
      <RoomFrames rooms={rooms} />

      {/* Niri Rooms' Windows inside their scrolling strips */}
      {rooms.strips.map((strip) => (
        <RoomStrip key={`strip-${strip.room.id}`} rooms={rooms} strip={strip}>
          {drawn.filter((id) => strip.windows.has(id)).map((id) => renderWindow(id, strip.windows.get(id)!))}
        </RoomStrip>
      ))}

      {/* Free Canvas & Hyprland Room Windows */}
      {drawn.filter((id) => !inStrip.has(id)).map((id) => {
        const b = boxes.get(id);
        return b ? renderWindow(id, b) : null;
      })}

      {/* Selection Boxes, Selected Rings, Stack Pills & Drop Targets */}
      <Selection
        places={shown}
        selected={selection.ids}
        box={selection.box}
        stacks={withPills}
        dropTarget={arrange.dropTarget}
        dropping={arrange.dropping}
        leaving={arrange.leaving}
        motionOf={arrange.motionOf}
        onPickUpStack={arrange.startDrag}
        onOpenStack={openStack}
        onCycleStack={cycleStack}
        onSpreadStack={spreadStack}
        onCarry={arrange.moveDrag}
        onLetGo={arrange.endDrag}
      />

      {/* Magnetic Alignment & Gap Guides */}
      <Guides guides={arrange.guides} />

      {/* Room Headers (Enter, Leave, Switch Hypr<->Niri, Ungroup, Drag whole room!) */}
      <RoomHeaders rooms={rooms} />

      {/* Selection Menu: Stack into Deck, Make Hyprland Room, or Make Niri Room! */}
      {selection.ids.size > 0 && !selection.box && (() => {
        const bounds = boundsOf(selection.ids, shown);
        return (
          bounds && (
            <SelectionMenu
              windows={[...selection.ids]}
              bounds={bounds}
              onStack={stackSelection}
              onPick={makeRoom}
              onDismiss={() => {
                selection.clear();
                setSelectMode(false);
              }}
            />
          )
        );
      })()}

      {/* Screen-Pinned Minimap & Canvas HUD Pill (hides HUD pill when inside a room so RoomTouchBar shines!) */}
      {!overviewOpen && (
        <Screen output={output.name}>
          <CanvasMinimap
            output={output}
            insets={insets}
            rice={rice}
            pal={pal}
            places={boxes}
            showpiecePlaces={extraMinimap}
            focusedId={focused}
          />
          {rooms.entered === null && (
            <CanvasHudPill
              output={output}
              insets={insets}
              rice={rice}
              pal={pal}
              selectMode={selectMode}
              guidesEnabled={settings.snapping}
              magnetEnabled={settings.magnet}
              latencyOn={latencyOn}
              onToggleSelect={toggleSelectMode}
              onZoomStep={zoomStep}
              onResetZoom={resetZoom}
              onFitAll={() => fitAll(false)}
              onTidyGrid={tidyAll}
              onToggleGuides={toggleGuides}
              onToggleMagnet={toggleMagnet}
              onToggleLatency={toggleLatency}
              onSpawnWindow={onSpawnTerminal}
            />
          )}
        </Screen>
      )}

      {/* Entered Room Touch/Action Dock (columns, workspaces, layout toggle, Leave!) */}
      <RoomTouchBar rooms={rooms} output={output} onToggleHyprLayout={() => roomKey("T")} />

      {/* Native Pointer, Wheel & Touchpad Bindings */}
      {dragModifiers.map((modifiers) => (
        <PointerBinding
          key={`mod-drag-${modifiers.join("+")}`}
          button="left"
          modifiers={modifiers}
          onDown={pressWithMod}
          onMove={dragWithMod}
          onUp={releaseWithMod}
        />
      ))}
      <PointerBinding button="right" modifiers="super" action="resize" />
      <PointerBinding button="right" modifiers="alt" action="resize" />
      <PointerBinding button="middle" action="pan" />

      {rooms.entered === null ? (
        <>
          <WheelBinding modifiers="super" action="zoom" />
          <WheelBinding modifiers="ctrl" action="zoom" />
          <GestureBinding gesture="pinch" fingers={2} action="zoom" />
          <GestureBinding gesture="swipe" fingers={3} action="pan" />
        </>
      ) : (
        <RoomGestures rooms={rooms} />
      )}

      {/* Full Canvas World Keyboard Shortcuts (Rooms, Decks, Fanning, Magnet, Guides, Undo, Presets!) */}
      <Shortcut keys="Super+0" onPress={() => fitAll(false)} />
      <Shortcut keys="Ctrl+0" onPress={resetZoom} />
      <Shortcut keys="Super+minus" onPress={() => zoomStep(1 / 1.2)} />
      <Shortcut keys="Super+equal" onPress={() => zoomStep(1.2)} />
      <Shortcut keys="Super+c" onPress={() => focused !== null && flyTo(focused, 1)} />
      <Shortcut keys="Super+g" onPress={toggleGuides} />
      <Shortcut keys="Super+e" onPress={enterOrLeave} />
      <Shortcut keys="Super+Escape" onPress={() => rooms.leave()} />
      <Shortcut keys="Super+t" onPress={() => roomKey("T")} />
      <Shortcut keys="Super+f" onPress={() => roomKey("F")} />
      <Shortcut keys="Super+s" onPress={stackOrSpread} />
      <Shortcut keys="Super+x" onPress={toggleLatency} />
      <Shortcut keys="Alt+Tab" repeat onPress={() => fanStack(1)} />
      <Shortcut keys="Alt+Shift+ISO_Left_Tab" repeat onPress={() => fanStack(-1)} />
      <Shortcut keys="Super+m" onPress={toggleMagnet} />
      <Shortcut keys="Super+Shift+m" onPress={cycleMagnetStrength} />
      <Shortcut keys="Super+Shift+z" onPress={undo} />
      <Shortcut keys="Super+a" onPress={tidyAll} />
      <Shortcut keys="Ctrl+Alt+a" onPress={tidyAll} />
      {presetKeys.map(([key, preset]) => (
        <Shortcut key={preset} keys={`Ctrl+Alt+${key}`} onPress={() => tilePreset(preset)} />
      ))}
      {arrangements.map((columns) => (
        <Shortcut key={columns} keys={`Ctrl+Alt+${columns}`} onPress={() => arrangeColumns(columns)} />
      ))}
      {arrowKeys.map((key) => (
        <Shortcut key={`c-focus-${key}`} keys={`Super+${key}`} onPress={() => focusToward(key)} />
      ))}
      {arrowKeys.map((key) => (
        <Shortcut key={`c-move-${key}`} keys={`Super+Shift+${key}`} onPress={() => moveInRoom(key)} />
      ))}
      <Shortcut keys="Super+Page_Up" onPress={() => niriWorkspace("focus", -1)} />
      <Shortcut keys="Super+Page_Down" onPress={() => niriWorkspace("focus", 1)} />
      <Shortcut keys="Super+Ctrl+Up" onPress={() => niriWorkspace("moveColumn", -1)} />
      <Shortcut keys="Super+Ctrl+Down" onPress={() => niriWorkspace("moveColumn", 1)} />
      <Shortcut keys="Super+Ctrl+Page_Up" onPress={() => niriWorkspace("moveColumn", -1)} />
      <Shortcut keys="Super+Ctrl+Page_Down" onPress={() => niriWorkspace("moveColumn", 1)} />
      <Shortcut keys="Super+Shift+Page_Up" onPress={() => niriWorkspace("move", -1)} />
      <Shortcut keys="Super+Shift+Page_Down" onPress={() => niriWorkspace("move", 1)} />
      {/* Last, so Niri room keys win when inside/focused on a Niri room! */}
      {niriRoom && <NiriRoomKeys rooms={rooms} room={niriRoom} />}
    </>
  );
}
