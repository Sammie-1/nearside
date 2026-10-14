// Replace what Nearside just inserted: "Insert original" (FR-INT-6) and edits from a review
// after insertion (FR-UI-1). Only when the inserted text is provably still in place; never
// guesses, so a moved caret or an edited prompt makes it refuse instead of corrupting text.

import type { InsertMethod } from "@nearside/adapters";
import { insertText } from "./insert.js";

export interface Inserted {
  readonly target: HTMLElement;
  readonly method: InsertMethod;
  text: string;
  /** textarea/input: offset where the text was inserted. */
  start?: number;
}

const isTextField = (el: HTMLElement): el is HTMLTextAreaElement | HTMLInputElement =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

/** Editors render line breaks as blocks; compare text with all whitespace runs collapsed. */
const norm = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Records an insertion; call just before insertText. */
export function beginInsert(target: HTMLElement, method: InsertMethod, text: string): Inserted {
  return isTextField(target) ? { target, method, text, start: target.selectionStart ?? 0 } : { target, method, text };
}

export function replaceInserted(ins: Inserted, next: string): boolean {
  const { target } = ins;
  if (!target.isConnected) return false;
  if (isTextField(target)) {
    const start = ins.start ?? -1;
    if (start < 0 || target.value.slice(start, start + ins.text.length) !== ins.text) return false;
    target.focus();
    target.setRangeText(next, start, start + ins.text.length, "end");
    target.dispatchEvent(new InputEvent("input", { inputType: "insertReplacementText", data: next, bubbles: true }));
    ins.text = next;
    return true;
  }
  // contenteditable: the caret must still sit right after the insertion. Extend the selection
  // back over it character by character (Selection.modify counts a block break as one step,
  // matching "\n" in the inserted text), check it, then insert over it. User-triggered only.
  target.focus();
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !target.contains(sel.anchorNode)) return false;
  for (let i = 0; i < ins.text.length; i++) sel.modify("extend", "backward", "character");
  if (norm(sel.toString()) !== norm(ins.text)) {
    sel.collapseToEnd();
    return false;
  }
  insertText(target, next, ins.method);
  ins.text = next;
  return true;
}
