import { useRef } from "react";
import {
  instant,
  moveCamera,
  Rect,
  Screen,
  spring,
  useCamera,
  type OutputInfo,
  type Rectangle,
  type StagePointerEvent,
} from "proscenium";
import { union } from "../lib/geometry.js";
import { colors, motion } from "../lib/theme.js";

/** The map's size, and the margin around what it shows, in screen pixels. */
const size = { width: 200, height: 128 };
const padding = 8;
/** Quick and without bounce, so the map keeps up with drags and pans reported every frame. */
const track = spring({ duration: 0.16 });

interface MinimapProps {
  output: OutputInfo;
  places: ReadonlyMap<number, Rectangle>;
  focused: number | null;
}

/** A map of the canvas in the output's corner: every window, and what the camera shows. */
export function Minimap({ output, places, focused }: MinimapProps) {
  const camera = useCamera(output.name);
  const dragging = useRef(false);
  if (!camera) return null;

  const mapX = output.width - size.width - 20;
  const mapY = output.height - size.height - 20;
  const view = {
    x: camera.x - output.width / 2 / camera.zoom,
    y: camera.y - output.height / 2 / camera.zoom,
    width: output.width / camera.zoom,
    height: output.height / camera.zoom,
  };
  const bounds = union([...places.values(), view])!;
  const scale = Math.min(
    (size.width - 2 * padding) / bounds.width,
    (size.height - 2 * padding) / bounds.height,
  );
  const toMap = (box: Rectangle) => ({
    x: padding + (box.x - bounds.x) * scale,
    y: padding + (box.y - bounds.y) * scale,
    width: Math.max(2, box.width * scale),
    height: Math.max(2, box.height * scale),
  });

  function panToEvent(event: StagePointerEvent, immediate: boolean) {
    const localX = event.screenX - mapX - padding;
    const localY = event.screenY - mapY - padding;
    const targetX = bounds.x + localX / scale;
    const targetY = bounds.y + localY / scale;
    moveCamera(
      { x: targetX, y: targetY },
      { output: output.name, transition: immediate ? instant : motion.glide },
    );
  }

  const visible = places.size > 0;

  return (
    <Screen
      output={output.name}
      x={mapX}
      y={mapY}
      opacity={visible ? 1 : 0}
      transition={motion.glide}
    >
      <Rect
        {...size}
        radius={8}
        fill="#ffffffcc"
        border={{ width: 1, color: "#00000018" }}
        shadow={{ color: "#0000001f", blur: 18, y: 6 }}
        cursor="pointer"
        interactive={visible}
        scrollAxis="none"
        onPointerDown={(event) => {
          dragging.current = true;
          panToEvent(event, false);
        }}
        onPointerMove={(event) => {
          if (dragging.current) panToEvent(event, true);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerLeave={() => {
          dragging.current = false;
        }}
      />
      {[...places].map(([id, box]) => (
        <Rect
          key={id}
          {...toMap(box)}
          radius={1.5}
          fill={id === focused ? colors.accent : colors.ink}
          opacity={id === focused ? 0.9 : 0.35}
          interactive={false}
          transition={track}
        />
      ))}
      <Rect
        {...toMap(view)}
        radius={2}
        border={{ width: 1.5, color: colors.accent }}
        interactive={false}
        transition={track}
      />
    </Screen>
  );
}
