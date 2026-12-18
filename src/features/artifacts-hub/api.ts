// Artifact collection for the cross-Agent Artifacts hub (#184). Hermes has no artifacts endpoint:
// this lists the latest sessions (REST `/api/sessions` with no-store headers, `session.list` RPC
// fallback when HTTP is unavailable) and reads assistant transcripts (`session.transcript`,
// latest page + up to N-1 older pages) with bounded concurrency. Unsupported servers collapse into
// ArtifactsUnavailableError; one session failing stays in `failedSessions` and never drops others.
import { JSON_RPC_METHOD_NOT_FOUND } from '../../hermes/vendor/json-rpc-channel';
import type { StoredTranscriptResult, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import type { ChatTransport } from '../chat/logic/api';
import { listSessions as listSessionsApi, loadTranscript as loadTranscriptApi } from '../chat/logic/api';
import { normalizeLiveSession, sessionTitle, type SessionSummary } from '../chat/logic/history';
import { limitedSearch } from '../bots/search-logic';
import {
  ARTIFACTS_UNAVAILABLE_MESSAGE, artifactIdentity, artifactsErrorMessage, dedupeArtifacts,
  extractArtifacts, isArtifactsMethodNotFound, isArtifactsUnsupportedError,
} from './logic';
import type { ArtifactCollection, ArtifactItem } from './types';

/** Only the transport methods collection uses; a real HermesClient satisfies it. */
export type ArtifactsClient = Pick<ChatTransport, 'requestJson' | 'readRpc'>;

/** The server does not expose session listing / transcript RPCs for artifact derivation. */
export class ArtifactsUnavailableError extends Error {
  constructor(message = ARTIFACTS_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'ArtifactsUnavailableError';
  }
}

/** A collection request failed with a non-unsupported error; message is user-facing Japanese. */
export class ArtifactsRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArtifactsRequestError';
  }
}

export function isArtifactsUnavailableError(error: unknown): boolean {
  if (error instanceof ArtifactsUnavailableError) return true;
  return (error as { name?: unknown } | null)?.name === 'ArtifactsUnavailableError';
}

export interface CollectArtifactsOptions {
  /** Latest sessions to scan (default 20). */
  maxSessions?: number;
  /** Transcript pages per session, newest first (default 2; 50 rows each). */
  pagesPerSession?: number;
  /** Parallel transcript reads (default 3). */
  concurrency?: number;
  signal?: AbortSignal;
  /** Return false to stop starting new pages/sessions (profile switch / unmount). */
  shouldContinue?: () => boolean;
  /** Canonical main-chat session ids for `profile` (`resolved_id` first, then `id`). Hermes creates
   *  the main chat hidden, so `/api/sessions` omits it; it is prepended as a candidate explicitly. */
  canonicalSessionIds?: readonly string[];
}

const DEFAULT_MAX_SESSIONS = 20;
const DEFAULT_PAGES_PER_SESSION = 2;
const DEFAULT_CONCURRENCY = 3;
const TRANSCRIPT_LIMIT = 50;
const MAIN_CHAT_TITLE = 'メインチャット';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const noHttpSession = (error: unknown): boolean =>
  errorMessageOf(error) === 'No HTTP session';

function errorMessageOf(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message.trim() : '';
}

function rowTimestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.trunc(value >= 1e11 ? value : value * 1000);
  }
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return Math.trunc(n >= 1e11 ? n : n * 1000);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function liveSessionFromRpc(raw: unknown): SessionSummary[] {
  if (!isRecord(raw) || !Array.isArray(raw.sessions)) {
    throw new ArtifactsUnavailableError();
  }
  const rows: SessionSummary[] = [];
  for (const entry of raw.sessions) {
    if (!isRecord(entry)) continue;
    const session = normalizeLiveSession(entry);
    if (session.id) rows.push(session);
  }
  return rows;
}

function rowText(row: Record<string, unknown>): string {
  if (typeof row.text === 'string' && row.text.trim()) return row.text;
  if (typeof row.content === 'string' && row.content.trim()) return row.content;
  return '';
}

/**
 * Collect artifacts from the latest `maxSessions` sessions of `profile`. Assistant rows only;
 * sessions with zero messages are skipped. Transcript failures other than method-not-found are
 * counted in `failedSessions`; both list paths failing / transcript method-not-found throws
 * ArtifactsUnavailableError.
 */
export async function collectArtifacts(
  client: ArtifactsClient,
  profile: string,
  options: CollectArtifactsOptions = {},
): Promise<ArtifactCollection> {
  const maxSessions = Math.max(0, Math.floor(options.maxSessions ?? DEFAULT_MAX_SESSIONS));
  const pagesPerSession = Math.max(1, Math.floor(options.pagesPerSession ?? DEFAULT_PAGES_PER_SESSION));
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  const active = () => !options.signal?.aborted && (options.shouldContinue ? options.shouldContinue() : true);

  if (maxSessions === 0 || !active()) {
    return { items: [], truncated: false, failedSessions: [] };
  }

  const transport = client as unknown as ChatTransport;
  let sessions: SessionSummary[] = [];
  let truncated = false;

  try {
    const result = await listSessionsApi(transport, { archived: false, offset: 0, size: maxSessions }, profile);
    sessions = result.rows.slice(0, maxSessions);
    if (result.hasMore || result.rows.length > maxSessions) truncated = true;
  } catch (firstError) {
    if (!isArtifactsUnsupportedError(firstError) && !noHttpSession(firstError)) {
      throw new ArtifactsRequestError(artifactsErrorMessage(firstError));
    }
    // "Both list paths fail": HTTP list failed with 404/405/501/no-session; try the live RPC
    // directly unless the failure already came from the RPC path (-32601 / method not found).
    const alreadyRpcFailure = (firstError as { code?: unknown } | null)?.code === JSON_RPC_METHOD_NOT_FOUND
      || /method not found|-32601/i.test(errorMessageOf(firstError));
    if (alreadyRpcFailure) throw new ArtifactsUnavailableError();
    try {
      const rpc = await client.readRpc<unknown>('session.list', {
        profile, scope: 'live', limit: maxSessions,
      });
      const liveRows = liveSessionFromRpc(rpc);
      if (isRecord(rpc) && Array.isArray(rpc.sessions) && rpc.sessions.length > maxSessions) truncated = true;
      sessions = liveRows.slice(0, maxSessions);
    } catch (fallbackError) {
      if (isArtifactsUnsupportedError(fallbackError) || isArtifactsUnavailableError(fallbackError)) {
        throw new ArtifactsUnavailableError();
      }
      throw new ArtifactsRequestError(artifactsErrorMessage(fallbackError));
    }
  }

  const mainIds = [...new Set((options.canonicalSessionIds ?? [])
    .filter((id): id is string => typeof id === 'string' && !!id.trim())
    .map((id) => id.trim()))];
  const mainId = mainIds[0];
  const isMainSession = (row: SessionSummary) =>
    mainIds.some((id) => row.id === id || row.lineageRoot === id);

  const listed = sessions.filter((session) => session.id && session.messageCount !== 0);
  // Collapse any listed rows that belong to the canonical main chat into one candidate.
  const listedMain = listed.filter(isMainSession).reduce<SessionSummary | undefined>((best, row) => {
    if (!best || row.lastActive > best.lastActive
      || (row.lastActive === best.lastActive && row.id === mainId && best.id !== mainId)) return row;
    return best;
  }, undefined);
  const others = listed.filter((row) => row !== listedMain && !isMainSession(row));

  type Candidate = { session: SessionSummary; isMain: boolean };
  const mainCandidate: Candidate | undefined = listedMain
    ? { session: listedMain, isMain: true }
    : mainId
      ? {
          session: {
            id: mainId, title: MAIN_CHAT_TITLE, preview: '', startedAt: 0, lastActive: 0, messageCount: 1,
            pinned: false, archived: false, running: false, model: '', source: 'gui',
            cwd: '', gitRepoRoot: '', gitBranch: '',
          },
          isMain: true,
        }
      : undefined;
  const ordered: Candidate[] = [
    ...(mainCandidate ? [mainCandidate] : []),
    ...others.map((session) => ({ session, isMain: false })),
  ];
  if (ordered.length > maxSessions) truncated = true;
  const candidates = ordered.slice(0, maxSessions);
  if (!candidates.length || !active()) {
    return { items: [], truncated, failedSessions: [] };
  }

  type SessionResult = {
    sessionId: string;
    items: ArtifactItem[];
    truncated: boolean;
    failed: boolean;
  };

  const runLimited = limitedSearch(concurrency);
  const settled = await runLimited(candidates, async (candidate): Promise<SessionResult | undefined> => {
    if (!active()) return undefined;
    const { session, isMain } = candidate;
    const collected: ArtifactItem[] = [];
    let sessionTruncated = false;
    let cursor: string | undefined;

    for (let page = 0; page < pagesPerSession; page++) {
      if (!active()) return undefined;
      let response: StoredTranscriptResult;
      try {
        response = await loadTranscriptApi(transport, session.id, cursor, profile);
      } catch (error) {
        if (isArtifactsMethodNotFound(error)) throw new ArtifactsUnavailableError();
        return { sessionId: session.id, items: [], truncated: false, failed: true };
      }
      if (!response || !Array.isArray(response.rows)) {
        return { sessionId: session.id, items: [], truncated: false, failed: true };
      }
      const rows = response.rows as (StoredTranscriptRowLike | TranscriptMessage | null | undefined)[];
      for (const row of rows) {
        if (!isRecord(row) || row.role !== 'assistant') continue;
        const text = rowText(row);
        if (!text) continue;
        const at = rowTimestampMs(row.timestamp) ?? session.lastActive;
        const title = isMain ? MAIN_CHAT_TITLE : sessionTitle(session);
        const drafts = extractArtifacts(text);
        for (const draft of drafts) {
          const ref = draft.ref ? { ...draft.ref, profile, sessionId: session.id } : undefined;
          const identity = artifactIdentity({ ...draft, ...(ref ? { ref } : {}) });
          const item: ArtifactItem = {
            id: `${session.id}:${identity}`,
            kind: draft.kind,
            title: draft.title,
            profile,
            sessionId: session.id,
            sessionTitle: title,
            at,
            ...(isMain ? { isMain: true } : {}),
            ...(ref ? { ref } : {}),
            ...(draft.url ? { url: draft.url } : {}),
            ...(draft.code !== undefined ? { code: draft.code } : {}),
            ...(draft.lang ? { lang: draft.lang } : {}),
          };
          collected.push(item);
        }
      }
      const next = typeof response.next_cursor === 'string' && response.next_cursor ? response.next_cursor : null;
      if (!next) break;
      cursor = next;
      if (page === pagesPerSession - 1) sessionTruncated = true;
    }

    return { sessionId: session.id, items: collected, truncated: sessionTruncated, failed: false };
  }, active);

  const items: ArtifactItem[] = [];
  const failedSessions: string[] = [];
  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i];
    if (outcome.status === 'rejected') {
      const reason = outcome.reason;
      if (isArtifactsUnavailableError(reason) || isArtifactsUnsupportedError(reason)
        || isArtifactsMethodNotFound(reason)) {
        throw new ArtifactsUnavailableError();
      }
      failedSessions.push(candidates[i].session.id);
      continue;
    }
    const value = outcome.value;
    if (!value) continue;
    if (value.failed) {
      failedSessions.push(value.sessionId);
      continue;
    }
    items.push(...value.items);
    if (value.truncated) truncated = true;
  }

  return { items: dedupeArtifacts(items), truncated, failedSessions };
}

// Minimal shape check for stored transcript rows (generated type allows extra keys).
interface StoredTranscriptRowLike extends Record<string, unknown> {
  role?: unknown;
  text?: unknown;
  content?: unknown;
  timestamp?: unknown;
  row_id?: unknown;
}
