// Select a finish or press 1–4. Drag horizontally with the middle button or
// swipe with three fingers to move the clock between the left, center and right.
import { useEffect, useState } from "react";
import { GestureBinding, Group, Instances, Mirror, PointerBinding, Rect, Screen, Shortcut, Text,
  Window, elevation, instant, lens, material,
  meshGradient, perspective, reflection, rotateX, rotateY, scale, spillLight, spring,
  tween, useFeature, useOutputs, useWindowIds, type Material, type Motion } from "proscenium";
import { coast } from "./materials/coast.js";

export const finishes: Material[] = ["glass", "acrylic", "metal", "paper"];
const font = "Ubuntu Sans, sans-serif";
const settle = spring({ duration: .51, bounce: .04 });
const studio = meshGradient([
  ["#11121a", "#252636", "#201a23"],
  ["#131524", "#40353c", "#432f37"],
  ["#0d0f1a", "#151622", "#12131e"],
]);

export function Wallpaper({ width, height }: { width: number; height: number }) {
  return <Rect width={width} height={height} shaders={[{ id: "coast", shader: coast }]} />;
}

const clock = { width: 374, height: 310, radius: 46 };
const box = { width: 1040, height: 528, radius: 44 };
const inset = 72;
const travel = box.width - clock.width - 2 * inset;
const fitTo = (width: number, height: number) => Math.min(width / 1280, height / 720);

function Face({ kind, date, light, offset, motion }: {
  kind: Material; date: Date; light: number; offset: number; motion: Motion;
}) {
  const bright = kind === "metal" || kind === "paper";
  const color = bright ? "#17171c" : "#ffffff";
  const day = date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const surface = material(kind, {
    mode: bright ? "light" : "dark", light: [light, -.21],
    blur: kind === "glass" ? 13 : 36, flute: kind === "glass" ? 26 : 0,
  });
  const ticks = Array.from({ length: 61 }, (_, i) => {
    const h = i % 5 ? 9 : 19;
    const fill = i <= date.getSeconds() ? color : bright ? "#17171c46" : "#ffffff48";
    return { x: 5 * i, y: 19 - h, width: 2, height: h, radius: 1, fill };
  });
  return <Rect x={-offset} {...clock} shaders={[surface]} transition={motion}>
    <Text font={font} y={34} width={374} align="center" size={20} color={color}
      weight={530} letterSpacing={.05}>{day}</Text>
    <Text font={font} y={58} width={374} align="center" size={114} letterSpacing={-4}
      weight={480} axes={{ wdth: 93 }} opticalSize="auto" features={{ tnum: true }} color={color}
      hinting="none">{date.toTimeString().slice(0, 5)}</Text>
    <Group x={36} y={214}>
      <Instances width={302} height={19} instances={ticks} />
      <Rect x={5 * date.getSeconds() - 1} y={-5} width={4} height={26} radius={2}
        fill={bright ? "#cc4520" : "#ff986e"} transition={instant} />
      {[0, 15, 30, 45, 60].map(s => <Text key={s} font={font} size={13} weight={520}
        color={color} opacity={.84} x={s * 5 - 15} y={29} width={32} align="center"
        features={{ tnum: true }}>{String(s).padStart(2, "0")}</Text>)}
    </Group>
  </Rect>;
}

interface StudyProps {
  width: number;
  height: number;
  windowId?: number;
  date: Date;
  selected: number;
  onSelect?: (index: number) => void;
  // Sample the same composition at a particular point for offline capture.
  pose?: { previous: number; mix: number; turn: number; tilt: number; zoom: number; light: number; blur: number };
}

export function Study({ width, height, windowId, date, selected, onSelect, pose }: StudyProps) {
  const { previous = selected, mix = 1, turn = 0, tilt = 0, zoom = 1, light = .18, blur = 0 } = pose ?? {};
  const follow = pose ? instant : settle;
  const sweep = pose ? instant : tween(.54, [.7, 0, .24, 1]);
  const blend = (a: number, b: number) => a + mix * (b - a);
  const fit = fitTo(width, height);
  return <Screen>
    <Rect width={width} height={height} shaders={[studio]} />
    <Group x={(width - 1280) / 2} y={(height - 720) / 2} width={1280} height={720} transform={scale(fit)}>
      <Group x={120} y={60} width={1040} height={528} transition={follow}
        transform={[perspective(1680), rotateY(turn), rotateX(tilt), scale(zoom)]}
        progress={pose ? undefined : { id: "clock", to: {
          transform: [perspective(1680), rotateY(-6), rotateX(2), scale(1.02)],
        } }}>
        {windowId != null && <Mirror window={windowId} {...box} y={537} {...reflection(.55, 34)} />}
        <Group width={1040} height={528} shaders={[lens({ blur, margin: 85 })]} transition={follow}>
          <Rect {...box} shaders={elevation(32)} />
          {windowId != null
            ? <Window window={windowId} {...box} shaders={[spillLight(65, .42)]} />
            : <Rect {...box} clip shaders={[spillLight(65, .42)]}>
              <Wallpaper width={1040} height={528} />
            </Rect>}
          <Rect {...box} border={{ width: .8, color: "#ffffff44" }} interactive={false} />
        </Group>
        <Rect x={inset - turn * 1.9} y={109 + tilt} {...clock} transition={follow} shaders={elevation(24)}
          progress={pose ? undefined : { id: "clock", to: { x: inset + travel } }}>
          {/* Move two adjacent clips over stationary content. The ink and the
              material cross the seam together, even between light and dark. */}
          {finishes.map((kind, i) => {
            const left = clock.width * blend(Number(previous > i), Number(selected > i));
            const span = clock.width * blend(Number(previous === i), Number(selected === i));
            return <Group key={kind} x={left} width={span} height={clock.height} clip transition={sweep}>
              <Face kind={kind} date={date} light={light} offset={left} motion={sweep} />
            </Group>;
          })}
        </Rect>
      </Group>
      <Rect x={394} y={616} width={492} height={60} radius={30} shaders={[...elevation(10),
        material("glass", { blur: 22, pointer: true })]}>
        <Rect x={6 + 120 * (blend(previous, selected))} y={6} width={120} height={48}
          radius={24} fill="#ffffff32" border={{ width: .85, color: "#ffffff56" }} transition={follow} shaders={pose ? [] : [lens({ shutter: 1 / 140 })]} />
        {finishes.map((kind, i) => <Rect key={kind} x={6 + i * 120} y={6} width={120} height={48}
          radius={24} cursor="pointer" onPointerDown={() => onSelect?.(i)} fill="#ffffff00"
          whileHover={{ fill: "#ffffff18" }} whilePress={{ transform: scale(.94) }} transition={settle}>
          <Text font={font} y={12} width={120} align="center" size={18} weight={550}
            color="#ffffff"
            transition={follow}>{kind[0].toUpperCase() + kind.slice(1)}</Text>
        </Rect>)}
      </Rect>
    </Group>
  </Screen>;
}

export default function Materials() {
  const [selected, setSelected] = useState(0);
  const [date, setDate] = useState(() => new Date());
  const [output] = useOutputs(), [windowId] = useWindowIds();
  const gestures = useFeature("interactions");
  useEffect(() => {
    const timer = setInterval(() => setDate(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!output) return null;
  const slide = {
    progress: "clock", distance: travel * fitTo(output.width, output.height),
    snap: { points: [0, .5, 1], projection: .09 }, transition: settle,
  };
  return <>
    {gestures && <>
      <PointerBinding button="middle" {...slide} />
      <GestureBinding gesture="swipe" fingers={3} {...slide} />
    </>}
    {finishes.map((kind, index) => <Shortcut key={kind} keys={String(index + 1)} onPress={() => setSelected(index)} />)}
    <Study {...output} windowId={windowId} date={date} selected={selected} onSelect={setSelected} />
  </>;
}
