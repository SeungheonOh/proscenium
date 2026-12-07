import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  effectShader,
  Group,
  Rect,
  scale,
  Text,
  type StagePointerEvent,
  type StageWheelEvent,
  type TextProps,
} from "proscenium";
import { config } from "../config.js";
import { alpha, contrast, mix, mouseButton, useLook, type Look } from "../style.js";
import { advance, fitGlyph, inkTop } from "../system/glyphs.js";
import { glyph, type GlyphName } from "../ui.js";
import { TipContext } from "./Tooltips.js";

/** What is behind the bar's items: nothing, the theme's color frosted, or solid theme background. */
export type Backdrop = "clear" | "glass" | "solid";
export const backdrops: readonly Backdrop[] = ["clear", "glass", "solid"];
export const backdropKey = `omarchy.bar.background.${config.barBackground}`;

export const glassTint = 0.65;
export const inkShade: Record<Backdrop, number> = { clear: 1, glass: 0.35, solid: 0 };

/** Soft shadow behind bar ink so text stays readable over clear or glassy wallpapers. */
export const inkShadow = effectShader({
  uniforms: { tint: 4, strength: 1, reach: 1 },
  gate: "strength",
  source: `
vec4 effect(vec2 position) {
  vec4 color = content(position);
  float cover = 0.0;
  for (int i = 0; i < 8; i++) {
    float turn = float(i) * 0.7853982;
    vec2 away = vec2(cos(turn), sin(turn)) * reach;
    cover += content(position + away).a * 0.5 + content(position + away * 0.66).a * 0.75 + content(position + away * 0.33).a;
  }
  float shade = clamp(cover * 0.2, 0.0, 1.0) * strength * tint.a;
  return color + vec4(tint.rgb, 1.0) * shade * (1.0 - color.a);
}`,
});

const fadedInks = new Map<string, string>();

/** Ink strength for dimmed bar items, maintaining at least 3:1 contrast over the glass bar. */
export function faded(look: Look, strength = 0.45): string {
  const { text, background } = look.color;
  const key = `${text}${background}${strength}`;
  const known = fadedInks.get(key);
  if (known) return known;
  const glass = mix(background, text, (1 - glassTint) / 2);
  let amount = strength;
  while (amount < 1 && contrast(mix(glass, text, amount), glass) < 3) amount += 0.05;
  const ink = alpha(text, amount);
  fadedInks.set(key, ink);
  return ink;
}

export const BarContext = createContext({ height: 26, scale: 1 });
export const SlotContext = createContext(13.5);
export const barSlotCenter = SlotContext;

type Tone = "text" | "accent" | "red" | "yellow";

interface BarIconProps {
  icon?: GlyphName;
  char?: string;
  color?: string;
  tone?: Tone;
  center?: number;
}

/** An icon on the bar, optically scaled to barIcon size and centered in its slot. */
export function BarIcon({ icon, char, color, tone = "text", center }: BarIconProps) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const middle = useContext(SlotContext);
  const mark = icon === "omarchy";
  const text = char ?? (icon ? glyph[icon] : "");
  const fit = fitGlyph(text, look.size.barIcon, center ?? middle, height, scale, mark);
  return (
    <Text
      font={mark ? "omarchy" : look.font}
      size={fit.size}
      x={fit.x}
      y={fit.y}
      color={color ?? look.color[tone]}
      maxLines={1}
      interactive={false}
      transition={{ color: look.motion.theme }}
    >
      {text}
    </Text>
  );
}

interface BarLabelProps extends Pick<TextProps, "color" | "weight"> {
  size?: number;
  left?: number;
  children: string;
}

/** Width of monospace TEXT at SIZE pixels. */
export function textWidth(text: string, size: number): number {
  return [...text].length * size * advance;
}

/** Text centered vertically on the bar's optical midline. */
export function BarLabel({ size, left, children, color, weight }: BarLabelProps) {
  const look = useLook();
  const { height, scale } = useContext(BarContext);
  const middle = useContext(SlotContext);
  const pixels = size === undefined ? look.type.body : look.px(size);
  const x = left ?? Math.round((middle - textWidth(children, pixels) / 2) * scale) / scale;
  return (
    <Text
      font={look.font}
      size={pixels}
      weight={weight}
      x={x}
      y={inkTop(height, pixels, scale)}
      color={color ?? look.color.text}
      maxLines={1}
      interactive={false}
      transition={{ color: look.motion.theme }}
    >
      {children}
    </Text>
  );
}

export interface ItemProps {
  x: number;
  width: number;
  open?: boolean;
  mark?: number;
  center?: number;
  onPress?: () => void;
  onSecondaryPress?: () => void;
  onMiddlePress?: () => void;
  onWheel?: (event: StageWheelEvent) => void;
  onHover?: (hovered: boolean) => void;
  gives?: boolean;
  tip?: string;
  opacity?: number;
  interactive?: boolean;
  glides?: boolean;
  children: ReactNode;
}

/** A bar widget item with press scale feedback, active underline indicator, and hover tooltip. */
export function Item({
  x,
  width,
  open = false,
  mark,
  center,
  onPress,
  onSecondaryPress,
  onMiddlePress,
  onWheel,
  onHover,
  gives = true,
  tip,
  opacity = 1,
  interactive = true,
  glides = false,
  children,
}: ItemProps) {
  const look = useLook();
  const { height } = useContext(BarContext);
  const askTip = useContext(TipContext);
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState<number | null>(null);
  const [pressedSince, setPressedSince] = useState(false);
  const owner = useRef({}).current;
  const middle = center ?? width / 2;
  const line = mark ?? Math.max(look.px(10), Math.round(width * 0.55));

  const tipped = hovered && interactive && !open && !pressedSince && !look.touch && tip !== undefined;
  useEffect(() => {
    askTip(owner, tipped ? { text: tip, x: x + middle } : null);
  }, [tipped, tip, x, middle, askTip, owner]);
  useEffect(() => () => askTip(owner, null), [askTip, owner]);

  const inside = (event: StagePointerEvent) =>
    event.localX >= 0 && event.localY >= 0 && event.localX <= width && event.localY <= height;
  const pressed = held !== null && gives;

  return (
    <Group
      x={x}
      width={width}
      height={height}
      opacity={opacity}
      transition={{ opacity: look.motion.dim, x: glides ? look.motion.layout : look.motion.instant }}
    >
      <SlotContext.Provider value={middle}>
        <Group
          width={width}
          height={height}
          originX={middle / width}
          transform={scale(pressed ? 0.9 : 1)}
          transition={{ transform: look.motion.press }}
        >
          {children}
        </Group>
      </SlotContext.Provider>
      <Rect
        x={Math.floor(middle - line / 2)}
        y={height - look.px(2) - look.px(2)}
        width={line}
        height={look.px(2)}
        radius={look.px(1)}
        fill={look.color.accent}
        opacity={open ? 0.9 : 0}
        interactive={false}
        transition={{ opacity: look.motion.mark, fill: look.motion.theme, x: look.motion.layout, width: look.motion.layout }}
      />
      {interactive && (
        <Group
          width={width}
          height={height}
          cursor="pointer"
          onPointerEnter={() => {
            setHovered(true);
            onHover?.(true);
          }}
          onPointerLeave={() => {
            setHovered(false);
            setHeld(null);
            setPressedSince(false);
            onHover?.(false);
          }}
          onPointerDown={(event) => {
            const button = event.button ?? mouseButton.left;
            if (button !== mouseButton.left && button !== mouseButton.right && button !== mouseButton.middle) return;
            setHeld(button);
            setPressedSince(true);
          }}
          onPointerUp={(event) => {
            const button = held;
            setHeld(null);
            if (button === null || !inside(event)) return;
            if (button === mouseButton.left) onPress?.();
            else if (button === mouseButton.right) onSecondaryPress?.();
            else onMiddlePress?.();
          }}
          onWheel={onWheel}
        />
      )}
    </Group>
  );
}
