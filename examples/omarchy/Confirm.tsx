/**
 * Omarchy's ConfirmDialog (shell/Ui/ConfirmDialog.qml): a question over the
 * card that asked it, which goes dark under it, with Cancel and the action
 * side by side. The action is chosen to begin with, so Return answers yes and
 * Escape no; Left, Right, h, l and Tab move between the two. A destructive
 * action is red.
 */

import { useState } from "react";
import { Box, Rect, scale, Text, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useEscape, useLeaving, type OverlayFrame } from "./launcher/Overlay.js";
import { alpha, useLook } from "./style.js";
import { Card, rowInk } from "./ui.js";

export interface Question {
  message: string;
  /** The action's button: "Logout", "Delete", … */
  confirm: string;
  run: () => void;
}

export interface Confirm {
  /** The question asked, while it waits for its answer. */
  question: Question | null;
  ask: (question: Question) => void;
  /** A key for the question; true while one is asked, so nothing else types. */
  key: (event: StageKeyEvent) => boolean;
  /** The dialog over a card at FRAME, for Overlay's `over`. */
  view: (frame: OverlayFrame) => React.ReactNode;
}

/** Asks a question over a card, and holds the keys while it waits. */
export function useConfirm(): Confirm {
  const [question, setQuestion] = useState<Question | null>(null);
  // 0 is Cancel, 1 the action.
  const [choice, setChoice] = useState(1);
  const answer = (yes: boolean) => {
    const asked = question;
    setQuestion(null);
    if (yes) asked?.run();
  };
  useEscape(() => {
    if (!question) return false;
    answer(false);
    return true;
  });
  const key = (event: StageKeyEvent) => {
    if (!question) return false;
    const { key: name, text } = event;
    if (name === "Escape") answer(false);
    else if (["Left", "Right", "Tab", "ISO_Left_Tab", "KP_Left", "KP_Right"].includes(name) || text === "h" || text === "l") {
      setChoice((was) => 1 - was);
    } else if (name === "Return" || name === "KP_Enter") answer(choice === 1);
    return true;
  };
  return {
    question,
    ask: (next) => {
      setChoice(1);
      setQuestion(next);
    },
    key,
    view: (frame) =>
      question && <Dialog key="confirm" frame={frame} question={question} choice={choice} onChoose={setChoice} onAnswer={answer} />,
  };
}

interface DialogProps {
  frame: OverlayFrame;
  question: Question;
  choice: number;
  onChoose: (choice: number) => void;
  onAnswer: (yes: boolean) => void;
}

const shown = scale(1);
const away = scale(0.97);

/**
 * The question as a card of the family: the 2-pixel edge and the glass of every
 * card (config.glass), coming and going as every card does (look.motion.popupIn
 * and popupOut), over the scrim's own color laid on the card that asked.
 */
function Dialog({ frame, question, choice, onChoose, onAnswer }: DialogProps) {
  const look = useLook();
  const leaving = useLeaving();
  const { color, motion } = look;
  const pad = look.size.panelPad;
  const width = Math.min(frame.width - look.px(32), look.px(370));
  const come = leaving ? motion.popupOut : motion.popupIn;
  return (
    <Box
      position="absolute"
      x={frame.x}
      y={frame.y}
      width={frame.width}
      height={frame.height}
      alignItems="center"
      justifyContent="center"
      interactive={!leaving}
    >
      <Rect
        position="absolute"
        x={0}
        y={0}
        width={frame.width}
        height={frame.height}
        radius={look.radius}
        fill={color.scrim}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transition: motion.popupOut }}
        transition={{ default: come, fill: motion.theme }}
        onPointerDown={(event) => {
          event.stopPropagation();
          onAnswer(false);
        }}
      />
      <Card
        variant="menu"
        width={width}
        padding={pad}
        transform={shown}
        initial={{ opacity: 0, transform: away }}
        exit={{ opacity: 0, transform: away, transition: motion.popupOut }}
        transition={{ default: come, fill: motion.theme, border: motion.theme }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Text font={look.font} size={look.type.title} color={color.text} width={width - 2 * pad} maxLines={4}>
          {question.message}
        </Text>
        <Box height={look.px(20)} flexShrink={0} />
        <Box flexDirection="row" justifyContent="flex-end" gap={look.space.lg}>
          {["Cancel", question.confirm].map((label, index) => (
            <Choice
              key={index}
              label={label}
              selected={choice === index}
              destructive={index === 1}
              onHover={() => onChoose(index)}
              onPress={() => onAnswer(index === 1)}
            />
          ))}
        </Box>
      </Card>
    </Box>
  );
}

interface ChoiceProps {
  label: string;
  selected: boolean;
  destructive: boolean;
  onHover: () => void;
  onPress: () => void;
}

/**
 * A button of the dialog: 88 wide, a control's height, its label in the body
 * size, drawn as every button is (ui.tsx's Button): the 4% wash and hairline at
 * rest; chosen, the hover wash with its lighter line, the text in the accent, or
 * in the theme's red for a destructive action. Held, it gives to 0.97.
 */
function Choice({ label, selected, destructive, onHover, onPress }: ChoiceProps) {
  const look = useLook();
  const { color } = look;
  const ink = selected ? (destructive ? color.urgent : rowInk(look, { selected })) : color.text;
  return (
    <Pressable
      onPress={onPress}
      onHoverChange={(hovered) => hovered && onHover()}
      style={({ pressed }) => ({
        width: look.px(88),
        height: look.size.control,
        alignItems: "center",
        justifyContent: "center",
        radius: look.radius,
        fill: pressed ? color.fillPressed : selected ? color.fillHover : color.fill,
        border: { width: 1, color: selected ? (destructive ? alpha(color.urgent, 0.56) : color.lineHover) : color.line },
        cursor: "pointer",
        transform: scale(pressed ? 0.97 : 1),
        transition: { default: look.motion.control, transform: look.motion.press },
      })}
    >
      <Text font={look.font} size={look.type.body} color={ink} transition={{ color: look.motion.quick }}>
        {label}
      </Text>
    </Pressable>
  );
}
