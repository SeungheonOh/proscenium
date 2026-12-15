// npm ci --prefix examples
// Use any visible face directly. Middle-drag or Super + left drag to throw.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  close, launch, PointerBinding, Rect, Screen, Shortcut, Text, WheelBinding,
  useFeature, useFocusedWindow, useOutputs, useWindowIds, Window,
  type StagePointerEvent,
} from "proscenium";
import { Gpu, Surface, type GpuHandle } from "proscenium/gpu";
import type { createRoom } from "./cushions/window.js";
import type { Guide } from "./cushions/calibration.js";
import { createDesk } from "./cushions/scene.js";
import { aspect } from "./cushions/physics.js";

function terminal() {
  launch(process.env.TERMINAL || "if command -v foot >/dev/null; then exec foot; else exec xdg-terminal-exec; fi");
}

type Factory = typeof createDesk | typeof createRoom;

function Workspace({ width, height, physicalWidth, physicalHeight, scale, create }: {
  width: number; height: number; physicalWidth: number; physicalHeight: number; scale: number; create: Factory;
}) {
  const glass = create !== createDesk;
  // gpu-v1 accepts up to 64 surface slots per viewport. Keep newly opened
  // windows reachable if a client creates more toplevels than the room fits.
  const windows = useWindowIds();
  const ids = useMemo(() => windows.slice(-64), [windows]);
  const focused = useFocusedWindow();
  const gpu = useRef<GpuHandle>(null);
  const desk = useRef<Awaited<ReturnType<Factory>>>(null);
  const current = useRef(ids);
  const [error, fail] = useState<string>();
  const [guide, notice] = useState<Guide>();
  useEffect(() => {
    let stopped = false;
    notice(undefined);
    void create(width, height, frame => gpu.current?.submit(frame), physicalWidth, physicalHeight, scale, notice).then(world => {
      if (stopped) return world.dispose();
      desk.current = world;
      world.sync(current.current);
    }).catch(e => { if (!stopped) fail(String(e)); });
    return () => {
      stopped = true;
      void desk.current?.dispose();
      desk.current = null;
    };
  }, [width, height, physicalWidth, physicalHeight, scale, create]);
  useEffect(() => {
    current.current = ids;
    desk.current?.sync(ids);
  }, [ids]);

  function pick(e: StagePointerEvent) {
    if (e.window) desk.current?.grab(e.window, e.screenX, e.screenY);
    else if (desk.current?.kind === "room") desk.current.background(e.screenX, e.screenY);
    else desk.current?.attract(e.screenX, e.screenY);
  }
  const studio = () => desk.current?.kind === "desk" ? desk.current : undefined;
  function parallax(direction: -1 | 0 | 1) {
    if (desk.current?.kind === "room") desk.current.adjustParallax(direction);
  }
  function move(e: StagePointerEvent) { desk.current?.move(e.screenX, e.screenY); }
  function up() { desk.current?.release(); }
  // Leave rounding headroom under the compositor's 16 Mi-pixel surface budget.
  const w = Math.min(1280, Math.floor(Math.sqrt(16_000_000 * aspect / Math.max(1, ids.length))));
  const h = Math.round(w / aspect);
  const guideWidth = Math.min(width-24, 430);
  return <Screen>
    <Gpu ref={gpu} width={width} height={height} cursor="grab" onFrame={e => desk.current?.tick(e.time)}
      onError={e => fail(e.message)}
      onPointerDown={e => {
        if (e.objectId && (e.button === 272 || e.button === 273))
          desk.current?.background(e.screenX, e.screenY, e.button === 273);
      }}
      onWheel={e => { if (e.objectId) desk.current?.scroll(e.delta, e.screenX, e.screenY); }}
      onPointerMove={move} onPointerUp={up}>
      {ids.map(id => <Surface key={id} slot={id} width={w} height={h}>
        <Rect width={w} height={h} fill="#252633" />
        <Window window={id} width={w} height={h}
          onMoveRequest={e => {
            if (e.screenX !== undefined && e.screenY !== undefined) desk.current?.grab(id, e.screenX, e.screenY);
          }} />
      </Surface>)}
    </Gpu>
    {!glass && !ids.length && !error && <Rect x={width / 2 - 154} y={height / 2 - 28} width={308} height={56}
      fill="#192935" radius={28} cursor="pointer" whileHover={{ opacity: .87 }}
      onPointerDown={e => { if (e.button === 272) terminal(); }}>
      <Text x={25} y={16} size={18} color="#fff" font="Ubuntu Sans">Open terminal</Text>
      <Text x={165} y={18} size={15} color="#b8cbd4" font="Ubuntu Sans">Super + Enter</Text>
    </Rect>}
    {error && <Text width={width} y={height / 2 - 16} size={20} align="center" color="#20212b">{error}</Text>}
    {guide && <Rect x={(width-guideWidth)/2} y={28} width={guideWidth} height={guide.progress === undefined ? 76 : 90}
      radius={18} fill="#172531f7" interactive={false}>
      <Text y={13} width={guideWidth} size={18} weight={600} align="center" color="#ffffff">{guide.title}</Text>
      <Text y={41} width={guideWidth} size={15} align="center" color="#dbe5ec">{guide.detail}</Text>
      {guide.progress !== undefined && <Rect x={24} y={71} width={guideWidth-48} height={4} radius={2} fill="#3c525f">
        {guide.progress > 0 && <Rect width={(guideWidth-48)*guide.progress} height={4} radius={2} fill="#96e4d8" />}
      </Rect>}
    </Rect>}
    {windows.length > ids.length && <Rect x={width / 2 - 154} y={8} width={308} height={32}
      radius={16} fill="#192935" interactive={false}>
      <Text width={308} y={6} align="center" size={15} color="#fff">
        Showing the newest {ids.length} of {windows.length} windows
      </Text>
    </Rect>}
    <PointerBinding button="left" modifiers="super" onDown={pick} onMove={move} onUp={up} />
    <PointerBinding button="middle" onDown={pick} onMove={move} onUp={up} />
    <WheelBinding modifiers="super" onWheel={e => desk.current?.scroll(e.delta, e.screenX, e.screenY)} />
    {glass ? <>
      {process.env.ROOM_CAMERA && process.env.ROOM_SERIAL && <>
        <Shortcut keys="Super+Alt+t" onPress={() => {
          if (desk.current?.kind === "room") desk.current.calibrate();
        }} />
        <Shortcut keys="Super+Alt+Shift+t" onPress={() => {
          if (desk.current?.kind === "room") desk.current.forgetLens();
        }} />
      </>}
      <Shortcut keys="Super+bracketleft" repeat onPress={() => parallax(-1)} />
      <Shortcut keys="Super+bracketright" repeat onPress={() => parallax(1)} />
      <Shortcut keys="Super+0" onPress={() => parallax(0)} />
      <Shortcut keys="Super+t" onPress={() => {
        if (desk.current?.kind === "room") desk.current.center();
      }} />
      <Shortcut keys="Super+Shift+t" onPress={() => {
        if (desk.current?.kind === "room") desk.current.flipViewPitch();
      }} />
      <Shortcut keys="Super+Ctrl+t" onPress={() => {
        if (desk.current?.kind === "room") desk.current.flipGravityDepth();
      }} />
      {process.env.ROOM_CAMERA && <Shortcut keys="Super+v" onPress={() => {
        if (desk.current?.kind === "room") desk.current.toggleCamera();
      }} />}
      <Shortcut keys="Super+i" onPress={() => {
        if (desk.current?.kind === "room") desk.current.simulate();
      }} />
    </> : <>
      <PointerBinding button="left" modifiers={["super", "shift"]} onMove={move} onUp={up}
        onDown={e => { if (e.window) studio()?.beginPin(e.window, e.screenX, e.screenY); }} />
      <WheelBinding modifiers={["super", "shift"]}
        onWheel={e => { if (e.window) studio()?.resizePin(e.window, e.delta, e.screenX, e.screenY); }} />
      <PointerBinding button="right" modifiers="super" onDown={e => studio()?.ball(e.screenX, e.screenY)} />
      <Shortcut keys="Super+g" onPress={() => studio()?.gravity()} />
      <Shortcut keys="Super+b" onPress={() => studio()?.shower()} />
      <Shortcut keys="Super+x" onPress={() => studio()?.flood()} />
      <Shortcut keys="Super+Shift+x" onPress={() => studio()?.blast()} />
      <Shortcut keys="Super+n" onPress={() => studio()?.lights()} />
    </>}
    <Shortcut keys="Super+Return" onPress={terminal} />
    <Shortcut keys="Super+a" onPress={() => desk.current?.wall()} />
    <Shortcut keys="Super+m" onPress={() => desk.current?.raise(focused)} />
    <Shortcut keys={glass ? "Super+Shift+Space" : "Super+Space"} onPress={() => desk.current?.pause()} />
    <Shortcut keys="Super+r" onPress={() => desk.current?.sync(ids, true)} />
    <Shortcut keys="Super+q" onPress={() => { if (focused && ids.includes(focused)) close(focused); }} />
  </Screen>;
}

export default function Cushions({ create = createDesk }: { create?: Factory }) {
  const [out] = useOutputs();
  const gpu = useFeature("gpu-v1");
  if (!out) return null;
  if (!gpu) return <Screen><Text x={24} y={24} color="white" size={20}>Cushions requires OpenGL ES 3.</Text></Screen>;
  return <Workspace width={out.width} height={out.height} physicalWidth={out.physicalWidth}
    physicalHeight={out.physicalHeight} scale={out.scale} create={create} />;
}
