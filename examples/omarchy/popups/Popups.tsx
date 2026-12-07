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

import { memo, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { Box, Rect, scale, Screen, tween, useKeyboardGrab, type StageKeyEvent } from "proscenium";
import { useSession, useSurfaceIs, type PopupId, type SessionValue } from "../session.js";
import { panelShown, reportPanel } from "../system/panel.js";
import { alpha, easeOut, useLook, type Look } from "../style.js";
import { Card } from "../ui.js";
import { AudioPopup } from "./AudioPopup.js";
import { BluetoothPopup } from "./BluetoothPopup.js";
import { ClockPopup } from "./ClockPopup.js";
import { NetworkPopup } from "./NetworkPopup.js";
import { morphMotion, narrowScreen, panelAnchors, panelGap, panelPrebuild, panelSection, PanelLive, popupKey, sectionPanels } from "./parts.js";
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

/**
 * How long a closed card takes its fade (120 ms) before it is hidden, and an
 * outgoing panel its cross-fade. Panels are kept, hidden, rather than
 * removed, and are built hidden soon after startup: a panel's text laid out
 * and drawn for the first time made its first frame come some 65 ms late, most
 * of its pop already gone.
 */
const lingerMilliseconds = 200;

/** When the hidden panels are built after the world loads, one at a time, apart, so startup's own motion goes first. */
const prebuildDelayMilliseconds = 2000;
const prebuildStepMilliseconds = 300;
const prebuildOrder: PopupId[] = ["audio", "network", "bluetooth", "power", "clock", "remote"];

type Section = "right" | "center";
const sections: Section[] = ["right", "center"];

interface Placed {
  id: PopupId;
  anchor: number;
  /** The panel it took over from while open, which cross-fades out under it. */
  from: PopupId | null;
  /** Whether it came in on a hidden card: then it takes its place at once, and only the pop moves. */
  snap: boolean;
}

/** One section's card: the panels of that part of the bar, the one shown in place, the rest hidden. */
const SectionCard = memo(function SectionCard({ placed, live, built }: { placed: Placed | null; live: boolean; built: PopupId[] }) {
  const look = useLook();
  const { close, output } = useSession();
  // The card is hidden once it has faded, and until it is first opened.
  const [hidden, setHidden] = useState(true);
  if (live && hidden) setHidden(false);
  // Where the card is while it is up, for the notifications, which drop below it (system/panel.ts). Its box is its
  // layout's, where it settles, whatever its pop or glide shows; it is withdrawn on the first frame of its going.
  const key = useId();
  useLayoutEffect(() => panelShown(key, live), [live]);
  useEffect(() => () => panelShown(key, false), []);
  useEffect(() => {
    if (live || hidden) return;
    const timer = setTimeout(() => setHidden(true), lingerMilliseconds);
    return () => clearTimeout(timer);
  }, [live, hidden]);
  // The panel cross-fading out, shown until its fade is done.
  const [fading, setFading] = useState<PopupId | null>(null);
  const [lastFrom, setLastFrom] = useState<PopupId | null>(null);
  const from = placed?.from ?? null;
  if (from !== lastFrom) {
    setLastFrom(from);
    setFading(from);
  }
  useEffect(() => {
    if (!fading) return;
    const timer = setTimeout(() => setFading(null), lingerMilliseconds);
    return () => clearTimeout(timer);
  }, [fading]);

  const gap = panelGap(look);
  const id = placed?.id ?? built[0]!;
  const width = Math.min(panelWidth(id, look), output.width - 2 * gap);
  const anchor = placed?.anchor ?? output.width / 2;
  const fullWidth = output.width < narrowScreen;
  const x = fullWidth ? gap : Math.round(Math.min(Math.max(anchor - width / 2, gap), output.width - width - gap));
  // A snap is for the card's coming only: once it has come (a task later, so the two never go in one commit), what
  // changes its size, a list arriving, glides.
  const [landed, setLanded] = useState<Placed | null>(null);
  useEffect(() => {
    if (!live) return setLanded(null);
    const timer = setTimeout(() => setLanded(placed), 0);
    return () => clearTimeout(timer);
  }, [live, placed]);
  const snap = placed?.snap === true && landed !== placed;
  const pop = live ? look.motion.popupIn : look.motion.popupOut;
  const glide = snap ? look.motion.instant : morphMotion;
  const arrive = look.reduced ? look.motion.instant : tween(0.14, easeOut, { delay: 0.07 });
  const inner = (panel: PopupId) => Math.min(panelWidth(panel, look), output.width - 2 * gap) - 2 * look.size.popupPad - 4;
  return (
    <>
      {/* Everything under the bar: a press outside the panel closes it, and goes no further. */}
      {live && (
        <Rect
          x={0}
          y={look.barHeight}
          width={output.width}
          height={output.height - look.barHeight}
          fill={alpha(look.color.background, 0)}
          onPointerDown={close}
        />
      )}
      <Card
        variant="popup"
        visible={!hidden}
        x={x}
        y={look.barHeight + gap}
        width={width}
        maxHeight={output.height - look.barHeight - 2 * gap}
        clip
        // It grows from its item's x on its top edge, as Omarchy's.
        originX={Math.min(Math.max((anchor - x) / width, 0), 1)}
        originY={0}
        opacity={live ? 1 : 0}
        transform={scale(live ? 1 : 0.97)}
        // A press on the card between its controls is not a press outside it.
        onPointerDown={() => {}}
        // A store, not React state: telling it draws only the notifications again, never the panels.
        onLayout={(box) => reportPanel(key, box)}
        transition={{
          default: glide,
          height: snap ? look.motion.instant : look.motion.resize,
          opacity: pop,
          transform: pop,
          fill: look.motion.theme,
          border: look.motion.theme,
        }}
      >
        {built.map((panel) => {
          const Panel = panels[panel];
          const current = panel === id && placed !== null;
          const outgoing = panel === fading && !current;
          return (
            <PanelLive.Provider key={panel} value={live && current}>
              <Box
                flexDirection="column"
                flexShrink={0}
                // The panel shown sizes the card; the others lie over it, hidden, out of its layout.
                position={current ? "relative" : "absolute"}
                x={current ? undefined : look.size.popupPad}
                y={current ? undefined : look.size.popupPad}
                width={current ? undefined : inner(panel)}
                visible={current || outgoing}
                opacity={current ? 1 : 0}
                // In a switch, the old panel's text is gone (contentOut, 80 ms) before the new one's starts to show, so
                // the two are never read at once; the new one is in well before the card lands.
                transition={{ opacity: snap ? look.motion.instant : current ? arrive : look.motion.contentOut }}
              >
                <Panel />
              </Box>
            </PanelLive.Provider>
          );
        })}
      </Card>
    </>
  );
});

export function Popups() {
  const session = useSession();
  // Only a panel's opening and closing draws the panels again; the menu or the launcher opening does not.
  const open = useSurfaceIs((surface) => (surface?.kind === "popup" ? surface : null));
  // What each section's card shows, or showed last.
  const [placed, setPlaced] = useState<Record<Section, Placed | null>>({ right: null, center: null });
  // The panels built so far: each one opened, or built hidden ahead of its first opening.
  const [built, setBuilt] = useState<PopupId[]>([]);
  // Whether each section's card is on screen, for whether a panel taking it over glides or snaps.
  const [onScreen, setOnScreen] = useState<Record<Section, boolean>>({ right: false, center: false });

  if (open) {
    const section = panelSection(open.id);
    const was = placed[section];
    if (!was || was.id !== open.id || was.anchor !== open.anchor) {
      const takeOver = was !== null && was.id !== open.id && onScreen[section];
      setPlaced({ ...placed, [section]: { id: open.id, anchor: open.anchor, from: takeOver ? was.id : null, snap: !onScreen[section] } });
    }
    if (!built.includes(open.id)) setBuilt([...built, open.id]);
  }
  const liveSection = open ? panelSection(open.id) : null;
  // A card counts as on screen while open and through its fade, so a panel opened then takes it over gliding.
  useEffect(() => {
    for (const section of sections) {
      const live = section === liveSection;
      if (live && !onScreen[section]) setOnScreen((now) => ({ ...now, [section]: true }));
      if (!live && onScreen[section]) {
        const timer = setTimeout(() => setOnScreen((now) => ({ ...now, [section]: false })), lingerMilliseconds);
        return () => clearTimeout(timer);
      }
    }
  }, [liveSection, onScreen]);

  // The rest are built hidden: one at a time once startup is over, or all at once when the pointer comes to the bar.
  useEffect(() => {
    // The same array when they are all built already: a new one would draw every panel again each time the pointer
    // comes to the bar.
    const add = (ids: PopupId[]) =>
      setBuilt((now) => {
        const fresh = ids.filter((id) => !now.includes(id));
        return fresh.length === 0 ? now : [...now, ...fresh];
      });
    panelPrebuild.all = () => add(prebuildOrder);
    const timers: ReturnType<typeof setTimeout>[] = [];
    prebuildOrder.forEach((id, index) => timers.push(setTimeout(() => add([id]), prebuildDelayMilliseconds + index * prebuildStepMilliseconds)));
    return () => {
      panelPrebuild.all = null;
      timers.forEach(clearTimeout);
    };
  }, []);

  // Each section's panels, the same array while nothing is added, so a section's card is not drawn again for nothing.
  const builtBySection = useMemo(
    () => Object.fromEntries(sections.map((section) => [section, built.filter((id) => panelSection(id) === section)])) as Record<Section, PopupId[]>,
    [built],
  );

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

  return (
    <Screen>
      {sections.map((section) => {
        const own = builtBySection[section];
        if (own.length === 0) return null;
        return <SectionCard key={section} placed={placed[section]} live={section === liveSection} built={own} />;
      })}
    </Screen>
  );
}
