// Editor-compatible insertion (FR-INT-3), per the adapter's insert method. Strategies and
// their trade-offs were measured in the M0 harness (bench/harness README):
//   setRangeText     textarea/input: native edit + input event (React sees it; no undo entry)
//   execCommand      keeps undo history; slow in big textareas (~2.4 s for 64 KB)
//   synthetic-paste  ProseMirror/Lexical: re-dispatch a paste carrying the sanitized text
//   beforeinput      editors that consume insertFromPaste beforeinput events
//   auto             setRangeText for textarea/input, synthetic-paste for contenteditable

import type { InsertMethod } from "@nearside/adapters";

/** Events Nearside dispatched itself; the capture listener lets them through. */
export const ownEvents = new WeakSet<Event>();

const isTextField = (el: HTMLElement): el is HTMLTextAreaElement | HTMLInputElement =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

export function insertText(target: HTMLElement, text: string, requested: InsertMethod): void {
  const method = requested === "auto" ? (isTextField(target) ? "setRangeText" : "synthetic-paste") : requested;
  target.focus();
  if (method === "setRangeText") {
    if (!isTextField(target)) throw new Error("setRangeText needs a textarea or input");
    target.setRangeText(text, target.selectionStart ?? 0, target.selectionEnd ?? 0, "end");
    target.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", data: text, bubbles: true }));
    return;
  }
  if (method === "execCommand") {
    // Deprecated but the most editor-compatible way to keep undo history (FR-INT-3).
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    if (!document.execCommand("insertText", false, text)) throw new Error("insertText was refused");
    return;
  }
  const data = new DataTransfer();
  data.setData("text/plain", text);
  const event =
    method === "synthetic-paste"
      ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
      : new InputEvent("beforeinput", { inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true });
  ownEvents.add(event);
  target.dispatchEvent(event);
}
