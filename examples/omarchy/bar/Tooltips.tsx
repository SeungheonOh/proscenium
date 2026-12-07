import { createContext, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Screen } from "proscenium";
import { useLook } from "../style.js";
import { advance } from "../system/glyphs.js";
import { Card, Label } from "../ui.js";

/** A tooltip's text and screen X anchor; WARM skips the hover delay while sliding along the bar. */
export interface Tip {
  text: string;
  x: number;
  warm?: boolean;
}

export type TipRequest = (owner: object, tip: Tip | null) => void;
export const TipContext = createContext<TipRequest>(() => undefined);

const tipDelay = 400;
const tipWarmth = 400;

/** Hover delay and warmth tracking across bar items. */
export function useTips(): [Tip | null, TipRequest] {
  const [tip, setTip] = useState<Tip | null>(null);
  const state = useRef<{ owner: object | null; shown: boolean; warmUntil: number; timer?: ReturnType<typeof setTimeout> }>({
    owner: null,
    shown: false,
    warmUntil: 0,
  });
  const request = useCallback<TipRequest>((owner, next) => {
    const current = state.current;
    if (!next) {
      if (current.owner !== owner) return;
      clearTimeout(current.timer);
      if (current.shown) current.warmUntil = Date.now() + tipWarmth;
      current.owner = null;
      current.shown = false;
      setTip(null);
      return;
    }
    clearTimeout(current.timer);
    const warm = (current.shown && current.owner !== null) || Date.now() < current.warmUntil;
    current.owner = owner;
    if (warm) {
      current.shown = true;
      setTip({ ...next, warm: true });
    } else {
      current.shown = false;
      setTip(null);
      current.timer = setTimeout(() => {
        if (current.owner !== owner) return;
        current.shown = true;
        setTip(next);
      }, tipDelay);
    }
  }, []);
  useEffect(() => () => clearTimeout(state.current.timer), []);
  return [tip, request];
}

let shownTip: { tip: Tip; screen: number } | null = null;
const tipListeners = new Set<() => void>();

function publishTip(next: { tip: Tip; screen: number } | null): void {
  if (next === shownTip || (next && shownTip && next.tip === shownTip.tip && next.screen === shownTip.screen)) return;
  shownTip = next;
  for (const listener of tipListeners) listener();
}

const subscribeTip = (listener: () => void) => {
  tipListeners.add(listener);
  return () => tipListeners.delete(listener);
};

/** Renders the active bar tooltip above notifications and overlays. */
export function BarTips() {
  const shown = useSyncExternalStore(subscribeTip, () => shownTip);
  return <Screen>{shown && <BarTip key={shown.tip.text + shown.tip.x} tip={shown.tip} screen={shown.screen} />}</Screen>;
}

/** Hands the bar's tooltip to BarTips while the bar is active. */
export function TipPublisher({ shown }: { shown: { tip: Tip; screen: number } | null }) {
  useEffect(() => publishTip(shown), [shown?.tip, shown?.screen]);
  useEffect(() => () => publishTip(null), []);
  return null;
}

function BarTip({ tip, screen }: { tip: Tip; screen: number }) {
  const look = useLook();
  const { size } = look;
  const width = Math.ceil([...tip.text].length * look.type.body * advance) + 2 * size.tooltipPadX;
  const x = Math.round(Math.min(Math.max(tip.x - width / 2, size.edgeMargin), screen - width - size.edgeMargin));
  return (
    <Card
      variant="tooltip"
      x={x}
      y={look.barHeight + size.tooltipGap}
      width={width}
      interactive={false}
      initial={tip.warm ? undefined : { opacity: 0 }}
      exit={{ opacity: 0, transition: look.motion.tipOut }}
      transition={{ default: look.motion.quick, opacity: look.motion.tipIn }}
    >
      <Label>{tip.text}</Label>
    </Card>
  );
}
