import RAPIER, { type RigidBody, type Rotation, type SoftBody, type Vector } from "@dimforge/rapier3d-compat";

export const ready = RAPIER.init();
export const step = 1 / 120;
export const aspect = 1.6;
export const depth = .86;
export const size = 2.42;
const windowHeight = 2 * size;
export const grid = { x: 5, y: 3, z: 3 } as const;
export const room = { x: 10, y: 11, z: 8 };
export const ledge = { x: 4.1, y: 4, z: -4.55, width: 11.8, height: .52, depth: 6.9 };
export const ramp = { x: 0, z: -3.79, width: 6, run: 4.88, rise: 2.05 };
export const radius = .46;
// Stay under gpu-v1's 262144 pick triangles even with a pin on each box.
// 64 × (3776 + 108) + 48 × 256 leaves 1280 for the floor and ramp.
export const ballLimit = 48;
const gravity = -14;
export const waveRange = 14;

type Well = {
  x: number;
  z: number;
  age: number;
  orbit: number;
  wave?: { radius: number; power: number; hit: Set<SoftBody | RigidBody> };
};

type Grip = {
  body: SoftBody;
  start: Vector;
  offset: Vector;
  target: Vector;
  velocity: Vector;
  time: number;
} & ({ facing: Rotation } | { patch: { index: number; weight: number }[]; inverseMass: number });

type Slot = Vector & { yaw: number };
type Perch = Vector & { facing: Rotation };

// Assign the back row to the top, so clients in front can stay low as the
// wall rises. Sort each row left to right to keep their paths from crossing.
function arrange(bodies: Iterable<SoftBody>, byGlass: boolean, ceiling: number) {
  const order = Array.from(bodies, body => ({ body, p: body.centerOfMass() }));
  order.sort((a, b) => a.p.z - a.p.y - (b.p.z - b.p.y));
  const limit = byGlass ? 2 : 4;
  const columns = Math.min(limit, Math.ceil(Math.sqrt(order.length || 1)));
  const rows = Math.max(1, Math.min(limit, Math.ceil(order.length / columns)));
  const layers = Math.max(1, Math.ceil(order.length / (rows * columns)));
  const spacing = byGlass ? windowHeight + .42 : rows === 4 ? 2.7 : 2.91;
  const base = byGlass ? (ceiling - (rows - 1) * spacing) / 2 : rows === 4 ? 1.45 : 1.76;
  const pitch = byGlass ? windowHeight * aspect + .55 : 4.54;
  const slots = new Map<SoftBody, Slot>();
  for (let i = 0; i < order.length; i += columns) {
    const layer = Math.floor(i / (columns * rows));
    const level = rows - 1 - (i / columns) % rows;
    const row = order.slice(i, i + columns).sort((a, b) => a.p.x - b.p.x);
    row.forEach(({ body }, j) => {
      const x = (j - (row.length - 1) / 2) * pitch;
      const y = base + level * spacing;
      const z = layers > 1 ? layer * 2.27 : .15 + .034 * x * x;
      slots.set(body, byGlass
        ? { x, y, z: 6.68 - layer * 2.27, yaw: 0 }
        : { x, y, z, yaw: layers > 1 ? 0 : -.066 * x });
    });
  }
  const headroom = ceiling - base - (rows - 1) * spacing - (byGlass ? windowHeight : size) / 2;
  return { slots, columns, rows, headroom, centerY: base + (rows - 1) * spacing / 2, depth: 2.27 * (layers - 1) };
}

// Apply a change in linear and angular velocity to the lattice. Using the
// shortest rotation keeps an upside-down window from collapsing through
// itself, as independent springs from the corners to their targets would.
function align(body: SoftBody, slot: Slot | Perch, acceleration: Vector, rise: number, ramp: boolean, dt: number,
    mode: "arrange" | "turn" | "carry" = "arrange") {
  const held = mode !== "arrange";
  const root = body.rootBody(), p = body.centerOfMass(), v = root.linvel();
  const q = root.rotation(), w = root.angvel();
  const t = "facing" in slot ? slot.facing : { x: 0, y: Math.sin(slot.yaw / 2), z: 0, w: Math.cos(slot.yaw / 2) };
  const k = (t.w*q.w + t.x*q.x + t.y*q.y + t.z*q.z < 0 ? -1 : 1) * (held ? 480 : 105);
  const damping = held ? 27 : 11;
  const ax = k * (t.x*q.w - t.w*q.x - t.y*q.z + t.z*q.y) - damping * w.x;
  const ay = k * (t.y*q.w - t.w*q.y - t.z*q.x + t.x*q.z) - damping * w.y;
  const az = k * (t.z*q.w - t.w*q.z - t.x*q.y + t.y*q.x) - damping * w.z;
  // Approach from above the ramp instead of dragging through its edges.
  const lift = ramp && p.z < -1 && p.y < 4.2 && "yaw" in slot;
  // First clear the lip if we need to carry a client up from below
  // the shelf or down from above it.
  const clear = !held && !ramp && p.z < .85 && Math.min(p.y, slot.y) < ledge.y + windowHeight/2
    && Math.max(p.y, slot.y) > ledge.y - ledge.height - windowHeight/2;
  const follow = (error: number, speed: number) => {
    if (mode !== "carry") return clamp(40 * error - 10 * speed, 72);
    // A fast swipe can outrun the spring. Leave enough distance to
    // brake before the target even if the pointer stops abruptly.
    const limit = 160, stop = Math.sqrt(1.5 * limit * Math.abs(error));
    return clamp(58 * (clamp(32 * error, stop) - speed), limit);
  };
  const fx = follow(lift || clear ? 0 : slot.x - p.x, v.x) - acceleration.x;
  const fy = follow(clear ? 0 : (lift ? 5.8 : slot.y + rise) - p.y, v.y) - acceleration.y;
  const fz = follow(lift ? 0 : slot.z - p.z, v.z) - acceleration.z;
  const pos = body.particlePositions(), uniform = dt * body.mass() / body.numParticles();
  for (let i = 0; i < pos.length; i += 3) {
    const scale = held ? dt * body.particleMass(i / 3) : uniform;
    const x = pos[i] - p.x, y = pos[i + 1] - p.y, z = pos[i + 2] - p.z;
    body.applyParticleImpulse(i / 3, {
      x: scale * (fx + ay * z - az * y),
      y: scale * (fy + az * x - ax * z),
      z: scale * (fz + ax * y - ay * x),
    }, true);
  }
}

const axes = ["x", "y", "z"] as const;
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export class Room {
  readonly world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
  readonly bodies = new Map<number, SoftBody>();
  readonly balls: RigidBody[] = [];
  readonly toys = new Set<SoftBody>();
  private nextBall = 0;
  well?: Well;
  wall?: ReturnType<typeof arrange>;
  private grip?: Grip;
  private raised?: { body: SoftBody; slot: Perch };
  private turning?: { body: SoftBody; slot: Perch };
  private last = new Map<SoftBody, Float32Array>();
  private interval = 0;
  private stride = 1;
  private quiet = 0;
  private floating = false;

  private readonly byGlass: boolean;
  readonly ceiling: number;

  constructor(mode: "studio" | "window" = "studio", ceiling = room.y) {
    this.byGlass = mode === "window";
    this.ceiling = ceiling;
    this.world.timestep = step;
    // The room normally solves contacts every 8.33 ms. Use one more
    // solver iteration when a delayed frame needs a 16.67 ms step.
    if (this.byGlass) this.world.numSolverIterations = 3;
    for (const axis of axes) {
      for (const sign of [-1, 1]) {
        const half = { x: 12, y: ceiling + 1, z: 12 };
        const p = { x: 0, y: 0, z: 0 };
        half[axis] = 1;
        p[axis] = axis === "y" ? (sign < 0 ? -1 : ceiling + 1) : sign * (room[axis] + 1);
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
          .setTranslation(p.x, p.y, p.z).setFriction(this.byGlass ? .23 : .55).setRestitution(.39));
      }
    }
    if (this.byGlass) {
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(ledge.width/2, ledge.height/2, ledge.depth/2)
        .setTranslation(ledge.x, ledge.y - ledge.height/2, ledge.z).setFriction(.19).setRestitution(.36));
      return;
    }
    // A thin inclined slab can trap a flattened window underneath it.
    // Extend the wedge just below the floor to seal its lower edge.
    const ends = [-ramp.width / 2, ramp.width / 2].flatMap(x => [
      x, ramp.rise, -ramp.run / 2, x, -.1, -ramp.run / 2,
      x, 0, ramp.run / 2, x, -.1, ramp.run / 2,
    ]);
    const wedge = RAPIER.ColliderDesc.convexHull(new Float32Array(ends))!;
    this.world.createCollider(wedge.setTranslation(ramp.x, 0, ramp.z).setFriction(.2).setRestitution(.35));
  }

  private get height() { return this.byGlass ? windowHeight : size; }

  private spawn() {
    if (this.byGlass) {
      // Use the actual extents of rotated windows and irregular toys.
      const occupied = [...this.bodies.values(), ...this.toys].map(body => {
        const p = body.particlePositions();
        return axes.map((_, axis) => {
          let lo = Infinity, hi = -Infinity;
          for (let i = axis; i < p.length; i += 3) {
            lo = Math.min(lo, p[i]);
            hi = Math.max(hi, p[i]);
          }
          return { mid: (lo + hi) / 2, half: (hi - lo) / 2 };
        });
      });
      const half = [windowHeight * aspect / 2, windowHeight / 2, size * depth / 2];
      // Keep a pair of clients side by side in front, with another
      // visible above them on the shelf. The bay below fits toys only.
      const columns = [4.15, -4.15];
      const places = [[columns[0], 3, 6.3], [.5, ledge.y + this.height/2 + .18, -3.2], [columns[1], 3, 6.3]];
      for (const z of [6.3, 3.8, 1.3, -1.2, -3.7, -6.2]) {
        for (const x of columns) {
          if (z > 0) places.push([x, 2.73, z]);
          places.push([x, 8.15, z]);
        }
      }
      let best, clearance = -Infinity;
      for (const place of places) {
        const [x,y,z] = place;
        const gap = Math.min(...occupied.map(box => Math.max(...box.map((extent, i) =>
          Math.abs(place[i] - extent.mid) / (half[i] + extent.half + .2)))));
        const slot = { x, y, z, yaw: 0 };
        if (gap >= 1) return slot;
        if (gap > clearance) { best = slot; clearance = gap; }
      }
      return best!;
    }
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
      this.grip = undefined;
      this.turning = undefined;
      this.well = undefined;
      this.wall = undefined;
      for (const ball of this.balls) this.world.removeRigidBody(ball);
      this.balls.length = 0;
      this.nextBall = 0;
      this.floating = false;
      this.world.gravity = { x: 0, y: gravity, z: 0 };
    }
    this.last.clear();
    this.quiet = 0;
    for (const [id, body] of this.bodies) {
      if (!reset && ids.includes(id)) continue;
      if (this.grip?.body === body) this.grip = undefined;
      if (this.raised?.body === body) this.raised = undefined;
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
        { x: this.height * aspect / 2, y: this.height / 2, z: size * depth / 2 }, grid.x, grid.y, grid.z)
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
    // Rapier propagates extra contact iterations across touching bodies.
    // Set the same budget on toys and windows so a pile doesn't inherit
    // three additional passes from any single object.
    if (this.byGlass) this.world.forEachSoftBody(body => body.setAdditionalPgsIterations(1));
    if (this.wall) this.wall = arrange(this.bodies.values(), this.byGlass, this.ceiling);
  }

  tilt(x: number, y: number, z: number) {
    const prev = this.world.gravity;
    if (prev.x === x && prev.y === y && prev.z === z) return false;
    this.world.gravity = { x, y, z };
    for (const body of this.bodies.values()) body.wakeUp();
    for (const toy of this.toys) toy.wakeUp();
    this.quiet = 0;
    return true;
  }

  toggleWall() {
    this.raised = undefined;
    this.wall = this.wall ? undefined : arrange(this.bodies.values(), this.byGlass, this.ceiling);
    this.well = undefined;
    this.quiet = 0;
  }

  toggleGravity() {
    this.raised = undefined;
    this.wall = undefined;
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
    const old = this.balls[this.nextBall];
    if (old) this.world.removeRigidBody(old);
    const ball = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z).setLinvel(v.x, v.y, v.z)
      .setCcdEnabled(true).setLinearDamping(.21).setAngularDamping(.62));
    this.world.createCollider(RAPIER.ColliderDesc.ball(radius)
      .setMass(.4).setFriction(.43).setRestitution(.68), ball);
    this.balls[this.nextBall] = ball;
    this.nextBall = (this.nextBall + 1) % ballLimit;
    this.quiet = 0;
  }

  shower() {
    // Stagger the launch speeds around the ceiling to make a travelling
    // cascade. All subsequent bounces and contacts are solved by Rapier.
    for (let i = 0; i < 32; i++) {
      const theta = i * Math.PI / 16, x = Math.cos(theta), z = Math.sin(theta);
      this.throwBall({ x: 8.6 * x, y: room.y - .65, z: 6.9 * z },
        { x: -8 * x - 2 * z, y: -3 + 4 * x, z: -6 * z + 2 * x });
    }
  }

  attract(x: number, z: number) {
    this.raised = undefined;
    this.wall = undefined;
    if (!this.well || this.well.wave)
      this.well = { x, z, age: 0, orbit: Math.max(3.4, Math.min(6.3, this.bodies.size * .8)) };
    this.well.x = clamp(x, room.x);
    this.well.z = clamp(z, room.z);
    this.quiet = 0;
    return this.well;
  }

  private circulate(well: Well) {
    // A group often starts on one side of the pointer. Nudge each window
    // toward the wider of its two angular gaps without fixing it to a path.
    const around = Array.from(this.bodies.values(), body => {
      const p = body.centerOfMass();
      return { body, p, angle: Math.atan2(p.z - well.z, p.x - well.x) };
    });
    around.sort((a, b) => a.angle - b.angle);
    for (let i = 0; i < around.length; i++) {
      const { body, p, angle } = around[i];
      const before = around[i - 1]?.angle ?? around[around.length - 1].angle - 2 * Math.PI;
      const after = around[i + 1]?.angle ?? around[0].angle + 2 * Math.PI;
      const bias = clamp(36 * (after + before - 2 * angle), 42);
      const speed = 27 + 3.5 * (well.orbit - 3.4);
      const height = 3.6 + .93 * Math.sin(2 * angle - well.age);
      this.steer(well, body, p, well.orbit, height, speed, bias);
    }
    for (let i = 0; i < this.balls.length; i++) {
      const ball = this.balls[i], lane = i % 7;
      const height = 1.5 + .57 * lane + .45 * Math.sin(well.age * 2 + lane);
      this.steer(well, ball, ball.translation(), 2 + lane * .55, height, -26 - 2 * lane, 0);
    }
  }

  private pulse(well: Well, body: SoftBody | RigidBody) {
    const wave = well.wave;
    if (!wave || wave.hit.has(body)) return;
    const soft = "rootBody" in body;
    const p = soft ? body.centerOfMass() : body.translation();
    const dx = p.x - well.x, dz = p.z - well.z, r = Math.hypot(dx, dz);
    // Use the visible wavefront for timing. A moving body can cross it twice.
    if (r > wave.radius) return;
    wave.hit.add(body);
    const strength = wave.power * body.mass();
    if (soft) {
      // Rapier applies the radial impulse to each particle separately.
      body.applyRadialImpulse({ x: well.x, y: 0, z: well.z }, strength / body.numParticles(), waveRange, true);
    } else {
      const d = Math.hypot(r, p.y);
      const s = strength * Math.max(0, 1 - d / waveRange) / Math.max(d, .01);
      body.applyImpulse({ x: dx * s, y: p.y * s, z: dz * s }, true);
    }
  }

  private steer(well: Well, body: SoftBody | RigidBody, p: Vector, orbit: number,
    height: number, drive: number, bias: number) {
    const dx = p.x - well.x, dz = p.z - well.z, r = Math.hypot(dx, dz);
    const v = ("rootBody" in body ? body.rootBody() : body).linvel();
    const x = r < .01 ? 1 : dx / r, z = r < .01 ? 0 : dz / r;
    const spin = drive + bias;
    // Include the centripetal acceleration needed at the target speed.
    const pull = clamp(12 * (orbit - r) - (drive / 4.45) ** 2 / orbit, 54);
    const s = step * body.mass();
    body.applyImpulse({
      x: s * (pull * x - spin * z - 4 * v.x),
      y: s * (clamp(14 * (height - p.y) - 5 * v.y, 40) - this.world.gravity.y),
      z: s * (pull * z + spin * x - 4 * v.z),
    }, true);
  }

  raise(id: number, slot: Perch) {
    const body = this.bodies.get(id);
    if (!body || this.grip) return;
    this.raised = this.raised?.body === body ? undefined : { body, slot };
    this.quiet = 0;
    body.wakeUp();
  }

  turn(body: SoftBody, slot: Perch) {
    this.turning = {body,slot};
    this.quiet = 0;
    body.wakeUp();
  }

  grab(id: number | SoftBody, hit: Vector, time: number, span: number | "frame" = size) {
    const body = typeof id === "number" ? this.bodies.get(id) : id;
    if (!body) return;
    if (this.raised?.body === body) this.raised = undefined;
    const offset = { x: 0, y: 0, z: 0 };
    const grip = { body, start: { ...hit }, target: { ...hit }, offset, velocity: { x: 0, y: 0, z: 0 }, time };
    this.quiet = 0;
    body.wakeUp();
    // The middle of a thin rail can be far from any particle. Carry the
    // frame by its center so a corner doesn't take the entire pull.
    if (span === "frame") {
      const center = body.centerOfMass();
      for (const k of axes) offset[k] = center[k] - hit[k];
      this.grip = { ...grip, facing: body.rootBody().rotation() };
      return;
    }
    // Pull a patch on the actual visible side of the volume. Its weighted
    // center can be below the rendered skin, so preserve that initial offset.
    const p = body.particlePositions();
    const patch = [];
    let total = 0;
    const width = typeof id === "number" ? this.height : span;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i] - hit.x, y = p[i + 1] - hit.y, z = p[i + 2] - hit.z;
      const influence = Math.exp(-((x * x + y * y) / width ** 2 + z * z / span ** 2) / .34 ** 2);
      if (influence < .001) continue;
      // A light detail near the grip should accelerate with its neighbors.
      const weight = influence * body.particleMass(i/3);
      if (weight <= 0) continue;
      patch.push({ index: i / 3, weight });
      total += weight;
      offset.x += x * weight;
      offset.y += y * weight;
      offset.z += z * weight;
    }
    if (!total) return;
    // The patch receives a weighted impulse and we measure the velocity
    // with the same weights, so its inverse mass is sum(w² / m).
    let inverseMass = 0;
    for (const a of patch) {
      a.weight /= total;
      inverseMass += a.weight * a.weight / body.particleMass(a.index);
    }
    for (const k of axes) offset[k] /= total;
    this.grip = { ...grip, patch, inverseMass };
  }

  move(point: Vector, time: number) {
    const g = this.grip;
    if (!g) return;
    const dt = Math.max(.002, time - g.time), w = 1 - Math.exp(-dt / .039);
    for (const k of axes) {
      const target = k === "y" ? Math.max(0, Math.min(point.y, this.ceiling)) : clamp(point[k], room[k]);
      g.velocity[k] += (clamp((target - g.target[k]) / dt, 24) - g.velocity[k]) * w;
      g.target[k] = target;
    }
    g.time = time;
  }

  blast() {
    // Start behind the bottom row so even the center pane comes forward.
    const well = this.attract(0, -1.5);
    well.wave = { radius: 0, power: 24, hit: new Set() };
  }

  private swap(g: Grip, flick: boolean) {
    if (!this.wall) return;
    const { slots, depth } = this.wall;
    const from = slots.get(g.body);
    if (!from) return;
    // Project the throw a little past the grip. Measure displacement from
    // the initial contact so grabbing a corner doesn't bias the destination.
    const drift = flick ? .105 : 0;
    const x = from.x + g.target.x - g.start.x + drift * g.velocity.x;
    const y = from.y + g.target.y - g.start.y + drift * g.velocity.y;
    for (const [body, to] of slots) {
      if (body === g.body || (depth && to.z !== from.z)) continue;
      if (Math.abs(to.x - x) > this.height * aspect / 2 || Math.abs(to.y - y) > this.height / 2) continue;
      slots.set(g.body, to);
      slots.set(body, from);
      // Pass in front of the displaced window. The wall springs bring both
      // clients back to their new slots without teleporting either body.
      g.body.applyImpulse({ x: 0, y: 0, z: 19 }, true);
      body.applyImpulse({ x: 0, y: 0, z: -19 }, true);
      return;
    }
  }

  release(time?: number) {
    this.turning = undefined;
    if (this.well && !this.well.wave) this.well.wave = { radius: 0, power: 11, hit: new Set() };
    const g = this.grip;
    this.grip = undefined;
    if (!g) return;
    const flick = time !== undefined && time - g.time <= .085;
    if (flick) {
      const v = g.body.rootBody().linvel(), u = g.velocity;
      const s = g.body.mass() * Math.min(.78, Math.hypot(u.x, u.y, u.z) / 12);
      g.body.applyImpulse({ x: (u.x - v.x) * s, y: (u.y - v.y) * s, z: (u.z - v.z) * s }, true);
    }
    this.swap(g, flick);
  }

  private pull(g: Grip, dt: number) {
    if ("facing" in g) {
      const { target, offset, facing } = g;
      align(g.body, { x: target.x + offset.x, y: target.y + offset.y, z: target.z + offset.z, facing },
        this.world.gravity, 0, false, dt, "carry");
      return;
    }
    // Solve the damper at the post-impulse velocity. A light corner can
    // otherwise overshoot and reverse direction on every solver step.
    const rate = 32, mass = g.body.mass();
    const gain = rate / (1 + dt * rate * mass * g.inverseMass);
    const impulse = { x: 0, y: 0, z: 0 };
    for (const { index, weight } of g.patch) {
      const p = g.body.particlePosition(index), v = g.body.particleVelocity(index);
      for (const k of axes) impulse[k] += (rate * p[k] + v[k]) * weight;
    }
    const acceleration = this.world.gravity;
    for (const k of axes) {
      const force = gain * (rate * (g.target[k] + g.offset[k]) - impulse[k]);
      impulse[k] = clamp(force - acceleration[k], 112) * dt * mass;
    }
    for (const { index, weight } of g.patch)
      g.body.applyParticleImpulse(index, { x: impulse.x * weight, y: impulse.y * weight, z: impulse.z * weight }, true);
  }

  advance(rise = 0, stride: 1 | 2 = 1) {
    const dt = stride * step;
    if (this.stride !== stride) {
      this.world.timestep = dt;
      if (this.byGlass) this.world.numSolverIterations = stride === 1 ? 3 : 4;
      this.stride = stride;
    }
    if (this.raised) align(this.raised.body, this.raised.slot, this.world.gravity, 0, !this.byGlass, dt);
    if (this.turning) align(this.turning.body, this.turning.slot, this.world.gravity, 0, false, dt, "turn");
    if (this.wall) {
      for (const [body, slot] of this.wall.slots)
        if (body !== this.grip?.body && body !== this.raised?.body) align(body, slot, this.world.gravity, rise, !this.byGlass, dt);
    }
    const well = this.well;
    if (well) {
      well.age += step;
      if (well.wave) {
        well.wave.radius += 18 * step;
        for (const body of this.bodies.values()) this.pulse(well, body);
        for (const ball of this.balls) this.pulse(well, ball);
        if (well.wave.radius >= waveRange) this.well = undefined;
      } else this.circulate(well);
    }
    if (this.grip) this.pull(this.grip, dt);
    this.world.step();
    this.interval += stride;
    if (this.interval >= 24) {
      // Contact impulses can outlast visible movement. Measure displacement
      // over 200 ms, then stop submitting geometry once the room is still.
      this.interval -= 24;
      let still = !this.grip && !this.turning && !this.well && this.balls.every(ball => {
        const v = ball.linvel();
        return Math.hypot(v.x, v.y, v.z) < .04;
      });
      for (const body of [...this.bodies.values(), ...this.toys]) {
        const old = this.last.get(body), p = body.particlePositions();
        this.last.set(body, p);
        if (!old || !still) { still = false; continue; }
        let delta = 0;
        for (let i = 0; i < p.length; i++) delta += (p[i] - old[i]) ** 2;
        if (delta > body.numParticles() * .009 ** 2) still = false;
      }
      this.quiet = still ? this.quiet + 1 : 0;
    }
    return !!this.well || (this.bodies.size + this.toys.size + this.balls.length > 0 && this.quiet < 3);
  }
}
