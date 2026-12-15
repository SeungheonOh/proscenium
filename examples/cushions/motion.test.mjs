import assert from "node:assert/strict";
import test from "node:test";
import { Motion, aperture, simulatedSample } from "./motion.ts";
import { aspect, depth, ledge, ready, Room, room, size, step } from "./physics.ts";
import { calibrate } from "./zero.mjs";

const g = 9.80665, level = [0,0,0,-14,0];
const upright = { accel: [0,g,0], gyro: [0,0,0] };
function feed(motion, packet, start = 0, frames = 60) {
  for (let i = 0; i < frames; i++) {
    const t = (start+i)/60;
    assert.ok(motion.sample(packet, t));
    motion.advance(1/60, t);
  }
}

test("serial calibration ignores startup motion and keeps the mounting angle", () => {
  const correct = calibrate();
  const flat = { accel: [0,0,10.2], gyro: [.31,-3.15,.47], angle: 90 };
  for (let i = 0; i < 24; ++i) assert.equal(correct(flat), undefined);
  assert.equal(correct({ ...flat, gyro: [0,40,0] }), undefined);
  for (let i = 0; i < 29; ++i) assert.equal(correct(flat), undefined);
  const still = correct(flat);
  assert.equal(still.angle, 90);
  assert.ok(Math.abs(still.accel[2] - g) < 1e-6);
  assert.deepEqual(still.gyro, [0,0,0]);
  const m = new Motion();
  feed(m,still);
  assert.equal(m.moving, false);
  assert.deepEqual(m.pose,level);
  const turn = correct({ ...flat, gyro: [.31,-3.15,45.47] });
  assert.deepEqual(turn.gyro, [0,0,45]);
  feed(m,turn,60,30);
  assert.ok(m.pose[0] < -3);
});

test("a sustained tilt after calibration keeps changing gravity", () => {
  const m = new Motion(), correct = calibrate();
  let rest;
  for (let i = 0; i < 30; i++) rest = correct(upright);
  feed(m, rest);
  for (let i = 60; i < 240; ++i) {
    const p = correct({ ...upright, accel: [.6*g,.8*g,0] });
    feed(m,p,i,1);
  }
  assert.ok(m.pose[2] < -10);
  assert.ok(m.pose[0] < -3);
});

test("the same screen opening stays fixed as the eye moves", () => {
  const project = (eyeX, eyeY, x, y, depth, distance = 15) => {
    const f = aperture(20, 11.25, eyeX, eyeY, distance, .1);
    const k = .1 / (distance+depth);
    return [((x-eyeX)*k-f.left)/(f.right-f.left), ((y-eyeY)*k-f.bottom)/(f.top-f.bottom)];
  };
  for (const [x,y] of [[0,0], [-7,3], [5,-4]]) {
    for (const d of [10.2,15,21.75]) {
      for (const v of project(x,y,10,5.625,0,d)) assert.ok(Math.abs(v-1)<1e-12);
      for (const v of project(x,y,-10,-5.625,0,d)) assert.ok(Math.abs(v)<1e-12);
    }
  }
  const shift = depth => project(5,0,0,0,depth)[0]-.5;
  assert.ok(shift(16)>shift(4) && shift(4)>0);
});

test("turning the lid moves the back wall farther, with the glass pinned through the camera handoff", () => {
  const m = new Motion(288,180);
  const scale = 20/28.8;
  const hinge = 9.4;
  const viewer = a => [0, hinge*Math.cos(a)+50*Math.sin(a)-2*hinge, 50*Math.cos(a)-hinge*Math.sin(a)];
  const project = (y, behind) => {
    const d = m.projectionDistance, eye = m.pose[1];
    const f = aperture(20,12.5,0,eye,d,.1);
    return ((y-eye)*.1/(d+behind)-f.bottom)/(f.top-f.bottom);
  };
  const pinned = () => {
    assert.ok(Math.abs(project(6.25,0)-1) < 1e-10);
    assert.ok(Math.abs(project(-6.25,0)) < 1e-10);
  };
  m.track(viewer(0),0);
  feed(m,upright);
  for (let i=0;i<12;++i) {
    const a = (i+1)*Math.PI/180;
    m.sample({accel:[0,g*Math.cos(a),-g*Math.sin(a)],gyro:[60,0,0]},1+i/60,{orientationOnly:true});
    m.advance(1/60,1+i/60);
    pinned();
  }
  const wall = project(0,16), angle = Math.PI/15;
  const [,v,d] = viewer(angle);
  assert.ok(Math.abs(m.distance - d*scale) < 1e-8);
  const baseline = (v+hinge)*23.04/(d+23.04)/18;
  assert.ok(wall-.5 > baseline*1.3);
  assert.ok(project(0,.25)-.5 < (wall-.5)*.03);
  m.track(viewer(angle),1.2);
  for (let i=0;i<60;++i) m.advance(1/60,1.2+i/60);
  assert.ok(Math.abs(project(0,16)-wall) < 1e-8);
  const gravity = m.pose.slice(2);
  for (const direction of [1,-1,0]) {
    const before = project(0,16);
    m.adjustParallax(direction);
    assert.ok(m.moving);
    for (let i=0;i<90;++i) {
      m.advance(1/60,2.2+i/60);
      pinned();
    }
    if (direction === 0) assert.ok(Math.abs(project(0,16) - .5 - baseline) < 1e-8);
    else assert.ok((project(0,16)-before)*direction > 0);
    assert.deepEqual(m.pose.slice(2),gravity);
    assert.ok(!m.moving);
  }
});

test("absolute camera positions settle without a tilt offset and fall back smoothly", () => {
  const m = new Motion(200, 152); // One unit per cm, lens 8 cm above centre.
  for (const packet of [null, [7,1,0], [0,0,NaN], [-1,3,-40], [0,Infinity,20]]) {
    assert.equal(m.track(packet), false);
  }
  assert.ok(m.track([0,-8,50]));
  feed(m,upright);
  assert.deepEqual(m.pose,level);
  assert.equal(m.distance,50);
  m.track([0,-8,40]); // Lean in, still at the same x/y.
  feed(m,upright,60);
  assert.equal(m.distance,40);
  assert.deepEqual(m.pose,level);
  m.track([4,-6,40]);
  feed(m,upright,120);
  assert.deepEqual(m.pose,[4,2,0,-14,0]);
  const tilt = { ...upright, accel: [.6*g,.8*g,0] };
  feed(m,tilt,180,120);
  const tilted = m.pose.slice(0,2);
  assert.deepEqual(tilted, [4,2]);
  assert.ok(m.pose[2] < -10);
  m.untrack();
  m.advance(1/60,5);
  assert.ok(m.pose[0] > 0 && m.pose[0] < tilted[0]);
  feed(m,tilt,301);
  assert.ok(m.pose[0] < -3);
  assert.equal(m.distance,40);
  m.track([4,-6,40]);
  feed(m,tilt,361);
  assert.deepEqual(m.pose.slice(0,2),tilted);
  m.untrack(true);
  m.track([4,-6,40]);
  feed(m,tilt,421);
  assert.deepEqual(m.pose.slice(0,2),[0,0]);
  assert.equal(m.distance,40);
});

test("view pitch can reverse independently of gravity, yaw and roll", () => {
  for (const flat of [false,true]) {
    for (const tracked of [false,true]) {
      const a = new Motion(200,152), b = new Motion(200,152), c = new Motion(200,152);
      for (const m of [a,b,c]) {
        const accel = flat ? [0,0,g] : [0,g,0];
        const lean = flat ? [.2*g,-.6*g,.77*g] : [.2*g,.77*g,.6*g];
        const options = {orientationOnly:true, invertGravityDepth:m!==c, invertViewPitch:m===b};
        for (let i=0; i<120; i++) {
          const sample = {accel: i<30 ? accel : lean, gyro:[i>=30 && i<34 ? -160 : 0,0,0]};
          if (tracked && i < 30) m.track([1,-8,45], i/60);
          m.sample(sample,i/60,options);
          m.advance(1/60,i/60);
        }
      }
      if (tracked) {
        assert.ok(a.pose[1] < -7 && b.pose[1] > 7);
        assert.ok(a.distance > 45 && b.distance < 45);
      } else {
        assert.ok(a.pose[1] > 3 && b.pose[1] < -3);
        assert.equal(a.distance,b.distance);
      }
      assert.ok(a.pose[4] > 10 && c.pose[4] < -10);
      for (const i of [0,2,3,4]) assert.equal(a.pose[i],b.pose[i]);
      for (const i of [0,1,2,3]) assert.equal(a.pose[i],c.pose[i]);
      assert.equal(a.distance,c.distance);
    }
  }
});

test("dragging or clicking empty space keeps the sensor's calibration", () => {
  const m = new Motion();
  feed(m,upright);
  const pitch = { ...upright, accel: [0,.8*g,.6*g] };
  m.look(.25,.5);
  feed(m,pitch,60,120);
  assert.deepEqual(m.pose,[2.25,-3,0,-14,0]);
  m.releaseManual();
  feed(m,pitch,180);
  assert.ok(m.pose[1]>5 && m.pose[4]<-10);
  m.tilt(0,0);
  m.releaseManual();
  feed(m,pitch,240);
  assert.ok(m.pose[1]>5 && m.pose[4]<-10);
});

test("gyro yaw changes the view with a stationary face, without changing gravity", () => {
  const m = new Motion();
  m.track([0,0,50]);
  feed(m,upright);
  feed(m,{...upright,gyro:[0,70,0]},60,20);
  assert.ok(m.pose[0] < -2);
  assert.deepEqual(m.pose.slice(2),level.slice(2));
  const angle = 70 * 20 / 60 * Math.PI / 180;
  assert.ok(Math.abs(m.distance - 50*20/29*Math.cos(angle)) < 1e-8);
});

test("a moving laptop lid gives the same glass projection as a fixed viewer in real space", () => {
  const m = new Motion(288,180);
  const scale = 20/28.8, hinge = 9.4;
  const viewer = t => {
    const a = t * Math.PI/3; // 60 degrees per second around the bottom edge
    return [3, hinge*Math.cos(a) + 50*Math.sin(a) - 2*hinge, 50*Math.cos(a) - hinge*Math.sin(a)];
  };
  m.track(viewer(0), 0);
  feed(m,upright);
  for (let i=0; i<=20; ++i) {
    const t = i/100;
    m.sample({...upright, gyro:[i ? 60 : 0,0,0]}, 1+t);
    // A 20 Hz webcam with 60 ms capture-to-delivery latency.
    if (i%5 === 1) m.track(viewer(Math.max(0,t-.06)), 1+t-.06);
    m.advance(.01,1+t);
    const [x,v,d] = viewer(t);
    assert.ok(Math.abs(m.pose[0] - x*scale) < 1e-8);
    assert.ok(Math.abs(m.pose[1] - (v+hinge)*scale) < 1e-8);
    assert.ok(Math.abs(m.distance - d*scale) < 1e-8);
    const f = aperture(20,12.5,m.pose[0],m.pose[1],m.distance,.1);
    // Intersect the line from the physical eye to each test point with
    // the glass independently of Three's off-axis projection.
    for (const behind of [0, .4, 9, 23.04]) {
      const screen = (v+hinge) * behind/(d+behind);
      const projected = (-m.pose[1]*.1/(m.distance + behind*scale) - f.bottom)/(f.top-f.bottom);
      assert.ok(Math.abs(projected - (.5 + screen/18)) < 1e-8);
    }
  }
});

test("120 Hz presentation stays continuous between 30 Hz head and 104 Hz lid samples", () => {
  const m = new Motion(290,180);
  const hinge = 9.4, scale = 20/29;
  const sweep = t => Math.max(0, Math.min(t-1,1));
  const angle = t => sweep(t) * Math.PI/9;
  const viewer = t => [16 * sweep(t), hinge*Math.cos(angle(t)) + 50*Math.sin(angle(t)) - 2*hinge,
    50*Math.cos(angle(t)) - hinge*Math.sin(angle(t))];
  let exposure = 0, imu = 0;
  for (let i = 0; i <= 360; ++i) {
    const t = i / 120;
    while (imu / 104 <= t) {
      const u = imu++ / 104;
      const a = angle(u);
      const speed = (sweep(u) - sweep(u - 1/104)) * 104 * 20;
      m.sample({ accel:[0,g*Math.cos(a),-g*Math.sin(a)], gyro:[speed,0,0] }, u);
    }
    while (exposure / 30 + .054 <= t) {
      const u = exposure++ / 30;
      assert.ok(m.track(viewer(u),u));
    }
    const x = m.pose[0] / scale;
    m.advance(1/120,t);
    if (t > 1.4 && t < 2) {
      const [u,v,d] = viewer(t);
      const pan = m.pose[0] / scale;
      assert.ok(Math.abs((pan-x)*120 - 16) < .8, "lateral speed pulsed between exposures");
      assert.ok(pan <= u && u-pan < 1.6, "lateral delay exceeded 100 ms");
      assert.ok(Math.abs(m.pose[1]/scale - (v+hinge)) < .001);
      assert.ok(Math.abs(m.distance/scale - d) < .001);
    }
  }
  assert.ok(Math.abs(m.pose[0]/scale - 16) < .001);
  assert.equal(m.moving, false);
});

test("partial gyro turns expire without adding motion when a stream stops", () => {
  const m = new Motion(200,152);
  m.track([0,-8,50],0);
  feed(m,upright);
  m.sample({ ...upright, gyro:[0,60,0] },1);
  m.advance(1/120,1);
  const sample = m.pose[0];
  assert.ok(m.moving, "the renderer must stay awake between gyro samples");
  m.advance(1/120,1+1/120);
  assert.ok(m.pose[0] < sample);
  for (let i=2;i<=20;++i) m.advance(1/120,1+i/120);
  assert.ok(Math.abs(m.pose[0]-sample) < 1e-7);
  m.untrack();
  for (let i=21;i<=180;++i) m.advance(1/120,1+i/120);
  assert.deepEqual(m.pose,level);
  assert.equal(m.moving,false);
});

test("a delayed camera frame accounts for exactly the turns since exposure", () => {
  const m = new Motion();
  const turn = { ...upright, gyro: [0,90,0] };
  const position = seconds => {
    const angle = seconds * Math.PI/2;
    return [-50*Math.sin(angle), 0, 50*Math.cos(angle)];
  };
  m.sample(upright, 10);
  m.track(position(0), 10);
  for (let i = 1; i <= 10; ++i) {
    m.sample(turn, 10+i/100);
    m.advance(.01, 10+i/100);
  }
  assert.ok(m.pose[0] < -3); // The next camera frame hasn't arrived yet.
  // The new exposure bisects the third IMU interval. Its observed yaw
  // must replace that part of the prediction, not add to it.
  assert.ok(m.track(position(.025), 10.025));
  assert.ok(!m.track(position(0), 10.01));
  assert.ok(!m.track(position(0), NaN));
  const expected = position(.1)[0]*20/29;
  for (let i = 11; i <= 35; ++i) {
    m.sample(upright, 10+i/100);
    m.advance(.01, 10+i/100);
  }
  assert.ok(Math.abs(m.pose[0] - expected) < 1e-8);
  m.track(position(.1), 10.34);
  m.advance(.01,10.36);
  assert.ok(Math.abs(m.pose[0] - expected) < 1e-8);
  assert.deepEqual(m.pose.slice(2), level.slice(2));
  // The viewer follows the screen. The next camera fix removes the
  // transient lead even though the IMU still reports accumulated yaw.
  m.track(position(0), 10.36);
  for (let i=37;i<=62;++i) m.advance(.01, 10+i/100);
  assert.equal(Math.abs(m.pose[0]),0);
  assert.ok(Math.abs(m.pose[1] - (181.25/20 + .4)*20/29) < 1e-8);
  assert.deepEqual(m.pose.slice(2),level.slice(2));
});

test("the camera survives an IMU reset without replaying pre-reset turns", () => {
  const m = new Motion(200,152);
  m.sample(upright, 1);
  m.track([0,-8,50], 1);
  m.track([2,-8,50], 1.01);
  m.sample({ ...upright, gyro:[0,100,0] }, 1.07);
  m.advance(.05,1.07);
  assert.ok(m.pose[0] < 0);
  m.resetSensor();
  m.sample(upright, 1.09);
  m.track([2,-8,50], 1.06);
  for (let i=10;i<45;i++) m.advance(.01, 1+i/100);
  assert.deepEqual(m.pose,[2,0,0,-14,0]);
});

test("with camera parallax, a linear jolt does not throw the windows", () => {
  const m = new Motion();
  feed(m,upright);
  for (let i = 60; i < 70; i++) {
    m.sample({ ...upright, accel: [13,g,0] },i/60,{orientationOnly:true});
    m.advance(1/60,i/60);
  }
  assert.deepEqual(m.pose, level);
  m.track([0,0,30]);
  m.track([10,0,30]);
  for (let i = 70; i < 170; i++) m.advance(1/60,i/60);
  assert.ok(m.pose[0] > 1);
  assert.deepEqual(m.pose.slice(2), level.slice(2));
  m.look(-.5,.5);
  for (let i = 170; i < 270; i++) m.advance(1/60,i/60);
  assert.deepEqual(m.pose,[-4.5,-3,0,-14,0]);
});

test("a tilted stand is level at calibration, and bad packets cannot poison the next reading", () => {
  const m = new Motion();
  feed(m,{...upright,accel:[0,.6*g,.8*g]});
  assert.deepEqual(m.pose, level);
  assert.equal(m.moving, false);
  for (const packet of [null, 7, {}, { ...upright, angle: 45 }, { ...upright, gyro: [1,2,Infinity] },
    { ...upright, accel: [NaN,g,0] }, { ...upright, accel: [1,2] }])
    assert.equal(m.sample(packet, 1), false);
  assert.ok(!m.sample(upright,-1));
  feed(m,upright,60);
  assert.ok(m.pose[4]>13);
  m.sample({center:true},2);
  feed(m,upright,120);
  assert.deepEqual(m.pose,level);
});

test("rotating to landscape preserves roll, yaw and gravity in screen coordinates", () => {
  const a = new Motion(), b = new Motion();
  feed(a,upright);
  feed(b,{...upright,angle:90,accel:[g,0,0]});
  feed(a,{accel:[-.6*g,.8*g,0],gyro:[0,8,0]},60);
  feed(b,{angle:90,accel:[.8*g,.6*g,0],gyro:[8,0,0]},60);
  assert.ok(a.pose[2] > 10);
  for (let i=0;i<a.pose.length;i++) assert.ok(Math.abs(a.pose[i]-b.pose[i])<.001);
  feed(a,{angle:270,accel:[-g,0,0],gyro:[0,0,0]},120);
  assert.deepEqual(a.pose, level);
});

test("a twist moves the eye, a shake moves the contents, a missing stream returns to level", () => {
  const m = new Motion();
  feed(m,upright);
  feed(m,{...upright,gyro:[0,70,0]},60,20);
  assert.ok(m.pose[0]<-3);
  assert.deepEqual(m.pose.slice(2),level.slice(2));
  feed(m,{...upright,accel:[12,g,0]},80,5);
  assert.ok(m.pose[2]<-17);
  feed(m,upright,85,24);
  assert.equal(m.pose[2],0);
  for (let i=0;i<120;i++) m.advance(1/60,2+i/60);
  assert.deepEqual(m.pose, level);
  assert.equal(m.moving, false);
});

test("Room doubles both face dimensions and gathers four clients clear of each other", async t => {
  await ready;
  const r = new Room("window");
  t.after(() => r.world.free());
  r.sync([1,2,3,4]);
  for (const body of r.bodies.values()) {
    const p = body.particlePositions();
    for (const [axis, expected] of [2*size*aspect,2*size,size*depth].entries()) {
      const values = p.filter((_, i) => i % 3 === axis);
      assert.ok(Math.abs(Math.max(...values) - Math.min(...values) - expected) < 1e-5);
    }
  }
  r.toggleWall();
  for (let i=0; i<360; i++) r.advance();
  const centers = Array.from(r.bodies.values(), body => body.centerOfMass());
  for (const p of centers) {
    assert.ok(Math.abs(p.x) + size*aspect < room.x && Math.abs(p.y-room.y/2)+size < room.y/2);
    assert.ok(p.z > 6 && p.z + size*depth/2 < room.z);
    for (const q of centers) if (p !== q)
      assert.ok(Math.abs(p.x-q.x) > 2*size*aspect || Math.abs(p.y-q.y) > 2*size);
  }
});

test("a resting Wayland cushion drops off the shelf under real Rapier gravity", async t => {
  await ready;
  const r = new Room("window");
  t.after(() => r.world.free());
  r.sync([1,2]);
  const b = r.bodies.get(2);
  for (let i = 0; i < 640; i++) if (!r.advance()) break;
  assert.ok(b.centerOfMass().y>ledge.y);
  assert.equal(r.advance(),false);
  assert.ok(r.tilt(-12,-7,1));
  assert.ok(!r.tilt(-12,-7,1));
  for (let i=0;i<300;i++) r.advance();
  assert.ok(b.centerOfMass().y<ledge.y && b.centerOfMass().x<-6);
  assert.ok(b.particlePositions().every(Number.isFinite));
  r.sync([1,2],true);
  assert.equal(r.world.gravity.x,0);
});

test("one missed refresh advances the same elapsed time and keeps gathered windows stable", async t => {
  await ready;
  const normal = new Room("window"), delayed = new Room("window");
  t.after(() => { normal.world.free(); delayed.world.free(); });
  for (const r of [normal, delayed]) r.sync([1,2]);
  for (let i = 0; i < 12; ++i) {
    normal.advance();
    normal.advance();
    delayed.advance(0, 2);
  }
  for (const id of [1,2]) {
    const a = normal.bodies.get(id), b = delayed.bodies.get(id);
    assert.ok(Math.abs(a.centerOfMass().y - b.centerOfMass().y) < .02);
    assert.ok(Math.abs(a.rootBody().linvel().y - b.rootBody().linvel().y) < .05);
  }
  delayed.toggleWall();
  for (let i = 0; i < 240; i++) delayed.advance(0, i%3 ? 2 : 1);
  for (const [body, slot] of delayed.wall.slots) {
    const p = body.centerOfMass();
    assert.ok(Math.hypot(p.x-slot.x,p.y-slot.y,p.z-slot.z) < .05);
    assert.ok(body.particlePositions().every(Number.isFinite));
  }
});

test("a crowded room survives a throw and reversing gravity while refreshes are missed", async t => {
  await ready;
  const r = new Room("window", 12.5);
  t.after(() => r.world.free());
  r.sync([1,2,3,4,5,6,7,8]);
  const first = r.bodies.get(1);
  let time = 0;
  for (let i=0; i<390; ++i) {
    if (i === 50) r.tilt(-10,-11,6);
    if (i === 105) r.tilt(6,-11,-9);
    if (i === 180) r.tilt(0,-14,0);
    if (i === 220) r.grab(1,first.particlePosition(24),time);
    if (i > 220 && i < 245) r.move({x:-6.5,y:5,z:6},time);
    if (i === 245) r.release(time);
    const stride = i%4 < 2 ? 1 : 2;
    r.advance(0,stride);
    time += step * stride;
    for (const body of r.bodies.values()) {
      const fraction = body.volume() / body.restVolume();
      assert.ok(fraction > .6 && fraction < 1.25);
      const p = body.particlePositions();
      for (let j=0; j<p.length; j+=3) {
        assert.ok(Math.abs(p[j]) < room.x+.1 && Math.abs(p[j+2]) < room.z+.1);
        assert.ok(p[j+1] > -.1 && p[j+1] < r.ceiling+.1);
      }
    }
  }
});

test("the simulated sensor turns, tilts in both directions and settles", () => {
  const m = new Motion();
  let right = 0, left = 0, lift = 0, peek = 0;
  for (let i=0;i<=660;i++) {
    const time = i/60;
    if (time < 9.8) assert.ok(m.sample(simulatedSample(time),time));
    m.advance(1/60,time);
    assert.ok(m.pose.every(Number.isFinite));
    right = Math.max(right,m.pose[2]);
    left = Math.min(left,m.pose[2]);
    lift = Math.max(lift,m.pose[3]);
    peek = Math.max(peek,m.pose[0]);
  }
  assert.ok(right>10 && left<-10 && lift>10 && peek>3);
  assert.deepEqual(m.pose, level);
});
