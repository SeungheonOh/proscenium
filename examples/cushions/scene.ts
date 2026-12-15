import { PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3 } from "three/webgpu";
import { ProsceniumRenderer } from "proscenium/three";
import type { GpuFrame, Pass } from "proscenium/gpu";
import { radius, ready, room, Room, step } from "./physics.js";
import { Water } from "./water.js";
import { clipReflection, waterSurface } from "./surface.js";
import { pillow } from "./pillow.js";
import { pin } from "./pin.js";
import { shadow, studio } from "./studio.js";

const now = () => performance.now() / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export async function createDesk(width: number, height: number, submit: (frame: GpuFrame) => void) {
  await ready;
  const ratio = width / height;
  const scale = Math.min(2, 3840 / width, 2160 / height);
  let pass!: Pass;
  const renderer = new ProsceniumRenderer({
    width: Math.round(scale * width), height: Math.round(scale * height), submit: frame => { pass = frame.passes[0]; },
  });
  await renderer.init();
  const physics = new Room();
  const scene = new Scene();
  const stage = studio(scene);
  const water = new Water(room);
  const surface = waterSurface(water);
  const views = new Map<number, { app: ReturnType<typeof pillow>; cast: ReturnType<typeof shadow> }>();
  const pins = new Map<number, ReturnType<typeof pin>>();
  const camera = new PerspectiveCamera(35, ratio, .1, 160);
  const reflected = new PerspectiveCamera();
  const ray = new Raycaster();
  const target = new Vector3();
  const plane = new Plane();
  let yaw = 0, pitch = 0, distance = 0, goal = 0;
  let previous = 0, accumulator = 0;
  let active = false, simulating = false, paused = false;
  let lighting = 0, night = false;
  let framing: { target: Vector3; front: boolean; pitch?: number; age: number } | undefined;
  type Drag = { x: number; y: number; moved: boolean } &
    ({ kind: "orbit" | "pan" | "grab" | "well" | "stir" } | { kind: "pin"; view: ReturnType<typeof pin> });
  let drag: Drag | undefined;

  function home() {
    paused = false;
    water.reset();
    framing = undefined;
    yaw = -.205;
    pitch = .415;
    distance = Math.max(14.35, 24.75 / ratio);
    target.set(0, 1.35, 0);
    // Frame the taller stacks on reset. Opening another client during a
    // session must leave the user's camera alone.
    for (const body of physics.bodies.values()) {
      const p = body.centerOfMass();
      target.y = Math.max(target.y, p.y / 3);
      distance = Math.max(distance, Math.abs(p.z) + 2 * p.y + 3);
    }
    goal = distance;
    drag = undefined;
  }

  function frameWall() {
    const layout = physics.wall;
    if (!layout) return;
    const span = Math.max(layout.rows * 1.47, layout.columns * 2.3 / ratio);
    goal = 3.65 * span + 2.5 + layout.depth;
    framing = { target: new Vector3(0, layout.centerY, 0), front: true, age: 0 };
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  function wall() {
    if (drag || !views.size) return;
    physics.toggleWall();
    if (physics.wall) frameWall();
    else framing = undefined;
    wake();
  }

  function moving() {
    return simulating || !!framing || distance !== goal || lighting !== Number(night);
  }

  function flood() {
    if (drag) return;
    water.filling = !water.filling;
    if (water.filling) {
      if (!physics.world.gravity.y) physics.toggleGravity();
      if (physics.wall) {
        physics.toggleWall();
        framing = { target: new Vector3(0, 1.3, 0), front: true, pitch: .41, age: 0 };
        goal = Math.max(14.35, 24.75 / ratio, Math.sqrt(views.size) * 6.3);
      }
    }
    wake();
  }

  function rise() {
    return physics.wall ? Math.min(physics.wall.headroom, water.level * .68) : water.level * .86;
  }

  const look = new Vector3();
  function draw(updateBodies: boolean) {
    look.copy(target);
    look.y += rise();
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - pitch, yaw).add(look);
    camera.position.y = Math.max(camera.position.y, water.level + .2);
    camera.lookAt(look);
    stage.light(lighting, water.level);
    for (const { app } of views.values()) {
      app.reflection.visible = lighting > 0 || water.level > 0;
      app.reflection.position.y = 2 * water.level;
    }
    // A camera move on a settled scene changes only the view matrices.
    if (updateBodies) {
      for (const [id, { app, cast }] of views) {
        const p = physics.bodies.get(id)!.particlePositions();
        app.update(p);
        pins.get(id)?.update(p);
        cast.update(p);
      }
      stage.moveBalls(physics.balls);
      // The floor and window shaders share (center XZ, age, wave radius).
      // A negative radius means the pointer is still holding the well.
      const well = physics.well;
      stage.flash.visible = !!well?.wave;
      if (well) {
        stage.field.set(well.x, well.z, well.age, well.wave?.radius ?? -1);
        stage.orbit.value = well.orbit;
      } else stage.field.set(0, 0, 0, 0);
    }
    const preview = drag?.kind === "pin" && drag.moved ? previewPin(drag.view, drag.x, drag.y) : undefined;
    for (const [host, view] of pins) {
      view.mesh.visible = preview !== host;
      view.reflection.position.y = 2 * water.level;
      view.reflection.visible = view.mesh.visible && views.get(host)!.app.reflection.visible;
    }
    // Reflect the actual clients at half resolution. Only the last pass
    // has pick data. A click through the water still reaches the real app.
    if (water.level > 0) {
      const background = scene.background;
      scene.background = null;
      reflected.copy(camera);
      reflected.layers.set(1);
      clipReflection(reflected, water.level);
      renderer.render(scene, reflected);
      const mirror: Pass = { ...pass, clear: [0, 0, 0, 0],
        width: Math.ceil(pass.width / 2), height: Math.ceil(pass.height / 2) };
      camera.layers.set(0);
      scene.background = background;
      renderer.render(scene, camera);
      const waterDraws = surface(camera, lighting, pass.width, pass.height);
      submit({ passes: [mirror, { ...pass, draws: [...pass.draws, ...waterDraws] }] });
    } else {
      camera.layers.enable(1);
      renderer.render(scene, camera);
      submit({ passes: [pass] });
    }
  }

  function wake(physicsChanged = true) {
    if (physicsChanged) paused = false;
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
        water.advance(step, physics.bodies.values(), physics.balls);
        simulating = physics.advance(rise()) || water.active;
        stage.sample(physics.balls);
        accumulator -= step;
      }
    }
    // Ease into longer camera swings from the back of the room.
    if (framing) framing.age += dt;
    const rate = framing?.front ? Math.min(6.5, framing.age * 17) : 16;
    const k = 1 - Math.exp(-rate * dt);
    if (framing) {
      target.lerp(framing.target, k);
      let remaining = target.distanceTo(framing.target);
      if (framing.front) {
        yaw *= 1 - k;
        pitch += ((framing.pitch ?? .09) - pitch) * k;
        remaining += Math.abs(yaw) + Math.abs((framing.pitch ?? .09) - pitch);
      }
      if (remaining < .001) framing = undefined;
    }
    lighting += (Number(night) - lighting) * (1 - Math.exp(-6 * dt));
    if (Math.abs(Number(night) - lighting) < .001) lighting = Number(night);
    distance += (goal - distance) * k;
    if (Math.abs(goal - distance) < .001) distance = goal;
    active = moving();
    draw(updateBodies);
  }

  function sync(ids: readonly number[], reset = false) {
    const previousWall = physics.wall;
    physics.sync(ids, reset);
    if (drag?.kind === "pin" && (reset || !physics.bodies.has(drag.view.source))) {
      drag.view.dispose();
      drag = undefined;
    }
    for (const [host, view] of pins) {
      if (!reset && physics.bodies.has(host) && physics.bodies.has(view.source)) continue;
      view.dispose();
      pins.delete(host);
    }
    if (reset || !distance) home();
    // Make room only when the wall grows. Keep the user's view otherwise.
    const layout = physics.wall;
    if (layout && previousWall && (layout.rows > previousWall.rows ||
      layout.columns > previousWall.columns || layout.depth > previousWall.depth)) frameWall();
    for (const [id, { app, cast }] of views) {
      if (physics.bodies.has(id)) continue;
      scene.remove(app.mesh, app.reflection, cast.floor, cast.slope);
      app.dispose();
      cast.dispose();
      views.delete(id);
    }
    for (const id of ids) {
      if (views.has(id)) continue;
      const app = pillow(id, stage.field), cast = shadow();
      views.set(id, { app, cast });
      scene.add(app.mesh, app.reflection, cast.floor, cast.slope);
    }
    simulating = !paused && !!(water.active || ids.length || physics.balls.length || physics.well);
    active = moving();
    previous = accumulator = 0;
    draw(true);
  }

  function aim(x: number, y: number) {
    ray.setFromCamera(new Vector2(2 * x / width - 1, 1 - 2 * y / height), camera);
    return ray.ray;
  }

  // The compositor reports the client under the pointer. A shell gesture
  // needs the physical host instead, even if the same client appears twice.
  function pinnedHost(source: number) {
    let host, nearest = Infinity;
    for (const [id, view] of pins) {
      if (view.source !== source || !view.mesh.visible) continue;
      const [hit] = ray.intersectObject(view.mesh);
      if (hit && hit.distance < nearest) {
        nearest = hit.distance;
        host = id;
      }
    }
    if (host === undefined) return;
    const [original] = ray.intersectObject(views.get(source)!.app.mesh);
    if (!original || original.distance > nearest) return host;
  }

  function beginPin(id: number, x: number, y: number) {
    const source = views.get(id);
    if (drag || !source) return;
    aim(x, y);
    const host = pinnedHost(id);
    const view = host === undefined ? pin(scene, id, source.app.material) : pins.get(host)!;
    if (host !== undefined) pins.delete(host);
    view.mesh.userData.pick = false;
    view.reflection.visible = false;
    drag = { kind: "pin", view, x, y, moved: false };
  }

  function previewPin(view: ReturnType<typeof pin>, x: number, y: number) {
    camera.updateMatrixWorld();
    aim(x, y);
    let host, nearest;
    for (const [id, { app }] of views) {
      const [hit] = ray.intersectObject(app.mesh);
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = hit;
        host = id;
      }
    }
    view.mesh.visible = true;
    if (host !== undefined && host !== view.source &&
        nearest?.uv && nearest.faceIndex != null) {
      const index = nearest.faceIndex * 3;
      const groups = views.get(host)!.app.mesh.geometry.groups;
      const face = groups.findIndex(g => g.start <= index && index < g.start + g.count);
      if (face >= 0) {
        view.place(face, nearest.uv.x, nearest.uv.y);
        view.update(physics.bodies.get(host)!.particlePositions());
        return host;
      }
    }
    view.carry(ray.ray, camera);
  }

  function resizePin(source: number, delta: number, x: number, y: number) {
    if (drag) return;
    aim(x, y);
    const host = pinnedHost(source);
    if (host === undefined) return;
    const view = pins.get(host)!;
    view.resize(delta);
    view.update(physics.bodies.get(host)!.particlePositions());
    wake(false);
  }

  function grab(id: number, x: number, y: number) {
    if (drag) return;
    aim(x, y);
    id = pinnedHost(id) ?? id;
    const view = views.get(id);
    if (!view) return;
    const [hit] = ray.intersectObject(view.app.mesh);
    if (!hit) return;
    framing = undefined;
    // The initial drag plane passes through the exact surface under the
    // pointer. Scrolling while held pushes that plane into or out of the room.
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), hit.point);
    drag = { kind: "grab", x, y, moved: false };
    physics.grab(id, hit.point, now());
    wake();
  }

  function attract(x: number, y: number) {
    if (drag) return;
    plane.setComponents(0, 1, 0, -water.level);
    const p = aim(x, y).intersectPlane(plane, new Vector3());
    if (!p) return;
    framing = undefined;
    drag = { kind: water.active ? "stir" : "well", x, y, moved: false };
    if (water.active) water.stir(p.x, p.z);
    else physics.attract(p.x, p.z);
    wake();
  }

  function move(x: number, y: number) {
    if (!drag) return;
    if (drag.kind === "grab" || drag.kind === "well" || drag.kind === "stir") {
      const p = aim(x, y).intersectPlane(plane, new Vector3());
      if (!p) return;
      if (drag.kind === "grab") physics.move(p, now());
      else if (drag.kind === "stir") water.stir(p.x, p.z);
      else physics.attract(p.x, p.z);
      drag.x = x;
      drag.y = y;
      return;
    }
    const dx = x - drag.x, dy = y - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.x = x;
    drag.y = y;
    drag.moved = true;
    if (drag.kind === "pin") {
      wake(false);
      return;
    }
    if (drag.kind === "orbit") {
      yaw -= dx * 2.65 / height;
      pitch = clamp(pitch + dy * 1.85 / height, .07, 1.49);
    } else if (physics.wall) {
      const delta = new Vector3(-dx, dy, 0).multiplyScalar(distance * .63 / height);
      target.add(delta.applyQuaternion(camera.quaternion));
      target.x = clamp(target.x, -room.x, room.x);
      target.y = clamp(target.y, 0, room.y);
      target.z = clamp(target.z, -room.z, room.z);
    } else {
      const k = distance * .65 / height;
      target.x = clamp(target.x - k * (dx * Math.cos(yaw) + dy * Math.sin(yaw)), -room.x, room.x);
      target.z = clamp(target.z + k * (dx * Math.sin(yaw) - dy * Math.cos(yaw)), -room.z, room.z);
    }
    wake(false);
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
    kind: "desk" as const,
    tick, sync, grab, move, ball, attract, wall, flood, beginPin, resizePin,
    raise(id: number | null) {
      if (drag || !id) return;
      const p = aim(width / 2, height / 2).at(Math.max(7.2, 12 / ratio), new Vector3());
      physics.raise(id, {
        x: clamp(p.x, 2 - room.x, room.x - 2), z: clamp(p.z, 2 - room.z, room.z - 2),
        y: clamp(p.y, Math.max(3.9, water.level + 2.15), room.y - 2),
        facing: camera.quaternion.clone(),
      });
      wake();
    },
    blast() { if (!drag) { physics.blast(); wake(); } },
    lights() { night = !night; wake(false); },
    shower() { physics.shower(); wake(); },
    pause() {
      // Stop only the simulation clock. The camera and client surfaces can
      // still repaint, and resuming never integrates the time spent paused.
      if (paused) wake();
      else { paused = true; simulating = false; }
    },
    gravity() { water.filling = false; physics.toggleGravity(); wake(); },
    background(x: number, y: number, pan: boolean) {
      if (drag) return;
      framing = undefined;
      drag = { kind: pan ? "pan" : "orbit", x, y, moved: false };
    },
    scroll(delta: number, x: number, y: number) {
      if (drag?.kind === "grab") {
        plane.constant -= clamp(delta * .04, -1, 1);
        move(drag.x, drag.y);
      } else {
        const next = clamp(goal * Math.exp(delta * .009), 4.4, Math.max(30, 30 / ratio));
        if (physics.wall) {
          // Keep the point on the wall underneath the pointer as we dolly.
          const offset = new Vector3((2 * x / width - 1) * ratio, 1 - 2 * y / height, 0);
          offset.multiplyScalar((goal - next) * Math.tan(camera.fov * Math.PI / 360));
          const t = (framing?.target ?? target.clone()).add(offset.applyQuaternion(camera.quaternion));
          t.x = clamp(t.x, -room.x, room.x);
          t.y = clamp(t.y, 0, room.y);
          t.z = clamp(t.z, -room.z, room.z);
          framing = { target: t, front: false, age: 0 };
        }
        goal = next;
        wake(false);
      }
    },
    release() {
      if (drag?.kind === "pin") {
        const { view, x, y, moved } = drag;
        drag = undefined;
        const host = moved ? previewPin(view, x, y) : undefined;
        if (host === undefined) view.dispose();
        else {
          pins.get(host)?.dispose();
          view.mesh.userData.pick = true;
          pins.set(host, view);
        }
        wake(false);
        return;
      }
      if (drag?.kind === "grab" || drag?.kind === "well") physics.release(now());
      if (drag?.kind === "stir") water.release();
      if (drag?.kind === "orbit" && !drag.moved) {
        if (water.active) {
          plane.setComponents(0, 1, 0, -water.level);
          const p = aim(drag.x, drag.y).intersectPlane(plane, new Vector3());
          if (p) { water.stir(p.x, p.z); water.release(); wake(); }
        } else ball(drag.x, drag.y);
      }
      drag = undefined;
    },
    dispose() {
      if (drag?.kind === "pin") drag.view.dispose();
      for (const view of pins.values()) view.dispose();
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
