/**
 * The shell's parts, drawn the way Omarchy's shell draws them: square cards with
 * the window border around them, 28-pixel rows, controls as a 4% wash with a
 * hairline, the selected thing in the accent. Every surface is built from these
 * so the bar, its popups, the menu and the launcher read as one hand.
 */

import { memo, useMemo, type ReactNode } from "react";
import { Box, Rect, Text, translate, useOutputs, type BoxProps, type TextProps } from "proscenium";
import {
  createTheme,
  darkTheme,
  lightTheme,
  Pressable,
  Slider as KitSlider,
  ThemeProvider,
  type Theme,
} from "proscenium/ui";
import { frosted } from "./shaders.js";
import { alpha, useLook, type Look } from "./style.js";
import { inkShift } from "./system/glyphs.js";

/** Nerd Font glyphs the shell uses, by what they mean. */
export const glyph = {
  // Omarchy's own mark, from its one-glyph font (assets/fonts/omarchy.ttf).
  omarchy: "",
  // Status
  bluetooth: "\u{f00af}",
  bluetoothConnected: "\u{f00b1}",
  bluetoothOff: "\u{f00b2}",
  wifi4: "\u{f0928}",
  wifi3: "\u{f0925}",
  wifi2: "\u{f0922}",
  wifi1: "\u{f091f}",
  wifiOff: "\u{f092d}",
  wifiLock: "\u{f092a}",
  ethernet: "\u{f0200}",
  volumeHigh: "\u{f057e}",
  volumeMedium: "\u{f0580}",
  volumeLow: "\u{f057f}",
  volumeMute: "\u{f075f}",
  microphone: "\u{f036c}",
  cpu: "\u{f035b}",
  memory: "\u{efc5}",
  battery: "\u{f0079}",
  power: "\u{f0425}",
  // Status, as the bar and its popups show it
  wifi0: "\u{f092f}",
  offline: "\u{f0319}",
  volumeOff: "\u{f0581}",
  microphoneOff: "\u{f036d}",
  battery80: "\u{f0081}",
  battery50: "\u{f007e}",
  battery20: "\u{f007b}",
  batteryAlert: "\u{f0083}",
  batteryCharging: "\u{f0084}",
  cast: "\u{f0118}",
  cellphone: "\u{f011c}",
  radar: "\u{f0437}",
  copy: "\u{f018f}",
  spark: "\u{f0674}",
  cursor: "\u{f01c0}",
  eye: "\u{f0208}",
  bell: "\u{f009a}",
  bellOff: "\u{f009b}",
  tune: "\u{f062e}",
  timer: "\u{f051b}",
  // Devices
  headphones: "\u{f02cb}",
  speaker: "\u{f04c3}",
  keyboard: "\u{f030c}",
  mouse: "\u{f037d}",
  phone: "\u{f03f2}",
  laptop: "\u{f0322}",
  monitor: "\u{f0379}",
  gamepad: "\u{f0296}",
  tablet: "\u{f04f6}",
  // Actions and things
  search: "\u{f0349}",
  apps: "\u{f003b}",
  terminal: "\u{f018d}",
  browser: "\u{f059f}",
  folder: "\u{f024b}",
  file: "\u{f0214}",
  editor: "\u{f0169}",
  clipboard: "\u{f014c}",
  calculator: "\u{f00ec}",
  palette: "\u{f03d8}",
  image: "\u{f02e9}",
  camera: "\u{f0100}",
  cog: "\u{f0493}",
  info: "\u{f02fc}",
  book: "\u{f00ba}",
  bolt: "\u{f0241}",
  moon: "\u{f0594}",
  sun: "\u{f0599}",
  lock: "\u{f033e}",
  logout: "\u{f0343}",
  restart: "\u{f0709}",
  layoutDwindle: "\u{ebeb}",
  layoutMaster: "\u{f0574}",
  layoutScroll: "\u{f0576}",
  reload: "\u{f0450}",
  remote: "\u{f0318}",
  grid: "\u{f0570}",
  infinity: "\u{f06e4}",
  window: "\u{f05af}",
  rocket: "\u{f14de}",
  trash: "\u{f0a7a}",
  link: "\u{f0337}",
  text: "\u{f09a8}",
  calendar: "\u{f00ed}",
  // Drawing on the canvas
  pencil: "\u{f03eb}",
  square: "\u{f0763}",
  arrowTopRight: "\u{f005c}",
  type: "\u{f0284}",
  eraser: "\u{f01fe}",
  // Marks
  check: "\u{f012c}",
  close: "\u{f0156}",
  plus: "\u{f0415}",
  minus: "\u{f0374}",
  chevronRight: "\u{f0142}",
  chevronLeft: "\u{f0141}",
  chevronDown: "\u{f0140}",
  chevronUp: "\u{f0143}",
  arrowLeft: "\u{f004d}",
  dot: "\u{f444}",
  circle: "\u{f0765}",
  circleOutline: "\u{f0766}",
  spinner: "\u{f0772}",
  play: "\u{f040a}",
  pause: "\u{f03e4}",
  next: "\u{f04ad}",
  previous: "\u{f04ae}",
} as const;

export type GlyphName = keyof typeof glyph;

export type TextRole = "caption" | "small" | "body" | "subtitle" | "title" | "heading" | "display";

interface LabelProps extends Omit<TextProps, "size" | "font"> {
  role?: TextRole;
  /** "text" by default; a key of the look's colors, or any color. */
  tone?: "text" | "bright" | "dim" | "faint" | "accent" | "red" | "green" | "yellow" | "onAccent";
}

/** Text in the shell's font at one of its sizes. Single-line unless given a width and maxLines. */
export function Label({ role = "body", tone = "text", color, maxLines = 1, ...props }: LabelProps) {
  const look = useLook();
  return (
    <Text
      font={look.font}
      size={look.type[role]}
      color={color ?? look.color[tone]}
      maxLines={maxLines}
      transition={{ color: look.motion.theme }}
      {...props}
    />
  );
}

interface GlyphProps extends Omit<TextProps, "size" | "font" | "children"> {
  icon: GlyphName;
  /** Pixels at font size 12: 14 unless given. */
  size?: number;
  tone?: LabelProps["tone"];
}

/**
 * One icon. Nerd Font icons are drawn in a square cell as wide as the size is
 * tall, so icons of a column line up whatever their own widths.
 */
export function Glyph({ icon, size = 14, tone = "text", color, ...props }: GlyphProps) {
  const look = useLook();
  const pixels = look.px(size);
  return (
    <Text
      font={icon === "omarchy" ? "omarchy" : look.font}
      size={pixels}
      width={Math.round(pixels * 1.25)}
      align="center"
      color={color ?? look.color[tone]}
      maxLines={1}
      transition={{ color: look.motion.theme }}
      {...props}
    >
      {glyph[icon]}
    </Text>
  );
}

/**
 * A glyph centered on its ink. Nerd Font icons are drawn wider than the cell
 * the font advances by, so `Glyph`, which centers the cell, shows them up to a
 * fifth of their size right of center; this moves each back by what the font
 * says its outline is off by, to the nearest device pixel.
 */
export function Icon(props: GlyphProps) {
  const look = useLook();
  const scale = useOutputs()[0]?.scale ?? 1;
  const shift = props.icon === "omarchy" ? 0 : inkShift(glyph[props.icon]) * look.px(props.size ?? 14);
  return <Glyph {...props} transform={translate(Math.round(shift * scale) / scale, 0)} />;
}

/**
 * The corner of a row, a button or a field inside a card: tighter than the
 * card's own, so the two read as nested; what is small enough stays a capsule.
 */
export function innerRadius(look: Look): number {
  return Math.round(look.radius * 0.6);
}

interface CardProps extends BoxProps {
  /**
   * "popup": what drops from the bar, edged with the window border. "menu": the
   * menu, the launcher and their kin, edged with the text color. "tooltip": a
   * popup's small kin, edged as one with a line half as heavy.
   */
  variant?: "popup" | "menu" | "tooltip";
}

/**
 * A surface floating over the desktop: the background color, a border, a shadow. Lays out as a column.
 * A popup or a menu is frosted: what is behind it shows through the background color as soft color, as
 * under Hyprland's blur. A card given a `fill` of its own is filled with that and is not.
 */
export function Card({ variant = "popup", children, shaders, ...props }: CardProps) {
  const look = useLook();
  const { color } = look;
  const border =
    variant === "menu" ? { width: 1, color: color.menuBorder } : { width: variant === "popup" ? 2 : 1, color: color.popupBorder };
  const glass = variant !== "tooltip" && props.fill === undefined;
  const frost = useMemo(() => frosted(look), [look]);
  return (
    <Box
      flexDirection="column"
      fill={glass ? alpha(color.background, 0) : alpha(color.background, 0.97)}
      shaders={glass ? [frost, ...(shaders ?? [])] : shaders}
      radius={look.radius}
      border={border}
      shadow={{ color: color.shadow, blur: variant === "tooltip" ? 12 : 40, y: variant === "tooltip" ? 4 : 16 }}
      padding={variant === "tooltip" ? look.space.md : look.size.popupPad}
      transition={{ default: look.motion.layout, fill: look.motion.theme, border: look.motion.theme }}
      {...props}
    >
      {children}
    </Box>
  );
}

/** A hairline across a card. */
export function Divider({ margin }: { margin?: number }) {
  const look = useLook();
  return <Rect height={1} fill={look.color.divider} marginTop={margin ?? look.space.lg} marginBottom={margin ?? look.space.lg} />;
}

/** A small caption over a group of rows. */
export function SectionLabel({ children }: { children: ReactNode }) {
  const look = useLook();
  return (
    <Label role="caption" tone="dim" weight={600} marginBottom={look.space.sm}>
      {String(children).toUpperCase()}
    </Label>
  );
}

interface RowProps {
  icon?: GlyphName;
  /** Tints the icon, e.g. the accent for something on. */
  iconTone?: LabelProps["tone"];
  label: string;
  /** Dimmer text after the label: a state, a value. */
  detail?: string;
  /** At the row's end: a shortcut, a chevron, a switch. */
  trailing?: ReactNode;
  /** The keyboard's choice, or the thing that is on: accent text on a wash, a hairline around. */
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  onHoverChange?: (hovered: boolean) => void;
  width?: BoxProps["width"];
}

/** One row of a menu or a popup's list: icon, label, detail, and something at the end. */
export const Row = memo(function Row({
  icon,
  iconTone,
  label,
  detail,
  trailing,
  selected = false,
  disabled = false,
  onPress,
  onHoverChange,
  width,
}: RowProps) {
  const look = useLook();
  const { color, space, size } = look;
  return (
    <Pressable
      onPress={onPress}
      onHoverChange={onHoverChange}
      disabled={disabled || !onPress}
      style={({ hovered, pressed }) => ({
        width,
        height: size.row,
        flexDirection: "row",
        alignItems: "center",
        gap: space.lg,
        paddingX: size.rowPadX,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : selected || hovered ? color.fillHover : alpha(color.text, 0),
        border: { width: 1, color: selected ? color.lineHover : alpha(color.text, 0) },
        cursor: onPress && !disabled ? "pointer" : undefined,
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.quick },
      })}
    >
      {icon && <Glyph icon={icon} tone={selected ? "accent" : (iconTone ?? "text")} />}
      <Label tone={selected ? "accent" : "text"} flexShrink={1}>
        {label}
      </Label>
      {detail !== undefined && (
        <Label role="small" tone="dim" flexShrink={1}>
          {detail}
        </Label>
      )}
      <Box flexGrow={1} />
      {trailing}
    </Pressable>
  );
});

interface ButtonProps {
  label?: string;
  icon?: GlyphName;
  onPress?: () => void;
  /** Filled with the accent: the one thing a surface most wants pressed. */
  primary?: boolean;
  /** On, for a button that toggles: a stronger wash. */
  active?: boolean;
  disabled?: boolean;
  flexGrow?: number;
  width?: BoxProps["width"];
}

/** A control: a 4% wash with a hairline, or the accent when primary. */
export function Button({ label, icon, onPress, primary = false, active = false, disabled = false, flexGrow, width }: ButtonProps) {
  const look = useLook();
  const { color, space, size } = look;
  const ink = primary ? "onAccent" : active ? "accent" : "text";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ hovered, pressed }) => ({
        height: size.control,
        width,
        flexGrow,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space.md,
        paddingX: label ? size.controlPadX : 0,
        minWidth: size.control,
        radius: innerRadius(look),
        fill: primary
          ? pressed
            ? alpha(color.accent, 0.8)
            : color.accent
          : pressed
            ? color.fillPressed
            : active
              ? color.fillSelected
              : hovered
                ? color.fillHover
                : color.fill,
        border: { width: 1, color: primary ? color.accent : hovered ? color.lineHover : alpha(color.text, 0.25) },
        cursor: disabled ? undefined : "pointer",
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.quick },
      })}
    >
      {icon && <Glyph icon={icon} tone={ink} />}
      {label && (
        <Label tone={ink} weight={primary ? 600 : 400}>
          {label}
        </Label>
      )}
    </Pressable>
  );
}

/** An on/off switch: a square track whose block slides across, filled with the accent when on. */
export function Toggle({ value, onChange, disabled = false }: { value: boolean; onChange?: (value: boolean) => void; disabled?: boolean }) {
  const look = useLook();
  const { color } = look;
  const height = look.px(16);
  const width = look.px(30);
  const knob = height - 6;
  return (
    <Pressable
      onPress={() => onChange?.(!value)}
      disabled={disabled}
      hitSlop={6}
      style={({ hovered }) => ({
        width,
        height,
        radius: look.radius,
        fill: value ? color.accent : hovered ? color.fillHover : color.fill,
        border: { width: 1, color: value ? color.accent : color.line },
        cursor: "pointer",
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.quick },
      })}
    >
      <Rect
        x={value ? width - knob - 3 : 3}
        y={3}
        width={knob}
        height={knob}
        radius={look.radius}
        fill={value ? color.onAccent : color.text}
        transition={{ default: look.motion.layout }}
        interactive={false}
      />
    </Pressable>
  );
}

/** A value along a thin square track, dragged or clicked. */
export function Slider({ value, onChange, width, max = 1 }: { value: number; onChange?: (value: number) => void; width: number; max?: number }) {
  const look = useLook();
  const { color } = look;
  return (
    <KitSlider
      value={value}
      max={max}
      onValueChange={onChange}
      width={width}
      railStyle={{ fill: color.fillSelected, radius: look.radius, height: look.px(4) }}
      fillStyle={{ fill: color.accent, radius: look.radius, height: look.px(4) }}
      thumbStyle={({ hovered, dragging }) => ({
        fill: color.bright,
        radius: look.radius,
        border: { width: 0 },
        shadow: { blur: 0, color: "#00000000" },
        transform: undefined,
        width: look.px(dragging || hovered ? 6 : 4),
        height: look.px(14),
      })}
    />
  );
}

/** A key as the hotkeys list and hints show it; COLOR is its text's instead of the dim tone. */
export function Keycap({ children, color: ink }: { children: string; color?: string }) {
  const look = useLook();
  const { color, space } = look;
  return (
    <Box
      height={look.px(18)}
      minWidth={look.px(18)}
      paddingX={space.md}
      alignItems="center"
      justifyContent="center"
      radius={innerRadius(look)}
      fill={color.fill}
      border={{ width: 1, color: alpha(color.text, 0.25) }}
    >
      <Label role="caption" tone="dim" color={ink} weight={600}>
        {children}
      </Label>
    </Box>
  );
}

/** Keys of a shortcut side by side: "Super+Space" as two caps. */
export function Keys({ keys, color }: { keys: string; color?: string }) {
  const look = useLook();
  return (
    <Box flexDirection="row" gap={look.space.xs} flexShrink={0}>
      {keys.split("+").map((key) => (
        <Keycap key={key} color={color}>
          {key}
        </Keycap>
      ))}
    </Box>
  );
}

/** The kit's theme for the look, for its text fields, scroll views and menus. */
function kitTheme(look: Look): Theme {
  const { color } = look;
  const body = { font: look.font, size: look.type.body, weight: 400, lineHeight: 1.5 } as const;
  return createTheme(
    {
      font: look.font,
      colors: {
        ink: color.bright,
        soft: color.text,
        muted: color.dim,
        faint: color.faint,
        inverse: color.background,
        onAccent: color.onAccent,
        paper: color.background,
        accent: color.accent,
        accentLight: color.accent,
        accentHover: color.accent,
        accentPress: alpha(color.accent, 0.8),
        accentSoft: alpha(color.accent, 0.14),
        accentSoftHover: alpha(color.accent, 0.2),
        accentSoftPress: alpha(color.accent, 0.26),
        accentTint: alpha(color.accent, 0.14),
        accentLine: alpha(color.accent, 0.6),
        accentClear: alpha(color.accent, 0),
        focusRing: alpha(color.accent, 0.6),
        selection: alpha(color.accent, 0.35),
        scrim: color.scrim,
        specular: alpha(color.text, 0),
        danger: color.red,
        hover: color.fillHover,
        press: color.fillPressed,
        line: color.divider,
        track: color.fillSelected,
        control: color.fill,
        controlHover: color.fillHover,
        knob: color.bright,
        raised: color.raised,
        glass: color.background,
        card: color.background,
        cardLine: alpha(color.text, 0.25),
        clear: alpha(color.text, 0),
      },
      type: {
        body,
        strong: { ...body, weight: 600 },
        caption: { ...body, size: look.type.small, lineHeight: 1.5 },
        title: { ...body, size: look.type.heading, weight: 600, lineHeight: 1.4 },
      },
      radii: { sm: look.radius, md: look.radius, lg: look.radius },
      surfaceBlur: 0,
    },
    look.palette.mode === "dark" ? darkTheme : lightTheme,
  );
}

/** Puts the look on proscenium/ui's own controls (TextField, ScrollView, …) used below it. */
export function KitTheme({ children }: { children: ReactNode }) {
  const look = useLook();
  const theme = useMemo(() => kitTheme(look), [look]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
