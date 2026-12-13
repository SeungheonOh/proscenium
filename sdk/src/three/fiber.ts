/** Optional React Three Fiber host. The GPU viewport and surfaces always
 * belong to Proscenium's reconciler. Only the Three tree enters Fiber. */
import { createElement, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  advance, createEvents, createRoot, extend, flushSync, unmountComponentAtNode,
  type CameraProps, type Catalogue, type DomEvent, type EventManager, type RootStore, type ThreeElement,
} from "@react-three/fiber";
import * as THREE from "three/webgpu";
import type { StagePointerEvent, StageWheelEvent } from "../events.js";
import { Gpu, type GpuHandle, type GpuProps } from "../gpu/index.js";
import { useFeature } from "../hooks.js";
import type { PointerHandlers } from "../props.js";
import { ProsceniumRenderer, type RendererOptions } from "./renderer.js";
import { SurfaceTexture } from "./resources.js";

declare module "@react-three/fiber" {
  interface ThreeElements { surfaceTexture: ThreeElement<typeof SurfaceTexture> }
}
extend(THREE as unknown as Catalogue);
extend({ SurfaceTexture });

function pickId(mesh: THREE.Object3D) {
  for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
    const object = node as THREE.Object3D & { __r3f?: { eventCount: number } };
    if (object.__r3f?.eventCount) return mesh.id + 1;
  }
}

interface View { width: number; height: number; camera?: CameraProps }
type StageEvent = StagePointerEvent | StageWheelEvent;

function viewChanged(a: View, b: View) {
  return a.width !== b.width || a.height !== b.height || a.camera !== b.camera;
}

/** One explicit clock per root. Time is in seconds, like useFrame's delta. */
export async function createThreeRoot(options: RendererOptions & View) {
  const identify = options.pickId ?? pickId;
  const renderer = new ProsceniumRenderer({
    width: options.width, height: options.height, submit: options.submit, pickId: identify,
  });
  await renderer.init();
  const root = createRoot(renderer.domElement);
  let store: RootStore | undefined;
  let handle: ReturnType<typeof createEvents>["handlePointer"];
  let nearest: number | undefined;
  function events(state: RootStore): EventManager<HTMLElement> {
    handle = createEvents(state).handlePointer;
    return {
      priority: 1, enabled: true,
      filter: hits => hits.filter(({ object }) => object.userData.pick !== false &&
        (nearest === undefined || (object.userData.pickId ?? identify(object)) === nearest)),
      compute(event, state) {
        state.pointer.set(event.offsetX / state.size.width * 2 - 1, 1 - event.offsetY / state.size.height * 2);
        state.raycaster.setFromCamera(state.pointer, state.camera);
      },
    };
  }
  let disposing: Promise<void> | undefined;
  async function configure({ width, height, camera }: View) {
    // Fiber will cancel a pending unmount if the root gets configured again.
    if (disposing) throw new Error("This Three root has been disposed");
    return root.configure({ gl: renderer, frameloop: "never", dpr: 1, flat: true,
      size: { width, height, top: 0, left: 0 }, camera, events, shadows: { enabled: false } });
  }
  function dispose() {
    return disposing ??= new Promise<void>(done => unmountComponentAtNode(renderer.domElement, () => done()))
      .then(() => renderer.dispose());
  }
  try {
    await configure(options);
  } catch (error) {
    await dispose();
    throw error;
  }
  let queued = false;
  let time = 0;
  function draw(seconds = time) {
    if (disposing || !store) return;
    time = seconds;
    // Invalidation from useFrame belongs to this draw. Scheduling another
    // microtask here would starve the director's clock and socket I/O.
    queued = true;
    try {
      advance(time, false, store.getState());
    } finally {
      queued = false;
    }
  }
  function invalidate() {
    if (disposing || queued) return;
    queued = true;
    queueMicrotask(() => { if (queued) draw(); });
  }

  // Fiber manages its own capture map. The compositor already holds the
  // pointer from button-down to button-up, including outside the viewport.
  const target = { setPointerCapture() {}, releasePointerCapture() {} };
  let down: StagePointerEvent | undefined;
  function dispatch(name: keyof PointerHandlers, event: StageEvent) {
    if (!store || disposing || event.target !== event.currentTarget) return;
    const { localX: x, localY: y, button, modifiers } = event;
    // Stage enter/leave notifications may carry only output coordinates.
    // Wait for the first local sample before constructing a Three ray.
    if (name !== "onPointerLeave" && (!Number.isFinite(x) || !Number.isFinite(y))) return;
    const held = name === "onPointerUp" ? undefined : name === "onPointerDown" ? button : down?.button;
    const native = {
      type: name.slice(2).toLowerCase(), target, nativeEvent: event, pointerId: 1, pointerType: "mouse",
      offsetX: x, offsetY: y, clientX: event.screenX, clientY: event.screenY,
      button: button === 273 ? 2 : button === 274 ? 1 : 0,
      buttons: held === 272 ? 1 : held === 273 ? 2 : held === 274 ? 4 : 0,
      shiftKey: modifiers.includes("shift"), ctrlKey: modifiers.includes("control"),
      altKey: modifiers.includes("alt"), metaKey: modifiers.includes("logo"),
      deltaX: "delta" in event && event.orientation === "horizontal" ? event.delta : 0,
      deltaY: "delta" in event && event.orientation === "vertical" ? event.delta : 0,
    } as unknown as DomEvent;
    nearest = event.objectId;
    flushSync(() => {
      if (name === "onPointerDown") down = event;
      handle(name === "onPointerEnter" ? "onPointerMove" : name)(native);
      if (name === "onPointerUp") {
        if (down && down.button === button && Math.hypot(x - down.localX, y - down.localY) <= 2) {
          if (button === 273) handle("onContextMenu")({ ...native, type: "contextmenu" });
          if (button === 272) {
            handle("onClick")({ ...native, type: "click" });
            if (down.clickCount === 2) handle("onDoubleClick")({ ...native, type: "dblclick" });
          }
        }
        down = undefined;
        store?.getState().internal.capturedMap.delete(1);
      }
    });
  }

  return {
    renderer, dispatch, configure, dispose, advance: draw,
    render(children: ReactNode, seconds?: number) {
      if (disposing) throw new Error("This Three root has been disposed");
      if (!store) {
        store = root.render(children);
        store.getState().set({ invalidate });
      } else {
        flushSync(() => root.render(children));
      }
      draw(seconds);
    },
  };
}

export interface ThreeProps extends Omit<GpuProps, "frame" | "ref" | "width" | "height">, View {
  /** A Proscenium tree of Surface nodes, outside the Fiber reconciler. */
  surfaces?: ReactNode;
  /** Frame time in seconds. Omit for static or event-driven scenes. */
  time?: number;
}

function Viewport({ width, height, time, camera, children, surfaces, ...props }: ThreeProps) {
  const gpu = useRef<GpuHandle>(null);
  const view = useRef({ width, height, camera, children, time });
  const scene = useRef<Awaited<ReturnType<typeof createThreeRoot>>>(null);
  const [error, fail] = useState<unknown>();
  useLayoutEffect(() => {
    let unmounted = false;
    const initial = view.current;
    createThreeRoot({ ...initial, submit: frame => gpu.current?.submit(frame) }).then(root => {
      if (unmounted) return root.dispose();
      scene.current = root;
      if (viewChanged(initial, view.current)) root.configure(view.current).catch(fail);
      root.render(view.current.children, view.current.time);
    }).catch(fail);
    return () => {
      unmounted = true;
      void scene.current?.dispose();
      scene.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const previous = view.current;
    view.current = { width, height, camera, children, time };
    const root = scene.current;
    if (!root) return;
    const resized = viewChanged(previous, view.current);
    if (resized) root.configure(view.current).catch(fail);
    if (resized || children !== previous.children) root.render(children, time);
    else if (time !== previous.time) root.advance(time);
  }, [width, height, camera, children, time]);
  if (error) throw error;
  function route(name: keyof PointerHandlers) {
    return (event: StageEvent) => {
      scene.current?.dispatch(name, event);
      props[name]?.(event as StageWheelEvent);
    };
  }
  return createElement(Gpu, {
    ...props, ref: gpu, width, height,
    onPointerDown: route("onPointerDown"), onPointerUp: route("onPointerUp"),
    onPointerMove: route("onPointerMove"), onPointerLeave: route("onPointerLeave"),
    onPointerEnter: route("onPointerEnter"), onWheel: route("onWheel"),
  }, surfaces);
}

export function Three({ fallback, ...props }: ThreeProps): ReactNode {
  return useFeature("gpu-v1") ? createElement(Viewport, props) : fallback ?? null;
}
