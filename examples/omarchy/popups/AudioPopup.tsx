/**
 * Audio, after Omarchy's audio panel: the output's icon and its loudness in a
 * word, with a switch that mutes and unmutes everything; then OUTPUT, its
 * level and the devices sound can go to; INPUT, the microphone's level and
 * the devices it can come from; and SOURCES, each application playing with
 * its own level. A press on a device makes it the one in use; `m` mutes what
 * the cursor is on; the arrows walk the rows and move a level.
 */

import { useContext } from "react";
import { Box } from "proscenium";
import { alpha, measureMonospace, useLook } from "../style.js";
import {
  anyAudible,
  defaults,
  setAllMuted,
  setDefaultNode,
  setNodeMuted,
  setNodeVolume,
  useAudioGraph,
  type AudioNode,
} from "../system/audio.js";
import { cardInnerSize, Divider, Icon, innerRadius, Label, Slider, type GlyphName } from "../ui.js";
import {
  faint,
  Note,
  PanelHeader,
  PanelLive,
  PanelRow,
  PanelScroll,
  PanelSwitch,
  SectionHeader,
  usePanelCursor,
  volumeGlyph,
  type CursorTarget,
  type PanelCursor,
} from "./parts.js";

const deviceIcons: Record<AudioNode["kind"], GlyphName> = {
  speaker: "speaker",
  headphones: "headphones",
  monitor: "monitor",
  microphone: "microphone",
  application: "volumeHigh",
};

/** The output's loudness in a word, as Omarchy's audio panel says it (outputVolumeName). */
function mood(volume: number, muted: boolean): string {
  if (muted) return "Muted";
  const percent = Math.round(volume * 100);
  if (percent === 0) return "Silenced";
  if (percent >= 100) return "Concert hall";
  if (percent >= 85) return "Party mode";
  if (percent >= 70) return "Cranked up";
  if (percent >= 50) return "Steady groove";
  if (percent >= 30) return "Easy listening";
  if (percent >= 15) return "Murmur";
  return "Whisper";
}

const percent = (volume: number) => `${Math.round(volume * 100)}%`;
/** One step of the arrow keys on a level. */
const step = 0.05;
/** A stream's level goes past full, as Omarchy's (to 150%). */
const streamMax = 1.5;

/** Sets NODE's level, unmuting it: whoever moves a level means to hear it. */
function setLevel(node: AudioNode, level: number, max = 1): void {
  if (node.muted) setNodeMuted(node.id, false);
  setNodeVolume(node.id, level, max);
}

const nudge = (node: AudioNode, by: number, max = 1) => setLevel(node, Math.round((node.volume + by) * 20) / 20, max);

/** A level's own row: the slider inset in a cursor-lit strip (Omarchy's slider row), the wash of every row, no ring. */
function LevelStrip({ node, cursor, onHover }: { node: AudioNode; cursor: boolean; onHover: () => void }) {
  const look = useLook();
  const { color } = look;
  return (
    <Box
      height={look.size.sliderHeight + look.size.controlGap}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      paddingX={look.space.md}
      radius={innerRadius(look)}
      fill={cursor ? color.fillHover : alpha(color.text, 0)}
      onPointerEnter={onHover}
      transition={{ default: look.motion.control }}
    >
      <Slider value={node.volume} onChange={(level) => setLevel(node, level)} off={node.muted} focusable={false} />
    </Box>
  );
}

/** A device sound can go to, or come from: lit by the cursor, washed and bold when in use. */
function DeviceRow({ node, cursor, onHover }: { node: AudioNode; cursor: boolean; onHover: () => void }) {
  const look = useLook();
  return (
    <PanelRow
      icon={deviceIcons[node.kind]}
      iconSlot={look.px(22)}
      label={node.label}
      strong={node.isDefault}
      height={look.size.row}
      padX={look.space.md}
      gap={look.space.lg}
      cursor={cursor}
      current={node.isDefault}
      onHover={onHover}
      onPress={() => setDefaultNode(node.id)}
    />
  );
}

/** An application playing: its mute, its name and level, over its own slider. */
function StreamRow({ stream, cursor, onHover }: { stream: AudioNode; cursor: boolean; onHover: () => void }) {
  const look = useLook();
  const { color } = look;
  return (
    <Box
      flexShrink={0}
      flexDirection="column"
      gap={look.space.xxs}
      paddingX={look.space.md}
      paddingY={Math.floor(look.space.xl / 2)}
      radius={innerRadius(look)}
      fill={cursor ? color.fillHover : alpha(color.text, 0)}
      onPointerEnter={onHover}
      transition={{ default: look.motion.control }}
    >
      <Box flexDirection="row" alignItems="center" gap={look.space.lg} height={look.px(18)}>
        <Box
          width={look.px(22)}
          alignItems="center"
          flexShrink={0}
          cursor="pointer"
          onPointerDown={() => setNodeMuted(stream.id, !stream.muted)}
        >
          <Icon icon={stream.muted ? "volumeMute" : "volumeHigh"} color={stream.muted ? color.quiet : undefined} />
        </Box>
        <Label flexShrink={1}>{stream.detail ? `${stream.label} · ${stream.detail}` : stream.label}</Label>
        <Box flexGrow={1} />
        <Label
          role="caption"
          weight={700}
          color={stream.muted ? color.quiet : faint(look, 1.5)}
          width={measureMonospace("150%", look.type.caption) + 1}
          align="end"
        >
          {percent(stream.volume)}
        </Label>
      </Box>
      <Slider value={stream.volume} max={streamMax} onChange={(level) => setLevel(stream, level, streamMax)} off={stream.muted} focusable={false} />
    </Box>
  );
}

/** A direction's section: its title with the level's percent, the level, its devices. */
function Direction({ title, node, devices, prefix, cursor }: { title: string; node: AudioNode | null; devices: AudioNode[]; prefix: string; cursor: PanelCursor }) {
  const look = useLook();
  return (
    <Box flexDirection="column" flexShrink={0} gap={look.space.md}>
      <SectionHeader title={title} value={node ? percent(node.volume) : "–"} valueOff={node?.muted} />
      {node && <LevelStrip node={node} cursor={cursor.at === `${prefix}-level`} onHover={() => cursor.set(`${prefix}-level`)} />}
      {devices.map((device) => (
        <DeviceRow key={device.id} node={device} cursor={cursor.at === `${prefix}:${device.id}`} onHover={() => cursor.set(`${prefix}:${device.id}`)} />
      ))}
    </Box>
  );
}

export function AudioPopup() {
  const look = useLook();
  // Built hidden ahead of time, it follows the graph only while open.
  const audio = useAudioGraph(useContext(PanelLive));
  const { output, input } = defaults(audio);
  const audible = anyAudible(audio);

  const targets: CursorTarget[] = [
    { key: "header", activate: () => setAllMuted(audio, audible) },
    ...(output ? [{ key: "output-level", adjust: (by: number) => nudge(output, by * step) }] : []),
    ...audio.outputs.map((node) => ({ key: `output:${node.id}`, activate: () => setDefaultNode(node.id) })),
    ...(input ? [{ key: "input-level", adjust: (by: number) => nudge(input, by * step) }] : []),
    ...audio.inputs.map((node) => ({ key: `input:${node.id}`, activate: () => setDefaultNode(node.id) })),
    ...audio.streams.map((node) => ({
      key: `stream:${node.id}`,
      adjust: (by: number) => nudge(node, by * step, streamMax),
      activate: () => setNodeMuted(node.id, !node.muted),
    })),
  ];
  const cursor = usePanelCursor(targets, (event) => {
    if (event.key !== "m" || !cursor.at) return false;
    // `m` mutes the level of the section the cursor is in.
    const stream = audio.streams.find((node) => cursor.at === `stream:${node.id}`);
    const node = stream ?? (cursor.at.startsWith("input") ? input : output);
    if (node) setNodeMuted(node.id, !node.muted);
    return true;
  });

  // The card's room, less its padding and border, as Omarchy's caps the audio panel at 560.
  const room = cardInnerSize(look, "popup", look.size.panelWidth, look.px(560), look.size.popupPad).height;
  // Keep PanelHeader outside PanelScroll so the header switch's 6px hover ring is never clipped at the scroll edge.
  const bodyRoom = Math.max(look.px(120), room - look.px(34) - 1 - 2 * look.space.xxxl - 2 * look.space.lg);
  return (
    <Box flexDirection="column" gap={look.space.xxxl}>
      <PanelHeader
        icon={output ? volumeGlyph(output.volume, output.muted) : "volumeOff"}
        iconOff={!output || output.muted}
        title="Audio"
        status={output ? mood(output.volume, output.muted) : audio.ready ? (audio.unavailable ? "Service busy" : "No output") : ""}
        trailing={
          output || input ? (
            <PanelSwitch
              value={audible}
              onChange={() => setAllMuted(audio, audible)}
              cursor={cursor.keyboard && cursor.at === "header"}
              onHover={() => cursor.set("header")}
            />
          ) : undefined
        }
      />
      <Divider />
      <PanelScroll maxHeight={bodyRoom}>
        <Box flexDirection="column" gap={look.space.xxxl}>
          {audio.ready && audio.outputs.length === 0 ? (
            <Note>{audio.unavailable ? "Audio service is busy or not responding." : "No sound devices available."}</Note>
          ) : (
            <Direction title="Output" node={output} devices={audio.outputs} prefix="output" cursor={cursor} />
          )}
          {audio.inputs.length > 0 && (
            <>
              <Divider />
              <Direction title="Input" node={input} devices={audio.inputs} prefix="input" cursor={cursor} />
            </>
          )}
          {audio.streams.length > 0 && (
            <>
              <Divider />
              <Box flexDirection="column" flexShrink={0} gap={look.space.xl}>
                <SectionHeader title="Sources" />
                {audio.streams.map((stream) => (
                  <StreamRow key={stream.id} stream={stream} cursor={cursor.at === `stream:${stream.id}`} onHover={() => cursor.set(`stream:${stream.id}`)} />
                ))}
              </Box>
            </>
          )}
        </Box>
      </PanelScroll>
    </Box>
  );
}
