// Interactive showcase world for proscenium/ui:
// 4 adaptive themes (Cupertino Glass, Obsidian Glass, GPUI Slate, Warm Paper),
// zero-jitter hover/press/focus controls, vibrant frosted glass & ambient orbs,
// squircle clipping, native TextField, ScrollView physics, Menu, Dialog, and Tooltip.

import { useState } from "react";
import { Background, Box, Rect, Screen, Shortcut, useOutputs, type StagePointerEvent } from "proscenium";
import {
  Badge,
  Button,
  Checkbox,
  Column,
  darkTheme,
  Dialog,
  Divider,
  Label,
  lightTheme,
  Menu,
  paperTheme,
  ProgressBar,
  Row,
  ScrollView,
  SegmentedControl,
  slateTheme,
  Slider,
  Spacer,
  Surface,
  Switch,
  TextField,
  ThemeProvider,
  Toast,
  Tooltip,
  useToast,
  type MenuItem,
  type Theme,
} from "proscenium/ui";

type ThemeKey = "glass" | "obsidian" | "gpui" | "paper";

const themes: Record<ThemeKey, {
  label: string;
  tag: string;
  theme: Theme;
  canvas: string;
  gridColor: string;
  lines?: boolean;
  orbs: readonly [string, string, string];
}> = {
  glass: {
    label: "Glass",
    tag: "Cupertino",
    theme: lightTheme,
    canvas: "#e9ecf2",
    gridColor: "#17171a14",
    orbs: ["#60a5fa4d", "#a78bfa40", "#34d39938"],
  },
  obsidian: {
    label: "Obsidian",
    tag: "Dark",
    theme: darkTheme,
    canvas: "#101218",
    gridColor: "#ffffff14",
    orbs: ["#3b82f645", "#8b5cf63d", "#06b6d436"],
  },
  gpui: {
    label: "GPUI",
    tag: "Slate",
    theme: slateTheme,
    canvas: "#0e1117",
    gridColor: "#ffffff0b",
    lines: true,
    orbs: ["#38bdf818", "#0ea5e914", "#6366f114"],
  },
  paper: {
    label: "Paper",
    tag: "Editorial",
    theme: paperTheme,
    canvas: "#ebe3d2",
    gridColor: "#241e1816",
    orbs: ["#e07a5f42", "#d9770636", "#6b908038"],
  },
};

const themeOrder: readonly ThemeKey[] = ["glass", "obsidian", "gpui", "paper"];

const items = Array.from({ length: 24 }, (_, i) => ({
  id: i + 1,
  title: `Scene item ${i + 1}`,
  detail: i % 3 === 0 ? "Squircle clipped · Subpixel aligned" : i % 3 === 1 ? "Pango metrics · Perceptual gamma" : "Spring physics · Momentum decay",
}));

export default function World() {
  const outputs = useOutputs();
  const output = outputs[0];

  const [themeKey, setThemeKey] = useState<ThemeKey>("glass");
  const [segment, setSegment] = useState<"controls" | "editor" | "scroll">("controls");
  const [toggle, setToggle] = useState(true);
  const [checked, setChecked] = useState(true);
  const [progress, setProgress] = useState(0.62);
  const [indeterminate, setIndeterminate] = useState(false);
  const [singleLine, setSingleLine] = useState("Native Proscenium UI — click, drag, double-click, Ctrl+Z/Y, or scroll horizontally when long");
  const [notes, setNotes] = useState("Line one: try Tab / Shift+Tab between controls.\nLine two: drag to select or triple-click a line.\nLine three: rounded cards clip children cleanly!");
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [toast, say] = useToast();

  const preset = themes[themeKey];
  const bounds = output ? { x: 0, y: 0, width: output.width, height: output.height } : { x: 0, y: 0, width: 1280, height: 800 };
  const compact = (output?.width ?? 1280) < 680;
  const pad = compact ? 10 : 24;
  const cardWidth = output ? Math.max(280, Math.min(780, output.width - pad * 2)) : 780;
  const innerWidth = cardWidth - (compact ? 28 : 40);
  const meterWidth = compact ? Math.max(120, innerWidth - 130) : Math.max(160, Math.min(250, Math.floor((innerWidth - 150) / 2)));
  const scrollHeight = output ? Math.max(140, Math.min(240, output.height - (compact ? 250 : 240))) : 240;

  const selectTheme = (next: ThemeKey) => {
    setThemeKey(next);
    say({ label: "Theme", detail: `${themes[next].label} (${themes[next].tag})`, dot: "on" });
  };

  const cycleTheme = () => {
    const idx = themeOrder.indexOf(themeKey);
    selectTheme(themeOrder[(idx + 1) % themeOrder.length]!);
  };

  const menuItems: (MenuItem | "separator")[] = [
    ...themeOrder.map((key): MenuItem => ({
      label: `Theme: ${themes[key].label}`,
      checked: themeKey === key,
      onSelect: () => selectTheme(key),
    })),
    "separator",
    { label: "Open Dialog", keys: "Super+O", onSelect: () => setDialogOpen(true) },
    { label: "Reset Progress", onSelect: () => { setProgress(0.5); setIndeterminate(false); say({ label: "Progress", detail: "50%", dot: "on" }); } },
    "separator",
    { label: "Clear Notes", confirm: "Click again to clear", onSelect: () => { setNotes(""); say({ label: "Notes cleared", dot: "off" }); } },
  ];

  const openContextMenu = (event: StagePointerEvent) => {
    setMenuAt({ x: event.screenX, y: event.screenY });
  };

  return (
    <ThemeProvider theme={preset.theme}>
      <Background
        fill={preset.canvas}
        grid={{ kind: preset.lines ? "lines" : "dots", color: preset.gridColor, spacing: 24, size: 1 }}
        onPointerDown={(event) => {
          if (event.button === 273) openContextMenu(event);
        }}
      />
      <Shortcut keys="Super+T" onPress={cycleTheme} />
      <Shortcut keys="Super+O" onPress={() => setDialogOpen(true)} />

      {output && (
        <Screen output={output.name}>
          {/* Soft Gaussian ambient glow accents so frosted surfaces show rich vibrancy across themes */}
          <Rect
            x={output.width * 0.16}
            y={output.height * 0.18}
            width={240}
            height={240}
            radius={120}
            fill="#00000000"
            shadow={{ color: preset.orbs[0], blur: 90, spread: 24 }}
            interactive={false}
          />
          <Rect
            x={output.width * 0.56}
            y={output.height * 0.16}
            width={260}
            height={260}
            radius={130}
            fill="#00000000"
            shadow={{ color: preset.orbs[1], blur: 95, spread: 26 }}
            interactive={false}
          />
          <Rect
            x={output.width * 0.38}
            y={output.height * 0.48}
            width={220}
            height={220}
            radius={110}
            fill="#00000000"
            shadow={{ color: preset.orbs[2], blur: 85, spread: 20 }}
            interactive={false}
          />

          <Box
            width={output.width}
            height={output.height}
            alignItems="center"
            justifyContent="center"
            padding={pad}
          >
            <Surface variant="glass" width={cardWidth} flexDirection="column">
              {compact ? (
                <Column paddingX={14} paddingY={12} gap={10}>
                  <Row gap={8}>
                    <Label variant="title" flexShrink={1}>Proscenium UI</Label>
                    <Badge count={preset.tag} tone="accent" />
                  </Row>
                  <Row gap={8}>
                    <Button label="Theme ↻" variant="secondary" size="small" onPress={cycleTheme} />
                    <Button
                      label="Menu ▾"
                      variant="tinted"
                      size="small"
                      onPress={() => setMenuAt({ x: Math.min(output.width - 210, pad + 60), y: 90 })}
                    />
                    <Button label="Dialog" variant="filled" size="small" onPress={() => setDialogOpen(true)} />
                  </Row>
                </Column>
              ) : (
                <Row paddingX={20} paddingY={14} gap={12}>
                  <Column gap={2} flexGrow={1} flexShrink={1} minWidth={0}>
                    <Row gap={8}>
                      <Label variant="title">Proscenium Native UI</Label>
                      <Badge count={preset.tag} tone="accent" />
                    </Row>
                    <Label variant="caption" tone="muted">
                      Squircle clipping · Pango metrics · Zero-jitter hover · Right-click for menu
                    </Label>
                  </Column>
                  <Tooltip label="Cycle color & geometry theme">
                    <Button
                      label="Theme ↻"
                      variant="secondary"
                      size="small"
                      onPress={cycleTheme}
                    />
                  </Tooltip>
                  <Tooltip label="Open context menu">
                    <Button
                      label="Menu ▾"
                      variant="tinted"
                      size="small"
                      onPress={() => setMenuAt({ x: output.width * 0.65, y: 120 })}
                    />
                  </Tooltip>
                  <Button label="Dialog" variant="filled" size="small" onPress={() => setDialogOpen(true)} />
                </Row>
              )}

              <Divider />

              {compact ? (
                <Column paddingX={14} paddingY={10} gap={8}>
                  <SegmentedControl
                    value={themeKey}
                    onChange={selectTheme}
                    options={themeOrder.map((key) => ({ value: key, label: themes[key].label }))}
                  />
                  <SegmentedControl
                    value={segment}
                    onChange={setSegment}
                    options={[
                      { value: "controls", label: "Controls" },
                      { value: "editor", label: "Editor" },
                      { value: "scroll", label: "Scroll" },
                    ]}
                  />
                </Column>
              ) : (
                <Row paddingX={20} paddingY={12} gap={12}>
                  <SegmentedControl
                    value={themeKey}
                    onChange={selectTheme}
                    options={themeOrder.map((key) => ({ value: key, label: themes[key].label }))}
                  />
                  <Spacer />
                  <SegmentedControl
                    value={segment}
                    onChange={setSegment}
                    options={[
                      { value: "controls", label: "Controls" },
                      { value: "editor", label: "Text Editing" },
                      { value: "scroll", label: "Scroll Physics" },
                    ]}
                  />
                </Row>
              )}

              <Divider />

              <Box padding={compact ? 14 : 20} gap={compact ? 12 : 18} flexDirection="column">
                {segment === "controls" && (
                  <Column gap={compact ? 12 : 16}>
                    {compact ? (
                      <Column gap={10}>
                        <Row gap={12}>
                          <Switch
                            value={toggle}
                            onValueChange={(v) => {
                              setToggle(v);
                              say({ label: "Switch", detail: v ? "On" : "Off", dot: v ? "on" : "off" });
                            }}
                          />
                          <Checkbox value={checked} onValueChange={setChecked} label="Squircle clip & focus rings" />
                        </Row>
                        <Checkbox value={indeterminate} onValueChange={setIndeterminate} label="Indeterminate bar" />
                      </Column>
                    ) : (
                      <Row gap={14}>
                        <Switch
                          value={toggle}
                          onValueChange={(v) => {
                            setToggle(v);
                            say({ label: "Switch", detail: v ? "On" : "Off", dot: v ? "on" : "off" });
                          }}
                        />
                        <Checkbox value={checked} onValueChange={setChecked} label="Squircle clip & focus rings" />
                        <Spacer />
                        <Checkbox value={indeterminate} onValueChange={setIndeterminate} label="Indeterminate bar" />
                      </Row>
                    )}

                    {compact ? (
                      <Column gap={10}>
                        <Row gap={10}>
                          <Label variant="strong" width={64}>Slider</Label>
                          <Slider value={progress} onValueChange={(v) => { setProgress(v); setIndeterminate(false); }} width={meterWidth} />
                          <Label tone="muted" width={38} align="end">{`${Math.round(progress * 100)}%`}</Label>
                        </Row>
                        <Row gap={10}>
                          <Label variant="strong" width={64}>Progress</Label>
                          <ProgressBar value={indeterminate ? null : progress} width={meterWidth} />
                        </Row>
                      </Column>
                    ) : (
                      <Row gap={14}>
                        <Label variant="strong" width={68}>Progress</Label>
                        <Slider value={progress} onValueChange={(v) => { setProgress(v); setIndeterminate(false); }} width={meterWidth} />
                        <Label tone="muted" width={40} align="end">{`${Math.round(progress * 100)}%`}</Label>
                        <Spacer />
                        <ProgressBar value={indeterminate ? null : progress} width={meterWidth} />
                      </Row>
                    )}

                    {compact ? (
                      <Column gap={8}>
                        <Row gap={8}>
                          <Button label="Secondary" variant="secondary" onPress={() => say({ label: "Secondary", dot: "on" })} />
                          <Button label="Tinted" variant="tinted" onPress={() => say({ label: "Tinted", dot: "on" })} />
                          <Button label="Filled" variant="filled" onPress={() => say({ label: "Filled", dot: "on" })} />
                        </Row>
                        <Row gap={8}>
                          <Button label="Selected" selected onPress={() => say({ label: "Selected", dot: "on" })} />
                          <Button label="Plain" variant="plain" onPress={() => say({ label: "Plain", dot: "on" })} />
                          <Button label="Disabled" variant="secondary" disabled />
                        </Row>
                      </Column>
                    ) : (
                      <Row gap={10}>
                        <Button label="Secondary" variant="secondary" onPress={() => say({ label: "Secondary", dot: "on" })} />
                        <Button label="Tinted" variant="tinted" onPress={() => say({ label: "Tinted", dot: "on" })} />
                        <Button label="Filled" variant="filled" onPress={() => say({ label: "Filled", dot: "on" })} />
                        <Button label="Selected" selected onPress={() => say({ label: "Selected", dot: "on" })} />
                        <Button label="Plain" variant="plain" onPress={() => say({ label: "Plain", dot: "on" })} />
                        <Button label="Disabled" variant="secondary" disabled />
                      </Row>
                    )}
                  </Column>
                )}

                {segment === "editor" && (
                  <Column gap={12}>
                    <Label variant="caption" tone="muted">Single-line with horizontal scroll</Label>
                    <TextField
                      value={singleLine}
                      onChangeText={setSingleLine}
                      onSubmit={(text) => say({ label: "Submitted", detail: text.slice(0, 32), dot: "on" })}
                      placeholder="Type something..."
                      width="100%"
                    />
                    <Label variant="caption" tone="muted">Multiline with Pango caret, selection rects, and Undo/Redo</Label>
                    <TextField
                      value={notes}
                      onChangeText={setNotes}
                      multiline
                      maxLines={compact ? 4 : 5}
                      placeholder="Write notes..."
                      width="100%"
                    />
                  </Column>
                )}

                {segment === "scroll" && (
                  <Surface variant="card" height={scrollHeight} clip width="100%">
                    <ScrollView focusable flexGrow={1} contentStyle={{ padding: 10, gap: 6 }}>
                      {items.map((item) => (
                        <Row key={item.id} paddingX={12} paddingY={8} radius={preset.theme.radii.sm} fill={preset.theme.colors.hover} gap={10}>
                          <Rect width={8} height={8} radius={4} fill={preset.theme.colors.accent} />
                          <Column flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
                            <Label variant="strong">{item.title}</Label>
                            <Label variant="caption" tone="muted">{item.detail}</Label>
                          </Column>
                          <Button label="Ping" size="small" variant="tinted" onPress={() => say({ label: item.title, dot: "on" })} />
                        </Row>
                      ))}
                    </ScrollView>
                  </Surface>
                )}
              </Box>
            </Surface>
          </Box>

          <Menu
            open={menuAt !== null}
            x={menuAt?.x ?? 0}
            y={menuAt?.y ?? 0}
            bounds={bounds}
            title="Proscenium UI"
            items={menuItems}
            onClose={() => setMenuAt(null)}
          />

          <Dialog
            open={dialogOpen}
            title="Native Modal Dialog"
            description="Tab cycles cleanly inside this FocusScope trap. Escape or clicking the scrim closes it and restores focus."
            bounds={bounds}
            onClose={() => setDialogOpen(false)}
            actions={[
              { label: "Cancel", variant: "secondary", onPress: () => setDialogOpen(false) },
              { label: "Confirm", variant: "filled", onPress: () => { setDialogOpen(false); say({ label: "Confirmed", dot: "on" }); } },
            ]}
          />

          <Toast message={toast} />
        </Screen>
      )}
    </ThemeProvider>
  );
}
