/**
 * Notifications: what the shell has to say (a copy, a screenshot saved), as
 * cards under the bar at the screen's right, the newest on top. Each shows how
 * long it has left on a line under its text and goes when pressed. They never
 * take the keyboard. A phone has them at the bottom instead, the newest lowest:
 * its top is where the bar's popups drop and where the launcher, the menu and
 * the keys have their field, and a notice must not lie on what is being typed.
 */

import { useEffect, useState } from "react";
import { Box, Rect, Screen, translate, tween, useRemote } from "proscenium";
import { Pressable } from "proscenium/ui";
import { config } from "./config.js";
import { useInks } from "./launcher/ink.js";
import { useSession, type Notice } from "./session.js";
import { useLook, type Look } from "./style.js";
import { Card, Icon, Label } from "./ui.js";

/** How long session.tsx keeps a notice: the time its line takes to drain. */
const noticeSeconds = 4;

/** The phone's dock (Dock.tsx), which the cards stand on, at font size 12. */
const dockHeight = 34;

/** The card's border, which its content stays inside of. */
const edge = 2;

/** The line that shows a notice's time left, and its distance from the card's border below it. */
function countdown(look: Look) {
  return { line: look.px(2), below: look.px(4) };
}

/** A notice's text height: one line, or a title over a body. */
function textHeight(notice: Notice, look: Look): number {
  return notice.body === undefined ? look.px(34) : look.px(50);
}

function cardHeight(notice: Notice, look: Look): number {
  const { line, below } = countdown(look);
  return textHeight(notice, look) + line + below + 2 * edge;
}

const here = translate(0, 0);

export function Notifications() {
  const { notices, dismiss, output } = useSession();
  const look = useLook();
  const remote = useRemote();
  // Tiles keep the outer gap from the screen's edges and the bar; the cards keep it again from the tiles.
  const margin = 2 * look.px(config.gapsOut);
  const width = Math.min(look.px(320), output.width - 2 * margin);
  // Where each card is: the newest at the top, or on a phone at the bottom, over the dock and the keyboard.
  const tops = new Map<number, number>();
  let y = look.touch ? output.height - remote.keyboardHeight - look.px(dockHeight) - margin : look.barHeight + margin;
  for (const notice of [...notices].reverse()) {
    const height = cardHeight(notice, look);
    if (look.touch) y -= height;
    tops.set(notice.id, y);
    y += look.touch ? -look.space.lg : height + look.space.lg;
  }
  // Drawn oldest first: a card that arrives is over the ones still moving out of its way.
  return (
    <Screen>
      {notices.map((notice) => (
        <NoticeCard
          key={notice.id}
          notice={notice}
          x={output.width - margin - width}
          y={tops.get(notice.id)!}
          width={width}
          wait={notices.length > 1}
          onDismiss={() => dismiss(notice.id)}
        />
      ))}
    </Screen>
  );
}

interface NoticeCardProps {
  notice: Notice;
  x: number;
  y: number;
  width: number;
  /** Other cards are in the way as it arrives: it waits for them to make room. */
  wait: boolean;
  onDismiss: () => void;
}

/** How long the cards under a new one take to be out of most of its place, in seconds. */
const makeRoom = 0.16;

function NoticeCard({ notice, x, y, width, wait, onDismiss }: NoticeCardProps) {
  const look = useLook();
  const inks = useInks();
  const { motion, space } = look;
  // Only its arrival waits; once it is in, it leaves without delay.
  const [arriving, setArriving] = useState(wait);
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => setArriving(false), 1000);
    return () => clearTimeout(timer);
  }, []);
  const appear = arriving ? { ...motion.popup, delay: makeRoom } : motion.popup;
  const height = cardHeight(notice, look);
  const { line, below } = countdown(look);
  // The text's inset from the card's edge, which the line shares. A rounded card's corners take more:
  // the line runs along the straight of the edge under it, and ends as far short of where the corners
  // turn away as it is above that edge.
  const inset = Math.max(look.px(12), look.radius + below);
  return (
    <Card
      x={x}
      y={y}
      width={width}
      height={height}
      padding={edge}
      transform={here}
      // In from the edge it stands by: the right, or a phone's bottom.
      initial={{ opacity: 0, transform: look.touch ? translate(0, look.px(24)) : translate(look.px(24), 0) }}
      exit={{ opacity: 0 }}
      transition={{
        default: motion.layout,
        opacity: appear,
        transform: appear,
        fill: motion.theme,
        border: motion.theme,
      }}
    >
      <Pressable
        onPress={onDismiss}
        style={{
          flexGrow: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: space.xl,
          paddingX: inset - edge,
          paddingBottom: line + below,
        }}
      >
        {({ hovered }) => (
          <>
            {notice.icon && <Icon icon={notice.icon} size={notice.body === undefined ? 14 : 18} tone="accent" flexShrink={0} />}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} gap={space.xxs}>
              <Label tone="bright" weight={600}>
                {notice.title}
              </Label>
              {notice.body !== undefined && <Label>{notice.body}</Label>}
            </Box>
            <Icon
              icon="close"
              size={12}
              color={inks.hint}
              flexShrink={0}
              opacity={hovered ? 1 : 0}
              transition={{ opacity: motion.quick }}
            />
          </>
        )}
      </Pressable>
      {/* What is left of its time. */}
      <Rect
        position="absolute"
        x={inset}
        y={height - edge - below - line}
        width={0}
        height={line}
        fill={look.color.accent}
        initial={{ width: width - 2 * inset }}
        transition={{ width: tween(noticeSeconds, "linear"), fill: motion.theme }}
      />
    </Card>
  );
}
