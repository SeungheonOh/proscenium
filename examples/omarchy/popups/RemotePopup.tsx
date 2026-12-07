/**
 * Remote: the devices attached to this session and which of them drives it,
 * and the addresses another device opens to attach. A press on an address
 * copies it.
 */

import { memo, useContext, useEffect, useMemo, useState } from "react";
import { Box, useClipboard, usePeers, type RemotePosture } from "proscenium";
import { useSession } from "../session.js";
import { measureMonospace, useLook, type Look } from "../style.js";
import { remoteAccess, type RemoteAddress } from "../system/remote.js";
import { cardBorderWidth, type GlyphName } from "../ui.js";
import { faint, Note, panelGap, PanelHeader, PanelLive, PanelRow, SectionHeader, Separator, usePanelCursor, type PanelCursor } from "./parts.js";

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
  const look = useLook();
  if (viewers.length === 0) return <Note>Nobody is attached.</Note>;
  return viewers.map((viewer) => (
    <PanelRow
      key={viewer.id}
      icon={deviceIcon(viewer.posture)}
      iconSize={16}
      label={viewer.name || "Unnamed"}
      strong={viewer.driving}
      status={viewer.driving ? "Driving" : "Watching"}
      height={look.px(40)}
      padX={look.space.xl}
      gap={look.space.xl}
      cursor={false}
      current={viewer.driving}
    />
  ));
});

/** How long an address says it was copied. */
const copiedSeconds = 1.5;

/** An address to attach from; what it reaches the machine by stands beside it where there is room (ROOMY). */
function Address({ address, roomy, cursor, copied, onCopy }: { address: RemoteAddress; roomy: boolean; cursor: PanelCursor; copied: boolean; onCopy: () => void }) {
  const look = useLook();
  return (
    <PanelRow
      icon={copied ? "check" : "copy"}
      iconColor={copied ? look.color.text : faint(look, 1.4)}
      label={address.url.replace(/\/$/, "")}
      status={copied ? "Copied" : roomy ? address.via : undefined}
      height={look.px(40)}
      padX={look.space.xl}
      gap={look.space.xl}
      cursor={cursor.at === address.url}
      onHover={() => cursor.set(address.url)}
      onPress={onCopy}
    />
  );
}

/** The panel's width: Omarchy's 380, or enough for the longest address beside what reaches it. */
const widestRead = { at: -Infinity, widest: 0 };

export function remoteWidth(look: Look): number {
  // Asked on every render of the panels' card: the addresses are read from the system at most every few seconds.
  if (Date.now() - widestRead.at > 5000) {
    widestRead.widest = Math.max(0, ...(remoteAccess()?.addresses ?? []).map((address) => address.url.length + address.via.length));
    widestRead.at = Date.now();
  }
  const widest = widestRead.widest;
  return Math.max(
    look.size.panelWidth,
    measureMonospace("W".repeat(widest + 6), look.type.body) +
      2 * (look.size.popupPad + cardBorderWidth("popup")) +
      3 * look.space.xl +
      look.px(16),
  );
}

export function RemotePopup() {
  const look = useLook();
  const live = useContext(PanelLive);
  const { output } = useSession();
  const viewers = useViewers();
  // Read when the panel opens: the machine's addresses change with its networks.
  const [access, setAccess] = useState(remoteAccess);
  useEffect(() => {
    if (live) setAccess(remoteAccess());
  }, [live]);
  // A phone's screen holds the address alone.
  const roomy = remoteWidth(look) <= output.width - 2 * panelGap(look);
  const { copy } = useClipboard();
  // The address last copied, which says so for a moment.
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), copiedSeconds * 1000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyAddress = (url: string) => {
    copy(url);
    setCopied(url);
  };
  const cursor = usePanelCursor((access?.addresses ?? []).map((address) => ({ key: address.url, activate: () => copyAddress(address.url) })));
  const driving = viewers.find((viewer) => viewer.driving);
  return (
    <Box flexDirection="column" gap={look.space.xxxl}>
      <PanelHeader
        icon="monitor"
        title="Remote"
        status={!access ? "Not served" : viewers.length === 0 ? "Nobody attached" : driving ? `${driving.name || "Someone"} driving` : `${viewers.length} watching`}
      />
      <Separator />
      <Box flexDirection="column" flexShrink={0} gap={look.space.sm}>
        <SectionHeader title="Attached" />
        <Viewers viewers={viewers} />
      </Box>
      <Separator />
      <Box flexDirection="column" flexShrink={0} gap={look.space.sm}>
        <SectionHeader title="Attach from" />
        {access ? (
          access.addresses.map((address) => (
            <Address key={address.url} address={address} roomy={roomy} cursor={cursor} copied={copied === address.url} onCopy={() => copyAddress(address.url)} />
          ))
        ) : (
          <Note>This session is not served: start it with --remote.</Note>
        )}
        {access?.token && <Note>Viewers are asked for this session’s token.</Note>}
      </Box>
    </Box>
  );
}
