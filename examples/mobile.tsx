// Adaptive Mobile & Desktop Proscenium Shell:
// - Mobile mode (< 820px or forced via Mobile/Desktop toggle): touch-first full-bleed
//   app view, optional 50/50 split on unfolded screens (>= 560px), quick-launch Home/Apps
//   drawer with fuzzy search over installed .desktop apps, Recents card switcher, and
//   bottom thumb dock requiring zero modifier shortcuts.
// - Desktop mode (>= 820px or forced): multi-window tiling (Dwindle / Master / Single),
//   top bar window tabs, layout switcher, theme switcher, and desktop shortcuts.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Box,
  Screen,
  Shortcut,
  Window,
  close,
  dwindle,
  focus,
  grid,
  launch,
  masterStack,
  spring,
  useFocusedWindow,
  useOutputs,
  useWindow,
  useWindowIds,
  type Area,
  type OutputInfo,
  type Rectangle,
} from "proscenium";
import {
  Badge,
  Button,
  Column,
  Divider,
  Label,
  Pressable,
  Row,
  ScrollView,
  SegmentedControl,
  Spacer,
  Surface,
  TextField,
  ThemeProvider,
  darkTheme,
  lightTheme,
  useTheme,
} from "proscenium/ui";
import { launchApplication, useApplications } from "./lib/system/applications.js";
import { useTime } from "./lib/system/clock.js";

type ShellMode = "auto" | "mobile" | "desktop";
type DesktopLayout = "dwindle" | "master" | "single";
type OverlayView = "none" | "apps" | "tabs";

const stageMotion = spring({ duration: 0.28, bounce: 0.08 });

const PINNED_APPS = [
  { label: "Terminal", detail: "foot shell", cmd: "foot", badge: ">_" },
  { label: "Firefox", detail: "Web browser", cmd: "firefox", badge: "FF" },
  { label: "Files", detail: "Nautilus", cmd: "nautilus", badge: "FS" },
  { label: "Chromium", detail: "Web browser", cmd: "chromium", badge: "CR" },
] as const;

function shortTitle(title: string, app: string, max = 18): string {
  const raw = (title || app || "Window").trim();
  return raw.length > max ? raw.slice(0, max - 1) + "…" : raw;
}

function WindowPill({
  id,
  active,
  compact,
  onSelect,
}: {
  id: number;
  active: boolean;
  compact: boolean;
  onSelect: (id: number) => void;
}) {
  const win = useWindow(id);
  const theme = useTheme();
  const label = shortTitle(win?.title ?? "", win?.appId ?? "", compact ? 11 : 16);
  return (
    <Pressable onPress={() => onSelect(id)}>
      {({ hovered, pressed }) => (
        <Box
          paddingX={compact ? 10 : 12}
          height={compact ? 36 : 28}
          radius={theme.radii.sm}
          alignItems="center"
          justifyContent="center"
          fill={
            active
              ? theme.colors.accentSoft
              : pressed || hovered
                ? theme.colors.hover
                : theme.colors.card
          }
          border={{ width: 1, color: active ? theme.colors.accent : theme.colors.cardLine }}
        >
          <Label variant={active ? "strong" : "caption"} tone={active ? "accent" : "ink"}>
            {label}
          </Label>
        </Box>
      )}
    </Pressable>
  );
}

function ShellWindow({
  id,
  box,
  focused,
  radius,
  hoverFocus,
  interactive = true,
  onSelect,
}: {
  id: number;
  box: Rectangle;
  focused: boolean;
  radius: number;
  hoverFocus: boolean;
  interactive?: boolean;
  onSelect: (id: number) => void;
}) {
  const theme = useTheme();
  return (
    <Window
      window={id}
      {...box}
      radius={radius}
      tiled
      interactive={interactive}
      border={{
        width: radius === 0 ? 0 : focused ? 2 : 1,
        color: focused ? theme.colors.accent : theme.colors.cardLine,
      }}
      shadow={radius > 0 ? { color: "#00000048", blur: 20, y: 6 } : undefined}
      transition={{ default: stageMotion }}
      onPointerEnter={hoverFocus ? () => onSelect(id) : undefined}
      onActivateRequest={() => onSelect(id)}
    />
  );
}

function RecentsCard({
  id,
  area,
  active,
  onOpen,
  onClose,
}: {
  id: number;
  area: Area;
  active: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const win = useWindow(id);
  const theme = useTheme();
  return (
    <Box
      x={area.x}
      y={area.y}
      width={area.width}
      height={area.height}
      flexDirection="column"
      padding={14}
      gap={10}
      radius={theme.radii.lg}
      fill={theme.colors.card}
      border={{ width: active ? 2 : 1, color: active ? theme.colors.accent : theme.colors.cardLine }}
      shadow={{ color: "#00000050", blur: 24, y: 8 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Row gap={8} alignItems="center">
        <Badge count={win?.appId || "app"} tone={active ? "accent" : "muted"} />
        <Spacer />
        <Button label="✕" size="small" variant="secondary" onPress={onClose} />
      </Row>
      <Column flexGrow={1} justifyContent="center" gap={4}>
        <Label variant="strong">{shortTitle(win?.title ?? "", win?.appId ?? "", 34)}</Label>
        <Label variant="caption" tone="muted">
          {win?.appId ? `Application · ${win.appId}` : "Wayland Window"}
        </Label>
      </Column>
      <Button label={active ? "Resume" : "Switch to App"} variant="filled" onPress={onOpen} />
    </Box>
  );
}

function OutputShell({
  output,
  shellMode,
  isDark,
  onCycleShellMode,
  onToggleTheme,
}: {
  output: OutputInfo;
  shellMode: ShellMode;
  isDark: boolean;
  onCycleShellMode: () => void;
  onToggleTheme: () => void;
}) {
  const theme = useTheme();
  const now = useTime();
  const ids = useWindowIds();
  const focused = useFocusedWindow();
  const apps = useApplications();

  const [overlay, setOverlay] = useState<OverlayView>("none");
  const [split, setSplit] = useState(false);
  const [desktopLayout, setDesktopLayout] = useState<DesktopLayout>("dwindle");
  const [query, setQuery] = useState("");
  const prevCount = useRef(ids.length);

  const mobile = shellMode === "mobile" || (shellMode === "auto" && output.width < 820);
  const compact = output.width < 520;
  const activeId = (focused && ids.includes(focused) ? focused : ids[ids.length - 1]) ?? null;
  const activeWin = useWindow(activeId ?? -1);

  // Automatically dismiss overlays and focus the newest window when an app spawns.
  useEffect(() => {
    if (ids.length > prevCount.current) {
      const newest = ids[ids.length - 1];
      if (newest !== undefined) focus(newest);
      setOverlay("none");
      setQuery("");
    }
    prevCount.current = ids.length;
  }, [ids]);

  const canSplit = mobile && output.width >= 560 && ids.length >= 2;
  const topH = mobile ? 42 : 40;
  const dockH = mobile ? 56 : 0;
  const stageArea: Area = {
    x: 0,
    y: topH,
    width: output.width,
    height: Math.max(180, output.height - topH - dockH),
  };

  const placements = useMemo(() => {
    if (ids.length === 0) return [];
    if (mobile) {
      if (canSplit && split && activeId !== null) {
        const other = [...ids].reverse().find((id) => id !== activeId) ?? ids[0]!;
        const pair = other === activeId ? [activeId] : [activeId, other];
        return dwindle(pair, stageArea, { gap: 8, outer: 8 });
      }
      const target = activeId ?? ids[ids.length - 1]!;
      return [{ key: target, ...stageArea }];
    }
    if (desktopLayout === "single") {
      const target = activeId ?? ids[ids.length - 1]!;
      return [{ key: target, x: stageArea.x + 12, y: stageArea.y + 12, width: stageArea.width - 24, height: stageArea.height - 24 }];
    }
    if (desktopLayout === "master") {
      return masterStack(ids, stageArea, { gap: 10, outer: 10, ratio: 0.56 });
    }
    return dwindle(ids, stageArea, { gap: 10, outer: 10 });
  }, [ids, mobile, canSplit, split, activeId, desktopLayout, stageArea.width, stageArea.height, stageArea.y]);

  const showApps = overlay === "apps" || (ids.length === 0 && overlay === "none");
  const showTabs = overlay === "tabs" && ids.length > 0;
  const timeText = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? apps.filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            a.detail.toLowerCase().includes(q) ||
            a.id.toLowerCase().includes(q),
        )
      : apps;
    return list.slice(0, 24);
  }, [apps, query]);

  const modeTag =
    shellMode === "auto" ? (mobile ? "Mobile" : "Desktop") : shellMode === "mobile" ? "Mobile★" : "Desktop★";

  const recentsBoxes = useMemo(
    () => grid(ids, { x: 16, y: stageArea.y + 52, width: Math.max(240, output.width - 32), height: Math.max(160, stageArea.height - 68) }, { gap: 12 }),
    [ids, output.width, stageArea.height, stageArea.y],
  );

  return (
    <Screen output={output.name}>
      {/* Top Status & Mode Bar */}
      <Surface variant="glass" x={0} y={0} width={output.width} height={topH} radius={0}>
        <Row paddingX={compact ? 10 : 14} height={topH} gap={8} alignItems="center">
          <Label variant="strong">{timeText}</Label>
          {!mobile && (
            <>
              <Button
                label="Apps"
                size="small"
                variant={showApps ? "filled" : "secondary"}
                onPress={() => setOverlay(showApps ? "none" : "apps")}
              />
              <Button
                label="+ Term"
                size="small"
                variant="tinted"
                onPress={() => launch("foot")}
              />
              <Row gap={6} flexShrink={1}>
                {ids.slice(0, 5).map((id) => (
                  <WindowPill
                    key={id}
                    id={id}
                    active={id === activeId && overlay === "none"}
                    compact={false}
                    onSelect={(wid) => {
                      focus(wid);
                      setOverlay("none");
                    }}
                  />
                ))}
              </Row>
            </>
          )}
          {mobile && (
            <Label variant="caption" tone="muted" flexShrink={1}>
              {showApps ? "Home" : showTabs ? `${ids.length} Open` : shortTitle(activeWin?.title ?? "", activeWin?.appId ?? "", compact ? 18 : 30)}
            </Label>
          )}
          <Spacer />
          {!mobile && (
            <SegmentedControl
              value={desktopLayout}
              onChange={setDesktopLayout}
              options={[
                { value: "dwindle", label: "Tile" },
                { value: "master", label: "Master" },
                { value: "single", label: "Focus" },
              ]}
            />
          )}
          {canSplit && (
            <Button
              label="Split"
              size="small"
              variant={split ? "filled" : "secondary"}
              onPress={() => setSplit((s) => !s)}
            />
          )}
          <Button label={modeTag} size="small" variant="tinted" onPress={onCycleShellMode} />
          <Button label={isDark ? "☾" : "☀"} size="small" variant="secondary" onPress={onToggleTheme} />
          {activeId !== null && (
            <Button label="✕" size="small" variant="secondary" onPress={() => close(activeId)} />
          )}
        </Row>
      </Surface>

      {/* Active Wayland Windows */}
      {placements.map((place) => (
        <ShellWindow
          key={place.key}
          id={place.key}
          box={place}
          focused={place.key === activeId}
          radius={mobile && !split ? 0 : 10}
          hoverFocus={!mobile}
          interactive={!showApps && !showTabs}
          onSelect={(wid) => focus(wid)}
        />
      ))}

      {/* Mobile Home / App Launcher Drawer */}
      {showApps && (
        <Box
          x={0}
          y={stageArea.y}
          width={output.width}
          height={stageArea.height}
          fill={isDark ? "#05070b88" : "#0f172a36"}
          alignItems="center"
          justifyContent="center"
          padding={compact ? 12 : 24}
          onPointerDown={() => {
            if (ids.length > 0) setOverlay("none");
          }}
        >
          <Surface
            variant="glass"
            width={Math.min(620, output.width - (compact ? 24 : 48))}
            height={Math.min(540, stageArea.height - (compact ? 16 : 36))}
            flexDirection="column"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Column padding={compact ? 14 : 20} gap={12} flexGrow={1} minHeight={0}>
              <Row gap={10} alignItems="center">
                <Label variant="title">Applications</Label>
                <Badge count={mobile ? "Touch" : "Desktop"} tone="accent" />
                <Spacer />
                {ids.length > 0 && (
                  <Button label="Back" size="small" variant="secondary" onPress={() => setOverlay("none")} />
                )}
              </Row>

              {/* 1-Tap Pinned Apps */}
              <Row gap={8}>
                {PINNED_APPS.slice(0, compact ? 3 : 4).map((app) => (
                  <Pressable
                    key={app.cmd}
                    onPress={() => {
                      launch(app.cmd);
                      setOverlay("none");
                    }}
                    style={{ flexGrow: 1, flexBasis: 0 }}
                  >
                    {({ hovered, pressed }) => (
                      <Box
                        paddingY={compact ? 10 : 12}
                        paddingX={10}
                        gap={4}
                        radius={theme.radii.md}
                        alignItems="center"
                        fill={
                          pressed
                            ? theme.colors.accentSoft
                            : hovered
                              ? theme.colors.hover
                              : theme.colors.card
                        }
                        border={{ width: 1, color: theme.colors.cardLine }}
                      >
                        <Label variant="strong" tone="accent">{app.badge}</Label>
                        <Label variant="strong">{app.label}</Label>
                      </Box>
                    )}
                  </Pressable>
                ))}
              </Row>

              <TextField
                value={query}
                onChangeText={setQuery}
                placeholder="Search installed apps..."
                width="100%"
              />

              <Divider />

              <Surface variant="card" flexGrow={1} minHeight={120} clip width="100%">
                <ScrollView flexGrow={1} contentStyle={{ padding: 8, gap: 6 }}>
                  {filteredApps.map((app) => (
                    <Pressable
                      key={app.id}
                      onPress={() => {
                        launchApplication(app.id);
                        setOverlay("none");
                        setQuery("");
                      }}
                    >
                      {({ hovered, pressed }) => (
                        <Row
                          paddingX={12}
                          paddingY={10}
                          gap={10}
                          radius={theme.radii.sm}
                          fill={pressed || hovered ? theme.colors.hover : "#00000000"}
                        >
                          <Column flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
                            <Label variant="strong">{app.name}</Label>
                            {app.detail && (
                              <Label variant="caption" tone="muted">
                                {app.detail}
                              </Label>
                            )}
                          </Column>
                          <Label variant="caption" tone="accent">Open</Label>
                        </Row>
                      )}
                    </Pressable>
                  ))}
                  {filteredApps.length === 0 && (
                    <Box padding={16} alignItems="center">
                      <Label tone="muted">No matching applications</Label>
                    </Box>
                  )}
                </ScrollView>
              </Surface>
            </Column>
          </Surface>
        </Box>
      )}

      {/* Mobile Recents / Window Overview */}
      {showTabs && (
        <Box
          x={0}
          y={stageArea.y}
          width={output.width}
          height={stageArea.height}
          fill={isDark ? "#05070b99" : "#0f172a36"}
          onPointerDown={() => setOverlay("none")}
        >
          <Row paddingX={16} paddingY={12} gap={10} alignItems="center">
            <Label variant="title">Open Windows ({ids.length})</Label>
            <Spacer />
            <Button label="Done" size="small" variant="filled" onPress={() => setOverlay("none")} />
          </Row>
          {recentsBoxes.map((box) => (
            <RecentsCard
              key={box.key}
              id={box.key}
              area={box}
              active={box.key === activeId}
              onOpen={() => {
                focus(box.key);
                setOverlay("none");
              }}
              onClose={() => close(box.key)}
            />
          ))}
        </Box>
      )}

      {/* Mobile Bottom Touch Dock */}
      {mobile && (
        <Surface variant="glass" x={0} y={output.height - dockH} width={output.width} height={dockH} radius={0}>
          <Row paddingX={10} height={dockH} gap={8} alignItems="center">
            <Button
              label="Apps"
              variant={showApps ? "filled" : "secondary"}
              onPress={() => setOverlay(showApps ? "none" : "apps")}
            />
            <Button
              label="+ Term"
              variant="tinted"
              onPress={() => {
                launch("foot");
                setOverlay("none");
              }}
            />
            <Row flexGrow={1} flexShrink={1} gap={6} minWidth={0}>
              {ids.slice(-3).map((id) => (
                <WindowPill
                  key={id}
                  id={id}
                  active={id === activeId && overlay === "none"}
                  compact={compact}
                  onSelect={(wid) => {
                    focus(wid);
                    setOverlay("none");
                  }}
                />
              ))}
            </Row>
            <Button
              label={`Tabs ${ids.length}`}
              variant={showTabs ? "filled" : "secondary"}
              disabled={ids.length === 0}
              onPress={() => setOverlay(showTabs ? "none" : "tabs")}
            />
          </Row>
        </Surface>
      )}
    </Screen>
  );
}

export default function MobileDesktopWorld() {
  const outputs = useOutputs();
  const [shellMode, setShellMode] = useState<ShellMode>("auto");
  const [isDark, setIsDark] = useState(true);

  const cycleShellMode = () => {
    setShellMode((m) => (m === "auto" ? "mobile" : m === "mobile" ? "desktop" : "auto"));
  };

  const activeTheme = isDark ? darkTheme : lightTheme;
  const bgColor = isDark ? "#0d111a" : "#e6eaf2";
  const gridColor = isDark ? "#ffffff10" : "#17171a14";

  return (
    <ThemeProvider theme={activeTheme}>
      <Background
        fill={bgColor}
        grid={{ kind: "dots", color: gridColor, spacing: 24, size: 1 }}
      />
      <Shortcut keys="Super+T" onPress={() => launch("foot")} />
      <Shortcut keys="Super+Return" onPress={() => launch("foot")} />
      <Shortcut keys="Super+M" onPress={cycleShellMode} />

      {outputs.map((output) => (
        <OutputShell
          key={output.name}
          output={output}
          shellMode={shellMode}
          isDark={isDark}
          onCycleShellMode={cycleShellMode}
          onToggleTheme={() => setIsDark((d) => !d)}
        />
      ))}
    </ThemeProvider>
  );
}
