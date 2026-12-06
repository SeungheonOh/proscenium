/**
 * The keys (Super+K): every binding of Keys.tsx by its group, in columns that
 * show them all at once: two, or three when the list has outgrown two. Typing
 * dims the ones that do not match; nothing moves.
 * A screen too narrow for columns gets one list to scroll, keys under what
 * they do, and there typing leaves only the ones that match.
 */

import { useState } from "react";
import { Box } from "proscenium";
import { ScrollView } from "proscenium/ui";
import { config } from "./config.js";
import { bindings, type Binding } from "./Keys.js";
import { fold } from "./launcher/fuzzy.js";
import {
  cardChrome,
  Field,
  fieldGap,
  fieldHeight,
  Overlay,
  OverlayLayer,
  useOverlayFrame,
} from "./launcher/Overlay.js";
import { useInks } from "./launcher/ink.js";
import { useSession } from "./session.js";
import { useLook, type Look } from "./style.js";
import { Keys, Label } from "./ui.js";

interface Section {
  title: Binding["group"];
  bindings: Binding[];
}

/** The bindings by group, groups in the order they first appear. */
function sections(): Section[] {
  const found: Section[] = [];
  for (const binding of bindings) {
    const section = found.find((each) => each.title === binding.group);
    if (section) section.bindings.push(binding);
    else found.push({ title: binding.group, bindings: [binding] });
  }
  return found;
}

/** A column's share of the card's width, at font size 12. */
const columnWidth = 470;

/** Sizes of the list's parts. */
function measures(look: Look) {
  return { row: look.px(24), heading: look.px(22), between: look.space.xxl, gutter: look.px(32) };
}

function sectionHeight(section: Section, look: Look): number {
  const { row, heading } = measures(look);
  return heading + section.bindings.length * row;
}

function columnHeight(column: readonly Section[], look: Look): number {
  const { between } = measures(look);
  return column.reduce((sum, section) => sum + sectionHeight(section, look), 0) + Math.max(0, column.length - 1) * between;
}

/** SECTIONS in COUNT columns, in order, split where the tallest column comes out shortest. */
function columnsOf(all: readonly Section[], count: number, look: Look): Section[][] {
  if (count <= 1 || all.length <= 1) return [[...all]];
  let best: Section[][] = [[...all]];
  let bestHeight = Infinity;
  for (let split = 1; split < all.length; split++) {
    const rest = columnsOf(all.slice(split), count - 1, look);
    const columns = [all.slice(0, split), ...rest];
    const height = Math.max(...columns.map((column) => columnHeight(column, look)));
    if (height < bestHeight) {
      best = columns;
      bestHeight = height;
    }
  }
  return best;
}

/** Whether BINDING has every word of QUERY in its label, its keys or its group. */
function matches(binding: Binding, query: string): boolean {
  const text = fold(`${binding.label} ${binding.keys.replaceAll("+", " ")} ${binding.group}`);
  return fold(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function Hotkeys() {
  const { surface } = useSession();
  return <OverlayLayer>{surface?.kind === "hotkeys" && <HotkeysCard />}</OverlayLayer>;
}

function HotkeysCard() {
  const session = useSession();
  const look = useLook();
  const inks = useInks();
  const [query, setQuery] = useState("");
  // How tall the one list came out, labels wrapped: the card is no taller than it.
  const [tall, setTall] = useState<number | null>(null);
  const { gutter } = measures(look);

  const above = cardChrome(look) + fieldHeight(look) + fieldGap(look);
  const tallest = (columns: Section[][]) => Math.max(...columns.map((column) => columnHeight(column, look)));
  // Columns where the screen has the width for them, one list on a phone: as
  // few columns as show every key without scrolling, two before three.
  const wide = session.output.width >= look.px(720);
  const all = sections();
  const fits = session.output.height - look.barHeight - 2 * look.px(config.gapsOut) - above;
  const two = columnsOf(all, 2, look);
  const columns = !wide ? [all] : tallest(two) <= fits ? two : columnsOf(all, 3, look);
  const height = tallest(columns);
  // The one list is as tall as its labels wrap, and more than a screen either way: it gets all the room.
  const frame = useOverlayFrame(wide ? columns.length * columnWidth : 460, wide ? above + height : session.output.height);
  const room = frame.maxHeight - above;

  const sought = query.trim();
  const found = (section: Section) => section.bindings.some((binding) => matches(binding, sought));
  const nothing = !wide && !columns[0]!.some(found);

  const body = nothing ? (
    <Box height={measures(look).row} flexDirection="row" alignItems="center" paddingX={look.size.rowPadX} flexShrink={0}>
      <Label color={inks.note} flexShrink={1}>{`No key matches “${sought}”`}</Label>
    </Box>
  ) : (
    <Box
      flexDirection="row"
      gap={gutter}
      paddingX={look.size.rowPadX}
      flexShrink={0}
      onLayout={wide ? undefined : (box) => setTall(box.height)}
    >
      {columns.map((column, index) => (
        <Box key={index} flexDirection="column" flexGrow={1} flexBasis={0} gap={measures(look).between}>
          {column
            .filter((section) => wide || found(section))
            .map((section) => (
              <SectionView key={section.title} section={section} query={sought} stacked={!wide} />
            ))}
        </Box>
      ))}
    </Box>
  );

  return (
    <Overlay frame={frame} onClose={session.close}>
      <Field
        icon="keyboard"
        value={query}
        onChange={setQuery}
        placeholder="Keybindings…"
        onKey={() => false}
        onTab={() => undefined}
      />
      <Box height={fieldGap(look)} flexShrink={0} />
      {nothing || (wide && height <= room) ? (
        body
      ) : (
        <ScrollView height={Math.min(room, tall ?? room)} flexShrink={0} bounces={look.touch}>
          {body}
        </ScrollView>
      )}
    </Overlay>
  );
}

interface SectionProps {
  section: Section;
  query: string;
  /** Keys under their label instead of beside it. */
  stacked: boolean;
}

function SectionView({ section, query, stacked }: SectionProps) {
  const look = useLook();
  const inks = useInks();
  const { row, heading } = measures(look);
  return (
    <Box flexDirection="column">
      <Box height={heading} flexDirection="row" alignItems="flex-start">
        <Label role="small" color={inks.note} weight={600}>
          {section.title.toUpperCase()}
        </Label>
      </Box>
      {section.bindings.map((binding) => {
        const found = matches(binding, query);
        if (stacked) {
          return found ? (
            <Box key={binding.keys} flexDirection="column" alignItems="flex-start" gap={look.space.sm} paddingY={look.space.md}>
              <Label maxLines={2}>{binding.label}</Label>
              <Keys keys={binding.keys} color={inks.note} />
            </Box>
          ) : null;
        }
        return (
          <Box
            key={binding.keys}
            height={row}
            flexDirection="row"
            alignItems="center"
            gap={look.space.xxl}
            opacity={found ? 1 : 0.28}
            transition={{ opacity: look.motion.quick }}
          >
            <Label flexShrink={1}>{binding.label}</Label>
            <Box flexGrow={1} />
            <Box flexShrink={0}>
              <Keys keys={binding.keys} color={inks.note} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
