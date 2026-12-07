/**
 * The desktop's dock, after Omarchy's plugins/dock: a shelf of apps centred at
 * the bottom of the screen, the apps button first (the app grid), then the
 * pinned apps, then those running that are not pinned. Apps are drawn in full,
 * running or not, as Omarchy draws them; one launched from here pulses until
 * its window comes. A click brings an app's window forward, round its windows
 * on more clicks (or opens one, for apps that want a new window each time);
 * the middle button opens another; the right one has the app's menu, and on
 * the apps button the dock's own. An icon dragged along the dock moves it
 * there and pins it.
 *
 * As it comes it is out on an empty workspace and slides away once there is a
 * window, back while the pointer is at the screen's bottom; a maximized window
 * sends it away too, and a fullscreen one covers it. It floats over windows
 * and reserves no space, as Omarchy's reserves none. A phone has Dock.tsx.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box,
  close,
  Group,
  Image,
  instant,
  launch,
  Preload,
  Rect,
  scale,
  Screen,
  Shortcut,
  Text,
  tween,
  useFeature,
  type Motion,
  type StagePointerEvent,
} from "proscenium";
import { launchApplication, largeIconFile } from "../lib/system/applications.js";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas } from "./Canvas.js";
import { config, type DockBackground, type DockVisibility } from "./config.js";
import { useWorkspaces } from "./Desk.js";
import {
  buildItems,
  dropIndex as landingIndex,
  entryForAppId,
  orderItems,
  orderKeepsPins,
  orderWithKeyAt,
  pickClickWindow,
  pinsInOrder,
  standInKey,
  useMinimized,
  type DockItem,
  type DockWindow,
} from "./dockModel.js";
import { useInstalled, type Application } from "./Launcher.js";
import { installed as installedProgram } from "./launcher/actions.js";
import { layoutOf, stripOf, useSetLayout, type Layout } from "./layouts.js";
import { useLocked } from "./Lock.js";
import { useSession } from "./session.js";
import { frosted } from "./shaders.js";
import { alpha, easeOut, useLook, type Look } from "./style.js";
import { openTerminal } from "./terminal.js";
import type { Palette } from "./themes.js";
import { Card, Icon } from "./ui.js";

/** Omarchy's OutCubic, which the dock's hover and slide ease on. */
const outCubic: [number, number, number, number] = [0.33, 1, 0.68, 1];

/** Hover: 1.15 over 120 ms, growing from the screen's edge (DockWindow.qml:796-799). */
const hoverScale = 1.15;
/** An app that is starting pulses down to this and back, 500 ms each way, until its window comes or 10 s pass. */
const pulseOpacity = 0.7;
const launchTimeout = 10000;
/** How long an auto-hidden dock waits after the pointer leaves before it goes. */
const hideDelay = 150;

/** The dock's sizes, after DockWindow.qml:80-92 at font size 12. */
export interface DockMetrics {
  /** From the screen's edge to the slots. */
  gap: number;
  icon: number;
  /** Around an icon in its slot. */
  inset: number;
  slot: number;
  /** A slot's height, the edge's gap included. */
  cell: number;
  /** The shelf: inset from the slots across, past them along, its corners. */
  shelfInset: number;
  shelfPast: number;
  shelfRadius: number;
}

export function dockMetrics(look: Look): DockMetrics {
  const icon = look.px(36);
  const inset = look.space.md;
  const slot = icon + inset * 2;
  return {
    gap: look.space.xs,
    icon,
    inset,
    slot,
    cell: slot + look.space.xs,
    shelfInset: inset - look.space.sm,
    shelfPast: look.space.xxs,
    shelfRadius: Math.round(slot * 0.2),
  };
}

/** Starts the app with desktop id ID: the shell's own terminal and browser for Omarchy's Terminal and Browser. */
export function launchApp(id: string, theme: Palette): void {
  if (id === "omarchy-terminal") openTerminal(theme);
  else if (id === "omarchy-browser") launch([installedProgram(config.browser)]);
  else launchApplication(id);
}

/** An app's icon file for drawing large, or null for the fallback glyph. */
const iconOf = (entry: Application | undefined) => (entry ? largeIconFile(entry.icon) : null);

type Menu = { kind: "app"; key: string } | { kind: "apps" };
type Submenu = "" | "layout" | "visibility" | "background";

export function DesktopDock() {
  const look = useLook();
  if (look.touch) return null;
  return <Dock />;
}

function Dock() {
  const look = useLook();
  const session = useSession();
  const meta = useMeta();
  const canvas = useCanvas();
  const workspaces = useWorkspaces();
  const locked = useLocked();
  const minimized = useMinimized();
  const installed = useInstalled();
  const setLayout = useSetLayout();
  const m = dockMetrics(look);
  const { output, dock: settings } = session;
  const { visibility, background } = settings;

  // ---------------------------------------------------------------- items

  const byId = useMemo(() => new Map(installed.map((entry) => [entry.id, entry])), [installed]);
  const pins = settings.pinned;
  // A pinned app that is not installed has nothing to launch: it is left out until it is.
  const pinned = useMemo(() => pins.filter((id) => byId.has(id)), [pins, byId]);
  const [order, setOrder] = useState<string[]>([]);
  const minimizedSet = new Set(minimized.windows);

  const windows: DockWindow[] = [];
  const ids = new Set([...[...meta.windows.keys()].filter((id) => meta.present.has(id)), ...minimized.windows]);
  for (const id of [...ids].sort((a, b) => a - b)) {
    const info = meta.windows.get(id);
    if (!info || !info.appId) continue;
    const isMinimized = minimizedSet.has(id);
    // A dialog belongs to its parent's window, unless it is minimized: the dock is then the only way back to it.
    if (info.parent !== null && !isMinimized) continue;
    const room = meta.state.roomOf[id];
    const entry = entryForAppId(info.appId, installed);
    windows.push({
      id,
      key: entry ? standInKey(entry.id, entry.categories ?? [], pinned) : info.appId,
      hasEntry: !!entry,
      room: isMinimized || room === undefined || room === canvas.room ? -1 : room,
      minimized: isMinimized,
      focused: meta.focused === id,
    });
  }
  const sessionOrder = orderKeepsPins(order, pinned) ? order : [];
  const items = orderItems(buildItems(pinned, windows), sessionOrder);
  const shownKeys = items.map((item) => item.key);
  // Every icon the shelf draws, kept while it is up: a dozen at 36 pixels cost about 60 kilobytes (4 bytes x side^2 each).
  const preloads = useFeature("image-preload");
  const held = items.flatMap((item) => iconOf(byId.get(item.key)) ?? []);

  // ---------------------------------------------------------------- when it is out

  const room = meta.activeRoom;
  const here = workspaces.list.find((each) => each.active);
  const occupied = (here?.windows ?? 0) > 0;
  const maximized = room !== null && !canvas.on && isMaximized(meta.worldOf(room), meta.windowsOf(room));
  // Until the apps are read it would show the apps button alone, and then grow under the eye.
  const present = visibility !== "off" && !canvas.on && !locked && room !== null && installed.length > 0;
  const shown = present && !workspaces.fullscreen;
  const autohide = visibility === "hidden" || maximized || (visibility === "first-app" && occupied);

  const [menu, setMenu] = useState<Menu | null>(null);
  const [submenu, setSubmenu] = useState<Submenu>("");
  const [revealed, setRevealed] = useState(false);
  const [drag, setDrag] = useState<{ index: number; offset: number; drop: number } | null>(null);
  const hover = useRef({ body: false, edge: false });
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tucked = autohide && !(revealed || menu !== null || drag !== null);

  const scheduleHide = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      if (!hover.current.body && !hover.current.edge) setRevealed(false);
    }, hideDelay);
  };
  useEffect(() => () => void (hideTimer.current && clearTimeout(hideTimer.current)), []);
  // A change of mode starts it tucked, as Omarchy's does; and a dock that is not shown keeps no menu.
  useEffect(() => setRevealed(false), [autohide]);
  useEffect(() => {
    if (shown) return;
    setMenu(null);
    setRevealed(false);
  }, [shown]);
  // Anything opened over the desktop takes the menu away.
  useEffect(() => {
    if (session.surface) closeMenu();
  }, [session.surface]);

  // Auto-hide slides, but only on the workspace it was already out on: arriving with a switch of workspace
  // it is where it belongs at once, as Omarchy's.
  const lastRoom = useRef(room);
  const switched = lastRoom.current !== room;
  useEffect(() => {
    lastRoom.current = room;
  });
  const tuck = tucked ? m.cell : 0;
  const slide: Motion = switched || look.reduced ? instant : tween(tucked ? 0.156 : 0.18, outCubic);

  // The shelf: glassy by its mode, or for "auto" once the workspace has a window. A dock on its way out keeps
  // the look it had, so the window that sends it away does not flash a shelf onto it as it goes.
  const glassy = background === "glassy" || (background === "auto" && occupied);
  const shelfWas = useRef(glassy);
  const shelf = glassy && tucked && !switched ? shelfWas.current : glassy;
  useEffect(() => {
    shelfWas.current = shelf;
  });

  // ---------------------------------------------------------------- launching

  const [launches, setLaunches] = useState<Readonly<Record<string, { at: number; windows: number }>>>({});
  const counts = new Map(items.map((item) => [item.key, item.windows.length]));
  const countKey = items.map((item) => `${item.key}:${item.windows.length}`).join();
  const settle = () =>
    setLaunches((all) => {
      const now = Date.now();
      const next = Object.fromEntries(
        Object.entries(all).filter(([key, launch]) => (counts.get(key) ?? 0) <= launch.windows && now - launch.at <= launchTimeout),
      );
      return Object.keys(next).length === Object.keys(all).length ? all : next;
    });
  useEffect(settle, [countKey]);
  const launching = Object.keys(launches).length > 0;
  useEffect(() => {
    if (!launching) return;
    const timer = setInterval(settle, 1000);
    return () => clearInterval(timer);
  }, [launching, countKey]);
  // A bar panel opening ends every pulse.
  useEffect(() => {
    if (session.surface?.kind === "popup" && launching) setLaunches({});
  }, [session.surface]);

  // ---------------------------------------------------------------- actions

  function launchItem(item: DockItem) {
    if (!byId.has(item.key)) return;
    setLaunches((all) => ({ ...all, [item.key]: { at: Date.now(), windows: item.windows.length } }));
    launchApp(item.key, session.theme);
  }

  function activate(item: DockItem) {
    const mode = byId.get(item.key)?.dockClick ?? "";
    const index = pickClickWindow(mode, item.windows, room ?? -1);
    if (index < 0) return launchItem(item);
    const window = item.windows[index]!;
    if (window.minimized) minimized.restore(window.id);
    else meta.reveal(window.id);
  }

  function quit(item: DockItem) {
    for (const window of item.windows) close(window.id);
  }

  /** Moves KEY to slot INDEX of the dock's order, pinning it there; the pins are saved in the new order. */
  function placeAt(key: string, index: number) {
    const next = orderWithKeyAt(shownKeys, key, index);
    setOrder(next);
    session.setDock({ pinned: pinsInOrder(next, new Set([...pins, key]), pins) });
  }

  function setPinned(key: string, pin: boolean) {
    if (pin) placeAt(key, shownKeys.length);
    else session.setDock({ pinned: pins.filter((other) => other !== key) });
  }

  function closeMenu() {
    setMenu(null);
    setSubmenu("");
    if (autohide) scheduleHide();
  }

  // ---------------------------------------------------------------- layout

  const count = items.length + 1;
  const width = count * m.slot;
  const bodyX = Math.round((output.width - width) / 2);
  const bodyY = output.height - m.cell + tuck;
  const moving = look.motion.window;
  const shiftOf = (index: number) => {
    if (!drag) return 0;
    if (index === drag.index) return drag.offset;
    if (drag.index < index && index <= drag.drop) return -m.slot;
    if (drag.drop <= index && index < drag.index) return m.slot;
    return 0;
  };

  const menuItem = menu?.kind === "app" ? items.find((item) => item.key === menu.key) : undefined;
  const menuSlot = menu?.kind === "app" ? shownKeys.indexOf(menu.key) + 1 : 0;

  const edgeMargin = Math.round((m.slot + m.gap) / 2);
  const edgeDepth = tucked ? (m.gap + look.space.xxs) * 2 : m.gap + m.slot + edgeMargin;

  return (
    <Screen>
      {menu && <Shortcut keys="Escape" onPress={closeMenu} />}
      {/* A press anywhere off the menu closes it, as Omarchy's focus grab does. */}
      {menu && shown && (
        <Rect x={0} y={0} width={output.width} height={output.height} fill={alpha(look.color.background, 0)} onPointerDown={closeMenu} />
      )}
      {/* The zone that brings an auto-hidden dock back and keeps it out: a strip along the edge past both ends,
          and once out, around the dock by half its depth. */}
      {shown && autohide && (
        <Rect
          x={bodyX - edgeMargin}
          y={output.height - edgeDepth}
          width={width + edgeMargin * 2}
          height={edgeDepth}
          fill={alpha(look.color.background, 0)}
          onPointerEnter={() => {
            hover.current.edge = true;
            setRevealed(true);
          }}
          onPointerLeave={() => {
            hover.current.edge = false;
            scheduleHide();
          }}
        />
      )}
      {/* A tucked dock is off the screen, and an icon not drawn for a while gives up its texture: the first
          frame of the next reveal would upload them all and stall the slide. The compositor keeps them
          when asked to preload; failing that, a pixel of each, all but transparent, keeps them drawn. */}
      {shown && preloads && <Preload sources={held} size={m.icon} />}
      {shown && !preloads && tucked && (
        <Group x={bodyX} y={output.height - 1} opacity={0.004} interactive={false}>
          {items.map((item) => {
            const image = iconOf(byId.get(item.key));
            return image && <Image key={item.key} src={image} width={1} height={1} />;
          })}
        </Group>
      )}
      <Group
        x={0}
        y={0}
        opacity={shown ? 1 : 0}
        interactive={shown}
        transition={{ opacity: shown ? look.motion.fade : look.motion.fadeOut }}
      >
        <Group x={bodyX} y={bodyY} width={width} height={m.cell} transition={{ x: moving, y: slide }}>
          <Shelf on={shelf} width={width} />
          <Group
            width={width}
            height={m.cell}
            onPointerEnter={() => (hover.current.body = true)}
            onPointerLeave={() => {
              hover.current.body = false;
              if (autohide) scheduleHide();
            }}
          >
            <AppsSlot
              onPress={() => {
                closeMenu();
                session.toggle({ kind: "apps" });
              }}
              onMenu={() => {
                setSubmenu("");
                setMenu({ kind: "apps" });
              }}
              lifted={false}
            />
            {items.map((item, index) => (
              <AppSlot
                key={item.key}
                x={(index + 1) * m.slot + shiftOf(index)}
                image={iconOf(byId.get(item.key))}
                lifted={drag?.index === index}
                // While a drag is on, the others step aside in 150 ms; the dragged one follows the pointer.
                motion={drag?.index === index ? instant : tween(0.15, easeOut)}
                launching={launches[item.key] !== undefined && !look.reduced}
                onPress={(button) => {
                  closeMenu();
                  if (button === "middle") launchItem(item);
                  else activate(item);
                }}
                onMenu={() => setMenu({ kind: "app", key: item.key })}
                onDrag={(offset, ended) => {
                  if (ended) {
                    const drop = landingIndex(index, offset, m.slot, items.length);
                    setDrag(null);
                    if (drop !== index) placeAt(item.key, drop);
                    return;
                  }
                  if (menu) closeMenu();
                  setDrag({ index, offset, drop: landingIndex(index, offset, m.slot, items.length) });
                }}
              />
            ))}
          </Group>
        </Group>
      </Group>
      {menu && shown && menu.kind === "app" && menuItem && (
        <AppMenu
          key={`app:${menu.key}`}
          center={bodyX + menuSlot * m.slot + m.slot / 2}
          bottom={output.height - m.cell - m.gap}
          item={menuItem}
          hasEntry={byId.has(menuItem.key)}
          onNewWindow={() => {
            launchItem(menuItem);
            closeMenu();
          }}
          onPin={() => {
            setPinned(menuItem.key, !menuItem.pinned);
            closeMenu();
          }}
          onQuit={() => {
            quit(menuItem);
            closeMenu();
          }}
        />
      )}
      {menu && shown && menu.kind === "apps" && (
        <SettingsMenu
          key="apps"
          center={bodyX + m.slot / 2}
          bottom={output.height - m.cell - m.gap}
          submenu={submenu}
          onSubmenu={setSubmenu}
          layout={room !== null ? layoutOf(meta.worldOf(room)) : null}
          visibility={visibility}
          background={background}
          onLayout={(layout) => {
            if (room !== null) setLayout(room, layout);
            closeMenu();
          }}
          onVisibility={(next) => {
            session.setDock({ visibility: next });
            closeMenu();
          }}
          onBackground={(next) => {
            session.setDock({ background: next });
            closeMenu();
          }}
        />
      )}
    </Screen>
  );
}

/** Whether a maximized window is on the workspace of WORLD (Hyprland's maximized, a strip's maximized column). */
function isMaximized(world: ReturnType<ReturnType<typeof useMeta>["worldOf"]>, windows: readonly number[]): boolean {
  if (world.kind === "hypr") return world.state.maximized !== null && windows.includes(world.state.maximized);
  return (stripOf(world)?.columns ?? []).some((column) => column.sizing === "maximized");
}

// ---------------------------------------------------------------- the shelf

/**
 * The see-through shelf the icons stand on: the theme's background at 0.35,
 * frosted behind (Omarchy's dock-glassy blur) unless config.glass is off. It
 * wraps the icons, not their slots, so it is slim and clear of the edge, with
 * a little more room past the ends than across.
 */
function Shelf({ on, width }: { on: boolean; width: number }) {
  const look = useLook();
  const m = dockMetrics(look);
  const shaders = useMemo(() => (look.glass ? [frosted(look, look.color.background, 0.35)] : undefined), [look]);
  return (
    <Rect
      x={-m.shelfPast}
      y={m.shelfInset}
      width={width + m.shelfPast * 2}
      height={m.slot - m.shelfInset * 2}
      radius={m.shelfRadius}
      fill={alpha(look.color.background, look.glass ? 0 : 0.35)}
      shaders={shaders}
      opacity={on ? 1 : 0}
      interactive={false}
      transition={{ default: look.motion.window, opacity: look.motion.popupIn, fill: look.motion.theme }}
    />
  );
}

// ---------------------------------------------------------------- slots

type Button = "left" | "middle";

interface SlotPointer {
  onPress: (button: Button) => void;
  onMenu: () => void;
  /** The pointer has carried a press along the dock by OFFSET pixels; ENDED once it lets go. */
  onDrag?: (offset: number, ended: boolean) => void;
}

/**
 * A slot's hit area and hover: the whole slot, the edge's gap included, so the
 * pointer at the screen's edge is on it. Hover is immediate; a press that
 * travels 6 pixels along the dock is a drag, not a click.
 */
function useSlotPointer({ onPress, onMenu, onDrag }: SlotPointer) {
  const look = useLook();
  const [hovered, setHovered] = useState(false);
  const press = useRef<{ x: number; button: number; dragging: boolean } | null>(null);
  const threshold = look.px(6);
  const handlers = {
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => setHovered(false),
    onPointerDown: (event: StagePointerEvent) => {
      event.stopPropagation();
      press.current = { x: event.screenX, button: event.button ?? 272, dragging: false };
    },
    onPointerMove: (event: StagePointerEvent) => {
      const held = press.current;
      if (!held || held.button !== 272 || !onDrag) return;
      const offset = event.screenX - held.x;
      if (!held.dragging && Math.abs(offset) < threshold) return;
      held.dragging = true;
      onDrag(offset, false);
    },
    onPointerUp: (event: StagePointerEvent) => {
      const held = press.current;
      press.current = null;
      if (!held) return;
      if (held.dragging) return onDrag?.(event.screenX - held.x, true);
      // Let go off the slot, it is no click.
      const m = dockMetrics(look);
      if (event.localX < 0 || event.localY < 0 || event.localX > m.slot || event.localY > m.cell) return;
      if (held.button === 273) onMenu();
      else if (held.button === 274) onPress("middle");
      else onPress("left");
    },
  };
  return { hovered, handlers };
}

/** An icon's scale and where it grows from: the screen's edge. */
function iconTransform(look: Look, big: boolean) {
  return {
    transform: scale(big ? hoverScale : 1),
    originX: 0.5,
    originY: 1,
    transition: { transform: look.reduced ? instant : tween(0.12, outCubic) },
  };
}

interface AppSlotProps {
  x: number;
  image: string | null;
  lifted: boolean;
  motion: Motion;
  launching: boolean;
  onPress: (button: Button) => void;
  onMenu: () => void;
  onDrag: (offset: number, ended: boolean) => void;
}

function AppSlot({ x, image, lifted, motion, launching, onPress, onMenu, onDrag }: AppSlotProps) {
  const look = useLook();
  const m = dockMetrics(look);
  const { hovered, handlers } = useSlotPointer({ onPress, onMenu, onDrag });
  const big = hovered || lifted;
  // The slot comes and goes with the app: fading in where it lands, the others making room on the move.
  return (
    <Group
      x={x}
      y={0}
      width={m.slot}
      height={m.cell}
      initial={{ opacity: 0 }}
      exit={{ opacity: 0 }}
      transition={{ x: motion, opacity: look.motion.popupIn }}
      cursor="pointer"
      {...handlers}
    >
      {image ? (
        <Image
          src={image}
          x={m.inset}
          y={m.inset}
          width={m.icon}
          height={m.icon}
          fit="contain"
          interactive={false}
          {...iconTransform(look, big)}
          animate={
            launching
              ? { opacity: (t: number) => 1 - (1 - pulseOpacity) * pulse(t), duration: 1, iterations: Infinity }
              : null
          }
        />
      ) : (
        <Group x={m.inset} y={m.inset} width={m.icon} height={m.icon} interactive={false} {...iconTransform(look, big)}>
          <Box width={m.icon} height={m.icon} alignItems="center" justifyContent="center">
            <Icon icon="apps" size={28} />
          </Box>
        </Group>
      )}
    </Group>
  );
}

/** The pulse over one second: down on Omarchy's InOutSine for half of it, back up for the other half. */
function pulse(t: number): number {
  const half = t < 0.5 ? t * 2 : 2 - t * 2;
  return (1 - Math.cos(Math.PI * half)) / 2;
}

/**
 * The apps button: a drawn 3 × 3 grid of squares, which reads as "all apps" in
 * any icon theme and fills its slot like the icons beside it (DockWindow.qml:655-690).
 */
function AppsSlot({ onPress, onMenu, lifted }: { onPress: () => void; onMenu: () => void; lifted: boolean }) {
  const look = useLook();
  const m = dockMetrics(look);
  const { hovered, handlers } = useSlotPointer({ onPress: () => onPress(), onMenu });
  const square = Math.round(m.icon * 0.185);
  const spacing = Math.round(m.icon * 0.09);
  const span = square * 3 + spacing * 2;
  const start = Math.floor((m.icon - span) / 2);
  const corner = Math.max(1, Math.round(square * 0.2));
  return (
    <Group x={0} y={0} width={m.slot} height={m.cell} cursor="pointer" {...handlers}>
      <Group x={m.inset} y={m.inset} width={m.icon} height={m.icon} interactive={false} {...iconTransform(look, hovered || lifted)}>
        {Array.from({ length: 9 }, (_, index) => (
          <Rect
            key={index}
            x={start + (index % 3) * (square + spacing)}
            y={start + Math.floor(index / 3) * (square + spacing)}
            width={square}
            height={square}
            radius={corner}
            fill={look.color.text}
            transition={{ fill: look.reduced ? instant : tween(0.25, outCubic) }}
          />
        ))}
      </Group>
    </Group>
  );
}

// ---------------------------------------------------------------- menus

/** The rows of a dock menu: Omarchy's PopupMenuRow, 28 tall, the label 10 in, a mark at the end. */
export interface MenuRowSpec {
  label: string;
  /** "✓" on the choice in effect; "›" on a row that opens a submenu. */
  mark?: "check" | "submenu";
  highlighted?: boolean;
  onPress: () => void;
  onHover?: () => void;
}

/** A dock menu's width for ROWS: the widest row's label with room for its mark, and at least 140. */
export function menuWidth(look: Look, labels: readonly string[]): number {
  // The font is monospaced: a letter advances six tenths of its size.
  const widest = Math.max(...labels.map((label) => Math.ceil(label.length * look.type.body * 0.6)));
  const row = widest + look.size.controlPadX * 3 + look.type.body;
  return Math.max(look.px(140), row) + (look.space.sm + 1) * 2;
}

export function menuHeight(look: Look, rows: number): number {
  return rows * look.size.row + (look.space.sm + 1) * 2;
}

/**
 * A small menu card over the dock (Omarchy's BorderSurface with the popups'
 * colors: a 1-pixel edge, 4 of padding). It pops from the dock as a bar panel
 * does: 0.97 to 1 in 180 ms, and leaves in 120.
 */
export function MenuCard({ x, y, width, rows, origin = 1 }: { x: number; y: number; width: number; rows: readonly MenuRowSpec[]; origin?: number }) {
  const look = useLook();
  const padding = look.space.sm + 1;
  return (
    <Card
      variant="popup"
      x={x}
      y={y}
      width={width}
      height={menuHeight(look, rows.length)}
      padding={padding}
      border={{ width: 1, color: look.color.popupBorder }}
      transform={scale(1)}
      originX={0.5}
      originY={origin}
      initial={{ opacity: 0, transform: scale(0.97) }}
      exit={{ opacity: 0, transform: scale(0.97) }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(event: StagePointerEvent) => event.stopPropagation()}
    >
      {rows.map((row) => (
        <MenuRow key={row.label} {...row} />
      ))}
    </Card>
  );
}

function MenuRow({ label, mark, highlighted = false, onPress, onHover }: MenuRowSpec) {
  const look = useLook();
  const [hovered, setHovered] = useState(false);
  const lit = hovered || highlighted;
  return (
    <Box
      height={look.size.row}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      paddingX={look.size.controlPadX}
      radius={look.radius}
      fill={lit ? look.color.fillHover : alpha(look.color.text, 0)}
      cursor="pointer"
      transition={{ fill: look.motion.control }}
      onPointerEnter={() => {
        setHovered(true);
        onHover?.();
      }}
      onPointerLeave={() => setHovered(false)}
      onPointerUp={(event: StagePointerEvent) => {
        const box = event.currentTarget.layout;
        if (box && event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height) onPress();
      }}
    >
      <Text font={look.font} size={look.type.body} color={look.color.text} maxLines={1} flexShrink={1} interactive={false} transition={{ color: look.motion.theme }}>
        {label}
      </Text>
      <Box flexGrow={1} />
      {mark && (
        <Text
          font={look.font}
          size={look.type.body}
          color={mark === "check" ? look.color.accent : look.color.text}
          interactive={false}
          transition={{ color: look.motion.theme }}
        >
          {mark === "check" ? "✓" : "›"}
        </Text>
      )}
    </Box>
  );
}

/** Where a menu WIDTH wide goes, centred on CENTER above BOTTOM, kept on the screen. */
function placeMenu(look: Look, screen: number, center: number, width: number): number {
  const gap = look.space.xs;
  return Math.round(Math.max(gap, Math.min(screen - width - gap, center - width / 2)));
}

interface AppMenuProps {
  center: number;
  bottom: number;
  item: DockItem;
  hasEntry: boolean;
  onNewWindow: () => void;
  onPin: () => void;
  onQuit: () => void;
}

/** An app's menu: New Window while it runs, Keep in Dock or Remove from Dock, and Quit while it runs. */
function AppMenu({ center, bottom, item, hasEntry, onNewWindow, onPin, onQuit }: AppMenuProps) {
  const look = useLook();
  const { output } = useSession();
  const running = item.windows.length > 0;
  const rows: MenuRowSpec[] = [
    ...(hasEntry && running ? [{ label: "New Window", onPress: onNewWindow }] : []),
    ...(hasEntry ? [{ label: item.pinned ? "Remove from Dock" : "Keep in Dock", onPress: onPin }] : []),
    ...(running ? [{ label: "Quit", onPress: onQuit }] : []),
  ];
  if (rows.length === 0) return null;
  const width = menuWidth(
    look,
    rows.map((row) => row.label),
  );
  const height = menuHeight(look, rows.length);
  return <MenuCard x={placeMenu(look, output.width, center, width)} y={bottom - height} width={width} rows={rows} />;
}

const layoutChoices: readonly [Layout, string][] = [
  ["dwindle", "Tiling"],
  ["master", "Master"],
  ["floating", "Floating"],
  ["scroll", "Scrolling"],
];
const visibilityChoices: readonly [DockVisibility, string][] = [
  ["always", "Always on"],
  ["first-app", "First app hides"],
  ["hidden", "Always hidden"],
];
const backgroundChoices: readonly [DockBackground, string][] = [
  ["auto", "Auto"],
  ["glassy", "Glassy"],
  ["none", "Clear"],
];

interface SettingsMenuProps {
  center: number;
  bottom: number;
  submenu: Submenu;
  onSubmenu: (submenu: Submenu) => void;
  layout: Layout | null;
  visibility: DockVisibility;
  background: DockBackground;
  onLayout: (layout: Layout) => void;
  onVisibility: (visibility: DockVisibility) => void;
  onBackground: (background: DockBackground) => void;
}

/**
 * The apps button's menu: the workspace's layout, when the dock is out, and
 * its shelf, each opening its choices beside it, on hover as a menu bar's do
 * or on a press. The submenu overlaps the menu by its edge, so the two share
 * one line.
 */
function SettingsMenu(props: SettingsMenuProps) {
  const look = useLook();
  const { output } = useSession();
  const { submenu, onSubmenu } = props;
  const sections: [Exclude<Submenu, "">, string][] = [
    ["visibility", "Visibility"],
    ["background", "Background"],
  ];
  if (props.layout !== null) sections.unshift(["layout", "Layout"]);
  const rows: MenuRowSpec[] = sections.map(([id, label]) => ({
    label,
    mark: "submenu",
    highlighted: submenu === id,
    onPress: () => onSubmenu(id),
    onHover: () => onSubmenu(id),
  }));
  const choices: Record<Exclude<Submenu, "">, MenuRowSpec[]> = {
    layout: layoutChoices.map(([value, label]) => ({ label, mark: props.layout === value ? "check" : undefined, onPress: () => props.onLayout(value) })),
    visibility: visibilityChoices.map(([value, label]) => ({
      label,
      mark: props.visibility === value ? "check" : undefined,
      onPress: () => props.onVisibility(value),
    })),
    background: backgroundChoices.map(([value, label]) => ({
      label,
      mark: props.background === value ? "check" : undefined,
      onPress: () => props.onBackground(value),
    })),
  };
  // Every submenu is as wide as the widest choice of any, so none changes width as another opens.
  const all = Object.values(choices).flat();
  const width = menuWidth(
    look,
    rows.map((row) => row.label),
  );
  const subWidth = menuWidth(
    look,
    all.map((row) => row.label),
  );
  const height = menuHeight(look, rows.length);
  const x = placeMenu(look, output.width, props.center, width);
  const y = props.bottom - height;
  const open = submenu ? choices[submenu] : null;
  const at = sections.findIndex(([id]) => id === submenu);
  let sub: ReactNode = null;
  if (open) {
    const subHeight = menuHeight(look, open.length);
    const after = x + width - 1;
    const subX = after + subWidth <= output.width - look.space.xs ? after : x - subWidth + 1;
    const subY = Math.min(props.bottom - subHeight, y + at * look.size.row);
    sub = <MenuCard key={submenu} x={subX} y={subY} width={subWidth} rows={open} origin={0} />;
  }
  return (
    <>
      <MenuCard x={x} y={y} width={width} rows={rows} />
      {sub}
    </>
  );
}
