import RAPIER, { type RigidBody, type SoftBody, type Vector } from "@dimforge/rapier3d-compat";

export const ready = RAPIER.init();
export const step = 1 / 120;
export const aspect = 1.6;
export const depth = .86;
export const size = 2.42;
export const grid = { x: 5, y: 3, z: 3 } as const;
export const room = { x: 10, y: 11, z: 8 };
export const ramp = { x: 0, y: .87, z: -3.85, width: 6, length: 5.3, thickness: .32, angle: .4 };
export const radius = .46;
const gravity = -14;
export const waveRange = 14;

type Well = {
  x: number;
  z: number;
  age: number;
  wave?: { radius: number; hit: Set<SoftBody | RigidBody> };
};

type Grip = {
  body: SoftBody;
  patch: { index: number; weight: number }[];
  offset: Vector;
  target: Vector;
  velocity: Vector;
  time: number;
};

const axes = ["x", "y", "z"] as const;
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export class Room {
  readonly world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
  readonly bodies = new Map<number, SoftBody>();
  readonly balls: RigidBody[] = [];
  well?: Well;
  private grip?: Grip;
  private last = new Map<number, Float32Array>();
  private interval = 0;
  private quiet = 0;
  private floating = false;

  constructor() {
    this.world.timestep = step;
    for (const axis of axes) {
      for (const sign of [-1, 1]) {
        const half = { x: 12, y: 12, z: 12 };
        const p = { x: 0, y: 0, z: 0 };
        half[axis] = 1;
        p[axis] = axis === "y" && sign < 0 ? -1 : sign * (room[axis] + 1);
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
          .setTranslation(p.x, p.y, p.z).setFriction(.55).setRestitution(.39));
      }
    }
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(ramp.width / 2, ramp.thickness / 2, ramp.length / 2)
      .setTranslation(ramp.x, ramp.y, ramp.z)
      .setRotation({ x: Math.sin(ramp.angle / 2), y: 0, z: 0, w: Math.cos(ramp.angle / 2) })
      .setFriction(.2).setRestitution(.35));
  }

  // Leave room for the two angled boxes in the front row. Prefer an
  // empty column, then a free layer, including gaps below moving windows.
  private spawn() {
    const centers = [...this.bodies.values()].map(b => b.centerOfMass());
    let best, bestGap = -Infinity;
    const rows = [[1.55, -.65], [-1.35, 2.24], [4.15, -3.55],
      [-4.05, 4.53], [6.75, -6.4], [-6.75, 6.82]];
    for (const [middle, side] of rows) {
      for (const x of [0, -4.5, 4.5]) {
        const z = x === 0 ? middle : side;
        const yaw = z === rows[0][1] ? -.072 * x : 0;
        const stack = centers.filter(p => Math.abs(p.x - x) < 4.35 && Math.abs(p.z - z) < 2.28);
        if (!stack.length) return { x, y: 4.04, z, yaw };
        // Reserve the bottom layer for crowded rooms so new clients drop.
        for (const y of [4.04, 6.72, 9.4, 1.36]) {
          if (!x && z < 0 && y < 2) continue; // Ramp
          const gap = Math.min(...stack.map(p => Math.abs(p.y - y)));
          if (gap > bestGap) {
            bestGap = gap;
            best = { x, y, z, yaw };
          }
        }
      }
    }
    return best!;
  }

  sync(ids: readonly number[], reset = false) {
    if (reset) {
      this.well = undefined;
      for (const ball of this.balls) this.world.removeRigidBody(ball);
      this.balls.length = 0;
      this.floating = false;
      this.world.gravity = { x: 0, y: gravity, z: 0 };
    }
    this.last.clear();
    this.quiet = 0;
    for (const [id, body] of this.bodies) {
      if (!reset && ids.includes(id)) continue;
      if (this.grip?.body === body) this.grip = undefined;
      this.world.removeSoftBody(body);
      this.bodies.delete(id);
    }
    for (const id of ids) {
      if (this.bodies.has(id)) continue;
      const center = this.spawn();
      // Let the edges yield before the volume. Impacts spread out through
      // the sides while shape matching slowly restores a readable face.
      const material = RAPIER.SoftBodyMaterial.uniform(2.05, .22);
      material.volumeSoftness = { naturalFrequency: 2.95, dampingRatio: .25 };
      material.shapeMatchingSoftness = { naturalFrequency: 1.43, dampingRatio: .32 };
      const desc = RAPIER.SoftBodyDesc.cuboid(center,
        { x: size * aspect / 2, y: size / 2, z: size * depth / 2 }, grid.x, grid.y, grid.z)
        .setMaterial(material).setShapeMatching(true).setVolumePreservation(true).setMass(1)
        .setParticleRadius(.025).setLinearDamping(.45)
        .setSurfaceCollider(RAPIER.ColliderDesc.ball(.05).setFriction(.48).setRestitution(.49));
      const body = this.world.createSoftBody(desc);
      this.bodies.set(id, body);
      // Turn the outer windows slightly towards the middle of the floor.
      if (!center.yaw) continue;
      const c = Math.cos(center.yaw), s = Math.sin(center.yaw);
      const p = body.particlePositions();
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i] - center.x, z = p[i + 2] - center.z;
        body.setParticlePosition(i / 3, { x: center.x + c * x + s * z, y: p[i + 1], z: center.z - s * x + c * z });
      }
    }
  }

  toggleGravity() {
    this.floating = !this.floating;
    this.world.gravity = { x: 0, y: this.floating ? 0 : gravity, z: 0 };
    for (const body of this.bodies.values()) {
      body.wakeUp();
      if (this.floating) {
        const p = body.centerOfMass();
        body.applyImpulse({ x: -p.x * .22, y: (5 - p.y) * .87, z: -p.z * .35 }, true);
      }
    }
    for (const ball of this.balls) ball.wakeUp();
    this.quiet = 0;
  }

  throwBall(p: Vector, v: Vector) {
    if (this.balls.length === 6) this.world.removeRigidBody(this.balls.shift()!);
    const ball = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z).setLinvel(v.x, v.y, v.z)
      .setCcdEnabled(true).setLinearDamping(.21).setAngularDamping(.62));
    this.world.createCollider(RAPIER.ColliderDesc.ball(radius)
      .setMass(.4).setFriction(.43).setRestitution(.68), ball);
    this.balls.push(ball);
    this.quiet = 0;
  }

  attract(x: number, z: number) {
    if (!this.well || this.well.wave) this.well = { x, z, age: 0 };
    this.well.x = clamp(x, room.x);
    this.well.z = clamp(z, room.z);
    this.quiet = 0;
  }

  private influence(well: Well, body: SoftBody | RigidBody) {
    const soft = "rootBody" in body;
    const p = soft ? body.centerOfMass() : body.translation();
    const dx = p.x - well.x, dz = p.z - well.z, r = Math.hypot(dx, dz);
    if (well.wave) {
      // Use the visible wavefront for timing. A moving body can cross it twice.
      if (r > well.wave.radius || well.wave.hit.has(body)) return;
      well.wave.hit.add(body);
      const strength = 11 * body.mass();
      if (soft) {
        // Rapier applies the radial impulse to each particle separately.
        body.applyRadialImpulse({ x: well.x, y: 0, z: well.z }, strength / body.numParticles(), waveRange, true);
      } else {
        const d = Math.hypot(r, p.y);
        const s = strength * Math.max(0, 1 - d / waveRange) / Math.max(d, .01);
        body.applyImpulse({ x: dx * s, y: p.y * s, z: dz * s }, true);
      }
      return;
    }
    // A radial spring and tangential thrust leave the solver in charge
    // of contact and rotation. Balls follow a tighter orbit below the apps.
    const v = (soft ? body.rootBody() : body).linvel();
    const x = r < .01 ? 1 : dx / r, z = r < .01 ? 0 : dz / r;
    const pull = clamp(12 * ((soft ? 2.5 : 1) - r), 42);
    const height = (soft ? 3.2 : 1.6) + .62 * x;
    const s = step * body.mass();
    body.applyImpulse({
      x: s * (pull * x - 27 * z - 4 * v.x),
      y: s * (clamp(14 * (height - p.y) - 5 * v.y, 40) - this.world.gravity.y),
      z: s * (pull * z + 27 * x - 4 * v.z),
    }, true);
  }

  grab(id: number, hit: Vector, time: number) {
    const body = this.bodies.get(id);
    if (!body) return;
    // Pull a patch on the actual visible side of the volume. Its weighted
    // center can be below the rendered skin, so preserve that initial offset.
    const p = body.particlePositions();
    const patch = [];
    let total = 0;
    const offset = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i] - hit.x, y = p[i + 1] - hit.y, z = p[i + 2] - hit.z;
      const weight = Math.exp(-(x * x + y * y + z * z) / (.34 * size) ** 2);
      if (weight < .001) continue;
      patch.push({ index: i / 3, weight });
      total += weight;
      offset.x += x * weight;
      offset.y += y * weight;
      offset.z += z * weight;
    }
    if (!total) return;
    for (const a of patch) a.weight /= total;
    for (const k of axes) offset[k] /= total;
    this.grip = { body, patch, target: { ...hit }, offset, velocity: { x: 0, y: 0, z: 0 }, time };
    this.quiet = 0;
    body.wakeUp();
  }

  move(point: Vector, time: number) {
    const g = this.grip;
    if (!g) return;
    const dt = Math.max(.002, time - g.time), w = 1 - Math.exp(-dt / .039);
    for (const k of axes) {
      const target = k === "y" ? Math.max(0, Math.min(point.y, room.y)) : clamp(point[k], room[k]);
      g.velocity[k] += (clamp((target - g.target[k]) / dt, 24) - g.velocity[k]) * w;
      g.target[k] = target;
    }
    g.time = time;
  }

  release(time?: number) {
    if (this.well && !this.well.wave) this.well.wave = { radius: 0, hit: new Set() };
    const g = this.grip;
    this.grip = undefined;
    if (!g || time === undefined || time - g.time > .085) return;
    const v = g.body.rootBody().linvel(), u = g.velocity;
    const s = Math.min(.78, Math.hypot(u.x, u.y, u.z) / 12);
    g.body.applyImpulse({ x: (u.x - v.x) * s, y: (u.y - v.y) * s, z: (u.z - v.z) * s }, true);
  }

  private pull(g: Grip) {
    const impulse = { x: 0, y: 0, z: 0 };
    for (const { index, weight } of g.patch) {
      const p = g.body.particlePosition(index), v = g.body.particleVelocity(index);
      for (const k of axes) impulse[k] += (p[k] + .058 * v[k]) * weight;
    }
    const acceleration = this.world.gravity;
    for (const k of axes) {
      const force = 460 * (g.target[k] + g.offset[k] - impulse[k]);
      impulse[k] = clamp(force - acceleration[k], 112) * step;
    }
    for (const { index, weight } of g.patch)
      g.body.applyParticleImpulse(index, { x: impulse.x * weight, y: impulse.y * weight, z: impulse.z * weight }, true);
  }

  advance() {
    const well = this.well;
    if (well) {
      well.age += step;
      if (well.wave) well.wave.radius += 18 * step;
      for (const body of this.bodies.values()) this.influence(well, body);
      for (const ball of this.balls) this.influence(well, ball);
      if (well.wave && well.wave.radius >= waveRange) this.well = undefined;
    }
    if (this.grip) this.pull(this.grip);
    this.world.step();
    if (++this.interval === 24) {
      // Contact impulses can outlast visible movement. Measure displacement
      // over 200 ms, then stop submitting geometry once the room is still.
      this.interval = 0;
      let still = !this.grip && !this.well && this.balls.every(ball => {
        const v = ball.linvel();
        return Math.hypot(v.x, v.y, v.z) < .04;
      });
      for (const [id, body] of this.bodies) {
        const old = this.last.get(id), p = body.particlePositions();
        this.last.set(id, p);
        if (!old || !still) { still = false; continue; }
        let delta = 0;
        for (let i = 0; i < p.length; i++) delta += (p[i] - old[i]) ** 2;
        if (delta > body.numParticles() * .009 ** 2) still = false;
      }
      this.quiet = still ? this.quiet + 1 : 0;
    }
    return !!this.well || (this.bodies.size + this.balls.length > 0 && this.quiet < 3);
  }
}
