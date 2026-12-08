/**
 * Remote: the devices attached to this session and which of them drives it,
 * and the addresses another device opens to attach. A press on an address
 * copies it.
 */

import { memo, useContext, useEffect, useMemo, useState } from "react";
import { Box, copyToClipboard, usePeers, type RemotePosture } from "proscenium";
import { useSession } from "../session.js";
import { measureMonospace, useLook, type Look } from "../style.js";
import { remoteAccess, type RemoteAddress } from "../system/remote.js";
import { cardBorderWidth, Divider, type GlyphName } from "../ui.js";
import { faint, Note, panelGap, PanelHeader, PanelLive, PanelRow, SectionHeader, usePanelCursor, type PanelCursor } from "./parts.js";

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

/** Cached address width so render never polls OS network interfaces repeatedly. */
let cachedWidest = 0;

function updateWidest(addresses: readonly RemoteAddress[] | undefined): number {
  cachedWidest = Math.max(0, ...(addresses ?? []).map((address) => address.url.length + address.via.length));
  return cachedWidest;
}

export function remoteWidth(look: Look): number {
  return Math.max(
    look.size.panelWidth,
    measureMonospace("W".repeat(cachedWidest + 6), look.type.body) +
      2 * (look.size.popupPad + cardBorderWidth("popup")) +
      3 * look.space.xl +
      look.px(16),
  );
}

const noViewers: Viewer[] = [];

export function RemotePopup() {
  const live = useContext(PanelLive);
  return live ? <LiveRemotePopup /> : <RemotePopupBody live={false} viewers={noViewers} />;
}

function LiveRemotePopup() {
  const viewers = useViewers();
  return <RemotePopupBody live viewers={viewers} />;
}

function RemotePopupBody({ live, viewers }: { live: boolean; viewers: Viewer[] }) {
  const look = useLook();
  const { output } = useSession();
  // Read when mounted and when opened: addresses change with networks, never polled on every render.
  const [access, setAccess] = useState<ReturnType<typeof remoteAccess>>(() => {
    const initial = remoteAccess();
    updateWidest(initial?.addresses);
    return initial;
  });
  useEffect(() => {
    if (!live) return;
    const next = remoteAccess();
    updateWidest(next?.addresses);
    setAccess(next);
  }, [live]);
  // A phone's screen holds the address alone.
  const roomy = remoteWidth(look) <= output.width - 2 * panelGap(look);
  // The address last copied, which says so for a moment.
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), copiedSeconds * 1000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyAddress = (url: string) => {
    copyToClipboard(url);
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
      <Divider />
      <Box flexDirection="column" flexShrink={0} gap={look.space.sm}>
        <SectionHeader title="Attached" />
        <Viewers viewers={viewers} />
      </Box>
      <Divider />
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
