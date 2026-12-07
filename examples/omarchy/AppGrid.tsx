/**
 * Every app on one grid (Super+Alt+Space, and the dock's apps button), after
 * Omarchy's plugins/dock/AppGrid.qml: seven columns of 123-pixel cells, four
 * rows in view, a 56-pixel icon over the app's name. Type to narrow it, as
 * Omarchy's AppSearch scores a match; the arrows, Tab, Home, End and the page
 * keys move the selection, which washes the app's cell, shows its whole name
 * (every other name keeps to one line, cut with "…") and its version;
 * Return launches; Escape clears what was typed, then closes. The grid scrolls
 * by whole rows, gliding, to keep the selection in view. A right click has
 * Open and Keep in Dock.
 *
 * Icons never pop in: the first page's are held from the start, and every
 * app's while the grid is open, so a search or a jump finds them drawn.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Group, Image, instant, Preload, Rect, Text, type StageKeyEvent, type StagePointerEvent, type StageWheelEvent } from "proscenium";
import { largeIconFile } from "../lib/system/applications.js";
import { launchApp } from "./DesktopDock.js";
import { refreshVersions, searchApps, useVersions } from "./dockModel.js";
import { useInstalled, useRememberLaunch, type Application } from "./Launcher.js";
import { Field, isModifier, Overlay, OverlayLayer, Presence, useEscape, useInkMotion, useLeaving } from "./launcher/Overlay.js";
import { Held } from "./launcher/Picker.js";
import { useSession, useSurfaceIs } from "./session.js";
import { alpha, measureMonospace, mouseButton, useLook, type Look } from "./style.js";
import { cardBorderWidth, ContextMenu, contextMenuHeight, edgeFade, Icon, innerRadius, rowFill, rowInk } from "./ui.js";

/** The grid's sizes, after AppGrid.qml:31-52 at font size 12. */
interface GridMetrics {
  icon: number;
  cellWidth: number;
  cellHeight: number;
  /** Inside a cell: above the icon, between it and the name, the name's lines, the version's. */
  cellPad: number;
  gutter: number;
  labelGap: number;
  line: number;
  captionLine: number;
  /** How many letters of a name fit on one line. */
  letters: number;
  columns: number;
  rows: number;
  border: number;
  pad: number;
  header: number;
  headerGap: number;
  margin: number;
}

/** A line of text in the shell's font: JetBrains Mono's ascent and descent are 1.32 of its size. */
const lineOf = (size: number) => Math.ceil(size * 1.32);

function gridMetrics(look: Look): GridMetrics {
  const icon = look.px(56);
  const cellWidth = Math.round(icon * 2.2);
  const cellPad = look.space.lg;
  const gutter = look.space.sm;
  const line = lineOf(look.type.body);
  const captionLine = lineOf(look.type.caption);
  const labelWidth = cellWidth - (gutter + look.space.md) * 2;
  return {
    icon,
    cellWidth,
    cellHeight: cellPad * 2 + icon + look.space.md + line * 2 + look.space.xs + captionLine,
    cellPad,
    gutter,
    labelGap: look.space.md,
    line,
    captionLine,
    // The font is monospaced: a letter advances six tenths of its size.
    letters: Math.max(1, Math.floor(labelWidth / Math.max(1, measureMonospace("W", look.type.body)))),
    columns: 7,
    rows: 4,
    border: cardBorderWidth("launcher"),
    pad: look.size.panelPad,
    header: Math.max(look.px(36), look.type.heading + look.size.controlPadY * 2),
    headerGap: look.space.xl,
    margin: look.px(40),
  };
}

/** NAME on one line of LETTERS, ending in "…" if it is cut: how a name stands in a cell that is not selected. */
export function shortName(name: string, letters: number): string {
  return name.length <= letters ? name : `${name.slice(0, letters - 1).trimEnd()}…`;
}

/** NAME in at most two lines of LETTERS, broken between words where it can, the second ending in "…" if it is cut. */
export function wrapName(name: string, letters: number): string[] {
  const lines: string[] = [];
  let line = "";
  const words = name.split(/\s+/).filter(Boolean);
  for (let index = 0; index < words.length; index++) {
    let word = words[index]!;
    while (word.length > 0) {
      const room = line === "" ? letters : letters - line.length - 1;
      if (word.length <= room) {
        line = line === "" ? word : `${line} ${word}`;
        word = "";
      } else if (line === "" ) {
        lines.push(word.slice(0, letters));
        word = word.slice(letters);
      } else {
        lines.push(line);
        line = "";
      }
      if (lines.length === 2) {
        const rest = [line, word, ...words.slice(index + 1)].filter(Boolean).join(" ");
        if (rest) lines[1] = `${lines[1]!.slice(0, letters - 1)}…`;
        return lines;
      }
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 2);
}

/** An app's large icon file, looked up once: the search of the icon theme takes a while, and every opening asks for all of them. */
const icons = new Map<string, string | null>();
/** False for the moment an overlay takes to arrive, then true: what can wait is built after its first frames. */
export function useSettled(milliseconds = 260): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), milliseconds);
    return () => clearTimeout(timer);
  }, []);
  return settled;
}

const iconOf = (app: Application) => {
  const key = app.icon ?? "";
  if (!icons.has(key)) icons.set(key, largeIconFile(app.icon) ?? null);
  return icons.get(key) ?? undefined;
};

export function AppGrid() {
  const open = useSurfaceIs((surface) => surface?.kind === "apps");
  return (
    <OverlayLayer>
      <FirstPage />
      <Presence open={open}>
        <Grid key="apps" />
      </Presence>
    </OverlayLayer>
  );
}

/** The icons of the grid's first page, held from the start: it opens with them drawn. */
function FirstPage() {
  const look = useLook();
  const installed = useInstalled();
  const m = gridMetrics(look);
  const sources = useMemo(
    () =>
      searchApps(installed, "")
        .slice(0, m.columns * (m.rows + 1))
        .flatMap((app) => iconOf(app) ?? []),
    [installed, m.columns, m.rows],
  );
  return <Preload sources={sources} size={m.icon} />;
}

function Grid() {
  const look = useLook();
  const session = useSession();
  const leaving = useLeaving();
  const installed = useInstalled();
  const remember = useRememberLaunch();
  const versions = useVersions();
  const m = gridMetrics(look);
  const { output, theme } = session;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [top, setTop] = useState(0);
  const [menu, setMenu] = useState<{ app: Application; x: number; y: number } | null>(null);
  const travel = useRef(0);
  // A new query starts the grid over in place; a move of the selection glides.
  const [jump, setJump] = useState(false);
  useLayoutEffect(() => {
    if (jump) setJump(false);
  }, [jump]);

  useEffect(refreshVersions, []);
  useEscape(() => {
    if (!menu) return false;
    setMenu(null);
    return true;
  });

  const apps = useMemo(() => searchApps(installed, query), [installed, query]);
  // Every icon the grid can show is held while it is open.
  const held = useMemo(() => installed.flatMap((app) => iconOf(app) ?? []), [installed]);

  // The card fits whole columns, centred in the room under the bar, at least 40 from its edges.
  const inset = m.pad + m.border;
  const room = output.height - look.barHeight;
  const cardWidth = Math.min(output.width - m.margin * 2, m.columns * m.cellWidth + inset * 2);
  const columns = Math.max(1, Math.floor((cardWidth - inset * 2) / m.cellWidth));
  const gridWidth = columns * m.cellWidth;
  const cardHeight = Math.min(room - m.margin * 2, inset * 2 + m.header + m.headerGap + m.rows * m.cellHeight);
  const gridHeight = cardHeight - inset * 2 - m.header - m.headerGap;
  const rows = Math.max(1, Math.floor(gridHeight / m.cellHeight));
  const frame = {
    x: Math.round((output.width - cardWidth) / 2),
    y: look.barHeight + Math.round((room - cardHeight) / 2),
    width: cardWidth,
    height: cardHeight,
  };
  const totalRows = Math.ceil(apps.length / columns);
  const maxTop = Math.max(0, totalRows - rows);
  const index = Math.max(0, Math.min(selected, apps.length - 1));

  /** Selects AT, scrolling by whole rows so its row is in view, with the row each side of it where there is one. */
  const select = (at: number) => {
    if (apps.length === 0) return;
    const next = Math.max(0, Math.min(apps.length - 1, at));
    setSelected(next);
    const row = Math.floor(next / columns);
    const around = rows >= 3 ? 1 : 0;
    setTop((was) => {
      let to = was;
      if (row + around >= to + rows) to = row + around - rows + 1;
      if (row - around < to) to = row - around;
      return Math.max(0, Math.min(maxTop, to));
    });
  };

  const type = (text: string) => {
    setQuery(text);
    setSelected(0);
    setTop(0);
    setMenu(null);
    setJump(true);
  };

  const open = (app: Application) => {
    remember(app.id);
    session.close();
    launchApp(app.id, theme);
  };

  const key = (event: StageKeyEvent): boolean => {
    if (leaving) return true;
    if (event.modifiers.includes("alt") || event.modifiers.includes("logo") || event.modifiers.includes("control")) return false;
    if (isModifier(event.key)) return false;
    setMenu(null);
    switch (event.key) {
      case "Left":
      case "KP_Left":
        select(index - 1);
        return true;
      case "Right":
      case "KP_Right":
        select(index + 1);
        return true;
      case "Up":
      case "KP_Up":
        select(index - columns);
        return true;
      case "Down":
      case "KP_Down":
        select(index + columns);
        return true;
      case "Home":
      case "KP_Home":
        select(0);
        return true;
      case "End":
      case "KP_End":
        select(apps.length - 1);
        return true;
      case "Prior":
      case "Page_Up":
      case "KP_Prior":
        select(index - columns * rows);
        return true;
      case "Next":
      case "Page_Down":
      case "KP_Next":
        select(index + columns * rows);
        return true;
      case "Return":
      case "KP_Enter": {
        const app = apps[index];
        if (app) open(app);
        return true;
      }
    }
    return false;
  };

  const onWheel = (event: StageWheelEvent) => {
    if (event.orientation !== "vertical") return;
    event.stopPropagation();
    let by = 0;
    if (event.source === "wheel") by = Math.sign(event.delta);
    else {
      travel.current += event.delta;
      by = Math.trunc(travel.current / m.cellHeight);
      travel.current -= by * m.cellHeight;
    }
    if (by !== 0) setTop((was) => Math.max(0, Math.min(maxTop, was + by)));
  };

  const pinned = menu ? session.dock.pinned.includes(menu.app.id) : false;
  const menuRows = menu
    ? [
        { label: "Open", onPress: () => open(menu.app) },
        {
          label: pinned ? "Remove from Dock" : "Keep in Dock",
          onPress: () => {
            const pins = session.dock.pinned.filter((id) => id !== menu.app.id);
            session.setDock({ pinned: pinned ? pins : [...pins, menu.app.id] });
            setMenu(null);
          },
        },
      ]
    : [];
  const menuWide = Math.max(
    look.px(160) + (look.space.sm + 1) * 2,
    Math.max(0, ...menuRows.map((row) => measureMonospace(row.label, look.type.title))) +
      2 * look.size.controlPadX +
      2 * (look.space.sm + 1),
  );
  const gaps = look.space.xs;
  const reach = look.px(20);

  // Rows near those in view: a glide of a page has the next one drawn as it comes. Opening, only the rows in
  // view (and the one under them) are built, so the card's first frame is not held up by rows nobody sees yet;
  // the others follow once it has arrived.
  const settled = useSettled();
  const first = Math.max(0, (top - (settled ? rows : 0)) * columns);
  const last = Math.min(apps.length, (top + (settled ? rows * 2 : rows + 1)) * columns);
  const shown = apps.slice(first, last);
  const ink = useInkMotion();
  const selectedApp = apps[index];
  const glide = jump ? instant : look.motion.glide;

  return (
    <Overlay
      frame={frame}
      variant="launcher"
      onClose={session.close}
      over={
        menu && (
          <ContextMenu
            key={menu.app.id}
            x={Math.min(menu.x, output.width - menuWide - gaps)}
            y={Math.min(menu.y, output.height - contextMenuHeight(look, menuRows.length) - gaps)}
            width={menuWide}
            rows={menuRows}
            origin={0}
          />
        )
      }
    >
      <Box width={gridWidth} height="100%" alignSelf="center" flexDirection="column">
        {/* Omarchy's search well: a 6% wash the grid's width less its gutters, the text 10 in. */}
        <Box
          marginLeft={m.gutter}
          marginRight={m.gutter}
          height={m.header}
          flexShrink={0}
          paddingX={look.size.controlPadX}
          radius={innerRadius(look)}
          fill={alpha(look.color.text, 0.06)}
          justifyContent="center"
          transition={{ fill: look.motion.theme }}
        >
          <Field value={query} onChange={type} placeholder="Search apps…" onKey={key} onTab={(by) => select(index + by)} onClose={session.close} />
        </Box>
        <Box height={m.headerGap} flexShrink={0} />
        <Box
          width={gridWidth}
          height={gridHeight}
          flexShrink={0}
          clip
          onWheel={onWheel}
          shaders={[
            {
              id: "edges",
              shader: edgeFade,
              uniforms: { top: top > 0 ? reach : 0, bottom: top < maxTop ? reach : 0 },
              transition: look.motion.quick,
            },
          ]}
        >
          {apps.length === 0 ? (
            <Box width={gridWidth} height={gridHeight} alignItems="center" justifyContent="center">
              <Text font={look.font} size={look.type.title} color={look.color.dim} maxLines={1} transition={{ color: look.motion.theme }}>
                {installed.length === 0 ? "Looking for apps…" : `No apps match “${query.trim()}”`}
              </Text>
            </Box>
          ) : (
            <Group x={0} y={-top * m.cellHeight} transition={{ y: jump ? instant : look.motion.scroll }}>
              {/* The selection: the wash every list's selected row takes, over the whole cell, gliding between cells. */}
              {selectedApp && (
                <Rect
                  x={(index % columns) * m.cellWidth + m.gutter}
                  y={Math.floor(index / columns) * m.cellHeight + m.gutter}
                  width={m.cellWidth - m.gutter * 2}
                  height={m.cellHeight - m.gutter * 2}
                  radius={innerRadius(look)}
                  fill={rowFill(look, { selected: true })}
                  interactive={false}
                  transition={{ default: glide, fill: look.motion.theme }}
                />
              )}
              {shown.map((app, offset) => {
                const at = first + offset;
                return (
                  <Cell
                    key={app.id}
                    app={app}
                    x={(at % columns) * m.cellWidth}
                    y={Math.floor(at / columns) * m.cellHeight}
                    selected={at === index}
                    version={at === index ? (versions.get(app.id) ?? "") : ""}
                    ink={ink}
                    onHover={() => {
                      if (at !== index && !menu) setSelected(at);
                    }}
                    onPress={(event) => {
                      setSelected(at);
                      if (event.button === mouseButton.right) setMenu({ app, x: event.screenX, y: event.screenY });
                      else if (menu) setMenu(null);
                      else open(app);
                    }}
                  />
                );
              })}
            </Group>
          )}
        </Box>
      </Box>
      {!leaving && <Held sources={held} size={m.icon} />}
    </Overlay>
  );
}

interface CellProps {
  app: Application;
  x: number;
  y: number;
  selected: boolean;
  version: string;
  ink: ReturnType<typeof useInkMotion>;
  onHover: () => void;
  onPress: (event: StagePointerEvent) => void;
}

function Cell({ app, x, y, selected, version, ink, onHover, onPress }: CellProps) {
  const look = useLook();
  const m = gridMetrics(look);
  const image = iconOf(app);
  // Selected, the whole name, on two lines if it needs them; otherwise one line, so every row of names reads as one line.
  const lines = selected ? wrapName(app.name, m.letters) : [shortName(app.name, m.letters)];
  const labelWidth = m.cellWidth - (m.gutter + look.space.md) * 2;
  const labelTop = m.cellPad + m.icon + m.labelGap;
  const color = rowInk(look, { selected });
  return (
    <Group
      x={x}
      y={y}
      width={m.cellWidth}
      height={m.cellHeight}
      cursor="pointer"
      // Only the pointer's own motion selects: a cell scrolled under a still pointer does not take the selection.
      onPointerMove={onHover}
      onPointerDown={(event: StagePointerEvent) => event.stopPropagation()}
      onPointerUp={(event: StagePointerEvent) => {
        if (event.localX >= 0 && event.localY >= 0 && event.localX <= m.cellWidth && event.localY <= m.cellHeight) onPress(event);
      }}
    >
      {image ? (
        <Image src={image} x={Math.round((m.cellWidth - m.icon) / 2)} y={m.cellPad} width={m.icon} height={m.icon} fit="contain" interactive={false} />
      ) : (
        <Box x={Math.round((m.cellWidth - m.icon) / 2)} y={m.cellPad} width={m.icon} height={m.icon} alignItems="center" justifyContent="center" interactive={false}>
          <Icon icon="apps" size={40} color={alpha(look.color.text, 0.7)} />
        </Box>
      )}
      {lines.map((line, at) => (
        <Text
          key={at}
          x={m.gutter + look.space.md}
          y={labelTop + at * m.line}
          width={labelWidth}
          align="center"
          font={look.font}
          size={look.type.body}
          color={color}
          maxLines={1}
          interactive={false}
          transition={{ color: ink }}
        >
          {line}
        </Text>
      ))}
      {/* The selected app shows its version beneath its name. */}
      {selected && version !== "" && (
        <Text
          x={m.gutter + look.space.md}
          y={labelTop + lines.length * m.line + look.space.xs * 2}
          width={labelWidth}
          align="center"
          font={look.font}
          size={look.type.caption}
          color={look.color.dim}
          maxLines={1}
          interactive={false}
          initial={{ opacity: 0 }}
          transition={{ opacity: look.motion.quick, color: look.motion.theme }}
        >
          {version}
        </Text>
      )}
    </Group>
  );
}
