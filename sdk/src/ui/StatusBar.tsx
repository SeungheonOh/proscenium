import { memo, type ReactNode } from "react";
import { Box, Rect, Spacer } from "../components.js";
import type { Color } from "../color.js";
import type { BoxProps, PointerHandlers, Style } from "../props.js";
import { Pressable, type PressState } from "./Pressable.js";
import { resolveStyle, StyleSheet, type StateStyle } from "./styles.js";
import { makeStyles, useTheme } from "./theme.js";
import { Icon, Kbd, Label, Row, type Tone } from "./views.js";

const useStatusBarStyles = makeStyles(({ colors, radii, motion }) => ({
  ...StyleSheet.create({
    bar: {
      width: "100%",
      flexDirection: "column",
      fill: colors.card,
      flexShrink: 0,
    },
    hairline: {
      width: "100%",
      height: 1,
      fill: colors.line,
      flexShrink: 0,
    },
    row: {
      flexGrow: 1,
      width: "100%",
      paddingX: 8,
      gap: 4,
      flexDirection: "row",
      alignItems: "center",
    },
    item: {
      paddingX: 6,
      gap: 5,
      radius: Math.min(4, radii.sm),
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 0,
      transition: motion.pop,
    },
    itemHover: { fill: colors.hover },
    itemPress: { fill: colors.press },
    itemActive: { fill: colors.accentSoft },
    itemDisabled: { opacity: 0.45 },
    dot: { width: 6, height: 6, radius: 3, flexShrink: 0 },
    text: { size: 11, weight: 600, lineHeight: 14 / 11 },
    detail: { size: 11, weight: 400, lineHeight: 14 / 11 },
  }),
  colors,
}));

export interface StatusBarProps extends Omit<BoxProps, "style" | "children"> {
  /** Height in pixels; defaults to 24 in compact density, 26 in comfortable density. */
  height?: number;
  /** Content pinned on the left side. */
  left?: ReactNode;
  /** Content pinned on the right side. */
  right?: ReactNode;
  /** Optional raw children rendered instead of left/right slots. */
  children?: ReactNode;
  style?: Style<BoxProps>;
}

/** A crisp GPUI-grade bottom chrome bar with a 1px structural top hairline. */
export const StatusBar = memo(function StatusBar({
  height,
  left,
  right,
  children,
  style,
  ...props
}: StatusBarProps) {
  const theme = useTheme();
  const styles = useStatusBarStyles();
  const barH = height ?? (theme.density === "compact" ? 24 : 26);

  return (
    <Box style={[styles.bar, style]} height={barH} {...props}>
      <Rect style={styles.hairline} />
      <Row style={styles.row}>
        {children ?? (
          <>
            {left}
            <Spacer />
            {right}
          </>
        )}
      </Row>
    </Box>
  );
});

export interface StatusBarItemProps extends Omit<BoxProps, "style" | "children" | keyof PointerHandlers> {
  icon?: string;
  iconTint?: Color;
  dot?: Color;
  dotPulse?: boolean;
  label?: string;
  detail?: string;
  shortcut?: string;
  tone?: Tone;
  active?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  style?: StateStyle<BoxProps, PressState>;
  children?: ReactNode;
}

/** A compact interactive or informational status chip inside `StatusBar`. */
export const StatusBarItem = memo(function StatusBarItem({
  icon,
  iconTint,
  dot,
  dotPulse = false,
  label,
  detail,
  shortcut,
  tone = "soft",
  active = false,
  disabled = false,
  onPress,
  style,
  children,
  ...props
}: StatusBarItemProps) {
  const theme = useTheme();
  const styles = useStatusBarStyles();
  const itemH = theme.density === "compact" ? 18 : 20;

  const content = (
    <>
      {dot && (
        <Rect
          style={styles.dot}
          fill={dot}
          animate={dotPulse ? theme.breathe : undefined}
        />
      )}
      {icon && (
        <Icon
          src={icon}
          size={12}
          tint={iconTint}
          tone={iconTint ? undefined : active ? "accent" : "muted"}
        />
      )}
      {label !== undefined && label !== "" && (
        <Label
          variant="caption"
          tone={active ? "accent" : tone}
          style={styles.text}
          maxLines={1}
        >
          {label}
        </Label>
      )}
      {detail !== undefined && detail !== "" && (
        <Label variant="caption" tone="muted" style={styles.detail} maxLines={1}>
          {detail}
        </Label>
      )}
      {children}
      {shortcut && <Kbd keys={shortcut} />}
    </>
  );

  if (!onPress) {
    return (
      <Box
        {...props}
        style={[
          styles.item,
          active && styles.itemActive,
          disabled && styles.itemDisabled,
          resolveStyle(style, { hovered: false, pressed: false, focused: false, focusVisible: false }),
        ]}
        height={itemH}
      >
        {content}
      </Box>
    );
  }

  return (
    <Pressable
      {...props}
      disabled={disabled}
      clearHoverOnPress
      onPress={onPress}
      style={(press) => [
        styles.item,
        active && styles.itemActive,
        press.pressed
          ? styles.itemPress
          : press.hovered && !active
            ? styles.itemHover
            : undefined,
        disabled && styles.itemDisabled,
        resolveStyle(style, press),
      ]}
      height={itemH}
    >
      {content}
    </Pressable>
  );
});
