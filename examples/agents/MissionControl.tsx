import { Box, Mirror, Rect, Spacer, Text, type WindowInfo } from "proscenium";
import { Button, Column, Icon, Label, Pressable, Row, ScrollView, useTheme } from "proscenium/ui";
import type { Session } from "../herdr/client.js";
import { icons, PERSONA_ICONS } from "./icons.js";
import { AGENT_PERSONAS, LAUNCHABLE_PERSONAS, parseAgentAppId, type AgentKind } from "./personas.js";
import {
  formatHerdrPaneTitle,
  getShellPalette,
  shortText,
  SmallIconButton,
  statusColor,
  StatusDot,
  statusLabel,
  type ThemePresetId,
} from "./components.js";
import { compactPath, type AgentTelemetry } from "./runtime.js";

export interface MissionControlProps {
  compact: boolean;
  isDark: boolean;
  themePreset: ThemePresetId;
  agentWindows: readonly WindowInfo[];
  otherWindows: readonly WindowInfo[];
  sessions: readonly Session[];
  telemetries: Record<string, AgentTelemetry>;
  sessionDirs: Record<string, string>;
  activeWindowId: number | null;
  leftCompareWindowId: number | null;
  bottomWindowId: number | null;
  onFocusWindow: (windowId: number) => void;
  onCompareWindow: (windowId: number) => void;
  onDockBottomWindow: (windowId: number) => void;
  onCloseWindow: (windowId: number) => void;
  onApproveSession: (sessionId: string) => void;
  onDenySession: (sessionId: string) => void;
  onSelectHerdr: (sessionName: string, paneId: string) => void;
  onQuickLaunchAgent: (kind: AgentKind) => void;
  onClose: () => void;
}

/**
 * Live `<Mirror>` grid overview across all active agent terminals, windows, and Herdr panes.
 */
export function MissionControlOverlay({
  compact,
  isDark,
  themePreset,
  agentWindows,
  otherWindows,
  sessions,
  telemetries,
  sessionDirs,
  activeWindowId,
  leftCompareWindowId,
  bottomWindowId,
  onFocusWindow,
  onCompareWindow,
  onDockBottomWindow,
  onCloseWindow,
  onApproveSession,
  onDenySession,
  onSelectHerdr,
  onQuickLaunchAgent,
  onClose,
}: MissionControlProps) {
  const theme = useTheme();
  const p = getShellPalette(themePreset);
  const allConsoles = [...agentWindows, ...otherWindows];
  const herdrPanes = sessions.flatMap((s) =>
    s.running && s.snapshot
      ? s.snapshot.panes.map((pane) => ({
          session: s,
          pane,
          agent: s.snapshot!.agents.find((a) => a.pane_id === pane.pane_id),
        }))
      : [],
  );

  const waitingCount =
    agentWindows.filter((w) => {
      const sid = parseAgentAppId(w.appId, w.title).sessionId;
      return sid ? telemetries[sid]?.status === "needs_input" : false;
    }).length + herdrPanes.filter((item) => item.pane.agent_status === "blocked").length;

  return (
    <Column width="100%" height="100%" fill={p.bg}>
      <Row height={42} paddingX={compact ? 10 : 16} gap={8} alignItems="center" fill={p.bar}>
        <Icon src={icons.grid} size={15} tint={theme.colors.accent} />
        <Text size={13} weight="bold" color={p.ink} maxLines={1}>
          Mission Control
        </Text>
        <Text size={11.5} color={p.muted} maxLines={1} flexShrink={1}>
          {`${allConsoles.length} windows · ${herdrPanes.length} herdr${waitingCount > 0 ? ` · ${waitingCount} waiting` : ""}`}
        </Text>
        <Spacer />
        {!compact && (
          <Row gap={4} alignItems="center">
            {LAUNCHABLE_PERSONAS.map((persona) => (
              <Pressable
                key={persona.id}
                clearHoverOnPress
                onPress={() => onQuickLaunchAgent(persona.id)}
                style={({ hovered }) => ({
                  width: 26,
                  height: 26,
                  radius: 5,
                  alignItems: "center",
                  justifyContent: "center",
                  fill: hovered ? p.hover : "#00000000",
                })}
              >
                <Icon src={PERSONA_ICONS[persona.id]} size={13} tint={persona.accent} />
              </Pressable>
            ))}
          </Row>
        )}
        <Button label="Done" size="small" variant="secondary" onPress={onClose} />
      </Row>
      <Rect width="100%" height={1} fill={p.hairline} />

      <ScrollView
        flexGrow={1}
        minHeight={0}
        width="100%"
        contentStyle={{
          flexDirection: "column",
          padding: compact ? 12 : 18,
          gap: 18,
        }}
      >
        {allConsoles.length === 0 && herdrPanes.length === 0 ? (
          <Column
            width="100%"
            paddingY={48}
            paddingX={20}
            gap={12}
            alignItems="center"
            justifyContent="center"
            radius={8}
            fill={p.bar}
            border={{ width: 1, color: p.hairline }}
          >
            <Icon src={icons.grid} size={24} tint={p.muted} />
            <Text size={14} weight="bold" color={p.ink}>
              No Active Agent Consoles
            </Text>
            <Label tone="muted">Launch an agent below to monitor live output in Mission Control</Label>
            <Row gap={8} flexWrap="wrap" justifyContent="center">
              {LAUNCHABLE_PERSONAS.map((persona) => (
                <Button
                  key={persona.id}
                  icon={PERSONA_ICONS[persona.id]}
                  label={persona.shortName}
                  size="small"
                  variant="secondary"
                  onPress={() => onQuickLaunchAgent(persona.id)}
                />
              ))}
            </Row>
          </Column>
        ) : (
          <>
            {allConsoles.length > 0 && (
              <Column gap={8} width="100%">
                <Text size={11} weight="bold" color={p.faint}>
                  ACTIVE CONSOLES & WINDOWS ({allConsoles.length})
                </Text>
                <Box flexDirection="row" flexWrap="wrap" gap={12} width="100%">
                  {allConsoles.map((w) => {
                    const parsed = parseAgentAppId(w.appId, w.title);
                    const persona = AGENT_PERSONAS[parsed.kind];
                    const sid = parsed.sessionId;
                    const tel = sid ? telemetries[sid] : undefined;
                    const st = tel?.status ?? "ready";
                    const cwd = tel?.cwd || (sid ? sessionDirs[sid] : undefined);
                    const isActive = activeWindowId === w.id;
                    const isLeft = leftCompareWindowId === w.id;
                    const isBottom = bottomWindowId === w.id;
                    return (
                      <Column
                        key={w.id}
                        flexGrow={1}
                        flexBasis={compact ? 260 : 300}
                        minWidth={compact ? 220 : 260}
                        maxWidth={compact ? undefined : 440}
                        padding={10}
                        gap={8}
                        radius={8}
                        fill={p.bar}
                        border={{
                          width: 1,
                          color: isActive ? persona.accentBorder : st === "needs_input" ? "#f59e0b88" : p.hairline,
                        }}
                        clip
                      >
                        <Row width="100%" gap={7} alignItems="center">
                          <StatusDot
                            color={statusColor(st)}
                            pulse={st === "working" || st === "needs_input"}
                            size={7}
                          />
                          <Icon src={PERSONA_ICONS[parsed.kind]} size={14} tint={persona.accent} />
                          <Column flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                            <Text size={12} weight="bold" color={p.ink} maxLines={1}>
                              {parsed.kind !== "app" ? persona.name : shortText(w.title || w.appId || "Window", 24)}
                            </Text>
                            <Text size={10.5} color={p.muted} maxLines={1}>
                              {cwd ? compactPath(cwd) : statusLabel(st)}
                            </Text>
                          </Column>
                          <SmallIconButton
                            icon={icons.close}
                            isDark={isDark}
                            themePreset={themePreset}
                            size={22}
                            iconSize={11}
                            onPress={() => onCloseWindow(w.id)}
                          />
                        </Row>

                        <Box
                          width="100%"
                          height={156}
                          radius={6}
                          fill="#090b10"
                          border={{ width: 1, color: p.hairline }}
                          clip
                          cursor="pointer"
                          onPointerDown={() => onFocusWindow(w.id)}
                        >
                          <Mirror window={w.id} width="100%" height={156} />
                        </Box>

                        {st === "needs_input" && sid && (
                          <Row
                            width="100%"
                            paddingX={8}
                            paddingY={5}
                            gap={6}
                            radius={6}
                            alignItems="center"
                            fill="#f59e0b1a"
                            border={{ width: 1, color: "#f59e0b55" }}
                          >
                            <Text size={10.5} color="#fbbf24" flexGrow={1} flexShrink={1} maxLines={1}>
                              {tel?.attentionLine || "Waiting for confirmation"}
                            </Text>
                            <Button
                              icon={icons.check}
                              label="Yes"
                              size="small"
                              variant="filled"
                              onPress={() => onApproveSession(sid)}
                            />
                            <Button
                              icon={icons.close}
                              label="No"
                              size="small"
                              variant="secondary"
                              onPress={() => onDenySession(sid)}
                            />
                          </Row>
                        )}

                        <Row width="100%" gap={6} alignItems="center">
                          <Button
                            label={isActive ? "Focused" : "Focus"}
                            size="small"
                            variant={isActive ? "filled" : "secondary"}
                            onPress={() => onFocusWindow(w.id)}
                          />
                          {!compact && (
                            <>
                              <Button
                                label={isLeft ? "Comparing" : "Compare"}
                                size="small"
                                variant={isLeft ? "tinted" : "plain"}
                                onPress={() => onCompareWindow(w.id)}
                              />
                              <Button
                                label={isBottom ? "In Drawer" : "Drawer"}
                                size="small"
                                variant={isBottom ? "tinted" : "plain"}
                                onPress={() => onDockBottomWindow(w.id)}
                              />
                            </>
                          )}
                          <Spacer />
                          <Text size={10.5} color={p.faint} maxLines={1}>
                            {statusLabel(st)}
                          </Text>
                        </Row>
                      </Column>
                    );
                  })}
                </Box>
              </Column>
            )}

            {herdrPanes.length > 0 && (
              <Column gap={8} width="100%">
                <Text size={11} weight="bold" color={p.faint}>
                  HERDR PANES ({herdrPanes.length})
                </Text>
                <Box flexDirection="row" flexWrap="wrap" gap={10} width="100%">
                  {herdrPanes.map(({ session, pane, agent }) => (
                    <Row
                      key={`${session.name}:${pane.pane_id}`}
                      flexGrow={1}
                      flexBasis={260}
                      minWidth={240}
                      maxWidth={380}
                      padding={10}
                      gap={8}
                      radius={8}
                      alignItems="center"
                      fill={p.bar}
                      border={{ width: 1, color: p.hairline }}
                    >
                      <StatusDot
                        color={statusColor(pane.agent_status)}
                        pulse={pane.agent_status === "working" || pane.agent_status === "blocked"}
                        size={7}
                      />
                      <Column flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
                        <Text size={12} weight="bold" color={p.ink} maxLines={1}>
                          {formatHerdrPaneTitle(pane, agent)}
                        </Text>
                        <Text size={10.5} color={p.muted} maxLines={1}>
                          {`${session.name} · ${compactPath(pane.foreground_cwd || pane.cwd || "")}`}
                        </Text>
                      </Column>
                      <Button
                        label="Open"
                        size="small"
                        variant="secondary"
                        onPress={() => onSelectHerdr(session.name, pane.pane_id)}
                      />
                    </Row>
                  ))}
                </Box>
              </Column>
            )}
          </>
        )}
      </ScrollView>
    </Column>
  );
}
