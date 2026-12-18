// Pure logic for the Session Settings sheet (#180): per-conversation display resolution/overrides, title
// validation, write guards for title/workspace, project reverse lookup and error-to-Japanese mapping.
// No React / React Native here, so bun poc/test-session-settings.ts runs it directly.
import type { ChatDisplayOptions } from '../../hermes/bots/canonical-chat';
import type { ProjectInfo, ProjectRef } from '../../hermes/vendor/gateway-contract.generated';

export type SessionKind = 'main' | 'session' | 'draft';

export interface EditGuard {
  enabled: boolean;
  /** Short Japanese reason when the action is unavailable. */
  reason?: string;
}

export interface TitleGuardInput {
  kind: SessionKind;
  /** Session write capability (`canWrite`; archived is separate so its reason wins). */
  writable: boolean;
  archived: boolean;
  online: boolean;
  /** A compaction is running: its paid commit is revision-fenced, so a rename would make it fail. */
  compacting: boolean;
}

export interface WorkspaceGuardInput extends TitleGuardInput {
  running: boolean;
  busy: boolean;
  /** `session.mutate workspace` failed as method-not-found / unsupported operation: editing is not offered. */
  unsupported: boolean;
}

/** Title editing is allowed only for a writable, online, non-archived side chat while not compacting (never main/draft). */
export function titleEditGuard(s: TitleGuardInput): EditGuard {
  if (s.kind === 'main') return { enabled: false, reason: 'メインチャットの名前は変更できません' };
  if (s.kind === 'draft') return { enabled: false, reason: '送信後に名前を変更できます' };
  if (s.archived) return { enabled: false, reason: 'アーカイブ済みのため変更できません' };
  if (!s.writable) return { enabled: false, reason: 'このチャットは読み取り専用です' };
  if (!s.online) return { enabled: false, reason: 'オフラインのため変更できません' };
  if (s.compacting) return { enabled: false, reason: '圧縮中は変更できません' };
  return { enabled: true };
}

/** Workspace (cwd) editing is allowed only for an idle, writable, online side chat whose workspace mutation is supported. */
export function workspaceEditGuard(s: WorkspaceGuardInput): EditGuard {
  if (s.kind === 'main') return { enabled: false, reason: 'メインチャットの Workspace は変更できません' };
  if (s.kind === 'draft') return { enabled: false, reason: '送信後に Workspace を変更できます' };
  if (s.archived) return { enabled: false, reason: 'アーカイブ済みのため変更できません' };
  if (!s.writable) return { enabled: false, reason: 'このチャットは読み取り専用です' };
  if (!s.online) return { enabled: false, reason: 'オフラインのため変更できません' };
  if (s.unsupported) return { enabled: false, reason: 'このサーバーでは Workspace を変更できません' };
  if (s.compacting) return { enabled: false, reason: '圧縮中は変更できません' };
  if (s.running) return { enabled: false, reason: '応答中は変更できません' };
  if (s.busy) return { enabled: false, reason: '処理中のため変更できません' };
  return { enabled: true };
}

export const TITLE_MAX_LENGTH = 100;

export type TitleValidation =
  | { ok: true; title: string; changed: boolean }
  | { ok: false; message: string };

/** Trim, require non-empty and at most 100 code points; unchanged is a successful no-op. A title already in
 *  `taken` (other sessions' known titles) is refused before hitting the server's uniqueness conflict. */
export function validateSessionTitle(
  raw: string,
  current?: string | null,
  taken?: Iterable<string>,
): TitleValidation {
  const title = typeof raw === 'string' ? raw.trim() : '';
  if (!title) return { ok: false, message: 'タイトルを入力してください' };
  if (Array.from(title).length > TITLE_MAX_LENGTH) {
    return { ok: false, message: `タイトルは${TITLE_MAX_LENGTH}文字以内で入力してください` };
  }
  const before = typeof current === 'string' ? current.trim() : '';
  if (title === before) return { ok: true, title, changed: false };
  if (taken) {
    for (const value of taken) {
      if (typeof value === 'string' && value.trim() === title) {
        return { ok: false, message: 'そのタイトルは既に使われています' };
      }
    }
  }
  return { ok: true, title, changed: true };
}

// ---------------------------------------------------------------- projects / workspace display

export interface SessionProject {
  id: string;
  name: string;
  primary_path?: string;
}

export interface ProjectOption {
  id: string;
  name: string;
  primary_path: string;
}

/** Normalize a server path for display/comparison: trim, drop trailing slashes (keeping `/`). */
export function normalizePath(path: string | null | undefined): string {
  const raw = typeof path === 'string' ? path.trim() : '';
  if (!raw) return '';
  const stripped = raw.replace(/\/+$/, '');
  return stripped || '/';
}

export const normalizeWorkspacePath = normalizePath;

const projectName = (p: Pick<ProjectInfo, 'id' | 'name'>): string =>
  (typeof p.name === 'string' ? p.name.trim() : '') || p.id;

export function projectViewOf(p: ProjectInfo): SessionProject {
  const primary = normalizePath(p.primary_path);
  return { id: p.id, name: projectName(p), ...(primary ? { primary_path: primary } : {}) };
}

/** Selectable projects for the workspace picker: non-archived with a primary_path. */
export function projectOptions(projects: readonly ProjectInfo[] | null | undefined): ProjectOption[] {
  const out: ProjectOption[] = [];
  for (const p of projects ?? []) {
    if (!p || typeof p.id !== 'string' || !p.id || p.archived === true) continue;
    const primary = normalizePath(p.primary_path);
    if (!primary) continue;
    out.push({ id: p.id, name: projectName(p), primary_path: primary });
  }
  return out;
}

const pathMatches = (cwd: string, base: string): boolean =>
  cwd === base || (base === '/' ? cwd.startsWith('/') : cwd.startsWith(`${base}/`));

/** Reverse-lookup the project owning `cwd` by the longest matching primary_path/folder path (boundary-aware). */
export function projectForCwd(
  cwd: string | null | undefined,
  projects: readonly ProjectInfo[] | null | undefined,
): SessionProject | null {
  const target = normalizePath(cwd);
  if (!target) return null;
  let best: { project: ProjectInfo; length: number } | null = null;
  for (const p of projects ?? []) {
    if (!p || typeof p.id !== 'string' || !p.id) continue;
    const candidates = [
      normalizePath(p.primary_path),
      ...(Array.isArray(p.folders) ? p.folders.flatMap((f) => (f && typeof f.path === 'string' ? [normalizePath(f.path)] : [])) : []),
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (!pathMatches(target, candidate)) continue;
      if (!best || candidate.length > best.length) best = { project: p, length: candidate.length };
    }
  }
  return best ? projectViewOf(best.project) : null;
}

/** The project to display for a conversation: the server's `project` ref when present, else cwd lookup. */
export function resolveSessionProject(
  project: ProjectRef | null | undefined,
  cwd: string | null | undefined,
  projects: readonly ProjectInfo[] | null | undefined,
): SessionProject | null {
  if (project && typeof project === 'object' && typeof project.id === 'string' && project.id.trim()) {
    const id = project.id.trim();
    const loaded = (projects ?? []).find((p) => p && p.id === id);
    const name = (typeof project.name === 'string' ? project.name.trim() : '')
      || (typeof loaded?.name === 'string' ? loaded.name.trim() : '')
      || (typeof project.slug === 'string' && project.slug.trim())
      || id;
    const primary = normalizePath(project.primary_path) || normalizePath(loaded?.primary_path);
    return { id, name, ...(primary ? { primary_path: primary } : {}) };
  }
  return projectForCwd(cwd, projects);
}

// ---------------------------------------------------------------- per-conversation display overrides

export interface DisplayOverride {
  toolCalls?: boolean;
  thinking?: boolean;
}

export interface DisplayPrefs {
  showToolCalls: boolean;
  showThinking: boolean;
}

export type DisplayKey = 'toolCalls' | 'thinking';

export interface DisplaySetting {
  value: boolean;
  overridden: boolean;
}

export interface EffectiveDisplay {
  toolCalls: DisplaySetting;
  thinking: DisplaySetting;
}

/** Unset conversation fields follow the global prefs (default OFF); explicit booleans win. */
export function effectiveDisplay(override: DisplayOverride | null | undefined, prefs: DisplayPrefs): EffectiveDisplay {
  const toolCalls = typeof override?.toolCalls === 'boolean' ? override.toolCalls : undefined;
  const thinking = typeof override?.thinking === 'boolean' ? override.thinking : undefined;
  return {
    toolCalls: { value: toolCalls ?? !!prefs.showToolCalls, overridden: toolCalls !== undefined },
    thinking: { value: thinking ?? !!prefs.showThinking, overridden: thinking !== undefined },
  };
}

export const displayOptionsOf = (display: EffectiveDisplay): ChatDisplayOptions => ({
  showToolCalls: display.toolCalls.value,
  showThinking: display.thinking.value,
});

/** Maximum stored per-conversation overrides; the oldest entries are dropped past this cap. */
export const SESSION_DISPLAY_MAX = 200;

/** Storage map: `JSON.stringify([profile, storedSessionId])` → only booleans (`toolCalls`/`thinking`). */
export type SessionDisplayMap = Record<string, DisplayOverride>;

export function sessionDisplayKey(profile: string, sessionId: string): string {
  return JSON.stringify([profile, sessionId]);
}

/** Per-conversation display overrides need a profile + a confirmed stored session id; drafts/unresolved
 *  sessions and a snapshot/resume still loading have no confirmed key. */
export function sessionDisplayEditable(
  profile: string | null | undefined,
  sessionId: string | null | undefined,
  confirmed = true,
): boolean {
  return confirmed && typeof profile === 'string' && profile.length > 0
    && typeof sessionId === 'string' && sessionId.length > 0;
}

export function sanitizeDisplayOverride(value: unknown): DisplayOverride | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const out: DisplayOverride = {};
  if (typeof v.toolCalls === 'boolean') out.toolCalls = v.toolCalls;
  if (typeof v.thinking === 'boolean') out.thinking = v.thinking;
  return out.toolCalls === undefined && out.thinking === undefined ? null : out;
}

/** Keep only boolean settings, drop empty/invalid entries and cap the map at the newest SESSION_DISPLAY_MAX. */
export function sanitizeSessionDisplay(raw: unknown): SessionDisplayMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: [string, DisplayOverride][] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== 'string' || !key) continue;
    const clean = sanitizeDisplayOverride(value);
    if (clean) entries.push([key, clean]);
  }
  return Object.fromEntries(entries.slice(-SESSION_DISPLAY_MAX));
}

export function parseSessionDisplay(raw: string | null): SessionDisplayMap {
  if (!raw) return {};
  try { return sanitizeSessionDisplay(JSON.parse(raw)); } catch { return {}; }
}

/** Insert/replace/delete one key, keeping insertion order as recency and dropping the oldest over the cap. */
export function putSessionDisplay(
  map: SessionDisplayMap,
  key: string,
  value: DisplayOverride | null,
): SessionDisplayMap {
  const next: SessionDisplayMap = {};
  for (const [k, v] of Object.entries(map)) if (k !== key) next[k] = v;
  const clean = value ? sanitizeDisplayOverride(value) : null;
  if (clean) next[key] = clean;
  const keys = Object.keys(next);
  const overflow = keys.length - SESSION_DISPLAY_MAX;
  if (overflow > 0) for (const k of keys.slice(0, overflow)) delete next[k];
  return next;
}

// ---------------------------------------------------------------- server error → short Japanese message

function errorData(error: unknown): Record<string, unknown> {
  const data = (error as { data?: unknown } | null)?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : '';
}

/** True when a mutation failed on the session's revision/generation fence and a fresh snapshot is needed. */
export function isStaleSessionError(error: unknown): boolean {
  const data = errorData(error);
  const reason = typeof data.reason === 'string' ? data.reason.toLowerCase() : '';
  const text = `${errorMessage(error)} ${typeof data.detail === 'string' ? data.detail : ''}`;
  return reason === 'revision_conflict' || reason === 'stale_generation'
    || /revision[ _]conflict|stale_generation|セッションが更新されました/i.test(text);
}

/** True when `session.mutate` (or the requested operation) is unavailable on this server: JSON-RPC -32601, an
 *  unknown/unsupported operation refusal (reason or message/detail), e.g. a gateway without workspace moves. */
export function isUnsupportedMutationError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === -32601) return true;
  const data = errorData(error);
  const reason = typeof data.reason === 'string' ? data.reason.toLowerCase().trim() : '';
  if (/^(?:unknown|unsupported)(?:[_-]?(?:method|operation|mutation))?$/.test(reason)
    || reason === 'method_not_found' || reason === 'not_implemented') return true;
  const detail = typeof data.detail === 'string' ? data.detail : '';
  const text = `${errorMessage(error)} ${detail}`.toLowerCase();
  return /method[ _-]?not[ _-]?found|-32601|unknown[ _-]?(?:method|operation|mutation)|unsupported[ _-]?(?:method|operation|mutation)|(?:operation|mutation|method)[^.]{0,24}not[ _-]?(?:supported|implemented)|not[ _-]?(?:supported|implemented)[^.]{0,24}(?:operation|mutation|method)/.test(text);
}

/** Map session.mutate / projects.list failures to a short Japanese message for the Session Settings sheet. */
export function sessionSettingErrorMessage(error: unknown, kind: 'title' | 'workspace'): string {
  const data = errorData(error);
  const reason = typeof data.reason === 'string' ? data.reason.toLowerCase() : '';
  const field = typeof data.field === 'string' ? data.field.toLowerCase() : '';
  const detail = typeof data.detail === 'string' ? data.detail.toLowerCase() : '';
  const message = errorMessage(error);
  const text = `${message} ${detail}`.toLowerCase();

  if (isUnsupportedMutationError(error)) {
    return kind === 'workspace' ? 'このサーバーでは Workspace を変更できません' : 'このサーバーでは名前を変更できません';
  }
  if (reason === 'canonical_title_locked' || /canonical bot chat|orphan/.test(text)) {
    return 'メインチャットの名前は変更できません';
  }
  if (reason === 'title_conflict' || reason === 'session_title' || reason === 'title_locked'
    || /already in use|title .*conflict/.test(text)
    || (field === 'title' && /duplicate|conflict|in use/.test(text))) {
    return 'そのタイトルは既に使われています';
  }
  if (/title too long|too long.*title/.test(text) || (field === 'title' && /too long/.test(text))) {
    return `タイトルは${TITLE_MAX_LENGTH}文字以内で入力してください`;
  }
  if (reason === 'session_busy' || reason === 'unknown_execution' || /session_busy|session is busy/.test(text)) {
    return kind === 'workspace' ? '応答中または圧縮中のため変更できません' : '処理中のため名前を変更できません';
  }
  if (reason === 'invalid_params' || reason === 'invalid_cwd' || field === 'cwd'
    || /invalid_params|cwd|not a directory|must be an absolute path/.test(text)) {
    if (kind === 'workspace' || field === 'cwd') {
      return '指定したフォルダが見つかりません（サーバー上に存在するフォルダを選んでください）';
    }
    return '入力内容を確認してください';
  }
  if (reason === 'not_found' || /\bnot_found\b|session not found/.test(text)) {
    return '会話が見つかりませんでした（開き直してください）';
  }
  if (isStaleSessionError(error)) return '会話の状態が更新されました。もう一度お試しください';
  if (reason === 'permission_denied' || /permission_denied|test authority required/.test(text)) {
    return 'この操作を行う権限がありません';
  }
  if (reason === 'storage_unavailable' || /storage_unavailable/.test(text)) {
    return 'サーバーに保存できませんでした。あとでもう一度お試しください';
  }
  return kind === 'workspace' ? 'Workspace を変更できませんでした' : '名前を変更できませんでした';
}
