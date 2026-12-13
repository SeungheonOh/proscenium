import { createElement as h, useImperativeHandle, useLayoutEffect, useRef,
  type ReactNode, type Ref } from "react";
import { Mirror } from "../components.js";
import type { StageElement, StageFrameEvent } from "../events.js";
import { useFeature } from "../hooks.js";
import type { GroupProps } from "../props.js";
import { currentSession } from "../session.js";
import { PacketEncoder } from "./packet.js";
import { type GpuFrame, SurfaceTexture } from "./types.js";

export * from "./types.js";

/** A secondary presentation. It never sends a configure or claims input. */
export class WindowTexture extends SurfaceTexture {
  constructor(readonly window: number, readonly width: number, readonly height: number, slot = window) {
    super(slot);
  }
}

export interface GpuHandle {
  /** Replace this viewport's display list. Keep the submitted frame immutable. */
  submit(frame: GpuFrame): void;
}

export interface GpuProps extends Omit<GroupProps, "ref" | "clip"> {
  ref?: Ref<GpuHandle>;
  frame?: GpuFrame;
  /** Once per visible submission, with the compositor's frame time in seconds.
   * Submit a new frame here to animate only while the viewport is visible. */
  onFrame?: (event: StageFrameEvent) => void;
  /** Optional additional live Wayland textures. Use a Window in a Surface for input. */
  windows?: readonly WindowTexture[];
  /** Shown when the compositor lacks programmable mesh passes. */
  fallback?: ReactNode;
}

export interface SurfaceProps {
  /** A positive texture ID unique within this viewport. */
  slot: number;
  width: number;
  height: number;
  children?: ReactNode;
}

/** An independent pixel space. Its children use the normal layout and input path. */
export function Surface({ slot, width, height, children }: SurfaceProps) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 0xffffffff)
    throw new RangeError("Expected a positive 32-bit surface slot");
  for (const size of [width, height]) {
    if (!Number.isInteger(size) || size < 1 || size > 8192)
      throw new RangeError("Expected a surface size of 1 to 8192 pixels");
  }
  return h("surface", { slot, width, height }, children);
}

function Viewport({ ref, frame, windows, children, ...props }: Omit<GpuProps, "fallback">) {
  const node = useRef<StageElement | null>(null);
  const latest = useRef<GpuFrame | undefined>(undefined);
  const pending = useRef(false);
  const session = currentSession();
  useLayoutEffect(() => {
    const encoder = new PacketEncoder();
    return session.bindGpu(node.current!.id, () => {
      encoder.reset();
      pending.current = true;
    }, () => {
      if (!pending.current || !latest.current) return;
      pending.current = false;
      return encoder.encode(latest.current, session.store.hasFeature("gpu-array-v1"));
    });
  }, [session]);
  useLayoutEffect(() => {
    if (frame) {
      latest.current = frame;
      pending.current = true;
    }
  }, [frame]);
  useImperativeHandle(ref, () => ({
    submit(next) {
      if (!node.current) return;
      latest.current = next;
      pending.current = true;
      session.queueFlush();
    },
  }), [session]);
  return h("gpu", { ...props, ref: node }, children, windows?.map(texture =>
    h(Surface, { key: texture.surface, slot: texture.surface, width: texture.width, height: texture.height },
      h(Mirror, { window: texture.window, width: texture.width, height: texture.height }))));
}

/** A programmable viewport in the ordinary retained scene. */
export function Gpu({ fallback, ...props }: GpuProps) {
  return useFeature("gpu-v1") ? h(Viewport, props) : fallback ?? null;
}
