import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Alignment, Sweep, readLens, saveLens } from "./calibration.ts";
import { Motion, aperture } from "./motion.ts";

const baseline = 18.8, scale = 1.08, focal = .91, lag = .048;
const axis = [-.8, 0, .6];
const angle = t => .18*Math.sin(2.3*t) - .035*Math.sin(4.6*t);
function sweep({ noise = 0, turn = angle, bias = 0, gap = false, drift = 0,
  skew = 0, zNoise = 0, delay = lag } = {}) {
  const test = new Sweep([0,9.81,0]);
  for (let i=0; i<=600; ++i) {
    const time = i/100;
    const speed = i ? (turn(time)-turn(time-.01))*18000/Math.PI : 0;
    test.rates.push({ time, rate: axis.map((x,k) => x*speed + noise*.09*Math.sin(21*k+i)) });
    if (i%4 || (gap && time>2 && time<3)) continue;
    const a = turn(time-delay);
    // Rigid camera rotating around a known hinge. The viewer is 12 cm
    // above it and the tracker misestimates both head size and focal length.
    const y = 12*Math.cos(a) + 57*Math.sin(a) - baseline;
    const z = 57*Math.cos(a) - 12*Math.sin(a);
    test.frames.push({time,pivot:[drift*time, y/scale + noise*.12*Math.sin(i),
      z/(scale*focal) + (noise*.43+zNoise)*Math.sin(i*3.7) + bias*time + skew*Math.sin(a)]});
  }
  return test;
}

test("a two-way lid sweep recovers mounting, effective focal length, head scale and residual delay", () => {
  for (const noise of [0,1]) {
    const r = sweep({noise}).solve(baseline);
    assert.equal(typeof r, "object", String(r));
    assert.ok(Math.abs(r.lens.scale-scale)<.025);
    assert.ok(Math.abs(r.lens.focal-focal)<.01);
    assert.ok(Math.abs(r.lens.lag-lag)<=.0041);
    assert.ok(r.lens.axis.every((v,k) => Math.abs(v-axis[k])<.002));
  }
});

test("weak, one-way, intermittent and non-rigid sweeps cannot overwrite a good fit", () => {
  for (const opts of [{turn:()=>0}, {turn:t=>angle(t)*.15}, {turn:t=>t*.06},
    {gap:true}, {drift:1}, {bias:2}])
    assert.equal(typeof sweep(opts).solve(baseline), "string", JSON.stringify(opts));
  const mixed = sweep();
  mixed.rates.forEach(({rate},i) => rate[1] = 17*Math.sin(i/50));
  assert.equal(typeof mixed.solve(baseline), "string");
});

test("the profile stores only fitted constants and rejects malformed calibration", t => {
  const dir = mkdtempSync(join(tmpdir(), "room-lens-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,"sub/lens.json"), {lens} = sweep({noise:1}).solve(baseline);
  saveLens(path,lens);
  assert.deepEqual(readLens(path),lens);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path))).sort(),["axis","focal","lag","scale","up"]);
  assert.throws(() => saveLens(path,{...lens,focal:NaN}));
  assert.deepEqual(readLens(path),lens);
  for (const bad of [{...lens,axis:[1,1,0]},{...lens,lag:2},{...lens,up:lens.axis},null]) {
    writeFileSync(path, JSON.stringify(bad));
    assert.equal(readLens(path),undefined);
  }
  saveLens(path);
  assert.equal(readLens(path),undefined);
});

function play(alignment, data, start) {
  for (let i=0; i<=80; ++i) {
    const t = start+i/100;
    if (i%4===0) alignment.camera(t,[0,-6,56]);
    alignment.sample(t,[0,9.81,0],[0,0,0]);
  }
  let j = 0;
  for (const {time,rate} of data.rates) {
    const t = start+.81+time;
    if (data.frames[j]?.time === time) alignment.camera(t,data.frames[j++].pivot);
    alignment.sample(t,[0,9.81,0],rate);
  }
  alignment.sample(start+6.83,[0,9.81,0],[0,0,0]);
}

test("noisy webcam depth cannot veto an accurate projection FOV during the guide", () => {
  for (const opts of [{skew:4}, {skew:10,noise:1}, {zNoise:3}, {skew:7, delay:.176}]) {
    for (const prior of [undefined,sweep().solve(baseline).lens]) {
      const saved = [];
      const a = new Alignment(baseline,prior,(lens,mode) => saved.push({lens,mode}));
      a.start(0);
      play(a,sweep(opts),0);
      const result = a.guide(7);
      assert.equal(result,undefined,JSON.stringify({opts,result}));
      assert.equal(saved.length,1);
      assert.equal(saved[0].mode,"projection");
      assert.ok(Math.abs(a.lens.focal-focal)<.02, JSON.stringify(a.lens));
      assert.equal(a.lens.scale,prior?.scale ?? 1);
      assert.ok(Math.abs(a.lens.lag-(opts.delay ?? lag))<.009);
    }
  }
});

test("the guide times out, accepts a full sweep, keeps a good result on retry and cancels", () => {
  const saved = [];
  const a = new Alignment(baseline,undefined,(lens,mode) => saved.push({lens,mode}));
  a.start(0);
  assert.match(a.guide(9).detail,/sensor/);
  assert.equal(a.guiding,false);
  a.start(10);
  play(a,sweep(),10);
  assert.equal(a.guide(17),undefined);
  assert.equal(saved.length,1);
  assert.equal(saved[0].mode,"full");
  assert.ok(Math.abs(saved[0].lens.scale-scale)<.025);
  a.start(18);
  play(a,sweep({gap:true}),18);
  assert.match(a.guide(25).title,/unchanged/);
  assert.equal(a.lens,saved[0].lens);
  a.start(26);
  a.cancel();
  assert.equal(a.guide(27),undefined);
  assert.equal(saved.length,1);
});

test("passive calibration only nudges an existing, consistent profile", () => {
  const saved = [];
  const a = new Alignment(baseline,undefined,(lens,mode) => saved.push({lens,mode}));
  play(a,sweep(),0);
  assert.equal(saved.length,0);
  const original = {...sweep().solve(baseline).lens, focal:focal+.03};
  a.lens = original;
  play(a,sweep({noise:1}),10);
  assert.equal(saved.length,1);
  assert.equal(saved[0].mode,"refine");
  assert.ok(Math.abs(a.lens.focal-(focal+.027))<.001);
  assert.equal(a.lens.up,original.up);
  assert.equal(a.lens.axis,original.axis);
  play(a,sweep({drift:1}),81);
  assert.equal(saved.length,1);
  const wrong = sweep();
  for (const f of wrong.frames) f.pivot[2] *= .85;
  play(a,wrong,160);
  assert.equal(saved.length,1);
});

test("calibrated vertical FOV follows the eye, with the front pane pinned through a delayed tilt", () => {
  const {lens} = sweep().solve(baseline);
  const m = new Motion(288,180);
  const g = 9.81, factor = 20/28.8, hinge = baseline/2;
  m.setLens(lens);
  const tilt = t => Math.max(0,Math.min(.25,t-1));
  const pivot = a => [0, (12*Math.cos(a)+57*Math.sin(a)-baseline)/scale,
    (57*Math.cos(a)-12*Math.sin(a))/(scale*focal)];
  for (let i=0; i<=210; ++i) {
    const t = i/100, a = tilt(t);
    const rate = (a-tilt(t-.01))*18000/Math.PI;
    const accel = [.6*g*Math.sin(a), g*Math.cos(a), .8*g*Math.sin(a)];
    m.sample({accel,gyro:axis.map(v=>v*rate)},t);
    if (i%4===0) m.track(pivot(tilt(t-.088)),t-.04,1.13);
    m.advance(.01,t);
    if (t<1) continue;
    const v = 12 + scale*1.96, z = 57 - scale*6.26;
    const eye = v*Math.cos(a)+z*Math.sin(a)-hinge;
    const d = z*Math.cos(a)-v*Math.sin(a);
    assert.ok(Math.abs(m.pose[1]/factor-eye)<.04);
    assert.ok(Math.abs(m.distance/factor-d)<.04);
    const apertureHeight = 12.5;
    const f = aperture(20,apertureHeight,m.pose[0],m.pose[1],m.projectionDistance,.1);
    const glassY = (.1*(apertureHeight/2-m.pose[1])/m.projectionDistance-f.bottom)/(f.top-f.bottom);
    assert.ok(Math.abs(glassY-1)<1e-8);
    const wallY = (-.1*m.pose[1]/(m.projectionDistance+16)-f.bottom)/(f.top-f.bottom);
    assert.ok(Math.abs(wallY-(.5+eye*40/(d+40)/18))<.002);
    const result = m.projection(apertureHeight);
    assert.equal(result.depth,40);
    assert.ok(Math.abs(result.fov - (Math.atan(f.top/.1)-Math.atan(f.bottom/.1))*180/Math.PI)<.01);
  }
  const far = m.projection(12.5).fov;
  for (let i=211; i<=300; ++i) {
    m.track([0,-7,42],i/100,1.13);
    m.advance(.01,i/100);
  }
  assert.ok(m.projection(12.5).fov>far);
});
