/**
 * The paper: the canvas as a whiteboard. Super+P takes it out (going out to
 * the canvas first, from a workspace); the ground then draws, with Excalidraw
 * (../canvas/paper), around and across the windows lying there. Put away
 * (Escape, Done, Super+P), every drawing stays on the ground under the windows
 * as a picture, costing nothing.
 *
 * Drawings are inked in the theme's own colors by role (text, red, yellow,
 * green, blue, magenta), so a new theme recolors them at once: pictures are
 * rendered white and tinted as they are shown, and each element remembers its
 * role.
 */

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { Box, Group, instant, Rect, scale, Screen, translate, usePersistentState, useRemote, type Rectangle } from "proscenium";
import { Pressable } from "proscenium/ui";
import { PaperLayer, PaperProvider, usePaper } from "../canvas/paper/Paper.js";
import type { PaperDocument } from "../canvas/paper/document.js";
import type { SceneElement, Tool } from "../canvas/paper/wire.js";
import { useWorkspaces } from "./Desk.js";
import { useSelectionShot } from "./Grouping.js";
import { currentSurface, useSession, useSurfaceIs } from "./session.js";
import { measureMonospace, useLook, type Look } from "./style.js";
import { themeById, type Palette } from "./themes.js";
import { Button, Card, cardBorderWidth, innerRadius, type GlyphName } from "./ui.js";

/** The theme's colors a drawing is inked in, by role. */
const inks = ["text", "red", "yellow", "green", "blue", "magenta"] as const;
type Ink = (typeof inks)[number];

function inkOf(palette: Palette, ink: Ink): string {
  return ink === "text" ? palette.foreground : palette[ink];
}

/**
 * Canvas units to Excalidraw's scene unit. The canvas is mostly drawn on zoomed out to
 * about a half, so the page draws at twice that: Excalidraw's own sizes (strokes,
 * arrowheads, wobble, text) then come out on screen as they would at its own 100%.
 */
const units = 2;
/** Stroke weights in scene units: Excalidraw's own thin, bold and extra bold. */
const weights = [1, 2, 4] as const;
/** The weights' marks on the toolbar, in pixels: even, so each sits on whole pixels in a control. */
const weightMarks = [2, 4, 6] as const;
/** How far the press catcher under the page reaches across the canvas, every way. */
const catchReach = 1e6;
/** New text's size in scene units (56 canvas units): a heading beside windows, readable zoomed out. */
const fontSize = 56 / units;
/** Drawings made around the workspaces, before the canvas was a workspace of its own; this document starts over from them. */
const folder = "omarchy-paper-canvas";

/** The tools the toolbar offers, and their glyphs. */
const tools: readonly { tool: Tool; icon: GlyphName }[] = [
  { tool: "selection", icon: "cursor" },
  { tool: "freedraw", icon: "pencil" },
  { tool: "rectangle", icon: "square" },
  { tool: "ellipse", icon: "circleOutline" },
  { tool: "arrow", icon: "arrowTopRight" },
  { tool: "line", icon: "minus" },
  { tool: "text", icon: "type" },
  { tool: "eraser", icon: "eraser" },
];

interface PaperDeskValue {
  /** Whether the paper is out, or coming back out after a reload of the world. */
  out: boolean;
  ink: Ink;
  setInk: (ink: Ink) => void;
  weight: number;
  setWeight: (weight: number) => void;
}

const PaperDeskContext = createContext<PaperDeskValue | null>(null);

function usePaperDesk(): PaperDeskValue {
  const value = useContext(PaperDeskContext);
  if (!value) throw new Error("usePaperDesk must be used inside <PaperDesk>.");
  return value;
}

/** The paper for everything below: out while it is the session's surface. */
export function PaperDesk({ children }: { children: ReactNode }) {
  const { open, close, output } = useSession();
  const isOpen = useSurfaceIs((surface) => surface?.kind === "paper");
  // A reload of the world starts the session with nothing open: the paper that was out comes back
  // out, and is out from the first frame, so nothing of it changes.
  const [kept, setKept] = usePersistentState("omarchy.paper.out", false);
  const restoring = useRef<boolean | null>(null);
  restoring.current ??= kept && !isOpen;
  const out = isOpen || restoring.current;
  useEffect(() => {
    if (restoring.current) open({ kind: "paper" });
  }, []);
  useEffect(() => {
    if (restoring.current && !isOpen) return;
    restoring.current = false;
    setKept(isOpen);
  }, [isOpen]);
  const [ink, setInk] = usePersistentState<Ink>("omarchy.paper.ink", "text");
  const [weight, setWeight] = usePersistentState<number>("omarchy.paper.weight", weights[0]);
  const value = useMemo(() => ({ out, ink, setInk, weight, setWeight }), [out, ink, setInk, weight, setWeight]);
  return (
    <PaperProvider
      output={output}
      name="omarchy.paper.canvas"
      folder={folder}
      units={units}
      out={out}
      onOutChange={(next) => {
        if (next) open({ kind: "paper" });
        else if (isOpen) close();
      }}
    >
      <PaperDeskContext.Provider value={value}>
        <Inking />
        <LeaveWithCanvas />
        {children}
      </PaperDeskContext.Provider>
    </PaperProvider>
  );
}

/**
 * Keeps the pen in the theme's color for the chosen role, and every drawing in
 * the theme's colors: after a theme change each element inked in a role takes
 * that role's new color, and a page that is out takes the document again.
 */
function Inking() {
  const { theme } = useSession();
  const { document, pickStyle } = usePaper();
  const { ink, weight: picked } = usePaperDesk();
  const weight = (weights as readonly number[]).includes(picked) ? picked : weights[0];
  const [inkedIn, setInkedIn] = usePersistentState("omarchy.paper.theme", theme.id);

  useEffect(() => {
    pickStyle({ stroke: inkOf(theme, ink), background: "transparent", width: weight, fontSize });
  }, [theme, ink, weight]);

  // Only on a change of theme, so putting the paper away, while the page still hands its last
  // renders over, changes nothing.
  useEffect(() => {
    if (inkedIn === theme.id) return;
    recolor(document, themeById(inkedIn), theme);
    setInkedIn(theme.id);
  }, [theme]);
  return null;
}

/** The role an element is inked in: the one it was given, or the one its color is in BEFORE. */
function roleOf(element: SceneElement, before: Palette): Ink | null {
  const data = element.customData as { ink?: Ink } | undefined;
  if (data?.ink && inks.includes(data.ink)) return data.ink;
  const color = String(element.strokeColor).toLowerCase();
  return inks.find((ink) => inkOf(before, ink).toLowerCase() === color) ?? null;
}

/** Every element inked in a role, in that role's color in NOW; BEFORE is the theme it was last inked in. */
function recolor(document: PaperDocument, before: Palette, now: Palette): void {
  document.update((element) => {
    const role = roleOf(element, before);
    if (!role) return null;
    const color = inkOf(now, role);
    const data = element.customData as { ink?: Ink } | undefined;
    if (element.strokeColor === color && data?.ink === role) return null;
    return { strokeColor: color, customData: { ...data, ink: role } };
  });
}

/** Where what is drawn on the paper lies on the canvas, a box an element: asked for when it is needed. */
export function usePaperBoxes(): () => Rectangle[] {
  const { document, units } = usePaper();
  return () =>
    document.getElements().flatMap((element) => {
      const { x, y, width, height } = element as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
      const drawn = typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number";
      return drawn && !element.isDeleted ? [{ x: x * units, y: y * units, width: width * units, height: height * units }] : [];
    });
}

/**
 * Escape while the paper is out: it ends the word being written, the shape being
 * drawn or the selection first, and only with none of them puts the paper away.
 */
export function usePaperEscape(): () => void {
  return usePaper().escape;
}

/** Going to a workspace puts the paper away: it lies on the canvas, which is then out of sight. */
function LeaveWithCanvas() {
  const { canvas } = useWorkspaces();
  const session = useSession();
  const was = useRef(canvas);
  useEffect(() => {
    if (was.current && !canvas && currentSurface()?.kind === "paper") session.close();
    was.current = canvas;
  }, [canvas]);
  return null;
}

/**
 * The drawings on the ground under CHILDREN, the canvas's windows, and while
 * the paper is out the page to draw on over them: a stroke drawn across a
 * window shows as it is drawn, and settles under it when the paper is put away.
 * While the paper is out the windows take no pointer. Away from the canvas none
 * of it shows.
 */
export function PaperGround({ children }: { children: ReactNode }) {
  const look = useLook();
  const { theme } = useSession();
  const { out } = usePaperDesk();
  const { canvas } = useWorkspaces();
  return (
    <Group opacity={canvas ? 1 : 0} interactive={false} transition={{ opacity: look.motion.camera }}>
      <PaperLayer tint={{ transition: look.motion.theme }} selection={look.color.accent} quiet reload={theme.id}>
        {children}
        {/* While the page is on its way, presses meet nothing: no window takes one meant for the page. */}
        {out && (
          <Rect x={-catchReach} y={-catchReach} width={2 * catchReach} height={2 * catchReach} onPointerDown={() => undefined} />
        )}
      </PaperLayer>
    </Group>
  );
}

/** Sizes of the toolbar's parts. */
function measures(look: Look) {
  const control = look.size.control;
  const gap = look.size.toolbarGap;
  const rule = look.space.md;
  const pad = look.size.toolbarPad;
  const border = cardBorderWidth("menu");
  const doneWidth =
    2 * look.size.controlPadX + Math.round(look.px(14) * 1.25) + look.space.md + measureMonospace("Done", look.type.body);
  return { control, gap, rule, pad, border, doneWidth };
}

type Group = "tools" | "inks" | "weights" | "done";

/** The toolbar's rows, height and place on a screen WIDTH wide, with a keyboard KEYBOARD high on a phone. */
function toolbarLayout(look: Look, width: number, keyboard: number) {
  const { control, gap, rule, pad, border, doneWidth } = measures(look);
  const span = (count: number) => count * control + (count - 1) * gap;
  const groups = [
    { group: "tools" as const, width: span(tools.length) },
    { group: "inks" as const, width: span(inks.length) },
    { group: "weights" as const, width: span(weights.length) },
    { group: "done" as const, width: doneWidth },
  ];
  const edge = look.px(16);
  const rows = rowsOf(groups, width - 2 * edge - 2 * (pad + border), rule);
  const height = rows.length * control + (rows.length - 1) * gap + 2 * (pad + border);
  // Clear of the phone's dock and its keyboard, which take the bottom of the screen.
  const dock = look.touch ? look.px(34) + keyboard : 0;
  return { rows, height, edge, dock };
}

/** How much of the bottom of a screen WIDTH wide the toolbar takes while the paper is out, its margin included. */
export function paperToolsInset(look: Look, width: number, keyboard: number): number {
  const { height, edge, dock } = toolbarLayout(look, width, keyboard);
  return dock + edge + height + edge;
}

/** GROUPS' widths, in rows no wider than WIDTH, in order, a rule between groups on a row. */
function rowsOf(groups: readonly { group: Group; width: number }[], width: number, rule: number) {
  const rows: Group[][] = [];
  let used = 0;
  for (const { group, width: own } of groups) {
    const row = rows.at(-1);
    if (row && used + rule * 2 + 1 + own <= width) {
      row.push(group);
      used += rule * 2 + 1 + own;
    } else {
      rows.push([group]);
      used = own;
    }
  }
  return rows;
}

/**
 * The paper's tools, low on the screen while it is out: what to draw, in which
 * ink, how bold, and Done. Excalidraw's own keys pick tools too (1–9, letters).
 */
export function PaperTools() {
  const { out } = usePaperDesk();
  const { canvas } = useWorkspaces();
  const look = useLook();
  const [shown, setShown] = useState(out);
  // Taken out from a workspace, the camera first goes out to the canvas: the tools come as it lands.
  const flying = useRef(false);
  const wasCanvas = useRef(canvas);
  if (wasCanvas.current !== canvas) {
    flying.current = canvas;
    wasCanvas.current = canvas;
  }
  useEffect(() => {
    if (!out) {
      setShown(false);
      return;
    }
    const camera = look.motion.camera;
    const wait = flying.current && "duration" in camera ? camera.duration * 1000 : 0;
    flying.current = false;
    const timer = setTimeout(() => setShown(true), wait);
    return () => clearTimeout(timer);
  }, [out]);
  return <Screen>{out && shown && <Toolbar key="paper-tools" />}</Screen>;
}

function Toolbar() {
  const look = useLook();
  const remote = useRemote();
  const { output, theme, close } = useSession();
  const { tool, pickTool, document } = usePaper();
  const { ink, setInk, weight, setWeight } = usePaperDesk();
  // The pointer leaves a control for the page without the control hearing of it: each stroke the
  // page sends makes the controls anew, so none keeps a hover it no longer has.
  const elements = useSyncExternalStore(document.subscribe, document.getElements);
  const [strokes, setStrokes] = useState(0);
  useEffect(() => setStrokes((count) => count + 1), [elements]);
  const chosenWeight = (weights as readonly number[]).includes(weight) ? weight : weights[0];
  const { control, gap, rule, pad, border } = measures(look);

  const { rows, height, edge, dock } = toolbarLayout(look, output.width, remote.keyboardHeight);
  const away = { opacity: 0, transform: translate(0, look.px(8)) };
  // A picture of a selection of the canvas is of the canvas: the tools step out of it.
  const shot = useSelectionShot();

  const parts: Record<Group, ReactNode> = {
    tools: tools.map(({ tool: type, icon }) => (
      <Button key={type} icon={icon} active={tool.type === type} onPress={() => pickTool(type)} />
    )),
    inks: inks.map((each) => (
      <Swatch key={each} selected={ink === each} onPress={() => setInk(each)}>
        <Rect
          width={look.px(12)}
          height={look.px(12)}
          radius={look.radius}
          fill={inkOf(theme, each)}
          transition={{ fill: look.motion.theme }}
          interactive={false}
        />
      </Swatch>
    )),
    weights: weights.map((each, index) => (
      <Swatch key={each} selected={chosenWeight === each} onPress={() => setWeight(each)}>
        <Rect
          width={look.px(14)}
          height={weightMarks[index]}
          fill={inkOf(theme, ink)}
          transition={{ fill: look.motion.theme }}
          interactive={false}
        />
      </Swatch>
    )),
    done: <Button key="done" icon="check" label="Done" onPress={close} />,
  };

  return (
    <Box
      width={output.width}
      y={output.height - dock - edge - height}
      flexDirection="row"
      justifyContent="center"
      interactive={false}
      // The same toolbar across a reload of the world, rather than a new one arriving.
      layoutId="omarchy-paper-tools"
      opacity={shot ? 0 : 1}
      initial={away}
      exit={away}
      transition={{ default: look.motion.popup, opacity: shot ? instant : look.motion.popup }}
    >
      <Card padding={pad + border} gap={gap}>
        {rows.map((row) => (
          <Box key={`${row.join()}:${strokes}`} flexDirection="row" alignItems="center" gap={gap}>
            {row.map((group, index) => (
              <Fragment key={group}>
                {index > 0 && (
                  <Rect width={1} height={control - 8} marginX={rule - gap} fill={look.color.divider} />
                )}
                {parts[group]}
              </Fragment>
            ))}
          </Box>
        ))}
      </Card>
    </Box>
  );
}

/** A control showing a thing to pick, as a button does: a wash and a hairline, stronger when it is the pick. */
function Swatch({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: ReactNode }) {
  const look = useLook();
  const { color } = look;
  return (
    <Pressable
      onPress={onPress}
      style={({ hovered, pressed }) => ({
        width: look.size.control,
        height: look.size.control,
        alignItems: "center",
        justifyContent: "center",
        radius: innerRadius(look),
        fill: pressed
          ? color.fillPressed
          : selected && hovered
            ? color.fillActiveHover
            : selected
              ? color.fillSelected
              : hovered
                ? color.fillHover
                : color.fill,
        border: {
          width: 1,
          color: hovered ? color.lineHover : selected ? color.fillSelected : color.line,
        },
        transform: scale(pressed ? 0.97 : 1),
        cursor: "pointer",
        transition: { default: look.motion.control, transform: look.motion.press },
      })}
    >
      {children}
    </Pressable>
  );
}
