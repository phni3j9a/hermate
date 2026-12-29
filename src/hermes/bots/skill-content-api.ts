// A profile's skill SKILL.md over the gateway's HTTP routes (`GET` / `PUT /api/skills/content`). Pure TS over the
// client's `requestJson` and snapshot, so `bun poc/test-skill-content-api.ts` drives it with a fake. The gateway
// reads/writes the raw file (YAML frontmatter + Markdown) verbatim; this module only maps old gateways, missing
// HTTP sessions and the server's validation details into the answers the shared document screen understands.
// Same-named skills are selected by the directory `path` from `GET /api/skills` (forwarded to GET's `?path=` and
// PUT's body), never by the SKILL.md file path returned by a content response. Old gateways omitting it keep working.
import { DocumentSaveError, type DocumentLoadResult, type DocumentValue } from '../../features/documents/document-logic';
import { UnsafeProfileTargetError } from '../transport/profile-guard';

export type SkillDocument = { content: string };

/** A gateway without these routes, or a connection with no HTTP session (dev-attach). */
export class SkillUnavailable extends Error {}

export type SkillClient = {
  getSnapshot(): { devAttach: boolean };
  requestJson<T>(path: string, init?: RequestInit): Promise<T>;
};

const SKILL_CONTENT_PATH = '/api/skills/content';
const SKILLS_PATH = '/api/skills';

/** Shown when two directories share a name and `/api/skills` cannot tell them apart. */
export const SKILL_DUPLICATE_UNIDENTIFIED_TEXT =
  '同名のスキルを区別できないため開けません。Gateway を更新するか、スキルを整理してから一覧を開き直してください。';
/** Shown when GET /api/skills/content resolved to a different directory than the one chosen. */
export const SKILL_PATH_MISMATCH_TEXT =
  '選択したスキルとは別の SKILL.md が返されたため開けません。一覧を更新してからもう一度お試しください。';
/** Shown when a save is attempted without a verified target (e.g. after a path mismatch). */
export const SKILL_UNVERIFIED_SAVE_TEXT =
  '選択したスキルを確認できないため保存できません。一覧から開き直してください。';

export class SkillTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillTargetError';
  }
}

/** One row of `GET /api/skills?profile=` (tools/skills_tool.py find_all_skills + web_routers/skills.py). */
export type SkillCatalogEntry = {
  /** The resolver's load name: declared name when unique, or the relative path for a same-tier duplicate. */
  name: string;
  description: string;
  category: string | null;
  /** Directory path from `GET /api/skills` (Hermes v1.1.2+): selects one exact same-named skill. */
  path?: string;
};

export function skillReadPath(name: string, profile: string, path?: string): string {
  const base = `${SKILL_CONTENT_PATH}?name=${encodeURIComponent(name)}&profile=${encodeURIComponent(profile)}`;
  return typeof path === 'string' && path ? `${base}&path=${encodeURIComponent(path)}` : base;
}

/** PUT names the target profile in `?profile=` only; the body is `{name, content}` plus optional `path` (isTestHttpWrite). */
export function skillWritePath(profile: string): string {
  return `${SKILL_CONTENT_PATH}?profile=${encodeURIComponent(profile)}`;
}

/** `GET /api/skills?profile=`: every loadable visible skill, including disabled ones (config UI). */
export function skillsListPath(profile: string): string {
  return `${SKILLS_PATH}?profile=${encodeURIComponent(profile)}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Fetch the catalog used only to disambiguate duplicate directory names in `profiles.describe`. */
export async function fetchSkillCatalog(client: SkillClient, profile: string): Promise<SkillCatalogEntry[]> {
  const raw = await call<unknown>(client, skillsListPath(profile));
  if (!Array.isArray(raw)) throw Error('Invalid skills response');
  return raw.map((entry) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !entry.name.trim()) {
      throw Error('Invalid skills response');
    }
    const category = typeof entry.category === 'string' && entry.category.trim() ? entry.category.trim() : null;
    const path = typeof entry.path === 'string' && entry.path.trim() ? entry.path : undefined;
    return {
      name: entry.name,
      description: typeof entry.description === 'string' ? entry.description : '',
      category,
      ...(path ? { path } : {}),
    };
  });
}

/** True when a `path` from `/api/skills/content` is the SKILL.md directly inside the chosen catalog directory.
 *  Project-tier symlinks can report their managed folder instead, so duplicate rows with a relative path keep the
 *  legacy `skillPathMatches` check below. */
export function skillFilePathMatches(resolvedPath: unknown, directoryPath: unknown): boolean {
  if (typeof resolvedPath !== 'string' || typeof directoryPath !== 'string') return false;
  if (!resolvedPath || !directoryPath || resolvedPath.includes('\0') || directoryPath.includes('\0')) return false;
  const dir = directoryPath.split(/[\\/]+/).filter(Boolean);
  const file = resolvedPath.split(/[\\/]+/).filter(Boolean);
  if (!dir.length || file.length !== dir.length + 1 || file.at(-1) !== 'SKILL.md') return false;
  if (dir.some((part) => part === '.' || part === '..')) return false;
  return dir.every((part, index) => file[index] === part);
}

/** True when a resolved `path` from `/api/skills/content` names `<skills root>/<relativePath>/SKILL.md`.
 *  The client does not know the absolute root: the segment before `relativePath` must be `skills`; named
 *  profiles (`get_profile_dir` → `<default home>/profiles/<id>`) also must anchor `profiles/<profile>/skills`.
 *  shortcut: under the default profile a category literally named `skills` (e.g. `<root>/skills/skills/x`)
 *  can present the same trailing `skills/<relativePath>/SKILL.md`; the absolute root would be needed to reject it. */
export function skillPathMatches(resolvedPath: unknown, relativePath: string, profile: string): boolean {
  if (typeof resolvedPath !== 'string' || !resolvedPath.trim() || typeof relativePath !== 'string' || !relativePath.trim()) return false;
  if (typeof profile !== 'string') return false;
  if (/^[\\/]/.test(relativePath) || /^[A-Za-z]:/.test(relativePath)) return false;
  const expected = relativePath.split(/[\\/]+/);
  if (!expected.length || expected.some((part) => !part || part === '.' || part === '..')) return false;
  const actual = resolvedPath.split(/[\\/]+/).filter(Boolean);
  if (actual.length < 2 || actual.at(-1) !== 'SKILL.md') return false;
  const canon = profile.trim().toLowerCase();
  if (!canon) return false;
  let layout: string[];
  if (canon === 'default') {
    layout = ['skills', ...expected];
  } else {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(canon)) return false;
    layout = ['profiles', canon, 'skills', ...expected];
  }
  const suffix = [...layout, 'SKILL.md'];
  if (actual.length < suffix.length) return false;
  return actual.slice(-suffix.length).every((part, index) => part === suffix[index]);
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

export type SkillReadOptions = {
  /** Directory path chosen from `GET /api/skills`; forwarded to GET and verified against the SKILL.md path. */
  path?: string;
  /** Legacy relative path (old catalog without a directory path); GET's resolved `path` must name it. */
  expectedPath?: string;
};

type RawSkillDocument = { content: string; path: unknown };

async function fetchRawSkill(client: SkillClient, profile: string, name: string, path?: string): Promise<RawSkillDocument> {
  const raw = await call<unknown>(client, skillReadPath(name, profile, path));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid SKILL.md response');
  const { content, path: resolvedPath } = raw as { content?: unknown; path?: unknown };
  if (typeof content !== 'string') throw Error('Invalid SKILL.md response');
  return { content, path: resolvedPath };
}

const chosenPath = (path: unknown): string | undefined => (typeof path === 'string' && path ? path : undefined);

export async function fetchSkill(
  client: SkillClient, profile: string, name: string, options: SkillReadOptions = {},
): Promise<SkillDocument> {
  const path = chosenPath(options.path);
  const raw = await fetchRawSkill(client, profile, name, path);
  if (options.expectedPath !== undefined) {
    if (!skillPathMatches(raw.path, options.expectedPath, profile)) throw new SkillTargetError(SKILL_PATH_MISMATCH_TEXT);
  } else if (path !== undefined && !skillFilePathMatches(raw.path, path)) {
    throw new SkillTargetError(SKILL_PATH_MISMATCH_TEXT);
  }
  return { content: raw.content };
}

/** SKILL.md plus the gateway's resolved path (`null` when omitted by an older response). */
export async function fetchSkillWithPath(
  client: SkillClient, profile: string, name: string, path?: string,
): Promise<{ content: string; path: string | null }> {
  const raw = await fetchRawSkill(client, profile, name, chosenPath(path));
  return { content: raw.content, path: typeof raw.path === 'string' ? raw.path : null };
}

export async function saveSkill(
  client: SkillClient, profile: string, name: string, content: string, path?: string,
): Promise<void> {
  const body: Record<string, unknown> = { name, content };
  const selected = chosenPath(path);
  if (selected) body.path = selected;
  const raw = await call<unknown>(client, skillWritePath(profile), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { success?: unknown }).success !== true) {
    throw Error('SKILL.md was not saved');
  }
}

/** `POST /api/skills?profile=`: create a skill directory (`name` is the directory name) with full SKILL.md text. */
export async function createSkill(
  client: SkillClient, profile: string, name: string, content: string, category?: string | null,
): Promise<void> {
  const body: Record<string, unknown> = { name, content };
  const trimmedCategory = typeof category === 'string' ? category.trim() : '';
  if (trimmedCategory) body.category = trimmedCategory;
  const raw = await call<unknown>(client, skillsListPath(profile), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { success?: unknown }).success !== true) {
    throw Error('Skill was not created');
  }
}

/** `POST /api/skills`'s same-name refusal (`400 already exists`), matched on status/detail or message. */
export function isSkillAlreadyExistsError(error: unknown): boolean {
  const info = error && typeof error === 'object'
    ? error as { status?: unknown; detail?: unknown; message?: unknown } : {};
  const rawStatus = info.status;
  let status: number | undefined = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : undefined;
  if (status === undefined && typeof info.message === 'string') {
    const match = /(?:Gateway )?HTTP (\d{3})/.exec(info.message);
    if (match) status = Number(match[1]);
  }
  if (status !== undefined && status !== 400 && status !== 409) return false;
  const text = typeof info.detail === 'string'
    ? info.detail
    : typeof info.message === 'string' ? info.message : '';
  return /already exists/i.test(text);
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

/** The document screen's load contract: unsupported and user-facing target errors are values, other failures reject. */
export async function loadSkillDocument(
  client: SkillClient, profile: string, name: string, options: SkillReadOptions = {},
): Promise<DocumentLoadResult> {
  try {
    const doc = await fetchSkill(client, profile, name, options);
    return { exists: true, text: doc.content };
  } catch (e) {
    if (e instanceof SkillUnavailable) return { unsupported: true };
    if (e instanceof SkillTargetError || e instanceof UnsafeProfileTargetError) return { error: e.message };
    throw e;
  }
}

/** The save contract: server validation errors become a user-facing DocumentSaveError; transport failures pass through. */
export async function saveSkillDocument(
  client: SkillClient, profile: string, name: string, text: string, path?: string,
): Promise<DocumentValue> {
  try {
    await saveSkill(client, profile, name, text, path);
    return { exists: true, text };
  } catch (e) {
    if (e instanceof SkillUnavailable) {
      throw new DocumentSaveError('この Gateway は SKILL.md の保存に対応していません。Gateway を更新してからもう一度お試しください。');
    }
    if (e instanceof UnsafeProfileTargetError) throw new DocumentSaveError(e.message);
    const detail = detailOf(e);
    const message = detail ? formatSkillSaveError(detail) : '';
    if (message) throw new DocumentSaveError(message);
    throw e;
  }
}
