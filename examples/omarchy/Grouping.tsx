/**
 * Selecting on the canvas: Super+drag from the ground draws a box, with the
 * paper out or away. Let go, the box stays where it was drawn, and a strip by
 * it offers what to do with what is in it: Copy takes its picture; Send to
 * Claude takes its picture and opens Claude beside it, in a terminal, looking
 * at it (a sketch and a note drawn on the paper, a window, both); and the
 * windows it touches, which are marked, can be made a workspace of their own,
 * tiled or scrolling: the next number, and the view goes in with them. Marked
 * windows also move together (Canvas.tsx). Escape, a press on the ground or
 * the next stroke of the pen lets the selection go.
 */

import { homedir } from "node:os";
import { dirname, isAbsolute, relative } from "node:path";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  focus,
  getCamera,
  instant,
  PointerBinding,
  Rect,
  scale,
  Screen,
  translate,
  tween,
  useCamera,
  type CameraInfo,
  type Rectangle,
  type StagePointerEvent,
} from "proscenium";
import { usePaper } from "../canvas/paper/Paper.js";
import { union } from "../lib/geometry.js";
import { clearSpot } from "../meta/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import { usePointerOnBar } from "./Bar.js";
import { useCanvas } from "./Canvas.js";
import { shoot, snap } from "./Capture.js";
import { config } from "./config.js";
import { gridSpot } from "./Desk.js";
import { useLocked } from "./Lock.js";
import { useSession, useSurfaceIs } from "./session.js";
import { alpha, measureMonospace, useLook, type Look } from "./style.js";
import { openTerminal } from "./terminal.js";
import { Button, Card, cardBorderWidth, Label } from "./ui.js";

/** Where every window last showed, in the world: a window sent elsewhere starts from there. */
export const shownBoxes = new Map<number, Rectangle>();

const none: ReadonlySet<number> = new Set();
let selected = none;
const listeners = new Set<() => void>();
function select(next: ReadonlySet<number>) {
  selected = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The windows marked by the box being drawn, or waiting to be grouped. */
export function useSelected(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, () => selected);
}

/** The windows marked now, outside React: for a drag that starts on one of them. */
export function selectedNow(): ReadonlySet<number> {
  return selected;
}

/** A flag told to whoever listens for it. */
function flag() {
  let on = false;
  const heard = new Set<() => void>();
  return {
    set(next: boolean) {
      if (on === next) return;
      on = next;
      for (const listener of heard) listener();
    },
    use: () =>
      useSyncExternalStore(
        (listener) => {
          heard.add(listener);
          return () => heard.delete(listener);
        },
        () => on,
      ),
  };
}

const selecting = flag();
const shooting = flag();
const onStrip = flag();

/** Whether there is a selection: Escape then lets it go instead of reaching the paper or the window with the keyboard. */
export function useMarking(): boolean {
  return selecting.use();
}

/** Whether a selection's picture is being taken: what the shell draws over the canvas steps out of it. */
export function useSelectionShot(): boolean {
  return shooting.use();
}

let cancelOpen: (() => void) | null = null;
let hold: (() => void) | null = null;
let offerAt: ((boxes: ReadonlyMap<number, Rectangle>) => void) | null = null;

/** Lets a selection go, if there is one: false when there was none, for Escape to do what it otherwise does. */
export function cancelGrouping(): boolean {
  if (!cancelOpen) return false;
  cancelOpen();
  return true;
}

/** Puts the offer away while the marked windows are moved; the marks stay on them. */
export function holdOffer(): void {
  hold?.();
}

/** Offers again to group the marked windows, now at BOXES. */
export function offerMarked(boxes: ReadonlyMap<number, Rectangle>): void {
  offerAt?.(boxes);
}

function intersects(a: Rectangle, b: Rectangle) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

interface Offer {
  /** Which offer this is: each comes in anew. */
  serial: number;
  /** The box that was drawn, on the canvas; null once the marked windows have been moved out of it. */
  region: Rectangle | null;
  /** The windows it marked. */
  windows: number[];
  /** Put away while the marked windows are moved. */
  held: boolean;
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** A box drawn smaller than this on screen, each way, with no window in it, was a press, not a selection. */
const least = 12;

/** BOX of the canvas as CAMERA shows it on a screen of SIZE. */
function onScreen(box: Rectangle, camera: CameraInfo, size: { width: number; height: number }): Rectangle {
  return {
    x: (box.x - camera.x) * camera.zoom + size.width / 2,
    y: (box.y - camera.y) * camera.zoom + size.height / 2,
    width: box.width * camera.zoom,
    height: box.height * camera.zoom,
  };
}

/** The strip's sizes: its buttons are as wide as their words, so it is placed by its middle before it is laid out. */
function stripMeasures(look: Look, offer: Offer) {
  const pad = look.size.toolbarPad;
  const gap = look.size.toolbarGap;
  const border = cardBorderWidth("popup");
  // A little over the words' own width: a label a hair short of its words is cut.
  const text = (words: string) => measureMonospace(words, look.type.body) + look.px(6);
  const button = (words: string) => 2 * look.size.controlPadX + Math.round(look.px(14) * 1.25) + look.space.md + text(words);
  const widths = { copy: button("Copy"), claude: button("Send to Claude"), tiles: button("Tiles"), scroll: button("Scroll") };
  // One window alone is no group: the offer is for two and more.
  const group = offer.windows.length > 1 ? `Group ${offer.windows.length} as` : "";
  const grouping = group ? text(group) + gap + widths.tiles + gap + widths.scroll : 0;
  const picture = offer.region ? widths.copy + gap + widths.claude : 0;
  const rule = picture && grouping ? 2 * gap + 1 : 0;
  return { pad, border, gap, widths, group, groupWidth: group ? text(group) : 0, width: picture + rule + grouping + 2 * (pad + border), height: look.size.control + 2 * (pad + border) };
}

/** The box being drawn on the canvas, the selection it leaves and the strip offered with it; and Super+drag out there. */
export function GroupSelection() {
  const meta = useMeta();
  const look = useLook();
  const session = useSession();
  const canvas = useCanvas();
  const paper = usePaper();
  const { outputs, present, size, state, dispatch, addRoom } = meta;
  const [band, setBand] = useState<Rectangle | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [taking, setTaking] = useState(false);
  const [flash, setFlash] = useState<{ serial: number; box: Rectangle } | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const serial = useRef(0);
  const pointerOnStrip = onStrip.use();
  const pointerOnBar = usePointerOnBar();
  const locked = useLocked();
  // On the canvas only whether anything is open, and whether it is the paper: what else opens draws nothing here again.
  const over = useSurfaceIs((surface) => (!canvas.on || surface === null ? null : surface.kind === "paper" ? "paper" : "other"));
  const drawing = over === "paper";
  const output = outputs[0];

  function cancel() {
    from.current = null;
    setBand(null);
    setOffer(null);
    setTaking(false);
    select(none);
  }

  const open = band !== null || offer !== null || selected.size > 0;
  useEffect(() => {
    selecting.set(open);
    if (!open) return;
    cancelOpen = cancel;
    hold = () => setOffer((before) => (before ? { ...before, region: null, held: true } : before));
    offerAt = () => {
      const windows = [...selected].filter((id) => present.has(id));
      if (windows.length > 0) setOffer({ serial: ++serial.current, region: null, windows, held: false });
    };
    return () => {
      cancelOpen = null;
      hold = null;
      offerAt = null;
    };
  });
  useEffect(() => () => selecting.set(false), []);
  // A strip that goes from under the pointer never hears it leave.
  useEffect(() => {
    if (!offer || offer.held) onStrip.set(false);
  }, [offer]);
  // Leaving the canvas, or anything but the paper opening over the desktop, lets the selection go.
  useEffect(() => {
    if (open && (!canvas.on || (over && !drawing))) cancel();
  }, [canvas.on, over]);
  // So does the next stroke of the pen.
  const settled = offer !== null;
  useEffect(() => {
    if (!settled) return;
    const before = paper.document.getElements();
    return paper.document.subscribe(() => {
      if (paper.document.getElements() !== before) cancel();
    });
  }, [settled]);

  function touched(box: Rectangle): ReadonlySet<number> {
    return new Set([...canvas.boxes].filter(([id, lying]) => present.has(id) && intersects(lying, box)).map(([id]) => id));
  }

  function begin(event: StagePointerEvent) {
    // On a window the press moves it (the binding's own action); the box starts from the ground only.
    if (event.window != null) return;
    setOffer(null);
    select(none);
    from.current = { x: event.worldX, y: event.worldY };
    setBand({ x: event.worldX, y: event.worldY, width: 0, height: 0 });
  }

  function drag(event: StagePointerEvent) {
    const start = from.current;
    if (!start) return;
    const box = {
      x: Math.min(start.x, event.worldX),
      y: Math.min(start.y, event.worldY),
      width: Math.abs(event.worldX - start.x),
      height: Math.abs(event.worldY - start.y),
    };
    setBand(box);
    select(touched(box));
  }

  function end(event: StagePointerEvent) {
    if (!from.current || !band) return;
    from.current = null;
    setBand(null);
    const windows = [...selected].filter((id) => present.has(id));
    const zoom = getCamera(event.output)?.zoom ?? 1;
    const drawn = band.width * zoom >= least && band.height * zoom >= least;
    if (!drawn && windows.length === 0) select(none);
    else setOffer({ serial: ++serial.current, region: drawn ? band : null, windows, held: false });
  }

  /** A new workspace, the next number, arranged as KIND, with the marked windows in it; the view goes in with them. */
  function group(kind: "hypr" | "niri") {
    if (!offer || offer.windows.length === 0) return;
    // The first free slot of the workspaces' grid after the last workspace, so they stay in the order of their numbers.
    let index = canvas.rooms.length;
    let spot = gridSpot(index, size);
    for (; index < 64; spot = gridSpot(++index, size)) {
      const placed = clearSpot(state.rooms, { id: state.nextRoom, ...spot }, size);
      if (placed.x === spot.x && placed.y === spot.y) break;
    }
    const room = addRoom(spot.x, spot.y, kind);
    for (const window of offer.windows) dispatch({ type: "move", window, room });
    for (const output of outputs) dispatch({ type: "enter", output: output.name, room });
    focus(offer.windows[0]!);
    cancel();
  }

  /**
   * The selection as the screen shows it, with nothing of the shell's in it: the frame and the strip step out,
   * the marks come off the windows, and the bar is left out. Null when none of it is on screen.
   */
  async function bare(): Promise<Rectangle | null> {
    const camera = output && getCamera(output.name);
    if (!offer?.region || !camera || !output) return null;
    const seen = onScreen(offer.region, camera, output);
    const left = Math.max(0, Math.round(seen.x));
    const top = Math.max(look.barHeight, Math.round(seen.y));
    const right = Math.min(output.width, Math.round(seen.x + seen.width));
    const bottom = Math.min(output.height, Math.round(seen.y + seen.height));
    if (right - left < 2 || bottom - top < 2) return null;
    const marked = selected.size > 0;
    setTaking(true);
    shooting.set(true);
    select(none);
    // The marks fade off their windows; the rest is gone with the next frame.
    if (marked) await sleep(130);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** The selection's picture: copied, saved, and shown on the card every picture gets. */
  async function copy() {
    const area = await bare();
    try {
      if (area) await shoot(session, area);
    } finally {
      shooting.set(false);
      cancel();
    }
  }

  /** The selection's picture, and Claude in a terminal beside it on the canvas, looking at it. */
  async function sendToClaude() {
    const region = offer?.region;
    const area = await bare();
    try {
      if (!area || !region) return;
      const taken = await snap(session, area, () => setFlash({ serial: ++serial.current, box: region }));
      // The paper is put away: the terminal lies under it, and takes the keyboard.
      if (drawing) session.close();
      // Beside the selection; level with the windows in it, when it holds some, and as near them as its box lets it be.
      const held = (offer?.windows ?? []).map((id) => canvas.boxes.get(id)).filter((box) => box !== undefined);
      const level = held.length > 0 ? union(held) : null;
      canvas.expect(level ? { x: Math.max(level.x + level.width + 48, region.x + region.width + 16), y: level.y } : { x: region.x + region.width + 48, y: region.y });
      const directory = config.claudeDirectory.replace(/^~/, homedir());
      // Claude is told of the picture as it lies from where it starts, when it lies under there: short to read.
      const below = relative(directory, taken.path);
      const outside = below.startsWith("..") || isAbsolute(below);
      const picture = outside ? taken.path : `./${below}`;
      const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
      // A picture kept elsewhere is in a folder Claude is let into as well.
      const command = [...config.claude.map((part) => part.replaceAll("{picture}", picture)), ...(outside ? ["--add-dir", dirname(taken.path)] : [])];
      openTerminal(session.theme, {
        title: "Claude",
        run: `cd ${quote(directory)} 2>/dev/null; if command -v ${quote(command[0]!)} >/dev/null; then exec ${command.map(quote).join(" ")}; fi; echo ${quote(`${command[0]} is not installed.`)}; read -rsn1`,
      });
    } catch (error) {
      session.notify({ icon: "spark", title: "Nothing was sent", body: error instanceof Error ? error.message : String(error) });
    } finally {
      shooting.set(false);
      cancel();
    }
  }

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 400);
    return () => clearTimeout(timer);
  }, [flash]);

  const shown = offer && !offer.held ? offer : null;
  return (
    <>
      {canvas.on && !locked && (!over || drawing) && !pointerOnStrip && !pointerOnBar && (
        <PointerBinding button="left" modifiers="super" action="move" onDown={begin} onMove={drag} onUp={end} />
      )}
      {output && <Frame output={output.name} box={band ?? shown?.region ?? null} settled={!band} hidden={taking} />}
      {/* The shutter: what was sent lights up for a moment. */}
      {flash && (
        <Rect
          key={`flash:${flash.serial}`}
          {...flash.box}
          fill={look.color.bright}
          opacity={0}
          initial={look.reduced ? undefined : { opacity: 0.6 }}
          transition={{ opacity: look.reduced ? instant : tween(0.16, "ease-out") }}
          interactive={false}
        />
      )}
      <Screen>
        {output && (
          <Strip
            output={output.name}
            offer={shown}
            hidden={taking}
            onCopy={() => void copy()}
            onClaude={() => void sendToClaude()}
            onGroup={group}
          />
        )}
      </Screen>
    </>
  );
}

/**
 * The selection's edge: around BOX of the canvas, outside it, as wide on screen whatever the zoom. While the
 * box is drawn it is washed with the accent; let go, only the edge stays, and what is in it shows as it is.
 */
function Frame({ output, box, settled, hidden }: { output: string; box: Rectangle | null; settled: boolean; hidden: boolean }) {
  const look = useLook();
  const zoom = useCamera(output)?.zoom ?? 1;
  if (!box) return null;
  const edge = 1.5 / zoom;
  return (
    <Rect
      key="band"
      x={box.x - edge}
      y={box.y - edge}
      width={box.width + 2 * edge}
      height={box.height + 2 * edge}
      opacity={hidden ? 0 : 1}
      exit={{ opacity: 0 }}
      transition={{ opacity: hidden ? instant : look.motion.popup, fill: look.motion.popup }}
      fill={alpha(look.color.accent, settled ? 0 : 0.1)}
      border={{ width: edge, color: look.color.accent }}
      interactive={false}
    />
  );
}

interface StripProps {
  output: string;
  offer: Offer | null;
  hidden: boolean;
  onCopy: () => void;
  onClaude: () => void;
  onGroup: (kind: "hypr" | "niri") => void;
}

/**
 * What to do with the selection, on a strip under it, or over it where there is no room under: it keeps to
 * the selection as the canvas is panned and zoomed.
 */
function Strip({ output, offer, hidden, onCopy, onClaude, onGroup }: StripProps) {
  const look = useLook();
  const canvas = useCanvas();
  const { output: screen } = useSession();
  const camera = useCamera(output);
  const about = offer && (offer.region ?? union(offer.windows.map((id) => canvas.boxes.get(id)).filter((box) => box !== undefined)));
  if (!offer || !about || !camera) return null;
  const { pad, border, gap, widths, group, groupWidth, width, height } = stripMeasures(look, offer);
  // Nothing to offer: one window, moved out of the box that marked it.
  if (!offer.region && !group) return null;
  const seen = onScreen(about, camera, screen);
  const off = look.px(14);
  const under = seen.y + seen.height + off;
  const over = seen.y - off - height;
  // Under it; over it; or, around a selection as tall as the screen, at its foot.
  const y = under + height <= screen.height - 8 ? under : over >= look.barHeight + 8 ? over : screen.height - height - 8;
  const x = Math.min(Math.max(seen.x + seen.width / 2 - width / 2, 8), screen.width - width - 8);
  const gone = { opacity: 0, transform: [translate(0, -6), scale(0.96)] };
  return (
    <Card
      key={offer.serial}
      variant="popup"
      x={Math.round(x)}
      y={Math.round(y)}
      width={width}
      flexDirection="row"
      alignItems="center"
      gap={gap}
      padding={pad + border}
      opacity={hidden ? 0 : 1}
      initial={gone}
      exit={gone}
      transition={{ default: instant, opacity: hidden ? instant : look.motion.popup, transform: look.motion.popup, fill: look.motion.theme, border: look.motion.theme }}
      onPointerEnter={() => onStrip.set(true)}
      onPointerLeave={() => onStrip.set(false)}
    >
      {offer.region && <Button icon="copy" label="Copy" width={widths.copy} onPress={onCopy} />}
      {offer.region && <Button icon="spark" label="Send to Claude" width={widths.claude} onPress={onClaude} />}
      {offer.region && group && <Rect width={1} height={look.size.control - 8} marginX={gap} fill={look.color.divider} />}
      {group && (
        <Label tone="dim" width={groupWidth} flexShrink={0}>
          {group}
        </Label>
      )}
      {group && <Button icon="layoutDwindle" label="Tiles" width={widths.tiles} onPress={() => onGroup("hypr")} />}
      {group && <Button icon="layoutScroll" label="Scroll" width={widths.scroll} onPress={() => onGroup("niri")} />}
    </Card>
  );
}
