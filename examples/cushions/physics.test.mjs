import assert from "node:assert/strict";
import test from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { ballLimit, depth, ready, Room, room, size, step } from "./physics.ts";

await ready;

test("a full room spawns and resets without overlapping windows", t => {
  const world = new Room();
  t.after(() => world.world.free());
  const ids = Array.from({ length: 64 }, (_, i) => i + 1);
  for (const reset of [false, true]) {
    world.sync(ids, reset);
    const bounds = [];
    for (const body of world.bodies.values()) {
      const p = body.particlePositions();
      const box = [0, 1, 2].map(axis => {
        const values = p.filter((_, i) => i % 3 === axis);
        return [Math.min(...values), Math.max(...values)];
      });
      assert.ok(box[1][0] > 0 && box[1][1] < room.y);
      for (const other of bounds)
        assert.ok(box.some(([lo, hi], k) => lo > other[k][1] + .1 || hi < other[k][0] - .1));
      bounds.push(box);
    }
    assert.equal(bounds.length, ids.length);
  }
});

function settled(t, ids) {
  const world = new Room();
  t.after(() => world.world.free());
  world.sync(ids);
  for (let i = 0; i < 900; i++) if (!world.advance()) return world;
  assert.fail("The resting room kept requesting frames");
}

test("a window corner follows a smooth drag without alternating impulses at 60 or 120 Hz", t => {
  for (const stride of [1, 2]) {
    const scene = new Room("window", 12.5);
    t.after(() => scene.world.free());
    scene.sync([1]);
    const body = scene.bodies.get(1);
    // Suspend the window clear of contacts. Use an actual corner particle
    // so the test measures the grip, even when the whole window swings.
    scene.tilt(0,0,0);
    const corner = body.particlePositions().reduce((best, x, i, p) =>
      i % 3 === 0 && x + p[i+1] + p[i+2] > p[best] + p[best+1] + p[best+2] ? i : best, 0) / 3;
    const hit = body.particlePosition(corner);
    scene.grab(1, hit, 0);
    let previous = hit.x, worst = 0;
    for (let i = stride; i <= 240; i += stride) {
      const time = i * step;
      scene.move({ ...hit, x: hit.x - Math.min(time, 1) * 4 }, time);
      scene.advance(0, stride);
      const x = body.particlePosition(corner).x;
      if (time > .4 && time < 1) worst = Math.max(worst, (x - previous) / (step * stride));
      if (time > 1.8) assert.ok(Math.abs(x - previous) < .01, "grip shakes at rest");
      previous = x;
    }
    assert.ok(worst < .1, "grip reversed while dragging left");
    assert.ok(Math.abs(previous - (hit.x - 4)) < .3);
  }
});

test("a frame grabbed off center brakes at the pointer and drops when released", t => {
  for (const stride of [1, 2]) {
    const scene = new Room("window", 12.5);
    t.after(() => scene.world.free());
    // Just the corners, with no particle at the middle of the right rail.
    const body = scene.world.createSoftBody(RAPIER.SoftBodyDesc.cuboid(
      { x: -7, y: 2, z: 3 }, { x: 1.47, y: 1.47, z: .41 }, 1, 1, 1)
      .setMass(.14).setShapeMatching(true));
    scene.toys.add(body);
    const hit = { x: -7 + 1.47, y: 2, z: 3.41 };
    scene.grab(body, hit, 0, "frame");
    for (let i = stride; i <= 120; i += stride) {
      const u = Math.min(1, i / 30);
      scene.move({ ...hit, x: hit.x + 7 * u, y: hit.y + 5 * u }, i * step);
      scene.advance(0, stride);
      const p = body.centerOfMass();
      assert.ok(p.x < .08 && p.y < 7.08, "overshot a quick drag");
      if (i >= 72) {
        assert.ok(Math.abs(p.x) < .04 && Math.abs(p.y - 7) < .04);
        assert.ok(Math.abs(body.rootBody().rotation().w) > .999, "frame spun under the pointer");
      }
    }
    scene.release(1);
    for (let i = 0; i < 60; i += stride) scene.advance(0, stride);
    assert.ok(body.centerOfMass().y < 6);
  }
});

test("a throw squashes the window, moves its neighbor in depth, then recovers", t => {
  const scene = settled(t, [1, 2, 3]);
  const a = scene.bodies.get(1), b = scene.bodies.get(3);
  const center = a.centerOfMass(), neighbor = b.centerOfMass();
  const hit = { x: center.x + .63, y: center.y + .13, z: center.z + size * depth / 2 };
  scene.grab(1, hit, 0);
  for (let i = 1; i <= 36; i++) {
    const u = i / 36;
    scene.move({ x: hit.x + 3.2 * u, y: hit.y + 1.2 * Math.sin(Math.PI * u), z: hit.z - 1.8 * u }, i * step);
    assert.ok(scene.advance());
  }
  scene.release(36 * step);
  assert.ok(a.rootBody().linvel().x > 4);
  let smallest = 1, travel = 0;
  for (let i = 0; i < 300; i++) {
    scene.advance();
    smallest = Math.min(smallest, a.volume() / a.restVolume());
    travel = Math.max(travel, neighbor.z - b.centerOfMass().z);
    for (const body of [a, b]) {
      const p = body.centerOfMass();
      assert.ok(Math.abs(p.x) < room.x && p.y > 0 && p.y < room.y && Math.abs(p.z) < room.z);
    }
  }
  assert.ok(smallest > .5 && smallest < .94);
  assert.ok(travel > .45);
  assert.ok(Math.abs(a.volume() / a.restVolume() - 1) < .06);
});

test("a ball dents the face and turns the window over on the ramp", t => {
  const scene = settled(t, [1, 2, 3]);
  const box = scene.bodies.get(1);
  const start = box.centerOfMass(), middle = (box.numParticles() - 1) / 2;
  scene.throwBall({ x: .8, y: 2, z: 6.9 }, { x: 0, y: -1, z: -23 });
  let thickness = Infinity;
  for (let i = 0; i < 360; i++) {
    scene.advance();
    const a = box.particlePosition(middle + 1), b = box.particlePosition(middle - 1);
    thickness = Math.min(thickness, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
  }
  assert.ok(thickness < size * depth * .8);
  assert.ok(box.centerOfMass().z < start.z - 1.5);
  assert.ok(Math.abs(box.rootBody().rotation().x) > .35);
  const ball = scene.balls[0];
  scene.sync([1, 2, 3], true);
  assert.equal(ball.isValid(), false);
  assert.equal(scene.balls.length, 0);
});

test("a settled volume wakes in zero gravity and drops when gravity returns", t => {
  const scene = settled(t, [1, 2, 3]);
  const body = scene.bodies.get(1), y = body.centerOfMass().y;
  scene.toggleGravity();
  for (let i = 0; i < 100; i++) assert.ok(scene.advance());
  assert.ok(body.centerOfMass().y > y + 1);
  scene.toggleGravity();
  for (let i = 0; i < 500; i++) scene.advance();
  assert.ok(body.centerOfMass().y < y + .45);
});

test("a window compressed against the back of the ramp can still join the wall", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  scene.sync([1]);
  const box = scene.bodies.get(1);
  const c = box.centerOfMass(), p = box.particlePositions();
  // Start in the narrow space behind the incline, aimed at its lower edge.
  for (let i = 0; i < p.length; i += 3) {
    box.setParticlePosition(i / 3, {
      x: p[i] - c.x, y: .77 + .54 * (p[i + 1] - c.y), z: -7.1 + .76 * (p[i + 2] - c.z),
    });
  }
  box.applyImpulse({ x: 0, y: 0, z: 8 }, true);
  for (let i = 0; i < 64; i++) scene.advance();
  assert.ok(box.centerOfMass().z < -7);
  scene.toggleWall();
  for (let i = 0; i < 400; i++) if (!scene.advance()) break;
  const slot = scene.wall.slots.get(box), center = box.centerOfMass();
  assert.ok(Math.hypot(center.x - slot.x, center.y - slot.y, center.z - slot.z) < .12);
});

test("the well lifts sleeping windows into orbit and keeps moving after unmap", t => {
  const scene = settled(t, [1]);
  const box = scene.bodies.get(1);
  scene.attract(0, 0);
  for (let i = 0; i < 120; i++) assert.ok(scene.advance());
  const p = box.centerOfMass(), v = box.rootBody().linvel();
  assert.ok(p.y > 2 && p.x < -1);
  assert.ok(p.x * v.z - p.z * v.x > 8);
  scene.sync([]);
  scene.attract(1, -3);
  assert.ok(scene.advance());
  assert.equal(scene.well.x, 1);
  scene.release();
  for (let i = 0; i < 120; i++) scene.advance();
  assert.equal(scene.well, undefined);
  assert.equal(scene.advance(), false);
});

test("a pulse reaches the near window before the far ball, then clears on reset", t => {
  const scene = settled(t, [1]);
  const box = scene.bodies.get(1);
  scene.throwBall({ x: 6, y: 1, z: 0 }, { x: 0, y: 0, z: 0 });
  const ball = scene.balls[0];
  scene.attract(0, 0);
  scene.release();
  for (let i = 0; i < 5; i++) scene.advance();
  assert.ok(Math.abs(box.rootBody().linvel().z) < .1);
  for (let i = 0; i < 14; i++) scene.advance();
  assert.ok(box.rootBody().linvel().z > 2);
  assert.ok(Math.abs(ball.linvel().x) < .1);
  for (let i = 0; i < 30; i++) scene.advance();
  assert.ok(ball.linvel().x > 3 && ball.linvel().x < 10);
  scene.sync([1], true);
  assert.equal(scene.well, undefined);
  assert.equal(ball.isValid(), false);
});

test("unmapping a grabbed app drops the grip without resetting other windows", t => {
  const scene = settled(t, [1]);
  const a = scene.bodies.get(1);
  scene.sync([1, 2]);
  assert.equal(scene.bodies.get(1), a);
  const b = scene.bodies.get(2);
  scene.grab(1, a.particlePosition(0), 0);
  scene.sync([2]);
  scene.move({ x: 4, y: 6, z: 0 }, step);
  scene.release(step);
  assert.ok(scene.advance());
  assert.equal(a.isValid(), false);
  assert.equal(scene.bodies.get(2), b);
  scene.sync([]);
  assert.equal(scene.advance(), false);
});

test("the wall rights tumbling apps, clears the ramp and lets the room sleep", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  scene.sync(ids);
  for (let i = 0; i < 370; i++) scene.advance();
  scene.attract(.1, 1);
  for (let i = 0; i < 303; i++) scene.advance();
  // Check the gap across the angle wrap as well as the interior gaps.
  const angles = [...scene.bodies.values()].map(body => {
    const p = body.centerOfMass();
    return Math.atan2(p.z - 1, p.x - .1);
  }).sort((a, b) => a - b);
  angles.push(angles[0] + 2 * Math.PI);
  for (let i = 1; i < angles.length; i++) assert.ok(angles[i] - angles[i - 1] < 1.25);
  scene.release();
  for (let i = 0; i < 126; i++) scene.advance();
  scene.toggleWall();
  assert.equal(scene.wall.columns, 3);
  assert.equal(scene.wall.rows, 3);
  let moving = true;
  for (let i = 0; i < 600 && moving; i++) moving = scene.advance();
  assert.equal(moving, false);
  for (const body of scene.bodies.values()) {
    const p = body.centerOfMass(), q = body.rootBody().rotation();
    const { x, y, z, yaw } = scene.wall.slots.get(body);
    assert.ok(Math.hypot(x - p.x, y - p.y, z - p.z) < .12);
    assert.ok(Math.abs(q.y * Math.sin(yaw / 2) + q.w * Math.cos(yaw / 2)) > .995);
    assert.ok(Math.abs(1 - body.volume() / body.restVolume()) < .04);
  }
});

test("a wall drag trades places with its neighbor and a short flick trades back", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  scene.sync([1, 2, 3, 4]);
  scene.toggleWall();
  const slots = scene.wall.slots;
  const [[left, a], [right, b]] = [...slots].filter(([, p]) => p.y < 2).sort((a, b) => a[1].x - b[1].x);
  const [id] = [...scene.bodies].find(([, body]) => body === left);
  function settle() {
    for (let i = 0; i < 600; i++) if (!scene.advance()) break;
    for (const [body, slot] of slots) {
      const p = body.centerOfMass();
      assert.ok(Math.hypot(p.x - slot.x, p.y - slot.y, p.z - slot.z) < .12);
    }
  }
  function pull(dx, frames, pause, dy = 0) {
    const p = left.centerOfMass();
    const hit = { x: p.x + .36, y: p.y, z: p.z + size * depth / 2 };
    scene.grab(id, hit, 0);
    for (let i = 1; i <= frames; i++) {
      scene.move({ ...hit, x: hit.x + dx * i / frames, y: hit.y + dy * i / frames }, i * step);
      scene.advance();
    }
    scene.release(frames * step + pause);
  }
  settle();
  pull(1.65, 36, .16);
  assert.equal(slots.get(left), a);
  settle();
  pull(b.x - a.x, 65, .15);
  assert.equal(slots.get(right), a);
  assert.equal(slots.get(left), b);
  settle();
  pull(-2.1, 12, 0);
  assert.equal(slots.get(left), a);
  assert.equal(slots.get(right), b);
  settle();
  const [above, top] = [...slots].find(([, p]) => p.x === a.x && p.y > a.y);
  pull(0, 60, .14, top.y - a.y);
  assert.equal(slots.get(left), top);
  assert.equal(slots.get(above), a);
  settle();
});

test("adding and removing clients reflows the wall without stale constraints", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  scene.toggleWall();
  scene.sync([1, 2, 3, 4, 5]);
  const a = scene.bodies.get(1), b = scene.bodies.get(2);
  scene.sync([2, 3, 4, 5]);
  assert.equal(scene.wall.slots.has(a), false);
  assert.equal(scene.wall.slots.has(b), true);
  assert.equal(scene.wall.columns, 2);
  assert.ok(scene.advance());
  scene.attract(0, 0);
  assert.equal(scene.wall, undefined);
  scene.toggleWall();
  assert.equal(scene.well, undefined);
  scene.sync([], true);
  assert.equal(scene.wall, undefined);
  assert.equal(scene.advance(), false);
});

test("overlapping showers recycle only the oldest marbles and reset frees them", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  scene.shower();
  const first = scene.balls.slice();
  assert.equal(first.length, 32);
  for (let i = 0; i < 120; i++) scene.advance();
  scene.shower();
  assert.equal(scene.balls.length, ballLimit);
  assert.equal(first[0].isValid(), false);
  assert.equal(first.at(-1).isValid(), true);
  const live = scene.balls.slice();
  for (let i = 0; i < 180; i++) scene.advance();
  for (const ball of live) {
    const p = ball.translation();
    assert.ok(Math.abs(p.x) < room.x && p.y > 0 && p.y < room.y && Math.abs(p.z) < room.z);
  }
  scene.sync([], true);
  assert.ok(live.every(ball => !ball.isValid()));
  scene.shower();
  assert.equal(scene.balls.length, 32);
  assert.ok(scene.advance());
});

test("a blast releases the wall, lifts the center pane and sweeps the sides apart", t => {
  const scene = new Room();
  t.after(() => scene.world.free());
  const ids = Array.from({ length: 9 }, (_, i) => i + 1);
  scene.sync(ids);
  scene.toggleWall();
  for (let i = 0; i < 540; i++) if (!scene.advance()) break;
  const row = [...scene.wall.slots].filter(([, slot]) => slot.y < 2).sort((a, b) => a[1].x - b[1].x);
  const [[left], [center], [right]] = row;
  scene.blast();
  assert.equal(scene.wall, undefined);
  // Check before the expanding center pane makes contact with its neighbors.
  for (let i = 0; i < 16; i++) assert.ok(scene.advance());
  assert.ok(center.rootBody().linvel().z > 5);
  assert.ok(center.rootBody().linvel().y > 5);
  assert.ok(Math.abs(right.rootBody().linvel().x) < .1);
  assert.equal(scene.well.wave.hit.has(right), false);
  for (let i = 0; i < 27; i++) scene.advance();
  assert.equal(scene.well.wave.hit.has(right), true);
  assert.ok(left.rootBody().linvel().x < -5);
  assert.ok(right.rootBody().linvel().x > 5);
  scene.sync(ids.slice(2));
  for (let i = 0; i < 120; i++) scene.advance();
  assert.equal(scene.well, undefined);
  for (const body of scene.bodies.values()) assert.ok(body.particlePositions().every(Number.isFinite));
});
