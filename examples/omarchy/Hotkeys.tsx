/**
 * The keys (Super+K), as Omarchy lists them (Menu.qml openKeybindings): the
 * menu's card, 800 wide, one binding of Keys.tsx to a row, "keys → what they
 * do" with the keys padded to one column, so the arrows line up down the
 * list. Typing keeps the rows that have it; Return closes the list and does
 * what the selected row's keys do.
 */

import { useCallback } from "react";
import { bindings, type Binding } from "./Keys.js";
import { OverlayLayer, Presence } from "./launcher/Overlay.js";
import { Picker } from "./launcher/Picker.js";
import { ListRow } from "./launcher/Row.js";
import { useSession, useSurfaceIs } from "./session.js";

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

/** The column the keys are padded to, as Omarchy pads them: never wider than 35. */
const column = Math.min(35, Math.max(...bindings.map((binding) => chord(binding.keys).length)));

interface Record {
  binding: Binding;
  text: string;
}

const records: readonly Record[] = bindings.map((binding) => ({
  binding,
  text: `${chord(binding.keys).padEnd(column)} → ${binding.label}`,
}));

const recordKey = (record: Record) => `${record.binding.keys}:${record.binding.label}`;
const renderRecord = (record: Record, selected: boolean) => <ListRow label={record.text} selected={selected} />;

/** What a binding does, where Keys.tsx gives it as something to run. */
function runOf(binding: Binding): (() => void) | undefined {
  const run = (binding as { run?: unknown }).run;
  return typeof run === "function" ? (run as () => void) : undefined;
}

function HotkeysCard() {
  const session = useSession();
  // A plain substring of the row, as Omarchy filters it.
  const itemsFor = useCallback((query: string) => {
    const wanted = query.trim().toLowerCase();
    return wanted === "" ? records : records.filter((record) => record.text.toLowerCase().includes(wanted));
  }, []);
  return (
    <Picker
      placeholder="Keybindings…"
      width={800}
      maxHeight={500}
      itemsFor={itemsFor}
      keyOf={recordKey}
      renderRow={renderRecord}
      onActivate={(record) => {
        session.close();
        runOf(record.binding)?.();
      }}
      empty={(query) => `No matches for “${query.trim()}”`}
    />
  );
}
