import { useEffect, useState } from "react";
import { Rect, translate } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useSession } from "../session.js";
import { alpha, useLook, type Look } from "../style.js";
import { stopRecording, useCapture } from "../system/capture.js";
import { pad2 } from "../system/store.js";
import { innerRadius, Label } from "../ui.js";

const pulseAnimation = {
  opacity: [1, 0.35, 1],
  duration: 1.4,
  iterations: Infinity,
  ease: "ease-in-out" as const,
};

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${pad2(Math.floor(seconds % 60))}`;
}

export const recordingChipWidth = (look: Look): number => look.px(62);

export function RecordingChip() {
  const { recording } = useCapture();
  return <>{recording && <Chip key="recording" startedAt={recording.startedAt} />}</>;
}

function Chip({ startedAt }: { startedAt: number }) {
  const session = useSession();
  const look = useLook();
  const [, tick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const elapsed = Math.max(0, Date.now() - startedAt);
      timer = setTimeout(() => {
        tick((count) => count + 1);
        schedule();
      }, 1000 - (elapsed % 1000) + 15);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [startedAt]);
  const height = look.barHeight - 2 * look.px(4);
  const light = look.px(8);
  return (
    <Pressable
      onPress={() => void stopRecording(session)}
      style={({ hovered }) => ({
        width: recordingChipWidth(look),
        height,
        flexShrink: 0,
        radius: innerRadius(look),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.md,
        cursor: "pointer",
        fill: hovered ? look.color.red : alpha(look.color.red, 0.24),
        border: { width: look.size.barChipBorder, color: hovered ? look.color.red : alpha(look.color.red, 0.8) },
        initial: { opacity: 0, transform: translate(0, -look.px(8)) },
        exit: { opacity: 0, transform: translate(0, -look.px(8)), transition: look.motion.popupOut },
        transition: {
          default: look.motion.control,
          opacity: look.motion.popupIn,
          transform: look.motion.popupIn,
        },
      })}
    >
      {({ hovered }) => (
        <>
          <Rect
            width={light}
            height={light}
            radius={hovered ? 1 : light / 2}
            fill={hovered ? look.color.onAccent : look.color.red}
            animate={hovered || look.reduced ? undefined : pulseAnimation}
            interactive={false}
            transition={{ default: look.motion.control }}
          />
          <Label role="small" color={hovered ? look.color.onAccent : look.color.bright} weight={600}>
            {hovered ? "Stop" : clock((performance.now() - startedAt) / 1000)}
          </Label>
        </>
      )}
    </Pressable>
  );
}
