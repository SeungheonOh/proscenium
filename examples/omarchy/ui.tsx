/**
 * The shell's parts, drawn the way Omarchy's shell draws them: square cards with
 * the window border around them, 28-pixel rows, controls as a 4% wash with a
 * hairline, the selected thing in the accent. Every surface is built from these
 * so the bar, its popups, the menu and the launcher read as one hand.
 */

import { memo, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box,
  effectShader,
  Group,
  instant,
  Rect,
  scale,
  Text,
  translate,
  type BoxProps,
  type LayoutBox,
  type Paint,
  type StagePointerEvent,
  type TextProps,
} from "proscenium";
import {
  createTheme,
  darkTheme,
  lightTheme,
  Pressable,
  ThemeProvider,
  useFocusable,
  type Theme,
} from "proscenium/ui";
import { frosted } from "./shaders.js";
import { alpha, cardBorderSize, mix, useLook, type Look } from "./style.js";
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
  /** Omarchy's capture menu: Color, Text and QR Code. */
  eyedropper: "\u{f00c9}",
  textScan: "\u{f0d11}",
  qrcode: "\u{f0432}",
  cog: "\u{f0493}",
  info: "\u{f02fc}",
  book: "\u{f00ba}",
  bolt: "\u{f0241}",
  moon: "\u{f0594}",
  sun: "\u{f0599}",
  lock: "\u{f033e}",
  logout: "\u{f0343}",
  restart: "\u{f0709}",
  // Omarchy's workspace marks: a square tiles, a circle scrolls; the master layout's quilt is proscenium's own.
  layoutDwindle: "\u{f14fb}",
  layoutMaster: "\u{f0574}",
  layoutScroll: "\u{f0765}",
  layoutFloating: "\u{f0536}",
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
  // The bar as Omarchy draws it: the output's volume in Font Awesome's speakers, which read as the same size as
  // the other icons where Material's look small, the network's limited states, and the indicators.
  speakerHigh: "\u{f028}",
  speakerMedium: "\u{f027}",
  speakerLow: "\u{f026}",
  speakerMuted: "\u{eee8}",
  wifiDisconnected: "\u{f092e}",
  wifiLimited: "\u{f0929}",
  ethernetLimited: "\u{f0202}",
  nightLight: "\u{f050e}",
  silence: "\u{f009b}",
  recordScreen: "\u{f0ec2}",
  stayAwake: "\u{ef59}",
  lightning: "\u{f140b}",
  // The bar panels' own (Omarchy's Bluetooth, network and power panels).
  closeCircle: "\u{f0159}",
  eyeOff: "\u{f0209}",
  speedometer: "\u{f04c5}",
  leaf: "\u{f032a}",
  gauge: "\u{f029a}",
  plug: "\u{f06a5}",
  alert: "\u{f0026}",
  web: "\u{f059f}",
  batteryFull: "\u{f0079}",
  batteryFullCharging: "\u{f0085}",
} as const;

/** Battery glyphs by tenths, as Omarchy's power panel and bar show them: plain, and charging. */
export const batteryGlyphs = [0xf007a, 0xf007b, 0xf007c, 0xf007d, 0xf007e, 0xf007f, 0xf0080, 0xf0081, 0xf0082, 0xf0079].map((code) => String.fromCodePoint(code));
export const chargingGlyphs = [0xf089c, 0xf0086, 0xf0087, 0xf0088, 0xf089d, 0xf0089, 0xf089e, 0xf008a, 0xf008b, 0xf0085].map((code) => String.fromCodePoint(code));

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
  icon?: GlyphName;
  /** Raw glyph character when the icon is not in the named `glyph` map. */
  char?: string;
  /** Pixels at font size 12: 14 unless given. */
  size?: number;
  /** Explicit cell width in logical pixels (defaults to `Math.round(px(size) * 1.25)`). */
  slot?: number;
  tone?: LabelProps["tone"];
}

/**
 * One icon. Nerd Font icons are drawn in a square cell as wide as the size is
 * tall, so icons of a column line up whatever their own widths.
 */
export function Glyph({ icon, char, size = 14, slot, tone = "text", color, ...props }: GlyphProps) {
  const look = useLook();
  const pixels = look.px(size);
  const text = char ?? (icon ? glyph[icon] : "");
  return (
    <Text
      font={icon === "omarchy" ? "omarchy" : look.font}
      size={pixels}
      width={slot ?? Math.round(pixels * 1.25)}
      align="center"
      color={color ?? look.color[tone]}
      maxLines={1}
      transition={{ color: look.motion.theme }}
      {...props}
    >
      {text}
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
  const text = props.char ?? (props.icon ? glyph[props.icon] : "");
  const shift = props.icon === "omarchy" || !text ? 0 : inkShift(text) * look.px(props.size ?? 14);
  return <Glyph {...props} transform={translate(Math.round(shift * look.scale) / look.scale, 0)} />;
}

/**
 * The corner of a row, a button or a field inside a card: tighter than the
 * card's own, so the two read as nested; what is small enough stays a capsule.
 */
export function innerRadius(look: Look): number {
  return Math.round(look.radius * 0.6);
}

export type CardVariant = "popup" | "menu" | "launcher" | "tooltip";

interface CardProps extends BoxProps {
  /**
   * "popup": what drops from the bar, and notifications, edged with the window
   * border. "menu": the menu, the clipboard and their kin, edged as Omarchy's
   * active-border-foreground, the text color unless the theme has a border of
   * its own. "launcher": the same, a touch see-through when flat. "tooltip": a
   * small label edged as a menu, with a line half as heavy.
   */
  variant?: CardVariant;
}

/** How opaque each kind of card is when flat (config.glass off), after Omarchy's shell.toml. */
const flatAlpha: Record<CardVariant, number> = { popup: 1, menu: 1, launcher: 0.95, tooltip: 0.97 };

/** The border width drawn around a Card of VARIANT. */
export function cardBorderWidth(variant: CardVariant): number {
  return variant === "tooltip" ? cardBorderSize.tooltip : cardBorderSize.card;
}

/** Inner usable dimensions inside a Card of outer WIDTH x HEIGHT, accounting for border + padding. */
export function cardInnerSize(
  look: Look,
  variant: CardVariant,
  width: number,
  height: number,
  pad: number = look.size.popupPad,
): { width: number; height: number; inset: number } {
  const inset = pad + cardBorderWidth(variant);
  return {
    width: Math.max(0, width - 2 * inset),
    height: Math.max(0, height - 2 * inset),
    inset,
  };
}

/** The edge of a card of VARIANT: 2 pixels, as Omarchy's popups and menus; a tooltip's 1. */
export function cardBorder(look: Look, variant: CardVariant): { width: number; color: Paint } {
  const { color } = look;
  const width = cardBorderWidth(variant);
  if (variant === "popup") return { width, color: color.popupBorder };
  return { width, color: color.foregroundBorder };
}

/**
 * A surface floating over the desktop: the background color, a border and a
 * soft shadow (`look.elevation`). Lays out as a column. With config.glass on, a
 * popup, a menu or the launcher is frosted: what is behind it shows through the
 * background color as soft color, as under Hyprland's blur; off, it is
 * Omarchy's flat card. A card given a `fill` of its own is filled with that and
 * is not frosted.
 */
export function Card({ variant = "popup", clip = true, children, shaders, ...props }: CardProps) {
  const look = useLook();
  const { color } = look;
  const glass = look.glass && variant !== "tooltip" && props.fill === undefined;
  const frost = useMemo(() => frosted(look), [look]);
  const tooltip = variant === "tooltip";
  return (
    <Box
      flexDirection="column"
      clip={clip}
      fill={glass ? alpha(color.background, 0) : alpha(color.background, flatAlpha[variant])}
      shaders={glass ? [frost, ...(shaders ?? [])] : shaders}
      radius={look.radius}
      border={cardBorder(look, variant)}
      shadow={(tooltip ? look.elevation.tooltip : look.elevation.card) ?? { color: alpha(color.background, 0), blur: 0 }}
      padding={tooltip ? undefined : look.size.popupPad}
      // A tooltip's text keeps Omarchy's 10 and 7 pixels from its outer edge, the line included.
      paddingX={tooltip ? look.size.tooltipPadX - 1 : undefined}
      paddingY={tooltip ? look.size.tooltipPadY - 1 : undefined}
      transition={{ default: look.motion.resize, fill: look.motion.theme, border: look.motion.theme }}
      {...props}
    >
      {children}
    </Box>
  );
}

/** A hairline across a card. */
export function Divider({ margin }: { margin?: number }) {
  const look = useLook();
  return (
    <Rect
      height={1}
      flexShrink={0}
      fill={look.color.hairline}
      marginTop={margin ?? look.space.lg}
      marginBottom={margin ?? look.space.lg}
      transition={{ fill: look.motion.theme }}
    />
  );
}

/** What a row, a cell or a menu item is in: the one selection and hover language of every list in the shell. */
export interface RowState {
  /** The keyboard's choice, or the current thing. */
  selected?: boolean;
  hovered?: boolean;
  pressed?: boolean;
}

/**
 * A row's wash in STATE: the 8% wash under the pointer or the keyboard, 22% held, nothing at rest. No ring and no
 * border in any state: the selected row says so with its text (`rowInk`), on the same wash.
 */
export function rowFill(look: Look, { selected = false, hovered = false, pressed = false }: RowState): string {
  const { color } = look;
  if (pressed) return color.fillPressed;
  if (selected && hovered) return color.fillActiveHover;
  return selected || hovered ? color.fillHover : alpha(color.text, 0);
}

/** A row's text in STATE: the accent when selected, the text color otherwise. */
export function rowInk(look: Look, { selected = false }: RowState): string {
  return selected ? look.color.current : look.color.text;
}

/** A small caption over a group of rows, with an optional right-aligned detail/action. */
export function SectionHeader({
  children,
  trailing,
  marginBottom,
}: {
  children: ReactNode;
  trailing?: ReactNode;
  marginBottom?: number;
}) {
  const look = useLook();
  const label = (
    <Label role="caption" tone="dim" weight={600}>
      {String(children).toUpperCase()}
    </Label>
  );
  if (!trailing) {
    return (
      <Label role="caption" tone="dim" weight={600} marginBottom={marginBottom ?? look.space.sm}>
        {String(children).toUpperCase()}
      </Label>
    );
  }
  return (
    <Box flexDirection="row" alignItems="center" marginBottom={marginBottom ?? look.space.sm}>
      {label}
      <Box flexGrow={1} />
      {trailing}
    </Box>
  );
}

/** A small caption over a group of rows. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return <SectionHeader>{children}</SectionHeader>;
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
  /** The keyboard's choice, or the thing that is on: accent text on the hover wash, as Omarchy's menu marks it. */
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  onHoverChange?: (hovered: boolean) => void;
  width?: BoxProps["width"];
}

/**
 * One row of a menu or a popup's list: icon, label, detail, and something at
 * the end. Under the pointer or the keyboard it takes the 8% wash; held, 22%;
 * no border in any state, and the card's own corners.
 */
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
  const { space, size } = look;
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
        fill: rowFill(look, { selected, hovered, pressed }),
        cursor: onPress && !disabled ? "pointer" : undefined,
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.control, fill: look.motion.control },
      })}
    >
      {icon && <Icon icon={icon} tone={selected ? "accent" : (iconTone ?? "text")} />}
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
  /** On, for a button that toggles: the selected wash and bold text, in the text color as Omarchy's. */
  active?: boolean;
  disabled?: boolean;
  /** Reachable with Tab, and pressed with Space or Return. */
  focusable?: boolean;
  flexGrow?: number;
  width?: BoxProps["width"];
}

/**
 * A control after Omarchy's Ui/Button: a 4% wash with a 40% hairline at rest,
 * 8% and a lighter line under the pointer or the keyboard, 22% held, and the
 * selected 18% wash without a line when active; the accent only when primary.
 * Held, it gives to 0.97 of its size.
 */
export function Button({ label, icon, onPress, primary = false, active = false, disabled = false, focusable = false, flexGrow, width }: ButtonProps) {
  const look = useLook();
  const { color, space, size } = look;
  const ink = primary ? "onAccent" : "text";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      focusable={focusable}
      style={({ hovered, pressed, focusVisible }) => {
        const hot = hovered || focusVisible;
        return {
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
              : hot
                ? alpha(color.accent, 0.9)
                : color.accent
            : pressed
              ? color.fillPressed
              : active && hot
                ? color.fillActiveHover
                : active
                  ? color.fillSelected
                  : hot
                    ? color.fillHover
                    : color.fill,
          border: {
            width: 1,
            color: primary ? color.accent : active ? color.fillSelected : hot ? color.lineHover : color.line,
          },
          transform: scale(pressed ? 0.97 : 1),
          cursor: disabled ? undefined : "pointer",
          opacity: disabled ? 0.45 : 1,
          transition: { default: look.motion.control, transform: look.motion.press },
        };
      }}
    >
      {icon && <Icon icon={icon} tone={ink} />}
      {label && (
        <Label tone={ink} weight={primary || active ? 600 : 400}>
          {label}
        </Label>
      )}
    </Pressable>
  );
}

interface IconButtonProps {
  icon?: GlyphName;
  char?: string;
  onPress?: () => void;
  onHoverChange?: (hovered: boolean) => void;
  size?: "sm" | "md";
  iconSizePx?: number;
  variant?: "subtle" | "ghost";
  tone?: LabelProps["tone"];
  color?: string;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
  focusable?: boolean;
}

/** A square icon button with consistent ink-centered icon, border, hover and press feedback. */
export function IconButton({
  icon,
  char,
  onPress,
  onHoverChange,
  size = "md",
  iconSizePx = 14,
  variant = "subtle",
  tone,
  color,
  danger = false,
  active = false,
  disabled = false,
  focusable = false,
}: IconButtonProps) {
  const look = useLook();
  const { color: themeColor } = look;
  const side = size === "sm" ? look.px(23) : look.size.control;
  const ghost = variant === "ghost";
  return (
    <Pressable
      onPress={onPress}
      onHoverChange={onHoverChange}
      disabled={disabled}
      focusable={focusable}
      style={({ hovered, pressed, focusVisible }) => {
        const hot = hovered || focusVisible;
        return {
          width: side,
          height: side,
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
          radius: innerRadius(look),
          fill: pressed
            ? themeColor.fillPressed
            : active && hot
              ? themeColor.fillActiveHover
              : active
                ? themeColor.fillSelected
                : hot
                  ? themeColor.fillHover
                  : ghost
                    ? alpha(themeColor.text, 0)
                    : themeColor.fill,
          border: {
            width: 1,
            color: hot ? themeColor.lineHover : active ? themeColor.fillSelected : ghost ? alpha(themeColor.text, 0) : themeColor.line,
          },
          transform: scale(pressed ? 0.97 : 1),
          cursor: disabled ? undefined : "pointer",
          opacity: disabled ? 0.45 : 1,
          transition: { default: look.motion.control, transform: look.motion.press },
        };
      }}
    >
      {({ hovered }) => (
        <Icon
          icon={icon}
          char={char}
          size={iconSizePx}
          color={color}
          tone={
            color
              ? undefined
              : (tone ??
                (hovered && danger
                  ? "red"
                  : active
                    ? "accent"
                    : ghost && hovered
                      ? "text"
                      : ghost
                        ? "dim"
                        : "text"))
          }
        />
      )}
    </Pressable>
  );
}

/** Unified progress/level bar shared across OSD, notifications, control center and popups. */
export function ProgressBar({
  value,
  max = 100,
  width,
  height,
  fillColor,
  trackColor,
  radius,
  motion,
}: {
  value: number;
  max?: number;
  width?: BoxProps["width"];
  height?: number;
  fillColor?: string;
  trackColor?: string;
  radius?: number;
  motion?: BoxProps["transition"];
}) {
  const look = useLook();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const barHeight = height ?? look.px(4);
  const r = radius ?? (look.radius > 0 ? barHeight / 2 : 0);
  const fraction = Math.min(Math.max(value / (max || 1), 0), 1);
  const totalWidth = typeof width === "number" ? width : measuredWidth;
  return (
    <Box
      width={width}
      height={barHeight}
      flexGrow={width === undefined ? 1 : 0}
      flexShrink={width === undefined ? 1 : 0}
      flexBasis={width === undefined ? 0 : undefined}
      clip
      radius={r}
      fill={trackColor ?? look.color.track}
      transition={{ fill: look.motion.theme }}
      onLayout={typeof width === "number" ? undefined : (box) => setMeasuredWidth(Math.round(box.width))}
    >
      <Rect
        position="absolute"
        x={0}
        y={0}
        width={Math.round(totalWidth * fraction)}
        height={barHeight}
        radius={r}
        fill={fillColor ?? look.color.value}
        transition={motion ?? { width: look.motion.slider, fill: look.motion.theme }}
      />
    </Box>
  );
}

export interface ContextMenuRowSpec {
  label: string;
  mark?: "check" | "submenu";
  highlighted?: boolean;
  onPress: () => void;
  onHover?: () => void;
}

function contextMenuInset(look: Look): number {
  return cardBorderWidth("popup") + look.space.sm;
}

export function contextMenuHeight(look: Look, rows: number): number {
  return rows * look.size.row + contextMenuInset(look) * 2;
}

function ContextMenuRow({ label, mark, highlighted = false, onPress, onHover }: ContextMenuRowSpec) {
  const look = useLook();
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const state = { selected: highlighted, hovered, pressed };
  return (
    <Box
      height={look.size.row}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      paddingX={look.size.controlPadX}
      radius={innerRadius(look)}
      fill={rowFill(look, state)}
      cursor="pointer"
      transition={{ fill: look.motion.control }}
      onPointerEnter={() => {
        setHovered(true);
        onHover?.();
      }}
      onPointerLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={(event: StagePointerEvent) => {
        setPressed(false);
        const box = event.currentTarget.layout;
        if (box && event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height)
          onPress();
      }}
    >
      <Text
        font={look.font}
        size={look.type.body}
        color={rowInk(look, state)}
        maxLines={1}
        flexShrink={1}
        interactive={false}
        transition={{ color: look.motion.control }}
      >
        {label}
      </Text>
      <Box flexGrow={1} />
      {mark && (
        <Text
          font={look.font}
          size={look.type.body}
          color={mark === "check" ? look.color.accent : look.color.quiet}
          interactive={false}
          transition={{ color: look.motion.theme }}
        >
          {mark === "check" ? "✓" : "›"}
        </Text>
      )}
    </Box>
  );
}

/** A compact contextual menu card used by the dock and app grid. */
export function ContextMenu({
  x,
  y,
  width,
  rows,
  origin = 1,
}: {
  x: number;
  y: number;
  width: number;
  rows: readonly ContextMenuRowSpec[];
  origin?: number;
}) {
  const look = useLook();
  return (
    <Card
      variant="popup"
      x={x}
      y={y}
      width={width}
      height={contextMenuHeight(look, rows.length)}
      padding={look.space.sm}
      border={cardBorder(look, "popup")}
      transform={scale(1)}
      originX={0.5}
      originY={origin}
      initial={{ opacity: 0, transform: scale(0.97) }}
      exit={{ opacity: 0, transform: scale(0.97), transition: look.motion.popupOut }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(event: StagePointerEvent) => event.stopPropagation()}
    >
      {rows.map((row) => (
        <ContextMenuRow key={row.label} {...row} />
      ))}
    </Card>
  );
}

interface ToggleProps {
  value: boolean;
  onChange?: (value: boolean) => void;
  disabled?: boolean;
  /** Reachable with Tab, and flipped with Space or Return. */
  focusable?: boolean;
  /** Shows the hover ring without the pointer: a keyboard cursor resting on it. */
  ring?: boolean;
  /** When the pointer comes onto it. */
  onHover?: () => void;
}

/**
 * An on/off switch after Omarchy's Ui/ToggleSwitch: a 42 by 22 track whose
 * 16-pixel knob slides across. Off, a quiet track (the 4% wash and its
 * hairline) and the knob in the label ink; on, the track filled with the
 * value's ink (the text color, never the accent) and the knob in the card's
 * own color: on reads at a glance, by more than the knob's side, and the knob
 * stands out in both. Under the pointer a ring stands 6 pixels out from it,
 * outside its own room, so nothing moves. Square, or a capsule where the
 * theme rounds its corners.
 */
export function Toggle({ value, onChange, disabled = false, focusable = false, ring: cursor = false, onHover }: ToggleProps) {
  const look = useLook();
  const { color, size } = look;
  const { toggleWidth: width, toggleHeight: height, toggleKnob: knob } = size;
  const inset = Math.round((height - knob) / 2);
  const ring = look.px(6);
  const stretch = look.px(2);
  const round = look.radius > 0;
  return (
    <Pressable
      onPress={() => onChange?.(!value)}
      onHoverChange={(hovered) => hovered && onHover?.()}
      disabled={disabled}
      focusable={focusable}
      hitSlop={ring}
      style={{
        width,
        height,
        flexShrink: 0,
        radius: round ? height / 2 : 0,
        fill: value ? color.value : color.fill,
        // On, the fill runs to the edge: the line takes the fill's color.
        border: { width: 1, color: value ? color.value : color.line },
        opacity: disabled ? 0.45 : 1,
        transition: { default: look.motion.control },
      }}
    >
      {({ hovered, pressed, focusVisible }) => (
        <>
          <Rect
            position="absolute"
            x={-ring}
            y={-ring}
            width={width + 2 * ring}
            height={height + 2 * ring}
            radius={round ? height / 2 + ring : 0}
            fill={alpha(color.text, 0)}
            border={{ width: 1, color: alpha(color.text, hovered || focusVisible || cursor ? 0.25 : 0) }}
            transition={{ default: look.motion.control }}
            interactive={false}
          />
          <Rect
            position="absolute"
            // Held, the knob stretches 2 pixels toward where it will go.
            x={value ? width - knob - inset - (pressed ? stretch : 0) : inset}
            y={inset}
            width={knob + (pressed ? stretch : 0)}
            height={knob}
            radius={round ? knob / 2 : 0}
            fill={value ? color.background : color.dim}
            transition={{ default: look.motion.control }}
            interactive={false}
          />
        </>
      )}
    </Pressable>
  );
}

interface SliderProps {
  /** 0..MAX. */
  value: number;
  onChange?: (value: number) => void;
  /** Its width; the room it is given when unset. */
  width?: number;
  max?: number;
  /** One step of the arrow keys and of the wheel, as a share of MAX: 5% unless given. */
  step?: number;
  /** Draws the fill faint where it is: a muted level. */
  off?: boolean;
  disabled?: boolean;
  focusable?: boolean;
}

/**
 * A value along a track after Omarchy's Ui/PanelSlider: a 4-pixel rounded
 * track in the text color at 18%, filled with the text color up to a round
 * 14-pixel knob, which swells a little under the pointer. Dragged, clicked,
 * scrolled over, or stepped with the arrow keys when focused. Set from
 * elsewhere, the fill and knob glide there; dragged, they follow at once. The
 * knob and the fill's end sit on whole pixels.
 */
export function Slider({ value, onChange, width, max = 1, step = 0.05, off = false, disabled = false, focusable = true }: SliderProps) {
  const look = useLook();
  const { color, size } = look;
  // The width it was given, as a number: a layout that moved it without resizing it draws nothing again.
  const [laidWidth, setLaidWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const latest = useRef({ value, onChange, max });
  latest.current = { value, onChange, max };
  const set = (next: number) => {
    const clamped = Math.min(Math.max(next, 0), latest.current.max);
    if (clamped !== latest.current.value) latest.current.onChange?.(clamped);
  };
  const nudge = (by: number) => set(Math.round((latest.current.value / latest.current.max + by) / step) * step * latest.current.max);
  const focus = useFocusable({
    disabled: disabled || !focusable,
    onKeyDown: (event) => {
      if (!event.pressed) return false;
      const by = { Left: -step, Down: -step, Right: step, Up: step }[event.key];
      if (by !== undefined) nudge(by);
      else if (event.key === "Home") set(0);
      else if (event.key === "End") set(latest.current.max);
      else return false;
      return true;
    },
  });
  const height = size.sliderHeight;
  const knob = size.sliderKnob;
  const track = size.sliderTrack;
  const device = look.scale;
  const whole = (length: number) => Math.round(length * device) / device;
  const span = Math.max((width ?? laidWidth) - knob, 0);
  const fraction = Math.min(Math.max(value / (max || 1), 0), 1);
  const at = whole(fraction * span);
  const pick = (event: StagePointerEvent) => set(((event.localX - knob / 2) / Math.max(span, 1)) * latest.current.max);
  const motion = dragging ? instant : look.motion.slider;
  const hot = !disabled && (dragging || hovered || focus.focusVisible);
  const trackTop = Math.round((height - track) / 2);
  return (
    <Box
      width={width}
      flexGrow={width === undefined ? 1 : 0}
      flexShrink={width === undefined ? 1 : 0}
      flexBasis={width === undefined ? 0 : undefined}
      height={height}
      opacity={disabled ? 0.45 : 1}
      onLayout={width === undefined ? (box: LayoutBox) => setLaidWidth(box.width) : undefined}
    >
      <Rect
        position="absolute"
        x={knob / 2}
        y={trackTop}
        width={span}
        height={track}
        radius={look.radius > 0 ? track / 2 : 0}
        fill={color.track}
        transition={{ fill: look.motion.theme }}
      />
      <Rect
        position="absolute"
        x={knob / 2}
        y={trackTop}
        width={at}
        height={track}
        radius={look.radius > 0 ? track / 2 : 0}
        fill={color.text}
        opacity={off ? 0.35 : 1}
        transition={{ default: motion, fill: look.motion.theme, opacity: look.motion.control }}
      />
      <Rect
        position="absolute"
        x={at}
        y={Math.round((height - knob) / 2)}
        width={knob}
        height={knob}
        radius={knob / 2}
        fill={off ? mix(color.text, color.background, 0.45) : color.text}
        border={{ width: look.px(2), color: color.background }}
        transform={scale(hot ? 1.15 : 1)}
        opacity={span > 0 ? 1 : 0}
        transition={{ default: motion, transform: look.motion.dim, fill: look.motion.control, border: look.motion.theme, opacity: instant }}
        interactive={false}
      />
      <Group
        position="absolute"
        x={0}
        y={0}
        width="100%"
        height="100%"
        scrollAxis="none"
        cursor={disabled ? undefined : "pointer"}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={
          disabled
            ? undefined
            : (event) => {
                focus.markPressed();
                if (focusable) focus.focus("pointer");
                setDragging(true);
                pick(event);
              }
        }
        onPointerMove={dragging ? pick : undefined}
        onPointerUp={() => setDragging(false)}
        onWheel={
          disabled
            ? undefined
            : (event) => {
                event.stopPropagation();
                nudge(event.delta < 0 ? step : -step);
              }
        }
      />
    </Box>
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
      border={{ width: 1, color: color.line }}
      transition={{ fill: look.motion.theme, border: look.motion.theme }}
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

/**
 * Fades clipped scrollable content smoothly at top/bottom edges when more lies beyond.
 */
export const edgeFade = effectShader({
  uniforms: { top: 1, bottom: 1 },
  reads: { local: true },
  gate: ["top", "bottom"],
  source: `vec4 effect(vec2 position) {
  float above = top > 0.0 ? smoothstep(0.0, top, position.y) : 1.0;
  float below = bottom > 0.0 ? smoothstep(0.0, bottom, size.y - position.y) : 1.0;
  return content(position) * above * below;
}`,
});

/**
 * Returns ScrollView `onScroll` + `shaders` props to fade overflowing edges cleanly.
 */
export function useEdgeFade(content: number, view: number) {
  const look = useLook();
  const [offset, setOffset] = useState(0);
  const most = Math.max(0, content - view);
  const reach = look.px(20);
  const [above, below] = [Math.min(offset, most) > 0.5, Math.min(offset, most) < most - 0.5];
  return {
    onScroll: (at: number) => {
      if (at > 0.5 !== above || at < most - 0.5 !== below) setOffset(at);
    },
    shaders: [
      {
        id: "edges",
        shader: edgeFade,
        uniforms: { top: above ? reach : 0, bottom: below ? reach : 0 },
        transition: look.motion.quick,
      },
    ],
  };
}
