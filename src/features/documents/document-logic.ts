// Pure decisions for the shared document screen (no React Native imports so bun can test them).
export type DocumentValue = { exists: boolean; text: string };
export type DocumentLoadResult = DocumentValue | { unsupported: true };

/** A document with no saved body (or only whitespace) shows the empty state. */
export function isDocumentEmpty(doc: Pick<DocumentValue, 'exists' | 'text'>): boolean {
  return !doc.exists || doc.text.trim() === '';
}

/** The draft is compared with the saved text verbatim: trailing newlines and spaces count. */
export function isDocumentDirty(draft: string, savedText: string): boolean {
  return draft !== savedText;
}

export type BackOutcome = 'leave' | 'close-edit' | 'confirm-discard' | 'ignore';

/** Where a back request (header button, hardware back, swipe) should go. */
export function resolveBack({ editing, saving, dirty, confirming }: {
  editing: boolean;
  saving: boolean;
  dirty: boolean;
  confirming: boolean;
}): BackOutcome {
  if (!editing) return 'leave';
  if (confirming || saving) return 'ignore';
  if (!dirty) return 'close-edit';
  return 'confirm-discard';
}

export const SAVE_FAILED_TEXT = '保存できませんでした';
/** The message under the editor is capped so a long server error cannot squeeze the editor away. */
export const MAX_SAVE_FAILURE_CHARS = 400;

/** A save failure with a message written for the user (the screen shows it instead of the fixed line). */
export class DocumentSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentSaveError';
  }
}

/** The line under the editor after a failed save: the caller's user-facing message, else the generic text. */
export function saveFailureText(error: unknown): string {
  const message = error instanceof DocumentSaveError ? error.message.trim() : '';
  if (!message) return SAVE_FAILED_TEXT;
  if (message.length <= MAX_SAVE_FAILURE_CHARS) return message;
  return message.slice(0, MAX_SAVE_FAILURE_CHARS - 1).trimEnd() + '…';
}
