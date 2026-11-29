// Sentinel-buffer IME bridge, mobile keyboard diffing, and latched-modifier chord mapping.

import type { ModifierName } from "./input.js";
import { EVDEV_KEYS } from "./protocol.js";

// Two zero-width spaces keep mobile soft keyboards (Gboard, Samsung Keyboard, iOS Safari)
// from seeing an empty textarea, which preserves reliable Backspace & swipe-typing events.
export const IME_SENTINEL = "\u200B\u200B";

const CHAR_CODE_NAMES: Record<string, string> = {
  " ": "Space",
  "-": "Minus",
  _: "Minus",
  "=": "Equal",
  "+": "Equal",
  "[": "BracketLeft",
  "{": "BracketLeft",
  "]": "BracketRight",
  "}": "BracketRight",
  "\\": "Backslash",
  "|": "Backslash",
  ";": "Semicolon",
  ":": "Semicolon",
  "'": "Quote",
  '"': "Quote",
  "`": "Backquote",
  "~": "Backquote",
  ",": "Comma",
  "<": "Comma",
  ".": "Period",
  ">": "Period",
  "/": "Slash",
  "?": "Slash",
};

export function charToEvdevCode(ch: string): number | null {
  if (!ch || ch.length !== 1) return null;
  if (/^[a-zA-Z]$/.test(ch)) {
    return EVDEV_KEYS[`Key${ch.toUpperCase()}`] ?? null;
  }
  if (/^[0-9]$/.test(ch)) {
    return EVDEV_KEYS[`Digit${ch}`] ?? null;
  }
  const codeName = CHAR_CODE_NAMES[ch];
  return codeName ? (EVDEV_KEYS[codeName] ?? null) : null;
}

export interface ImeOutputSink {
  sendText(text: string): void;
  sendKey(pressed: boolean, code: number): void;
  sendShortcut(codeNames: string[]): void;
  hasNonShiftModifier(): boolean;
  isShiftModifierActive(): boolean;
  isModifierActive?(mod: ModifierName): boolean;
  consumeOneshot(): void;
}

export interface ImeKeyEventLike {
  key: string;
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

const SPECIAL_KEY_CODES: Record<string, string> = {
  Backspace: "Backspace",
  Delete: "Delete",
  Enter: "Enter",
  Tab: "Tab",
  Escape: "Escape",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Insert: "Insert",
  F1: "F1",
  F2: "F2",
  F3: "F3",
  F4: "F4",
  F5: "F5",
  F6: "F6",
  F7: "F7",
  F8: "F8",
  F9: "F9",
  F10: "F10",
  F11: "F11",
  F12: "F12",
};

export function diffTextDelta(
  prev: string,
  next: string,
): { backspaces: number; insert: string } {
  const prevChars = Array.from(prev);
  const nextChars = Array.from(next);
  let prefix = 0;
  const limit = Math.min(prevChars.length, nextChars.length);
  while (prefix < limit && prevChars[prefix] === nextChars[prefix]) {
    prefix++;
  }
  return {
    backspaces: prevChars.length - prefix,
    insert: nextChars.slice(prefix).join(""),
  };
}

export class ImeTextBridge {
  private composing = false;
  private composedText = "";
  private pendingDeleteWord = false;
  private readonly sink: ImeOutputSink;

  constructor(sink: ImeOutputSink) {
    this.sink = sink;
  }

  initialValue(): string {
    return IME_SENTINEL;
  }

  isComposing(): boolean {
    return this.composing;
  }

  onCompositionStart(): void {
    this.composing = true;
    this.composedText = "";
  }

  onCompositionUpdate(value: string): void {
    if (!this.composing) return;
    this.flushCompositionDelta(value);
  }

  onCompositionEnd(value: string): string {
    this.composing = false;
    this.flushCompositionDelta(value);
    this.composedText = "";
    return IME_SENTINEL;
  }

  onBeforeInput(
    inputType: string,
    data?: string | null,
  ): { handled: boolean; nextValue?: string } {
    if (this.composing) return { handled: false };
    if (inputType === "deleteWordBackward") {
      this.pendingDeleteWord = true;
      return { handled: false };
    }
    if (inputType === "insertFromPaste" && data) {
      this.sink.sendText(data);
      this.sink.consumeOneshot();
      return { handled: true, nextValue: IME_SENTINEL };
    }
    if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
      this.sink.sendShortcut(["Enter"]);
      this.sink.consumeOneshot();
      return { handled: true, nextValue: IME_SENTINEL };
    }
    if (inputType === "deleteContentForward") {
      this.sink.sendShortcut(["Delete"]);
      this.sink.consumeOneshot();
      return { handled: true, nextValue: IME_SENTINEL };
    }
    return { handled: false };
  }

  onInput(value: string): string | null {
    if (this.composing) {
      this.flushCompositionDelta(value);
      return null;
    }
    this.flushValue(value);
    return IME_SENTINEL;
  }

  onKeyDown(e: ImeKeyEventLike): { handled: boolean } {
    if (this.composing || e.isComposing || e.key === "Process" || e.key === "Unidentified") {
      return { handled: false };
    }

    const specialName = SPECIAL_KEY_CODES[e.key] ?? SPECIAL_KEY_CODES[e.code];
    const hasHardwareMod = e.ctrlKey || e.altKey || e.metaKey;
    const isAltGr = e.ctrlKey && e.altKey;

    if (specialName) {
      const chord = this.buildEventChord(e, specialName);
      this.sink.sendShortcut(chord);
      this.sink.consumeOneshot();
      return { handled: true };
    }

    if (hasHardwareMod && !isAltGr && EVDEV_KEYS[e.code]) {
      const chord = this.buildEventChord(e, e.code);
      this.sink.sendShortcut(chord);
      this.sink.consumeOneshot();
      return { handled: true };
    }

    return { handled: false };
  }

  private buildEventChord(e: ImeKeyEventLike, keyCodeName: string): string[] {
    const chord: string[] = [];
    if (e.ctrlKey && !this.sink.isModifierActive?.("ctrl")) chord.push("ControlLeft");
    if (e.altKey && !this.sink.isModifierActive?.("alt")) chord.push("AltLeft");
    if (e.metaKey && !this.sink.isModifierActive?.("super")) chord.push("MetaLeft");
    if (e.shiftKey && !this.sink.isModifierActive?.("shift")) chord.push("ShiftLeft");
    chord.push(keyCodeName);
    return chord;
  }

  private emitInsertedText(inserted: string): void {
    if (!inserted) return;
    if (inserted.length === 1) {
      if (this.sink.hasNonShiftModifier()) {
        const code = charToEvdevCode(inserted);
        if (code !== null) {
          this.sink.sendKey(true, code);
          this.sink.sendKey(false, code);
          this.sink.consumeOneshot();
          return;
        }
      }
      if (this.sink.isShiftModifierActive() && /^[a-z]$/.test(inserted)) {
        this.sink.sendText(inserted.toUpperCase());
        this.sink.consumeOneshot();
        return;
      }
    }
    this.sink.sendText(inserted);
    this.sink.consumeOneshot();
  }

  private flushCompositionDelta(value: string): void {
    const current = value.replace(/\u200B/g, "");
    const { backspaces, insert } = diffTextDelta(this.composedText, current);
    this.composedText = current;
    if (backspaces === 0 && !insert) return;
    for (let i = 0; i < backspaces; i++) {
      this.sink.sendShortcut(["Backspace"]);
    }
    if (insert) {
      this.emitInsertedText(insert);
    } else if (backspaces > 0) {
      this.sink.consumeOneshot();
    }
  }

  private flushValue(value: string): void {
    let kept = 0;
    while (kept < IME_SENTINEL.length && value[kept] === "\u200B") {
      kept++;
    }
    const inserted = value.slice(kept).replace(/\u200B/g, "");
    const deletedCount = IME_SENTINEL.length - kept;

    if (deletedCount > 0 && inserted.length === 0) {
      if (this.pendingDeleteWord) {
        this.pendingDeleteWord = false;
        this.sink.sendShortcut(["ControlLeft", "Backspace"]);
        this.sink.consumeOneshot();
        return;
      }
      const presses = Math.min(2, deletedCount);
      for (let i = 0; i < presses; i++) {
        this.sink.sendShortcut(["Backspace"]);
      }
      this.sink.consumeOneshot();
      return;
    }

    this.pendingDeleteWord = false;
    if (inserted.length === 0) return;

    this.emitInsertedText(inserted);
  }
}
