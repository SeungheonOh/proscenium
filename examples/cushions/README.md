# Cushions

Each Wayland toplevel is a deformable box in a 3D room. Click any visible
face to use that app in place. The first click reaches the client and gives
it normal Wayland keyboard focus. The camera stays put and the simulation
keeps running. Throwing a window leaves keyboard focus alone.

## Run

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

| Action | Input |
| --- | --- |
| Use a client | Click, left-drag, right-click or scroll on any of its six faces |
| Grab a window | Middle-drag or Super + left-drag on the window |
| Change depth while holding | Super + wheel |
| Throw or drop | Release during a flick, or pause before releasing |
| Orbit or pan the camera | Left-drag or right-drag on the floor |
| Move the camera nearer or farther | Wheel on the floor or Super + wheel anywhere |
| Toss a ball | Click the floor, or Super + right-click to aim at a window |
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
- [pillow.ts](pillow.ts) interpolates the lattice to deform one closed Three.js mesh per app. Its six UV charts share one live `SurfaceTexture`. Proscenium picks the same deformed triangles it draws, including when a box rolls over. Each face spans the full app, so a client drag across a seam can jump to a different position in the same window.
- [scene.ts](scene.ts) projects grabs through the camera onto a plane at the hit depth. [studio.ts](studio.ts) draws the surroundings and approximates soft shadows from each volume's axes. Stationary geometry stays in the compositor while live clients can repaint.
- [cushions.tsx](../cushions.tsx) supplies the `Window` and `Surface` nodes and shell controls. The example uses the first output and a shared 16:10 client size. The viewport takes up to 64 surfaces, showing the newest windows when the slot limit is exceeded. The physics workload increases with the number of windows.

The camera and ball controls take inspiration from the [Three.js soft volume example](https://threejs.org/examples/physics_ammo_volume.html). Physics runs in the example, with no additional SDK or C protocol.

Run the physics checks with a recent Node 22 or newer.

```sh
node --experimental-strip-types --test examples/cushions/physics.test.mjs
```
