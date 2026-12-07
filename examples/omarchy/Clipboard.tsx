/**
 * The clipboard's history (Super+Ctrl+V), as Omarchy's clipboard manager
 * draws it (plugins/clipboard/Clipboard.qml): a card 875 by 600, what was
 * copied on the left, the selected entry in full on the right. The history is
 * kept across reloads and restarts, the newest 100 entries.
 *
 * Return pastes the entry into the window that had the keyboard, as
 * omarchy-clipboard-paste-text does: the card goes, the entry goes on the
 * clipboard and Shift+Insert is pressed in that window. Shift+Return only
 * copies, Alt+Return opens a link or a path, Delete forgets the selected entry
 * and Shift+Delete all of them, after asking. On a compositor that cannot send
 * keys, Return copies and says so, for the window's own paste.
 *
 * Omarchy's universal clipboard keys are here too (bindings/clipboard.lua):
 * Super+C, Super+V and Super+X press Ctrl+C, Ctrl+V and Ctrl+X in the focused
 * window, Ctrl+Shift+C and Ctrl+Shift+V in a terminal, and Super+A Ctrl+A.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, hasFeature, launch, Rect, sendKeys, Shortcut, Text, useClipboard, useFeature, useFocusedWindow, usePersistentState, type StageKeyEvent } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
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
import { useLocked } from "./Lock.js";
import { resolveRules } from "./rules.js";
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

/** What was put on the clipboard only to be pasted, and is not kept: an emoji, as Omarchy copies it marked sensitive. */
let unkept: string | null = null;

/**
 * Puts TEXT into WINDOW, as Omarchy's pickers do (omarchy-clipboard-paste-text,
 * omarchy-menu-emoji-insert): it goes on the clipboard, and Shift+Insert, which
 * GTK, Qt, Chromium and Omarchy's terminals all take as paste, is pressed in
 * the window, whatever keys are held. The clipboard is the compositor's before
 * the key is sent, so nothing waits (Omarchy waits 150 ms for wl-copy). Call it
 * after closing the picker, in the same handler: the key goes out after the
 * commit that lets go of the keyboard. Returns whether it is pasted: without
 * "send-keys" or a window, TEXT is only copied. KEEP false leaves what is pasted out of the history.
 */
export function pasteInto(window: number | null, text: string, copy: (text: string) => void, keep = true): boolean {
  const pastes = window !== null && hasFeature("send-keys");
  // Only copied, it is kept: it is what the user will paste.
  if (!keep && pastes) unkept = text;
  copy(text);
  if (!pastes) return false;
  void sendKeys("Shift+Insert", window);
  return true;
}

/** Takes what is copied into the kept history as it is copied, whether or not the card is open. */
function Keeper() {
  const { history } = useClipboard();
  const [, setClips] = usePersistentState<string[]>(historyKey, []);
  const newest = history[0];
  useEffect(() => {
    if (newest === undefined || newest.trim() === "") return;
    if (newest === unkept) {
      unkept = null;
      return;
    }
    setClips((all) => (all[0] === newest ? all : [newest, ...all.filter((each) => each !== newest)].slice(0, kept)));
  }, [newest]);
  return null;
}

export function Clipboard() {
  const { surface } = useSession();
  return (
    <OverlayLayer>
      <Keeper />
      <UniversalKeys />
      <Presence open={surface?.kind === "launcher" && surface.mode === "clipboard"}>
        <ClipboardCard key="clipboard" />
      </Presence>
    </OverlayLayer>
  );
}

/**
 * Omarchy's universal clipboard keys: the window's own copy, paste and cut,
 * pressed for it with exactly Ctrl (and Shift in a terminal), whatever else is
 * held. Over an open surface the keys are its own. They go on the key's release:
 * sent while it is still down, the compositor hands the window the keyboard
 * again and re-offers the clipboard, and foot drops the paste it began.
 */
function UniversalKeys() {
  const meta = useMeta();
  const sends = useFeature("send-keys");
  const locked = useLocked();
  const { surface } = useSession();
  if (locked || surface) return null;
  // Held even by a compositor that cannot press keys for a window, as Omarchy always binds them: no stray letter reaches the window.
  const press = (chord: string, inTerminal = chord) => () => {
    const id = meta.focused;
    if (!sends) return;
    const info = id !== null ? meta.windows.get(id) : undefined;
    if (id === null || !info) return;
    // A terminal is what Omarchy's rules tag one (apps/terminals.lua).
    const terminal = resolveRules(info, meta.state.tags?.[id] ?? []).tags.includes("terminal");
    void sendKeys(terminal ? inTerminal : chord, id);
  };
  return (
    <>
      <Shortcut keys="Super+A" onRelease={press("Ctrl+a")} />
      <Shortcut keys="Super+C" onRelease={press("Ctrl+c", "Ctrl+Shift+c")} />
      <Shortcut keys="Super+V" onRelease={press("Ctrl+v", "Ctrl+Shift+v")} />
      <Shortcut keys="Super+X" onRelease={press("Ctrl+x")} />
    </>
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
  // The window the keyboard was in as the card came: what it pastes into.
  const focusedNow = useFocusedWindow();
  const target = useRef(focusedNow);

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
  const paste = (text: string) => {
    session.close();
    if (!pasteInto(target.current, text, copy)) session.notify({ icon: "clipboard", title: "Copied", body: oneLine(text) });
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
      else if (shift) take(current);
      else paste(current);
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
              onActivate={(at) => shown[at] !== undefined && paste(shown[at]!)}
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
