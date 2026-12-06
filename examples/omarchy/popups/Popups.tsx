/**
 * The bar's popups: one at a time, under the bar item that opened it. A press
 * anywhere else puts it away; opening another replaces it. A neighbour's popup
 * takes the open one's card over, which reshapes into it; one from across the
 * bar opens by itself as the other closes, so no card crosses the screen. While
 * one is open it holds the keyboard: Tab walks its controls, and each popup has
 * a few keys of its own.
 */

import { useState } from "react";
import { Rect, Screen, useKeyboardGrab, type StageKeyEvent } from "proscenium";
import { focusNext, focusPrevious } from "proscenium/ui";
import { useSession, type PopupId } from "../session.js";
import { alpha, useLook } from "../style.js";
import { AudioPopup } from "./AudioPopup.js";
import { BluetoothPopup } from "./BluetoothPopup.js";
import { ClockPopup } from "./ClockPopup.js";
import { NetworkPopup } from "./NetworkPopup.js";
import { popupKey, PopupFrame } from "./parts.js";
import { RemotePopup } from "./RemotePopup.js";

const popups: Record<PopupId, (props: { anchor: number }) => React.ReactNode> = {
  audio: AudioPopup,
  bluetooth: BluetoothPopup,
  network: NetworkPopup,
  clock: ClockPopup,
  remote: RemotePopup,
};

function onKey(event: StageKeyEvent) {
  if (event.key === "Tab" || event.key === "ISO_Left_Tab") {
    if (!event.pressed) return;
    if (event.key === "ISO_Left_Tab" || event.modifiers.includes("shift")) focusPrevious();
    else focusNext();
    return;
  }
  popupKey(event);
}

export function Popups() {
  const look = useLook();
  const { surface, close, output } = useSession();
  const popup = surface?.kind === "popup" ? surface : null;
  useKeyboardGrab(popup ? onKey : null);
  // The frame the open popup's card stands in: kept from one popup to the next while their bar items are
  // within a popup's width of each other, new otherwise.
  const [frame, setFrame] = useState({ anchor: 0, serial: 0 });
  if (popup && popup.anchor !== frame.anchor) {
    const far = Math.abs(popup.anchor - frame.anchor) > look.size.popupWidth;
    setFrame({ anchor: popup.anchor, serial: frame.serial + (far ? 1 : 0) });
  }
  if (!popup) return <Screen />;
  const Popup = popups[popup.id];
  return (
    <Screen>
      {/* Everything under the bar: a press outside the popup closes it. The bar stays live, to switch popups. */}
      <Rect
        key="outside"
        x={0}
        y={look.barHeight}
        width={output.width}
        height={output.height - look.barHeight}
        fill={alpha(look.color.background, 0)}
        onPointerDown={close}
      />
      <PopupFrame.Provider value={`omarchy.popup.${frame.serial}`}>
        <Popup key={popup.id} anchor={popup.anchor} />
      </PopupFrame.Provider>
    </Screen>
  );
}
