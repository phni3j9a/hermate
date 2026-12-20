// A profile's skill SKILL.md over the gateway's HTTP routes (`GET` / `PUT /api/skills/content`). Pure TS over the
// client's `requestJson` and snapshot, so `bun poc/test-skill-content-api.ts` drives it with a fake. The gateway
// reads/writes the raw file (YAML frontmatter + Markdown) verbatim; this module only maps old gateways, missing
// HTTP sessions and the server's validation details into the answers the shared document screen understands.
import { DocumentSaveError, type DocumentLoadResult, type DocumentValue } from '../../features/documents/document-logic';

export type SkillDocument = { content: string };

/** A gateway without these routes, or a connection with no HTTP session (dev-attach). */
export class SkillUnavailable extends Error {}

export type SkillClient = {
  getSnapshot(): { devAttach: boolean };
  requestJson<T>(path: string, init?: RequestInit): Promise<T>;
};

const SKILL_CONTENT_PATH = '/api/skills/content';

export function skillReadPath(name: string, profile: string): string {
  return `${SKILL_CONTENT_PATH}?name=${encodeURIComponent(name)}&profile=${encodeURIComponent(profile)}`;
}

/** PUT names the target profile in `?profile=` only; the body is exactly `{name, content}` (isTestHttpWrite). */
export function skillWritePath(profile: string): string {
  return `${SKILL_CONTENT_PATH}?profile=${encodeURIComponent(profile)}`;
}

type ErrorInfo = { status?: number; detail?: string; message?: string };
const infoOf = (e: unknown): ErrorInfo => (e && typeof e === 'object' ? (e as ErrorInfo) : {});
const statusOf = (e: unknown) => infoOf(e).status;
const detailOf = (e: unknown) => {
  const detail = infoOf(e).detail;
  return typeof detail === 'string' ? detail : undefined;
};
const noHttp = (e: unknown) => e instanceof Error && e.message === 'No HTTP session';
const isJsonParse = (e: unknown) =>
  e instanceof SyntaxError || /JSON|Unexpected token|Unexpected end/i.test(String((e as Error | null)?.message ?? ''));
/** Only a bare `Not Found` (or no detail) is an old gateway without the route; any specific 404 detail (a missing
 * skill, `Profile '…' does not exist.`) comes from the route itself and is an ordinary failure. */
const routeMissing = (detail: string | undefined) => !detail || detail === 'Not Found';

function unsupported(e: unknown): boolean {
  if (noHttp(e) || isJsonParse(e)) return true;
  const status = statusOf(e);
  if (status === 405 || status === 501) return true;
  if (status === 404) return routeMissing(detailOf(e));
  return false;
}

async function call<T>(client: SkillClient, path: string, init?: RequestInit): Promise<T> {
  if (client.getSnapshot().devAttach) throw new SkillUnavailable();
  try {
    return await client.requestJson<T>(path, init);
  } catch (e) {
    if (unsupported(e)) throw new SkillUnavailable();
    throw e;
  }
}

export async function fetchSkill(client: SkillClient, profile: string, name: string): Promise<SkillDocument> {
  const raw = await call<unknown>(client, skillReadPath(name, profile));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid SKILL.md response');
  const { content } = raw as { content?: unknown };
  if (typeof content !== 'string') throw Error('Invalid SKILL.md response');
  return { content };
}

export async function saveSkill(client: SkillClient, profile: string, name: string, content: string): Promise<void> {
  const raw = await call<unknown>(client, skillWritePath(profile), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, content }),
  });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { success?: unknown }).success !== true) {
    throw Error('SKILL.md was not saved');
  }
}

/** Server validation details (tools/skill_manager_tool.py) in Japanese + the original English line. */
function skillSaveSummary(raw: string): string | undefined {
  if (raw === 'Content cannot be empty.') return 'SKILL.md の内容が空です。frontmatter と本文を入力してください。';
  if (raw.startsWith('SKILL.md must start with YAML frontmatter')) return 'SKILL.md は YAML frontmatter（---）で始める必要があります。';
  if (raw.startsWith('SKILL.md frontmatter is not closed')) return 'frontmatter の終わりの --- がありません。';
  if (raw.startsWith('YAML frontmatter parse error')) return 'frontmatter の YAML を読み取れませんでした。';
  if (raw.startsWith('Frontmatter must be a YAML mapping')) return 'frontmatter は key: value の形式で書いてください。';
  if (raw.startsWith("Frontmatter must include 'name'")) return 'frontmatter に name がありません。';
  if (raw.startsWith("Frontmatter must include 'description'")) return 'frontmatter に description がありません。';
  if (raw.startsWith('Description exceeds 1024 characters')) return 'frontmatter の description が 1024 文字を超えています。';
  if (raw.startsWith('Description is ') && raw.includes('skill description must fit the')) {
    return 'description がスキル一覧に表示できる長さを超えています。短くするか、詳細を本文へ移してください。';
  }
  if (raw.includes('SKILL.md must have content after the frontmatter')) return 'frontmatter の後に本文がありません。手順や説明を書いてください。';
  if (raw.startsWith('SKILL.md content is ') && raw.includes('characters (limit:')) {
    return 'SKILL.md が 10 万字を超えています。references/ などに分けて短くしてください。';
  }
  if (/^Skill '.*' not found/.test(raw)) return 'スキルが見つかりません。一覧を更新してからもう一度お試しください。';
  if (/^Skill '.*' has no SKILL\.md/.test(raw)) return 'このスキルには SKILL.md がありません。';
  return undefined;
}

/** A server validation detail as the editor shows it: a Japanese summary plus the original, or the original alone. */
export function formatSkillSaveError(detail: string): string {
  const raw = detail.trim();
  if (!raw) return '';
  const summary = skillSaveSummary(raw);
  return summary ? `${summary}\n${raw}` : `保存できませんでした。\n${raw}`;
}

/** The document screen's load contract: an unsupported gateway is a value, every other failure rejects. */
export async function loadSkillDocument(client: SkillClient, profile: string, name: string): Promise<DocumentLoadResult> {
  try {
    const doc = await fetchSkill(client, profile, name);
    return { exists: true, text: doc.content };
  } catch (e) {
    if (e instanceof SkillUnavailable) return { unsupported: true };
    throw e;
  }
}

/** The save contract: server validation errors become a user-facing DocumentSaveError; transport failures pass through. */
export async function saveSkillDocument(client: SkillClient, profile: string, name: string, text: string): Promise<DocumentValue> {
  try {
    await saveSkill(client, profile, name, text);
    return { exists: true, text };
  } catch (e) {
    if (e instanceof SkillUnavailable) {
      throw new DocumentSaveError('この Gateway は SKILL.md の保存に対応していません。Gateway を更新してからもう一度お試しください。');
    }
    const detail = detailOf(e);
    const message = detail ? formatSkillSaveError(detail) : '';
    if (message) throw new DocumentSaveError(message);
    throw e;
  }
}
