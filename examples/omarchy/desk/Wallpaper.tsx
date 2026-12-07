import { memo, useEffect, useState, useSyncExternalStore } from "react";
import { Group, Image, Rect, Text } from "proscenium";
import {
  backgroundAfter,
  backgroundFailed,
  backgroundRead,
  backgroundsOf,
  currentLayers,
  subscribeLayers,
  wantBackground,
  wipe,
  wipeMotion,
  wipeSeconds,
} from "../backgrounds.js";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import { glyph } from "../ui.js";

function wallpaperOf(theme: string): readonly string[] {
  return backgroundsOf(theme);
}

/**
 * A workspace's wallpaper: the theme's background, or without one the Omarchy
 * mark over the theme's background.
 */
export const Wallpaper = memo(function Wallpaper({
  name,
  width,
  height,
  radius,
}: {
  name: string;
  width: number;
  height: number;
  radius: number;
}) {
  const { theme, background } = useSession();
  const look = useLook();
  useEffect(() => wantBackground(background), [background]);
  const layers = useSyncExternalStore(subscribeLayers, currentLayers);
  const list = wallpaperOf(theme.id);
  const [wiped, setWiped] = useState(true);
  useEffect(() => {
    setWiped(false);
    const timer = setTimeout(() => setWiped(true), wipeSeconds * 1000 + 100);
    return () => clearTimeout(timer);
  }, [background]);
  const ahead = list.length > 1 && wiped ? backgroundAfter(theme.id, background) : null;
  const mark = Math.round(Math.min(width, height) * 0.22);
  return (
    <Group interactive={false}>
      <Rect width={width} height={height} radius={radius} fill={look.color.background} transition={{ fill: look.motion.theme }} />
      {layers.map((layer, index) => (
        <Image
          key={layer.serial}
          layoutId={index === 0 ? `wallpaper:${name}:${layer.src}` : undefined}
          src={layer.src}
          fit="cover"
          width={width}
          height={height}
          radius={radius}
          shaders={[{ id: "wipe", shader: wipe, uniforms: { closed: layer.open ? 0 : 1 }, transition: wipeMotion }]}
          onLoad={() => backgroundRead(layer.src)}
          onError={() => backgroundFailed(layer.src)}
        />
      ))}
      {ahead && !layers.some((layer) => layer.src === ahead) && (
        <Image key={`ahead:${ahead}`} src={ahead} fit="cover" width={1} height={1} shaders={[{ id: "wipe", shader: wipe, uniforms: { closed: 1 } }]} />
      )}
      {!background && (
        <Text
          key="mark"
          x={0}
          y={(height - mark * 1.2) / 2}
          width={width}
          align="center"
          font="omarchy"
          size={mark}
          color={look.color.accent}
          transition={{ color: look.motion.theme }}
        >
          {glyph.omarchy}
        </Text>
      )}
    </Group>
  );
});
