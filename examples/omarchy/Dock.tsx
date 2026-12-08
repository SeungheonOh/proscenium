/**
 * The dock a phone gets. A finger has no Super key, so what the keyboard does
 * to windows is here, at the thumb: the launcher, the windows of this
 * workspace to page through (a phone shows one at a time), and closing the one
 * in view. It also keeps windows clear of the phone's on-screen keyboard.
 */

import { Box, Reserve, Screen, close, focus, useRemote } from "proscenium";
import { Pressable } from "proscenium/ui";
import type { ReactNode } from "react";
import { useWorkspaces } from "./Desk.js";
import { useSession } from "./session.js";
import { alpha, useLook } from "./style.js";
import { Icon, type GlyphName } from "./ui.js";

/** The dock's height at font size 12. */
const height = 34;

function DockButton({ icon, onPress, disabled = false, children }: { icon?: GlyphName; onPress: () => void; disabled?: boolean; children?: ReactNode }) {
  const look = useLook();
  const { color } = look;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: 0,
        height: look.px(height),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: look.space.sm,
        fill: pressed ? color.fillPressed : alpha(color.text, 0),
        transition: { default: look.motion.quick },
      })}
    >
      {/* Disabled reads as present but off: the shell's dim ink, the same at either end. */}
      {icon ? <Icon icon={icon} size={15} color={disabled ? alpha(color.text, 0.45) : color.text} transition={{ color: look.motion.quick }} /> : null}
      {children}
    </Pressable>
  );
}

export function Dock() {
  const look = useLook();
  return look.touch ? <TouchDock /> : null;
}

function TouchDock() {
  const look = useLook();
  const { output, toggle } = useSession();
  const remote = useRemote();
  const { pages, focused, canvas } = useWorkspaces();

  const { color } = look;
  const at = focused !== null ? pages.indexOf(focused) : -1;
  const step = (by: number) => {
    const next = pages[at + by];
    if (next !== undefined) focus(next);
  };
  const tall = look.px(height);

  return (
    <>
      <Reserve bottom={tall + remote.keyboardHeight} />
      <Screen>
        <Box
          y={output.height - tall - remote.keyboardHeight}
          width={output.width}
          height={tall}
          flexDirection="row"
          alignItems="center"
          fill={alpha(color.background, 0.92)}
          transition={{ y: look.motion.layout, fill: look.motion.theme }}
        >
          <DockButton icon="search" onPress={() => toggle({ kind: "launcher", mode: "apps" })} />
          <DockButton icon="chevronLeft" onPress={() => step(-1)} disabled={canvas || at <= 0} />
          <Box flexGrow={1.4} flexBasis={0} height={tall} flexDirection="row" alignItems="center" justifyContent="center" gap={look.space.md}>
            {pages.map((id) => (
              <Box
                key={id}
                width={id === focused ? look.px(16) : look.px(6)}
                height={look.px(6)}
                radius={look.px(3)}
                fill={id === focused ? color.accent : color.faint}
                transition={{ default: look.motion.layout, fill: look.motion.quick }}
              />
            ))}
          </Box>
          <DockButton icon="chevronRight" onPress={() => step(1)} disabled={canvas || at < 0 || at >= pages.length - 1} />
          <DockButton icon="close" onPress={() => focused !== null && close(focused)} disabled={canvas || at < 0} />
        </Box>
      </Screen>
    </>
  );
}
