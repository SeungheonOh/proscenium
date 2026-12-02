import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename } from "node:path";
import { useEffect, useState } from "react";
import { Box, Rect, Spacer, Text } from "proscenium";
import {
  Button,
  Divider,
  FocusScope,
  Icon,
  Pressable,
  Row,
  ScrollView,
  Surface,
  TextField,
  useTheme,
} from "proscenium/ui";
import type { Rectangle } from "proscenium";
import { listDirectories } from "../herdr/files.js";
import { icons } from "./icons.js";
import { getShellPalette, SmallIconButton, type ThemePresetId } from "./components.js";
import { compactPath } from "./runtime.js";
import { expandWorkspacePath } from "./workspace.js";

export interface AddWorkspaceModalProps {
  open: boolean;
  bounds: Rectangle;
  compact: boolean;
  isDark: boolean;
  themePreset: ThemePresetId;
  initialPath: string;
  existingWorkspaces: readonly string[];
  onAdd: (path: string, createIfMissing: boolean) => Promise<void>;
  onBrowse: () => void;
  onClose: () => void;
}

type PathCheckState =
  | { status: "empty" }
  | { status: "exists"; absPath: string }
  | { status: "missing"; absPath: string }
  | { status: "file"; absPath: string };

export function AddWorkspaceModal({
  open,
  bounds,
  compact,
  isDark,
  themePreset,
  initialPath,
  existingWorkspaces,
  onAdd,
  onBrowse,
  onClose,
}: AddWorkspaceModalProps) {
  const theme = useTheme();
  const p = getShellPalette(themePreset);
  const home = homedir();
  const [draft, setDraft] = useState("");
  const [check, setCheck] = useState<PathCheckState>({ status: "empty" });
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = initialPath ? compactPath(initialPath) : "~/fun/";
    const parent = base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "~/";
    setDraft(parent || "~/");
    setSubmitting(false);
  }, [open, initialPath]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const abs = expandWorkspacePath(draft, home);
    if (!abs) {
      setCheck({ status: "empty" });
    } else {
      void stat(abs)
        .then((info) => {
          if (!alive) return;
          setCheck(info.isDirectory() ? { status: "exists", absPath: abs } : { status: "file", absPath: abs });
        })
        .catch(() => {
          if (!alive) return;
          setCheck({ status: "missing", absPath: abs });
        });
    }

    const queryPath = draft.trim();
    const timer = setTimeout(() => {
      void listDirectories(queryPath).then(({ directories }) => {
        if (!alive) return;
        const existingSet = new Set(existingWorkspaces.map((w) => expandWorkspacePath(w, home)));
        const tail = queryPath.includes("/") ? queryPath.slice(queryPath.lastIndexOf("/") + 1).toLowerCase() : queryPath.toLowerCase();
        const filtered = directories
          .filter((dir) => {
            const name = basename(dir).toLowerCase();
            if (name.startsWith(".") && !tail.startsWith(".")) return false;
            if (!tail || queryPath.endsWith("/")) return true;
            return name.includes(tail) || dir.toLowerCase().includes(tail);
          })
          .sort((a, b) => Number(existingSet.has(a)) - Number(existingSet.has(b)))
          .slice(0, 12);
        setSuggestions(filtered);
      });
    }, 60);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, draft, home, existingWorkspaces]);

  if (!open) return null;

  const shortScreen = compact || bounds.height < 480;
  const cardW = Math.min(540, Math.max(260, bounds.width - (shortScreen ? 16 : 24)));
  const cardX = Math.round((bounds.width - cardW) / 2);
  const cardY = shortScreen
    ? Math.max(8, Math.round(bounds.height * 0.04))
    : Math.max(18, Math.round(bounds.height * 0.12));
  const maxListH = Math.max(44, Math.min(200, bounds.height - cardY - 196));
  const listH = Math.min(maxListH, Math.max(44, suggestions.length * 34 + 8));

  const canSubmit = !submitting && (check.status === "exists" || check.status === "missing");
  const submitLabel =
    check.status === "missing"
      ? submitting
        ? "Creating…"
        : "Create & Add"
      : submitting
        ? "Adding…"
        : "Add Workspace";

  const submit = async (overridePath?: string) => {
    const raw = overridePath ?? draft;
    const abs = expandWorkspacePath(raw, home);
    if (!abs || submitting) return;
    if (!overridePath && check.status === "file") return;
    setSubmitting(true);
    try {
      await onAdd(abs, !overridePath && check.status === "missing");
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const statusText =
    check.status === "exists"
      ? `Existing folder · ${compactPath(check.absPath)}`
      : check.status === "missing"
        ? `New folder — will create ${compactPath(check.absPath)}`
        : check.status === "file"
          ? `Path points to a file, not a directory`
          : "Enter a directory path (e.g. ~/fun/my-app)";

  const statusColor =
    check.status === "exists"
      ? "#4cd995"
      : check.status === "missing"
        ? "#7aa2ff"
        : check.status === "file"
          ? "#ef4444"
          : p.muted;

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
            <Icon src={icons.plus} size={15} tint={theme.colors.accent} />
            <Text size={13.5} weight="bold" color={p.ink}>
              Add Workspace
            </Text>
            <Spacer />
            <Button
              label="Browse…"
              size="small"
              variant="plain"
              onPress={() => {
                onClose();
                onBrowse();
              }}
            />
            <SmallIconButton
              icon={icons.close}
              isDark={isDark}
              themePreset={themePreset}
              size={24}
              iconSize={11}
              onPress={onClose}
            />
          </Row>

          <TextField
            value={draft}
            onChangeText={setDraft}
            onSubmit={() => void submit()}
            placeholder="~/fun/my-project"
            width="100%"
            autoFocus
          />

          <Text size={11} color={statusColor} maxLines={1}>
            {statusText}
          </Text>

          {suggestions.length > 0 && (
            <>
              <Divider />
              <ScrollView width="100%" height={listH} gap={2} padding={2}>
                {suggestions.map((dir) => (
                  <Pressable
                    key={dir}
                    onPress={() => void submit(dir)}
                    style={({ hovered, pressed }) => ({
                      width: "100%",
                      height: 32,
                      paddingX: 8,
                      gap: 8,
                      radius: 6,
                      flexDirection: "row",
                      alignItems: "center",
                      fill: pressed ? p.selected : hovered ? p.hover : undefined,
                    })}
                  >
                    <Icon src={icons.code} size={13} tint={p.muted} />
                    <Text size={12} weight={600} color={p.ink} maxLines={1} flexShrink={0}>
                      {basename(dir) || dir}
                    </Text>
                    <Text size={11} color={p.muted} maxLines={1} flexGrow={1} flexShrink={1}>
                      {compactPath(dir)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )}

          <Row width="100%" gap={8} alignItems="center">
            {!compact && (
              <Text size={10.5} color={p.faint}>
                Saved workspaces persist across switches & restarts
              </Text>
            )}
            <Spacer />
            <Button label="Cancel" size="small" variant="plain" onPress={onClose} />
            <Button
              label={submitLabel}
              size="small"
              variant="filled"
              disabled={!canSubmit}
              onPress={() => void submit()}
            />
          </Row>
        </Surface>
      </Box>
    </FocusScope>
  );
}
