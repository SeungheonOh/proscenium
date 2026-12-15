import type { Lens, Vec } from "./calibration.js";

type Turn = { axis: Vec; speed: number; start: number; end: number };
const g = 9.80665;
const rad = Math.PI / 180;
const limit = (x: number, max: number) => Math.max(-max, Math.min(max, x));
const dot = (a: Vec, b: Vec) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const unit = (a: Vec): Vec => {
  const r = Math.hypot(...a);
  return [a[0]/r, a[1]/r, a[2]/r];
};
const vector = (v: unknown, max: number): v is Vec =>
  Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) <= max);

// Rodrigues' rotation about a unit axis, in screen coordinates.
function rotate(p: Vec, axis: Vec, angle: number): Vec {
  const [x,y,z] = p, [a,b,c] = axis;
  const cos = Math.cos(angle), sin = Math.sin(angle), along = (1-cos) * dot(axis, p);
  return [x*cos + (b*z-c*y)*sin + a*along, y*cos + (c*x-a*z)*sin + b*along,
    z*cos + (a*y-b*x)*sin + c*along];
}

// Sensor axes follow the device's natural orientation. Our screen axes point
// right, up, and out of the glass, including when a phone is in landscape.
function screen([x, y, z]: Vec, angle: number): Vec {
  const c = Math.cos(angle * rad), s = Math.sin(angle * rad);
  return [c*x - s*y, s*x + c*y, z];
}

const rest = [0, 0, 0, -14, 0] as const;
const viewingDistance = 15;
const defaultParallax = 1.6;

export interface SensorOptions {
  orientationOnly?: boolean;
  invertGravityDepth?: boolean;
  invertViewPitch?: boolean;
  observe?: (time: number, accel: Vec, rate: Vec) => void;
}

export class Motion {
  private last = -Infinity;
  private angle = 0;
  private up: Vec = [0, 1, 0];
  private right: Vec = [1, 0, 0];
  private forward: Vec = [0, 0, 1];
  private neutral: Vec = [0, 1, 0];
  private yaw = 0;
  private manual?: number[];
  private target: number[] = [...rest];
  private readonly scale: number;
  private readonly hinge: number;
  private readonly nativeDepth: number;
  private lens?: Lens;
  private lensForward: Vec = [0,0,1];
  private bias = [0,0];
  private recenter = false;
  private observed?: Vec;
  private pending: Vec = [0,0,0];
  private headRate: Vec = [0,0,0];
  private correctionRate: Vec = [0,0,0];
  private fallbackDistance = viewingDistance;
  private parallax = defaultParallax;
  private desiredParallax = defaultParallax;
  private captured = -Infinity;
  private turns: Turn[] = [];
  private eye?: Vec;
  distance = viewingDistance;
  readonly pose: number[] = [...rest]; // eye x/y followed by gravity x/y/z

  constructor(widthMm = 290, heightMm = 181.25, opening = 20, depth = 16) {
    this.scale = 10 * opening / widthMm; // camera cm to scene units
    this.nativeDepth = depth / this.scale;
    // Approximate the lens and hinge as 4 mm outside opposite panel edges.
    this.hinge = (heightMm / 20 + .4) * this.scale;
  }

  setLens(lens: Lens | undefined, refinement = false) {
    this.lens = lens;
    if (lens) {
      const [a,b,c] = lens.axis, [x,y,z] = lens.up;
      this.lensForward = unit([b*z-c*y, c*x-a*z, a*y-b*x]);
    }
    if (!refinement) {
      this.bias = [0,0];
      this.recenter = false;
      this.desiredParallax = lens ? 40 / this.nativeDepth : defaultParallax;
      this.turns.length = 0;
      this.clearPrediction();
      this.captured = -Infinity;
    }
  }

  center() {
    this.manual = undefined;
    this.resetSensor();
  }

  private clearPrediction() {
    this.pending.fill(0);
    this.headRate.fill(0);
    this.correctionRate.fill(0);
  }

  resetSensor() {
    this.last = -Infinity;
    this.yaw = 0;
    this.target = [...rest];
    this.turns.length = 0;
    this.clearPrediction();
    this.eye = this.observed;
  }

  // Absolute eye position in the panel frame. A normal start preserves
  // an off-centre viewer. Explicit calibration corrects the optical axis.
  track(frame: unknown, captured = Number.isFinite(this.last) ? this.last : 0, pivotLens?: number): frame is Vec {
    if (!vector(frame, 1024) || frame[2] < 8 || !Number.isFinite(captured)) return false;
    let [u, v, depth] = frame;
    if (pivotLens !== undefined) {
      // Keep the offset from the temples to the eyes fixed in the viewer's
      // frame. Turning the head in place should not pan the whole room.
      const lens = this.lens;
      let pitch = 0;
      if (lens) {
        captured -= lens.lag;
        pitch = Math.atan2(-dot(this.up,this.lensForward), dot(this.up,lens.up));
        for (const t of this.turns) {
          if (t.end > captured) pitch += t.axis[0]*t.speed*(t.end-Math.max(captured,t.start));
        }
      }
      const c = Math.cos(pitch), s = Math.sin(pitch);
      const scale = lens?.scale ?? 1, offset = 6.26 * (lens ? 1 : pivotLens);
      u *= scale;
      v = (v + 1.96*c - offset*s) * scale;
      depth = (depth*(lens?.focal ?? 1) - offset*c - 1.96*s) * scale;
      if (!(depth >= 8 && Number.isFinite(depth))) return false;
    }
    if (captured < this.captured) return false;
    const elapsed = captured - this.captured;
    const previous = this.eye;
    this.captured = captured;
    const next: Vec = [u * this.scale, v * this.scale + this.hinge, depth * this.scale];
    if (this.recenter) {
      this.bias = [next[0], next[1]];
      this.recenter = false;
    }
    this.observed = this.eye = next;
    this.fallbackDistance = next[2];
    for (const turn of this.turns) this.predict(turn, false);
    // Both observations are now in the latest IMU frame. Only the residual
    // motion belongs to the viewer. Camera delivery times can be uneven.
    if (previous && elapsed > 0 && elapsed < .15) {
      const gain = 1 - Math.exp(-elapsed * 15);
      for (let i = 0; i < 3; ++i) {
        const speed = (this.eye[i] - previous[i]) / elapsed;
        const estimate = this.headRate[i] + gain * (speed - this.headRate[i]);
        // Drop the lead on a stop, reversal or implausible reacquisition.
        this.headRate[i] = Math.abs(speed) > 90 || speed * estimate <= 0 ? 0 : limit(estimate, 2 * Math.abs(speed));
      }
    } else this.headRate.fill(0);
    return true;
  }

  // Inverse rotation about the bottom edge, back into panel coordinates.
  private rotated([x,y,z]: Vec, {axis, speed}: Turn, dt: number) {
    const p = rotate([x, y + this.hinge, z], axis, speed * dt);
    p[1] -= this.hinge;
    return p;
  }

  // The webcam already sees the motion of the display. Rotate its measured
  // ray only through the turns since exposure, including a fractional first
  // sample. Every detection supplies a new absolute reference.
  private predict(turn: Turn, live: boolean) {
    const dt = turn.end - Math.max(this.captured, turn.start);
    if (!this.eye || dt <= 0) return;
    const p = this.rotated(this.eye, turn, dt);
    if (live && !this.manual) {
      for (let i = 0; i < 3; ++i) this.pending[i] += p[i] - this.eye[i];
    }
    this.eye = p;
  }

  untrack(recenter = false) {
    this.observed = this.eye = undefined;
    this.clearPrediction();
    this.captured = -Infinity;
    this.recenter = recenter;
  }

  // The same input path accepts DeviceMotion and a directly mounted IMU.
  sample(packet: unknown, time: number, options?: SensorOptions) {
    if (!packet || typeof packet !== "object" || !Number.isFinite(time)) return false;
    if (("center" in packet && packet.center === true) || ("stop" in packet && packet.stop === true)) {
      this.center();
      return true;
    }
    const { accel, gyro, angle = 0 } = packet as Record<string, unknown>;
    if (!vector(accel, 200) || !vector(gyro, 4000) || typeof angle !== "number" ||
        Math.abs(angle) > 360 || angle % 90 !== 0) return false;
    const a = screen(accel, angle);
    const length = Math.hypot(...a);
    const dt = Math.min(.08, time - this.last);
    if (dt < 0) return false;
    if (time - this.last > .5 || this.angle !== angle) {
      // Choose a level reference even for a display resting at an incline.
      if (Math.abs(length - g) > 2) return false;
      this.angle = angle;
      this.up = this.neutral = unit(a);
      const [x, y, z] = this.up;
      this.forward = Math.hypot(y, z) < .01 ? [0, 0, 1] : unit([0, -z, y]);
      const [, v, w] = this.forward;
      this.right = unit([y*w-z*v, -x*w, x*v]);
      this.resetSensor();
      this.last = time;
      return true;
    }
    this.last = time;
    const rate = screen(gyro, angle);
    options?.observe?.(time, a, rate);
    while (this.turns.length && this.turns[0].end < time - .5) this.turns.shift();
    const speed = Math.hypot(...rate);
    if (dt > 0 && speed > .65) {
      // Camera mounting is independent of the user's neutral gravity pose.
      const axis = unit([(options?.invertViewPitch ? 1 : -1) * dot(rate, this.lens?.axis ?? this.right),
        -dot(rate, this.lens?.up ?? this.neutral), -dot(rate, this.lens ? this.lensForward : this.forward)]);
      const turn = { axis, speed: speed * rad, start: time - dt, end: time };
      this.turns.push(turn);
      this.predict(turn, true);
    }
    const [x, y, z] = this.up, [u, v, w] = rate;
    // Integrate gravity in the rotating frame. Suppress accelerometer
    // corrections during a jolt so the whole room doesn't roll with it.
    const blend = (1 - Math.exp(-dt / .25)) * Math.max(0, 1 - Math.abs(length - g) / 2.6);
    // The accelerometer describes the end of this interval. Correct the
    // prediction there, or each lid turn advances twice during the blend.
    const t = dt * rad;
    const px = x + (y*w-z*v)*t, py = y + (z*u-x*w)*t, pz = z + (x*v-y*u)*t;
    this.up = unit([
      px + blend*(a[0]/g-px),
      py + blend*(a[1]/g-py),
      pz + blend*(a[2]/g-pz),
    ]);
    // Yaw has no absolute reference on a six-axis IMU. Let it return
    // gradually rather than integrating gyro bias into a permanent offset.
    const turn = dot(rate, this.up);
    this.yaw = limit(this.yaw * Math.exp(-dt / 1.6) + (Math.abs(turn) > .65 ? turn*t : 0), .72);
    const residual = (i: number) => {
      const d = a[i] / g - this.up[i];
      return this.up[i] + (Math.abs(d) < .035 ? 0 : 1.25 * limit(d, 2.3));
    };
    const force: Vec = options?.orientationOnly ? this.up : [residual(0), residual(1), residual(2)];
    // Reverse the depth axis after calibration. Changing the raw Z reading
    // would also change the neutral frame when the board lies flat.
    const depth = options?.invertGravityDepth ? -1 : 1;
    const roll = dot(this.up, this.right), pitch = dot(this.up, this.forward);
    this.set(-13*this.yaw - 7*roll, (options?.invertViewPitch ? -9 : 9)*pitch,
      -19*dot(force, this.right), -14*dot(force, this.neutral), -depth*19*dot(force, this.forward));
    return true;
  }

  look(x: number, y: number) {
    this.manual = [limit(9*x,8.2), limit(-6*y,5.5), 0, -14, 0];
  }

  // Drag the empty room to try tilt and parallax without a sensor.
  tilt(x: number, y: number) {
    const k = Math.max(1, Math.hypot(x, y));
    this.manual = [8*x/k, -5*y/k, 18*x/k, -14*Math.sqrt(Math.max(.02, 1-x*x-y*y)), 18*y/k];
  }

  // Sensor samples keep arriving during a drag. Resume that pose without
  // treating the board's release angle as a new neutral position.
  releaseManual() {
    this.manual = undefined;
  }

  // Project a deeper box about the plane of the screen. A point d behind
  // the glass follows the eye by d / (distance / gain + d). At d = 0 its
  // image never moves. Sensor fusion still uses the measured eye distance.
  get projectionDistance() { return this.distance / this.parallax; }

  projection(height: number) {
    const d = this.projectionDistance, y = this.pose[1];
    const fov = (Math.atan((height/2-y)/d) + Math.atan((height/2+y)/d)) / rad;
    return { fov, depth: this.nativeDepth * this.parallax };
  }

  adjustParallax(direction: -1 | 0 | 1) {
    const tenths = Math.round(this.desiredParallax * 10);
    this.desiredParallax = direction === 0 ? 1 : Math.max(5, Math.min(25, tenths + direction)) / 10;
  }

  private set(x: number, y: number, gx: number, gy: number, gz: number) {
    const next = [limit(x, 8.2), limit(y, 5.5), limit(gx, 36), limit(gy, 36), limit(gz, 36)];
    for (let i = 0; i < next.length; i++) {
      if (Math.abs(next[i] - rest[i]) < .085) next[i] = rest[i];
      if (Math.abs(next[i] - this.target[i]) > .04 || next[i] === rest[i]) this.target[i] = next[i];
    }
  }

  private destination(i: number) {
    if (this.manual) return this.manual[i];
    if (!this.eye || i >= 2) return this.target[i];
    return limit(this.eye[i] - this.bias[i], 32);
  }

  private get depth() { return Math.max(4, this.eye?.[2] ?? this.fallbackDistance); }
  get moving() {
    // A draw can land exactly on a gyro sample while the lid is turning.
    if (this.eye && !this.manual && this.turns.at(-1)?.end === this.last) return true;
    return this.parallax !== this.desiredParallax || this.pending.some(v => v !== 0) || this.distance !== this.depth ||
      this.pose.some((v, i) => v !== this.destination(i));
  }

  // Exact critically damped response for a constant target over this frame.
  // A new camera fix changes acceleration without a sudden jump in speed.
  private correct(i: number, value: number, target: number, dt: number) {
    const rate = i === 2 ? 32 : 44; // Monocular depth is noisier than x/y.
    const error = value - target;
    const decay = Math.exp(-rate * dt);
    const delta = (this.correctionRate[i] + rate * error) * dt;
    this.correctionRate[i] = (this.correctionRate[i] - rate * delta) * decay;
    if (Math.abs(error) < .002 && Math.abs(this.correctionRate[i]) < .05) {
      this.correctionRate[i] = 0;
      return target;
    }
    return target + (error + delta) * decay;
  }

  advance(dt: number, time: number) {
    if (time - this.last > .5 && this.last !== -Infinity) this.resetSensor();
    const change = this.desiredParallax - this.parallax;
    this.parallax = Math.abs(change) < .0002 ? this.desiredParallax : this.parallax + change * (1 - Math.exp(-dt * 20));
    const eye = !this.manual && this.eye;
    for (let i = eye ? 2 : 0; i < this.pose.length; i++) {
      const target = this.destination(i), diff = target - this.pose[i];
      const rate = i >= 2 ? 27 : 14;
      this.pose[i] = Math.abs(diff) < .008 ? target : this.pose[i] + diff * (1 - Math.exp(-dt * rate));
    }
    if (!eye) {
      this.clearPrediction();
      const diff = this.depth - this.distance;
      this.distance = Math.abs(diff) < .01 ? this.depth : this.distance + diff * (1 - Math.exp(-dt * 16));
      return;
    }

    // Apply measured rotation immediately. Smooth the remaining optical
    // error against a moving target about one camera frame in the past.
    // Bound the prediction to 80 ms and fade it out if the camera stalls.
    const age = time - this.captured;
    const lead = Math.max(0, Math.min(age - .04, .08, .20 - age));
    for (let i = 0; i < 2; ++i) {
      const target = this.destination(i) + lead * this.headRate[i];
      this.pose[i] = limit(this.correct(i, this.pose[i] + this.pending[i], target, dt), 32);
    }
    const depth = this.depth + lead * this.headRate[2];
    this.distance = Math.max(4, this.correct(2, this.distance + this.pending[2], depth, dt));
    this.pending.fill(0);

    // The gyro and the panel run at different rates. Fill only the gap
    // from the newest sample to this presentation, then undo that preview
    // before integrating the next real sample. Never feed it to gravity.
    const turn = this.turns.at(-1);
    const gap = time - this.last;
    const preview = Math.min(age, gap, .018, (.054 - gap) / 2);
    if (turn?.end === this.last && preview > 0) {
      const p = this.rotated(eye, turn, preview);
      for (let i = 0; i < 2; ++i) {
        const shown = limit(this.pose[i] + (p[i] - eye[i]), 32);
        this.pending[i] = this.pose[i] - shown;
        this.pose[i] = shown;
      }
      const shown = Math.max(4, this.distance + (p[2] - eye[2]));
      this.pending[2] = this.distance - shown;
      this.distance = shown;
    }
  }
}

// The near plane is a scaled copy of the same physical opening for every
// eye position. Only the part of the world behind the screen has parallax.
export function aperture(width: number, height: number, x: number, y: number, distance: number, near: number) {
  const k = near / distance;
  return { left: (-width / 2 - x)*k, right: (width / 2 - x)*k,
    top: (height / 2 - y)*k, bottom: (-height / 2 - y)*k };
}

// A virtual IMU mounted upright on the screen. The gyroscope measures the
// derivative of the same rotations as the accelerometer. There are no
// scripted camera moves, forces or object paths in the simulation.
export function simulatedSample(t: number) {
  const ease = (start: number, duration: number) => {
    const u = Math.max(0, Math.min(1, (t-start)/duration));
    return [u*u*(3-2*u), 6*u*(1-u)/duration];
  };
  const [, da] = ease(.15, 1.45), [b, db] = ease(1.6, 1.65);
  const [c, dc] = ease(2.1, 1.15), [d, dd] = ease(4.15, 1.75);
  const [e, de] = ease(6.8, 1.1), [f, df] = ease(7.95, 1.55);
  const yawRate = -26*da + 29*db - 13*dd + 10*df;
  const roll = (-38*c + 79*d - 48*e + 7*f)*rad;
  const rollRate = -38*dc + 79*dd - 48*de + 7*df;
  const pitch = (-7*b + 26*c - 31*d + 12*f)*rad;
  const pitchRate = -7*db + 26*dc - 31*dd + 12*df;
  const x = Math.sin(roll), y = Math.cos(roll)*Math.cos(pitch), z = -Math.cos(roll)*Math.sin(pitch);
  // A short downward snap and catch. Gravity still acts during both.
  const bump = (time: number) => Math.exp(-(((t-time)/.084)**2));
  return { accel: [g*x, g*y + 23*(bump(7.51)-bump(7.15)), g*z],
    gyro: [yawRate*x + pitchRate, yawRate*y + rollRate*Math.sin(pitch), yawRate*z + rollRate*Math.cos(pitch)] };
}
