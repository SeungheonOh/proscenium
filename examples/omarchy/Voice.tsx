/**
 * Voice Assistant overlay:
 * - Full-screen `interactive={false}` warm edge glow & ring ripple (`voiceAuraShader`)
 * - Floating bottom-center continuous line loop (`voiceOrbShader`)
 * - Native Omarchy frosted spoken-caption card, compact floating toolbar, and
 *   inline Gemini API key prompt (keyboard grabbed only while key card is visible)
 */

import { spawn } from "node:child_process";
import { memo, useEffect, useMemo, useRef, useState } from "react";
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
  Web,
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
  clearVoiceUi,
  closeVoice,
  cycleVoiceName,
  dismissVoiceWorker,
  interruptVoiceSpeech,
  openVoiceKeyEditor,
  pushVoiceUi,
  recordVoiceAction,
  retryVoiceConnection,
  saveGeminiApiKey,
  startVoiceDemo,
  toggleVisionLive,
  toggleVoiceMute,
  useVoice,
  type VoicePhase,
  type VoiceState,
  type VoiceUiCard,
  type WorkerSnapshot,
} from "./system/voice.js";
import { registerVoiceDesk, voiceDeskOutputSync } from "./system/voiceTools.js";
import { Button, Card, cardBorderWidth, cardInnerSize, controlPaint, Divider, Icon, IconButton, innerRadius, Label } from "./ui.js";
import richCardPage from "./voice/richCard.tsx?url";
import type { RichCardTheme } from "./voice/richCard.js";
import { voiceAuraShader, voiceOrbShader, voicePalette } from "./voice/shaders.js";

type StateVec = readonly [number, number, number, number]; // [listening, thinking, speaking, acting]

const openEase: [number, number, number, number] = [0.22, 1, 0.36, 1];
const closeEase: [number, number, number, number] = [0.4, 0, 1, 1];

function stateWeights(phase: VoicePhase): StateVec {
  switch (phase) {
    case "listening":
    case "connecting":
    case "demo":
      return [1, 0, 0, 0];
    case "thinking":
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
  if (phase === "thinking") return look.color.cyan;
  return look.color.accent;
}

function readClipboardText(): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("wl-paste", ["--no-newline"], { stdio: ["ignore", "pipe", "ignore"], timeout: 2500 });
    const out: Buffer[] = [];
    let settled = false;
    const done = (text: string) => {
      if (settled) return;
      settled = true;
      resolve(text);
    };
    child.stdout?.on("data", (c: Buffer) => out.push(c));
    child.on("error", () => done(""));
    child.on("close", () => done(Buffer.concat(out).toString("utf8").trim()));
  });
}

/** Keeps Proscenium/Omarchy live control context synchronized without blocking render. */
function VoiceDeskSync() {
  const session = useSession();
  const outputs = useOutputs();
  const meta = useMeta();
  const workspaces = useWorkspaces();
  const canvas = useCanvas();
  const volume = voiceDeskOutputSync();
  const bridgeRef = useRef({ session, outputs, meta, workspaces, canvas, volume });
  bridgeRef.current = { session, outputs, meta, workspaces, canvas, volume };

  useEffect(() => {
    registerVoiceDesk({
      get session() {
        return bridgeRef.current.session;
      },
      get outputs() {
        return bridgeRef.current.outputs;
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
      onPushUi: (input) => pushVoiceUi(input),
      onCloseAssistant: (delayMs) => closeVoice(delayMs),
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
  const mountedRef = useRef(true);
  const [count, setCount] = useState(0);
  const [err, setErr] = useState("");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncCount = () => {
    setCount(typed.current.length);
    if (err) setErr("");
  };

  const pasteFromClipboard = () => {
    void readClipboardText().then((clip) => {
      if (!mountedRef.current) return;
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
    try {
      saveGeminiApiKey(clean);
      typed.current = "";
      setCount(0);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save API key.");
    }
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

/** Manages clipboard copy with a short visual confirmation pulse. */
function useCopyFlash(resetKey: unknown) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopied(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [resetKey]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const copyText = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    void copyData("text/plain;charset=utf-8", new TextEncoder().encode(clean));
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1600);
  };

  return { copied, copyText };
}

const RichCardTray = memo(function RichCardTray({
  cards,
  theme,
  webWidth,
  headerWidth,
  maxRichHeight,
  hasTranscriptAbove,
  richReady,
  onReady,
}: {
  cards: readonly VoiceUiCard[];
  theme: RichCardTheme;
  webWidth: number;
  headerWidth: number;
  maxRichHeight: number;
  hasTranscriptAbove: boolean;
  richReady: boolean;
  onReady: (ready: boolean) => void;
}) {
  const look = useLook();
  const { color } = look;
  const [richHeight, setRichHeight] = useState(() => look.px(96));
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstCard = cards[0];
  const firstCardId = firstCard?.id ?? 0;
  const { copied: copiedUi, copyText: copyUi } = useCopyFlash(firstCardId);
  const webProps = useMemo(() => ({ cards, theme }), [cards, theme]);

  useEffect(
    () => () => {
      if (fallbackTimer.current) {
        clearTimeout(fallbackTimer.current);
        fallbackTimer.current = null;
      }
    },
    [],
  );

  const clampedRichHeight = Math.min(maxRichHeight, Math.max(look.px(48), richHeight));
  const richKind = firstCard?.kind ?? "markdown";
  const richIcon = richKind === "math" ? "calculator" : richKind === "html" ? "window" : "fileDoc";
  const richTitle =
    cards.length === 1 && firstCard?.title
      ? firstCard.title
      : richKind === "math"
        ? "Math"
        : richKind === "code"
          ? "Code"
          : "Visual";

  const dividerHeight = hasTranscriptAbove ? 1 + look.px(2) * 2 : 0;
  const headerHeight = look.px(24);
  const frameHeight = clampedRichHeight + look.px(12) + 2;
  const gapCount = hasTranscriptAbove ? 2 : 1;
  const totalTrayHeight = dividerHeight + headerHeight + frameHeight + gapCount * look.space.sm;

  return (
    <Box
      width={headerWidth}
      height={richReady ? totalTrayHeight : 0}
      opacity={richReady ? 1 : 0}
      clip
      interactive={richReady}
      flexDirection="column"
      gap={look.space.sm}
      transition={{ default: look.motion.resize, opacity: look.motion.popupIn }}
    >
      {hasTranscriptAbove && <Divider margin={look.px(2)} />}
      <Box width={headerWidth} height={headerHeight} flexDirection="row" alignItems="center" gap={look.space.xs}>
        <Icon icon={richIcon} size={12} color={color.accent} />
        <Label role="caption" tone="accent" weight={600} maxLines={1} flexShrink={1}>
          {richTitle}
        </Label>
        <Box flexGrow={1} />
        <IconButton
          icon={copiedUi ? "check" : "copy"}
          variant="ghost"
          size="sm"
          tone={copiedUi ? "accent" : "text"}
          onPress={() => copyUi(cards.map((c) => c.content).join("\n\n"))}
        />
        <IconButton icon="close" variant="ghost" size="sm" onPress={clearVoiceUi} />
      </Box>
      <Box
        width={webWidth + look.px(12)}
        padding={look.px(6)}
        radius={innerRadius(look)}
        fill={alpha(color.text, 0.035)}
        border={{ width: 1, color: alpha(color.accent, 0.16) }}
        clip
      >
        <Web
          src={richCardPage}
          props={webProps}
          width={webWidth}
          height={clampedRichHeight}
          radius={Math.max(2, innerRadius(look) - look.px(2))}
          focusable={false}
          interactive={richReady}
          transition={{ height: look.motion.resize }}
          onError={({ message }) => console.error("[voice richCard]", message)}
          onMessage={(name, val) => {
            if (typeof val === "number" && Number.isFinite(val) && val > 0) {
              if (name === "ready") {
                if (fallbackTimer.current) {
                  clearTimeout(fallbackTimer.current);
                  fallbackTimer.current = null;
                }
                setRichHeight(Math.ceil(val));
                onReady(true);
              } else if (name === "resize") {
                setRichHeight(Math.ceil(val));
                if (!richReady && !fallbackTimer.current) {
                  fallbackTimer.current = setTimeout(() => {
                    fallbackTimer.current = null;
                    onReady(true);
                  }, 600);
                }
              }
            }
          }}
        />
      </Box>
    </Box>
  );
});

/** Native Omarchy frosted caption & rich visual card rendered above the voice loop when active content exists. */
function SpokenHud({
  voice,
  width,
  outputHeight,
  targetRichWebWidth,
  richReady,
  onRichReady,
  accentDot,
  actionBadge,
}: {
  voice: VoiceState;
  width: number;
  outputHeight: number;
  targetRichWebWidth: number;
  richReady: boolean;
  onRichReady: (ready: boolean) => void;
  accentDot: string;
  actionBadge: string | null;
}) {
  const look = useLook();
  const { color } = look;
  const pad = look.px(12);
  const borderWidth = cardBorderWidth("popup");
  const textWidth = cardInnerSize(look, "popup", width, 0, pad).width;
  const statusText = statusLabel(voice);
  const hasRichUi = voice.uiCards.length > 0;
  const maxRichHeight = Math.min(look.px(340), Math.max(look.px(160), Math.round(outputHeight * 0.44)));

  const richTheme: RichCardTheme = useMemo(
    () => ({
      mode: look.palette.mode === "dark" ? "dark" : "light",
      text: color.text,
      bright: color.bright,
      dim: color.dim,
      faint: color.faint,
      accent: color.accent,
      border: alpha(color.text, 0.14),
      surface: alpha(color.text, 0.04),
      codeBg: alpha(color.background, 0.55),
      font: look.font,
    }),
    [look.palette.mode, color.text, color.bright, color.dim, color.faint, color.accent, color.background, look.font],
  );

  const hasTranscriptAbove = voice.error !== null || voice.userTranscript !== "" || voice.assistantTranscript !== "";
  const headerBadge = voice.worker?.running ? null : actionBadge;
  const showHeader =
    voice.error !== null ||
    headerBadge !== null ||
    voice.phase === "thinking";
  const hasVisibleContent = (hasRichUi && richReady) || hasTranscriptAbove || showHeader || Boolean(voice.worker);

  return (
    <Card
      variant="popup"
      width={width}
      padding={borderWidth + pad}
      gap={look.space.sm}
      opacity={hasVisibleContent ? 1 : 0}
      interactive={hasVisibleContent}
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
      onWheel={(e) => e.stopPropagation()}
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
          {headerBadge && voice.phase !== "error" && (
            <Box
              key={headerBadge}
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
                {headerBadge}
              </Label>
            </Box>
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

      {hasRichUi && (
        <RichCardTray
          cards={voice.uiCards}
          theme={richTheme}
          webWidth={targetRichWebWidth}
          headerWidth={textWidth}
          maxRichHeight={maxRichHeight}
          hasTranscriptAbove={hasTranscriptAbove}
          richReady={richReady}
          onReady={onRichReady}
        />
      )}

      {voice.worker && <AgentStrip worker={voice.worker} width={textWidth} outputHeight={outputHeight} />}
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
 * Slim single-line inline background-agent status strip embedded inside SpokenHud:
 * shows the live tool call at a glance with an optional click-to-expand drawer.
 */
function AgentStrip({
  worker,
  width,
  outputHeight,
}: {
  worker: WorkerSnapshot;
  width: number;
  outputHeight: number;
}) {
  const look = useLook();
  const { color } = look;
  const [expanded, setExpanded] = useState(false);
  const { copied, copyText } = useCopyFlash(worker.id);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    if (!worker.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [worker.id, worker.running]);

  const statusTone =
    worker.status === "error"
      ? color.red
      : worker.running
        ? color.green
        : worker.status === "done"
          ? color.accent
          : color.dim;
  const rowIcon =
    worker.status === "error"
      ? "alert"
      : worker.running
        ? "bolt"
        : worker.status === "done"
          ? "check"
          : "close";

  const activeStep = [...worker.steps].reverse().find((s) => s.state === "active");
  const lastStep = worker.steps[worker.steps.length - 1];
  const flatOut = worker.output.replace(/\s+/g, " ").trim();
  const summaryText =
    worker.status === "error"
      ? worker.error || worker.step || "Failed"
      : worker.running
        ? activeStep
          ? activeStep.detail
            ? `${activeStep.label} · ${activeStep.detail}`
            : activeStep.label
          : worker.latestMessage || worker.reasoning || worker.step
        : flatOut || (lastStep ? (lastStep.detail ? `${lastStep.label} · ${lastStep.detail}` : lastStep.label) : worker.step);

  const hasOutput = worker.output !== "" || worker.error !== null;
  const hasDrawer = hasOutput || worker.steps.length > 0;
  const innerWidth = Math.max(120, width - look.px(16) - 2);
  const elapsed = formatElapsed((worker.finishedAt ?? now) - worker.startedAt);
  const drawerMaxHeight = Math.min(look.px(220), Math.max(look.px(120), Math.round(outputHeight * 0.3)));

  return (
    <Box
      width={width}
      paddingX={look.px(8)}
      paddingY={look.px(5)}
      radius={innerRadius(look)}
      fill={alpha(statusTone, worker.running ? 0.08 : 0.05)}
      border={{ width: 1, color: alpha(statusTone, worker.running ? 0.28 : 0.16) }}
      flexDirection="column"
      gap={look.px(6)}
      transition={{ default: look.motion.resize, border: look.motion.control, fill: look.motion.control }}
    >
      <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.xs}>
        <Pressable
          cursor={hasDrawer ? "pointer" : undefined}
          onPress={hasDrawer ? () => setExpanded((v) => !v) : undefined}
          flexGrow={1}
          flexShrink={1}
          minWidth={0}
          flexDirection="row"
          alignItems="center"
          gap={look.space.xs}
          clip
        >
          <Box flexShrink={0}>
            <Icon icon={rowIcon} size={11} color={statusTone} />
          </Box>
          <Label role="caption" color={statusTone} weight={700} flexShrink={0}>
            Agent
          </Label>
          <Label
            role="caption"
            tone={worker.status === "error" ? "red" : "bright"}
            weight={500}
            maxLines={1}
            flexShrink={1}
            minWidth={0}
          >
            {summaryText}
          </Label>
        </Pressable>

        {worker.steps.length > 0 && (
          <Label role="caption" tone="faint" flexShrink={0}>
            {`${worker.steps.length}`}
          </Label>
        )}
        <Label role="caption" tone="faint" flexShrink={0} marginLeft={look.px(2)}>
          {elapsed}
        </Label>
        {hasDrawer && (
          <IconButton
            icon={expanded ? "chevronUp" : "chevronDown"}
            variant="ghost"
            size="sm"
            onPress={() => setExpanded((v) => !v)}
          />
        )}
        <IconButton
          icon="close"
          variant="ghost"
          size="sm"
          danger={worker.running}
          onPress={() => (worker.running ? cancelVoiceWorker() : dismissVoiceWorker())}
        />
      </Box>

      {expanded && hasDrawer && (
        <>
          <Divider margin={look.px(1)} />
          <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.xs}>
            <Label role="caption" tone="faint" maxLines={1} flexShrink={1}>
              {worker.model || "Agent"}
            </Label>
            <Box flexGrow={1} />
            {hasOutput && (
              <IconButton
                icon={copied ? "check" : "copy"}
                variant="ghost"
                size="sm"
                tone={copied ? "accent" : "text"}
                onPress={() => copyText([worker.error, worker.output].filter(Boolean).join("\n\n"))}
              />
            )}
          </Box>

          <PanelScroll maxHeight={drawerMaxHeight}>
            <Box width={innerWidth} flexDirection="column" gap={look.space.xs}>
              {hasOutput && (
                <Text
                  font={look.font}
                  size={look.type.small}
                  color={worker.error ? color.red : color.bright}
                  width={innerWidth}
                >
                  {worker.error ?? worker.output}
                </Text>
              )}

              {worker.steps.length > 0 && (
                <Box width={innerWidth} flexDirection="column" gap={look.px(4)}>
                  {worker.steps.map((step) => {
                    const icon = step.state === "done" ? "check" : step.state === "error" ? "alert" : "bolt";
                    const iconColor = step.state === "done" ? color.green : step.state === "error" ? color.red : color.accent;
                    const bodyWidth = Math.max(80, innerWidth - look.px(15) - look.space.xs);
                    return (
                      <Box key={step.id} width={innerWidth} flexDirection="row" alignItems="flex-start" gap={look.space.xs}>
                        <Box paddingTop={look.px(2)} flexShrink={0}>
                          <Icon icon={icon} size={10} color={iconColor} />
                        </Box>
                        <Box width={bodyWidth} flexDirection="column" gap={look.px(1)}>
                          <Label
                            role="caption"
                            tone={step.state === "active" ? "bright" : "dim"}
                            weight={step.state === "active" ? 600 : 400}
                            maxLines={1}
                            width={bodyWidth}
                          >
                            {step.detail ? `${step.label} · ${step.detail}` : step.label}
                          </Label>
                          {step.output !== undefined && step.output !== "" && (
                            <Label role="caption" tone="faint" maxLines={2} width={bodyWidth}>
                              {step.output}
                            </Label>
                          )}
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
          </PanelScroll>
        </>
      )}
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
          color={voice.visionLive ? color.accent : color.text}
          onPress={toggleVisionLive}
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
  const [richReady, setRichReady] = useState(false);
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
    setHoveredOrb(false);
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
  const hasRichUi = voice.uiCards.length > 0;
  useEffect(() => {
    if (!voice.open || !hasRichUi) setRichReady(false);
  }, [voice.open, hasRichUi]);

  const targetMaxHudWidth = Math.min(look.px(540), Math.max(look.px(260), output.width - look.px(64)));
  const targetTextWidth = cardInnerSize(look, "popup", targetMaxHudWidth, 0, look.px(12)).width;
  const targetRichWebWidth = Math.max(120, targetTextWidth - look.px(12));
  const maxHudWidth = hasRichUi && richReady ? look.px(540) : look.px(440);
  const hudWidth = Math.min(maxHudWidth, Math.max(look.px(260), output.width - look.px(64)));
  const showKeyCard = voice.open && (voice.editingKey || voice.phase === "needs_key");
  const actionBadge = voice.activeTool ?? (!staleActionExpired ? (voice.recentActions[0]?.label ?? null) : null);
  const showHud =
    voice.open &&
    revealed &&
    !showKeyCard &&
    (hasRichUi ||
      Boolean(voice.worker) ||
      voice.error !== null ||
      actionBadge !== null ||
      voice.userTranscript !== "" ||
      voice.assistantTranscript !== "" ||
      voice.phase === "thinking");

  const accentDot = statusColor(voice.phase, voice.muted, workerRunning, look);

  const orbPointerDown = (event: StagePointerEvent) => {
    event.stopPropagation();
    const btn = event.button ?? mouseButton.left;
    if (btn === mouseButton.right) toggleVisionLive();
    else if (btn === mouseButton.middle) closeVoice();
    else if (voice.phase === "needs_key") startVoiceDemo();
    else if (voice.phase === "speaking") interruptVoiceSpeech();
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
                  hasKey={voice.hasKey}
                  onCloseCard={() => {
                    if (voice.phase === "needs_key") closeVoice();
                    else openVoiceKeyEditor(false);
                  }}
                />
              )}

              {showHud && (
                <SpokenHud
                  voice={voice}
                  width={hudWidth}
                  outputHeight={out.height}
                  targetRichWebWidth={targetRichWebWidth}
                  richReady={richReady}
                  onRichReady={setRichReady}
                  accentDot={accentDot}
                  actionBadge={actionBadge}
                />
              )}

              <Box
                width={orbSize}
                height={orbSize}
                marginTop={look.px(-14)}
                marginBottom={look.px(-10)}
                alignItems="center"
                justifyContent="center"
                cursor="pointer"
                interactive={revealed}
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
                interactive={revealed}
                opacity={revealed ? 1 : 0}
                transform={revealed ? [translate(0, 0), scale(1)] : [translate(0, look.px(8)), scale(0.96)]}
                transition={{ opacity: uiFade, transform: uiFade }}
              >
                <ControlBar voice={voice} />
              </Box>
            </Box>
          )}

        </Screen>
      ))}
    </>
  );
}
