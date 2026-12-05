/**
 * Isolated System Telemetry (with 24-sample live sparkline history)
 * & Rice-Synced Terminal / App Launchers.
 *
 * `useMetrics()` lives ONLY in isolated `memo` leaves (bar pill & System Monitor
 * popover) so the desktop root never re-renders on telemetry ticks.
 */

import { readFileSync } from "node:fs";
import { cpus, hostname, loadavg, release, uptime } from "node:os";
import { useEffect, useState } from "react";
import { launch } from "proscenium";
import type { FootTheme } from "./themes.js";

export interface SystemMetrics {
  cpu: number;
  mem: number;
  memUsedGb: string;
  memTotalGb: string;
  load1: string;
  load5: string;
  cores: number;
  uptimeStr: string;
  cpuHistory: readonly number[];
  memHistory: readonly number[];
}

function readCpuTimes(): { idle: number; total: number } {
  try {
    const line = readFileSync("/proc/stat", "utf8").split("\n")[0] ?? "";
    const parts = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = (parts[3] ?? 0) + (parts[4] ?? 0);
    const total = parts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    return { idle, total };
  } catch {
    return { idle: 0, total: 1 };
  }
}

function readMemory(): { pct: number; usedGb: string; totalGb: string } {
  try {
    const raw = readFileSync("/proc/meminfo", "utf8");
    const totalKb = Number(/MemTotal:\s+(\d+)/.exec(raw)?.[1] ?? 1);
    const availKb = Number(/MemAvailable:\s+(\d+)/.exec(raw)?.[1] ?? 0);
    const usedKb = Math.max(0, totalKb - availKb);
    return {
      pct: Math.round((usedKb / Math.max(totalKb, 1)) * 100),
      usedGb: (usedKb / (1024 * 1024)).toFixed(1),
      totalGb: (totalKb / (1024 * 1024)).toFixed(0),
    };
  } catch {
    return { pct: 0, usedGb: "0.0", totalGb: "0" };
  }
}

export function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

// Module-level shared sampler so opening/closing the Telemetry popover starts
// with real populated sparkline history rather than flat zeros!
const HIST_LEN = 24;
let sharedPrevCpu = readCpuTimes();
const initMem = readMemory();
const initLoads = loadavg();
let sharedMetrics: SystemMetrics = {
  cpu: 0,
  mem: initMem.pct,
  memUsedGb: initMem.usedGb,
  memTotalGb: initMem.totalGb,
  load1: (initLoads[0] ?? 0).toFixed(2),
  load5: (initLoads[1] ?? 0).toFixed(2),
  cores: cpus().length,
  uptimeStr: formatUptime(uptime()),
  cpuHistory: Array(HIST_LEN).fill(2),
  memHistory: Array(HIST_LEN).fill(initMem.pct),
};
const listeners = new Set<(m: SystemMetrics) => void>();
let pollHandle: ReturnType<typeof setInterval> | null = null;

function sampleNow() {
  const now = readCpuTimes();
  const dt = Math.max(1, now.total - sharedPrevCpu.total);
  const di = Math.max(0, now.idle - sharedPrevCpu.idle);
  sharedPrevCpu = now;
  const cpu = Math.max(0, Math.min(100, Math.round(((dt - di) / dt) * 100)));
  const mem = readMemory();
  const loads = loadavg();
  sharedMetrics = {
    cpu,
    mem: mem.pct,
    memUsedGb: mem.usedGb,
    memTotalGb: mem.totalGb,
    load1: (loads[0] ?? 0).toFixed(2),
    load5: (loads[1] ?? 0).toFixed(2),
    cores: cpus().length,
    uptimeStr: formatUptime(uptime()),
    cpuHistory: [...sharedMetrics.cpuHistory.slice(1), cpu],
    memHistory: [...sharedMetrics.memHistory.slice(1), mem.pct],
  };
  for (const fn of listeners) fn(sharedMetrics);
}

export function useMetrics(): SystemMetrics {
  const [m, setM] = useState<SystemMetrics>(sharedMetrics);
  useEffect(() => {
    listeners.add(setM);
    if (!pollHandle) {
      sampleNow();
      pollHandle = setInterval(sampleNow, 2500);
    }
    return () => {
      listeners.delete(setM);
      if (listeners.size === 0 && pollHandle) {
        clearInterval(pollHandle);
        pollHandle = null;
      }
    };
  }, []);
  return m;
}

function footColorOverrides(t: FootTheme): string[] {
  const out = [
    "-o", "csd.preferred=none",
    "-o", "csd.size=0",
    "-o", "csd.border-width=0",
    "-o", "main.font=DejaVu Sans Mono:size=10.5",
    "-o", "main.pad=18x14",
    "-o", "colors.alpha=0.96",
    "-o", `colors.background=${t.bg}`,
    "-o", `colors.foreground=${t.fg}`,
    "-o", `colors.cursor=${t.cursorFg} ${t.cursorBg}`,
    "-o", `colors.selection-background=${t.accent}`,
    "-o", `colors.selection-foreground=${t.bg}`,
  ];
  t.ansi.forEach((c, i) => out.push("-o", `colors.regular${i}=${c}`));
  t.bright.forEach((c, i) => out.push("-o", `colors.bright${i}=${c}`));
  return out;
}

/**
 * Clean, understated fastfetch-style welcome screen (authentic Linux rice style,
 * real live system info + palette color blocks, immediately ready bash prompt).
 */
function buildShellBanner(riceName: string, themeName: string): string {
  const host = hostname();
  const kern = release().split("-")[0] ?? release();
  const up = formatUptime(uptime());
  const mem = readMemory();
  return [
    "clear",
    `printf "\\n  \\033[1;34m%s\\033[0m@\\033[1;35m%s\\033[0m\\n" "$USER" "${host}"`,
    `printf "  \\033[2m──────────────────────────────\\033[0m\\n"`,
    `printf "  \\033[1;36mshell\\033[0m    %s · %s\\n" "${riceName}" "${themeName}"`,
    `printf "  \\033[1;36mkernel\\033[0m   Linux %s\\n" "${kern}"`,
    `printf "  \\033[1;36mwm\\033[0m       Proscenium (wlroots)\\n"`,
    `printf "  \\033[1;36mmemory\\033[0m   %s / %s GiB (%s%%)\\n" "${mem.usedGb}" "${mem.totalGb}" "${mem.pct}"`,
    `printf "  \\033[1;36muptime\\033[0m   %s\\n\\n" "${up}"`,
    `printf "  \\033[41m   \\033[42m   \\033[43m   \\033[44m   \\033[45m   \\033[46m   \\033[0m\\n\\n"`,
    `printf "  \\033[2mAlt+M\\033[0m Rice  \\033[2mSuper+I\\033[0m Canvas  \\033[2mSuper+E\\033[0m Room\\n\\n"`,
    "exec bash -i",
  ].join("; ");
}

export function spawnTerminal(
  foot: FootTheme,
  riceName: string,
  themeName: string,
  appId = "omarchy.term",
): void {
  const script = buildShellBanner(riceName, themeName);
  launch([
    "foot",
    "-a", appId,
    "-T", `foot — ${themeName}`,
    ...footColorOverrides(foot),
    "--", "bash", "-c", script,
  ]);
}

export function spawnHtop(foot: FootTheme): void {
  launch([
    "foot",
    "-a", "omarchy.htop",
    "-T", "htop · System Monitor",
    ...footColorOverrides(foot),
    "--", "htop",
  ]);
}

export function spawnScratchpad(foot: FootTheme): void {
  const script = [
    "clear",
    `printf "\\n  \\033[1;35mScratchpad\\033[0m  \\033[2mSuper+S to toggle\\033[0m\\n\\n"`,
    "exec bash -i",
  ].join("; ");
  launch([
    "foot",
    "-a", "omarchy.scratchpad",
    "-T", "Scratchpad",
    ...footColorOverrides(foot),
    "--", "bash", "-c", script,
  ]);
}

export function spawnGui(exec: string): void {
  const clean = exec
    .replace(/%[fFuUdDnNickvm]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return;
  launch(["sh", "-c", clean]);
}
