/**
 * Centered Wi-Fi share QR overlay, matching Omarchy's wifiqr plugin: floats a
 * crisp integer-pixel QR code over a dark scrim, with on-demand password reveal
 * and one-click clipboard copy.
 */

import { useEffect, useRef, useState } from "react";
import { Box, Rect, Screen, Text, useClipboard, useKeyboardGrab, useOutputs, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession, useSurfaceIs } from "./session.js";
import { alpha, useLook } from "./style.js";
import { call } from "./system/exec.js";
import { fixtures, later } from "./system/fixtures.js";
import { controlPaint, Icon, innerRadius } from "./ui.js";

interface QrData {
  iface: string;
  security: string;
  ssid: string;
  rows: string[];
  size: number;
}

function safeIface(value: string | undefined): string {
  const name = String(value ?? "").trim();
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(name) ? name : "";
}

function parseQrOutput(raw: string): QrData | null {
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .filter((line) => line !== "");
  let iface = "";
  let security = "";
  let ssid = "";
  if (lines.length > 0 && lines[0]!.startsWith("meta\t")) {
    const fields = lines.shift()!.split("\t");
    iface = safeIface(fields[1]);
    security = fields[2] ?? "";
    ssid = fields.slice(3).join("\t");
  }
  const size = lines[0]?.length ?? 0;
  if (size === 0 || size !== lines.length) return null;
  for (const row of lines) {
    if (row.length !== size || !/^[01]+$/.test(row)) return null;
  }
  return { iface, security, ssid, rows: lines, size };
}

/** Deterministic 29x29 sample QR (4-module quiet zone around a 21x21 core) for fixture previews. */
function sampleQr(ssid?: string, iface?: string): QrData {
  const margin = 4;
  const inner = 21;
  const size = inner + 2 * margin;
  const grid = Array.from({ length: size }, () => Array<number>(size).fill(0));
  const finder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (edge || core) grid[margin + oy + y]![margin + ox + x] = 1;
      }
    }
  };
  finder(0, 0);
  finder(inner - 7, 0);
  finder(0, inner - 7);
  for (let i = 8; i < inner - 8; i++) {
    grid[margin + 6]![margin + i] = i % 2 === 0 ? 1 : 0;
    grid[margin + i]![margin + 6] = i % 2 === 0 ? 1 : 0;
  }
  for (let y = 0; y < inner; y++) {
    for (let x = 0; x < inner; x++) {
      const inFinder = (x < 8 && y < 8) || (x >= inner - 8 && y < 8) || (x < 8 && y >= inner - 8);
      if (inFinder || x === 6 || y === 6) continue;
      grid[margin + y]![margin + x] = (x * 7 + y * 13 + x * y) % 3 === 0 ? 1 : 0;
    }
  }
  return {
    iface: safeIface(iface) || "wlan0",
    security: "WPA",
    ssid: ssid || "Hearth",
    rows: grid.map((row) => row.join("")),
    size,
  };
}

function QrMatrix({ rows, size }: { rows: string[]; size: number }) {
  const look = useLook();
  const moduleSize = Math.max(4, Math.floor(look.px(240) / size));
  const total = size * moduleSize;
  const cells: { x: number; y: number }[] = [];
  for (let r = 0; r < size; r++) {
    const row = rows[r]!;
    for (let c = 0; c < size; c++) {
      if (row[c] === "1") cells.push({ x: c * moduleSize, y: r * moduleSize });
    }
  }
  return (
    <Box
      width={total}
      height={total}
      radius={look.radius}
      fill="#ffffff"
      flexShrink={0}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {cells.map((cell) => (
        <Rect key={`${cell.x}:${cell.y}`} position="absolute" x={cell.x} y={cell.y} width={moduleSize} height={moduleSize} fill="#111111" />
      ))}
    </Box>
  );
}

export function WifiQr() {
  const surface = useSurfaceIs((current) => (current?.kind === "wifiqr" ? current : null));
  const look = useLook();
  const { close, notify, output } = useSession();
  const outputs = useOutputs();
  const { copy } = useClipboard();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [qr, setQr] = useState<QrData | null>(null);
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [pwError, setPwError] = useState("");
  const [copied, setCopied] = useState(false);
  const gen = useRef(0);

  useEffect(() => {
    const id = ++gen.current;
    setQr(null);
    setError("");
    setPassword("");
    setRevealed(false);
    setPwError("");
    setCopied(false);
    if (!surface) {
      setLoading(false);
      return;
    }

    const rawIface = surface.iface?.trim() ?? "";
    const validIface = safeIface(rawIface);
    if (rawIface !== "" && validIface === "") {
      setLoading(false);
      setError("Could not generate Wi-Fi QR code");
      return;
    }

    setLoading(true);
    void (async () => {
      if (fixtures) {
        await later(120);
        if (gen.current !== id) return;
        setQr(sampleQr(surface.ssid, validIface));
        setLoading(false);
        return;
      }
      const args = validIface ? ["--meta", validIface] : ["--meta"];
      const outcome = await call("omarchy-network-qr", args, 8);
      if (gen.current !== id) return;
      setLoading(false);
      const parsed = outcome.ok ? parseQrOutput(outcome.stdout) : null;
      if (!parsed) {
        setError(outcome.error || "Could not generate Wi-Fi QR code");
        return;
      }
      setQr({ ...parsed, ssid: parsed.ssid || surface.ssid || "Wi-Fi" });
    })();
  }, [surface]);

  useKeyboardGrab(
    surface
      ? (event: StageKeyEvent) => {
          if (event.pressed && event.key === "Escape") close();
        }
      : null,
  );

  if (!surface) return null;

  const title = (qr?.ssid || surface.ssid || "Wi-Fi").toUpperCase();
  const secured = Boolean(qr && qr.security !== "" && qr.security !== "nopass");
  const canReveal = Boolean(qr && qr.iface);

  async function togglePassword() {
    if (!qr || !canReveal) return;
    if (revealed) {
      setRevealed(false);
      return;
    }
    if (password !== "") {
      setRevealed(true);
      return;
    }
    const id = gen.current;
    setPwError("");
    if (fixtures) {
      await later(80);
      if (gen.current !== id) return;
      setPassword("hearth-guest-2026");
      setRevealed(true);
      return;
    }
    const outcome = await call("omarchy-network-password", [qr.iface], 5);
    if (gen.current !== id) return;
    const secret = outcome.stdout.trim();
    if (!outcome.ok || !secret) {
      setPwError(outcome.error || "Could not read Wi-Fi password");
      return;
    }
    setPassword(secret);
    setRevealed(true);
  }

  function copyPassword() {
    if (!password) return;
    copy(password);
    setCopied(true);
    notify({ icon: "copy", title: "Wi-Fi password copied", body: qr?.ssid || surface?.ssid || "" });
    const id = gen.current;
    setTimeout(() => {
      if (gen.current === id) setCopied(false);
    }, 1500);
  }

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
              <Box
                flexDirection="column"
                alignItems="center"
                gap={look.space.xxl}
                maxWidth={look.px(320)}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <Text
                  font={look.font}
                  size={look.type.caption}
                  weight={700}
                  color={alpha("#ffffff", 0.65)}
                  maxLines={1}
                  markup
                  align="center"
                >
                  {`<span letter_spacing="2048">${title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span>`}
                </Text>

                {qr && <QrMatrix rows={qr.rows} size={qr.size} />}

                {loading && (
                  <Text font={look.font} size={look.type.small} color={alpha("#ffffff", 0.6)} maxLines={1}>
                    Generating QR code…
                  </Text>
                )}

                {error !== "" && (
                  <Text font={look.font} size={look.type.small} color="#ff6b6b" maxLines={3} width={look.px(300)} align="center">
                    {error}
                  </Text>
                )}

                {qr && (
                  <Text font={look.font} size={look.type.small} color={alpha("#ffffff", 0.6)} maxLines={1}>
                    Scan to join
                  </Text>
                )}

                {qr && secured && (
                  <Box flexDirection="row" alignItems="center" gap={look.space.md}>
                    <Pressable
                      onPress={() => void togglePassword()}
                      focusable={false}
                      style={({ hovered, pressed }) => {
                        const paint = controlPaint(look, { hovered, pressed });
                        return {
                          height: look.size.control,
                          paddingX: look.size.controlPadX,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: look.space.sm,
                          radius: innerRadius(look),
                          fill: hovered || pressed ? alpha("#ffffff", pressed ? 0.2 : 0.12) : alpha("#ffffff", 0.06),
                          border: { width: 1, color: alpha("#ffffff", hovered ? 0.35 : 0.16) },
                          cursor: "pointer",
                          transition: { default: paint ? look.motion.control : look.motion.control },
                        };
                      }}
                    >
                      <Icon icon={revealed ? "eyeOff" : "eye"} size={13} color={alpha("#ffffff", 0.8)} />
                      <Text
                        font={look.font}
                        size={look.type.small}
                        color={pwError !== "" ? "#ff6b6b" : alpha("#ffffff", revealed ? 0.96 : 0.78)}
                        maxLines={1}
                      >
                        {pwError !== "" ? pwError : revealed ? password : "Show password"}
                      </Text>
                    </Pressable>
                    {revealed && password !== "" && (
                      <Pressable
                        onPress={copyPassword}
                        focusable={false}
                        style={({ hovered, pressed }) => ({
                          height: look.size.control,
                          paddingX: look.space.md,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: look.space.xs,
                          radius: innerRadius(look),
                          fill: alpha("#ffffff", pressed ? 0.2 : hovered ? 0.12 : 0.06),
                          border: { width: 1, color: alpha("#ffffff", hovered ? 0.35 : 0.16) },
                          cursor: "pointer",
                          transition: { default: look.motion.control },
                        })}
                      >
                        <Icon icon={copied ? "check" : "copy"} size={13} color={alpha("#ffffff", 0.85)} />
                        <Text font={look.font} size={look.type.caption} color={alpha("#ffffff", 0.85)} maxLines={1}>
                          {copied ? "Copied" : "Copy"}
                        </Text>
                      </Pressable>
                    )}
                  </Box>
                )}
              </Box>
            )}
          </Box>
        </Screen>
      ))}
    </>
  );
}
