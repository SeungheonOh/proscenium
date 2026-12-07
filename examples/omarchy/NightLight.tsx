/**
 * The night light: a full-screen shader that warms what lies beneath it, as
 * hyprsunset warms Omarchy's desktop.
 */

import { useMemo, useRef } from "react";
import { instant, paintShader, Rect, Screen, tween } from "proscenium";
import { useCapture } from "./Capture.js";
import { nightTint, useSession } from "./session.js";
import { useLook } from "./style.js";

const warmth = paintShader({
  uniforms: { amount: 1, warm: 4 },
  reads: { backdrop: true },
  gate: "amount",
  source: `
vec4 paint(vec2 position) {
  vec3 seen = backdrop(position).rgb;
  return vec4(seen * mix(vec3(1.0), warm.rgb, amount), 1.0);
}
`,
});

const eased = tween(0.6, "ease-in-out");

/** The night light over everything the shell draws: mounted last. */
export function NightLight() {
  const { night, output } = useSession();
  const look = useLook();
  const { bare } = useCapture();
  // Lifted for a picture and put back at once; changed by hand, it eases smoothly.
  const lifted = useRef(false);
  const jump = bare || lifted.current || look.reduced;
  lifted.current = bare;
  const amount = bare || !night.on ? 0 : 1;
  // Keeps the last warmth color while fading off rather than shifting hue on exit.
  const [red, green, blue] = nightTint({ ...night, on: true });
  const shader = useMemo(
    () => ({ id: "warmth", shader: warmth, uniforms: { amount, warm: [red, green, blue, 1] as const }, transition: jump ? instant : eased }),
    [amount, red, green, blue, jump],
  );
  return (
    <Screen>
      <Rect width={output.width} height={output.height} interactive={false} shaders={[shader]} />
    </Screen>
  );
}
