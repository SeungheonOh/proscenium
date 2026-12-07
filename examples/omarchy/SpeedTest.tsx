/**
 * Internet speed test overlay, matching Omarchy's speedtest plugin: runs
 * `omarchy-network-speedtest down` followed by `omarchy-network-speedtest up`
 * and displays live Download / Upload Mbps readings over a dark scrim.
 * Dismissing immediately terminates any active transfer process.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { useEffect, useRef, useState } from "react";
import { Box, Screen, Text, useKeyboardGrab, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession, useSurfaceIs } from "./session.js";
import { alpha, useLook } from "./style.js";
import { fixtures, later } from "./system/fixtures.js";
import { Card, cardBorderWidth, cardInnerSize, controlPaint, Icon, innerRadius, Label, ProgressBar } from "./ui.js";

type Phase = "" | "down" | "up";

function formatMbps(value: number | null): string {
  if (value === null) return "--";
  return value >= 100 ? value.toFixed(0) : value.toFixed(1);
}

function MeterTile({
  label,
  value,
  live,
  width,
}: {
  label: string;
  value: number | null;
  live: boolean;
  width: number;
}) {
  const look = useLook();
  const { color } = look;
  return (
    <Box
      width={width}
      flexDirection="column"
      gap={look.space.md}
      padding={look.space.xl}
      radius={innerRadius(look)}
      fill={color.fill}
      border={{ width: 1, color: live ? color.accent : color.line }}
      transition={{ border: look.motion.control, fill: look.motion.theme }}
    >
      <Box flexDirection="row" alignItems="center" justifyContent="space-between">
        <Label role="caption" tone={live ? "accent" : "dim"} weight={700}>
          {label.toUpperCase()}
        </Label>
        {live && (
          <Text
            font={look.font}
            size={look.type.caption}
            color={color.accent}
            maxLines={1}
            animate={look.reduced ? undefined : { opacity: [1, 0.35, 1], duration: 1.0, iterations: Infinity, ease: "ease-in-out" }}
          >
            LIVE
          </Text>
        )}
      </Box>
      <Box flexDirection="row" alignItems="baseline" gap={look.space.xs}>
        <Text font={look.font} size={look.type.displayLarge} weight={700} color={color.bright} maxLines={1}>
          {formatMbps(value)}
        </Text>
        <Text font={look.font} size={look.type.caption} color={color.dim} maxLines={1}>
          Mbps
        </Text>
      </Box>
      <ProgressBar
        value={value === null ? 0 : Math.min(value, 1000)}
        max={1000}
        width={Math.max(40, width - 2 * look.space.xl - 2)}
        height={look.px(4)}
        fillColor={live ? color.accent : color.value}
      />
    </Box>
  );
}

export function SpeedTest() {
  const surface = useSurfaceIs((current) => (current?.kind === "speedtest" ? current : null));
  const look = useLook();
  const { color } = look;
  const { close, output } = useSession();
  const outputs = useOutputs();

  const [phase, setPhase] = useState<Phase>("");
  const [download, setDownload] = useState<number | null>(null);
  const [upload, setUpload] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [runNonce, setRunNonce] = useState(0);

  const gen = useRef(0);
  const childRef = useRef<ChildProcess | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopChild = () => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    const child = childRef.current;
    if (child) {
      childRef.current = null;
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
  };

  useEffect(() => {
    const id = ++gen.current;
    stopChild();
    setPhase("");
    setDownload(null);
    setUpload(null);
    setError("");
    if (!surface) return stopChild;

    const runSample = async () => {
      setPhase("down");
      for (const sample of [148.2, 312.6, 468.4]) {
        await later(220);
        if (gen.current !== id) return;
        setDownload(sample);
      }
      setPhase("up");
      for (const sample of [72.5, 164.8, 224.1]) {
        await later(220);
        if (gen.current !== id) return;
        setUpload(sample);
      }
      if (gen.current === id) setPhase("");
    };

    if (fixtures) {
      void runSample();
      return stopChild;
    }

    const startPhase = (next: "down" | "up") => {
      if (gen.current !== id) return;
      stopChild();
      setPhase(next);
      let stderrBuf = "";
      let buffer = "";
      let timedOut = false;

      const proc = spawn("omarchy-network-speedtest", [next], { stdio: ["ignore", "pipe", "pipe"] });
      childRef.current = proc;

      watchdogRef.current = setTimeout(() => {
        if (gen.current !== id) return;
        timedOut = true;
        setError("Speed test timed out");
        setPhase("");
        stopChild();
      }, 20_000);

      proc.stdout?.on("data", (chunk: Buffer) => {
        if (gen.current !== id) return;
        buffer += chunk.toString("utf8");
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const val = parseFloat(line.trim());
          if (Number.isFinite(val) && val >= 0) {
            if (next === "down") setDownload(val);
            else setUpload(val);
          }
        }
      });

      proc.stderr?.on("data", (chunk: Buffer) => {
        if (gen.current === id) stderrBuf += chunk.toString("utf8");
      });

      proc.on("error", (err) => {
        if (gen.current !== id) return;
        stopChild();
        setError(err.message || "Speed test failed");
        setPhase("");
      });

      proc.on("close", (code) => {
        if (gen.current !== id) return;
        if (watchdogRef.current) {
          clearTimeout(watchdogRef.current);
          watchdogRef.current = null;
        }
        if (childRef.current === proc) childRef.current = null;
        if (timedOut) return;
        if (code !== 0) {
          setError(stderrBuf.trim().split("\n").at(-1) || "Speed test failed");
          setPhase("");
          return;
        }
        if (next === "down") startPhase("up");
        else setPhase("");
      });
    };

    startPhase("down");
    return stopChild;
  }, [surface, runNonce]);

  useKeyboardGrab(
    surface
      ? (event: StageKeyEvent) => {
          if (event.pressed && event.key === "Escape") close();
        }
      : null,
  );

  if (!surface) return null;

  const running = phase !== "";
  const border = cardBorderWidth("menu");
  const pad = look.size.panelPad;
  const cardWidth = Math.min(look.px(420), output.width - 2 * look.px(24));
  const innerWidth = cardInnerSize(look, "menu", cardWidth, 0, pad).width;
  const tileWidth = Math.max(120, Math.floor((innerWidth - look.space.lg) / 2));
  const subtitle = running ? (phase === "down" ? "Measuring download…" : "Measuring upload…") : error ? "Failed" : "Completed";

  return (
    <>
      {outputs.map((out) => (
        <Screen key={out.name} output={out.name}>
          <Box
            x={0}
            y={0}
            width={out.width}
            height={out.height}
            fill={alpha("#000000", 0.78)}
            alignItems="center"
            justifyContent="center"
            onPointerDown={close}
            onWheel={(event) => event.stopPropagation()}
          >
            {out.name === output.name && (
              <Card
                variant="menu"
                width={cardWidth}
                padding={pad + border}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <Box width={innerWidth} flexDirection="column" gap={look.space.xl}>
                  <Box flexDirection="row" alignItems="center" gap={look.space.lg}>
                    <Box
                      width={look.px(34)}
                      height={look.px(34)}
                      flexShrink={0}
                      alignItems="center"
                      justifyContent="center"
                      radius={innerRadius(look)}
                      fill={alpha(color.accent, 0.14)}
                      border={{ width: 1, color: alpha(color.accent, 0.35) }}
                    >
                      <Icon icon="speedometer" size={16} color={color.accent} />
                    </Box>
                    <Box flexDirection="column" flexGrow={1} flexShrink={1} gap={look.px(1)}>
                      <Label role="title" weight={700} tone="bright" flexShrink={1}>
                        {surface.connection || "Speed Test"}
                      </Label>
                      <Label role="caption" color={error ? color.red : color.dim}>
                        {subtitle}
                      </Label>
                    </Box>
                  </Box>

                  <Box flexDirection="row" gap={look.space.lg}>
                    <MeterTile label="Download" value={download} live={phase === "down"} width={tileWidth} />
                    <MeterTile label="Upload" value={upload} live={phase === "up"} width={tileWidth} />
                  </Box>

                  {error !== "" && (
                    <Text font={look.font} size={look.type.caption} color={color.red} maxLines={2} width={innerWidth}>
                      {error}
                    </Text>
                  )}

                  <Box flexDirection="row" justifyContent="flex-end" gap={look.space.md}>
                    <Pressable
                      onPress={() => setRunNonce((n) => n + 1)}
                      focusable={false}
                      style={({ hovered, pressed }) => {
                        const paint = controlPaint(look, { hovered, pressed });
                        return {
                          height: look.size.control,
                          paddingX: look.space.xl,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: look.space.sm,
                          radius: innerRadius(look),
                          fill: paint.fill,
                          border: { width: 1, color: paint.border },
                          cursor: "pointer",
                          transition: { default: look.motion.control },
                        };
                      }}
                    >
                      <Icon icon="reload" size={13} tone="text" />
                      <Label role="body">Run again</Label>
                    </Pressable>
                    <Pressable
                      onPress={close}
                      focusable={false}
                      style={({ hovered, pressed }) => {
                        const paint = controlPaint(look, { hovered, pressed });
                        return {
                          height: look.size.control,
                          paddingX: look.space.xl,
                          alignItems: "center",
                          justifyContent: "center",
                          radius: innerRadius(look),
                          fill: paint.fill,
                          border: { width: 1, color: paint.border },
                          cursor: "pointer",
                          transition: { default: look.motion.control },
                        };
                      }}
                    >
                      <Label role="body">Close</Label>
                    </Pressable>
                  </Box>
                </Box>
              </Card>
            )}
          </Box>
        </Screen>
      ))}
    </>
  );
}
