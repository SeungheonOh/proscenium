/**
 * Remote: the devices attached to this session and which of them drives it,
 * and the addresses another device opens to attach. A press on an address
 * copies it.
 */

import { memo, useEffect, useMemo, useState } from "react";
import { useClipboard, usePeers, type RemotePosture } from "proscenium";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import { remoteAccess, type RemoteAddress } from "../system/remote.js";
import { Divider, Icon, SectionLabel, type GlyphName } from "../ui.js";
import { Chip, Note, PopupCard, popupInset, PopupRow, PopupTitle } from "./parts.js";

interface Viewer {
  id: number;
  name: string;
  posture: RemotePosture;
  driving: boolean;
}

function deviceIcon(posture: RemotePosture): GlyphName {
  return posture === "desktop" ? "monitor" : posture === "mobile-cover" ? "cellphone" : "tablet";
}

/**
 * Who is attached. The viewers' pointers arrive here as they move, many times
 * a second; only who they are is passed on, as text that stays the same
 * between changes, so the list below renders when someone comes, goes or
 * takes over.
 */
function useViewers(): Viewer[] {
  const peers = usePeers();
  const key = JSON.stringify(peers.map((peer) => [peer.id, peer.name, peer.posture, peer.isController]));
  return useMemo(
    () => (JSON.parse(key) as [number, string, RemotePosture, boolean][]).map(([id, name, posture, driving]) => ({ id, name, posture, driving })),
    [key],
  );
}

const Viewers = memo(function Viewers({ viewers }: { viewers: Viewer[] }) {
  if (viewers.length === 0) return <Note>Nobody is attached.</Note>;
  return viewers.map((viewer) => (
    <PopupRow
      key={viewer.id}
      icon={deviceIcon(viewer.posture)}
      label={viewer.name || "Unnamed"}
      trailing={<Chip strong={viewer.driving}>{viewer.driving ? "Driving" : "Watching"}</Chip>}
    />
  ));
});

/** How long an address says it was copied. */
const copiedSeconds = 1.5;

/** An address to attach from; what it reaches the machine by stands beside it where there is room (ROOMY). */
function Address({ address, roomy }: { address: RemoteAddress; roomy: boolean }) {
  const { copy } = useClipboard();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), copiedSeconds * 1000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <PopupRow
      label={address.url.replace(/\/$/, "")}
      detail={copied ? "Copied" : roomy ? address.via : undefined}
      trailing={<Icon icon={copied ? "check" : "copy"} size={12} tone={copied ? "accent" : "dim"} />}
      onPress={() => {
        copy(address.url);
        setCopied(true);
      }}
    />
  );
}

export function RemotePopup({ anchor }: { anchor: number }) {
  const look = useLook();
  const { output } = useSession();
  const viewers = useViewers();
  // Read when the popup opens: the machine's addresses change with its networks.
  const access = useMemo(remoteAccess, []);
  const widest = Math.max(0, ...(access?.addresses ?? []).map((address) => address.url.length + address.via.length));
  // Wide enough for the longest address beside what reaches it.
  const width = Math.max(look.size.popupWidth, Math.ceil((widest + 6) * look.type.body * 0.6) + 2 * (look.size.popupPad + look.size.rowPadX) + look.px(16));
  // A phone's screen holds the address alone.
  const roomy = width <= output.width - 2 * popupInset(look);
  return (
    <PopupCard anchor={anchor} width={width}>
      <PopupTitle title="Remote" detail={viewers.length > 0 ? `${viewers.length} attached` : undefined} />
      <Viewers viewers={viewers} />
      <Divider margin={look.space.md} />
      <SectionLabel>Attach from</SectionLabel>
      {access ? (
        access.addresses.map((address) => <Address key={address.url} address={address} roomy={roomy} />)
      ) : (
        <Note>This session is not served: start it with --remote.</Note>
      )}
      {access?.token && <Note>Viewers are asked for this session’s token.</Note>}
    </PopupCard>
  );
}
