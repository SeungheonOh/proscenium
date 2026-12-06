/**
 * How a change of what the screen shows looks: config.ts's `workspaceEffect`
 * for going from one workspace to another, and `canvasEffect` for going out to
 * the canvas and back.
 *
 * The plain ones, the slide and the zoom, are the camera's flight and nothing
 * else: this draws nothing for them. The others are played over that flight,
 * once for each change: a paint over the whole output, under the bar, that
 * shows what is behind it through the effect: one of shaders.ts's (`glitch`,
 * `pixel`, `dither`, `warp`, `dots` and the rest; `SwitchEffect` there names
 * them all), or GLSL written in the config itself. The compositor plays it on its
 * own frame clock, with no word from here while it runs. It starts and ends on
 * the untouched picture, and between changes it waits behind its gate, where
 * it costs nothing and asks for no frame.
 */

import { useMemo, useRef } from "react";
import { Rect, Screen, type Animation, type Shading } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { useCanvas } from "./Canvas.js";
import { config } from "./config.js";
import { switchCrest, switchKind, switchShading } from "./shaders.js";
import { effectSpeed, shaderError } from "./effects.js";
import { useSession } from "./session.js";
import { useLook } from "./style.js";

/** A change being played, or the last one played. */
interface Play {
  /** Which of the two effects: also the id of its use on the node. */
  kind: "workspace" | "canvas";
  /** The way the camera travels across the screen. */
  aim: readonly [number, number];
  /** Out to the canvas (1), back from it (-1), or neither (0). */
  leap: number;
  /** Where in its play it started: 0, unless it took over from one still playing. */
  from: number;
  /** How long a whole play takes, in seconds. */
  seconds: number;
  startedAt: number;
  /** Which play it is: a new one plays anew. */
  count: number;
}

/** Where a play that is AT of the way through is taken up again, so the change that interrupts it starts as strong as it left off. */
function takenUp(at: number): number {
  if (at >= 1) return 0;
  return at < switchCrest ? at : (switchCrest * (1 - at)) / (1 - switchCrest);
}

export function SwitchEffects() {
  const { activeRoom, rectOf, focusOutput } = useMeta();
  const { room: canvasRoom } = useCanvas();
  const look = useLook();
  const { notify } = useSession();
  // Read as this renders, so a saved config.ts is followed at once.
  const workspace = switchKind(process.env.OMARCHY_WORKSPACE_EFFECT ?? config.workspaceEffect);
  const canvas = switchKind(process.env.OMARCHY_CANVAS_EFFECT ?? config.canvasEffect);

  const last = useRef(activeRoom);
  const play = useRef<Play | null>(null);
  if (last.current !== activeRoom) {
    const from = last.current;
    last.current = activeRoom;
    // Not the first workspace coming on screen as the shell starts: only a change from one place to another.
    if (from !== null && activeRoom !== null && canvasRoom !== null) {
      const crossing = from === canvasRoom || activeRoom === canvasRoom;
      const effect = crossing ? canvas : workspace;
      const [here, there] = [rectOf(from), rectOf(activeRoom)];
      const travel = crossing ? 1 : Math.hypot(there.x - here.x, there.y - here.y);
      if (effect && travel > 0) {
        const now = performance.now();
        const before = play.current;
        play.current = {
          kind: crossing ? "canvas" : "workspace",
          aim: crossing ? [1, 0] : [(there.x - here.x) / travel, (there.y - here.y) / travel],
          leap: crossing ? (activeRoom === canvasRoom ? 1 : -1) : 0,
          from: before ? takenUp(before.from + (now - before.startedAt) / 1000 / before.seconds) : 0,
          seconds: effect.seconds / effectSpeed(config),
          startedAt: now,
          count: (before?.count ?? 0) + 1,
        };
      }
    }
  }

  const { kind, aim, leap, from, seconds, startedAt, count } = play.current ?? { kind: null, aim: null, leap: 1, from: 0, seconds: 0, startedAt: 0, count: 0 };
  const uses = useMemo(() => {
    const uses: Shading[] = [];
    if (workspace) uses.push(switchShading(look, workspace.shader, "workspace", kind === "workspace" && aim ? aim : [1, 0], 0));
    if (canvas) uses.push(switchShading(look, canvas.shader, "canvas", [1, 0], kind === "canvas" ? leap : 1));
    return uses;
  }, [look, workspace?.shader, canvas?.shader, kind, aim, leap]);

  if (!focusOutput || uses.length === 0) return null;
  // The play: `go` from where it starts to the end, in even time; over, the use is back at 0 and behind its gate.
  const live = kind !== null && uses.some((use) => use.id === kind) && performance.now() - startedAt < seconds * 1000 + 250;
  const animate: Animation | undefined = live
    ? { shaders: { [kind]: { go: [from, 1] } }, duration: seconds * (1 - from), ease: "linear", key: count }
    : undefined;
  return (
    <Screen output={focusOutput.name}>
      <Rect
        width={focusOutput.width}
        height={focusOutput.height}
        interactive={false}
        shaders={uses}
        animate={animate}
        // A shader written in the config that does not compile: the change is then the plain one.
        onError={({ message }) => notify({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
      />
    </Screen>
  );
}
