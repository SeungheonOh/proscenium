/**
 * Omarchy's ConfirmDialog (shell/Ui/ConfirmDialog.qml): a question in place of
 * the card that asked it, which steps back while it is asked (Overlay's
 * `over`) and comes back as it was when it is answered, with Cancel and the
 * action side by side. Cancel is chosen to begin with, as every action asked
 * about is one that cannot be taken back: Return answers what is chosen,
 * Escape no; Left, Right, h, l and Tab move between the two. A destructive
 * action is red.
 */

import { useState } from "react";
import { Box, Rect, scale, Text, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useEscape, useLeaving, type OverlayFrame } from "./launcher/Overlay.js";
import { alpha, useLook } from "./style.js";
import { Card, cardBorderWidth, cardInnerSize, controlPaint, innerRadius, rowInk } from "./ui.js";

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
  /** Tab or Shift+Tab, which the search line hands on (Overlay's Field `onTab`); true while one is asked. */
  tab: () => boolean;
  /** The dialog over a card at FRAME, for Overlay's `over`. */
  view: (frame: OverlayFrame) => React.ReactNode;
}

/** Asks a question over a card, and holds the keys while it waits. */
export function useConfirm(): Confirm {
  const [question, setQuestion] = useState<Question | null>(null);
  // 0 is Cancel, 1 the action.
  const [choice, setChoice] = useState(0);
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
      setChoice(0);
      setQuestion(next);
    },
    key,
    tab: () => {
      if (!question) return false;
      setChoice((was) => 1 - was);
      return true;
    },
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
 * and popupOut), centred where the card that asked it was, over the overlay's
 * own scrim. A press beside it, where that card was, answers no.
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
        fill={alpha(color.background, 0)}
        onPointerDown={(event) => {
          event.stopPropagation();
          onAnswer(false);
        }}
      />
      <Card
        variant="menu"
        width={width}
        padding={pad + cardBorderWidth("menu")}
        transform={shown}
        initial={{ opacity: 0, transform: away }}
        exit={{ opacity: 0, transform: away, transition: motion.popupOut }}
        transition={{ default: come, fill: motion.theme, border: motion.theme }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Text
          font={look.font}
          size={look.type.title}
          color={color.text}
          width={cardInnerSize(look, "menu", width, 0, pad).width}
          maxLines={4}
          transition={{ color: motion.theme }}
        >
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
 * rest; chosen (the keyboard's, or under the pointer), the selected state of
 * every list, the hover wash and the text in the accent, or in the theme's red
 * for a destructive action, with its line in the same ink, so which of the two
 * Return answers reads at a glance. Held, it gives to 0.97.
 */
function Choice({ label, selected, destructive, onHover, onPress }: ChoiceProps) {
  const look = useLook();
  const { color } = look;
  const ink = selected ? (destructive ? color.urgent : rowInk(look, { selected })) : color.text;
  return (
    <Pressable
      onPress={onPress}
      onHoverChange={(hovered) => hovered && onHover()}
      style={({ pressed }) => {
        const paint = controlPaint(look, { hovered: selected, pressed, danger: destructive });
        return {
          width: look.px(88),
          height: look.size.control,
          alignItems: "center",
          justifyContent: "center",
          radius: innerRadius(look),
          fill: paint.fill,
          border: { width: 1, color: selected ? ink : paint.border },
          cursor: "pointer",
          transform: scale(paint.scale),
          transition: { default: look.motion.control, transform: look.motion.press },
        };
      }}
    >
      <Text font={look.font} size={look.type.body} color={ink} transition={{ color: look.motion.theme }}>
        {label}
      </Text>
    </Pressable>
  );
}
