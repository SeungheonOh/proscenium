/**
 * Voice Assistant overlay:
 * - Full-screen `interactive={false}` warm edge glow & ring ripple (`voiceAuraShader`)
 * - Floating bottom-center continuous line loop (`voiceOrbShader`)
 * - Native Omarchy frosted spoken-caption card, compact floating toolbar, and
 *   inline Gemini API key prompt (keyboard grabbed only while key card is visible)
 */

import { spawn } from "node:child_process";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  copyData,
  instant,
  Rect,
  scale,
  Screen,
  Text,
  translate,
  tween,
  useKeyboardGrab,
  useOutputs,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { Pressable } from "proscenium/ui";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas } from "./Canvas.js";
import { useWorkspaces } from "./Desk.js";
import { PanelScroll } from "./popups/parts.js";
import { useSession } from "./session.js";
import { alpha, mouseButton, useLook, type Look } from "./style.js";
import {
  cancelVoiceWorker,
  closeVoice,
  cycleVoiceName,
  dismissVoiceWorker,
  loadGeminiApiKey,
  openVoiceKeyEditor,
  recordVoiceAction,
  retryVoiceConnection,
  saveGeminiApiKey,
  sendVoiceSnapshot,
  startVoiceDemo,
  toggleVisionLive,
  toggleVoiceMute,
  useVoice,
  type VoicePhase,
  type VoiceState,
  type WorkerSnapshot,
} from "./system/voice.js";
import { registerVoiceDesk, voiceDeskOutputSync } from "./system/voiceTools.js";
import { Button, Card, cardBorderWidth, cardInnerSize, controlPaint, Divider, Icon, IconButton, innerRadius, Label } from "./ui.js";
import { voiceAuraShader, voiceOrbShader, voicePalette } from "./voice/shaders.js";

type StateVec = readonly [number, number, number, number]; // [listening, thinking, speaking, acting]

const openEase: [number, number, number, number] = [0.22, 1, 0.36, 1];
const closeEase: [number, number, number, number] = [0.4, 0, 1, 1];

function stateWeights(phase: VoicePhase): StateVec {
  switch (phase) {
    case "listening":
    case "demo":
      return [1, 0, 0, 0];
    case "thinking":
    case "connecting":
      return [0.15, 1, 0, 0];
    case "speaking":
      return [0, 0, 1, 0];
    case "acting":
      return [0, 0.2, 0.1, 1];
    default:
      return [0.35, 0, 0, 0];
  }
}

function statusLabel(voice: VoiceState): string {
  if (voice.muted && voice.open) return "Muted";
  if (voice.worker?.running && voice.phase !== "error") return "Working";
  switch (voice.phase) {
    case "connecting":
      return "Connecting…";
    case "thinking":
      return "Thinking…";
    case "speaking":
      return voice.voiceName;
    case "acting":
      return "Acting";
    case "demo":
      return "Mic Visualizer";
    case "error":
      return "Connection Error";
    default:
      return "Listening";
  }
}

function statusColor(phase: VoicePhase, muted: boolean, working: boolean, look: Look): string {
  if (phase === "error") return look.color.red;
  if (muted) return look.color.dim;
  if (working || phase === "acting") return look.color.green;
  if (phase === "speaking") return look.color.magenta;
  if (phase === "thinking" || phase === "connecting") return look.color.cyan;
  return look.color.accent;
}

function readClipboardText(): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("wl-paste", ["--no-newline"], { stdio: ["ignore", "pipe", "ignore"], timeout: 2500 });
    const out: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => out.push(c));
    child.on("error", () => resolve(""));
    child.on("exit", () => resolve(Buffer.concat(out).toString("utf8").trim()));
  });
}

/** Keeps Proscenium/Omarchy live control context synchronized without blocking render. */
function VoiceDeskSync() {
  const session = useSession();
  const meta = useMeta();
  const workspaces = useWorkspaces();
  const canvas = useCanvas();
  const volume = voiceDeskOutputSync();
  const bridgeRef = useRef({ session, meta, workspaces, canvas, volume });
  bridgeRef.current = { session, meta, workspaces, canvas, volume };

  useEffect(() => {
    registerVoiceDesk({
      get session() {
        return bridgeRef.current.session;
      },
      get meta() {
        return bridgeRef.current.meta;
      },
      get workspaces() {
        return bridgeRef.current.workspaces;
      },
      get canvas() {
        return bridgeRef.current.canvas;
      },
      get volumePercent() {
        const v = bridgeRef.current.volume;
        return v ? Math.round(v.volume * 100) : null;
      },
      get volumeMuted() {
        return bridgeRef.current.volume?.muted ?? false;
      },
      onAction: (label, point) => recordVoiceAction(label, point),
      onCloseAssistant: () => closeVoice(),
    });
    return () => registerVoiceDesk(null);
  }, []);

  return null;
}

/** Pre-compiles voice shaders cleanly at 0 presence while closed. */
function VoiceWarm({ output }: { output: string }) {
  const look = useLook();
  const pal = useMemo(() => voicePalette(look), [look]);
  return (
    <Screen output={output}>
      <Rect
        x={0}
        y={0}
        width={1}
        height={1}
        interactive={false}
        shaders={[
          {
            id: "voiceAuraWarm",
            shader: voiceAuraShader,
            uniforms: {
              presence: 0,
              level: 0,
              bands: [0, 0, 0, 0],
              state: [0, 0, 0, 0],
              muted: 0,
              primary: pal.primary,
              secondary: pal.secondary,
              tertiary: pal.tertiary,
              actionPos: [0, 0],
              actionWave: 0,
            },
          },
          {
            id: "voiceOrbWarm",
            shader: voiceOrbShader,
            uniforms: {
              presence: 0,
              level: 0,
              bands: [0, 0, 0, 0],
              state: [0, 0, 0, 0],
              muted: 0,
              hover: 0,
              ...pal,
            },
          },
        ]}
      />
    </Screen>
  );
}

/** Inline Gemini API key setup card (exclusively grabs keyboard only while visible). */
function ApiKeyCard({
  width,
  hasKey,
  onCloseCard,
}: {
  width: number;
  hasKey: boolean;
  onCloseCard: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const typed = useRef("");
  const [count, setCount] = useState(0);
  const [err, setErr] = useState("");

  const syncCount = () => {
    setCount(typed.current.length);
    if (err) setErr("");
  };

  const pasteFromClipboard = () => {
    void readClipboardText().then((clip) => {
      if (!clip) {
        setErr("Clipboard is empty.");
        return;
      }
      typed.current = (typed.current + clip.replace(/\s+/g, "")).slice(0, 256);
      syncCount();
    });
  };

  const submit = () => {
    const clean = typed.current.trim();
    if (!clean) {
      setErr("Paste your GEMINI_API_KEY or run Mic Demo.");
      return;
    }
    typed.current = "";
    saveGeminiApiKey(clean);
  };

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    const mods = event.modifiers;
    const ctrl = mods.includes("control");
    const superHeld = mods.includes("logo");

    if (event.key === "Escape" && !event.repeat) {
      onCloseCard();
      return;
    }
    if ((event.key === "Return" || event.key === "KP_Enter") && !event.repeat) {
      submit();
      return;
    }
    if ((ctrl || superHeld) && event.key.toLowerCase() === "v" && !event.repeat) {
      pasteFromClipboard();
      return;
    }
    if (ctrl && event.key.toLowerCase() === "u" && !event.repeat) {
      typed.current = "";
      syncCount();
      return;
    }
    if (event.key === "BackSpace" || event.key === "Delete") {
      typed.current = ctrl ? "" : typed.current.slice(0, -1);
      syncCount();
      return;
    }
    if (event.repeat || ctrl || superHeld || mods.includes("alt")) return;
    if (event.text && event.text >= "!" && event.text !== "\u007f") {
      typed.current = (typed.current + event.text).slice(0, 256);
      syncCount();
    }
  });

  const cardWidth = Math.min(look.px(408), width - look.px(48));
  const pad = look.size.panelPad;
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const pasteWidth = look.px(66);
  const inputWidth = Math.max(120, innerWidth - pasteWidth - look.space.md);

  return (
    <Card
      variant="menu"
      width={cardWidth}
      padding={pad + cardBorderWidth("menu")}
      marginBottom={look.space.md}
      initial={look.reduced ? undefined : { opacity: 0, transform: [translate(0, look.px(10)), scale(0.96)] }}
      exit={look.reduced ? undefined : { opacity: 0, transform: [translate(0, look.px(6)), scale(0.97)], transition: look.motion.popupOut }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.lg}>
        <Box
          width={look.px(34)}
          height={look.px(34)}
          flexShrink={0}
          alignItems="center"
          justifyContent="center"
          radius={innerRadius(look)}
          fill={alpha(color.accent, 0.14)}
          border={{ width: 1, color: alpha(color.accent, 0.38) }}
          transition={{ fill: look.motion.theme, border: look.motion.theme }}
        >
          <Icon icon="microphone" size={15} color={color.accent} />
        </Box>
        <Box width={Math.max(80, innerWidth - look.px(34) - look.space.lg)} flexDirection="column" gap={look.px(2)}>
          <Label role="title" tone="bright" weight={600}>
            Gemini Voice
          </Label>
          <Label role="caption" tone="dim" maxLines={2}>
            Paste GEMINI_API_KEY (~/.config/proscenium/gemini-key)
          </Label>
        </Box>
      </Box>

      <Box width={innerWidth} marginTop={look.space.lg} flexDirection="row" alignItems="center" gap={look.space.md}>
        <Box
          width={inputWidth}
          height={look.px(36)}
          paddingX={look.space.md}
          flexDirection="row"
          alignItems="center"
          radius={innerRadius(look)}
          fill={color.fill}
          border={{ width: 1, color: err ? color.red : color.accent }}
          transition={{ fill: look.motion.theme, border: look.motion.control }}
          clip
        >
          {count === 0 ? (
            <Label role="body" color={color.quiet}>
              AIza… (Ctrl+V to paste)
            </Label>
          ) : (
            <Box flexDirection="row" alignItems="center">
              <Label role="body" tone="bright">
                {"•".repeat(Math.min(count, 24))}
                {count > 24 ? ` (${count})` : ""}
              </Label>
              <Rect width={2} height={look.px(16)} marginLeft={look.px(3)} fill={color.accent} />
            </Box>
          )}
        </Box>
        <Button label="Paste" width={pasteWidth} onPress={pasteFromClipboard} />
      </Box>

      {err !== "" && (
        <Label role="caption" tone="red" marginTop={look.space.xs}>
          {err}
        </Label>
      )}

      <Box width={innerWidth} marginTop={look.space.lg} flexDirection="row" alignItems="center" gap={look.space.sm}>
        <Button label="Demo" icon="microphone" onPress={startVoiceDemo} />
        <Box flexGrow={1} />
        <Button label={hasKey ? "Back" : "Close"} onPress={onCloseCard} />
        <Button label="Connect" primary onPress={submit} />
      </Box>
    </Card>
  );
}

/** Native Omarchy frosted caption & action card rendered above the voice loop when active content exists. */
function SpokenHud({
  voice,
  width,
  accentDot,
  actionBadge,
}: {
  voice: VoiceState;
  width: number;
  accentDot: string;
  actionBadge: string | null;
}) {
  const look = useLook();
  const { color } = look;
  const pad = look.px(12);
  const borderWidth = cardBorderWidth("popup");
  const textWidth = cardInnerSize(look, "popup", width, 0, pad).width;
  const statusText = statusLabel(voice);
  const showHeader =
    voice.error !== null ||
    Boolean(voice.worker?.running) ||
    actionBadge !== null ||
    voice.phase === "connecting" ||
    voice.phase === "thinking";

  return (
    <Card
      variant="popup"
      width={width}
      padding={borderWidth + pad}
      gap={look.space.sm}
      border={{ width: borderWidth, color: voice.error ? color.red : color.popupBorder }}
      initial={look.reduced ? undefined : { opacity: 0, transform: [translate(0, look.px(10)), scale(0.96)] }}
      exit={look.reduced ? undefined : { opacity: 0, transform: [translate(0, look.px(6)), scale(0.97)], transition: look.motion.popupOut }}
      transition={{
        default: look.motion.resize,
        opacity: look.motion.popupIn,
        transform: look.motion.popupIn,
        border: look.motion.control,
        fill: look.motion.theme,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {showHeader && (
        <Box width={textWidth} flexDirection="row" alignItems="center" gap={look.space.sm}>
          <Rect
            width={look.px(6)}
            height={look.px(6)}
            radius={999}
            fill={accentDot}
            flexShrink={0}
            transition={{ fill: look.motion.control }}
          />
          <Box
            key={statusText}
            initial={look.reduced ? undefined : { opacity: 0 }}
            exit={look.reduced ? undefined : { opacity: 0, transition: look.motion.contentOut }}
            transition={{ opacity: look.motion.contentFade }}
          >
            <Label role="caption" tone={voice.error ? "red" : "bright"} weight={600}>
              {statusText}
            </Label>
          </Box>
          <Box flexGrow={1} />
          {actionBadge && voice.phase !== "error" && (
            <Box
              key={actionBadge}
              paddingX={look.space.md}
              paddingY={look.px(2)}
              radius={innerRadius(look)}
              fill={alpha(accentDot, 0.14)}
              border={{ width: 1, color: alpha(accentDot, 0.34) }}
              flexDirection="row"
              alignItems="center"
              gap={look.px(4)}
              initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.95) }}
              exit={look.reduced ? undefined : { opacity: 0, transition: look.motion.contentOut }}
              transition={{ default: look.motion.control, opacity: look.motion.contentFade }}
            >
              <Icon icon="bolt" size={11} color={accentDot} />
              <Label role="caption" color={accentDot} weight={600}>
                {actionBadge}
              </Label>
            </Box>
          )}
          {voice.worker?.running && voice.phase !== "error" && (
            <IconButton icon="close" variant="ghost" size="sm" danger onPress={cancelVoiceWorker} />
          )}
          {voice.phase === "error" && (
            <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
              <Button label="Key" onPress={() => openVoiceKeyEditor(true)} />
              <Button label="Retry" onPress={retryVoiceConnection} />
            </Box>
          )}
        </Box>
      )}

      {voice.error ? (
        <Label role="caption" tone="red" maxLines={2} width={textWidth}>
          {voice.error}
        </Label>
      ) : (
        <>
          {voice.userTranscript !== "" && (
            <Box width={textWidth} flexDirection="row" alignItems="stretch" gap={look.space.sm}>
              <Rect width={2} radius={1} fill={alpha(color.accent, 0.45)} flexShrink={0} transition={{ fill: look.motion.theme }} />
              <Label role="small" tone="dim" maxLines={2} width={Math.max(80, textWidth - look.space.sm - 2)}>
                {voice.userTranscript}
              </Label>
            </Box>
          )}
          {voice.assistantTranscript !== "" && (
            <Label role="body" tone="bright" weight={500} maxLines={3} width={textWidth}>
              {voice.assistantTranscript}
            </Label>
          )}
        </>
      )}
    </Card>
  );
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Native Omarchy bottom-right live output & progress viewer showing the autonomous
 * background worker's model, goal, live step timeline with command outputs, elapsed
 * time, copy action, expand/collapse controls, and full scrollable final response.
 */
function AgentActivityCard({
  worker,
  outputWidth,
  outputHeight,
}: {
  worker: WorkerSnapshot;
  outputWidth: number;
  outputHeight: number;
}) {
  const look = useLook();
  const { color } = look;
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setNow(Date.now());
    if (!worker.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [worker.id, worker.running]);

  useEffect(() => {
    setCopied(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [worker.id]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const margin = look.size.edgeMargin;
  const targetWidth = expanded ? look.px(540) : look.px(368);
  const minWidth = expanded ? look.px(320) : look.px(260);
  const cardWidth = Math.min(targetWidth, Math.max(minWidth, outputWidth - 2 * margin));
  const pad = look.px(12);
  const borderWidth = cardBorderWidth("popup");
  const innerWidth = cardInnerSize(look, "popup", cardWidth, 0, pad).width;
  const scrollMaxHeight = expanded
    ? Math.min(look.px(500), Math.max(look.px(260), Math.round(outputHeight * 0.7)))
    : Math.min(look.px(300), Math.max(look.px(160), Math.round(outputHeight * 0.42)));

  const statusTone =
    worker.status === "error"
      ? color.red
      : worker.running
        ? color.green
        : worker.status === "done"
          ? color.accent
          : color.dim;
  const borderColor = worker.status === "error" ? color.red : worker.running ? color.green : color.popupBorder;
  const statusWord =
    worker.running
      ? "Working"
      : worker.status === "done"
        ? "Done"
        : worker.status === "error"
          ? "Failed"
          : "Cancelled";

  const elapsed = formatElapsed((worker.finishedAt ?? now) - worker.startedAt);
  const hasOutput = worker.output !== "" || worker.error !== null;
  const outputBody = worker.error ?? worker.output;

  const copyOutput = () => {
    const text = [worker.error, worker.output].filter(Boolean).join("\n\n").trim();
    if (!text) return;
    void copyData("text/plain;charset=utf-8", new TextEncoder().encode(text));
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1600);
  };

  return (
    <Box
      position="absolute"
      x={0}
      y={0}
      width={outputWidth}
      height={outputHeight}
      interactive={false}
      alignItems="flex-end"
      justifyContent="flex-end"
      paddingRight={margin}
      paddingBottom={margin}
    >
      <Card
        variant="popup"
        width={cardWidth}
        padding={borderWidth + pad}
        gap={look.space.xs}
        border={{ width: borderWidth, color: borderColor }}
        initial={look.reduced ? undefined : { opacity: 0, transform: [translate(look.px(14), 0), scale(0.97)] }}
        exit={look.reduced ? undefined : { opacity: 0, transform: [translate(look.px(10), 0), scale(0.98)], transition: look.motion.popupOut }}
        transition={{
          default: look.motion.resize,
          opacity: look.motion.popupIn,
          transform: look.motion.popupIn,
          border: look.motion.control,
          fill: look.motion.theme,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        {/* Header: status dot + Agent title + status + timer + copy/expand/collapse/close */}
        <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.xs}>
          <Rect
            width={look.px(7)}
            height={look.px(7)}
            radius={999}
            fill={statusTone}
            flexShrink={0}
            transition={{ fill: look.motion.control }}
          />
          <Label role="caption" tone="bright" weight={700}>
            Agent
          </Label>
          <Label role="caption" color={statusTone} weight={600}>
            {statusWord}
          </Label>
          <Box flexGrow={1} />
          <Label role="caption" tone="dim" marginRight={look.px(2)}>
            {elapsed}
          </Label>
          {hasOutput && (
            <IconButton
              icon={copied ? "check" : "copy"}
              variant="ghost"
              size="sm"
              tone={copied ? "accent" : "text"}
              onPress={copyOutput}
            />
          )}
          <IconButton
            icon="window"
            variant="ghost"
            size="sm"
            active={expanded}
            onPress={() => {
              setCollapsed(false);
              setExpanded((v) => !v);
            }}
          />
          <IconButton
            icon={collapsed ? "chevronUp" : "chevronDown"}
            variant="ghost"
            size="sm"
            onPress={() => setCollapsed((v) => !v)}
          />
          <IconButton
            icon="close"
            variant="ghost"
            size="sm"
            danger
            onPress={() => (worker.running ? cancelVoiceWorker() : dismissVoiceWorker())}
          />
        </Box>

        {!collapsed && (
          <>
            {worker.model !== "" && (
              <Label role="caption" tone="faint" width={innerWidth} maxLines={1}>
                {worker.model}
              </Label>
            )}

            {expanded ? (
              <Text font={look.font} size={look.type.small} weight={500} color={color.bright} width={innerWidth}>
                {worker.goal}
              </Text>
            ) : (
              <Label role="small" tone="bright" weight={500} maxLines={2} width={innerWidth}>
                {worker.goal}
              </Label>
            )}

            {(hasOutput || worker.steps.length > 0 || (worker.running && worker.reasoning !== "")) && (
              <PanelScroll maxHeight={scrollMaxHeight}>
                <Box width={innerWidth} flexDirection="column" gap={look.space.xs}>
                  {hasOutput && (
                    <Box
                      width={innerWidth}
                      padding={look.px(9)}
                      radius={innerRadius(look)}
                      fill={alpha(worker.error ? color.red : color.text, worker.error ? 0.1 : 0.05)}
                      border={{
                        width: 1,
                        color: alpha(worker.error ? color.red : color.accent, worker.error ? 0.35 : 0.16),
                      }}
                      flexDirection="column"
                      gap={look.px(4)}
                    >
                      <Box width={innerWidth - look.px(18)} flexDirection="row" alignItems="center">
                        <Label role="caption" tone={worker.error ? "red" : "accent"} weight={600}>
                          {worker.error ? "Error" : "Output"}
                        </Label>
                        <Box flexGrow={1} />
                        {worker.running && (
                          <Label role="caption" tone="faint">
                            Live
                          </Label>
                        )}
                      </Box>
                      <Text
                        font={look.font}
                        size={look.type.small}
                        color={worker.error ? color.red : color.bright}
                        width={Math.max(80, innerWidth - look.px(18))}
                      >
                        {outputBody}
                      </Text>
                      {worker.error && worker.output !== "" && worker.output !== worker.error && (
                        <Text
                          font={look.font}
                          size={look.type.small}
                          color={color.text}
                          width={Math.max(80, innerWidth - look.px(18))}
                        >
                          {worker.output}
                        </Text>
                      )}
                    </Box>
                  )}

                  {worker.steps.length > 0 && (
                    <>
                      <Divider margin={look.px(3)} />
                      <Label role="caption" tone="faint" width={innerWidth}>
                        {`Activity (${worker.steps.length})`}
                      </Label>
                      <Box width={innerWidth} flexDirection="column" gap={look.px(5)}>
                        {worker.steps.map((step) => {
                          const icon = step.state === "done" ? "check" : step.state === "error" ? "alert" : "bolt";
                          const iconColor =
                            step.state === "done" ? color.green : step.state === "error" ? color.red : color.accent;
                          const bodyWidth = Math.max(80, innerWidth - look.px(15) - look.space.sm);
                          return (
                            <Box
                              key={step.id}
                              width={innerWidth}
                              flexDirection="row"
                              alignItems="flex-start"
                              gap={look.space.sm}
                            >
                              <Box paddingTop={look.px(2)} flexShrink={0}>
                                <Icon icon={icon} size={11} color={iconColor} />
                              </Box>
                              <Box width={bodyWidth} flexDirection="column" gap={look.px(2)}>
                                <Label
                                  role="caption"
                                  tone={step.state === "active" ? "bright" : "dim"}
                                  weight={step.state === "active" ? 600 : 400}
                                  maxLines={1}
                                  width={bodyWidth}
                                >
                                  {step.label}
                                </Label>
                                {step.detail !== "" && (
                                  <Label role="caption" tone="faint" maxLines={1} width={bodyWidth}>
                                    {step.detail}
                                  </Label>
                                )}
                                {step.output !== undefined && step.output !== "" && (
                                  <Box
                                    width={bodyWidth}
                                    paddingX={look.px(6)}
                                    paddingY={look.px(3)}
                                    radius={look.px(4)}
                                    fill={alpha(color.text, 0.035)}
                                  >
                                    <Label
                                      role="caption"
                                      tone="faint"
                                      maxLines={expanded ? 6 : 2}
                                      width={Math.max(60, bodyWidth - look.px(12))}
                                    >
                                      {step.output}
                                    </Label>
                                  </Box>
                                )}
                              </Box>
                            </Box>
                          );
                        })}
                      </Box>
                    </>
                  )}

                  {worker.running && worker.steps.length === 0 && worker.output === "" && worker.reasoning !== "" && (
                    <Box
                      width={innerWidth}
                      paddingX={look.px(6)}
                      paddingY={look.px(4)}
                      radius={look.px(4)}
                      fill={alpha(color.text, 0.03)}
                    >
                      <Label role="caption" tone="faint" maxLines={3} width={Math.max(80, innerWidth - look.px(12))}>
                        {worker.reasoning}
                      </Label>
                    </Box>
                  )}
                </Box>
              </PanelScroll>
            )}
          </>
        )}
      </Card>
    </Box>
  );
}

/** Floating Omarchy toolbar beneath the voice loop (matches Capture / Paper / Grouping toolbars). */
function ControlBar({ voice }: { voice: VoiceState }) {
  const look = useLook();
  const { color, space, size } = look;
  const mutedColor = voice.muted ? color.red : color.accent;
  const pad = Math.max(look.px(4), size.toolbarPad - look.px(2)) + cardBorderWidth("menu");
  return (
    <Card
      variant="menu"
      flexDirection="row"
      alignItems="center"
      padding={pad}
      gap={size.toolbarGap}
      transition={{ default: look.motion.control, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <IconButton
        icon={voice.muted ? "microphoneOff" : "microphone"}
        variant="ghost"
        size="sm"
        color={mutedColor}
        active={voice.muted}
        danger={voice.muted}
        onPress={toggleVoiceMute}
      />
      <Box position="relative">
        <IconButton
          icon="eye"
          variant="ghost"
          size="sm"
          active={voice.visionLive}
          tone={voice.visionLive ? "accent" : "text"}
          onPress={() => void sendVoiceSnapshot()}
        />
        {voice.visionLive && (
          <Rect
            position="absolute"
            x={look.px(16)}
            y={look.px(3)}
            width={look.px(4)}
            height={look.px(4)}
            radius={999}
            fill={color.accent}
            interactive={false}
          />
        )}
      </Box>
      <Pressable
        onPress={cycleVoiceName}
        focusable={false}
        style={({ hovered, pressed }) => {
          const p = controlPaint(look, { hovered, pressed, ghost: true });
          return {
            height: look.px(23),
            paddingX: space.md,
            alignItems: "center",
            justifyContent: "center",
            radius: innerRadius(look),
            fill: p.fill,
            border: { width: 1, color: p.border },
            transform: scale(p.scale),
            cursor: "pointer",
            transition: { default: look.motion.control },
          };
        }}
      >
        <Box
          key={voice.voiceName}
          initial={look.reduced ? undefined : { opacity: 0 }}
          exit={look.reduced ? undefined : { opacity: 0, transition: look.motion.contentOut }}
          transition={{ opacity: look.motion.contentFade }}
        >
          <Label role="caption" tone="text" weight={500}>
            {voice.voiceName}
          </Label>
        </Box>
      </Pressable>
      <IconButton
        icon="key"
        variant="ghost"
        size="sm"
        active={voice.editingKey}
        tone={voice.editingKey ? "accent" : "text"}
        onPress={() => openVoiceKeyEditor(!voice.editingKey)}
      />
      <IconButton icon="close" variant="ghost" size="sm" danger onPress={closeVoice} />
    </Card>
  );
}

/** Mounted inside <Guarded> / <Desk> to provide live desktop control and smooth voice UI. */
export function Voice() {
  const voice = useVoice();
  const { output } = useSession();
  const outputs = useOutputs();
  const look = useLook();
  const pal = useMemo(() => voicePalette(look), [look]);

  const [mounted, setMounted] = useState(voice.open);
  const [revealed, setRevealed] = useState(voice.open);
  const [hoveredOrb, setHoveredOrb] = useState(false);
  const [actionWave, setActionWave] = useState(0);
  const [staleActionExpired, setStaleActionExpired] = useState(false);
  const lastRipple = useRef(0);

  // Two-phase open/close so aura, loop, caption card, and control bar glide in & out smoothly.
  useEffect(() => {
    if (voice.open) {
      setMounted(true);
      if (look.reduced) {
        setRevealed(true);
        return;
      }
      const id = setTimeout(() => setRevealed(true), 16);
      return () => clearTimeout(id);
    }
    setRevealed(false);
    if (look.reduced) {
      setMounted(false);
      return;
    }
    const id = setTimeout(() => setMounted(false), 320);
    return () => clearTimeout(id);
  }, [voice.open, look.reduced]);

  // Auto-clear recent tool badge ~5s after acting completes so stale chips glide away.
  const latestActionId = voice.recentActions[0]?.id ?? 0;
  useEffect(() => {
    setStaleActionExpired(false);
    if (!latestActionId || voice.phase === "acting") return;
    const timer = setTimeout(() => setStaleActionExpired(true), 5000);
    return () => clearTimeout(timer);
  }, [latestActionId, voice.phase]);

  // Trigger a clean 0 -> 1 GPU ripple whenever Gemini acts on screen coordinates.
  useEffect(() => {
    const serial = voice.actionRipple?.serial ?? 0;
    if (serial === 0 || serial === lastRipple.current) return;
    lastRipple.current = serial;
    setActionWave(0);
    const kick = setTimeout(() => setActionWave(1), 16);
    const settle = setTimeout(() => setActionWave(0), 680);
    return () => {
      clearTimeout(kick);
      clearTimeout(settle);
    };
  }, [voice.actionRipple?.serial]);

  const presence = revealed ? 1 : 0;
  const sWeights = stateWeights(voice.phase);
  const workerRunning = Boolean(voice.worker?.running);
  const auraState: StateVec = [sWeights[0], sWeights[1], sWeights[2], Math.max(sWeights[3], workerRunning ? 1 : 0)];
  const mutedFlag = voice.muted ? 1 : 0;
  const actionPos: readonly [number, number] = voice.actionRipple
    ? [voice.actionRipple.x, voice.actionRipple.y]
    : [output.width / 2, output.height - look.px(100)];

  const orbSize = look.px(148);
  const hudWidth = Math.min(look.px(440), Math.max(look.px(260), output.width - look.px(64)));
  const showKeyCard = voice.open && (voice.editingKey || voice.phase === "needs_key");
  const actionBadge = voice.activeTool ?? (!staleActionExpired ? (voice.recentActions[0]?.label ?? null) : null);
  const showHud =
    voice.open &&
    revealed &&
    !showKeyCard &&
    (voice.error !== null ||
      actionBadge !== null ||
      voice.userTranscript !== "" ||
      voice.assistantTranscript !== "" ||
      voice.phase === "connecting" ||
      voice.phase === "thinking");

  const accentDot = statusColor(voice.phase, voice.muted, workerRunning, look);

  const orbPointerDown = (event: StagePointerEvent) => {
    event.stopPropagation();
    const btn = event.button ?? mouseButton.left;
    if (btn === mouseButton.right) toggleVisionLive();
    else if (btn === mouseButton.middle) closeVoice();
    else if (voice.phase === "needs_key") startVoiceDemo();
    else toggleVoiceMute();
  };

  const quick = tween(0.06, "linear");
  const presenceMotion = look.reduced ? instant : revealed ? tween(0.36, openEase) : tween(0.24, closeEase);
  const uiFade = look.reduced ? instant : revealed ? tween(0.26, openEase) : tween(0.2, closeEase);

  const auraTransition = {
    default: look.motion.theme,
    presence: presenceMotion,
    level: quick,
    bands: quick,
    state: look.reduced ? instant : tween(0.45, "ease-out"),
    muted: tween(0.18, "ease-out"),
    actionPos: instant,
    actionWave: actionWave === 0 ? instant : tween(0.58, [0.16, 1, 0.3, 1]),
  };

  const orbTransition = {
    default: look.motion.theme,
    presence: presenceMotion,
    level: quick,
    bands: quick,
    state: look.reduced ? instant : tween(0.26, "ease-out"),
    muted: tween(0.18, "ease-out"),
    hover: tween(0.16, "ease-out"),
  };

  if (!mounted) {
    return (
      <>
        <VoiceDeskSync />
        <VoiceWarm output={output.name} />
      </>
    );
  }

  return (
    <>
      <VoiceDeskSync />
      {outputs.map((out) => (
        <Screen key={out.name} output={out.name}>
          {/* 1. Full-screen click-through perimeter warmth & ring ripple */}
          <Rect
            x={0}
            y={0}
            width={out.width}
            height={out.height}
            interactive={false}
            shaders={[
              {
                id: "voiceAura",
                shader: voiceAuraShader,
                time: mounted,
                uniforms: {
                  presence,
                  level: voice.level,
                  bands: voice.bands,
                  state: auraState,
                  muted: mutedFlag,
                  primary: pal.primary,
                  secondary: pal.secondary,
                  tertiary: pal.tertiary,
                  actionPos,
                  actionWave: out.name === output.name ? actionWave : 0,
                },
                transition: auraTransition,
              },
            ]}
          />

          {/* 2. Active-output floating voice loop, frosted caption card & toolbar */}
          {out.name === output.name && (
            <Box
              x={0}
              y={0}
              width={out.width}
              height={out.height}
              interactive={false}
              flexDirection="column"
              alignItems="center"
              justifyContent="flex-end"
              paddingBottom={look.px(18)}
            >
              {showKeyCard && (
                <ApiKeyCard
                  width={out.width}
                  hasKey={loadGeminiApiKey() !== null}
                  onCloseCard={() => {
                    if (voice.phase === "needs_key") closeVoice();
                    else openVoiceKeyEditor(false);
                  }}
                />
              )}

              {showHud && <SpokenHud voice={voice} width={hudWidth} accentDot={accentDot} actionBadge={actionBadge} />}

              <Box
                width={orbSize}
                height={orbSize}
                marginTop={look.px(-14)}
                marginBottom={look.px(-10)}
                alignItems="center"
                justifyContent="center"
                cursor="pointer"
                opacity={revealed ? 1 : 0}
                transform={revealed ? [translate(0, 0), scale(1)] : [translate(0, look.px(10)), scale(0.94)]}
                transition={{ opacity: uiFade, transform: uiFade }}
                onPointerEnter={() => setHoveredOrb(true)}
                onPointerLeave={() => setHoveredOrb(false)}
                onPointerDown={orbPointerDown}
                shaders={[
                  {
                    id: "voiceOrb",
                    shader: voiceOrbShader,
                    time: mounted,
                    uniforms: {
                      presence,
                      level: voice.level,
                      bands: voice.bands,
                      state: sWeights,
                      muted: mutedFlag,
                      hover: hoveredOrb ? 1 : 0,
                      ...pal,
                    },
                    transition: orbTransition,
                  },
                ]}
              />

              <Box
                opacity={revealed ? 1 : 0}
                transform={revealed ? [translate(0, 0), scale(1)] : [translate(0, look.px(8)), scale(0.96)]}
                transition={{ opacity: uiFade, transform: uiFade }}
              >
                <ControlBar voice={voice} />
              </Box>
            </Box>
          )}

          {/* 3. Bottom-right autonomous worker progress panel */}
          {out.name === output.name && voice.worker && revealed && (
            <AgentActivityCard worker={voice.worker} outputWidth={out.width} outputHeight={out.height} />
          )}
        </Screen>
      ))}
    </>
  );
}
