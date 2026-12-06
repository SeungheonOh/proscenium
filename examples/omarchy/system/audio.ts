/**
 * PipeWire's audio graph for the audio popup: every output and input device
 * and every application playing, each with its volume. Read with pw-dump and
 * kept current by following pw-mon, as ../../lib/system/sound.ts follows the
 * default output; nothing runs unless the popup is open.
 */

import { useSyncExternalStore } from "react";
import { debounced, follow, latestOnly, run } from "../../lib/system/source.js";
import { call } from "./exec.js";
import { keptSource } from "./kept.js";

export interface AudioNode {
  /** PipeWire's id of the node, which wpctl takes. */
  id: number;
  /** "Built-in Audio Analog Stereo", or the application's name for a stream. */
  label: string;
  /** What a stream plays, e.g. a song's or a tab's title; empty for devices. */
  detail: string;
  /** 0..1 as wpctl shows it, above 1 when amplified. */
  volume: number;
  muted: boolean;
  /** Whether sound goes to it (an output) or comes from it (an input) unless an application says otherwise. */
  isDefault: boolean;
  /** What the device is, for its icon. */
  kind: "speaker" | "headphones" | "monitor" | "microphone" | "application";
}

export interface AudioGraph {
  /** Whether the graph has been read; before that the lists are empty. */
  ready: boolean;
  outputs: AudioNode[];
  inputs: AudioNode[];
  /** Applications playing sound. */
  streams: AudioNode[];
}

interface DumpObject {
  id: number;
  type: string;
  info?: {
    props?: Record<string, unknown>;
    params?: { Props?: { volume?: number; mute?: boolean; channelVolumes?: number[] }[] };
  };
  props?: Record<string, unknown>;
  metadata?: { key: string; value: unknown }[];
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A device's kind from what PipeWire knows of it: its form factor, its bus, its name. */
function kindOf(props: Record<string, unknown>, input: boolean): AudioNode["kind"] {
  if (input) return "microphone";
  const hint = `${text(props["device.form-factor"])} ${text(props["node.name"])} ${text(props["node.description"])}`.toLowerCase();
  if (/head(phone|set)|hands-free|bluez|earbud|airpods/.test(hint)) return "headphones";
  if (/hdmi|displayport|monitor/.test(hint)) return "monitor";
  return "speaker";
}

function readGraph(dump: string): AudioGraph {
  const graph: AudioGraph = { ready: true, outputs: [], inputs: [], streams: [] };
  let objects: DumpObject[];
  try {
    objects = JSON.parse(dump) as DumpObject[];
  } catch {
    return graph;
  }
  const defaults = objects.find((each) => each.type.endsWith(":Metadata") && each.props?.["metadata.name"] === "default");
  const defaultName = (key: string) => {
    const value = defaults?.metadata?.find((entry) => entry.key === key)?.value;
    return typeof value === "object" && value !== null ? text((value as { name?: unknown }).name) : "";
  };
  const [defaultSink, defaultSource] = [defaultName("default.audio.sink"), defaultName("default.audio.source")];

  for (const object of objects) {
    if (!object.type.endsWith(":Node")) continue;
    const props = object.info?.props ?? {};
    const mediaClass = text(props["media.class"]);
    const state = object.info?.params?.Props?.[0];
    const channels = state?.channelVolumes ?? [];
    // PipeWire keeps amplitudes; the volume people see and wpctl takes is their cube root.
    const loudest = channels.length > 0 ? Math.max(...channels) : (state?.volume ?? 1);
    const node = {
      id: object.id,
      volume: Math.round(Math.cbrt(loudest) * 100) / 100,
      muted: Boolean(state?.mute),
    };
    const name = text(props["node.name"]);
    if (mediaClass.startsWith("Audio/Sink") || mediaClass.startsWith("Audio/Source")) {
      const input = mediaClass.startsWith("Audio/Source");
      (input ? graph.inputs : graph.outputs).push({
        ...node,
        label: text(props["node.description"]) || text(props["node.nick"]) || name,
        detail: "",
        isDefault: name === (input ? defaultSource : defaultSink),
        kind: kindOf(props, input),
      });
    } else if (mediaClass === "Stream/Output/Audio") {
      const application = text(props["application.name"]) || text(props["node.description"]) || name;
      const media = text(props["media.name"]);
      graph.streams.push({
        ...node,
        label: application,
        detail: media === application ? "" : media,
        isDefault: false,
        kind: "application",
      });
    }
  }
  const byLabel = (a: AudioNode, b: AudioNode) => a.label.localeCompare(b.label) || a.id - b.id;
  graph.outputs.sort(byLabel);
  graph.inputs.sort(byLabel);
  graph.streams.sort(byLabel);
  return graph;
}

const graph = keptSource<AudioGraph>("audio", { ready: false, outputs: [], inputs: [], streams: [] }, (source) => {
  const read = () => void call("pw-dump", []).then((dump) => source.set(readGraph(dump.stdout)));
  const refresh = debounced(read, 80);
  read();
  // pw-mon prints the graph once, then one block per node that appears, changes or goes.
  return follow("pw-mon", ["-N"], (line) => {
    if (/^(added|changed|removed):/.test(line)) refresh();
  });
});

/** The devices and the applications playing; empty until read (`ready`), and without PipeWire. */
export function useAudioGraph(): AudioGraph {
  return useSyncExternalStore(graph.subscribe, graph.read);
}

function patch(id: number, change: Partial<AudioNode>): void {
  const apply = (nodes: AudioNode[]) => nodes.map((node) => (node.id === id ? { ...node, ...change } : node));
  const { outputs, inputs, streams } = graph.value;
  graph.set({ ready: true, outputs: apply(outputs), inputs: apply(inputs), streams: apply(streams) });
}

const applyVolume = latestOnly(({ id, level }: { id: number; level: number }) =>
  run("wpctl", ["set-volume", String(id), level.toFixed(2)]),
);

/** Sets the volume of a device or a stream, 0..1. A dragged slider's calls keep only the latest. */
export function setNodeVolume(id: number, level: number): void {
  const clamped = Math.min(Math.max(level, 0), 1);
  patch(id, { volume: clamped });
  applyVolume({ id, level: clamped });
}

export function setNodeMuted(id: number, muted: boolean): void {
  patch(id, { muted });
  void run("wpctl", ["set-mute", String(id), muted ? "1" : "0"]);
}

/** Makes a device the one sound goes to, or comes from, by default. */
export function setDefaultNode(id: number): void {
  const choose = (nodes: AudioNode[]) =>
    nodes.some((node) => node.id === id) ? nodes.map((node) => ({ ...node, isDefault: node.id === id })) : nodes;
  const { outputs, inputs, streams } = graph.value;
  graph.set({ ready: true, outputs: choose(outputs), inputs: choose(inputs), streams });
  void run("wpctl", ["set-default", String(id)]);
}
