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
