/**
 * For tests: pictures of the screen on request, so a headless run can be looked at.
 *
 * With OMARCHY_SHOTS naming a directory, a file made there asks for pictures:
 *
 *   shoot-NAME            one picture, NAME.png
 *   burst-NAME-COUNT-MS   COUNT pictures MS apart, NAME-00.png, NAME-01.png, …:
 *                         the frames of a motion
 *
 * The request is removed once its pictures are written. tests/headless.sh's
 * drive files ask with `spawn touch "$OMARCHY_SHOTS/shoot-desk"`. Without the
 * variable this is nothing.
 */

import { existsSync, mkdirSync, readdirSync, unlinkSync, watch } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { useEffect } from "react";
import { encodePng, screenshot, useOutputs } from "proscenium";

const directory = process.env.OMARCHY_SHOTS;

export function DevShots() {
  const output = useOutputs()[0]?.name;

  useEffect(() => {
    if (!directory || !output) return;
    mkdirSync(directory, { recursive: true });
    const taking = new Set<string>();

    async function shoot(name: string) {
      await writeFile(join(directory!, `${name}.png`), await encodePng(await screenshot({ output })));
    }

    async function take(request: string) {
      if (taking.has(request)) return;
      taking.add(request);
      try {
        const burst = /^burst-(.+)-(\d+)-(\d+)$/.exec(request);
        if (burst) {
          const [, name, count, apart] = burst;
          const shots: { shot: ReturnType<typeof screenshot>; file: string }[] = [];
          const started = performance.now();
          for (let frame = 0; frame < Number(count); frame++) {
            const due = started + frame * Number(apart);
            const wait = due - performance.now();
            if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
            // The pixels are read now and encoded once the burst is over, so encoding takes no time from the world
            // while the motion it pictures plays.
            const stamp = Math.round(performance.now() - started);
            shots.push({ shot: screenshot({ output }), file: `${name}-${String(frame).padStart(2, "0")}-${stamp}ms.png` });
          }
          for (const { shot, file } of shots) await writeFile(join(directory!, file), await encodePng(await shot));
        } else {
          await shoot(request.slice("shoot-".length));
        }
      } catch (error) {
        console.error(`[omarchy] picture ${request}: ${(error as Error).message}`);
      } finally {
        taking.delete(request);
        try {
          unlinkSync(join(directory!, request));
        } catch {
          // Already gone.
        }
      }
    }

    const scan = () => {
      for (const name of readdirSync(directory)) {
        if ((name.startsWith("shoot-") || name.startsWith("burst-")) && existsSync(join(directory, name))) void take(name);
      }
    };
    const watcher = watch(directory, scan);
    scan();
    return () => watcher.close();
  }, [output]);

  return null;
}
