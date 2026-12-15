import { Euler, PerspectiveCamera, Plane, Quaternion, Raycaster, Scene, Vector2, Vector3, Vector4 } from "three/webgpu";
import { ProsceniumRenderer } from "proscenium/three";
import type { GpuFrame } from "proscenium/gpu";
import { listenEyes, listenMotion } from "./bridge.js";
import { Alignment, lensFile, readLens, saveLens, type Guide } from "./calibration.js";
import { chamber } from "./chamber.js";
import { Motion, aperture, simulatedSample } from "./motion.js";
import { ready, room, Room, step } from "./physics.js";
import { pillow } from "./pillow.js";
import { shadow } from "./studio.js";
import { toys } from "./toys.js";

const now = () => Number(process.hrtime.bigint()) / 1e9;

export async function createRoom(width: number, height: number, submit: (frame: GpuFrame) => void,
  physicalWidth = 0, physicalHeight = 0, outputScale = 1, notice?: (guide?: Guide) => void) {
  await ready;
  // Render at panel resolution. Preserve supersampling on smaller outputs.
  const scale = Math.min(3840 / width, 2160 / height,
    Math.max(outputScale, Math.min(2, 1920 / width, 1200 / height)));
  const renderer = new ProsceniumRenderer({
    width: Math.round(scale * width), height: Math.round(scale * height), submit,
  });
  await renderer.init();
  const camera = new PerspectiveCamera(40, width / height, .1, 100);
  const opening = Math.max(2*room.x, room.y * camera.aspect);
  const ceiling = opening / camera.aspect;
  const scene = new Scene(), box = chamber(ceiling);
  scene.add(box.mesh, box.shelf);
  scene.background = box.background;
  const physics = new Room("window", ceiling);
  const panelWidth = physicalWidth || 290;
  const panelHeight = physicalHeight || panelWidth / camera.aspect;
  const motion = new Motion(panelWidth, panelHeight, opening, 2*room.z);
  const field = new Vector4(0,0,0,0);
  const clients = new Map<number, { app: ReturnType<typeof pillow>; shade: ReturnType<typeof shadow> }>();
  const props: (ReturnType<typeof toys>[number] & { shade: ReturnType<typeof shadow> })[] = [];
  const ray = new Raycaster(), plane = new Plane(), at = new Vector3();
  type Drag = { x: number; y: number } & ({ kind: "tilt" | "look" | "grab" }
    | { kind: "turn"; start: Quaternion; facing: Quaternion; topAngle: number });
  let drag: Drag | undefined;
  let previous = 0, accumulator = 0;
  let paused = false, simulating = false, active = false;
  let preview: number | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let lost: ReturnType<typeof setTimeout> | undefined;
  let guideTimer: ReturnType<typeof setInterval> | undefined;
  let readout: ReturnType<typeof setInterval> | undefined;
  let hide: ReturnType<typeof setTimeout> | undefined;
  const file = lensFile(panelWidth,panelHeight);
  const saved = process.env.ROOM_CAMERA && process.env.ROOM_SERIAL ? readLens(file) : undefined;
  if (saved) motion.setLens(saved);
  const alignment = new Alignment(panelHeight/10 + .8, saved, (lens, mode) => {
    const refinement = mode === "refine";
    motion.setLens(lens, refinement);
    if (!refinement) sensor.invertViewPitch = false;
    wake(false);
    let message = mode === "projection" ? "FOV saved" : "Calibration saved";
    try { saveLens(file,lens); }
    catch { message = "Calibrated for this session"; }
    if (!refinement) {
      console.info("Room calibration:", message);
      showProjection(message);
    }
  });
  const sensor = {
    orientationOnly: !!process.env.ROOM_CAMERA,
    invertGravityDepth: process.env.ROOM_INVERT_GRAVITY_DEPTH === "1",
    invertViewPitch: !saved && process.env.ROOM_INVERT_VIEW_PITCH === "1",
    observe: alignment.sample.bind(alignment),
  };

  function show(guide?: Guide) {
    clearTimeout(hide);
    clearInterval(readout);
    notice?.(guide);
    if (guide && guide.progress === undefined) hide = setTimeout(() => show(), 3400);
  }

  function showProjection(title: string) {
    function measure() {
      const { fov, depth } = motion.projection(ceiling);
      return {title, detail: fov.toFixed(1) + "° vertical FOV   ·   " + Math.round(depth) + " cm deep"};
    }
    let last = measure();
    show(last);
    readout = setInterval(() => {
      const next = measure();
      if (next.detail !== last.detail) notice?.(next);
      last = next;
    }, 150);
  }

  function cancelGuide() {
    clearInterval(guideTimer);
    if (alignment.guiding) show();
    alignment.cancel();
  }

  function calibrate() {
    const cancel = alignment.guiding;
    cancelGuide();
    if (cancel) return wake(false);
    if (!stopEyes || preview !== undefined)
      return show({title:"Calibration unavailable",detail:"Enable the webcam and stop simulated motion."});
    alignment.start(now());
    function update() {
      const guide = alignment.guide(now());
      if (guide) show(guide);
      if (!alignment.guiding) {
        if (guide) console.info("Room calibration:", guide.detail);
        clearInterval(guideTimer);
        wake(false);
      }
    }
    update();
    guideTimer = setInterval(update,100);
  }

  function view() {
    const distance = motion.projectionDistance;
    const [x, y] = motion.pose;
    camera.position.set(x, ceiling / 2 + y, room.z + distance);
    camera.far = distance + 2 * room.z + 2;
    const frustum = aperture(opening, ceiling, x, y, distance, camera.near);
    camera.projectionMatrix.makePerspective(frustum.left, frustum.right, frustum.top, frustum.bottom,
      camera.near, camera.far);
    // Three's CPU ray and the compositor's GPU pick packet must see the
    // same frustum, including the shift away from the optical axis.
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  }

  function draw(deformed: boolean) {
    if (deformed) {
      for (const [id, { app, shade }] of clients) {
        const p = physics.bodies.get(id)!.particlePositions();
        app.update(p);
        shade.update(p);
      }
      for (const prop of props) {
        prop.update();
        if (prop.relief) {
          prop.mesh.geometry.computeBoundingBox();
          prop.shade.bounds(prop.mesh.geometry.boundingBox!);
        } else {
          const p = prop.body.centerOfMass();
          prop.shade.ballAt(at.copy(p), Math.min(1.4, Math.cbrt(prop.body.restVolume() * .24)));
        }
      }
    }
    renderer.render(scene, camera);
  }

  function wake(bodies = true) {
    if (bodies) { simulating = true; paused = false; }
    if (active) return;
    previous = 0;
    active = true;
    draw(bodies);
  }

  function center() {
    cancelGuide();
    clearTimeout(timeout);
    timeout = undefined;
    preview = undefined;
    motion.center();
    wake(false);
  }

  const stop = listenMotion((packet, time = now()) => {
    if (preview !== undefined || !motion.sample(packet, time, sensor)) return;
    if (motion.moving) wake(false);
    // A stationary, tilted room can already be asleep on disconnect.
    if (timeout) timeout.refresh();
    else timeout = setTimeout(() => {
      timeout = undefined;
      if (!lost) motion.untrack();
      motion.resetSensor();
      if (motion.moving) wake(false);
    }, 550);
  });

  function loseEyes() {
    lost = undefined;
    // A large lid movement can push the viewer out of the camera's field.
    // Continue from the last measured eye with gyro-only updates until
    // the viewer returns. Dropping to a nominal pose here reverses the tilt.
    if (stopEyes && timeout) return;
    motion.untrack();
    if (motion.moving) wake(false);
  }

  function eyes(frame: unknown, captured: number, lens?: number) {
    if (preview !== undefined || now() - captured > .28 || !motion.track(frame, captured, lens)) return;
    if (lens !== undefined) alignment.camera(captured,frame);
    if (motion.moving) wake(false);
    // Keep the last position across missed detections and blinks.
    if (lost) lost.refresh();
    else lost = setTimeout(loseEyes, 280);
  }
  let stopEyes = listenEyes(eyes);

  function tick(time: number) {
    if (!active) return;
    const dt = previous ? Math.max(0, Math.min(time - previous, .065)) : step;
    previous = time;
    const beforeX = motion.pose[0], beforeY = motion.pose[1], beforeZ = motion.projectionDistance;
    if (preview !== undefined) {
      preview += dt;
      if (preview >= 9.8) center();
      else motion.sample(simulatedSample(preview), preview);
    }
    // The compositor timestamps the frame on the sensor's monotonic clock.
    // Callback delivery jitter should not move the eye.
    motion.advance(dt, preview ?? time);
    if (beforeX !== motion.pose[0] || beforeY !== motion.pose[1] || beforeZ !== motion.projectionDistance) {
      view();
      // The finger may hold still while the device moves around it.
      if (drag?.kind === "grab") move(drag.x, drag.y);
    }
    const [, , gx, gy, gz] = motion.pose;
    // A calibration sweep should never toss the user's open applications.
    // Keep tracking and projection live, and preserve an existing pause.
    if (!alignment.guiding && !paused && physics.tilt(gx,gy,gz)) simulating = true;
    let deformed = false;
    if (simulating && !alignment.guiding) {
      // A missed refresh shouldn't permanently double the solver workload.
      // Combine adjacent ticks up to 1/60 s and bound recovery after a stall.
      accumulator = Math.min(accumulator + dt, 4 * step);
      while (simulating && accumulator >= .5 * step) {
        const stride = accumulator >= 1.5 * step ? 2 : 1;
        simulating = physics.advance(0, stride);
        accumulator -= stride * step;
        deformed = true;
      }
    }
    active = simulating || motion.moving || preview !== undefined;
    draw(deformed);
  }

  function sync(ids: readonly number[], reset = false) {
    if (reset || !props.length) {
      cancelGuide();
      drag = undefined;
      paused = false;
      preview = undefined;
      motion.center();
      for (const prop of props) {
        scene.remove(prop.mesh, prop.shade.floor, prop.shade.slope);
        prop.shade.dispose();
        prop.dispose();
      }
      props.length = 0;
      for (const prop of toys(physics)) {
        const shade = shadow(!prop.relief, true);
        scene.add(prop.mesh, shade.floor, shade.slope);
        props.push({ ...prop, shade });
      }
    }
    physics.sync(ids, reset);
    for (const [id, { app, shade }] of clients) {
      if (physics.bodies.has(id)) continue;
      scene.remove(app.mesh, shade.floor, shade.slope);
      app.dispose();
      shade.dispose();
      clients.delete(id);
    }
    for (const id of ids) {
      if (clients.has(id)) continue;
      const app = pillow(id, field), shade = shadow(false, true);
      clients.set(id, { app, shade });
      scene.add(app.mesh, shade.floor, shade.slope);
    }
    view();
    simulating = !paused;
    active = simulating || motion.moving || preview !== undefined;
    previous = accumulator = 0;
    draw(true);
  }

  function aim(x: number, y: number) {
    ray.setFromCamera(new Vector2(2*x/width - 1, 1 - 2*y/height), camera);
  }

  function manual(kind: "tilt" | "look", x: number, y: number) {
    if (drag) return;
    if (preview !== undefined) center();
    motion.tilt(0, 0);
    drag = { kind, x, y };
  }

  function grab(id: number | undefined, x: number, y: number, turn = false) {
    if (drag) return;
    aim(x,y);
    const app = id === undefined ? undefined : clients.get(id)?.app;
    const [hit] = app ? ray.intersectObject(app.mesh) : ray.intersectObjects(props.map(p => p.mesh),false);
    let prop = app ? undefined : props.find(p => p.mesh === hit?.object);
    let point = hit?.point;
    // Only catch the opening over empty space. An object visible through
    // the frame must still receive the click.
    if (!point && id === undefined) {
      for (const p of props) {
        const through = p.frame?.(ray.ray);
        if (through) { point = through; prop = p; break; }
      }
    }
    if (!point || (!app && (ray.intersectObject(box.shelf)[0]?.distance ?? Infinity) < ray.ray.origin.distanceTo(point))) {
      if (id === undefined) manual(turn ? "look" : "tilt", x, y);
      return;
    }
    if (turn && prop) {
      // Lift just enough to roll the object. Let ordinary contacts keep it
      // clear of the other toys and windows as the hand turns it.
      const center = prop.body.centerOfMass();
      const radius = prop.mesh.geometry.boundingSphere?.radius ?? 2;
      const slot = new Vector3(center.x, center.y + radius, Math.max(0,center.z + 1.5));
      // Allow a full turn near the glass or a side wall.
      slot.x = Math.min(room.x-radius, Math.max(-room.x+radius,slot.x));
      slot.y = Math.min(ceiling-radius, slot.y);
      slot.z = Math.min(room.z-radius, Math.max(-room.z+radius,slot.z));
      const direction = camera.position.clone().sub(slot).normalize();
      const start = new Quaternion().setFromUnitVectors(new Vector3(0,0,1), direction);
      const facing = start.clone();
      physics.turn(prop.body, { x:slot.x, y:slot.y, z:slot.z, facing });
      drag = { kind:"turn", x, y, start, facing, topAngle:prop.topAngle };
      wake();
      return;
    }
    const body = id ?? prop?.body;
    if (body === undefined) return;
    plane.setComponents(0, 0, 1, -point.z);
    physics.grab(body, point, now(), prop?.frame ? "frame" : prop?.gripSpan);
    drag = { kind: "grab", x, y };
    wake();
  }

  function move(x: number, y: number) {
    if (!drag) return;
    if (drag.kind === "look") {
      motion.look((x-drag.x)*2.3/width, (y-drag.y)*2.3/height);
      wake(false);
    } else if (drag.kind === "tilt") {
      motion.tilt((x-drag.x)*2.3/width, (y-drag.y)*2.3/height);
      wake(false);
    } else if (drag.kind === "turn") {
      const quarter = Math.PI / 2, scale = quarter / (.2 * height);
      const pitch = Math.max(-quarter, Math.min(quarter, (drag.y-y)*scale));
      const yaw = (x-drag.x)*scale + drag.topAngle*Math.abs(pitch)/quarter;
      drag.facing.setFromEuler(new Euler(pitch, yaw, 0)).premultiply(drag.start);
      wake();
    } else {
      drag.x = x;
      drag.y = y;
      aim(x,y);
      if (ray.ray.intersectPlane(plane, at)) physics.move(at, now());
    }
  }

  return {
    kind: "room" as const,
    sync, tick, grab, move, calibrate,
    forgetLens() {
      cancelGuide();
      try { saveLens(file); }
      catch { return show({ title:"Could not remove calibration", detail:"Check the state directory permissions." }); }
      alignment.lens = undefined;
      sensor.invertViewPitch = process.env.ROOM_INVERT_VIEW_PITCH === "1";
      motion.setLens(undefined);
      wake(false);
      showProjection("Calibration cleared");
    },
    center() {
      clearTimeout(lost);
      lost = undefined;
      motion.untrack(true);
      center();
    },
    flipViewPitch() {
      sensor.invertViewPitch = !sensor.invertViewPitch;
    },
    flipGravityDepth() {
      sensor.invertGravityDepth = !sensor.invertGravityDepth;
    },
    adjustParallax(direction: -1 | 0 | 1) {
      motion.adjustParallax(direction);
      if (motion.moving) wake(false);
      if (!alignment.guiding) showProjection("Projection");
    },
    toggleCamera() {
      cancelGuide();
      if (stopEyes) {
        stopEyes();
        stopEyes = undefined;
        clearTimeout(lost);
        loseEyes();
      } else {
        motion.untrack();
        stopEyes = listenEyes(eyes);
      }
    },
    simulate() {
      if (drag && drag.kind !== "grab") return;
      const playing = preview !== undefined;
      center();
      if (!playing) {
        motion.untrack();
        preview = 0;
      }
    },
    background(x: number, y: number, look = false) {
      grab(undefined, x, y, look);
    },
    scroll(delta: number) {
      if (drag?.kind !== "grab") return;
      plane.constant = Math.max(-room.z, Math.min(room.z, plane.constant - delta*.04));
      move(drag.x, drag.y);
    },
    release() {
      if (drag?.kind === "grab" || drag?.kind === "turn") physics.release(now());
      else if (drag) {
        motion.releaseManual();
        wake(false);
      }
      drag = undefined;
    },
    pause() {
      if (paused) wake();
      else { paused = true; simulating = false; }
    },
    wall() {
      if (drag) return;
      physics.toggleWall();
      wake();
    },
    raise(id: number | null) {
      if (drag || !id) return;
      physics.raise(id, { x: 0, y: ceiling/2, z: room.z-1.13, facing: camera.quaternion.clone() });
      wake();
    },
    dispose() {
      clearInterval(guideTimer);
      clearInterval(readout);
      clearTimeout(hide);
      stop();
      stopEyes?.();
      clearTimeout(lost);
      clearTimeout(timeout);
      for (const { app, shade } of clients.values()) {
        app.dispose();
        shade.dispose();
      }
      for (const prop of props) {
        prop.shade.dispose();
        prop.dispose();
      }
      box.shelf.geometry.dispose();
      box.shelf.material.dispose();
      box.mesh.geometry.dispose();
      box.mesh.material.dispose();
      physics.world.free();
      return renderer.dispose();
    },
  };
}
