/**
 * General reveal and expansion primitives for growing containers: content waits
 * for the frame to open before fading in, and fades out before the frame closes
 * around it, preventing text from spawning out of thin air outside a growing box.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, type Motion } from "proscenium";
import { after, revealAfter, useLook } from "./style.js";

interface ExpandProps {
  open: boolean;
  axis: "x" | "y";
  size: number;
  motion?: Motion;
  children: ReactNode;
}

/**
 * Expands or collapses along AXIS between 0 and SIZE while clipping children
 * cleanly inside the container. Content holds at opacity 0 until the frame has
 * started opening, and fades out quickly before the container collapses.
 */
export function Expand({ open, axis, size, motion, children }: ExpandProps) {
  const look = useLook();
  const boxMotion = motion ?? look.motion.resize;
  const mounted = useRef(false);
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    mounted.current = true;
  }, []);
  useEffect(() => {
    if (!open) {
      setSettled(false);
      return;
    }
    const timer = setTimeout(() => setSettled(true), look.reduced ? 0 : 280);
    return () => clearTimeout(timer);
  }, [open, look.reduced]);
  const sizeTransition = open ? boxMotion : after(boxMotion, look.reduced ? 0 : 0.03);

  return (
    <Box
      width={axis === "x" ? (open ? size : 0) : "100%"}
      height={axis === "y" ? (open ? size : 0) : undefined}
      flexShrink={0}
      clip={!open || !settled}
      transition={axis === "x" ? { width: sizeTransition } : { height: sizeTransition }}
    >
      {open && (
        <Box
          key="expand-content"
          width={axis === "x" ? size : "100%"}
          height={axis === "y" ? size : undefined}
          flexDirection={axis === "x" ? "row" : "column"}
          flexShrink={0}
          initial={mounted.current ? { opacity: 0 } : undefined}
          exit={{ opacity: 0, transition: look.motion.contentOut }}
          transition={{ opacity: revealAfter(look, boxMotion, 0.42) }}
        >
          {children}
        </Box>
      )}
    </Box>
  );
}

interface RevealSlotProps {
  contentKey: string | number;
  width: number;
  height?: number;
  align?: "start" | "center";
  motion?: Motion;
  /** Keep initial mount visible immediately so an opening Card doesn't double-fade. */
  initialImmediate?: boolean;
  children: ReactNode;
}

/**
 * A clipped slot whose container dimensions animate smoothly while keyed
 * content swaps: outgoing content fades out fast, and incoming content waits
 * until the container has expanded before fading in.
 */
export function RevealSlot({
  contentKey,
  width,
  height,
  align = "start",
  motion,
  initialImmediate = true,
  children,
}: RevealSlotProps) {
  const look = useLook();
  const boxMotion = motion ?? look.motion.resize;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const animateIn = mounted.current || !initialImmediate;

  return (
    <Box
      width={width}
      height={height}
      flexShrink={0}
      clip
      transition={{ width: boxMotion, height: boxMotion }}
    >
      <Box
        key={contentKey}
        position={height !== undefined ? "absolute" : "relative"}
        x={0}
        y={0}
        width={width}
        height={height}
        flexShrink={0}
        flexDirection="column"
        justifyContent={align === "center" ? "center" : "flex-start"}
        initial={animateIn ? { opacity: 0 } : undefined}
        exit={{ opacity: 0, transition: look.motion.contentOut }}
        transition={{ opacity: revealAfter(look, boxMotion, 0.42) }}
      >
        {children}
      </Box>
    </Box>
  );
}
