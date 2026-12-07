/**
 * The clipboard's history (Super+Ctrl+V), as Omarchy's clipboard manager
 * draws it (plugins/clipboard/Clipboard.qml): a card 875 by 600, what was
 * copied on the left, the selected entry in full on the right. The history is
 * kept across reloads and restarts, the newest 100 entries.
 *
 * Omarchy's Return pastes into the window that had the keyboard by typing
 * Shift+Insert into it (wtype); here no program but the compositor's own
 * drive may type into a window, so Return copies the entry and closes, and
 * the window's own paste puts it in. Shift+Return copies too, Alt+Return
 * opens a link or a path, Delete forgets the selected entry and Shift+Delete
 * all of them, after asking.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, launch, Rect, Text, useClipboard, usePersistentState, type StageKeyEvent } from "proscenium";
import { Pressable, ScrollView } from "proscenium/ui";
import { useConfirm } from "./Confirm.js";
import {
  EmptyState,
  Field,
  listKey,
  metrics,
  movedBy,
  Overlay,
  OverlayLayer,
  Presence,
  useFixedFrame,
  useInkMotion,
} from "./launcher/Overlay.js";
import { layoutRows, PickList } from "./launcher/PickList.js";
import { useSession } from "./session.js";
import { alpha, useLook } from "./style.js";

/** How many entries the history keeps. */
const kept = 100;

const historyKey = "omarchy.clipboard.history";

/** The history, newest first, and what can be done to it. */
export interface ClipHistory {
  clips: readonly string[];
  /** Puts TEXT on the clipboard, which makes it the newest entry. */
  copy: (text: string) => void;
  remove: (text: string) => void;
  clear: () => void;
}

/** What was copied, kept across reloads: the clipboard's history as the shell shows it. */
export function useClipHistory(): ClipHistory {
  const [clips, setClips] = usePersistentState<string[]>(historyKey, []);
  const clipboard = useClipboard();
  return useMemo(
    () => ({
      clips,
      copy: clipboard.copy,
      remove: (text) => setClips((all) => all.filter((each) => each !== text)),
      clear: () => {
        setClips([]);
        clipboard.clear();
      },
    }),
    [clips, clipboard],
  );
}

/** Takes what is copied into the kept history as it is copied, whether or not the card is open. */
function Keeper() {
  const { history } = useClipboard();
  const [, setClips] = usePersistentState<string[]>(historyKey, []);
  const newest = history[0];
  useEffect(() => {
    if (newest === undefined || newest.trim() === "") return;
    setClips((all) => (all[0] === newest ? all : [newest, ...all.filter((each) => each !== newest)].slice(0, kept)));
  }, [newest]);
  return null;
}

export function Clipboard() {
  const { surface } = useSession();
  return (
    <OverlayLayer>
      <Keeper />
      <Presence open={surface?.kind === "launcher" && surface.mode === "clipboard"}>
        <ClipboardCard key="clipboard" />
      </Presence>
    </OverlayLayer>
  );
}

/** One line of TEXT: its whitespace, newlines too, as single spaces. */
const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");

/** Whether TEXT is something Alt+Return can open: a link, or a path. */
const openable = (text: string) => /^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text.trim()) || /^(?:~|\.{1,2})?\/\S*$/.test(text.trim());

function ClipboardCard() {
  const session = useSession();
  const look = useLook();
  const m = metrics(look);
  const { clips, copy, remove, clear } = useClipHistory();
  const confirm = useConfirm();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const frame = useFixedFrame(875, 600);

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return wanted === "" ? clips : clips.filter((clip) => clip.toLowerCase().includes(wanted));
  }, [clips, query]);
  const index = shown.length === 0 ? -1 : Math.min(selected, shown.length - 1);
  const current = index >= 0 ? shown[index]! : null;

  const inner = frame.width - 2 * m.pad;
  const body = frame.height - 2 * m.pad - m.header - m.headerGap;
  const half = Math.floor(inner / 2);
  const listWidth = half - m.pad;
  const rows = useMemo(() => layoutRows(shown.map(() => m.row), -1, { ...m, gap: look.px(4) }), [shown, m.row]);

  const take = (text: string) => {
    copy(text);
    session.notify({ icon: "clipboard", title: "Copied", body: oneLine(text) });
    session.close();
  };
  const open = (text: string) => {
    if (!openable(text)) return;
    session.close();
    launch(["xdg-open", text.trim().replace(/^~/, process.env.HOME ?? "~")]);
  };
  const askClear = () =>
    clips.length > 0 &&
    confirm.ask({
      message: "Delete entire clipboard history?",
      confirm: "Delete",
      run: () => {
        clear();
        setSelected(0);
      },
    });

  const key = (event: StageKeyEvent) => {
    if (confirm.key(event)) return true;
    const shift = event.modifiers.includes("shift");
    const alt = event.modifiers.includes("alt");
    if (event.key === "Delete" || event.key === "KP_Delete") {
      if (shift) askClear();
      else if (current !== null) remove(current);
      return true;
    }
    if (event.key === "Home" || event.key === "End") {
      if (shown.length > 0) setSelected(event.key === "Home" ? 0 : shown.length - 1);
      return true;
    }
    if ((event.key === "Return" || event.key === "KP_Enter") && current !== null) {
      if (alt) open(current);
      else take(current);
      return true;
    }
    const meaning = listKey(event);
    if (!meaning) return false;
    const next = movedBy(meaning, Math.max(0, index), shown.length);
    if (next !== null && shown.length > 0) setSelected(next);
    return true;
  };

  const renderClip = useCallback((clip: string, isSelected: boolean) => <ClipRow clip={clip} selected={isSelected} />, []);

  return (
    <Overlay frame={frame} onClose={session.close} over={confirm.view(frame)}>
      <Field
        value={query}
        onChange={(text) => {
          setQuery(text);
          setSelected(0);
        }}
        placeholder="Search clipboard…"
        onKey={key}
        onClose={session.close}
        onTab={(by) => shown.length > 0 && setSelected(movedBy({ kind: "move", by }, Math.max(0, index), shown.length)!)}
        trailing={clips.length > 0 && <HeaderButton glyph="󰆴" onPress={askClear} danger />}
      />
      <Box height={m.headerGap} flexShrink={0} />
      {shown.length === 0 ? (
        <EmptyState
          glyph="󰅌"
          text={clips.length === 0 ? "Clipboard is empty" : `No matches for “${query.trim()}”`}
          width={inner}
          height={body}
        />
      ) : (
        <Box flexDirection="row" width={inner} height={body} flexShrink={0}>
          <Box width={half} height={body}>
            <PickList
              items={shown}
              keyOf={clipKey}
              renderRow={renderClip}
              layout={rows}
              selected={index}
              onSelect={setSelected}
              onActivate={(at) => shown[at] !== undefined && take(shown[at]!)}
              width={listWidth}
              height={body}
              resetKey={query}
            />
          </Box>
          <Preview text={current ?? ""} width={inner - half} height={body} onCopy={() => current !== null && take(current)} onOpen={current !== null && openable(current) ? () => open(current) : undefined} />
        </Box>
      )}
    </Overlay>
  );
}

const clipKey = (clip: string) => clip;

/** A row of the history: the entry on one line, 14 pixels, 12 in from the row's edge. */
function ClipRow({ clip, selected }: { clip: string; selected: boolean }) {
  const look = useLook();
  const ink = useInkMotion();
  return (
    <>
      <Box width={look.px(12)} flexShrink={0} />
      <Text
        font={look.font}
        size={look.type.title}
        color={selected ? look.color.accent : look.color.text}
        maxLines={1}
        flexShrink={1}
        transition={{ color: ink }}
      >
        {oneLine(clip) || " "}
      </Text>
      <Box width={look.px(12)} flexShrink={0} />
    </>
  );
}

interface PreviewProps {
  text: string;
  width: number;
  height: number;
  onCopy: () => void;
  onOpen?: () => void;
}

/** The selected entry in full, behind a hairline, and what can be done with it. */
function Preview({ text, width, height, onCopy, onOpen }: PreviewProps) {
  const look = useLook();
  const m = metrics(look);
  const actions = look.px(26);
  return (
    <Box width={width} height={height} flexShrink={0}>
      <Rect
        position="absolute"
        x={0}
        y={0}
        width={1}
        height={height}
        fill={alpha(look.color.text, 0.28)}
        transition={{ fill: look.motion.theme }}
      />
      <ScrollView key={text} position="absolute" x={m.pad} y={0} width={width - m.pad} height={height - actions - m.headerGap} bounces={look.touch}>
        <Text font={look.font} size={look.type.title} color={look.color.text} width={width - m.pad - look.px(8)} lineHeight={1.4}>
          {text}
        </Text>
      </ScrollView>
      <Box position="absolute" x={0} y={height - actions} width={width} height={actions} flexDirection="row" justifyContent="flex-end" gap={look.space.sm}>
        <Action glyph="󰆏" label="Copy" onPress={onCopy} />
        {onOpen && <Action glyph="󰏌" label="Open" onPress={onOpen} />}
      </Box>
    </Box>
  );
}

/** A small action under the preview: a glyph and a word at 11 pixels. */
function Action({ glyph, label, onPress }: { glyph: string; label: string; onPress: () => void }) {
  const look = useLook();
  const { color } = look;
  return (
    <Pressable
      onPress={onPress}
      style={({ hovered, pressed }) => ({
        height: look.px(26),
        flexDirection: "row",
        alignItems: "center",
        gap: look.space.md,
        paddingX: look.size.controlPadX,
        radius: look.radius,
        fill: pressed ? color.fillPressed : hovered ? color.fillHover : alpha(color.text, 0),
        cursor: "pointer",
        transition: { default: look.motion.quick },
      })}
    >
      {({ hovered }) => (
        <>
          <Text font={look.font} size={look.type.small} color={hovered ? color.accent : alpha(color.text, 0.7)}>
            {glyph}
          </Text>
          <Text font={look.font} size={look.type.small} color={hovered ? color.accent : alpha(color.text, 0.7)}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** A glyph button at the search line's end, as Omarchy's PanelActionButton: 0.55, red under the pointer when it destroys. */
export function HeaderButton({ glyph, onPress, danger = false }: { glyph: string; onPress: () => void; danger?: boolean }) {
  const look = useLook();
  const m = metrics(look);
  const { color } = look;
  return (
    <Pressable
      onPress={onPress}
      style={{ width: m.header, height: m.header, alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer" }}
    >
      {({ hovered }) => (
        <Text
          font={look.font}
          size={look.type.heading}
          color={hovered ? (danger ? color.red : color.accent) : alpha(color.text, 0.55)}
          transition={{ color: look.motion.quick }}
        >
          {glyph}
        </Text>
      )}
    </Pressable>
  );
}
