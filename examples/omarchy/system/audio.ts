/**
 * PipeWire's audio graph for the audio popup: every output and input device
 * and every application playing, each with its volume. Read with pw-dump and
 * kept current by following pw-mon, as ../../lib/system/sound.ts follows the
 * default output; nothing runs unless the popup is open.
 */

import { useSyncExternalStore } from "react";
import { debounced, follow, latestOnly, run } from "../../lib/system/source.js";
import { call } from "./exec.js";
import { fixtures, later } from "./fixtures.js";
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
  /** True when PipeWire/WirePlumber did not answer the latest read. */
  unavailable?: boolean;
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

/** A device's name as the panel shows it: without the card's prefix and a redundant "Output" or "Input" (Omarchy's friendlyDeviceLabel). */
function friendly(label: string): string {
  const cleaned = label
    .trim()
    .replace(/^sof-soundwire\s+/i, "")
    .replace(/^built-?in audio\s+/i, "")
    .replace(/\bMicrophones\b/g, "Microphone");
  const stripped = cleaned.replace(/\s+(Output|Input)$/i, "").trim();
  return !stripped || /^dummy$/i.test(stripped) ? cleaned : stripped;
}

/** A device's kind from what PipeWire knows of it: its form factor, its bus, its name. */
function kindOf(props: Record<string, unknown>, input: boolean): AudioNode["kind"] {
  if (input) return "microphone";
  const hint = `${text(props["device.form-factor"])} ${text(props["node.name"])} ${text(props["node.description"])}`.toLowerCase();
  if (/head(phone|set)|hands-free|bluez|earbud|airpods/.test(hint)) return "headphones";
  if (/hdmi|displayport|monitor/.test(hint)) return "monitor";
  return "speaker";
}

function readGraph(dump: string): AudioGraph {
  const graph: AudioGraph = { ready: true, unavailable: false, outputs: [], inputs: [], streams: [] };
  let objects: DumpObject[];
  try {
    objects = JSON.parse(dump) as DumpObject[];
  } catch {
    return { ...graph, unavailable: true };
  }
  const defaults = objects.find((each) => each.type.endsWith(":Metadata") && each.props?.["metadata.name"] === "default");
  const defaultName = (key: string) => {
    const value = defaults?.metadata?.find((entry) => entry.key === key)?.value;
    return typeof value === "object" && value !== null ? text((value as { name?: unknown }).name) : "";
  };
  const defaultSink = defaultName("default.audio.sink") || defaultName("default.configured.audio.sink");
  const defaultSource = defaultName("default.audio.source") || defaultName("default.configured.audio.source");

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
        label: friendly(text(props["node.nick"]) || text(props["node.description"]) || name) || "Unknown",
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

interface PactlEntry {
  index?: number;
  name?: string;
  description?: string;
  mute?: boolean;
  monitor_source?: string;
  volume?: Record<string, { value?: number; value_percent?: string }>;
  properties?: Record<string, unknown>;
}

function pactlVolume(entry: PactlEntry): number {
  const channels = Object.values(entry.volume ?? {});
  if (channels.length === 0) return 1;
  const levels = channels.map((ch) => {
    const pct = parseFloat(ch.value_percent ?? "");
    if (Number.isFinite(pct)) return pct / 100;
    return typeof ch.value === "number" ? ch.value / 65536 : 1;
  });
  return Math.round(Math.max(...levels) * 100) / 100;
}

function pactlId(entry: PactlEntry): number {
  const raw = entry.properties?.["object.id"];
  const parsed = typeof raw === "string" || typeof raw === "number" ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : (entry.index ?? 0);
}

/** Fast PipeWire-Pulse fallback when pw-dump/WirePlumber stalls or times out. */
async function readFromPactl(): Promise<AudioGraph | null> {
  const [infoOut, sinksOut, sourcesOut, inputsOut] = await Promise.all([
    call("pactl", ["-f", "json", "info"], 2),
    call("pactl", ["-f", "json", "list", "sinks"], 2),
    call("pactl", ["-f", "json", "list", "sources"], 2),
    call("pactl", ["-f", "json", "list", "sink-inputs"], 2),
  ]);
  if (!sinksOut.ok && !sourcesOut.ok) return null;
  try {
    const info = infoOut.ok ? (JSON.parse(infoOut.stdout) as { default_sink_name?: string; default_source_name?: string }) : {};
    const sinks = sinksOut.ok ? (JSON.parse(sinksOut.stdout) as PactlEntry[]) : [];
    const sources = sourcesOut.ok ? (JSON.parse(sourcesOut.stdout) as PactlEntry[]) : [];
    const inputs = inputsOut.ok ? (JSON.parse(inputsOut.stdout) as PactlEntry[]) : [];

    const outputs: AudioNode[] = sinks.map((entry) => {
      const props = entry.properties ?? {};
      const name = entry.name ?? "";
      return {
        id: pactlId(entry),
        label: friendly(text(props["node.nick"]) || entry.description || name) || "Unknown",
        detail: "",
        volume: pactlVolume(entry),
        muted: Boolean(entry.mute),
        isDefault: name !== "" && name === info.default_sink_name,
        kind: kindOf({ ...props, "node.name": name, "node.description": entry.description ?? "" }, false),
      };
    });
    const micInputs: AudioNode[] = sources
      .filter((entry) => !entry.monitor_source && !entry.name?.endsWith(".monitor") && entry.properties?.["device.class"] !== "monitor")
      .map((entry) => {
        const props = entry.properties ?? {};
        const name = entry.name ?? "";
        return {
          id: pactlId(entry),
          label: friendly(text(props["node.nick"]) || entry.description || name) || "Unknown",
          detail: "",
          volume: pactlVolume(entry),
          muted: Boolean(entry.mute),
          isDefault: name !== "" && name === info.default_source_name,
          kind: "microphone",
        };
      });
    const streams: AudioNode[] = inputs.map((entry) => {
      const props = entry.properties ?? {};
      const application = text(props["application.name"]) || text(props["node.description"]) || entry.name || "Unknown";
      const media = text(props["media.name"]);
      return {
        id: pactlId(entry),
        label: application,
        detail: media === application ? "" : media,
        volume: pactlVolume(entry),
        muted: Boolean(entry.mute),
        isDefault: false,
        kind: "application",
      };
    });
    const byLabel = (a: AudioNode, b: AudioNode) => a.label.localeCompare(b.label) || a.id - b.id;
    outputs.sort(byLabel);
    micInputs.sort(byLabel);
    streams.sort(byLabel);
    return { ready: true, unavailable: false, outputs, inputs: micInputs, streams };
  } catch {
    return null;
  }
}

/**
 * Levels and mutes set from here, by node, until PipeWire has caught up with
 * them: a read that lands mid-drag still holds the level before the drag's
 * latest, and showing it would make the slider jump back and forth.
 */
const held = new Map<number, { change: Partial<AudioNode>; until: number }>();
/** How long a level set from here outranks what PipeWire reports. */
const holdMilliseconds = 600;

function withHeld(read: AudioGraph): AudioGraph {
  const now = Date.now();
  for (const [id, hold] of held) if (hold.until < now) held.delete(id);
  if (held.size === 0) return read;
  const apply = (nodes: AudioNode[]) => nodes.map((node) => (held.has(node.id) ? { ...node, ...held.get(node.id)!.change } : node));
  return { ...read, outputs: apply(read.outputs), inputs: apply(read.inputs), streams: apply(read.streams) };
}

function sample(): AudioGraph {
  if (fixtures === "empty") return { ready: true, outputs: [], inputs: [], streams: [] };
  const device = (id: number, label: string, kind: AudioNode["kind"], isDefault: boolean, volume = 0.62): AudioNode => ({
    id,
    label,
    detail: "",
    volume,
    muted: false,
    isDefault,
    kind,
  });
  const stream = (id: number, label: string, detail: string, volume: number): AudioNode => ({
    ...device(id, label, "application", false, volume),
    detail,
  });
  return {
    ready: true,
    outputs: [
      device(41, "Speakers", "speaker", true),
      device(42, "WH-1000XM5", "headphones", false),
      device(43, "DELL U2723QE HDMI / DisplayPort 2", "monitor", false),
    ],
    inputs: [device(51, "Digital Microphone", "microphone", true, 0.8), device(52, "WH-1000XM5 Headset", "microphone", false)],
    streams:
      fixtures === "many"
        ? [stream(61, "Firefox", "Lo-fi beats to study to", 1), stream(62, "Spotify", "Teardrop · Massive Attack", 0.7), stream(63, "mpv", "talk.mkv", 0.5)]
        : [stream(61, "Firefox", "Lo-fi beats to study to", 1), stream(62, "Spotify", "Teardrop · Massive Attack", 0.7)],
  };
}

const graph = keptSource<AudioGraph>("audio", { ready: false, unavailable: false, outputs: [], inputs: [], streams: [] }, (source) => {
  if (fixtures) {
    if (!source.value.ready) source.set(sample());
    return () => undefined;
  }
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const clearRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };
  const read = async () => {
    const dump = await call("pw-dump", [], 2.5);
    if (stopped) return;
    let parsed: AudioGraph | null = dump.ok && dump.stdout.trim().length > 0 ? readGraph(dump.stdout) : null;
    if (!parsed || parsed.unavailable) parsed = await readFromPactl();
    if (stopped) return;
    if (parsed && !parsed.unavailable) {
      clearRetry();
      source.set({ ...withHeld(parsed), unavailable: false });
      return;
    }
    const existing = source.value;
    if (existing.outputs.length > 0 || existing.inputs.length > 0) {
      source.set({ ...existing, ready: true, unavailable: false });
    } else {
      source.set({ ...existing, ready: true, unavailable: true });
    }
    if (!retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!stopped) void read();
      }, 3000);
    }
  };
  const refresh = debounced(() => void read(), 80);
  void read();
  // pw-mon prints the graph once, then one block per node that appears, changes or goes.
  const stopFollow = follow("pw-mon", ["-N"], (line) => {
    if (/^(added|changed|removed):/.test(line)) refresh();
  });
  return () => {
    stopped = true;
    clearRetry();
    stopFollow();
  };
  // The bar's speaker reads it while the pointer rests there, so the panel opens with it fresh: kept following for a
  // minute after, so passing over the bar again and again does not start pw-mon and pw-dump each time.
}, undefined, fixtures ? undefined : 60_000);

/** The devices and the applications playing; empty until read (`ready`), and without PipeWire. */
export function useAudioGraph(active = true): AudioGraph {
  // Read once even while inactive, so a panel built hidden is laid out with the devices it will show.
  return useSyncExternalStore(active || !graph.value.ready ? graph.subscribe : idle, graph.read);
}

/** Subscribes to nothing: a panel kept hidden holds the graph without following it. */
const idle = () => () => {};

function patch(id: number, change: Partial<AudioNode>): void {
  held.set(id, { change: { ...held.get(id)?.change, ...change }, until: Date.now() + holdMilliseconds });
  const apply = (nodes: AudioNode[]) => nodes.map((node) => (node.id === id ? { ...node, ...change } : node));
  const { outputs, inputs, streams } = graph.value;
  graph.set({ ready: true, outputs: apply(outputs), inputs: apply(inputs), streams: apply(streams) });
}

const applyVolume = latestOnly(({ id, level }: { id: number; level: number }) =>
  fixtures ? later(30) : run("wpctl", ["set-volume", String(id), level.toFixed(2)]),
);

/** Sets the volume of a device or a stream, 0..MAX (a stream may be lifted past full). A dragged slider's calls keep only the latest. */
export function setNodeVolume(id: number, level: number, max = 1): void {
  const clamped = Math.min(Math.max(level, 0), max);
  patch(id, { volume: clamped });
  applyVolume({ id, level: clamped });
}

export function setNodeMuted(id: number, muted: boolean): void {
  patch(id, { muted });
  if (!fixtures) void run("wpctl", ["set-mute", String(id), muted ? "1" : "0"]);
}

/** The default output and input, where there are any. */
export function defaults(audio: AudioGraph): { output: AudioNode | null; input: AudioNode | null } {
  return {
    output: audio.outputs.find((node) => node.isDefault) ?? audio.outputs[0] ?? null,
    input: audio.inputs.find((node) => node.isDefault) ?? audio.inputs[0] ?? null,
  };
}

/**
 * Whether anything is audible, which the audio panel's switch shows; switching
 * it mutes or unmutes the default output and input together, as Omarchy's
 * right click on the audio item and its panel's switch do.
 */
export function anyAudible(audio: AudioGraph): boolean {
  const { output, input } = defaults(audio);
  return Boolean((output && !output.muted) || (input && !input.muted));
}

export function setAllMuted(audio: AudioGraph, muted: boolean): void {
  const { output, input } = defaults(audio);
  if (output) setNodeMuted(output.id, muted);
  if (input) setNodeMuted(input.id, muted);
}

/** Makes a device the one sound goes to, or comes from, by default. */
export function setDefaultNode(id: number): void {
  const choose = (nodes: AudioNode[]) =>
    nodes.some((node) => node.id === id) ? nodes.map((node) => ({ ...node, isDefault: node.id === id })) : nodes;
  const { outputs, inputs, streams } = graph.value;
  graph.set({ ready: true, outputs: choose(outputs), inputs: choose(inputs), streams });
  if (!fixtures) void run("wpctl", ["set-default", String(id)]);
}
