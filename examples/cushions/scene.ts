import { PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3 } from "three/webgpu";
import { ProsceniumRenderer } from "proscenium/three";
import type { GpuFrame } from "proscenium/gpu";
import { radius, ready, room, Room, step } from "./physics.js";
import { pillow } from "./pillow.js";
import { shadow, studio } from "./studio.js";

const now = () => performance.now() / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export async function createDesk(width: number, height: number, submit: (frame: GpuFrame) => void) {
  await ready;
  const ratio = width / height;
  const scale = Math.min(2, 3840 / width, 2160 / height);
  const renderer = new ProsceniumRenderer({
    width: Math.round(scale * width), height: Math.round(scale * height), submit,
  });
  await renderer.init();
  const physics = new Room();
  const scene = new Scene();
  const stage = studio(scene);
  const views = new Map<number, { app: ReturnType<typeof pillow>; cast: ReturnType<typeof shadow> }>();
  const camera = new PerspectiveCamera(35, ratio, .1, 160);
  const ray = new Raycaster();
  const target = new Vector3();
  const plane = new Plane();
  let yaw = 0, pitch = 0, distance = 0, goal = 0;
  let previous = 0, accumulator = 0;
  let active = false, simulating = false;
  type Drag = { kind: "orbit" | "pan" | "grab"; x: number; y: number; moved: boolean };
  let drag: Drag | undefined;

  function home() {
    yaw = -.205;
    pitch = .415;
    distance = goal = Math.max(14.35, 24.75 / ratio);
    target.set(0, 1.35, 0);
    drag = undefined;
  }
  home();

  function draw(updateBodies: boolean) {
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - pitch, yaw).add(target);
    camera.lookAt(target);
    // A camera move on a settled scene changes only the view matrices.
    if (updateBodies) {
      for (const [id, { app, cast }] of views) {
        const p = physics.bodies.get(id)!.particlePositions();
        app.update(p);
        cast.update(p);
      }
      stage.moveBalls(physics.balls.map(ball => ball.translation()));
    }
    renderer.render(scene, camera);
  }

  function wake(physicsChanged = true) {
    simulating ||= physicsChanged;
    if (active) return;
    previous = 0;
    active = true;
    draw(physicsChanged);
  }

  function tick(time: number) {
    if (!active) return;
    const dt = previous ? clamp(time - previous, 0, .065) : step;
    previous = time;
    const updateBodies = simulating;
    if (simulating) {
      accumulator += dt;
      while (accumulator >= step) {
        simulating = physics.advance();
        accumulator -= step;
      }
    }
    distance += (goal - distance) * (1 - Math.exp(-16 * dt));
    if (Math.abs(goal - distance) < .001) distance = goal;
    active = simulating || distance !== goal;
    draw(updateBodies);
  }

  function sync(ids: readonly number[], reset = false) {
    if (reset) home();
    physics.sync(ids, reset);
    for (const [id, { app, cast }] of views) {
      if (physics.bodies.has(id)) continue;
      scene.remove(app.mesh, cast.floor, cast.slope);
      app.dispose();
      cast.dispose();
      views.delete(id);
    }
    for (const id of ids) {
      if (views.has(id)) continue;
      const app = pillow(id), cast = shadow();
      views.set(id, { app, cast });
      scene.add(app.mesh, cast.floor, cast.slope);
    }
    simulating = !!(ids.length || physics.balls.length);
    active = simulating;
    previous = accumulator = 0;
    draw(true);
  }

  function aim(x: number, y: number) {
    ray.setFromCamera(new Vector2(2 * x / width - 1, 1 - 2 * y / height), camera);
    return ray.ray;
  }

  function grab(id: number, x: number, y: number) {
    const view = views.get(id);
    if (!view) return;
    aim(x, y);
    const [hit] = ray.intersectObject(view.app.mesh);
    if (!hit) return;
    // The initial drag plane passes through the exact surface under the
    // pointer. Scrolling while held pushes that plane into or out of the room.
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), hit.point);
    drag = { kind: "grab", x, y, moved: false };
    physics.grab(id, hit.point, now());
    wake();
  }

  function move(x: number, y: number) {
    if (!drag) return;
    const dx = x - drag.x, dy = y - drag.y;
    if (drag.kind !== "grab" && !drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.x = x;
    drag.y = y;
    drag.moved = true;
    if (drag.kind === "grab") {
      const p = aim(x, y).intersectPlane(plane, new Vector3());
      if (p) physics.move(p, now());
    } else if (drag.kind === "orbit") {
      yaw -= dx * 2.65 / height;
      pitch = clamp(pitch + dy * 1.85 / height, .07, 1.49);
    } else {
      const k = distance * .65 / height;
      target.x = clamp(target.x - k * (dx * Math.cos(yaw) + dy * Math.sin(yaw)), -room.x, room.x);
      target.z = clamp(target.z + k * (dx * Math.sin(yaw) - dy * Math.cos(yaw)), -room.z, room.z);
    }
    wake(drag.kind === "grab");
  }

  function ball(x: number, y: number) {
    const { origin, direction } = aim(x, y);
    // The camera can orbit outside the room. Start the sphere inside the
    // nearest wall, on the pointer ray, clear of the camera near plane.
    let near = 2.3, far = Infinity;
    for (const k of ["x", "y", "z"] as const) {
      const lo = k === "y" ? radius : radius - room[k], hi = room[k] - radius;
      if (Math.abs(direction[k]) < 1e-6) {
        if (origin[k] < lo || origin[k] > hi) return;
        continue;
      }
      const a = (lo - origin[k]) / direction[k], b = (hi - origin[k]) / direction[k];
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    if (near >= far) return;
    const speed = 20;
    const velocity = direction.clone().multiplyScalar(speed);
    velocity.y -= physics.world.gravity.y * Math.max(0, distance - near) / (2 * speed);
    physics.throwBall(ray.ray.at(near, new Vector3()), velocity);
    wake();
  }

  return {
    tick, sync, grab, move, ball,
    gravity() { physics.toggleGravity(); wake(); },
    background(x: number, y: number, pan: boolean) {
      drag = { kind: pan ? "pan" : "orbit", x, y, moved: false };
    },
    scroll(delta: number) {
      if (drag?.kind === "grab") {
        plane.constant -= clamp(delta * .04, -1, 1);
        move(drag.x, drag.y);
      } else {
        goal = clamp(goal * Math.exp(delta * .009), 4.4, Math.max(30, 30 / ratio));
        wake(false);
      }
    },
    release() {
      if (drag?.kind === "grab") physics.release(now());
      if (drag?.kind === "orbit" && !drag.moved) ball(drag.x, drag.y);
      drag = undefined;
    },
    dispose() {
      for (const { app, cast } of views.values()) {
        app.dispose();
        cast.dispose();
      }
      stage.dispose();
      physics.world.free();
      return renderer.dispose();
    },
  };
}
