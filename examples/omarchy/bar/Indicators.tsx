import { useContext, useEffect, useRef, useState } from "react";
import { Group } from "proscenium";
import { useTime } from "../../lib/system/clock.js";
import { useLook } from "../style.js";
import type { GlyphName } from "../ui.js";
import { clockText, hasSeconds } from "./Clock.js";
import { BarContext, BarIcon, Item, textWidth } from "./primitives.js";

export interface Indicator {
  id: string;
  icon: GlyphName;
  active: boolean;
  reveal: boolean;
  tip: string;
  onPress: () => void;
}

const revealHold = 120;

/**
 * Indicators positioned immediately left of the clock: active states stay visible,
 * while inactive states reveal while the pointer hovers the group.
 */
export function Indicators({ clock, list }: { clock: { left: number; width: number; format: string }; list: readonly Indicator[] }) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const [revealed, setRevealed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const slot = look.size.barIndicatorSlot;
  const time = useTime(hasSeconds(clock.format));
  const textLeft = clock.left + Math.round((clock.width / 2 - textWidth(clockText(time, clock.format), look.type.body) / 2) * scale) / scale;
  const right = Math.round(textLeft - (slot - look.size.barIcon) / 2);
  const order = [...list.filter((each) => !each.active), ...list.filter((each) => each.active)];
  const left = right - order.length * slot;
  const hover = (over: boolean) => {
    clearTimeout(timer.current);
    if (over) setRevealed(true);
    else timer.current = setTimeout(() => setRevealed(false), revealHold);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <Group x={left} width={order.length * slot} height={height} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)} />
      {order.map((each, index) => {
        const seen = each.active || (each.reveal && revealed);
        return (
          <Item
            key={each.id}
            x={left + index * slot}
            width={slot}
            opacity={each.active ? 1 : seen ? 0.45 : 0}
            interactive={seen}
            glides
            onPress={each.onPress}
            onHover={hover}
            tip={each.tip}
          >
            <BarIcon icon={each.icon} />
          </Item>
        );
      })}
    </>
  );
}
