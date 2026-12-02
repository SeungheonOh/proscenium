import { useEffect, useState } from "react";
import { Box, Rect, Spacer, Text } from "proscenium";
import {
  Button,
  Checkbox,
  Divider,
  FocusScope,
  Icon,
  Label,
  Row,
  ScrollView,
  Surface,
  TextField,
  useTheme,
} from "proscenium/ui";
import type { Rectangle } from "proscenium";
import type { Session } from "../herdr/client.js";
import { icons } from "./icons.js";
import { getShellPalette, SmallIconButton, type ThemePresetId } from "./components.js";

export interface BroadcastTarget {
  id: string;
  label: string;
  detail: string;
  icon: string;
  accent: string;
  kind: "agent" | "herdr";
  sessionId?: string;
  herdrSession?: Session;
  herdrPaneId?: string;
}

export interface BroadcastModalProps {
  open: boolean;
  bounds: Rectangle;
  compact: boolean;
  isDark: boolean;
  themePreset: ThemePresetId;
  targets: readonly BroadcastTarget[];
  onSend: (selected: readonly BroadcastTarget[], message: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Multi-agent broadcast composer modal: pick target agent consoles / Herdr panes
 * and send one prompt simultaneously.
 */
export function BroadcastModal({
  open,
  bounds,
  compact,
  isDark,
  themePreset,
  targets,
  onSend,
  onClose,
}: BroadcastModalProps) {
  const theme = useTheme();
  const p = getShellPalette(themePreset);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (open) {
      const next: Record<string, boolean> = {};
      for (const t of targets) next[t.id] = true;
      setSelectedIds(next);
      setMessage("");
      setSending(false);
    }
  }, [open]);

  if (!open) return null;

  const chosenTargets = targets.filter((t) => selectedIds[t.id]);
  const shortScreen = compact || bounds.height < 480;
  const cardW = Math.min(540, Math.max(260, bounds.width - (shortScreen ? 16 : 24)));
  const cardX = Math.round((bounds.width - cardW) / 2);
  const cardY = shortScreen
    ? Math.max(8, Math.round(bounds.height * 0.04))
    : Math.max(18, Math.round(bounds.height * 0.12));
  const maxListH = Math.max(56, Math.min(180, bounds.height - cardY - 220));
  const listH = Math.min(maxListH, Math.max(56, targets.length * 36 + 10));

  const submit = async () => {
    const trimmed = message.trim();
    if (!trimmed || chosenTargets.length === 0 || sending) return;
    setSending(true);
    try {
      await onSend(chosenTargets, trimmed);
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <FocusScope trap autoFocus restoreFocus onEscape={onClose}>
      <Box x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} position="absolute">
        <Rect
          position="absolute"
          x={0}
          y={0}
          width="100%"
          height="100%"
          fill={theme.colors.scrim}
          onPointerDown={onClose}
        />
        <Surface
          variant="glass"
          position="absolute"
          x={cardX}
          y={cardY}
          width={cardW}
          padding={14}
          gap={10}
          flexDirection="column"
          radius={theme.radii.lg}
          clip
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Row width="100%" gap={8} alignItems="center">
            <Icon src={icons.command} size={15} tint={theme.colors.accent} />
            <Text size={13.5} weight="bold" color={p.ink}>
              Broadcast Prompt
            </Text>
            <Spacer />
            {targets.length > 0 && (
              <>
                <Button
                  label="All"
                  size="small"
                  variant="plain"
                  onPress={() => {
                    const next: Record<string, boolean> = {};
                    for (const t of targets) next[t.id] = true;
                    setSelectedIds(next);
                  }}
                />
                <Button
                  label="Clear"
                  size="small"
                  variant="plain"
                  onPress={() => setSelectedIds({})}
                />
              </>
            )}
            <SmallIconButton
              icon={icons.close}
              isDark={isDark}
              themePreset={themePreset}
              size={24}
              iconSize={11}
              onPress={onClose}
            />
          </Row>

          <Divider style={{ marginY: 0 }} />

          {targets.length === 0 ? (
            <Box paddingY={18} alignItems="center">
              <Label tone="muted">No active agent sessions or Herdr panes open</Label>
            </Box>
          ) : (
            <ScrollView
              width="100%"
              height={listH}
              contentStyle={{ flexDirection: "column", gap: 4, paddingY: 2 }}
            >
              {targets.map((t) => {
                const checked = Boolean(selectedIds[t.id]);
                return (
                  <Row
                    key={t.id}
                    width="100%"
                    height={32}
                    paddingX={8}
                    gap={8}
                    radius={6}
                    alignItems="center"
                    fill={checked ? theme.colors.accentSoft : p.hover}
                  >
                    <Checkbox
                      value={checked}
                      onValueChange={(val) =>
                        setSelectedIds((prev) => ({ ...prev, [t.id]: val }))
                      }
                    />
                    <Icon src={t.icon} size={13} tint={t.accent} />
                    <Text size={12} weight={600} color={p.ink} maxLines={1} flexShrink={0}>
                      {t.label}
                    </Text>
                    <Text size={11} color={p.muted} maxLines={1} flexGrow={1} flexShrink={1}>
                      {t.detail}
                    </Text>
                  </Row>
                );
              })}
            </ScrollView>
          )}

          <TextField
            value={message}
            onChangeText={setMessage}
            placeholder={
              compact
                ? "Broadcast prompt…"
                : "Type prompt to send to all selected agents…"
            }
            multiline
            maxLines={4}
            autoFocus
            width="100%"
          />

          <Row width="100%" gap={8} alignItems="center">
            <Label variant="caption" tone="muted">
              {`Sending to ${chosenTargets.length} ${chosenTargets.length === 1 ? "target" : "targets"}`}
            </Label>
            <Spacer />
            <Button label="Cancel" size="small" variant="secondary" onPress={onClose} />
            <Button
              icon={icons.check}
              label={sending ? "Sending…" : "Send Broadcast"}
              size="small"
              variant="filled"
              disabled={sending || !message.trim() || chosenTargets.length === 0}
              onPress={() => void submit()}
            />
          </Row>
        </Surface>
      </Box>
    </FocusScope>
  );
}
