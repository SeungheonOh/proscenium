import { memo, useRef, useState, type ReactNode } from "react";
import { Box, Group, Rect } from "../components.js";
import { instant } from "../motion.js";
import { rotate, scale } from "../transform.js";
import type { Color } from "../color.js";
import type { StageKeyEvent, StagePointerEvent } from "../events.js";
import type { LayoutBox } from "../layout.js";
import type { BoxProps, ImageProps, PointerHandlers, RectProps, Style, TextProps } from "../props.js";
import { Pressable, type PressState } from "./Pressable.js";
import { useFocusable } from "./focus.js";
import { resolveStyle, StyleSheet, variants, type StateStyle } from "./styles.js";
import { makeStyles } from "./theme.js";
import { Icon, Label, type Tone } from "./views.js";

// Every control takes `style` for its root and a style for each of its parts. Any of
// them may be a function of the control's state, as Pressable's is. Looks by state
// are styles made once per theme, so a hover only swaps one made style for another
// and the compositor animates between them.

/** A pressable control's state, as its style functions see it. */
export interface ControlState extends PressState {
  selected: boolean;
  disabled: boolean;
}

type Look = "rest" | "hover" | "press";

function look({ hovered, pressed }: PressState): Look {
  return pressed ? "press" : hovered ? "hover" : "rest";
}

const pressScale = scale(0.97);
const restScale = scale(1);
const thumbRestScale = scale(1);
const thumbActiveScale = scale(1.14);
const tickHiddenScale = scale(0.55);

/** Image props a style may set. */
type ImageStyle = Omit<ImageProps, "src" | "ref" | "style" | `on${string}`>;

export type ButtonVariant = "plain" | "secondary" | "tinted" | "filled";

const buttonTones: Record<ButtonVariant, Tone> = {
  plain: "ink",
  secondary: "ink",
  tinted: "accent",
  filled: "onAccent",
};

const useButton = makeStyles(({ colors, radii, shadows, motion }) => ({
  button: variants({
    base: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      border: { width: 1, color: colors.accentClear },
      transition: { default: motion.pop, transform: motion.press },
    },
    variants: {
      variant: { plain: {}, secondary: {}, tinted: {}, filled: {} } satisfies Record<ButtonVariant, BoxProps>,
      size: {
        small: { height: 26, paddingX: 9, gap: 4, radius: radii.sm },
        medium: { height: 32, paddingX: 13, gap: 6, radius: radii.md },
      },
      look: { rest: {}, hover: {}, press: {} } satisfies Record<Look, BoxProps>,
      selected: { true: {}, false: {} },
      focusVisible: { true: { border: { width: 1, color: colors.focusRing } }, false: {} },
      disabled: { true: { opacity: 0.4 }, false: {} },
    },
    defaults: { variant: "plain", size: "medium", look: "rest", selected: false, focusVisible: false, disabled: false },
    compound: [
      { when: { variant: "plain", look: "rest" }, style: { fill: colors.clear } },
      { when: { variant: "plain", look: "hover" }, style: { fill: colors.hover } },
      { when: { variant: "plain", look: "press" }, style: { fill: colors.press } },
      { when: { variant: "secondary", look: "rest", focusVisible: false }, style: { fill: colors.raised, border: { width: 1, color: colors.cardLine }, shadow: shadows.knob } },
      { when: { variant: "secondary", look: "hover", focusVisible: false }, style: { fill: colors.hover, border: { width: 1, color: colors.controlHover }, shadow: shadows.knob } },
      { when: { variant: "secondary", look: "press", focusVisible: false }, style: { fill: colors.press, border: { width: 1, color: colors.controlHover }, shadow: shadows.knob } },
      { when: { variant: "tinted", look: "rest" }, style: { fill: colors.accentSoft } },
      { when: { variant: "tinted", look: "hover" }, style: { fill: colors.accentSoftHover } },
      { when: { variant: "tinted", look: "press" }, style: { fill: colors.accentSoftPress } },
      { when: { variant: "filled", look: "rest", focusVisible: false }, style: { fill: colors.accent, border: { width: 1, color: colors.specular } } },
      { when: { variant: "filled", look: "hover", focusVisible: false }, style: { fill: colors.accentHover, border: { width: 1, color: colors.specular } } },
      { when: { variant: "filled", look: "press", focusVisible: false }, style: { fill: colors.accentPress } },
      // A picked tool keeps its tint whatever the pointer does.
      { when: { variant: "plain", selected: true }, style: { fill: colors.accentTint } },
      { when: { selected: true, focusVisible: false }, style: { border: { width: 1, color: colors.accentLine } } },
    ],
  }),
  focusRingSm: StyleSheet.create({
    ring: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", radius: radii.sm - 1, border: { width: 1.5, color: colors.focusRing }, transition: motion.pop },
  }).ring,
  focusRingMd: StyleSheet.create({
    ring: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", radius: radii.md - 1, border: { width: 1.5, color: colors.focusRing }, transition: motion.pop },
  }).ring,
}));

export interface ButtonProps extends Omit<BoxProps, "children" | "style" | keyof PointerHandlers> {
  /** Its words; leave out for an icon alone. */
  label?: string;
  /** An image path or an imported image, before the label, tinted as the label is. */
  icon?: string;
  /** Plain (the default) shows only on hover; tinted is a soft accent; filled is the solid accent. */
  variant?: ButtonVariant;
  size?: "small" | "medium";
  /** On, as a tool picked in a toolbar: tinted and ringed with the accent. */
  selected?: boolean;
  disabled?: boolean;
  focusable?: boolean;
  autoFocus?: boolean;
  onPress?: () => void;
  style?: StateStyle<BoxProps, ControlState>;
  labelStyle?: StateStyle<TextProps, ControlState>;
  iconStyle?: StateStyle<ImageStyle, ControlState>;
}

/**
 * A button with a label, an icon or both: `<Button label="Save" variant="filled" onPress={save} />`.
 * Restyle it in any state: `style={({ hovered }) => hovered && styles.glow}`.
 */
export const Button = memo(function Button({
  label,
  icon,
  variant = "plain",
  size,
  selected = false,
  disabled = false,
  focusable = true,
  autoFocus = false,
  onPress,
  style,
  labelStyle,
  iconStyle,
  ...props
}: ButtonProps) {
  const { button, focusRingSm, focusRingMd } = useButton();
  const iconSize = size === "small" ? 14 : 16;
  const focusRing = size === "small" ? focusRingSm : focusRingMd;
  return (
    <Pressable
      {...props}
      disabled={disabled}
      focusable={focusable}
      autoFocus={autoFocus}
      onPress={onPress}
      style={(press) => [
        button({ variant, size, look: look(press), selected, focusVisible: press.focusVisible, disabled }),
        { transform: press.pressed ? pressScale : restScale },
        resolveStyle(style, { ...press, selected, disabled }),
      ]}
    >
      {(press) => {
        const state: ControlState = { ...press, selected, disabled };
        return (
          <>
            {icon && <Icon src={icon} size={iconSize} tone={buttonTones[variant]} style={resolveStyle(iconStyle, state)} />}
            {label !== undefined && (
              <Label variant="strong" tone={buttonTones[variant]} style={resolveStyle(labelStyle, state)}>{label}</Label>
            )}
            <Rect style={focusRing} opacity={press.focusVisible ? 1 : 0} interactive={false} />
          </>
        );
      }}
    </Pressable>
  );
});

const useIconButton = makeStyles(({ colors, radii, motion }) => ({
  button: variants({
    base: {
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
      radius: radii.md,
      border: { width: 1, color: colors.accentClear },
      transition: { default: motion.pop, transform: motion.press },
    },
    variants: {
      look: {
        rest: { fill: colors.clear },
        hover: { fill: colors.hover },
        press: { fill: colors.press },
      } satisfies Record<Look, BoxProps>,
      selected: { true: { fill: colors.accentTint, border: { width: 1, color: colors.accentLine } }, false: {} },
      focusVisible: { true: { border: { width: 1, color: colors.focusRing } }, false: {} },
      disabled: { true: { opacity: 0.4 }, false: {} },
    },
    defaults: { look: "rest", selected: false, focusVisible: false, disabled: false },
  }),
  focusRing: StyleSheet.create({
    ring: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", radius: radii.md - 1, border: { width: 1.5, color: colors.focusRing }, transition: motion.pop },
  }).ring,
}));

export interface IconButtonProps extends Omit<BoxProps, "children" | "style" | keyof PointerHandlers> {
  /** An image path or an imported image; or give children to draw something else. */
  icon?: string;
  children?: ReactNode;
  /** Its side, in pixels; defaults to 36. */
  size?: number;
  /** The icon's side; defaults to 20. */
  iconSize?: number;
  /** The icon's color, the theme's ink by default; null keeps the image's own colors. */
  iconTint?: Color | null;
  /** On, as a tool picked in a toolbar. */
  selected?: boolean;
  disabled?: boolean;
  focusable?: boolean;
  autoFocus?: boolean;
  onPress?: () => void;
  style?: StateStyle<BoxProps, ControlState>;
  iconStyle?: StateStyle<ImageStyle, ControlState>;
}

/** A square button holding an icon, as in a toolbar: `<IconButton icon={pen} selected={tool === "pen"} onPress={…} />`. */
export const IconButton = memo(function IconButton({
  icon,
  children,
  size = 36,
  iconSize = 20,
  iconTint,
  selected = false,
  disabled = false,
  focusable = true,
  autoFocus = false,
  onPress,
  style,
  iconStyle,
  ...props
}: IconButtonProps) {
  const { button: iconButton, focusRing } = useIconButton();
  return (
    <Pressable
      {...props}
      width={size}
      height={size}
      disabled={disabled}
      focusable={focusable}
      autoFocus={autoFocus}
      onPress={onPress}
      style={(press) => [
        iconButton({ look: look(press), selected, focusVisible: press.focusVisible, disabled }),
        { transform: press.pressed ? pressScale : restScale },
        resolveStyle(style, { ...press, selected, disabled }),
      ]}
    >
      {(press) => (
        <>
          {icon
            ? <Icon src={icon} size={iconSize} tint={iconTint} style={resolveStyle(iconStyle, { ...press, selected, disabled })} />
            : children}
          <Rect style={focusRing} opacity={press.focusVisible ? 1 : 0} interactive={false} />
        </>
      )}
    </Pressable>
  );
});

/** A switch's state, as its style functions see it. */
export interface SwitchState extends PressState {
  value: boolean;
  disabled: boolean;
}

const useSwitch = makeStyles(({ colors, shadows, motion }) => ({
  track: variants({
    base: {
      width: 40,
      height: 22,
      radius: 11,
      paddingX: 2,
      flexShrink: 0,
      alignItems: "center",
      transition: motion.pop,
    },
    variants: {
      value: { true: { justifyContent: "flex-end", fill: colors.accent }, false: { justifyContent: "flex-start", fill: colors.control } },
      hovered: { true: {}, false: {} },
      disabled: { true: { opacity: 0.4 }, false: {} },
    },
    defaults: { value: false, hovered: false, disabled: false },
    compound: [{ when: { value: false, hovered: true }, style: { fill: colors.controlHover } }],
  }),
  knob: StyleSheet.create({
    knob: { height: 18, radius: 9, fill: colors.knob, shadow: shadows.knob, transition: motion.glide },
  }).knob,
  focusRing: StyleSheet.create({
    ring: { position: "absolute", x: -2, y: -2, width: 44, height: 26, radius: 13, border: { width: 2, color: colors.focusRing }, transition: motion.pop },
  }).ring,
}));

export interface SwitchProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  focusable?: boolean;
  /** The track. */
  style?: StateStyle<BoxProps, SwitchState>;
  knobStyle?: StateStyle<RectProps, SwitchState>;
}

/** An on/off switch; the knob stretches on press and slides across smoothly on toggle. */
export const Switch = memo(function Switch({ value, onValueChange, disabled = false, focusable = true, style, knobStyle }: SwitchProps) {
  const styles = useSwitch();
  return (
    <Pressable
      disabled={disabled}
      focusable={focusable}
      onPress={() => onValueChange?.(!value)}
      style={(press) => [
        styles.track({ value, hovered: press.hovered, disabled }),
        resolveStyle(style, { ...press, value, disabled }),
      ]}
    >
      {(press) => (
        <>
          <Rect
            style={[styles.knob, resolveStyle(knobStyle, { ...press, value, disabled })]}
            width={press.pressed ? 22 : 18}
          />
          <Rect style={styles.focusRing} opacity={press.focusVisible ? 1 : 0} interactive={false} />
        </>
      )}
    </Pressable>
  );
});

// As tall as a medium button (28 and the track's 2 either side); the chosen card's corners
// follow the track's, 2 pixels in.
const useSegments = makeStyles(({ colors, radii, shadows, motion }) => ({
  ...StyleSheet.create({
    segments: {
      flexDirection: "row",
      flexShrink: 0,
      padding: 2,
      radius: radii.md,
      fill: colors.hover,
      border: { width: 1, color: colors.line },
    },
    focusRing: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%", radius: radii.md - 1, border: { width: 1.5, color: colors.focusRing }, transition: motion.pop },
    focusBorder: { border: { width: 1, color: colors.focusRing } },
    disabled: { opacity: 0.4 },
    segment: { height: 28, paddingX: 12, radius: radii.md - 2, flexShrink: 0, alignItems: "center", justifyContent: "center", transition: motion.pop },
    segmentHover: { fill: colors.hover },
    indicator: {
      position: "absolute",
      radius: radii.md - 2,
      fill: colors.raised,
      shadow: shadows.knob,
      transition: motion.glide,
    },
  }),
  motion,
}));

export interface SegmentedControlProps<T extends string | number> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange?: (value: T) => void;
  disabled?: boolean;
  focusable?: boolean;
  /** The row holding the segments. */
  style?: Style<BoxProps>;
  segmentStyle?: StateStyle<BoxProps, ControlState>;
  labelStyle?: StateStyle<TextProps, ControlState>;
  /** The card under the chosen segment. */
  indicatorStyle?: Style<RectProps>;
}

/** One of a few choices, side by side; a light card glides under the chosen one, with Left/Right keyboard support. */
function SegmentedControlOf<T extends string | number>({
  options,
  value,
  onChange,
  disabled = false,
  focusable = true,
  style,
  segmentStyle,
  labelStyle,
  indicatorStyle,
}: SegmentedControlProps<T>) {
  const styles = useSegments();
  // Where each segment was laid out, so the card can sit under the chosen one.
  const [boxes, setBoxes] = useState<Record<string, LayoutBox>>({});
  const chosen = boxes[String(value)];

  const focus = useFocusable({
    disabled: disabled || !focusable,
    onKeyDown: (event) => {
      if (!event.pressed || options.length === 0) return false;
      const currentIndex = Math.max(0, options.findIndex((o) => o.value === value));
      if (event.key === "Left") {
        const next = options[(currentIndex - 1 + options.length) % options.length]!;
        onChange?.(next.value);
        return true;
      }
      if (event.key === "Right") {
        const next = options[(currentIndex + 1) % options.length]!;
        onChange?.(next.value);
        return true;
      }
      if (event.key === "Home") {
        onChange?.(options[0]!.value);
        return true;
      }
      if (event.key === "End") {
        onChange?.(options[options.length - 1]!.value);
        return true;
      }
      return false;
    },
  });

  return (
    <Box style={[styles.segments, focus.focusVisible && styles.focusBorder, disabled && styles.disabled, style]}>
      <Rect style={styles.focusRing} opacity={focus.focusVisible ? 1 : 0} interactive={false} />
      {chosen && <Rect style={[styles.indicator, indicatorStyle]} {...chosen} />}
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            style={(press) => [
              styles.segment,
              press.hovered && !selected && !disabled && styles.segmentHover,
              resolveStyle(segmentStyle, { ...press, selected, disabled }),
            ]}
            disabled={disabled}
            onPress={() => {
              if (focusable) focus.focus("pointer");
              onChange?.(option.value);
            }}
            onLayout={(box) => setBoxes((all) => (sameBox(all[String(option.value)], box) ? all : { ...all, [option.value]: box }))}
          >
            {(press) => (
              <Label
                variant="strong"
                tone={selected ? "ink" : press.hovered ? "soft" : "muted"}
                transform={press.pressed ? pressScale : restScale}
                transition={{ default: styles.motion.pop, transform: styles.motion.press }}
                style={resolveStyle(labelStyle, { ...press, selected, disabled })}
              >
                {option.label}
              </Label>
            )}
          </Pressable>
        );
      })}
    </Box>
  );
}

function sameBox(a: LayoutBox | undefined, b: LayoutBox): boolean {
  return a !== undefined && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export const SegmentedControl = memo(SegmentedControlOf) as typeof SegmentedControlOf;

/** A slider's state, as its style functions see it. */
export interface SliderState {
  /** Held down, whether or not it has moved yet. */
  dragging: boolean;
  hovered: boolean;
  focused: boolean;
  focusVisible: boolean;
  disabled: boolean;
}

const useSlider = makeStyles(({ colors, shadows, motion }) => ({
  ...StyleSheet.create({
    track: { height: 20, justifyContent: "center", flexShrink: 0 },
    disabled: { opacity: 0.4 },
    rail: { position: "absolute", x: 0, y: 7, height: 6, radius: 3, fill: colors.track },
    fill: { position: "absolute", x: 0, y: 7, height: 6, radius: 3, fill: { from: colors.accentLight, to: colors.accent, angle: 0 } },
    hit: { position: "absolute", x: 0, y: 0, width: "100%", height: "100%" },
    thumb: {
      position: "absolute",
      y: 2,
      width: 16,
      height: 16,
      radius: 8,
      fill: colors.knob,
      border: { width: 1, color: colors.line },
      shadow: { ...shadows.knob, blur: 4 },
      transition: { default: motion.pop, transform: motion.press },
    },
    // Under the pointer or held, the thumb lifts: a deeper shadow and crisp scale.
    lifted: { shadow: { ...shadows.knob, blur: 8, y: 2 }, transform: thumbActiveScale },
    focusRing: {
      position: "absolute",
      y: -1,
      width: 22,
      height: 22,
      radius: 11,
      border: { width: 2, color: colors.focusRing },
      transition: motion.pop,
    },
  }),
  motion,
}));

export interface SliderProps {
  /** Where it is, from `min` to `max`. */
  value: number;
  onValueChange?: (value: number) => void;
  /** Defaults to 0 and 1. */
  min?: number;
  max?: number;
  /** Values it snaps to, as a distance between them; continuous without one. */
  step?: number;
  /** Pixels; defaults to 160. */
  width?: number;
  disabled?: boolean;
  focusable?: boolean;
  /** The box holding the parts. */
  style?: StateStyle<BoxProps, SliderState>;
  railStyle?: StateStyle<RectProps, SliderState>;
  fillStyle?: StateStyle<RectProps, SliderState>;
  thumbStyle?: StateStyle<RectProps, SliderState>;
}

const thumb = 16;

/**
 * A value along a track, dragged, clicked, or stepped via arrow keys.
 */
export const Slider = memo(function Slider({
  value,
  onValueChange,
  min = 0,
  max = 1,
  step,
  width = 160,
  disabled = false,
  focusable = true,
  style,
  railStyle,
  fillStyle,
  thumbStyle,
}: SliderProps) {
  const styles = useSlider();
  const [dragging, setDragging] = useState(false);
  // Moved since it was pressed: from then on the thumb follows the pointer at once.
  const [moved, setMoved] = useState(false);
  const [hovered, setHovered] = useState(false);
  const last = useRef({ value, min, max, step, onValueChange });
  last.current = { value, min, max, step, onValueChange };

  const commit = (raw: number) => {
    const { min: lo, max: hi, step: s, value: prev, onValueChange: emit } = last.current;
    let next = Math.min(hi, Math.max(lo, raw));
    if (s) next = Math.min(hi, lo + Math.round((next - lo) / s) * s);
    if (next !== prev) emit?.(next);
  };

  const focus = useFocusable({
    disabled: disabled || !focusable,
    onKeyDown: (event: StageKeyEvent) => {
      if (!event.pressed) return false;
      const span = last.current.max - last.current.min;
      const fine = last.current.step ?? span / 20;
      const coarse = last.current.step ? Math.max(last.current.step, span / 10) : span / 10;
      if (event.key === "Left" || event.key === "Down") {
        commit(last.current.value - fine);
        return true;
      }
      if (event.key === "Right" || event.key === "Up") {
        commit(last.current.value + fine);
        return true;
      }
      if (event.key === "Page_Down") {
        commit(last.current.value - coarse);
        return true;
      }
      if (event.key === "Page_Up") {
        commit(last.current.value + coarse);
        return true;
      }
      if (event.key === "Home") {
        commit(last.current.min);
        return true;
      }
      if (event.key === "End") {
        commit(last.current.max);
        return true;
      }
      return false;
    },
  });

  const state: SliderState = {
    dragging,
    hovered: hovered && !disabled,
    focused: focus.focused,
    focusVisible: focus.focusVisible,
    disabled,
  };
  const fraction = Math.min(Math.max((value - min) / (max - min || 1), 0), 1);
  const travel = width - thumb;
  // A held press reports where the pointer is on the hit area even off it, so the
  // thumb follows the pointer anywhere and stops at the ends.
  const pick = (event: StagePointerEvent) => {
    commit(min + Math.min(Math.max((event.localX - thumb / 2) / travel, 0), 1) * (max - min));
  };
  // While dragged the thumb follows the pointer at once; a click, and anything else, glides.
  const follow = dragging && moved ? undefined : styles.motion.glide;
  const thumbMotion = { default: styles.motion.pop, transform: styles.motion.press, x: follow ?? instant };
  return (
    <Box style={[styles.track, disabled && styles.disabled, resolveStyle(style, state)]} width={width}>
      <Rect style={[styles.rail, resolveStyle(railStyle, state)]} width={width} />
      <Rect
        style={[styles.fill, resolveStyle(fillStyle, state)]}
        width={Math.max(6, thumb / 2 + fraction * travel)}
        transition={follow}
      />
      <Rect
        style={styles.focusRing}
        x={fraction * travel - 3}
        opacity={focus.focusVisible ? 1 : 0}
        transition={thumbMotion}
        interactive={false}
      />
      <Rect
        style={[
          styles.thumb,
          { transform: dragging || state.hovered ? thumbActiveScale : thumbRestScale },
          (dragging || state.hovered) && styles.lifted,
          resolveStyle(thumbStyle, state),
        ]}
        x={fraction * travel}
        transition={thumbMotion}
      />
      <Group
        style={styles.hit}
        scrollAxis="none"
        cursor={disabled ? undefined : "pointer"}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={disabled ? undefined : (event) => {
          focus.markPressed();
          if (focusable) focus.focus("pointer");
          setDragging(true);
          setMoved(false);
          pick(event);
        }}
        onPointerMove={dragging ? (event) => {
          if (!moved) setMoved(true);
          pick(event);
        } : undefined}
        onPointerUp={() => setDragging(false)}
      />
    </Box>
  );
});

/** A checkbox's state, as its style functions see it. */
export interface CheckboxState extends PressState {
  value: boolean;
  disabled: boolean;
}

const useCheckbox = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 },
    disabled: { opacity: 0.4 },
    // The tick's two strokes, drawn rather than typed: a "✓" comes from whichever font has
    // one, with metrics of its own, and never sits in the middle of the box.
    arm: { position: "absolute", height: 2, radius: 1, fill: colors.onAccent },
    tick: {
      position: "absolute",
      x: 0,
      y: 0,
      width: 15,
      height: 15,
      transition: { default: motion.pop, transform: motion.pop },
    },
    focusRing: {
      position: "absolute",
      x: -4,
      y: -4,
      width: 23,
      height: 23,
      radius: Math.min(8, radii.sm + 1),
      border: { width: 2, color: colors.focusRing },
      transition: motion.pop,
    },
  }),
  box: variants({
    base: {
      width: 18,
      height: 18,
      radius: Math.min(6, radii.sm),
      alignItems: "center",
      justifyContent: "center",
      transition: { default: motion.pop, transform: motion.press },
    },
    variants: {
      value: {
        true: { fill: colors.accent, border: { width: 1.5, color: colors.accent } },
        false: { fill: colors.clear, border: { width: 1.5, color: colors.control } },
      },
      hovered: { true: {}, false: {} },
    },
    defaults: { value: false, hovered: false },
    compound: [
      { when: { value: false, hovered: true }, style: { fill: colors.hover, border: { width: 1.5, color: colors.controlHover } } },
    ],
  }),
}));

export interface CheckboxProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  /** Words after the box, which take presses too. */
  label?: string;
  disabled?: boolean;
  focusable?: boolean;
  style?: StateStyle<BoxProps, CheckboxState>;
  boxStyle?: StateStyle<BoxProps, CheckboxState>;
  labelStyle?: StateStyle<TextProps, CheckboxState>;
}

/** A box ticked on and off, with an optional label: `<Checkbox value={done} onValueChange={setDone} label="Done" />`. */
export const Checkbox = memo(function Checkbox({
  value,
  onValueChange,
  label,
  disabled = false,
  focusable = true,
  style,
  boxStyle,
  labelStyle,
}: CheckboxProps) {
  const styles = useCheckbox();
  return (
    <Pressable
      disabled={disabled}
      focusable={focusable}
      onPress={() => onValueChange?.(!value)}
      style={(press) => [styles.row, disabled && styles.disabled, resolveStyle(style, { ...press, value, disabled })]}
    >
      {(press) => {
        const state: CheckboxState = { ...press, value, disabled };
        return (
          <>
            <Box
              style={[
                styles.box({ value, hovered: press.hovered }),
                { transform: press.pressed ? pressScale : restScale },
                resolveStyle(boxStyle, state),
              ]}
            >
              <Tick shown={value} />
              <Rect style={styles.focusRing} opacity={press.focusVisible ? 1 : 0} interactive={false} />
            </Box>
            {label !== undefined && <Label style={resolveStyle(labelStyle, state)}>{label}</Label>}
          </>
        );
      }}
    </Pressable>
  );
});

/** A tick drawn inside an 18-pixel box (15x15 padding box), centred on it. */
function Tick({ shown }: { shown: boolean }) {
  const styles = useCheckbox();
  return (
    <Group style={styles.tick} opacity={shown ? 1 : 0} transform={shown ? restScale : tickHiddenScale}>
      <Rect style={styles.arm} x={2.4} y={8.6} width={4.8} transform={tickShort} />
      <Rect style={styles.arm} x={3.9} y={6.4} width={9.4} transform={tickLong} />
    </Group>
  );
}

const tickShort = rotate(45);
const tickLong = rotate(-47);

export interface ProgressBarProps {
  /** How far along, from 0 to 1; null for work of unknown length, which sweeps cleanly across. */
  value: number | null;
  /** Pixels, or a percentage of its Box; defaults to filling it. */
  width?: BoxProps["width"];
  /** The bar's color; the accent by default. */
  color?: Color;
  style?: Style<BoxProps>;
  fillStyle?: Style<RectProps>;
}

const useProgress = makeStyles(({ colors, motion }) => ({
  ...StyleSheet.create({
    track: { height: 6, radius: 3, fill: colors.track, clip: true },
    fill: { position: "absolute", x: 0, y: 0, height: 6, radius: 3, transition: motion.glide },
    sweep: { position: "absolute", y: 0, width: "38%", height: 6, radius: 3 },
  }),
  colors,
}));

const fromNothing = { width: 0 } as const;
const sweepFadeIn = { opacity: 0 } as const;

/**
 * How much of something is done, as a filling bar. Its fill glides to each new value;
 * work of unknown length sweeps a smooth pill across the clipped track.
 */
export const ProgressBar = memo(function ProgressBar({ value, width, color, style, fillStyle }: ProgressBarProps) {
  const styles = useProgress();
  const known = value !== null;
  const wasKnown = useRef(known);
  const grows = known && !wasKnown.current;
  wasKnown.current = known;
  const [trackWidth, setTrackWidth] = useState(160);
  const fraction = value === null ? 1 : Math.min(Math.max(value, 0), 1);
  const pillWidth = Math.max(24, trackWidth * 0.38);

  return (
    <Box
      style={[styles.track, style]}
      width={width}
      flexShrink={width !== undefined ? 0 : undefined}
      alignSelf={width === undefined ? "stretch" : undefined}
      onLayout={(box) => setTrackWidth(box.width)}
    >
      {known ? (
        <Rect
          key="known"
          style={[styles.fill, fillStyle]}
          fill={color ?? styles.colors.accent}
          width={`${fraction * 100}%`}
          initial={grows ? fromNothing : undefined}
        />
      ) : (
        <Rect
          key={`unknown-${Math.round(trackWidth)}`}
          style={[styles.sweep, fillStyle]}
          fill={color ?? styles.colors.accent}
          x={-pillWidth}
          width={pillWidth}
          initial={sweepFadeIn}
          animate={{
            x: [-pillWidth, trackWidth],
            duration: 1.35,
            ease: "ease-in-out",
            iterations: Infinity,
          }}
        />
      )}
    </Box>
  );
});
