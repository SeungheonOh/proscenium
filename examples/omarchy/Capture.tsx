/**
 * Capture (Print): pictures and recordings of the screen.
 *
 * Print turns the screen into a viewfinder: what is out of the frame loses its
 * color and dims, two hairlines cross at the pointer, and a loupe beside it
 * shows the pixels under it enlarged, the one that will be the frame's corner
 * marked. Moving over a window frames it; a press takes that window, a drag
 * takes the area dragged, and Return takes the whole screen. Tab changes
 * between a picture and a recording.
 *
 * A picture is saved in Pictures and copied; it leaves the place
 * it was taken from for a card in the screen's corner, which a press opens. A
 * recording goes on until its chip on the bar is pressed, or Super+Print: the
 * area is edged while it runs, and the clip is saved in Videos and shown on
 * the same card. Both are named and kept where Omarchy keeps its own. Neither has the night light's warmth in it.
 *
 * The compositor only renders and reads the pixels; encoding the PNG is a
 * worker's and the clip's is ffmpeg's (system/recorder.ts).
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Box,
  copyData,
  encodePng,
  Image,
  instant,
  launch,
  paintShader,
  Rect,
  Screen,
  screenshot,
  translate,
  tween,
  useCamera,
  useKeyboardGrab,
  type Rectangle,
  type Shading,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { Pressable } from "proscenium/ui";
import { config } from "./config.js";
import { useMeta } from "../meta/MetaProvider.js";
import { shownBoxes } from "./Grouping.js";
import { nightAmount, nightWarmest, useSession, type SessionValue } from "./session.js";
import { alpha, useLook, type Look } from "./style.js";
import { advance } from "./system/glyphs.js";
import { call } from "./system/exec.js";
import { startRecording, type Recording } from "./system/recorder.js";
import { Button, Card, Icon, Keycap, Label } from "./ui.js";

/** Where pictures are saved: Omarchy's place for them, and its name for it. */
const screenshotDirectory = process.env.OMARCHY_SCREENSHOT_DIR ?? process.env.XDG_PICTURES_DIR ?? join(homedir(), "Pictures");

/** Where recordings are saved, likewise. */
export const recordingDirectory = process.env.OMARCHY_SCREENRECORD_DIR ?? process.env.XDG_VIDEOS_DIR ?? join(homedir(), "Videos");

type Mode = "picture" | "recording";

/** What was just taken: the card that shows it. */
interface Taken {
  kind: Mode;
  /** The file a press opens. */
  path: string;
  /** The picture the card shows: the picture itself, or a recording's first frame. */
  thumb: string;
  /** Where on the screen it was taken from. */
  from: Rectangle;
  /** Its size, or its length. */
  detail: string;
  /** Which one it is: a new one flies anew. */
  serial: number;
}

interface CaptureState {
  /** The recording under way: its area on the screen, or null for the whole screen. */
  recording: { area: Rectangle | null; startedAt: number } | null;
  taken: Taken | null;
  /** The area of a recording that has ended and is being written: its edge stays until its card comes. */
  ending?: Rectangle | null;
  /** A picture is being taken: the night light is lifted while the screen is read. */
  bare: boolean;
}

interface Store {
  state: CaptureState;
  recorder: Recording | null;
  serial: number;
  listeners: Set<() => void>;
}

// Kept on the process, not the module: a reload of the world loads this file anew, and a recording
// under way must still be there to be stopped.
const store = ((globalThis as { omarchyCapture?: Store }).omarchyCapture ??= {
  state: { recording: null, taken: null, bare: false },
  recorder: null,
  serial: 0,
  listeners: new Set(),
});

function set(next: Partial<CaptureState>) {
  store.state = { ...store.state, ...next };
  for (const listener of store.listeners) listener();
}
function subscribe(listener: () => void) {
  store.listeners.add(listener);
  return () => void store.listeners.delete(listener);
}

/** What is being recorded, what was last taken, and whether a picture is being taken now. */
export function useCapture(): CaptureState {
  return useSyncExternalStore(subscribe, () => store.state);
}

/** "2026-10-05_14-30-00": local time as Omarchy stamps its captures. */
function stamp(): string {
  return new Date().toLocaleString("sv-SE").replaceAll(":", "-").replace(" ", "_");
}

function whole(session: SessionValue): Rectangle {
  return { x: 0, y: 0, width: session.output.width, height: session.output.height };
}

/** "0:07": minutes and seconds. */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

/** How long the card of what was taken stays. */
const cardSeconds = 5;

/** Shows the card for TAKEN, in place of the one before it. */
function show(taken: Omit<Taken, "serial">): void {
  const mine = ++store.serial;
  set({ taken: { ...taken, serial: mine } });
  setTimeout(() => store.state.taken?.serial === mine && set({ taken: null }), cardSeconds * 1000);
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Long enough for a change of the scene to be drawn before the screen is read. */
const oneFrame = 34;

/** A picture as it was taken: where it was saved, its PNG, and its size in pixels. */
export interface Snap {
  path: string;
  png: Uint8Array;
  width: number;
  height: number;
}

/**
 * Reads AREA of the screen, or all of it, without the shell's own passing
 * things (the night light, the card of the picture before), and saves it in
 * Pictures. ONREAD is called as soon as the screen is read.
 */
export async function snap(session: SessionValue, area: Rectangle | null, onRead?: () => void): Promise<Snap> {
  // The night light is the shell's own drawing: lifted for the frame that is read, so it is not in the picture.
  set({ bare: true });
  await sleep(oneFrame);
  // So is the card of the picture before this one, which this one then replaces.
  const shot = await screenshot({ output: session.output.name, ...(area ? { region: area } : null) }).finally(() => set({ bare: false, taken: null }));
  // The screen is read: the rest takes a moment, which whoever shows a shutter does not wait for.
  onRead?.();
  const png = await encodePng(shot);
  const path = join(screenshotDirectory, `screenshot-${stamp()}.png`);
  await mkdir(screenshotDirectory, { recursive: true });
  await writeFile(path, png);
  return { path, png, width: shot.width, height: shot.height };
}

/** Takes a picture of AREA of the screen, or of all of it: saved, copied, and shown on a card. */
export async function shoot(session: SessionValue, area: Rectangle | null): Promise<void> {
  try {
    const { path, png, width, height } = await snap(session, area);
    await copyData("image/png", png);
    const size = `${width} × ${height}`;
    show({ kind: "picture", path, thumb: path, from: area ?? whole(session), detail: size });
    session.remember({ icon: "camera", title: "Screenshot copied", body: `${size} · ${basename(screenshotDirectory)}` });
  } catch (error) {
    session.notify({ icon: "camera", title: "Screenshot failed", body: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The ffmpeg filter that takes the night light's warmth back out of a frame:
 * each channel divided by what the light leaves of it. Exact for the warmth
 * there is when the recording starts; a change of it mid-recording shows.
 */
function unwarm(session: SessionValue): string | undefined {
  const amount = nightAmount(session.night);
  if (amount === 0) return undefined;
  const [, green, blue] = nightWarmest.map((left) => 1 / (1 + (left - 1) * amount));
  return `colorchannelmixer=gg=${green!.toFixed(4)}:bb=${blue!.toFixed(4)}`;
}

/** Starts recording AREA of the screen, or all of it. */
export async function record(session: SessionValue, area: Rectangle | null): Promise<void> {
  if (store.recorder) return;
  try {
    const path = join(recordingDirectory, `screenrecording-${stamp()}.mp4`);
    store.recorder = await startRecording({ output: session.output.name, ...(area ? { region: area } : null) }, path, unwarm(session));
    set({ recording: { area, startedAt: store.recorder.startedAt } });
  } catch (error) {
    store.recorder = null;
    session.notify({ icon: "camera", title: "Recording failed", body: error instanceof Error ? error.message : String(error) });
  }
}

/** The picture a recording's card shows: one at a time, each under a name of its own so it is read anew. */
let still: string | null = null;

/** Ends the recording under way, and shows it on a card with its first frame. */
export async function stopRecording(session: SessionValue): Promise<void> {
  const running = store.recorder;
  const area = store.state.recording?.area ?? null;
  if (!running) return;
  store.recorder = null;
  set({ recording: null, ending: area });
  try {
    const clip = await running.stop();
    const length = clock(clip.seconds);
    const thumb = join(tmpdir(), `omarchy-screencast-${process.pid}-${store.serial + 1}.png`);
    const framed = await call("ffmpeg", ["-v", "error", "-y", "-i", clip.path, "-frames:v", "1", thumb], 10);
    if (still) void rm(still, { force: true });
    still = framed.ok ? thumb : null;
    if (framed.ok) show({ kind: "recording", path: clip.path, thumb, from: area ?? whole(session), detail: length });
    const told = { icon: "circle", title: "Recording saved", body: `${length} · ${basename(recordingDirectory)}` } as const;
    if (framed.ok) session.remember(told);
    else session.notify(told);
  } catch (error) {
    session.notify({ icon: "camera", title: "Recording failed", body: error instanceof Error ? error.message : String(error) });
  } finally {
    set({ ending: null });
  }
}

/** Print: the chooser, or the end of the recording under way. */
export function toggleCapture(session: SessionValue, mode: Mode): void {
  if (store.state.recording) void stopRecording(session);
  else session.toggle({ kind: "capture", mode });
}

/** Pixels a side of the loupe shows: odd, so one is in the middle. */
const loupeCells = 19;

/**
 * The viewfinder. Out of `hole` (a box: x, y, width, height) the screen keeps
 * a third of its color and is shaded with `shade`; the hole is left as it is,
 * edged with a line in `line` and held at its corners by brackets twice as
 * thick. `held` is how much of that edge shows: none before there is a hole.
 *
 * Two hairlines cross the screen at `aim`, the pointer, by as much as `cross`
 * says. The loupe is a square at `loupe`, shown by as much as `lens` says: the
 * screen's pixels around the aim, each a block `cell` to a side, ruled apart,
 * the one under the aim outlined.
 */
const viewfinder = paintShader({
  uniforms: { hole: 4, shade: 4, line: 4, held: 1, aim: 2, cross: 1, loupe: 2, cell: 1, lens: 1, show: 1 },
  reads: { backdrop: true },
  gate: { uniform: "show" },
  source: `
const float cells = ${loupeCells}.0;

vec4 paint(vec2 position) {
  vec3 seen = backdrop(position).rgb;
  vec2 half_size = hole.zw * 0.5;
  vec2 inside = half_size - abs(position - hole.xy - half_size);
  /* How far out of the hole, in the node's units: negative in it. */
  float out_by = -min(inside.x, inside.y);
  float outside = clamp(out_by / pixel + 0.5, 0.0, 1.0);
  float grey = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  vec3 color = mix(seen, mix(mix(seen, vec3(grey), 0.68), shade.rgb, shade.a), outside);

  /* The hairlines: one output pixel each, through the pixel under the aim. */
  vec2 off = abs(position - aim - 0.5 * pixel);
  float hair = clamp(1.0 - min(off.x, off.y) / pixel, 0.0, 1.0) * cross * 0.34;
  color = mix(color, line.rgb, hair * line.a);

  /* The hole's edge, just outside it, and the brackets: the stretches of it within 12 of a corner, thicker. */
  float reach = mix(1.0, 2.0, step(max(inside.x, inside.y), 12.0));
  float edge = outside * clamp((reach - out_by) / pixel + 0.5, 0.0, 1.0) * held * line.a;
  color = mix(color, line.rgb, edge);

  /* The loupe. */
  vec2 at = position - loupe;
  float side = cells * cell;
  if (lens > 0.0 && at.x >= -1.0 && at.y >= -1.0 && at.x < side + 1.0 && at.y < side + 1.0) {
    vec3 glass;
    if (at.x < 0.0 || at.y < 0.0 || at.x >= side || at.y >= side) {
      /* Its frame. */
      glass = line.rgb;
    } else {
      vec2 which = floor(at / cell) - floor(cells * 0.5);
      glass = backdrop((floor(aim / pixel) + 0.5 + which) * pixel).rgb;
      /* Where in its block, in output pixels, and how many a block has. */
      vec2 within = fract(at / cell) * cell / pixel;
      float block = cell / pixel;
      float light = dot(glass, vec3(0.2126, 0.7152, 0.0722));
      /* Ruled: the first output pixel of each block, toward white on dark and toward black on light. */
      float rule = max(step(within.x, 1.0), step(within.y, 1.0));
      glass = mix(glass, vec3(step(light, 0.5)), rule * 0.14);
      /* The pixel under the aim, outlined. */
      if (which == vec2(0.0)) {
        float ring = max(max(step(within.x, 1.0), step(block - 1.0, within.x)), max(step(within.y, 1.0), step(block - 1.0, within.y)));
        glass = mix(glass, line.rgb, ring);
      }
    }
    color = mix(color, glass, lens);
  }
  return vec4(mix(seen, color, show), 1.0);
}
`,
});

/** A press that moves less than this is a press, not a drag. */
const dragSlop = 6;

/** The box, on the screen, of the one of WINDOWS under the screen point (X, Y): the smallest one there. */
function windowAt(x: number, y: number, windows: readonly number[], toScreen: (box: Rectangle) => Rectangle, screen: Rectangle): Rectangle | null {
  let found: Rectangle | null = null;
  for (const id of windows) {
    const box = shownBoxes.get(id);
    if (!box) continue;
    const on = toScreen(box);
    if (x < on.x || y < on.y || x >= on.x + on.width || y >= on.y + on.height) continue;
    if (on.x + on.width <= 0 || on.y + on.height <= 0 || on.x >= screen.width || on.y >= screen.height) continue;
    if (!found || on.width * on.height < found.width * found.height) found = on;
  }
  return found;
}

/** BOX kept to the screen, on whole pixels. */
function onScreen(box: Rectangle, screen: Rectangle): Rectangle {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  return { x, y, width: Math.min(screen.width, Math.round(box.x + box.width)) - x, height: Math.min(screen.height, Math.round(box.y + box.height)) - y };
}

/** A key and what it does, on the chooser's toolbar. */
function Hint({ keys, does }: { keys: string; does: string }) {
  const look = useLook();
  return (
    <Box flexDirection="row" alignItems="center" gap={look.space.md} flexShrink={0}>
      <Keycap>{keys}</Keycap>
      <Label role="small" tone="text">
        {does}
      </Label>
    </Box>
  );
}

function Chooser({ mode }: { mode: Mode }) {
  const session = useSession();
  const look = useLook();
  const camera = useCamera(session.output.name);
  const screen = whole(session);
  // The windows of what is on screen, a workspace or the canvas: those of the others lie elsewhere in the same world.
  const meta = useMeta();
  const room = meta.outputs[0] ? meta.enteredRoom(meta.outputs[0]) : null;
  const showing = room === null ? [] : meta.windowsOf(room);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [dragged, setDragged] = useState<Rectangle | null>(null);
  const [hovered, setHovered] = useState<Rectangle | null>(null);
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
  // Put away, it fades, whatever put it away; taking, it is gone at once, so that it is not in what is taken.
  const [taking, setTaking] = useState<{ area: Rectangle | null } | null>(null);
  useEffect(() => {
    if (!taking) return;
    session.close();
    setTimeout(() => (mode === "picture" ? shoot(session, taking.area) : record(session, taking.area)), oneFrame);
  }, [taking]);
  // The card of what was taken last goes as the chooser comes: it is not part of what is taken next.
  useEffect(() => {
    set({ taken: null });
  }, []);

  const toScreen = (box: Rectangle): Rectangle => {
    const zoom = camera?.zoom ?? 1;
    const [cx, cy] = [camera?.x ?? screen.width / 2, camera?.y ?? screen.height / 2];
    // A window's border is part of its picture.
    const edge = config.border * zoom;
    return {
      x: (box.x - cx) * zoom + screen.width / 2 - edge,
      y: (box.y - cy) * zoom + screen.height / 2 - edge,
      width: box.width * zoom + 2 * edge,
      height: box.height * zoom + 2 * edge,
    };
  };

  /** Puts the chooser away and, once it is off the screen, takes AREA. */
  const take = (area: Rectangle | null) => setTaking({ area });

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Return" || event.key === "KP_Enter") take(null);
    else if (event.key === "Tab") session.open({ kind: "capture", mode: mode === "picture" ? "recording" : "picture" });
  });

  const areaTo = (event: StagePointerEvent): Rectangle | null =>
    start && {
      x: Math.min(start.x, event.screenX),
      y: Math.min(start.y, event.screenY),
      width: Math.abs(event.screenX - start.x),
      height: Math.abs(event.screenY - start.y),
    };

  function point(event: StagePointerEvent) {
    const area = areaTo(event);
    setAim({ x: Math.round(event.screenX), y: Math.round(event.screenY) });
    if (area && Math.max(area.width, area.height) >= dragSlop) setDragged(area);
    else if (!start) setHovered(windowAt(event.screenX, event.screenY, showing, toScreen, screen));
  }

  const margin = 2 * look.px(config.gapsOut);
  const toolbarHeight = look.size.control + 2 * look.space.lg + 2;
  const toolbarTop = screen.height - toolbarHeight - 3 * look.px(config.gapsOut);

  // The loupe: beside the pointer, below and to its right, or on the other side where the screen or the toolbar ends.
  const cell = look.px(6);
  const side = loupeCells * cell;
  const beside = look.px(20);
  const loupe = aim && {
    x: aim.x + beside + side + 1 > screen.width - margin ? aim.x - beside - side : aim.x + beside,
    y: aim.y + beside + side + 1 > toolbarTop - margin ? aim.y - beside - side : aim.y + beside,
  };

  const hole = dragged ?? hovered;
  const ink = mode === "recording" ? look.color.red : look.color.accent;
  const veil = useMemo<Shading>(
    () => ({
      id: "viewfinder",
      shader: viewfinder,
      uniforms: {
        hole: hole ? [hole.x, hole.y, hole.width, hole.height] : [screen.width / 2, screen.height / 2, 0, 0],
        shade: alpha(look.palette.mode === "dark" ? "#000000" : look.color.background, 0.46),
        line: ink,
        held: hole ? 1 : 0,
        aim: aim ? [aim.x, aim.y] : [0, 0],
        // The hairlines aim; once an area is being dragged its own edge does.
        cross: aim && !dragged ? 1 : 0,
        loupe: loupe ? [loupe.x, loupe.y] : [0, 0],
        cell,
        lens: loupe ? 1 : 0,
        show: 1,
      },
      // Dragged, the hole keeps to the pointer; from window to window it travels. What follows the pointer keeps to it.
      transition: { default: look.motion.quick, hole: dragged ? instant : look.motion.layout, aim: instant, loupe: instant },
    }),
    [hole, aim, dragged !== null, look, ink, cell, loupe?.x, loupe?.y, screen.width, screen.height],
  );

  // The viewfinder comes and goes by how much of itself it shows over the screen.
  const unseen = { shaders: { viewfinder: { show: 0 } } };
  const lowered = { opacity: 0, transform: translate(0, look.px(10)) };
  const size = hole && `${Math.round(hole.width)} × ${Math.round(hole.height)}`;
  const tagHeight = look.px(20);
  const above = hole !== null && hole.y - tagHeight - look.space.md >= look.barHeight;

  return (
    <>
      <Rect
        width={screen.width}
        height={screen.height}
        cursor="crosshair"
        shaders={[veil]}
        initial={unseen}
        exit={taking ? undefined : unseen}
        onPointerDown={(event) => {
          setStart({ x: event.screenX, y: event.screenY });
          setDragged(null);
        }}
        // Where the pointer already is as the chooser comes is aimed at as well.
        onPointerEnter={point}
        onPointerMove={point}
        onPointerUp={(event) => {
          const area = areaTo(event);
          setStart(null);
          if (area && Math.max(area.width, area.height) >= dragSlop) take(onScreen(area, screen));
          else if (hovered) take(onScreen(hovered, screen));
        }}
        onPointerLeave={() => !start && setAim(null)}
      />
      {/* The hole's size: over its top left corner, or in it where the bar is in the way. */}
      {hole && size && (
        <Box
          x={Math.max(0, above ? hole.x : hole.x + look.space.md)}
          y={above ? hole.y - tagHeight - look.space.md : hole.y + look.space.md}
          height={tagHeight}
          paddingX={look.space.md}
          radius={look.radius}
          fill={alpha(look.color.background, 0.92)}
          border={{ width: 1, color: alpha(ink, 0.6) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          exit={taking ? undefined : { opacity: 0 }}
          transition={{ default: dragged ? instant : look.motion.layout, opacity: look.motion.quick, border: look.motion.quick }}
        >
          <Label role="small" tone="bright">
            {size}
          </Label>
        </Box>
      )}
      {/* The toolbar, in the middle under everything it could be taken of. */}
      <Box
        x={0}
        y={toolbarTop}
        width={screen.width}
        height={toolbarHeight}
        flexDirection="row"
        justifyContent="center"
        interactive={false}
        initial={lowered}
        exit={taking ? undefined : lowered}
        transition={{ default: look.motion.popup }}
      >
        <Card
          variant="menu"
          height={toolbarHeight}
          padding={look.space.lg}
          flexDirection="row"
          alignItems="center"
          gap={look.space.md}
          // A press on the toolbar is not the start of an area.
          onPointerDown={() => {}}
        >
          <Button icon="camera" label="Picture" width={look.px(104)} active={mode === "picture"} onPress={() => session.open({ kind: "capture", mode: "picture" })} />
          <Button icon="circle" label="Recording" width={look.px(122)} active={mode === "recording"} onPress={() => session.open({ kind: "capture", mode: "recording" })} />
          <Rect width={1} height={look.px(16)} fill={look.color.divider} marginLeft={look.space.md} marginRight={look.space.md} />
          <Hint keys="Return" does="Screen" />
          <Hint keys="Tab" does={mode === "picture" ? "Record" : "Picture"} />
          <Hint keys="Esc" does="Close" />
          <Box width={look.space.xs} />
        </Card>
      </Box>
    </>
  );
}

/** The largest the card shows what was taken, at font size 12. */
const thumbMost = { width: 248, height: 156 };
/** The card's border, which its content stays inside of. */
const cardEdge = 2;

/**
 * The card of what was just taken. The picture leaves the place it was taken
 * from at its own size, behind the blink of a shutter, and comes to rest in the
 * card, which arrives around it as it lands. A line under its caption shows how
 * long it has left; a press opens the file.
 */
function TakenCard({ taken, hidden }: { taken: Taken; hidden: boolean }) {
  const session = useSession();
  const look = useLook();
  const { from } = taken;
  const margin = 2 * look.px(config.gapsOut);
  const pad = look.px(6);
  const caption = look.px(28);
  const line = look.px(2);
  const below = look.px(4);

  const fit = Math.min(look.px(thumbMost.width) / from.width, look.px(thumbMost.height) / from.height, 1);
  const thumb = { width: Math.max(1, Math.round(from.width * fit)), height: Math.max(1, Math.round(from.height * fit)) };
  // The well the picture lies in: never too narrow for the caption, nor so low the card is a strip.
  const inset = Math.max(pad, look.radius + below);
  const [said, where] = taken.kind === "picture" ? ["Copied", "and saved"] : ["Saved", `in ${basename(recordingDirectory)}`];
  // The caption at its longest: its mark, what was done, where it went, and its size or "Open".
  const wide = (characters: number, size: number) => Math.ceil(characters * size * advance) + 1;
  const captionWidth =
    2 * inset + Math.round(look.px(12) * 1.25) + wide(said.length, look.type.body) + wide(where.length, look.type.small) + wide(Math.max(taken.detail.length, 4), look.type.small) + 4 * look.space.md;
  const well = { width: Math.max(thumb.width, captionWidth - 2 * pad, look.px(196)), height: Math.max(thumb.height, look.px(48)) };
  const card = { width: well.width + 2 * (pad + cardEdge), height: well.height + pad + caption + line + below + 2 * cardEdge };
  const x = session.output.width - margin - card.width;
  const y = session.output.height - margin - card.height;
  const thumbX = x + cardEdge + pad + Math.round((well.width - thumb.width) / 2);
  const thumbY = y + cardEdge + pad + Math.round((well.height - thumb.height) / 2);

  // It stays where it was taken for the blink of the shutter, then goes; once it has landed it leaves with the card.
  const picture = taken.kind === "picture";
  const flight = useMemo(() => tween(0.44, [0.33, 1, 0.68, 1], { delay: picture ? 0.05 : 0 }), [picture]);
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), 700);
    return () => clearTimeout(timer);
  }, []);
  const arrive = useMemo(() => tween(0.2, "ease-out", { delay: 0.24 }), []);
  const away = translate(look.px(24), 0);
  const playMark = look.px(28);
  const settled = useMemo(() => tween(0.2, "ease-out", { delay: 0.46 }), []);
  // The picture and the hairline around it, which keeps its weight as the picture changes size.
  const inFlight = {
    x: thumbX,
    y: thumbY,
    width: thumb.width,
    height: thumb.height,
    interactive: false,
    opacity: hidden ? 0 : 1,
    initial: { x: from.x, y: from.y, width: from.width, height: from.height, opacity: picture ? 1 : 0 },
    exit: { opacity: 0, transform: away },
    transition: { default: landed ? look.motion.popup : flight, opacity: hidden ? instant : look.motion.popup, border: look.motion.theme },
  };

  return (
    <>
      <Card
        x={x}
        y={y}
        width={card.width}
        height={card.height}
        padding={cardEdge}
        opacity={hidden ? 0 : 1}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transform: away }}
        transition={{ default: look.motion.layout, opacity: hidden ? instant : landed ? look.motion.popup : arrive, transform: look.motion.popup, fill: look.motion.theme, border: look.motion.theme }}
      >
        <Pressable
          onPress={() => {
            launch(["xdg-open", taken.path]);
            set({ taken: null });
          }}
          style={{ flexGrow: 1, flexDirection: "column", cursor: "pointer" }}
        >
          {({ hovered }) => (
            <>
              <Rect marginLeft={pad} marginTop={pad} width={well.width} height={well.height} radius={Math.round(look.radius * 0.6)} fill={look.color.sunken} interactive={false} />
              <Box height={caption} flexDirection="row" alignItems="center" gap={look.space.md} paddingX={inset} interactive={false}>
                <Icon icon={taken.kind === "picture" ? "check" : "circle"} size={12} tone={taken.kind === "picture" ? "green" : "red"} flexShrink={0} />
                <Label tone="bright" weight={600} flexShrink={0}>
                  {said}
                </Label>
                <Label role="small" tone="dim" flexShrink={1}>
                  {where}
                </Label>
                <Box flexGrow={1} />
                <Label role="small" tone={hovered ? "accent" : "dim"} flexShrink={0} transition={{ color: look.motion.quick }}>
                  {hovered ? "Open" : taken.detail}
                </Label>
              </Box>
            </>
          )}
        </Pressable>
        {/* What is left of its time. */}
        <Rect
          position="absolute"
          x={inset + cardEdge}
          y={card.height - cardEdge - below - line}
          width={0}
          height={line}
          fill={taken.kind === "picture" ? look.color.accent : look.color.red}
          interactive={false}
          initial={{ width: card.width - 2 * (inset + cardEdge) }}
          transition={{ width: tween(cardSeconds, "linear"), fill: look.motion.theme }}
        />
      </Card>
      {/* The picture: from the place and the size it was taken at to the card, in a hairline that keeps its weight. */}
      <Image src={taken.thumb} fit="fill" {...inFlight} />
      <Box border={{ width: 1, color: alpha(look.color.bright, 0.45) }} {...inFlight} />
      {/* A recording's picture says that it plays, once it has landed. */}
      {!picture && (
        <Box
          x={thumbX + Math.round((thumb.width - playMark) / 2)}
          y={thumbY + Math.round((thumb.height - playMark) / 2)}
          width={playMark}
          height={playMark}
          radius={look.radius}
          fill={alpha(look.color.background, 0.78)}
          border={{ width: 1, color: alpha(look.color.bright, 0.45) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          opacity={hidden ? 0 : 1}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0, transform: away }}
          transition={{ default: look.motion.popup, opacity: hidden ? instant : landed ? look.motion.popup : settled }}
        >
          <Icon icon="play" size={12} tone="bright" />
        </Box>
      )}
      {/* The shutter: the place a picture was taken from lights up for a moment. A recording has none. */}
      {picture && <Rect {...from} fill="#ffffff" opacity={0} initial={{ opacity: 0.6 }} transition={{ opacity: tween(0.16, "ease-out") }} interactive={false} />}
    </>
  );
}

/** The edge of what is being recorded: just outside it, so it is not in the clip. */
function RecordingEdge({ area }: { area: Rectangle }) {
  const look = useLook();
  const edge = 2;
  const sides: Rectangle[] = [
    { x: area.x - edge, y: area.y - edge, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y + area.height, width: area.width + 2 * edge, height: edge },
    { x: area.x - edge, y: area.y, width: edge, height: area.height },
    { x: area.x + area.width, y: area.y, width: edge, height: area.height },
  ];
  return (
    <>
      {sides.map((side, index) => (
        <Rect key={index} {...side} fill={look.color.red} interactive={false} initial={{ opacity: 0 }} exit={{ opacity: 0 }} transition={{ opacity: look.motion.popup }} />
      ))}
    </>
  );
}

/**
 * The recording's chip, on the bar beside the clock: a light that breathes and
 * the time it has run. Under the pointer it is the button that stops it.
 */
/** How wide the recording's chip is: the bar keeps that room by its clock. */
export const recordingChipWidth = (look: Look): number => look.px(62);

export function RecordingChip() {
  const { recording } = useCapture();
  return <>{recording && <Chip key="recording" startedAt={recording.startedAt} />}</>;
}

function Chip({ startedAt }: { startedAt: number }) {
  const session = useSession();
  const look = useLook();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, []);
  const height = look.barHeight - 2 * look.px(4);
  const light = look.px(8);
  return (
    <Pressable
      onPress={() => void stopRecording(session)}
      style={({ hovered }) => ({
        width: recordingChipWidth(look),
        height,
        flexShrink: 0,
        radius: look.radius,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.md,
        cursor: "pointer",
        fill: hovered ? look.color.red : alpha(look.color.red, 0.24),
        border: { width: 1, color: hovered ? look.color.red : alpha(look.color.red, 0.8) },
        // It comes down out of the bar's top edge, and goes back up into it.
        initial: { opacity: 0, transform: translate(0, -look.px(8)) },
        exit: { opacity: 0, transform: translate(0, -look.px(8)) },
        transition: { default: look.motion.quick, opacity: look.motion.popup, transform: look.motion.popup },
      })}
    >
      {({ hovered }) => (
        <>
          <Rect
            width={light}
            height={light}
            radius={hovered ? 1 : light / 2}
            fill={hovered ? look.color.onAccent : look.color.red}
            animate={hovered ? undefined : { opacity: [1, 0.35, 1], duration: 1.4, iterations: Infinity, ease: "ease-in-out" }}
            interactive={false}
            transition={{ default: look.motion.quick }}
          />
          <Label role="small" color={hovered ? look.color.onAccent : look.color.bright} weight={600}>
            {hovered ? "Stop" : clock((performance.now() - startedAt) / 1000)}
          </Label>
        </>
      )}
    </Pressable>
  );
}

export function Capture() {
  const { surface } = useSession();
  const { recording, taken, bare, ending } = useCapture();
  const edged = recording?.area ?? ending;
  return (
    <>
      {/* The screen stays as the chooser goes, so that the chooser can fade from it. */}
      <Screen>{surface?.kind === "capture" && <Chooser key="chooser" mode={surface.mode} />}</Screen>
      <Screen>
        {taken && <TakenCard key={taken.serial} taken={taken} hidden={bare} />}
        {edged && <RecordingEdge key="edge" area={edged} />}
      </Screen>
    </>
  );
}
