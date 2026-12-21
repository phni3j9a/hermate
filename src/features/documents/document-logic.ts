// Pure decisions for the shared document screen (no React Native imports so bun can test them).
export type DocumentValue = { exists: boolean; text: string };
export type DocumentLoadResult = DocumentValue | { unsupported: true } | { error: string };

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

export type FrontmatterField = { key: string; label: string; value: string; nested: boolean };
/** `fields` is null when the block uses YAML the shallow reader does not follow; the screen then shows `raw` as is. */
export type FrontmatterView = { fields: FrontmatterField[] | null; raw: string; body: string };

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FRONTMATTER_LABELS: Record<string, string> = {
  name: '名前', description: '説明', version: 'バージョン', author: '作成者', license: 'ライセンス', platforms: '対応環境',
};

/** View-only: a leading YAML frontmatter (SKILL.md) split from the Markdown body, which would otherwise collapse it into
 * one paragraph between rules. The stored and edited text is untouched. */
export function splitFrontmatter(text: string): FrontmatterView | null {
  const m = FRONTMATTER.exec(text);
  if (!m) return null;
  const raw = m[1].replace(/\r/g, '');
  return { fields: readFrontmatterFields(raw), raw, body: text.slice(m[0].length) };
}

/** Top-level `key: value` pairs only. Nested maps stay as their indented YAML; anything else gives up (null). */
function readFrontmatterFields(yaml: string): FrontmatterField[] | null {
  const lines = yaml.split('\n');
  const fields: FrontmatterField[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    if (!line.trim() || /^#/.test(line)) continue;
    const m = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:[ \t]+(.*))?$/.exec(line.trimEnd());
    if (!m) return null;
    const rest: string[] = [];
    while (i < lines.length && (!lines[i].trim() || /^[ \t]/.test(lines[i]))) rest.push(lines[i++]);
    while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
    const head = stripComment(m[2] ?? '');
    const block = dedent(rest);
    let value: string;
    let nested = false;
    if (/^[|>][+-]?$/.test(head)) value = head[0] === '>' ? block.split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ')).join('\n') : block;
    else if (head) value = scalar([head, ...rest.map((l) => l.trim()).filter(Boolean)].join(' '));
    else if (block && block.split('\n').every((l) => /^- \S/.test(l))) value = block.split('\n').map((l) => scalar(l.slice(2).trim())).join(', ');
    else { value = block; nested = true; }
    fields.push({ key: m[1], label: FRONTMATTER_LABELS[m[1]] ?? m[1], value, nested });
  }
  return fields.length ? fields : null;
}

function stripComment(value: string): string {
  return /^["']/.test(value) ? value.trim() : value.replace(/(^|\s)#.*$/, '').trim();
}

function dedent(lines: string[]): string {
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0).trimEnd()).join('\n');
}

/** One YAML scalar for display: quotes removed, a flat `[a, b]` list shown as `a, b`. */
function scalar(value: string): string {
  if (/^".*"$/.test(value)) {
    try { return JSON.parse(value) as string; } catch { return value.slice(1, -1); }
  }
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  const list = /^\[([^[\]{}]*)\]$/.exec(value);
  if (list) return list[1].split(',').map((v) => scalar(v.trim())).filter(Boolean).join(', ');
  return value;
}
