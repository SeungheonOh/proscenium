/**
 * The bar's panels: one at a time, under the bar item that opened it, after
 * Omarchy's Ui/KeyboardPanel. The card stands the outer gap below the bar and
 * at least that far from the screen's sides, and pops from its item: it grows
 * from just under its size at the item's x on its top edge as it fades in,
 * and shrinks back as it fades out, in two thirds of the time. A press
 * anywhere else closes it, and that press goes no further; the bar stays live,
 * to switch panels. Switching to another panel of the same section of the bar
 * (Tab, Shift+Tab, or a press on its item) keeps the one card: it glides to
 * the new panel's place and size as the new content fades in over the old.
 * A panel of another section opens by itself as the last one fades.
 *
 * Closing only fades the card: it stays a moment, taking no input, so opening
 * it again at once carries on from where it is instead of starting over.
 */

import { useEffect, useState } from "react";
import { Box, Rect, scale, Screen, useKeyboardGrab, type StageKeyEvent } from "proscenium";
import { useSession, type PopupId, type SessionValue } from "../session.js";
import { alpha, useLook, type Look } from "../style.js";
import { Card } from "../ui.js";
import { AudioPopup } from "./AudioPopup.js";
import { BluetoothPopup } from "./BluetoothPopup.js";
import { ClockPopup } from "./ClockPopup.js";
import { NetworkPopup } from "./NetworkPopup.js";
import { contentFade, morphMotion, narrowScreen, panelAnchors, panelGap, panelSection, PanelLive, popupKey, sectionPanels } from "./parts.js";
import { PowerPopup } from "./PowerPopup.js";
import { RemotePopup, remoteWidth } from "./RemotePopup.js";

const panels: Record<PopupId, () => React.ReactNode> = {
  audio: AudioPopup,
  bluetooth: BluetoothPopup,
  network: NetworkPopup,
  clock: ClockPopup,
  remote: RemotePopup,
  power: PowerPopup,
};

/** A panel's width where the screen has room (Omarchy's: 380, the clock's 560). */
function panelWidth(id: PopupId, look: Look): number {
  if (id === "clock") return look.size.clockPanelWidth;
  if (id === "remote") return remoteWidth(look);
  return look.size.panelWidth;
}

/**
 * Opens panel ID under its bar item, or closes it if it is open: for the keys
 * that summon a panel, as Omarchy's toggle. Where the bar has no item for it
 * (no battery for the power panel), under the bar's right end.
 */
export function togglePanel(session: SessionValue, id: PopupId): void {
  const anchor = panelAnchors.get(id) ?? session.output.width - 40;
  session.toggle({ kind: "popup", id, anchor });
}

/** Opens or closes the Nth panel (1-based) of the bar's right section, as Omarchy's Super+Ctrl+1…9. */
export function togglePanelAt(session: SessionValue, index: number): void {
  const id = sectionPanels("audio")[index - 1];
  if (id) togglePanel(session, id);
}

/** How long a closed card stays, faded, to be taken back: past its 120 ms fade. */
const lingerMilliseconds = 200;

interface Shown {
  id: PopupId;
  anchor: number;
  /** The card's identity: kept while panels of one section take over from each other, new otherwise. */
  card: number;
  /** Whether this panel took the card over from another, so its content fades in over the morph. */
  morphed: boolean;
}

export function Popups() {
  const look = useLook();
  const session = useSession();
  const { surface, close, output } = session;
  const open = surface?.kind === "popup" ? surface : null;
  const [shown, setShown] = useState<Shown | null>(null);

  if (open && (!shown || shown.id !== open.id || shown.anchor !== open.anchor)) {
    const takeOver = shown !== null && shown.id !== open.id && panelSection(shown.id) === panelSection(open.id);
    const same = shown !== null && shown.id === open.id;
    setShown({
      id: open.id,
      anchor: open.anchor,
      card: shown && (takeOver || same) ? shown.card : (shown?.card ?? 0) + 1,
      morphed: takeOver || (same && shown.morphed),
    });
  }

  // A closed card lingers, faded, then goes; reopened meanwhile it comes back from where it is.
  useEffect(() => {
    if (open || !shown) return;
    const timer = setTimeout(() => setShown(null), lingerMilliseconds);
    return () => clearTimeout(timer);
  }, [open, shown]);

  useKeyboardGrab(
    open
      ? (event: StageKeyEvent) => {
          if (event.key === "Tab" || event.key === "ISO_Left_Tab") {
            if (!event.pressed) return;
            const back = event.key === "ISO_Left_Tab" || event.modifiers.includes("shift");
            const section = sectionPanels(open.id);
            const at = section.indexOf(open.id);
            // Omarchy's Tab walks the panels of a section round; a section of one stays.
            if (at < 0 || section.length < 2) return;
            const next = section[(at + (back ? -1 : 1) + section.length) % section.length]!;
            session.open({ kind: "popup", id: next, anchor: panelAnchors.get(next)! });
            return;
          }
          popupKey(event);
        }
      : null,
  );

  if (!shown) return <Screen />;
  const live = open !== null && open.id === shown.id;
  const gap = panelGap(look);
  const width = Math.min(panelWidth(shown.id, look), output.width - 2 * gap);
  const fullWidth = output.width < narrowScreen;
  const x = fullWidth ? gap : Math.round(Math.min(Math.max(shown.anchor - width / 2, gap), output.width - width - gap));
  const pop = live ? look.motion.popupIn : look.motion.popupOut;
  const Panel = panels[shown.id];
  const away = { opacity: 0, transform: scale(0.97) };
  return (
    <Screen>
      {/* Everything under the bar: a press outside the panel closes it, and goes no further. */}
      {live && (
        <Rect
          key="outside"
          x={0}
          y={look.barHeight}
          width={output.width}
          height={output.height - look.barHeight}
          fill={alpha(look.color.background, 0)}
          onPointerDown={close}
        />
      )}
      <Card
        key={`card-${shown.card}`}
        variant="popup"
        x={x}
        y={look.barHeight + gap}
        width={width}
        maxHeight={output.height - look.barHeight - 2 * gap}
        clip
        // It grows from its item's x on its top edge, as Omarchy's.
        originX={Math.min(Math.max((shown.anchor - x) / width, 0), 1)}
        originY={0}
        opacity={live ? 1 : 0}
        transform={scale(live ? 1 : 0.97)}
        initial={away}
        exit={away}
        // A press on the card between its controls is not a press outside it.
        onPointerDown={() => {}}
        transition={{
          default: morphMotion,
          height: look.motion.resize,
          opacity: pop,
          transform: pop,
          fill: look.motion.theme,
          border: look.motion.theme,
        }}
      >
        <PanelLive.Provider value={live}>
          <Box
            key={shown.id}
            flexDirection="column"
            flexShrink={0}
            initial={shown.morphed ? { opacity: 0 } : undefined}
            exit={{ opacity: 0 }}
            transition={{ opacity: shown.morphed ? contentFade : look.motion.popupOut }}
          >
            <Panel />
          </Box>
        </PanelLive.Provider>
      </Card>
    </Screen>
  );
}
