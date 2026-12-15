# Cushions

Each Wayland toplevel is a deformable box in a 3D room. Click any visible
face to use that app in place. The first click reaches the client and gives
it normal Wayland keyboard focus. The camera stays put and the simulation
keeps running. Throwing a window leaves keyboard focus alone.

## Screen as a window

Build this branch from source on Linux with the [native dependencies](../../docs/getting-started/installation.md),
Node.js 22 or newer and OpenGL ES 3. Run [Room](../room.tsx) inside an
existing Wayland session. Install `foot` or set `TERMINAL` to a Wayland
terminal command for **Super + Enter**.

```sh
git clone --single-branch --branch threejs-room https://github.com/SeungheonOh/proscenium.git
cd proscenium
meson setup build/meson
ninja -C build/meson
npm ci --prefix sdk
npm run build --prefix sdk
npm ci --prefix examples
ROOM_LOGOS=1 build/meson/proscenium --script examples/room.tsx
```

The four logos are generated in [Three.js](marks.ts). No model download
is required. Omit `ROOM_LOGOS=1` for the original set of toys.

If the renderer looks for `dri_gbm.so` under `/run/opengl-driver` on
an Ubuntu host, point `GBM_BACKENDS_PATH` at the directory containing
the installed driver. On x86-64 Ubuntu the command for this checkout is
`export GBM_BACKENDS_PATH=/usr/lib/x86_64-linux-gnu/gbm`.

Start with **Super + I**. A simulated six-axis sensor turns the view, tips
the room and gives the objects a jolt. Press it again to stop. There is
no hardware requirement and no network listener by default.

Try opening two terminals with **Super + Enter**. One lands on the floor,
the next on the shelf. Lift a toy, toss it at the shelf, then tip the
display to slide the windows off. Click the terminal on any visible face
to keep typing. A landscape output gives the best view.

Room gives each client twice the face width and height it has in Cushions.
The boxes keep the same thickness. **Super + A** gathers up to four apps
at the glass, with additional apps behind them.

Room targets the panel's native pixel density, with supersampling on
smaller displays and a limit of 3840 × 2160. Physics normally runs at
120 Hz. On a missed refresh it combines two ticks into a single 1/60 s
step, with at most two steps per draw to keep input responsive after a stall.

| Action | Input |
| --- | --- |
| Search installed apps in Omarchy's launcher | Super + Space |
| Open the Omarchy app grid | Super + Alt + Space |
| Clear the launcher search or close it | Escape |
| Look around without changing gravity | Right-drag empty space |
| Lift and turn a toy in place | Right-drag the toy |
| Tilt the room | Left-drag empty space, release to level |
| Pull a toy or throw it | Left-drag and release |
| Grab a window or toy | Middle-drag or Super + left-drag |
| Push or pull a held object in depth | Super + wheel |
| Start or stop simulated sensor readings | Super + I |
| Recenter the view and the mounted sensor | Super + T |
| Start or cancel lid calibration with a webcam and serial IMU | Super + Alt + T |
| Clear the saved calibration | Super + Alt + Shift + T |
| Narrow or widen the projection and show the vertical FOV | Super + [ or Super + ] |
| Restore physical 1:1 depth | Super + 0 |
| Reverse only the sensor's vertical view response | Super + Shift + T |
| Reverse only forward and backward gravity | Super + Ctrl + T |
| Release or restart the webcam when configured | Super + V |
| Bring the focused app to the glass or let it go | Super + M |
| Bring all clients forward or release them | Super + A |
| Freeze or resume physics while apps keep running | Super + Shift + Space |
| Reset the room | Super + R |
| Open a terminal or close the focused client | Super + Enter or Super + Q |

Drag Omarchy by any rail or its open center to carry it
at the same angle. Windows and toys visible through the opening still
take clicks. Right-drag the frame to turn it.

Gemini stands on four feet. Hold its crown with the right
button and drag up a fifth of the screen to see the sparkle from above.
Drag back down to the starting point to see the arch. Release to let
gravity take over.

### Optional mounted figure

The demo's rider and horse are separate assets. This branch includes the
[offline converter](pack_figure.py) and [runtime skinning code](figure.ts).
The converter expects the static `Dario-and-Sorrel.glb` export. Its mesh
selection, texture atlas and contact points are specific to that model.
With a local copy of the export, run the following from the repository root.

```sh
python3.11 -m venv build/packing
build/packing/bin/python -m pip install numpy==1.26.4 pillow==13.0.0 scipy==1.17.1 \
  scikit-image==0.26.0 trimesh==5.2.5 fast-simplification==0.2.0 meshoptimizer==0.2.30a0
build/packing/bin/python examples/cushions/pack_figure.py Dario-and-Sorrel.glb build/figure.mesh
ROOM_FIGURE="$PWD/build/figure.mesh" build/meson/proscenium --script examples/room.tsx
```

Rapier simulates a closed mesh of 205 particles. Each vertex of the
detailed surface follows four particles through Three.js skinning.
Setting `ROOM_FIGURE` also enables the four logos.

### Track the viewer

The optional [tracker](eyes.py) uses OpenCV and the
[MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker).
It estimates the position of a point between the temples from the head's
3D transform. This keeps the view steadier when you turn your head in
place. Camera frames stay in memory in a local process that sends three
coordinates, capture time and a lens scale to Room over a pipe. The camera stays
closed unless configured.

```sh
python3 -m venv build/vision
build/vision/bin/python -m pip install mediapipe==1.4.0
curl -fL https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task -o build/vision/face_landmarker.task
echo '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  build/vision/face_landmarker.task' | sha256sum -c -
ROOM_CAMERA=/dev/video0 ROOM_PYTHON="$PWD/build/vision/bin/python" \
  ROOM_FACE_MODEL="$PWD/build/vision/face_landmarker.task" \
  build/meson/proscenium --script examples/room.tsx
```

On laptops with an infrared camera, both capture devices can share the
same `/dev/v4l/by-id` name. Use `v4l2-ctl --list-devices` and
`v4l2-ctl -d /dev/video0 --list-formats-ext` to find the color interface
(YUYV or MJPG). Set `ROOM_CAMERA` to its `/dev/v4l/by-path/` link so the
tracker stays on that interface after a device renumbering.

The opening matches the physical panel dimensions reported by the
output. A virtual display without dimensions defaults to 29 cm wide.
Room assumes a centred webcam and a laptop hinge 4 mm outside opposite
edges of the display. If you know the webcam's diagonal field of view
for the capture mode, set `ROOM_CAMERA_DFOV` in degrees. This corrects
the viewing distance for the lens. The remaining scale depends on how
closely your face matches the tracker's reference head. The tracker uses
a pinhole model and does not correct radial or tangential lens distortion.

In dim light some webcams lengthen exposures and deliver fewer frames.
With `v4l2-ctl` installed, `ROOM_CAMERA_FIXED_FPS=1` asks a compatible
camera to keep the frame interval fixed while tracking. Auto exposure
stays enabled and the picture may be darker. The tracker restores the
previous setting when it closes the camera.

Without a saved calibration, Room starts with 1.6× apparent depth. This places the back wall about
37 cm behind a 29 cm wide display. The opening stays fixed as you turn
the lid. Use **Super + [** or **Super + ]** to tune the depth in 0.1×
steps from 0.5× to 2.5×. **Super + 0** returns to 1×. These settings
last for the session and leave gravity and tracking calibration alone.

Lean sideways or closer. The glass stays fixed. If the view is off
centre, face the middle of the screen and press **Super + T**.
**Super + V** releases the device for another app. Press it again to resume.

Set `ROOM_SERIAL` and `ROOM_ZERO` on that same command to add the IMU.
Mount the board rigidly on the display and keep both still while you
recenter. The camera measures head position and distance. Between frames,
Room uses the gyro to predict how the view changes as the screen rotates.
Each new camera reading replaces the prediction up to its capture time.
Room estimates head motion after subtracting this rotation and smooths
camera corrections at display refresh. The board
continues to steer gravity, even with a face in view. If your face leaves
the frame, the gyro continues from the last measured position until you
return. Without an IMU, the view eases to centre after a 280 ms dropout.

For a particular mount, set `ROOM_INVERT_GRAVITY_DEPTH=1` to reverse
which way windows roll between the screen and the back wall. Use
**Super + Ctrl + T** to switch this while Room is running.
`ROOM_INVERT_VIEW_PITCH=1` reverses the gyro's pitch response about
the hinge. **Super + Shift + T** flips that response for the current
session. A saved calibration supplies the initial view direction. Gravity
keeps its own controls.

### Calibrate the projection

With a webcam and a serial IMU fixed to the lid, enable `ROOM_ZERO=1`
and place the laptop on a stable surface.

1. Press **Super + Alt + T**. Keep your head and the lid still until the prompt changes.
2. Keep your head in place. Slowly tilt the lid about 10° each way and return
   to your normal viewing angle during the six-second progress bar.
   Physics holds the windows in place while the view tracks the lid.
3. **Calibration saved** means the complete fit succeeded. **FOV saved**
   means the vertical swing established the field of view and timing, but the
   webcam depth was too noisy to estimate head size. Room keeps your existing
   scale or uses the reference head on first run. If tracking drops for too
   long or the measured movement disagrees with the tilt, Room keeps the old fit.
   Press the same shortcut to retry or cancel.

Room fits the hinge axis, effective webcam focal length, head scale and
residual delay using the known distance from the webcam to the hinge.
The projection uses the tracked eye distance and panel dimensions to
keep the front surface fixed. The calibrated box looks 40 cm deep.
The vertical field of view changes as you lean in or out. Use **Super + [**
and **Super + ]** for a temporary adjustment and a live readout.

Room stores just the fitted coefficients under
`$XDG_STATE_HOME/proscenium/room-*.json` (default `~/.local/state/proscenium`).
Only a consistent two-way tilt can refine a saved profile in the background.
Recalibrate after moving the sensor or changing viewers. **Super + Alt + Shift + T**
removes the current profile and restores the initial projection.

### Attach an IMU

For a USB board, Room can start the serial reader directly. Use the stable
name from `/dev/serial/by-id/` if you plan to unplug and reconnect it.

```sh
ROOM_SERIAL=/dev/ttyACM0 ROOM_ZERO=1 build/meson/proscenium --script examples/room.tsx
```

The reader runs in a child process and sends samples over IPC. This mode
opens no HTTP port. With `ROOM_ZERO=1`, hold the board still for a second
after connecting. Readings arrive immediately. The first 30 quiet samples
let the reader estimate gyro bias and normalize the magnitude of gravity.
Use **Super + T** to recenter after
moving the board into position. Reconnecting it repeats calibration.

On a **Seeed XIAO nRF52840 Sense**, the [Arduino sketch](room_imu/room_imu.ino)
reads the built-in IMU at 104 Hz. It was tested with Seeed nRF52 Boards
1.1.13 (`Seeeduino:nrf52:xiaonRF52840Sense`) and Seeed Arduino LSM6DS3
2.0.8. Flashing the sketch replaces the current application on the board.
The board needs to be readable by the user running the desktop.

To run the reader separately or use IIO, leave `ROOM_SERIAL` unset and
enable the loopback input. Run the following commands in separate terminals.

```sh
ROOM_PORT=8774 build/meson/proscenium --script examples/room.tsx
```

```sh
node examples/cushions/imu.mjs --serial /dev/ttyACM0 115200
```

Use a board with a USB serial interface and firmware that sends one line
of comma-separated numbers per sample. The [reader](imu.mjs) accepts
8N1 at 115200 baud by default. Aim for 60 samples per second. Each line
contains `ax,ay,az,gx,gy,gz`. An upright, motionless display reads about

```text
0,9.80665,0,0,0,0
```

Acceleration includes gravity in m/s². Gyro rates are in degrees/s.
Mount the sensor with X right, Y up and Z pointing out of the screen.
Set `ROOM_ANGLE=90`, `180` or `270` on the reader to rotate both sets
of axes counterclockwise into screen coordinates. Hold still at startup
or press **Super + T** after mounting. A lost stream returns to level
after half a second. The reader needs a serial stream in this format.
A board that emits binary USB packets needs its own decoder.

For sensors exposed through [Linux IIO](https://github.com/torvalds/linux/blob/master/Documentation/ABI/testing/sysfs-bus-iio),
use `node examples/cushions/imu.mjs --iio /sys/bus/iio/devices/iio:device0`.
Give a second directory for a separate gyro. The reader expects the
`in_accel_*` and `in_anglvel_*` raw axes and scales. Both sensors must
share the same mounting axes. Set `ROOM_PORT` on both commands to use
another loopback port.

A custom adapter can POST `application/json` to
`http://127.0.0.1:8774/motion`. Send one source at a time.

```json
{"accel":[0,9.80665,0],"gyro":[0,0,0],"angle":0}
```

The optional [phone controller](phone.html) uses
[DeviceMotion](https://www.w3.org/TR/orientation-event/). Forward the
loopback port to the phone over USB or SSH, visit
`http://127.0.0.1:8774/` and tap **Start motion**. To display the compositor
there too, forward both ports and use the following launch command with
`PROSCENIUM_REMOTE_TOKEN` set to a private token. Enter it in the remote
viewer's login prompt. **Grab** lets one finger throw a window. Turn it
off to use the app directly.

```sh
ROOM_PORT=8774 ROOM_REMOTE_PORT=8773 \
PROSCENIUM_REMOTE_ORIGINS=http://127.0.0.1:8774 \
build/meson/proscenium --headless --size 1280x720 \
  --remote 127.0.0.1:8773 --script examples/room.tsx
```

[Motion](motion.ts) uses a complementary filter to estimate tilt and
lets yaw decay to avoid drift. Without camera tracking configured it
also passes through brief acceleration impulses. A six-axis sensor alone cannot
track the viewer's head or recover absolute translation. The asymmetric
projection in [window.ts](window.ts) fixes the opening at the screen and
moves distant points farther than near ones. Rendering, client input and
grabs share that projection. The [toys](toys.ts) are pressure-supported
triangle meshes with subdivision for rendering and picking. They share
Rapier's contacts with the client volumes, walls, floor and shelf.

## Cushions studio

Build Proscenium and its SDK, then run these commands from the repository
root in a Wayland session.

```sh
npm ci --prefix examples
build/meson/proscenium --script examples/cushions.tsx
```

Requires OpenGL ES 3 and `gpu-v1`. Click **Open terminal** or press
**Super + Enter** to run `$TERMINAL`, falling back to `foot` and then
`xdg-terminal-exec`. Start other apps from that terminal. You can also
launch a Wayland client from the host with `WAYLAND_DISPLAY` set to the
socket printed by this compositor.

## Try it with real apps

From a terminal **inside Cushions**, run any of these commands for the
programs you have installed. A separate VS Code profile keeps the editor
on this Wayland socket even if you already have VS Code open elsewhere.

```sh
code --ozone-platform=wayland --user-data-dir="$XDG_RUNTIME_DIR/cushions-code" examples/cushions.tsx &
foot btop &
foot cmatrix -C cyan &
blender --factory-startup &
```

Press **Super + A** to bring the windows up into a wall. Zoom toward the
editor with **Super + wheel**. Middle-drag it over another window and
release to trade places. A quick flick can cover the last part of the trip.

Open a file manager, a video in mpv and an editor. Hold **Super + Shift**
and left-drag the player onto a corner of the editor. Now drag
a different movie from the file manager onto the small player. Click it
and press **Space** to pause both views. Click beside the player to keep
editing. Middle-drag the player on the editor to throw them together.
The original player stays where it was.

Press **Super + N** to turn down the lights, then **Super + B** to send a
shower of marbles across the wall. The windows yield on impact and spring
back. **Super + X** fills the studio with water. Hold the middle button
on the water to stir it or pull a client beneath the surface and release.

## Studio controls

| Action | Input |
| --- | --- |
| Use a client | Click, left-drag, right-click or scroll on any of its six faces |
| Grab a window | Middle-drag or Super + left-drag on the window |
| Trade places on the wall | Drag or flick a window onto another slot in the same layer |
| Pin a live app to another window | Super + Shift + left-drag onto a face |
| Resize a pin | Super + Shift + wheel over the pin |
| Move or remove a pin | Super + Shift + left-drag the pin to move it, or Super + Shift + click it to remove it |
| Change depth while holding | Super + wheel |
| Throw or drop | Release during a flick, or pause before releasing |
| Orbit or pan the camera | Left-drag or right-drag on the floor |
| Move the camera nearer or farther | Wheel on the floor or Super + wheel anywhere |
| Toss a ball | Click the floor, or Super + right-click to aim at a window |
| Gather the windows into a wall or release them | Super + A |
| Move around the wall | Right-drag the background to pan, Super + wheel to zoom at the pointer |
| Launch 32 marbles | Super + B |
| Fill the studio or drain it | Super + X |
| Bring the focused client forward or release it | Super + M |
| Release the wall and fling windows and marbles outward | Super + Shift + X |
| Switch between daylight and a reflective night floor | Super + N |
| Pull windows and balls into orbit | Hold middle or Super + left on the floor, then drag the gravity well |
| Send a shock wave through the room | Release the well, or middle-click the floor for a quick pulse |
| Freeze motion or resume | Super + Space |
| Toggle gravity | Super + G |
| Reset the room and camera | Super + R |
| Ask the keyboard-focused client to close | Super + Q |

Try freezing the room just as a wave hits. Orbit the camera, then click
through a window hanging in midair. Apps keep running while the physics
clock is stopped. Grab a window, start another well, toss a ball, or toggle
gravity to set the room moving again.

## How it works

- [physics.ts](physics.ts) runs [Rapier soft bodies](https://rapier.rs/docs/user_guides/javascript/soft_bodies/) at a fixed 120 Hz. Each box has a 5 × 3 × 3 particle lattice with tetrahedral cells. Pulling a weighted patch of particles off center applies torque. The floor, ramp, room bounds and balls are Rapier colliders.
- The gravity well pulls bodies toward a circular orbit. On release, the expanding ring and the physics share one radius. Each volume gets a single radial impulse when the ring reaches its center, with nearer particles taking a stronger hit.
- The wall uses impulses to steer each volume's center and orientation. It leaves the particles free to deform. Up to 16 apps fit across a single wall, with deeper rows for larger groups.
- [trails.ts](trails.ts) draws the marbles' recent paths as one mesh. Camera-facing ribbons use the last quarter second of simulation time, so you can freeze a collision and orbit around its trails. There are 48 marble slots. New shots recycle the oldest ones. The sparks follow the shock wave's radius.
- [pillow.ts](pillow.ts) interpolates the lattice to deform one closed Three.js mesh per app. Its six UV charts share one live `SurfaceTexture`. Proscenium picks the same deformed triangles it draws, including when a box rolls over. Each face spans the full app, so a client drag across a seam can jump to a different position in the same window.
- [pin.ts](pin.ts) maps a second client's surface onto a patch of the host's lattice. Normal input and Wayland drops go to that client. A grab moves the host. Each box can carry one pin. Replacing the pin, dropping it into empty space, resetting the room or closing either window removes it.
- [water.ts](water.ts) simulates shallow water and couples displacement and buoyancy to the bodies. [surface.ts](surface.ts) uses a second camera pass to reflect the live clients.
- [scene.ts](scene.ts) projects grabs through the camera onto a plane at the hit depth. [studio.ts](studio.ts) draws the surroundings and approximates soft shadows from each volume's axes. At night, mirrored meshes share the live textures and geometry below the floor. They do not intercept input. Stationary geometry stays in the compositor while live clients can repaint.
- [cushions.tsx](../cushions.tsx) supplies the `Window` and `Surface` nodes and shell controls. The example uses the first output and a shared 16:10 client size. The viewport takes up to 64 surfaces, showing the newest windows when the slot limit is exceeded. The physics workload increases with the number of windows.

The camera and ball controls take inspiration from the [Three.js soft volume example](https://threejs.org/examples/physics_ammo_volume.html). Physics runs in the example, with no additional SDK or C protocol.

Run the physics checks with a recent Node 22 or newer.

```sh
node --experimental-strip-types --test examples/cushions/*.test.mjs
```
