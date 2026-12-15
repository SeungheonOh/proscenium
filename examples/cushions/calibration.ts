import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Vec = [number, number, number];
export type Lens = {
  axis: Vec; up: Vec; // positive hinge rotation and upright reference in IMU coordinates
  scale: number;     // person-specific multiplier for the reference head
  focal: number;     // correction to the webcam's nominal focal length
  lag: number;       // seconds of residual delay after capture timestamping
};
type Reading = { time: number; rate: Vec };
type Exposure = { time: number; pivot: Vec };
type Row = Exposure & { c: number; s: number };
const rad = Math.PI / 180;
const early = -.08, late = .20;
const dot = (a: Vec, b: Vec) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
function unit(v: Vec): Vec {
  const length = Math.hypot(...v) || 1;
  return [v[0]/length,v[1]/length,v[2]/length];
}
const normal = (v: Vec) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  && Math.abs(dot(v,v)-1) < .001;

function plausible(p: Lens) {
  return p && normal(p.axis) && normal(p.up) && Math.abs(dot(p.axis,p.up)) < .001 &&
    Number.isFinite(p.focal) && p.focal >= .68 && p.focal <= 1.42 &&
    Number.isFinite(p.scale) && p.scale >= .74 && p.scale <= 1.30 &&
    Number.isFinite(p.lag) && p.lag > early && p.lag < late;
}

// Never reuse a result across a different panel, IMU mounting configuration
// or webcam mode. Only the fitted coefficients leave the rolling buffer.
export function lensFile(width: number, height: number) {
  const env = process.env;
  const key = JSON.stringify([1, width, height, env.ROOM_SERIAL, env.ROOM_ANGLE,
    env.ROOM_CAMERA, env.ROOM_CAMERA_DFOV, env.ROOM_FACE_MODEL]);
  const id = createHash("sha256").update(key).digest("hex").slice(0,16);
  return join(env.XDG_STATE_HOME || join(homedir(), ".local/state"), "proscenium", "room-" + id + ".json");
}

export function readLens(file: string): Lens | undefined {
  try {
    const p = JSON.parse(readFileSync(file, "utf8"));
    if (plausible(p)) return p;
  } catch { /* First run or an incomplete profile. Use the nominal lens. */ }
}

export function saveLens(file: string, p?: Lens) {
  if (!p) return rmSync(file, { force: true });
  if (!plausible(p)) throw new Error("Invalid lens calibration");
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify(p) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// The vertical trace alone gives the tilt direction, timing and viewing
// distance in reference-head units. Fit v + offset = height cos + arm sin.
// This uses the large vertical swing, independently of the much smaller
// change in monocular depth that identifies a person's head scale.
function pitch(frames: Row[], times: Reading[], angles: number[], lag: number, offset: number) {
  let cc=0, ss=0, cs=0, cy=0, sy=0, yy=0, j=1;
  for (const frame of frames) {
    const t = frame.time - lag;
    while (j+1 < times.length && times[j].time < t) ++j;
    const f = (t - times[j-1].time) / (times[j].time - times[j-1].time);
    const a = angles[j-1] + f * (angles[j] - angles[j-1]);
    const c = frame.c = Math.cos(a), s = frame.s = Math.sin(a);
    const y = frame.pivot[1] + offset;
    cc += c*c; cs += c*s; ss += s*s; cy += c*y; sy += s*y; yy += y*y;
  }
  const det = cc*ss - cs*cs;
  const height = (cy*ss - sy*cs)/det, arm = (sy*cc - cy*cs)/det;
  const error = Math.sqrt(Math.max(0, (yy - height*cy - arm*sy)/frames.length));
  return { height, arm, error, lag };
}

// Rotate the observed pivot back about the hinge. After dividing by the
// unknown personal scale, the two coordinates must be constant over time:
//   (v + baseline/scale) cos(a) - z focal sin(a)
//   (v + baseline/scale) sin(a) + z focal cos(a)
// Subtract the means to eliminate the unknown stationary head position.
// This leaves just two linear unknowns, focal and baseline/scale.
function fit(rows: Row[]) {
  let cc = 0, ss = 0, cy = 0, sy = 0, cz = 0, sz = 0;
  for (const { c,s,pivot: [,v,z] } of rows) {
    cc += c; ss += s; cy += c*v; sy += s*v; cz += c*z; sz += s*z;
  }
  const n = rows.length;
  let aa = 0, ab = 0, bb = 0, ay = 0, by = 0, yy = 0;
  function add(a: number, b: number, y: number, weight: number) {
    aa += weight*a*a; ab += weight*a*b; bb += weight*b*b;
    ay += weight*a*y; by += weight*b*y; yy += weight*y*y;
  }
  for (const { c,s,pivot: [,v,z] } of rows) {
    add(sz/n-s*z, c-cc/n, cy/n-c*v, 1);
    add(c*z-cz/n, s-ss/n, sy/n-s*v, .25); // Monocular depth is noisier.
  }
  const det = aa*bb - ab*ab;
  const focal = (ay*bb - by*ab)/det;
  const offset = (by*aa - ay*ab)/det;
  const error = Math.sqrt(Math.max(0, (yy - focal*ay - offset*by)/n));
  return { focal, offset, error };
}

export class Sweep {
  rates: Reading[] = [];
  frames: Exposure[] = [];
  up: Vec;

  constructor(up: Vec) { this.up = unit(up); }

  // A hinge should excite just one gyro axis. Start with the strongest
  // reading, then refine it with the full sweep and remove vertical roll.
  private rotation() {
    const peak = this.rates.reduce((a,b) => dot(a.rate,a.rate) > dot(b.rate,b.rate) ? a : b).rate;
    const sum: Vec = [0,0,0];
    let total = 0;
    for (const { rate } of this.rates) {
      const w = dot(rate,peak);
      total += dot(rate,rate);
      for (let k=0; k<3; ++k) sum[k] += rate[k]*w;
    }
    const vertical = dot(sum,this.up);
    const axis = unit(sum.map((x,i) => x - vertical*this.up[i]) as Vec);
    let energy = 0, angle = 0, min = 0, max = 0, travel = 0;
    const angles = this.rates.map(({ rate, time }, i) => {
      const speed = dot(rate,axis);
      const dt = i ? time-this.rates[i-1].time : 0;
      const delta = Math.abs(speed) < .65 ? 0 : speed*dt*rad;
      energy += speed*speed;
      angle += delta;
      travel += Math.abs(delta);
      min = Math.min(min,angle);
      max = Math.max(max,angle);
      return angle;
    });
    return { axis, angles, span: (max-min)/rad, travel: travel/rad, quality: energy/total };
  }

  solve(baseline: number, previousScale = 1): { lens: Lens; error: number; fovOnly: boolean } | string {
    const times = this.rates;
    if (times.length < 120 || times.some(({time},i) => i && (time <= times[i-1].time || time-times[i-1].time > .10)))
      return "Check the motion sensor and try again.";
    const { axis, angles, span, travel, quality } = this.rotation();
    if (!(span >= 11 && travel > span*1.55)) return "Tilt farther, then bring the lid back.";
    if (quality < .95 || span > 55) return "Keep the laptop base still as you tilt.";
    const frames = this.frames.filter(f => f.time >= times[0].time + late && f.time <= times.at(-1)!.time + early);
    if (frames.length < 45 || frames.at(-1)!.time - frames[0].time < 4 ||
        frames[0].time-times[0].time > .55 || times.at(-1)!.time-frames.at(-1)!.time > .45 ||
        frames.some(({time},i) => i && time-frames[i-1].time > .65))
      return "Keep your face in view through the tilt.";
    const x = frames.reduce((sum,f) => sum + f.pivot[0], 0)/frames.length;
    const rows = frames.filter(f => Math.abs(f.pivot[0]-x) <= 1.6).map(f => ({...f, c:0, s:0}));
    if (rows.length < frames.length*.93)
      return "Hold your head still and move only the lid.";
    const offset = baseline / previousScale;
    let best = pitch(rows,times,angles,0,offset);
    for (let ms=early*1000; ms<=late*1000; ms+=4) {
      const trial = pitch(rows,times,angles,ms/1000,offset);
      if (trial.error < best.error) best = trial;
    }
    if (best.lag === early || best.lag === late) return "Camera timing varied. Try an even tilt.";
    if (best.arm < 0) {
      for (let i=0; i<angles.length; ++i) angles[i] *= -1;
      for (let i=0; i<3; ++i) axis[i] = 0 - axis[i];
    }
    const { height, arm, error, lag } = pitch(rows,times,angles,best.lag,offset);
    if (!(error < Math.min(1.25, .10*arm*span*rad)))
      return "Head motion and lid tilt did not match.";
    // Compare measured depth with the distance predicted by the arc.
    // A biased depth slope can make head scale unobservable even while
    // the focal correction is precise. Keep the last scale in that case.
    const ratios = rows.map(({c,s,pivot}) => (arm*c-height*s)/pivot[2]);
    const sorted = ratios.toSorted((a,b) => a-b);
    const focal = sorted[Math.floor(sorted.length/2)];
    const k = Math.floor(ratios.length/3), trim = Math.floor(ratios.length*.1);
    let drift = 0;
    for (let i=0; i<k; ++i) drift += ratios[i]-ratios[ratios.length-k+i];
    if (Math.abs(drift) > .10*k*focal || sorted[sorted.length-1-trim] - sorted[trim] > .18*focal)
      return "Viewing distance changed during the tilt.";
    const full = fit(rows.filter((_,i) => Math.abs(ratios[i]-focal) < .10*focal));
    const lens = { axis, up: this.up, scale: baseline/full.offset, focal: full.focal, lag };
    if (span >= 14 && plausible(lens) && full.error < .85 && Math.abs(focal-full.focal) < .04)
      return { lens, error: full.error, fovOnly:false };
    const projection = { ...lens, scale:previousScale, focal };
    if (!plausible(projection)) return "Lens estimate out of range. Try a wider tilt.";
    return { lens:projection, error, fovOnly:true };
  }
}

const seconds = 6;
export type Guide = { title: string; detail: string; progress?: number };
type Apply = (lens: Lens, mode: "full" | "projection" | "refine") => void;

// The first fit is guided. Later, an ordinary lid adjustment may refine
// a known lens, but must never redefine the mount or the neutral pose.
export class Alignment {
  private started?: number;
  private sweep?: Sweep;
  private quiet?: number;
  private last = -Infinity;
  private seen = -Infinity;
  private next = 0;
  private baseline: number;
  private apply: Apply;
  lens?: Lens;

  constructor(baseline: number, lens: Lens | undefined, apply: Apply) {
    this.baseline = baseline;
    this.lens = lens;
    this.apply = apply;
  }

  get guiding() { return this.started !== undefined; }

  start(time: number) {
    this.cancel();
    this.started = time;
  }

  cancel() {
    this.started = this.quiet = this.sweep = undefined;
    this.seen = this.last = -Infinity;
  }

  camera(time: number, pivot: Vec) {
    this.seen = time;
    if (this.sweep && this.sweep.frames.length < 500) this.sweep.frames.push({time,pivot});
  }

  sample(time: number, accel: Vec, rate: Vec) {
    if (!this.guiding && (!this.lens || time < this.next)) return;
    if (time - this.last > .1) this.quiet = undefined;
    this.last = time;
    if (!this.sweep) {
      const speed = Math.hypot(...rate);
      const ready = this.quiet !== undefined && time-this.quiet > .6 && time-this.seen < .25;
      if (ready && (this.guiding ? speed < 2 : speed >= 2)) {
        this.sweep = new Sweep(accel);
      } else {
        if (speed >= 2 || Math.abs(Math.hypot(...accel)-9.81) > .6) this.quiet = undefined;
        else this.quiet ??= time;
        return;
      }
    }
    const readings = this.sweep.rates;
    if (readings.length < 1500) readings.push({ time, rate });
    if (this.guiding || time-readings[0].time < seconds || !this.lens) return;
    const result = this.sweep.solve(this.baseline,this.lens.scale);
    this.next = time + 60;
    this.cancel();
    if (typeof result === "string" || result.fovOnly || result.error > .35) return;
    const p = this.lens, q = result.lens;
    if (dot(p.axis,q.axis) < .998 || Math.abs(p.scale-q.scale) > .05 ||
        Math.abs(p.focal-q.focal) > .04 || Math.abs(p.lag-q.lag) > .025) return;
    this.lens = { ...p, scale: p.scale + .1*(q.scale-p.scale), focal: p.focal + .1*(q.focal-p.focal),
      lag: p.lag + .1*(q.lag-p.lag) };
    this.apply(this.lens, "refine");
  }

  // Called at the guide's refresh rate, independently of device arrivals.
  guide(time: number): Guide | undefined {
    if (this.started === undefined) return;
    if (!this.sweep) {
      const missing = time-this.last > .25 ? "Check the motion sensor." :
        time-this.seen > .35 ? "Face the webcam." : "Keep the lid steady.";
      if (time-this.started < 8) return { title: "Hold still", detail: time-this.started < .5 ?
        "Face the screen and keep the lid steady." : missing, progress: 0 };
      this.cancel();
      return { title: "Calibration unchanged", detail: missing };
    }
    const elapsed = time-this.sweep.rates[0].time;
    if (elapsed < seconds) return { title: "Tilt the lid back and forth",
      detail: time-this.seen > .4 ? "Bring your face back into view." :
        "Keep your head still. Tilt about 10° each way.", progress: elapsed/seconds };
    const result = time-this.last > .25 ? "Check the motion sensor and try again." :
      this.sweep.solve(this.baseline,this.lens?.scale);
    this.next = time + 60;
    this.cancel();
    if (typeof result === "string") return { title: "Calibration unchanged", detail: result };
    this.lens = result.lens;
    this.apply(this.lens, result.fovOnly ? "projection" : "full");
  }
}
