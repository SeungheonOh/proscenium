import type { RigidBody, SoftBody, Vector } from "@dimforge/rapier3d-compat";

const cells = 8; // per world unit
const saturate = (x: number) => Math.min(1, Math.max(0, x));
type Drop = Vector & { vx: number; vy: number; vz: number; radius: number };

// Linear shallow water. Elevations live at cell centers, velocities on
// the east and south faces. The outside faces have zero normal flux.
export class Water {
  readonly width: number;
  readonly height: number;
  readonly wave: Float32Array;
  readonly foam: Float32Array;
  readonly drops: Drop[] = [];
  private readonly east: Float32Array;
  private readonly south: Float32Array;
  private readonly displaced: Float32Array;
  private readonly previous: Float32Array;
  private fill = 0;
  private paddle?: { x: number; z: number };
  filling = false;
  time = 0;
  level = 0;

  constructor(room: { x: number; z: number }) {
    this.width = room.x * 2 * cells + 1;
    this.height = room.z * 2 * cells + 1;
    const count = this.width * this.height;
    this.wave = new Float32Array(count);
    this.foam = new Float32Array(count);
    this.east = new Float32Array(count);
    this.south = new Float32Array(count);
    this.displaced = new Float32Array(count);
    this.previous = new Float32Array(count);
  }

  get active() { return this.filling || this.fill > 0; }

  reset() {
    this.filling = false;
    this.paddle = undefined;
    this.drops.length = 0;
    this.level = this.fill = this.time = 0;
    for (const a of [this.wave, this.east, this.south, this.foam, this.displaced, this.previous]) a.fill(0);
  }

  // Distribute a contact over a smooth disk, so a lattice point crossing
  // a grid boundary doesn't produce a row of isolated pressure spikes.
  private push(x: number, z: number, r: number, volume: number, dx: number, dz: number, froth: number) {
    const w = this.width, h = this.height;
    const right = Math.min(w - 1, x + r), bottom = Math.min(h - 1, z + r);
    for (let j = Math.max(0, Math.ceil(z - r)); j <= bottom; j++) {
      for (let i = Math.max(0, Math.ceil(x - r)); i <= right; i++) {
        const d = 1 - ((i - x) ** 2 + (j - z) ** 2) / (r * r);
        if (d <= 0) continue;
        const a = d * d, k = i + j * w;
        this.displaced[k] += a * volume;
        if (i < w - 1) this.east[k] += a * dx;
        if (j < h - 1) this.south[k] += a * dz;
        this.foam[k] = Math.max(this.foam[k], a * froth);
      }
    }
  }

  stir(x: number, z: number) {
    x = Math.max(0, Math.min(this.width - 1, x * cells + (this.width - 1) / 2));
    z = Math.max(0, Math.min(this.height - 1, z * cells + (this.height - 1) / 2));
    const p = this.paddle;
    if (p) {
      const dx = x - p.x, dz = z - p.z;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3));
      for (let i = 1; i <= n; i++)
        this.push(p.x + dx * i / n, p.z + dz * i / n, 10, 0, dx * .31 / n, dz * .31 / n, .46);
    } else {
      // An outward impulse produces a trough and a ring without adding water.
      for (let i = 0; i < 16; i++) {
        const u = Math.cos(i * Math.PI / 8), v = Math.sin(i * Math.PI / 8);
        this.push(x + 5 * u, z + 5 * v, 6, 0, 1.4 * u, 1.4 * v, .48);
      }
    }
    this.paddle = { x, z };
  }

  release() { this.paddle = undefined; }

  private contact(x: number, y: number, z: number, vx: number, vy: number, vz: number,
    ball: boolean, impulse: Vector, scale: number) {
    const w = this.width;
    x = x * cells + (w - 1) / 2;
    z = z * cells + (this.height - 1) / 2;
    const i = Math.max(1, Math.min(w - 2, Math.round(x)));
    const j = Math.max(1, Math.min(this.height - 2, Math.round(z)));
    const k = i + j * w, h = this.wave;
    const wet = saturate(.5 + (this.level + h[k] - y) * .92);
    const displaced = saturate(.5 + (this.level - y) * .92);
    impulse.x = impulse.y = impulse.z = 0;
    if (!wet && !displaced) return false;
    const drag = ball ? 3.8 : 5;
    const dx = (this.east[k] + this.east[k - 1]) * .5 - vx;
    const dz = (this.south[k] + this.south[k - w]) * .5 - vz;
    const lift = ball ? 36 : 53;
    const s = wet * scale;
    impulse.x = s * (drag * dx - lift * cells * .23 * (h[k + 1] - h[k - 1]));
    impulse.z = s * (drag * dz - lift * cells * .23 * (h[k + w] - h[k - w]));
    impulse.y = s * (lift - 8 * vy);
    // Use immersion in the mean plane for displacement. Feeding the local
    // bow wave back into its own displaced volume would amplify the crest.
    const slip = wet * (ball ? .044 : .016);
    const impact = saturate((Math.hypot(dx, vy, dz) - 2.1) * .2);
    this.push(x, z, ball ? 5 : 6.5, displaced * (ball ? .44 : .31),
      -dx * slip, -dz * slip, impact * 4 * wet * (1 - wet));
    return wet > 0;
  }

  advance(dt: number, bodies: Iterable<SoftBody>, balls: readonly RigidBody[]) {
    if (!this.active) return;
    this.fill = saturate(this.fill + (this.filling ? .71 : -.82) * dt);
    if (!this.fill) { this.reset(); return; }
    this.time += dt;
    this.level = 2.8 * this.fill * this.fill * (3 - 2 * this.fill);
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.vy -= dt * 14;
      d.x += dt * d.vx;
      d.y += dt * d.vy;
      d.z += dt * d.vz;
      if (d.y < this.level || (d.vy < 0 && d.y < this.level + .08)) {
        this.drops[i] = this.drops[this.drops.length - 1];
        this.drops.pop();
      }
    }
    const impulse = { x: 0, y: 0, z: 0 };
    for (const body of bodies) {
      const p = body.particlePositions(), v = body.particleVelocities();
      const scale = dt * body.mass() / body.numParticles();
      const c = body.centerOfMass(), root = body.rootBody(), q = root.rotation(), spin = root.angvel();
      // A small righting moment keeps the faces readable like a ballasted
      // buoy. Leave yaw free and let a strong throw turn a window over.
      const a = scale * saturate(this.level + 1.5 - c.y);
      const roll = a * (28 * (q.x * q.y - q.w * q.z) - 2.4 * spin.z);
      const pitch = a * (-28 * (q.y * q.z + q.x * q.w) - 2.4 * spin.x);
      for (let i = 0; i < p.length; i += 3) {
        if (!this.contact(p[i], p[i + 1], p[i + 2], v[i], v[i + 1], v[i + 2], false, impulse, scale) && !a) continue;
        impulse.x -= roll * (p[i + 1] - c.y);
        impulse.y += roll * (p[i] - c.x) - pitch * (p[i + 2] - c.z);
        impulse.z += pitch * (p[i + 1] - c.y);
        body.applyParticleImpulse(i / 3, impulse, true);
      }
    }
    for (const ball of balls) {
      const p = ball.translation(), v = ball.linvel();
      if (this.contact(p.x, p.y, p.z, v.x, v.y, v.z, true, impulse, dt * ball.mass()))
        ball.applyImpulse(impulse, true);
    }

    const h = this.wave, u = this.east, v = this.south, w = this.width;
    const damp = 1 - 1.32 * dt, pressure = dt * cells * 14, flux = dt * cells * 2.1;
    for (let k = 0; k < h.length; k++) {
      const d = Math.min(.92, this.displaced[k]);
      h[k] += d - this.previous[k];
      this.previous[k] = d;
      this.displaced[k] = 0;
    }
    // At 120 Hz the Courant number is .36, below the 2D limit of 1/sqrt(2).
    for (let k = 0; k < h.length; k++) {
      if ((k + 1) % w) u[k] = damp * u[k] + pressure * (h[k] - h[k + 1]);
      if (k + w < h.length) v[k] = damp * v[k] + pressure * (h[k] - h[k + w]);
    }
    for (let k = 0; k < h.length; k++) {
      const delta = flux * ((k % w ? u[k - 1] : 0) - u[k] + (k >= w ? v[k - w] : 0) - v[k]);
      h[k] += delta;
      this.foam[k] = Math.max(this.foam[k] * (1 - 2.7 * dt), saturate((delta - .028) * 8));
      // Only a rising crest can shed spray. Thin the samples spatially
      // and use the local flow and vertical velocity at takeoff.
      if (delta > .032 && h[k] > .075 && this.level > .6 && this.drops.length < 512) {
        const hash = Math.imul(k + Math.round(this.time / dt) * 331, 0x9e3779b1) >>> 0;
        if ((hash & 15) !== 0) continue;
        const a = ((hash >>> 8) & 255) / 255, b = ((hash >>> 16) & 255) / 255;
        this.drops.push({
          x: (k % w - (w - 1) / 2 + a - .5) / cells, y: this.level + h[k],
          z: (Math.floor(k / w) - (this.height - 1) / 2 + b - .5) / cells,
          vx: u[k] + 2 * a - 1, vz: v[k] + 2 * b - 1,
          vy: Math.min(5.8, delta / dt) * (.46 + .64 * b), radius: .009 + .027 * a * a,
        });
      }
    }
  }
}
