/**
 * The network: what the machine is connected by, the Wi-Fi switch, and the
 * networks in reach. A press on a saved or an open network connects; a secured
 * one not yet saved asks for its password in place.
 */

import { useState } from "react";
import { Box } from "proscenium";
import { ScrollView, TextField } from "proscenium/ui";
import { useSession } from "../session.js";
import { alpha, useLook } from "../style.js";
import {
  connectWifi,
  setWifiEnabled,
  signalLevel,
  useNetwork,
  useWifiList,
  type AccessPoint,
  type Link,
} from "../system/network.js";
import { Button, Divider, Icon, innerRadius, Label, SectionLabel, Toggle, type GlyphName } from "../ui.js";
import { IconButton, Note, PopupCard, PopupRow, PopupTitle } from "./parts.js";

const wifiIcons: readonly GlyphName[] = ["wifi0", "wifi1", "wifi2", "wifi3", "wifi4"];

/** Rows the list of networks shows before it scrolls. */
const listRows = 7;

/** A connection that is up: its name, and under it its address and interface. */
function LinkLine({ link, level, online }: { link: Link; level: number; online: boolean }) {
  const look = useLook();
  const facts = [link.address ?? "No address yet", link.device, online ? null : "no internet"].filter(Boolean).join(" · ");
  return (
    <Box height={look.px(38)} flexShrink={0} flexDirection="row" alignItems="center" gap={look.space.xl}>
      <Icon icon={link.kind === "ethernet" ? "ethernet" : wifiIcons[level]!} size={18} tone={online ? "accent" : "yellow"} />
      <Box flexDirection="column" flexShrink={1} gap={look.space.xxs}>
        <Label role="subtitle" tone="bright" weight={600}>
          {link.kind === "ethernet" ? "Ethernet" : link.name}
        </Label>
        <Label role="small" tone="dim">
          {facts}
        </Label>
      </Box>
    </Box>
  );
}

/** A dot for each character typed: what a password shows as unless it is revealed. */
const mask = "•";

/**
 * The password after an edit to its masked text: what was typed is whatever in
 * SHOWN is not a dot, put between the dots that remain before and after it.
 */
function unmasked(password: string, shown: string): string {
  let before = 0;
  while (before < shown.length && before < password.length && shown[before] === mask) before++;
  let after = 0;
  while (after < shown.length - before && after < password.length - before && shown[shown.length - 1 - after] === mask) after++;
  return password.slice(0, before) + shown.slice(before, shown.length - after) + password.slice(password.length - after);
}

interface PasswordProps {
  point: AccessPoint;
  onJoin: (password: string) => void;
}

/** The password of a network being joined for the first time: Return or the button connects. */
function Password({ point, onJoin }: PasswordProps) {
  const look = useLook();
  const { color } = look;
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  // WPA passwords are 8 characters at least.
  const valid = password.length >= 8;
  return (
    <Box flexDirection="row" flexShrink={0} gap={look.size.controlGap} paddingY={look.space.sm} paddingX={look.size.rowPadX}>
      <Box flexGrow={1} flexShrink={1} flexBasis={0}>
        <TextField
          value={revealed ? password : mask.repeat(password.length)}
          onChangeText={(text) => setPassword(revealed ? text : unmasked(password, text))}
          onSubmit={() => valid && onJoin(password)}
          placeholder={`Password for ${point.ssid}`}
          autoFocus
          style={({ focused }) => ({
            height: look.size.control,
            paddingX: look.size.controlPadX,
            paddingY: (look.size.control - Math.round(look.type.body * 1.5)) / 2,
            radius: innerRadius(look),
            fill: color.fill,
            border: { width: 1, color: focused ? color.accent : alpha(color.text, 0.25) },
          })}
          textStyle={{ color: color.bright }}
          placeholderStyle={{ color: color.dim }}
        />
      </Box>
      <IconButton icon="eye" off={!revealed} onPress={() => setRevealed(!revealed)} />
      <Button label="Join" primary disabled={!valid} onPress={() => onJoin(password)} />
    </Box>
  );
}

export function NetworkPopup({ anchor }: { anchor: number }) {
  const look = useLook();
  const { notify } = useSession();
  const network = useNetwork();
  const adapter = network.wifi;
  const listed = Boolean(adapter?.enabled);
  // The network whose password is being asked for, by name.
  const [asking, setAsking] = useState<string | null>(null);

  if (!network.ready) return null;
  return (
    <PopupCard anchor={anchor}>
      {!network.managed ? (
        <>
          <PopupTitle title="Network" />
          <Note>NetworkManager is not running.</Note>
        </>
      ) : network.links.length > 0 ? (
        network.links.map((link) => <LinkLine key={link.device} link={link} level={adapter?.level ?? 0} online={network.online} />)
      ) : (
        <>
          <PopupTitle title="Not connected" />
          {!adapter && <Note>Plug in a network cable to connect.</Note>}
        </>
      )}
      {adapter && (
        <>
          <Divider margin={look.space.md} />
          <PopupTitle
            title="Wi-Fi"
            trailing={
              <Toggle
                value={adapter.enabled}
                onChange={async (on) => {
                  const outcome = await setWifiEnabled(on);
                  if (!outcome.ok) notify({ icon: "wifiOff", title: `Could not turn Wi-Fi ${on ? "on" : "off"}`, body: outcome.error });
                }}
              />
            }
          />
          {listed ? <Networks asking={asking} setAsking={setAsking} /> : <Note>Wi-Fi is off.</Note>}
        </>
      )}
    </PopupCard>
  );
}

interface NetworksProps {
  asking: string | null;
  setAsking: (ssid: string | null) => void;
}

/** The networks in reach, read while this shows. */
function Networks({ asking, setAsking }: NetworksProps) {
  const look = useLook();
  const { notify } = useSession();
  const list = useWifiList();

  async function join(point: AccessPoint, password?: string) {
    setAsking(null);
    const outcome = await connectWifi(point, password);
    if (!outcome.ok) notify({ icon: "wifiOff", title: `Could not join ${point.ssid}`, body: outcome.error });
  }

  function press(point: AccessPoint) {
    if (point.known || !point.secured) void join(point);
    else setAsking(asking === point.ssid ? null : point.ssid);
  }

  if (!list.ready) return <Note>Looking for networks…</Note>;
  if (list.networks.length === 0) return <Note>No networks in reach.</Note>;
  const rows = list.networks.length + (asking ? 1.5 : 0);
  return (
    <>
      <SectionLabel>Networks</SectionLabel>
      <ScrollView height={Math.min(rows, listRows) * look.size.row} flexShrink={0}>
        {list.networks.map((point) => {
          const joining = list.joining === point.ssid;
          // A network that wants a login the shell cannot ask for is listed, and says why it cannot be pressed.
          const closed = point.enterprise && !point.known && !point.active;
          return (
            <Box key={point.ssid} flexDirection="column" flexShrink={0}>
              <PopupRow
                icon={wifiIcons[signalLevel(point.signal)]}
                label={point.ssid}
                detail={point.active ? "Connected" : closed ? "Enterprise" : point.known ? "Saved" : undefined}
                pending={joining ? "Joining…" : undefined}
                selected={point.active}
                disabled={closed || (list.joining !== null && !joining)}
                trailing={point.secured && !point.active ? <Icon icon="lock" size={12} tone="dim" /> : undefined}
                onPress={point.active || joining ? undefined : () => press(point)}
              />
              {asking === point.ssid && <Password point={point} onJoin={(password) => void join(point, password)} />}
            </Box>
          );
        })}
      </ScrollView>
    </>
  );
}
