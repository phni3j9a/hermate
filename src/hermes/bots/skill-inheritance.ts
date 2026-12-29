// Copy skills between Agents: read each source SKILL.md over `GET /api/skills` + `GET /api/skills/content`,
// create missing ones with `POST /api/skills` and reflect each source skill's enabled/disabled state through
// `profiles.describe` + `profiles.configure` (`disabled_skills` replaces the whole list, so the destination is
// re-read right before configuring and only inherited targets are merged into its latest disabled set).
// Pure TS over the structural client so `bun poc/test-skill-inheritance.ts` drives it with fakes.
import { currentAccount } from '../../storage/account-data';
import { isOwnProfileAlias, UnsafeProfileTargetError } from '../transport/profile-guard';
import type { ProfilesConfigureResult, ProfilesDescribeResult } from '../vendor/gateway-contract.generated';
import {
  createSkill, fetchSkillCatalog, fetchSkillWithPath, formatSkillSaveError, isSkillAlreadyExistsError,
  SkillUnavailable, type SkillCatalogEntry, type SkillClient,
} from './skill-content-api';

export type SkillInheritanceClient = SkillClient & {
  readRpc<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  writeRpc<T>(method: string, params?: Record<string, unknown>): Promise<T>;
};

export const SKILL_INHERITANCE_SOURCE_REQUIRED_TEXT = '継承元の Agent を指定してください。';
export const SKILL_INHERITANCE_DESTINATION_REQUIRED_TEXT = '継承先の Agent を指定してください。';
export const SKILL_INHERITANCE_CURRENT_TEXT = '「current」という名前の Agent は指定できません。別の Agent を選んでください。';
export const SKILL_INHERITANCE_SAME_TEXT = '継承元と継承先が同じ Agent です。別の Agent を選んでください。';
export const SKILL_INHERITANCE_UNAVAILABLE_TEXT =
  'この Gateway はスキルの継承に対応していません。Gateway を更新してからもう一度お試しください。';

/** A refusal before any request: invalid source/destination, or unreadable skill/profile information. */
export class SkillInheritanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillInheritanceError';
  }
}

export type SkillInheritanceOutcome = 'copied' | 'existing' | 'ambiguous' | 'failed';
export type SkillInheritanceStateOutcome = 'applied' | 'matched' | 'failed' | 'skipped';

export type SkillInheritanceItem = {
  /** Source skill's load name (relative path when the directory name was duplicated). */
  name: string;
  /** Directory name: what `POST /api/skills` creates and `disabled_skills` switches. */
  directory: string;
  category: string | null;
  /** Source enabled state, or null when it could not be determined uniquely. */
  enabled: boolean | null;
  /** Content outcome: created, left untouched because it already existed, ambiguous or failed. */
  outcome: SkillInheritanceOutcome;
  /** Destination enabled/disabled outcome. */
  state: SkillInheritanceStateOutcome;
  message?: string;
};

export type SkillInheritanceSummary = {
  total: number;
  copied: number;
  existing: number;
  ambiguous: number;
  failed: number;
  stateApplied: number;
  stateMatched: number;
  stateFailed: number;
};

export type SkillInheritanceResult = {
  source: string;
  destination: string;
  items: SkillInheritanceItem[];
  summary: SkillInheritanceSummary;
};

type SkillStateRow = { name: string; enabled: boolean };
type Draft = { entry: SkillCatalogEntry; directory: string; content?: string; error?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function validateProfile(value: unknown, role: 'source' | 'destination'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new SkillInheritanceError(
      role === 'source' ? SKILL_INHERITANCE_SOURCE_REQUIRED_TEXT : SKILL_INHERITANCE_DESTINATION_REQUIRED_TEXT,
    );
  }
  const name = value.trim();
  if (isOwnProfileAlias(name)) throw new SkillInheritanceError(SKILL_INHERITANCE_CURRENT_TEXT);
  return name;
}

function errorDetail(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const info = error as { detail?: unknown; data?: { detail?: unknown } };
  if (typeof info.detail === 'string' && info.detail.trim()) return info.detail.trim();
  const nested = info.data?.detail;
  return typeof nested === 'string' && nested.trim() ? nested.trim() : undefined;
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof SkillUnavailable) return SKILL_INHERITANCE_UNAVAILABLE_TEXT;
  if (error instanceof UnsafeProfileTargetError) return error.message;
  const detail = errorDetail(error);
  if (detail) return formatSkillSaveError(detail) || detail;
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return fallback;
}

function loadError(role: 'source' | 'destination', profile: string, error: unknown): SkillInheritanceError {
  if (error instanceof SkillInheritanceError) return error;
  if (error instanceof UnsafeProfileTargetError) return new SkillInheritanceError(error.message);
  if (error instanceof SkillUnavailable) return new SkillInheritanceError(SKILL_INHERITANCE_UNAVAILABLE_TEXT);
  const label = role === 'source' ? '継承元' : '継承先';
  const detail = errorDetail(error);
  if (detail && /does not exist|not found/i.test(detail)) {
    return new SkillInheritanceError(
      `${label}の Agent「${profile}」が見つかりません。Agent の一覧を更新してからもう一度お試しください。\n${detail}`,
    );
  }
  const reason = detail ?? (error instanceof Error && error.message.trim() ? error.message.trim() : '');
  const base = `${label}の Agent「${profile}」のスキル情報を読み込めませんでした。`
    + 'Gateway の接続を確認してからもう一度お試しください。';
  return new SkillInheritanceError(reason ? `${base}\n${reason}` : base);
}

async function describeProfile(client: SkillInheritanceClient, profile: string): Promise<SkillStateRow[]> {
  const raw: unknown = await client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: profile });
  if (!isRecord(raw) || !Array.isArray(raw.skills)) throw Error('Invalid profiles.describe response');
  return raw.skills.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !entry.name.trim()) {
      throw Error('Invalid profiles.describe response');
    }
    return { name: entry.name, enabled: entry.enabled !== false };
  });
}

function directoryName(resolvedPath: string | null, fallback: string): string {
  if (typeof resolvedPath === 'string' && resolvedPath.trim()) {
    const parts = resolvedPath.split(/[\\/]+/).filter(Boolean);
    if (parts.length >= 2 && parts.at(-1) === 'SKILL.md') {
      const directory = parts.at(-2);
      if (directory && directory !== '.' && directory !== '..') return directory;
    }
  }
  const parts = fallback.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? fallback;
}

function indexRows(rows: readonly SkillStateRow[]): Map<string, SkillStateRow[]> {
  const byName = new Map<string, SkillStateRow[]>();
  for (const row of rows) {
    const list = byName.get(row.name);
    if (list) list.push(row);
    else byName.set(row.name, [row]);
  }
  return byName;
}

/**
 * Copy every source skill into `destination`:
 * - missing skills are created with the source's directory name, full SKILL.md and category;
 * - bundled/existing same-named destination skills keep their content;
 * - a uniquely matched destination skill gets the source's enabled/disabled state; right before configuring,
 *   the destination is re-read and only inherited targets are merged into the latest disabled list so
 *   unrelated concurrent changes are preserved;
 * - duplicated/ambiguous mappings are skipped, and read/create/configure failures or settings skipped at
 *   final reconciliation are counted/reported per item.
 */
export async function inheritSkills(
  client: SkillInheritanceClient,
  sourceInput: string,
  destinationInput: string,
): Promise<SkillInheritanceResult> {
  const source = validateProfile(sourceInput, 'source');
  const destination = validateProfile(destinationInput, 'destination');
  if (source.toLowerCase() === destination.toLowerCase()) {
    throw new SkillInheritanceError(SKILL_INHERITANCE_SAME_TEXT);
  }

  // A long copy may outlive the screen and even a login. Never send its documents to the next account.
  const owner = currentAccount();
  function requireOwner() {
    if (owner !== currentAccount()) throw new SkillInheritanceError('接続先が変わったため、スキルの継承を中断しました。');
  }
  let catalog: SkillCatalogEntry[];
  let sourceRows: SkillStateRow[];
  let destRows: SkillStateRow[];
  try {
    catalog = await fetchSkillCatalog(client, source);
    sourceRows = await describeProfile(client, source);
  } catch (e) {
    throw loadError('source', source, e);
  }
  try {
    destRows = await describeProfile(client, destination);
  } catch (e) {
    throw loadError('destination', destination, e);
  }

  const drafts: Draft[] = [];
  for (const entry of catalog) {
    requireOwner();
    const fallbackDirectory = entry.name.split(/[\\/]+/).filter(Boolean).pop() ?? entry.name;
    try {
      const doc = await fetchSkillWithPath(client, source, entry.name, entry.path);
      drafts.push({ entry, directory: directoryName(doc.path, fallbackDirectory), content: doc.content });
    } catch (e) {
      drafts.push({
        entry,
        directory: fallbackDirectory,
        error: failureMessage(e, 'SKILL.md を読み込めませんでした。'),
      });
    }
  }

  const sourceByName = indexRows(sourceRows);
  const destByName = indexRows(destRows);
  const draftCounts = new Map<string, number>();
  for (const draft of drafts) draftCounts.set(draft.directory, (draftCounts.get(draft.directory) ?? 0) + 1);

  const items: SkillInheritanceItem[] = [];

  for (const draft of drafts) {
    requireOwner();
    const { entry, directory } = draft;
    const base = { name: entry.name, directory, category: entry.category };

    if (draft.error !== undefined) {
      items.push({ ...base, enabled: null, outcome: 'failed', state: 'skipped', message: draft.error });
      continue;
    }

    const sourceMatches = sourceByName.get(directory) ?? [];
    if ((draftCounts.get(directory) ?? 0) > 1 || sourceMatches.length !== 1) {
      const reason = (draftCounts.get(directory) ?? 0) > 1 || sourceMatches.length > 1
        ? '継承元に同名のスキルが複数あるため特定できません。'
        : '継承元でスキルの有効・無効を確認できないため継承できません。';
      items.push({ ...base, enabled: null, outcome: 'ambiguous', state: 'skipped', message: reason });
      continue;
    }
    const sourceEnabled = sourceMatches[0]!.enabled;

    const destMatches = destByName.get(directory) ?? [];
    if (destMatches.length > 1) {
      items.push({
        ...base, enabled: sourceEnabled, outcome: 'ambiguous', state: 'skipped',
        message: '継承先に同名のスキルが複数あるため特定できません。',
      });
      continue;
    }

    let outcome: SkillInheritanceOutcome = 'existing';
    if (!destMatches.length) {
      try {
        await createSkill(client, destination, directory, draft.content ?? '', entry.category);
        outcome = 'copied';
      } catch (e) {
        // A bundled directory can be hidden from the initial list. Verify it in the final read.
        if (!isSkillAlreadyExistsError(e)) {
          items.push({
            ...base, enabled: sourceEnabled, outcome: 'failed', state: 'skipped',
            message: failureMessage(e, 'スキルを作成できませんでした。'),
          });
          continue;
        }
      }
    }
    items.push({ ...base, enabled: sourceEnabled, outcome, state: 'skipped' });
  }

  const targets = items.filter(item => item.outcome === 'copied' || item.outcome === 'existing');
  requireOwner();
  if (targets.length) {
    let latest: SkillStateRow[];
    try {
      latest = await describeProfile(client, destination);
    } catch (e) {
      const message = '有効・無効を反映する前に継承先の状態を再取得できませんでした。'
        + `\n${failureMessage(e, 'Gateway の状態を再取得できませんでした。')}`;
      for (const item of targets) item.message = message;
      return summarize(source, destination, items);
    }
    requireOwner();
    const latestByName = indexRows(latest);
    const disabled = new Set(latest.filter(row => !row.enabled).map(row => row.name));
    const changed: SkillInheritanceItem[] = [];
    for (const item of targets) {
      const matches = latestByName.get(item.directory) ?? [];
      if (matches.length !== 1) {
        if (item.outcome === 'existing' && !destByName.has(item.directory)) item.outcome = 'ambiguous';
        item.message = matches.length > 1
          ? '継承先に同名のスキルが複数あるため、有効・無効を反映できませんでした。'
          : '再取得した継承先にスキルが見つからないため、有効・無効を反映できませんでした。';
      } else if (matches[0]!.enabled === item.enabled) {
        item.state = 'matched';
      } else {
        changed.push(item);
        if (item.enabled) disabled.delete(item.directory);
        else disabled.add(item.directory);
      }
    }
    if (changed.length) {
      try {
        const response = await client.writeRpc<ProfilesConfigureResult>('profiles.configure', {
          name: destination, disabled_skills: [...disabled].sort(),
        });
        if (response?.ok !== true || response?.applied?.skills !== true) {
          throw Error(errorDetail(response) ?? 'Gateway が更新を拒否しました。');
        }
        for (const item of changed) item.state = 'applied';
      } catch (e) {
        const message = `有効・無効を反映できませんでした。\n${failureMessage(e, 'Gateway が更新を拒否しました。')}`;
        for (const item of changed) {
          item.state = 'failed';
          item.message = message;
        }
      }
    }
  }

  return summarize(source, destination, items);
}

function summarize(source: string, destination: string, items: SkillInheritanceItem[]): SkillInheritanceResult {
  return {
    source,
    destination,
    items,
    summary: {
      total: items.length,
      copied: items.filter((item) => item.outcome === 'copied').length,
      existing: items.filter((item) => item.outcome === 'existing').length,
      ambiguous: items.filter((item) => item.outcome === 'ambiguous').length,
      failed: items.filter((item) => item.outcome === 'failed').length,
      stateApplied: items.filter((item) => item.state === 'applied').length,
      stateMatched: items.filter((item) => item.state === 'matched').length,
      stateFailed: items.filter((item) => item.state === 'failed').length,
    },
  };
}

const itemLabel = (item: SkillInheritanceItem) =>
  item.name === item.directory ? item.name : `${item.name}（${item.directory}）`;
const oneLine = (value: string | undefined) => (value ?? '').trim().replace(/\s*\n\s*/g, ' / ');

/** Japanese result text for a completed inheritance (counts stay honest for ambiguous/failed skills). */
export function formatSkillInheritanceResult(result: SkillInheritanceResult): string {
  const { source, destination, summary } = result;
  if (summary.total === 0) return `「${source}」から「${destination}」へ継承できるスキルはありませんでした。`;

  const lines: string[] = [];
  const hadContent = summary.copied + summary.existing > 0;
  lines.push(hadContent
    ? `「${source}」のスキルを「${destination}」へ継承しました。`
    : `「${source}」のスキルを「${destination}」へ継承できませんでした。`);
  lines.push([
    `新規 ${summary.copied} 件`,
    `既存 ${summary.existing} 件（内容は変更していません）`,
    `曖昧な重複 ${summary.ambiguous} 件`,
    `失敗 ${summary.failed} 件`,
  ].join(' / '));

  const stateTotal = summary.stateApplied + summary.stateMatched;
  const stateSkipped = result.items.filter((item) =>
    item.state === 'skipped' && (item.outcome === 'copied' || item.outcome === 'existing')).length;
  if (stateTotal > 0 || summary.stateFailed > 0 || stateSkipped > 0) {
    let stateLine = stateTotal > 0
      ? `有効・無効: ${stateTotal} 件を反映${summary.stateApplied > 0 ? `（変更 ${summary.stateApplied} 件）` : ''}`
      : summary.stateFailed > 0 ? '有効・無効: 反映できず' : '有効・無効: スキップ';
    if (summary.stateFailed > 0) {
      stateLine = stateTotal > 0
        ? `${stateLine} / 反映できず ${summary.stateFailed} 件`
        : `${stateLine} ${summary.stateFailed} 件`;
    }
    if (stateSkipped > 0) {
      stateLine = stateTotal > 0 || summary.stateFailed > 0
        ? `${stateLine} / スキップ ${stateSkipped} 件`
        : `${stateLine} ${stateSkipped} 件`;
    }
    lines.push(stateLine);
  }

  for (const item of result.items) {
    if (item.outcome === 'ambiguous') {
      lines.push(`・曖昧な重複: ${itemLabel(item)}${item.message ? ` — ${oneLine(item.message)}` : ''}`);
    } else if (item.outcome === 'failed') {
      lines.push(`・失敗: ${itemLabel(item)}${item.message ? ` — ${oneLine(item.message)}` : ''}`);
    } else if (item.state === 'failed') {
      lines.push(`・有効・無効の反映に失敗: ${itemLabel(item)}${item.message ? ` — ${oneLine(item.message)}` : ''}`);
    } else if (item.state === 'skipped' && item.message) {
      lines.push(`・有効・無効をスキップ: ${itemLabel(item)} — ${oneLine(item.message)}`);
    }
  }
  return lines.join('\n');
}
