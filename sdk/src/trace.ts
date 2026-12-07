// PROSCENIUM_TRACE_DIRECTOR=MS, for measuring: logs each time the director's
// event loop is held up MS or longer, with what it handled meanwhile, and
// each commit whose layout or sending takes that long. Times are seconds on
// the monotonic clock the compositor's PROSCENIUM_TRACE_ANIM lines use, so
// the two logs line up. Off, it costs a comparison per message.

const setting = Number(process.env.PROSCENIUM_TRACE_DIRECTOR);
/** Milliseconds a stall must last to be logged; 0 when tracing is off. */
export const traceThreshold = Number.isFinite(setting) && setting > 0 ? setting : 0;

/** Seconds on CLOCK_MONOTONIC, the compositor's clock. */
export function monotonic(): number {
  return Number(process.hrtime.bigint()) / 1e9;
}

/**
 * PROSCENIUM_TRACE_ANIM=1, as the compositor reads it: the director logs when it reads each
 * event, when its handlers have run, and when each commit renders and is sent, on the same
 * clock as the compositor's trace, so one input can be followed from the device to the frame.
 */
export const traceMotion = process.env.PROSCENIUM_TRACE_ANIM === "1";

export function trace(message: string, at = monotonic()): void {
  console.error(`[stage] trace: ${message} at=${at.toFixed(4)}`);
}

const probeMs = 4;
let handled: string[] = [];
let probing = false;

/** Note what the loop handles, so a stall can say what held it. */
export function traceNote(what: string): void {
  if (!traceThreshold) return;
  if (handled.length < 16) handled.push(what);
  else if (handled.length === 16) handled.push("...");
  startProbe();
}

/** Time a step of a commit, logging it when it takes the threshold or longer. */
export function traceStep<T>(what: string, step: () => T): T {
  if (!traceThreshold) return step();
  const started = performance.now();
  try {
    return step();
  } finally {
    const took = performance.now() - started;
    if (took >= traceThreshold) trace(`${what} took ${took.toFixed(1)} ms`);
  }
}

/** A timer every few milliseconds, late by however long the loop was held up. */
function startProbe(): void {
  if (probing) return;
  probing = true;
  let expected = performance.now() + probeMs;
  const tick = () => {
    const now = performance.now();
    const late = now - expected;
    if (late >= traceThreshold) {
      trace(`loop stalled ${late.toFixed(1)} ms handling ${handled.join(", ") || "nothing noted"}`,
            monotonic() - late / 1000);
    }
    handled = [];
    expected = now + probeMs;
    setTimeout(tick, probeMs).unref();
  };
  setTimeout(tick, probeMs).unref();
}
