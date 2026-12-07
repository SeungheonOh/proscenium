/**
 * Voice Assistant overlay:
 * - Full-screen `interactive={false}` reactive edge aurora + click-target ripple
 * - Floating bottom-center liquid-plasma orb with live desktop refraction
 * - Translucent live transcript / spectral waveform / action HUD
 * - Inline Gemini API key card & local mic demo visualizer (only grabs keyboard while editing key)
 */

import { spawn } from "node:child_process";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  instant,
  Rect,
  scale,
  Screen,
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
import { useSession } from "./session.js";
import { frosted } from "./shaders.js";
import { alpha, mouseButton, useLook } from "./style.js";
import {
  closeVoice,
  cycleVoiceName,
  handleVoiceOrbPress,
  loadGeminiApiKey,
  openVoiceKeyEditor,
  recordVoiceAction,
  retryVoiceConnection,
  saveGeminiApiKey,
  sendVoiceSnapshot,
  setVoiceBackend,
  startVoiceDemo,
  toggleVisionLive,
  toggleVoiceBackend,
  toggleVoiceMute,
  useVoice,
  type VoicePhase,
  type VoiceState,
} from "./system/voice.js";
import { registerVoiceDesk, voiceDeskOutputSync } from "./system/voiceTools.js";
import { Button, Card, cardBorderWidth, cardInnerSize, controlPaint, Icon, IconButton, innerRadius, Label } from "./ui.js";
import { voiceAuraShader, voiceOrbShader, voicePalette, voiceWaveShader } from "./voice/shaders.js";

type StateVec = readonly [number, number, number, number]; // [listening, thinking, speaking, acting]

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
  const tag = voice.backend === "ultra" ? "Ultra" : "Live";
  if (voice.muted && voice.open) return `Muted · ${tag}`;
  switch (voice.phase) {
    case "needs_key":
      return "Setup Gemini API Key";
    case "connecting":
      return "Connecting to Gemini…";
    case "listening":
      return `Listening · ${tag}`;
    case "thinking":
      return voice.activeTool ? `${voice.activeTool}` : `Thinking · ${tag}`;
    case "speaking":
      return `Speaking · ${voice.voiceName}`;
    case "acting":
      return voice.activeTool ? `Running · ${voice.activeTool}` : "Controlling Desktop";
    case "demo":
      return "Mic Shader Visualizer";
    case "error":
      return "Connection Error";
    default:
      return "Voice Assistant";
  }
}

function statusColor(phase: VoicePhase, muted: boolean, look: ReturnType<typeof useLook>): string {
  if (phase === "error") return look.color.red;
  if (muted) return look.color.dim;
  if (phase === "acting") return look.color.green;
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
            uniforms: { presence: 0, level: 0, bands: [0, 0, 0, 0], state: [0, 0, 0, 0], muted: 0, ...pal, actionPos: [0, 0], actionWave: 0 },
          },
          {
            id: "voiceOrbWarm",
            shader: voiceOrbShader,
            uniforms: { presence: 0, level: 0, bands: [0, 0, 0, 0], state: [0, 0, 0, 0], muted: 0, hover: 0, blur: 12, ...pal },
          },
          {
            id: "voiceWaveWarm",
            shader: voiceWaveShader,
            uniforms: { presence: 0, level: 0, bands: [0, 0, 0, 0], primary: pal.primary, secondary: pal.secondary, muted: 0 },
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
  ultraAvailable,
  onCloseCard,
}: {
  width: number;
  hasKey: boolean;
  ultraAvailable: boolean;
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
      setErr("Paste your GEMINI_API_KEY or launch Mic Demo.");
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

  const cardWidth = Math.min(look.px(430), width - look.px(48));
  const pad = look.size.panelPad;
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const pasteWidth = look.px(66);
  const inputWidth = Math.max(120, innerWidth - pasteWidth - look.space.md);

  return (
    <Card
      variant="menu"
      width={cardWidth}
      padding={pad + cardBorderWidth("menu")}
      marginBottom={look.space.lg}
      initial={look.reduced ? undefined : { opacity: 0, transform: scale(0.95) }}
      transition={{ default: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Box width={innerWidth} flexDirection="row" alignItems="center" gap={look.space.lg}>
        <Box
          width={look.px(36)}
          height={look.px(36)}
          flexShrink={0}
          alignItems="center"
          justifyContent="center"
          radius={innerRadius(look)}
          fill={alpha(color.accent, 0.14)}
          border={{ width: 1, color: alpha(color.accent, 0.4) }}
        >
          <Icon icon="spark" size={16} color={color.accent} />
        </Box>
        <Box width={Math.max(80, innerWidth - look.px(36) - look.space.lg)} flexDirection="column" gap={look.px(2)}>
          <Label role="title" tone="bright" weight={600}>
            Connect Gemini Voice
          </Label>
          <Label role="caption" tone="dim" maxLines={2}>
            {ultraAvailable
              ? "For Gemini Live API: paste an AI Studio key (or switch to Google AI Ultra with zero key)"
              : "Enter or paste GEMINI_API_KEY (saved to ~/.config/proscenium/gemini-key)"}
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
          clip
        >
          {count === 0 ? (
            <Label role="body" color={color.quiet}>
              AIza… (Ctrl+V to paste)
            </Label>
          ) : (
            <Box flexDirection="row" alignItems="center">
              <Label role="body" tone="bright">
                {"•".repeat(Math.min(count, 26))}
                {count > 26 ? ` (${count})` : ""}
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
        {ultraAvailable && <Button label="Use Ultra" icon="spark" onPress={() => setVoiceBackend("ultra")} />}
        <Button label="Demo" icon="microphone" onPress={startVoiceDemo} />
        <Box flexGrow={1} />
        <Button label={hasKey ? "Back" : "Close"} onPress={onCloseCard} />
        <Button label="Connect" primary onPress={submit} />
      </Box>
    </Card>
  );
}

/** Compact frosted control strip beneath the orb. */
function ControlBar({ voice }: { voice: VoiceState }) {
  const look = useLook();
  const { color, space } = look;
  const mutedColor = voice.muted ? color.red : color.accent;
  return (
    <Box
      flexDirection="row"
      alignItems="center"
      gap={space.xs}
      paddingX={look.px(8)}
      paddingY={look.px(5)}
      radius={999}
      fill={alpha(color.background, look.glass ? 0 : 0.92)}
      shaders={look.glass ? [frosted(look, color.background, 0.72)] : undefined}
      border={{ width: 1, color: alpha(color.accent, 0.28) }}
      shadow={look.elevation.card}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <IconButton
        icon={voice.muted ? "microphoneOff" : "microphone"}
        variant="ghost"
        color={mutedColor}
        active={voice.muted}
        danger={voice.muted}
        onPress={toggleVoiceMute}
      />
      {voice.ultraAvailable && (
        <Pressable
          onPress={toggleVoiceBackend}
          focusable={false}
          style={({ hovered, pressed }) => {
            const p = controlPaint(look, { hovered, pressed, active: voice.backend === "ultra", ghost: true });
            return {
              height: look.px(24),
              paddingX: look.px(8),
              alignItems: "center",
              justifyContent: "center",
              radius: 999,
              fill: p.fill,
              border: { width: 1, color: p.border },
              cursor: "pointer",
              transition: { default: look.motion.control },
            };
          }}
        >
          <Label role="caption" tone={voice.backend === "ultra" ? "accent" : "dim"} weight={voice.backend === "ultra" ? 600 : 400}>
            {voice.backend === "ultra" ? "Ultra" : "Live API"}
          </Label>
        </Pressable>
      )}
      <IconButton
        icon="eye"
        variant="ghost"
        active={voice.visionLive}
        tone={voice.visionLive ? "accent" : "text"}
        onPress={() => void sendVoiceSnapshot()}
      />
      {voice.backend === "live" && (
        <Pressable
          onPress={toggleVisionLive}
          focusable={false}
          style={({ hovered, pressed }) => {
            const p = controlPaint(look, { hovered, pressed, active: voice.visionLive, ghost: true });
            return {
              height: look.px(24),
              paddingX: look.px(8),
              alignItems: "center",
              justifyContent: "center",
              radius: 999,
              fill: p.fill,
              border: { width: 1, color: p.border },
              cursor: "pointer",
              transition: { default: look.motion.control },
            };
          }}
        >
          <Label role="caption" tone={voice.visionLive ? "accent" : "dim"} weight={voice.visionLive ? 600 : 400}>
            {voice.visionLive ? "Live Vision" : "Auto Vision"}
          </Label>
        </Pressable>
      )}
      <Pressable
        onPress={cycleVoiceName}
        focusable={false}
        style={({ hovered, pressed }) => {
          const p = controlPaint(look, { hovered, pressed, ghost: true });
          return {
            height: look.px(24),
            paddingX: look.px(8),
            alignItems: "center",
            justifyContent: "center",
            radius: 999,
            fill: p.fill,
            border: { width: 1, color: p.border },
            cursor: "pointer",
            transition: { default: look.motion.control },
          };
        }}
      >
        <Label role="caption" tone="text" weight={500}>
          {voice.voiceName}
        </Label>
      </Pressable>
      <IconButton
        icon="key"
        variant="ghost"
        active={voice.editingKey}
        onPress={() => openVoiceKeyEditor(!voice.editingKey)}
      />
      <IconButton icon="close" variant="ghost" danger onPress={closeVoice} />
    </Box>
  );
}

/** Mounted inside <Guarded> / <Desk> to provide live desktop control and shader UI. */
export function Voice() {
  const voice = useVoice();
  const { output } = useSession();
  const outputs = useOutputs();
  const look = useLook();
  const { color } = look;
  const pal = useMemo(() => voicePalette(look), [look]);

  const [hoveredOrb, setHoveredOrb] = useState(false);
  const [actionWave, setActionWave] = useState(0);
  const lastRipple = useRef(0);

  // Trigger a smooth 0 -> 1 GPU ripple every time Gemini acts on screen coordinates.
  useEffect(() => {
    const serial = voice.actionRipple?.serial ?? 0;
    if (serial === 0 || serial === lastRipple.current) return;
    lastRipple.current = serial;
    setActionWave(0);
    const kick = setTimeout(() => setActionWave(1), 16);
    const settle = setTimeout(() => setActionWave(0), 760);
    return () => {
      clearTimeout(kick);
      clearTimeout(settle);
    };
  }, [voice.actionRipple?.serial]);

  const presence = voice.open ? 1 : 0;
  const sWeights = stateWeights(voice.phase);
  const mutedFlag = voice.muted ? 1 : 0;
  const actionPos: readonly [number, number] = voice.actionRipple
    ? [voice.actionRipple.x, voice.actionRipple.y]
    : [output.width / 2, output.height - look.px(120)];

  const orbSize = look.px(164);
  const hudWidth = Math.min(look.px(520), Math.max(look.px(280), output.width - look.px(64)));
  const showKeyCard = voice.open && (voice.editingKey || voice.phase === "needs_key");
  const showHud =
    voice.open &&
    !showKeyCard &&
    (voice.error !== null ||
      voice.activeTool !== null ||
      voice.recentActions.length > 0 ||
      voice.userTranscript !== "" ||
      voice.assistantTranscript !== "" ||
      voice.phase === "connecting" ||
      voice.phase === "demo" ||
      voice.phase === "listening" ||
      voice.phase === "thinking" ||
      voice.phase === "speaking" ||
      voice.phase === "acting");

  const accentDot = statusColor(voice.phase, voice.muted, look);
  const latestAction = voice.recentActions[0]?.label ?? voice.activeTool;

  const orbPointerDown = (event: StagePointerEvent) => {
    event.stopPropagation();
    const btn = event.button ?? mouseButton.left;
    if (btn === mouseButton.right) void sendVoiceSnapshot();
    else if (btn === mouseButton.middle) closeVoice();
    else handleVoiceOrbPress();
  };

  const quick = tween(0.06, "linear");
  const auraTransition = {
    default: look.motion.theme,
    presence: tween(0.32, [0.22, 1, 0.36, 1]),
    level: quick,
    bands: quick,
    state: tween(0.28, "ease-out"),
    muted: tween(0.2, "ease-out"),
    actionPos: instant,
    actionWave: actionWave === 0 ? instant : tween(0.68, [0.16, 1, 0.3, 1]),
  };

  const orbTransition = {
    default: look.motion.theme,
    presence: tween(0.32, [0.22, 1, 0.36, 1]),
    level: quick,
    bands: quick,
    state: tween(0.28, "ease-out"),
    muted: tween(0.2, "ease-out"),
    hover: tween(0.18, "ease-out"),
    blur: instant,
  };

  if (!voice.open) {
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
          {/* 1. Full-screen click-through perimeter edge aura & target sonar ripple */}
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
                time: voice.open,
                uniforms: {
                  presence,
                  level: voice.level,
                  bands: voice.bands,
                  state: sWeights,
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

          {/* 2. Active-output floating liquid-plasma orb + HUD */}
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
              paddingBottom={look.px(20)}
            >
              {showKeyCard && (
                <ApiKeyCard
                  width={out.width}
                  hasKey={loadGeminiApiKey() !== null}
                  ultraAvailable={voice.ultraAvailable}
                  onCloseCard={() => {
                    if (voice.phase === "needs_key") closeVoice();
                    else openVoiceKeyEditor(false);
                  }}
                />
              )}

              {showHud && (
                <Box
                  width={hudWidth}
                  paddingX={look.px(14)}
                  paddingY={look.px(10)}
                  marginBottom={look.px(-12)}
                  radius={look.radius}
                  fill={alpha(color.background, look.glass ? 0 : 0.9)}
                  shaders={look.glass ? [frosted(look, color.background, 0.76)] : undefined}
                  border={{ width: 1, color: alpha(accentDot, 0.42) }}
                  shadow={look.elevation.card}
                  flexDirection="column"
                  gap={look.px(5)}
                  interactive={true}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {/* Header row: status dot + state label + compact spectral waveform + latest tool action */}
                  <Box width="100%" flexDirection="row" alignItems="center" gap={look.space.md}>
                    <Rect width={look.px(7)} height={look.px(7)} radius={999} fill={accentDot} flexShrink={0} />
                    <Label role="small" tone="bright" weight={600}>
                      {statusLabel(voice)}
                    </Label>
                    <Rect
                      width={look.px(92)}
                      height={look.px(18)}
                      interactive={false}
                      shaders={[
                        {
                          id: "voiceWave",
                          shader: voiceWaveShader,
                          time: voice.open,
                          uniforms: {
                            presence,
                            level: voice.level,
                            bands: voice.bands,
                            primary: pal.primary,
                            secondary: pal.secondary,
                            muted: mutedFlag,
                          },
                          transition: { default: look.motion.theme, level: quick, bands: quick, muted: tween(0.18, "ease-out") },
                        },
                      ]}
                    />
                    <Box flexGrow={1} />
                    {latestAction && (
                      <Box
                        paddingX={look.px(7)}
                        paddingY={look.px(2)}
                        radius={999}
                        fill={alpha(color.green, 0.14)}
                        border={{ width: 1, color: alpha(color.green, 0.35) }}
                        flexDirection="row"
                        alignItems="center"
                        gap={look.px(4)}
                      >
                        <Icon icon="bolt" size={11} color={color.green} />
                        <Label role="caption" color={color.green} weight={500}>
                          {latestAction}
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

                  {voice.error ? (
                    <Label role="caption" tone="red" maxLines={2} width="100%">
                      {voice.error}
                    </Label>
                  ) : (
                    <>
                      {voice.userTranscript !== "" && (
                        <Label role="small" tone="dim" maxLines={1} width="100%">
                          {voice.userTranscript}
                        </Label>
                      )}
                      {voice.assistantTranscript !== "" && (
                        <Label role="body" tone="bright" maxLines={2} width="100%">
                          {voice.assistantTranscript}
                        </Label>
                      )}
                    </>
                  )}
                </Box>
              )}

              {/* Centerpiece Interactive Liquid-Plasma Orb */}
              <Box
                width={orbSize}
                height={orbSize}
                alignItems="center"
                justifyContent="center"
                cursor="pointer"
                onPointerEnter={() => setHoveredOrb(true)}
                onPointerLeave={() => setHoveredOrb(false)}
                onPointerDown={orbPointerDown}
                shaders={[
                  {
                    id: "voiceOrb",
                    shader: voiceOrbShader,
                    time: voice.open,
                    uniforms: {
                      presence,
                      level: voice.level,
                      bands: voice.bands,
                      state: sWeights,
                      muted: mutedFlag,
                      hover: hoveredOrb ? 1 : 0,
                      blur: 14,
                      ...pal,
                    },
                    transition: orbTransition,
                  },
                ]}
              >
                {voice.muted && (
                  <Box
                    width={look.px(34)}
                    height={look.px(34)}
                    radius={999}
                    alignItems="center"
                    justifyContent="center"
                    fill={alpha(color.background, 0.65)}
                    border={{ width: 1, color: alpha(color.red, 0.55) }}
                    interactive={false}
                  >
                    <Icon icon="microphoneOff" size={16} color={color.red} />
                  </Box>
                )}
              </Box>

              {/* Compact Control Pill */}
              <ControlBar voice={voice} />
            </Box>
          )}
        </Screen>
      ))}
    </>
  );
}
