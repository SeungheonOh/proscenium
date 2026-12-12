import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group } from "../components.js";
import type { StageKeyEvent, StagePointerEvent } from "../events.js";
import type { LayoutBox } from "../layout.js";
import type { BoxProps, GroupProps, PointerHandlers } from "../props.js";
import { useFocusable } from "./focus.js";
import { resolveStyle, type StateStyle } from "./styles.js";

/** What a control looks like it is doing: hovered, held down, or keyboard-focused. */
export interface PressState {
  hovered: boolean;
  pressed: boolean;
  focused: boolean;
  focusVisible: boolean;
}

export interface PressableProps extends Omit<BoxProps, "style" | "children" | keyof PointerHandlers> {
  /** A press let go of over it, or activated via Space/Return when focused. */
  onPress?: () => void;
  /** Fired on a multi-click press (clickCount >= 2). */
  onDoublePress?: () => void;
  /** Fired when pressed with the secondary button (right-click). */
  onSecondaryPress?: (event: StagePointerEvent) => void;
  /** Takes no presses and shows no hover, press, or focus. */
  disabled?: boolean;
  /** Clear hovered state right before firing onPress (useful when pressing mounts an overlay). */
  clearHoverOnPress?: boolean;
  /** Allow keyboard focus via Tab and Space/Return activation. */
  focusable?: boolean;
  /** Focus this control on mount (when `focusable` is true). */
  autoFocus?: boolean;
  /** Extra hit-target padding in logical pixels around all edges. */
  hitSlop?: number;
  /** Key handler while focused; return true to consume the key. */
  onKeyDown?: (event: StageKeyEvent) => boolean | void;
  onFocusChange?: (focused: boolean) => void;
  onHoverChange?: (hovered: boolean) => void;
  /** A style, or a function of the press state giving one. */
  style?: StateStyle<BoxProps, PressState>;
  /** Content, or a function of the press state giving it. */
  children?: ReactNode | ((state: PressState) => ReactNode);
}

const leftButton = 272;
const rightButton = 273;

/**
 * Over the content, on top: the node every press lands on, whatever the content
 * is, so its events' local coordinates are always in the control's own box.
 */
const hitArea = { position: "absolute", x: 0, y: 0, width: "100%", height: "100%" } satisfies GroupProps;

/** Whether the pointer is over the hit area an event came to, which hears a held press wherever it goes. */
function over(event: StagePointerEvent): boolean {
  const box = event.currentTarget.layout;
  return box !== null && event.localX >= 0 && event.localY >= 0 && event.localX <= box.width && event.localY <= box.height;
}

/**
 * A Box that can be pressed, as React Native's: `onPress` fires when a press is
 * let go of over it, so sliding off cancels. Use `whileHover` and `whilePress`
 * for feedback on the compositor's clock, or a function for styles or children
 * that need to render the state in React.
 *
 *     <Pressable onPress={save} style={({ hovered, pressed }) => [styles.button, hovered && styles.hover]}>
 */
export function Pressable({
  onPress,
  onDoublePress,
  onSecondaryPress,
  disabled = false,
  clearHoverOnPress = false,
  focusable = false,
  autoFocus = false,
  hitSlop = 0,
  onKeyDown,
  onFocusChange,
  onHoverChange,
  style,
  children,
  cursor = "pointer",
  onLayout,
  ...box
}: PressableProps) {
  const [hovered, setHovered] = useState(false);
  // While a press is held: whether the pointer is still over the control. Motion is heard only then.
  const [held, setHeld] = useState<"over" | "off" | null>(null);
  const [keyPressed, setKeyPressed] = useState(false);
  const [layout, setLayout] = useState<LayoutBox | null>(null);
  const holding = useRef(false);
  const keyHolding = useRef(false);
  const renderState = typeof style === "function" || typeof children === "function";
  // A render prop can disappear mid-interaction. Keep tracking through leave and release.
  const trackHover = renderState || clearHoverOnPress || hovered;

  useEffect(() => {
    if (disabled) {
      holding.current = false;
      keyHolding.current = false;
      setHeld(null);
      setKeyPressed(false);
      setHovered(false);
    }
  }, [disabled]);

  const focus = useFocusable({
    disabled: disabled || !focusable,
    autoFocus: focusable && autoFocus,
    onFocusChange,
    onKeyDown: (event) => {
      if (onKeyDown?.(event) === true) return true;
      if (event.key === "space" || event.key === "Return" || event.key === "KP_Enter") {
        if (event.pressed) {
          if (!event.repeat) {
            keyHolding.current = true;
            setKeyPressed(true);
          }
        } else if (keyHolding.current) {
          keyHolding.current = false;
          setKeyPressed(false);
          if (!disabled) onPress?.();
        }
        return true;
      }
      return false;
    },
  });

  const state: PressState = {
    hovered: hovered && !disabled,
    pressed: (held === "over" || (keyPressed && focus.focused)) && !disabled,
    focused: focus.focused,
    focusVisible: focus.focusVisible,
  };

  useEffect(() => {
    if (!focus.focused && keyHolding.current) {
      keyHolding.current = false;
      setKeyPressed(false);
    }
  }, [focus.focused]);

  const hitStyle: GroupProps = hitSlop > 0 && layout
    ? { position: "absolute", x: -hitSlop, y: -hitSlop, width: layout.width + hitSlop * 2, height: layout.height + hitSlop * 2 }
    : hitArea;

  return (
    <Box
      {...box}
      interactionState={{ disabled, focused: focus.focused, pressed: keyPressed && focus.focused,
                          suppressHover: clearHoverOnPress && !hovered }}
      onLayout={hitSlop > 0 || onLayout
        ? (next) => {
            if (hitSlop > 0) setLayout(next);
            onLayout?.(next);
          }
        : undefined}
      style={resolveStyle(style, state)}
    >
      {typeof children === "function" ? children(state) : children}
      <Group
        style={hitStyle}
        cursor={disabled ? undefined : cursor}
        onPointerEnter={trackHover || onHoverChange ? () => {
          if (trackHover) setHovered(true);
          onHoverChange?.(true);
        } : undefined}
        onPointerLeave={trackHover || onHoverChange ? () => {
          if (trackHover) setHovered(false);
          onHoverChange?.(false);
        } : undefined}
        onPointerDown={(event) => {
          if (disabled) return;
          const button = event.button ?? leftButton;
          if (button === rightButton && onSecondaryPress) {
            focus.markPressed();
            onSecondaryPress(event);
            return;
          }
          if (button !== leftButton) return;
          focus.markPressed();
          if (focusable) focus.focus("pointer");
          holding.current = true;
          if (renderState) setHeld("over");
          if ((event.clickCount ?? 1) >= 2) onDoublePress?.();
        }}
        onPointerMove={
          held
            ? (event) => {
                // A move can arrive after the release but before its render; it must not press again.
                if (holding.current) setHeld(over(event) ? "over" : "off");
              }
            : undefined
        }
        onPointerUp={(event) => {
          if (!holding.current || (event.button ?? leftButton) !== leftButton) return;
          holding.current = false;
          if (renderState || held) setHeld(null);
          if (over(event) && !disabled) {
            if (clearHoverOnPress) {
              setHovered(false);
              onHoverChange?.(false);
            }
            onPress?.();
          }
        }}
      />
    </Box>
  );
}
