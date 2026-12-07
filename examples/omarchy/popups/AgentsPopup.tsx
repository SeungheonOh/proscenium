/**
 * Omarchy 4.6 top-right Agents panel: live rate-limit meters, active account
 * switching, default harness star, quick-make prompts, and subscription setup.
 */

import { useContext, useState } from "react";
import { Box, scale } from "proscenium";
import { Pressable } from "proscenium/ui";
import { Expand } from "../Reveal.js";
import { useSession } from "../session.js";
import { alpha, mouseButton, revealAfter, useLook, type Look } from "../style.js";
import {
  addAgent,
  addableProviders,
  canAddAgent,
  canEditInstructions,
  canMake,
  formatReset,
  isLineLaunchable,
  launchAgentLine,
  launchDefaultAgent,
  makeWithDefault,
  openAgentInstructions,
  refreshAgents,
  setDefaultAgent,
  shortLimitLabel,
  useAgents,
  type AgentLine,
  type MakeKind,
} from "../system/agents.js";
import { useRotatingPhrase } from "../system/store.js";
import {
  controlPaint,
  Divider,
  Icon,
  innerRadius,
  Label,
  ProgressBar,
  type GlyphName,
} from "../ui.js";
import {
  ActionButton,
  faint,
  Note,
  panelGap,
  PanelHeader,
  PanelLive,
  PanelScroll,
  SectionHeader,
  usePanelCursor,
  type CursorTarget,
  type PanelCursor,
} from "./parts.js";

const starterPrompts: readonly { kind: MakeKind; label: string; glyph: GlyphName }[] = [
  { kind: "theme", label: "Theme", glyph: "palette" },
  { kind: "plugin", label: "Plugin", glyph: "puzzle" },
  { kind: "app", label: "App", glyph: "appsTile" },
  { kind: "game", label: "Game", glyph: "gameTile" },
];

function meterColor(look: Look, percent: number): string {
  if (percent >= 0.95) return look.color.urgent;
  if (percent >= 0.8) return look.color.yellow;
  return look.color.accent;
}

function isLineDefault(line: AgentLine, defaultAgent: string): boolean {
  if (!line.defaultId || line.defaultId !== defaultAgent) return false;
  return !line.account || line.account.active === true;
}

interface AgentRowProps {
  line: AgentLine;
  defaultAgent: string;
  makesOpen: boolean;
  cursor: PanelCursor;
  onLaunch: () => void;
  onStar: () => void;
  onToggleMakes: () => void;
  onMake: (kind: MakeKind) => void;
}

function AgentRow({ line, defaultAgent, makesOpen, cursor, onLaunch, onStar, onToggleMakes, onMake }: AgentRowProps) {
  const look = useLook();
  const live = useContext(PanelLive);
  const { color } = look;
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const rowActive = cursor.at === line.key;
  const isStarred = isLineDefault(line, defaultAgent);
  const launchable = isLineLaunchable(line);
  const makeAvailable = canMake() && launchable;
  const showActions = hovered || rowActive || cursor.at?.startsWith(`${line.key}:`) || makesOpen;
  const makeHeight = look.size.control + look.space.xs;

  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      gap={look.space.xs}
      paddingX={look.space.md}
      paddingY={look.space.sm}
      radius={innerRadius(look)}
      fill={
        held && live
          ? color.fillPressed
          : rowActive
            ? color.fillHover
            : isStarred
              ? alpha(color.accent, 0.06)
              : hovered
                ? color.fillHover
                : color.fill
      }
      border={{ width: 1, color: rowActive ? color.lineHover : isStarred ? alpha(color.accent, 0.32) : color.line }}
      transition={{ default: look.motion.control }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        setHeld(false);
      }}
    >
      <Box flexDirection="row" alignItems="center" gap={look.space.sm} minHeight={look.px(24)}>
        <Pressable
          onPress={live && launchable ? onLaunch : undefined}
          onHoverChange={(over) => {
            if (over && live) cursor.set(line.key);
          }}
          focusable={false}
          style={({ pressed }) => ({
            flexGrow: 1,
            flexShrink: 1,
            flexBasis: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: look.space.sm,
            cursor: launchable ? "pointer" : "default",
            transform: scale(pressed ? 0.99 : 1),
            transition: { transform: look.motion.press },
          })}
        >
          <Label weight={600} tone={rowActive ? "accent" : "bright"} flexShrink={0}>
            {line.name}
          </Label>
          {line.account?.label && (
            <Label role="small" tone="text" flexShrink={1}>
              {line.account.label}
            </Label>
          )}
          {line.plan && (
            <Label role="small" color={faint(look, 1.5)} flexShrink={1}>
              {line.plan}
            </Label>
          )}
        </Pressable>

        <Box flexDirection="row" alignItems="center" gap={look.space.xxs} flexShrink={0}>
          {makeAvailable && (showActions || isStarred) && (
            <ActionButton
              icon="spark"
              cursor={makesOpen}
              color={makesOpen ? color.accent : faint(look, 1.4)}
              onHover={(over) => over && cursor.set(line.key)}
              onPress={onToggleMakes}
            />
          )}
          {line.defaultId && (isStarred || showActions) && (
            <ActionButton
              icon={isStarred ? "star" : "starOutline"}
              cursor={cursor.at === `${line.key}:star`}
              color={isStarred ? color.accent : faint(look, 1.4)}
              onHover={(over) => over && cursor.set(`${line.key}:star`)}
              onPress={onStar}
            />
          )}
          {launchable && (
            <ActionButton
              icon="terminalPrompt"
              cursor={cursor.at === `${line.key}:launch`}
              color={hovered || rowActive ? color.text : faint(look, 1.4)}
              onHover={(over) => over && cursor.set(`${line.key}:launch`)}
              onPress={onLaunch}
            />
          )}
        </Box>
      </Box>

      {line.limits.length > 0 && (
        <Box flexDirection="column" gap={look.space.xs} marginTop={look.space.xxs}>
          {line.limits.slice(0, 3).map((limit) => {
            const pct = Math.round(limit.percent * 100);
            const reset = formatReset(limit.resetsAt);
            const rightText = hovered || rowActive || !reset ? `${pct}%${reset ? ` · ${reset}` : ""}` : reset;
            return (
              <Box key={limit.label} flexDirection="row" alignItems="center" gap={look.space.md}>
                <Label role="caption" color={faint(look, 1.5)} width={look.px(78)} flexShrink={0}>
                  {shortLimitLabel(limit.label)}
                </Label>
                <Box flexGrow={1} flexBasis={0} minWidth={0}>
                  <ProgressBar
                    value={limit.percent}
                    max={1}
                    width="100%"
                    height={look.px(5)}
                    radius={look.px(3)}
                    fillColor={meterColor(look, limit.percent)}
                    trackColor={alpha(color.text, 0.1)}
                    motion={look.reduced ? look.motion.instant : look.motion.slider}
                  />
                </Box>
                <Label
                  role="caption"
                  color={limit.percent >= 0.8 ? meterColor(look, limit.percent) : faint(look, 1.4)}
                  width={look.px(68)}
                  align="end"
                  flexShrink={0}
                >
                  {rightText}
                </Label>
              </Box>
            );
          })}
        </Box>
      )}

      {line.limits.length === 0 && line.balance?.remaining !== undefined && (
        <Box flexDirection="row" alignItems="center" gap={look.space.md} marginTop={look.space.xxs}>
          <Label role="caption" color={faint(look, 1.5)}>
            Balance
          </Label>
          <Box flexGrow={1} />
          <Label role="caption" tone="bright" weight={600}>
            {`${line.balance.currency ?? "$"}${line.balance.remaining.toFixed(2)}`}
          </Label>
        </Box>
      )}

      {line.limits.length === 0 && (line.authHelpText || line.usageStatusText) && (
        <Label role="caption" color={line.authHelpText ? color.yellow : faint(look, 1.5)}>
          {line.authHelpText || line.usageStatusText}
        </Label>
      )}

      {makeAvailable && (
        <Expand open={makesOpen} axis="y" size={makeHeight} motion={look.motion.resize}>
          <Box width="100%" flexDirection="row" gap={look.space.xs} paddingTop={look.space.xs}>
            {starterPrompts.map((prompt) => (
              <Pressable
                key={prompt.kind}
                onPress={() => live && onMake(prompt.kind)}
                focusable={false}
                style={({ hovered: over, pressed }) => {
                  const paint = controlPaint(look, { hovered: over, pressed });
                  return {
                    flexGrow: 1,
                    flexBasis: 0,
                    minWidth: 0,
                    height: look.size.control,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    paddingX: look.space.xs,
                    gap: look.space.xs,
                    radius: innerRadius(look),
                    fill: paint.fill,
                    border: { width: 1, color: paint.border },
                    transform: scale(paint.scale),
                    cursor: "pointer",
                    transition: { default: look.motion.control, transform: look.motion.press },
                  };
                }}
              >
                <Icon icon={prompt.glyph} size={12} tone="dim" />
                <Label role="caption" tone="text" flexShrink={1}>
                  {prompt.label}
                </Label>
              </Pressable>
            ))}
          </Box>
        </Expand>
      )}
    </Box>
  );
}

function TileGrid<T extends { key: string; label: string; glyph: GlyphName }>({
  items,
  cursor,
  onSelect,
}: {
  items: readonly T[];
  cursor: PanelCursor;
  onSelect: (item: T) => void;
}) {
  const look = useLook();
  const live = useContext(PanelLive);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return (
    <Box flexDirection="column" gap={look.space.sm}>
      {rows.map((pair, rowIndex) => (
        <Box key={rowIndex} flexDirection="row" gap={look.space.sm}>
          {pair.map((item) => {
            const focused = cursor.at === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => live && onSelect(item)}
                onHoverChange={(over) => over && live && cursor.set(item.key)}
                focusable={false}
                style={({ hovered, pressed }) => {
                  const paint = controlPaint(look, { hovered: hovered || focused, pressed, active: focused });
                  return {
                    flexGrow: 1,
                    flexBasis: 0,
                    height: look.size.control,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: look.space.sm,
                    radius: innerRadius(look),
                    fill: paint.fill,
                    border: { width: 1, color: paint.border },
                    transform: scale(paint.scale),
                    cursor: "pointer",
                    transition: { default: look.motion.control, transform: look.motion.press },
                  };
                }}
              >
                <Icon icon={item.glyph} size={13} tone={focused ? "accent" : "dim"} />
                <Label role="small" tone={focused ? "accent" : "text"} weight={focused ? 600 : 400}>
                  {item.label}
                </Label>
              </Pressable>
            );
          })}
        </Box>
      ))}
    </Box>
  );
}

export function AgentsPopup() {
  const look = useLook();
  const session = useSession();
  const { close, output, theme } = session;
  const live = useContext(PanelLive);
  const agents = useAgents();
  const [adding, setAdding] = useState(false);
  const [makesKey, setMakesKey] = useState<string | null>(null);
  const phrase = useRotatingPhrase(agents.phrases, live && !adding, 2800);

  const launchLine = (line: AgentLine, makeKind?: MakeKind) => {
    launchAgentLine(line, theme, makeKind);
    close();
  };

  const targets: CursorTarget[] = [];
  if (adding) {
    for (let i = 0; i < addableProviders.length; i++) {
      const p = addableProviders[i]!;
      targets.push({
        key: `add:${p.id}`,
        row: `add-${Math.floor(i / 2)}`,
        activate: () => {
          addAgent(p.id, session);
          setAdding(false);
        },
      });
    }
  } else {
    for (const line of agents.lines) {
      targets.push({
        key: line.key,
        row: line.key,
        activate: () => launchLine(line),
      });
      if (line.defaultId) {
        targets.push({
          key: `${line.key}:star`,
          row: line.key,
          activate: () => setDefaultAgent(line),
        });
      }
      if (isLineLaunchable(line)) {
        targets.push({
          key: `${line.key}:launch`,
          row: line.key,
          activate: () => launchLine(line),
        });
      }
    }
    if (canMake()) {
      for (let i = 0; i < starterPrompts.length; i++) {
        const prompt = starterPrompts[i]!;
        targets.push({
          key: `make:${prompt.kind}`,
          row: `make-${Math.floor(i / 2)}`,
          activate: () => {
            makeWithDefault(prompt.kind);
            close();
          },
        });
      }
    }
  }

  const cursor = usePanelCursor(targets, (event) => {
    if (!event.pressed) return false;
    if (event.key === "r" && !adding) {
      refreshAgents(true);
      return true;
    }
    if (event.key === "Escape" && adding) {
      setAdding(false);
      return true;
    }
    return false;
  });

  const maxScroll = Math.max(look.px(180), output.height - look.barHeight - 2 * panelGap(look) - look.px(210));
  const reveal = revealAfter(look, look.motion.resize, 0.35);
  const starterTiles = starterPrompts.map((p) => ({ key: `make:${p.kind}`, label: p.label, glyph: p.glyph, kind: p.kind }));
  const addTiles = addableProviders.map((p) => ({ key: `add:${p.id}`, label: p.name, glyph: "key" as GlyphName, id: p.id }));

  return (
    <Box
      flexDirection="column"
      gap={look.space.xxl}
      onPointerDown={(event) => {
        if ((event.button ?? mouseButton.left) === mouseButton.right) {
          launchDefaultAgent(theme);
          close();
        }
      }}
    >
      <PanelHeader
        icon="agents"
        iconTone={agents.alarming ? look.color.urgent : undefined}
        title={adding ? "Add an agent" : "Agents"}
        status={adding ? "Choose a subscription or harness" : agents.refreshing ? "Refreshing usage…" : phrase}
        statusKey={adding ? "add" : agents.refreshing ? "refresh" : phrase}
        trailing={
          <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
            {canEditInstructions() && !adding && (
              <ActionButton icon="fileDoc" onPress={() => { openAgentInstructions(); close(); }} />
            )}
            {!adding && (
              <ActionButton
                icon="reload"
                disabled={agents.refreshing}
                color={agents.refreshing ? look.color.accent : faint(look, 1.4)}
                onPress={() => refreshAgents(true)}
              />
            )}
            <ActionButton
              icon="terminalPrompt"
              onPress={() => {
                launchDefaultAgent(theme);
                close();
              }}
            />
            {canAddAgent() && (
              <ActionButton icon={adding ? "close" : "plus"} onPress={() => setAdding((was) => !was)} />
            )}
          </Box>
        }
      />

      {adding ? (
        <Box
          key="add-view"
          flexDirection="column"
          gap={look.space.md}
          initial={{ opacity: 0 }}
          transition={{ opacity: reveal }}
        >
          <SectionHeader title="Subscriptions & harnesses" />
          <TileGrid
            items={addTiles}
            cursor={cursor}
            onSelect={(item) => {
              addAgent(item.id, session);
              setAdding(false);
            }}
          />
        </Box>
      ) : (
        <Box
          key="main-view"
          flexDirection="column"
          gap={look.space.xxl}
          initial={{ opacity: 0 }}
          transition={{ opacity: reveal }}
        >
          {agents.lines.length > 0 ? (
            <PanelScroll maxHeight={maxScroll}>
              <Box flexDirection="column" gap={look.space.sm}>
                {agents.lines.map((line) => (
                  <AgentRow
                    key={line.key}
                    line={line}
                    defaultAgent={agents.defaultAgent}
                    makesOpen={makesKey === line.key}
                    cursor={cursor}
                    onLaunch={() => launchLine(line)}
                    onStar={() => setDefaultAgent(line)}
                    onToggleMakes={() => setMakesKey((was) => (was === line.key ? null : line.key))}
                    onMake={(kind) => launchLine(line, kind)}
                  />
                ))}
              </Box>
            </PanelScroll>
          ) : (
            <Note>No configured agents or local CLI harnesses found.</Note>
          )}

          {canMake() && (
            <>
              <Divider />
              <Box flexDirection="column" gap={look.space.md}>
                <SectionHeader title="Make something cool" />
                <TileGrid
                  items={starterTiles}
                  cursor={cursor}
                  onSelect={(item) => {
                    makeWithDefault(item.kind);
                    close();
                  }}
                />
              </Box>
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
