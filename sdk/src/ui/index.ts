// proscenium/ui: controls and surfaces built from the SDK's own nodes, in the
// manner of React Native: themes, StyleSheet and variants, layout and text,
// pressables with hover and press, and feedback.
//
// Styling: every component takes `style` for its root and a style per part
// (`labelStyle`, `knobStyle`, …), each an object, a list, or a function of the
// control's state; looks come from the theme in effect (`ThemeProvider`).
//
// Efficiency rules every piece follows: styles are made once per theme, never per
// render; hover and press state live in the control they change, so only it
// renders, and never on pointer motion; and changes animate in the compositor
// through `transition`, never by rendering frames.

export { breathe, colors, createTheme, crispLightTheme, darkTheme, font, glassBorder, lightTheme, makeStyles, motion,
  obsidianTheme, paperTheme, radii, shadows, slateTheme, space, ThemeProvider, type, useTheme, withDensity } from "./theme.js";
export type { Density, TextRole, Theme, ThemeColors, ThemeOverrides } from "./theme.js";
export { resolveStyle, StyleSheet, variants } from "./styles.js";
export type { AnyStyle, BoxStyle, StateStyle, TextStyle } from "./styles.js";
export { Badge, Column, Divider, Icon, Kbd, Label, Pill, Row, Surface } from "./views.js";
export type { BadgeProps, BadgeTone, DividerProps, IconProps, KbdProps, LabelProps, LabelVariant, PillProps, SurfaceProps,
  SurfaceVariant, Tone } from "./views.js";
export { Pressable } from "./Pressable.js";
export type { PressableProps, PressState } from "./Pressable.js";
export { Button, Checkbox, IconButton, ProgressBar, SegmentedControl, Slider, Switch } from "./controls.js";
export type { ButtonProps, ButtonVariant, CheckboxProps, CheckboxState, ControlState, IconButtonProps, ProgressBarProps,
  SegmentedControlProps, SliderProps, SliderState, SwitchProps, SwitchState } from "./controls.js";
export { blurAll, focusNext, focusPrevious, FocusScope, useFocusable } from "./focus.js";
export type { FocusableState, FocusModality, FocusScopeProps, UseFocusableOptions } from "./focus.js";
export { blurTextFields, TextField } from "./TextField.js";
export type { TextFieldHandle, TextFieldProps, TextFieldState } from "./TextField.js";
export { ScrollView } from "./ScrollView.js";
export type { ScrollViewHandle, ScrollViewProps } from "./ScrollView.js";
export { VirtualList, computeVirtualWindow } from "./VirtualList.js";
export type { VirtualListHandle, VirtualListProps, VirtualWindow } from "./VirtualList.js";
export { SelectableText } from "./SelectableText.js";
export type { SelectableTextProps } from "./SelectableText.js";
export { Dialog, Menu, Tooltip } from "./overlays.js";
export type { DialogAction, DialogProps, MenuItem, MenuProps, TooltipProps } from "./overlays.js";
export { StatusBar, StatusBarItem } from "./StatusBar.js";
export type { StatusBarItemProps, StatusBarProps } from "./StatusBar.js";
export { SplitPane, computeSplitRects } from "./SplitPane.js";
export type { ComputeSplitOptions, SplitLayout, SplitOrientation, SplitPaneProps } from "./SplitPane.js";
export { DragOverlay, DragProvider, useDragContext, useDraggable, useDropZone } from "./Drag.js";
export type { ActiveDrag, DraggableHandlers, DragVisualState, DropTargetMatch, DropZoneConfig, UseDraggableOptions } from "./Drag.js";
export { TabBar } from "./TabBar.js";
export type { DockTabDragPayload, TabBarItem, TabBarProps } from "./TabBar.js";
export { DockLayout, addDockTab, computeDockDropZone, createPane, dropDockTab, findDockPane, findTabPane,
  layoutDockTree, listDockPanes, mergeAllDockPanes, removeDockTab, reorderDockTab, setDockActiveTab, setDockSplitRatio,
  toggleDockSplitOrientation } from "./Dock.js";
export type { DockLayoutProps, DockNode, DockPaneNode, DockSplitNode, DockZone, LaidOutDivider, LaidOutPane } from "./Dock.js";
export { CommandPalette, fuzzyMatchCommand } from "./CommandPalette.js";
export type { CommandItem, CommandPaletteProps } from "./CommandPalette.js";
export { Toast, useRetained, useToast } from "./Toast.js";
export type { ToastMessage, ToastProps } from "./Toast.js";
export { Spacer } from "../components.js";
