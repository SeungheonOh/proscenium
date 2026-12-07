/**
 * The keys (Super+K), as Omarchy lists them (Menu.qml openKeybindings): the
 * menu's card, 800 wide, one binding of Keys.tsx to a row, "keys → what they
 * do" with the keys padded to one column, so the arrows line up down the
 * list. Typing keeps the rows that have it; Return closes the list and does
 * what the selected row's keys do.
 */

import { useCallback } from "react";
import { Box, Text } from "proscenium";
import { bindings, type Binding } from "./Keys.js";
import { metrics, OverlayLayer, Presence, useInkMotion } from "./launcher/Overlay.js";
import { Picker } from "./launcher/Picker.js";
import { useSession, useSurfaceIs } from "./session.js";
import { measureMonospace, useLook } from "./style.js";
import { rowInk } from "./ui.js";

export function Hotkeys() {
  const open = useSurfaceIs((surface) => surface?.kind === "hotkeys");
  return (
    <OverlayLayer>
      <Presence open={open}>
        <HotkeysCard key="hotkeys" />
      </Presence>
    </OverlayLayer>
  );
}

/** "Super+Ctrl+V" as Omarchy's list writes it: "SUPER CTRL + V". */
function chord(keys: string): string {
  return keys
    .split(" / ")
    .map((alternative) => {
      const parts = alternative.split("+");
      const key = parts.pop() ?? "";
      return [parts.join(" "), key].filter(Boolean).join(" + ").toUpperCase();
    })
    .join(" / ");
}

/** Maximum chord width in characters before truncating in the keybinding column. */
const maxChordChars = Math.min(35, Math.max(...bindings.map((binding) => chord(binding.keys).length)));

interface HotkeyEntry {
  binding: Binding;
  chordText: string;
  searchText: string;
}

const entries: readonly HotkeyEntry[] = bindings.map((binding) => {
  const chordText = chord(binding.keys);
  return {
    binding,
    chordText,
    searchText: `${chordText} → ${binding.label}`.toLowerCase(),
  };
});

const entryKey = (entry: HotkeyEntry) => `${entry.binding.keys}:${entry.binding.label}`;

function HotkeyRow({ entry, selected }: { entry: HotkeyEntry; selected: boolean }) {
  const look = useLook();
  const ink = useInkMotion();
  const m = metrics(look);
  const tone = rowInk(look, { selected });
  const chordColWidth = Math.min(measureMonospace("W".repeat(maxChordChars), look.type.heading), look.px(290));
  return (
    <Box
      flexDirection="row"
      alignItems="center"
      width="100%"
      paddingX={m.textInset}
      gap={look.space.md}
    >
      <Text
        font={look.font}
        size={look.type.heading}
        weight={500}
        color={tone}
        width={chordColWidth}
        maxLines={1}
        flexShrink={0}
        transition={{ color: ink }}
      >
        {entry.chordText}
      </Text>
      <Text
        font={look.font}
        size={look.type.heading}
        color={selected ? tone : look.color.dim}
        maxLines={1}
        flexShrink={0}
        transition={{ color: ink }}
      >
        →
      </Text>
      <Text
        font={look.font}
        size={look.type.heading}
        weight={500}
        color={tone}
        maxLines={1}
        flexGrow={1}
        flexShrink={1}
        flexBasis={0}
        transition={{ color: ink }}
      >
        {entry.binding.label}
      </Text>
    </Box>
  );
}

const renderEntry = (entry: HotkeyEntry, selected: boolean) => <HotkeyRow entry={entry} selected={selected} />;

function HotkeysCard() {
  const session = useSession();
  // A plain substring of the row, as Omarchy filters it.
  const itemsFor = useCallback((query: string) => {
    const wanted = query.trim().toLowerCase();
    return wanted === "" ? entries : entries.filter((entry) => entry.searchText.includes(wanted));
  }, []);
  return (
    <Picker
      placeholder="Keybindings…"
      width={800}
      maxHeight={500}
      itemsFor={itemsFor}
      keyOf={entryKey}
      renderRow={renderEntry}
      onActivate={(entry) => {
        session.close();
        entry.binding.run?.();
      }}
      empty={(query) => `No matches for “${query.trim()}”`}
    />
  );
}
