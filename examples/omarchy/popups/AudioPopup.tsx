/**
 * Sound: the output's volume, which device sound goes to, the applications
 * playing with a volume each, and the microphone where there is one.
 */

import { Box } from "proscenium";
import { setVolume, toggleMute, useVolume } from "../../lib/system/sound.js";
import { useLook } from "../style.js";
import { setDefaultNode, setNodeMuted, setNodeVolume, useAudioGraph, type AudioNode } from "../system/audio.js";
import { Divider, Icon, Label, SectionLabel, type GlyphName } from "../ui.js";
import { LevelRow, Note, PopupCard, PopupRow, usePopupKeys, volumeGlyph } from "./parts.js";

const deviceIcons: Record<AudioNode["kind"], GlyphName> = {
  speaker: "speaker",
  headphones: "headphones",
  monitor: "monitor",
  microphone: "microphone",
  application: "volumeHigh",
};

/** The devices of one direction: the default one marked, a press on another makes it the default. */
function Devices({ devices }: { devices: AudioNode[] }) {
  return devices.map((device) => (
    <PopupRow
      key={device.id}
      icon={deviceIcons[device.kind]}
      label={device.label}
      selected={device.isDefault}
      trailing={device.isDefault ? <Icon icon="check" tone="accent" /> : undefined}
      onPress={device.isDefault ? undefined : () => setDefaultNode(device.id)}
    />
  ));
}

/** An application playing: what it is and what it plays, over its own volume. */
function Stream({ stream }: { stream: AudioNode }) {
  const look = useLook();
  return (
    <Box flexDirection="column" flexShrink={0}>
      <Box height={look.px(20)} flexDirection="row" alignItems="center" gap={look.space.lg}>
        <Label flexShrink={0}>{stream.label}</Label>
        <Label role="small" tone="dim" flexShrink={1}>
          {stream.detail}
        </Label>
      </Box>
      <LevelRow
        icon={volumeGlyph(stream.volume, stream.muted)}
        value={stream.volume}
        muted={stream.muted}
        onChange={(level) => setNodeVolume(stream.id, level)}
        onMute={(muted) => setNodeMuted(stream.id, muted)}
      />
    </Box>
  );
}

export function AudioPopup({ anchor }: { anchor: number }) {
  const look = useLook();
  const volume = useVolume();
  const graph = useAudioGraph();
  const input = graph.inputs.find((device) => device.isDefault) ?? graph.inputs[0];

  usePopupKeys((event) => {
    if (!event.pressed || !volume) return false;
    const by = { Up: 0.05, Right: 0.05, Down: -0.05, Left: -0.05 }[event.key];
    if (by !== undefined) {
      // A level set from here unmutes, as the slider's does.
      if (volume.muted) toggleMute();
      setVolume(Math.round((volume.volume + by) * 20) / 20);
    }
    else if (event.key === "m") toggleMute();
    else return false;
    return true;
  });

  return (
    <PopupCard anchor={anchor}>
      <SectionLabel>Output</SectionLabel>
      {volume ? (
        <LevelRow
          icon={volumeGlyph(volume.volume, volume.muted)}
          value={volume.volume}
          muted={volume.muted}
          onChange={setVolume}
          onMute={toggleMute}
        />
      ) : (
        <Note>No sound output.</Note>
      )}
      {graph.outputs.length > 0 && (
        <Box flexDirection="column" marginTop={look.space.sm}>
          <Devices devices={graph.outputs} />
        </Box>
      )}

      {graph.streams.length > 0 && (
        <>
          <Divider />
          <SectionLabel>Playing</SectionLabel>
          <Box flexDirection="column" gap={look.space.sm}>
            {graph.streams.map((stream) => (
              <Stream key={stream.id} stream={stream} />
            ))}
          </Box>
        </>
      )}

      {input && (
        <>
          <Divider />
          <SectionLabel>Input</SectionLabel>
          <LevelRow
            icon={input.muted ? "microphoneOff" : "microphone"}
            value={input.volume}
            muted={input.muted}
            onChange={(level) => setNodeVolume(input.id, level)}
            onMute={(muted) => setNodeMuted(input.id, muted)}
          />
          {graph.inputs.length > 1 && (
            <Box flexDirection="column" marginTop={look.space.sm}>
              <Devices devices={graph.inputs} />
            </Box>
          )}
        </>
      )}
    </PopupCard>
  );
}
