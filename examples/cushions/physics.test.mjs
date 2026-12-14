import assert from "node:assert/strict";
import test from "node:test";
import { depth, ready, Room, room, size, step } from "./physics.ts";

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
