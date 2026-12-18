/**
 * Session Settings sheet controller for one individual Agent chat (#180).
 *
 * Final view-model shape returned by `useSessionSettings` (the sheet component only renders it):
 *
 * {
 *   kind: 'main' | 'session' | 'draft';         // conversation kind (a promoted draft is 'session')
 *   title: string;                              // current conversation title (trimmed, '' when unknown)
 *   titleEdit: { enabled: boolean; reason?: string };
 *   rename(title: string): Promise<{ ok: true } | { ok: false; message: string }>;
 *   cwd: string | null;                         // workspace path shown for this conversation
 *   project: { id: string; name: string; primary_path?: string } | null;
 *   workspaceEdit: { enabled: boolean; reason?: string };
 *   projects: {                                 // `projects.list` state; items = non-archived with primary_path
 *     state: 'idle' | 'loading' | 'ready' | 'unsupported' | 'error';
 *     items: { id: string; name: string; primary_path: string }[];
 *     message?: string;
 *   };
 *   loadProjects(): Promise<void>;              // idempotent; call on sheet open / retry after error
 *   setWorkspace(cwd: string): Promise<{ ok: true } | { ok: false; message: string }>;
 *   profileName: string;                        // Bot profile name for the Profile row / BotDetail link
 *   display: {                                  // effective per-conversation display (override ?? global prefs)
 *     editable: boolean;                        // false without a confirmed stored-session key (draft/loading: setDisplay is a no-op)
 *     toolCalls: { value: boolean; overridden: boolean };
 *     thinking: { value: boolean; overridden: boolean };
 *   };
 *   setDisplay(key: 'toolCalls' | 'thinking', value: boolean): void;  // instant, local-only
 *   resetDisplay(): void;                       // clear both overrides → follows global prefs again
 *   pending: { rename: boolean; workspace: boolean };  // disable controls / show progress while awaiting
 * }
 *
 * Decisions:
 * - Display overrides are keyed by `profile` + the conversation's STORED session id (account-scoped local
 *   storage; only booleans, bounded, purged on account switch). A draft without a stored id, or a chat whose
 *   snapshot/resume has not yet confirmed the stored id (a compacted list row may name a physical segment),
 *   has no key yet (`setDisplay`/`resetDisplay` are no-ops and display follows global prefs); once the create
 *   snapshot or resume confirms the stored id it is used, so the same override carries over after promotion.
 * - `rename` / `setWorkspace` re-check their guards before writing, update the CAS `fence` from the mutation
 *   result and call the screen callbacks so the header title / cwd / project update (screen state / list refresh).
 * - `titleEdit` is enabled only for a writable, online, non-archived side chat while not compacting (a rename
 *   during the paid compaction commit would bump the revision and fail it); `workspaceEdit` additionally
 *   requires no running/busy/compacting turn and that `session.mutate workspace` is not known-unsupported
 *   (`-32601` / unknown-operation refusal). `projects.list` support only affects `projects` (the picker):
 *   when it is unsupported the user can still move the workspace to an entered absolute folder path.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ProjectInfo } from '../../hermes/vendor/gateway-contract.generated';
import type { ChatTransport } from '../chat/logic/api';
import { listProjects, renameSession, setSessionWorkspace } from '../chat/logic/api';
import { usePrefs } from '../../storage/prefs-store';
import { mergeSheetLiveInfo, projectRefOf, type SheetLiveInfo } from './model-sheet';
import { sessionDisplayStore } from './session-display-store';
import {
  displayOptionsOf, effectiveDisplay, isStaleSessionError, isUnsupportedMutationError, normalizeWorkspacePath,
  projectOptions, resolveSessionProject, sessionDisplayEditable, sessionDisplayKey, sessionSettingErrorMessage,
  titleEditGuard, validateSessionTitle, workspaceEditGuard,
  type DisplayKey, type EditGuard, type ProjectOption, type SessionKind, type SessionProject,
} from './session-settings';

export type SessionSettingsResult = { ok: true } | { ok: false; message: string };

export type ProjectsLoadState = 'idle' | 'loading' | 'ready' | 'unsupported' | 'error';

export interface ProjectsView {
  state: ProjectsLoadState;
  items: ProjectOption[];
  message?: string;
}

export interface SessionSettingsDisplay {
  /** False when there is no stored-session key yet (draft/unresolved): `setDisplay`/`resetDisplay` are no-ops. */
  editable: boolean;
  toolCalls: { value: boolean; overridden: boolean };
  thinking: { value: boolean; overridden: boolean };
}

export interface SessionSettingsPending {
  rename: boolean;
  workspace: boolean;
}

export interface SessionSettings {
  kind: SessionKind;
  title: string;
  titleEdit: EditGuard;
  rename(title: string): Promise<SessionSettingsResult>;
  cwd: string | null;
  project: SessionProject | null;
  workspaceEdit: EditGuard;
  projects: ProjectsView;
  loadProjects(): Promise<void>;
  setWorkspace(cwd: string): Promise<SessionSettingsResult>;
  profileName: string;
  display: SessionSettingsDisplay;
  setDisplay(key: DisplayKey, value: boolean): void;
  resetDisplay(): void;
  pending: SessionSettingsPending;
}

export interface SessionSettingsInput {
  profile: string;
  /** Conversation kind (`main` / `session` / `draft`; a promoted draft is `session`). */
  kind: SessionKind;
  /** Stored session id (override key + mutation target); null for an unsent draft / before snapshot. */
  sessionId: string | null;
  /** True once the snapshot/resume confirmed the stored session id (false while loading: list rows may name another segment). */
  sessionConfirmed?: boolean;
  /** Current title shown by the screen (optimistic + snapshot/event-updated). */
  title: string;
  /** Live session settings (snapshot/session.info); cwd/project are read from here. */
  live: SheetLiveInfo;
  setLive: Dispatch<SetStateAction<SheetLiveInfo>>;
  /** Session-list row cwd fallback (archived / read-only side chats without live info). */
  fallbackCwd?: string | null;
  /** Session write capability (`canWrite`; archived is passed separately). */
  writable: boolean;
  archived: boolean;
  online: boolean;
  /** A turn is running/queued for this session. */
  running: boolean;
  /** Other local work is in flight (sending/branching). */
  busy?: boolean;
  compacting: boolean;
  /** Known titles for the duplicate-title pre-check (other sessions). */
  takenTitles?: readonly string[];
  client: ChatTransport;
  /** The session's CAS fences shared with the Model & Thinking sheet / compaction. */
  fence: MutableRefObject<{ revision: number | null; generation: number | null }>;
  /** Called after a successful rename so the screen updates its header title and session list. */
  onTitleChanged?: (title: string) => void;
  /** Called after a successful workspace move (e.g. refresh the session list rows). */
  onWorkspaceChanged?: (cwd: string) => void;
  /** Called on a stale CAS fence so the screen takes a fresh snapshot (like compact). */
  refreshSession?: () => void;
}

export { displayOptionsOf };

interface InternalProjectsState {
  state: ProjectsLoadState;
  message?: string;
}

export function useSessionSettings(input: SessionSettingsInput): SessionSettings {
  const {
    profile, kind, sessionId, sessionConfirmed = true, title, live, setLive, fallbackCwd, writable, archived, online,
    running, busy, compacting, takenTitles, client, fence,
    onTitleChanged, onWorkspaceChanged, refreshSession,
  } = input;

  const prefs = usePrefs();
  const displayMap = useSyncExternalStore(sessionDisplayStore.subscribe, sessionDisplayStore.get);
  useEffect(() => { void sessionDisplayStore.load().catch(() => {}); }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [projectState, setProjectState] = useState<InternalProjectsState>({ state: 'idle' });
  const [projectList, setProjectList] = useState<ProjectInfo[]>([]);
  const [workspaceUnsupported, setWorkspaceUnsupported] = useState(false);
  const projectStateRef = useRef(projectState);
  projectStateRef.current = projectState;
  const projectRequest = useRef(0);
  const projectLoading = useRef<Promise<void> | null>(null);

  const loadProjects = useCallback(async (): Promise<void> => {
    const current = projectStateRef.current.state;
    if (current === 'loading' && projectLoading.current) return projectLoading.current;
    if (current === 'ready' || current === 'unsupported') return;
    const token = ++projectRequest.current;
    setProjectState({ state: 'loading' });
    const task = (async () => {
      try {
        const result = await listProjects(client, profile);
        if (token !== projectRequest.current || !mounted.current) return;
        if (result.supported) {
          setProjectList(result.projects);
          setProjectState({ state: 'ready' });
        } else {
          setProjectList([]);
          setProjectState({ state: 'unsupported', message: 'このサーバーではプロジェクト一覧に対応していません' });
        }
      } catch {
        if (token !== projectRequest.current || !mounted.current) return;
        setProjectState({ state: 'error', message: 'プロジェクト一覧を取得できませんでした' });
      }
    })();
    projectLoading.current = task;
    void task.finally(() => { if (projectLoading.current === task) projectLoading.current = null; });
    return task;
  }, [client, profile]);

  // Load the profile's projects once a connected conversation exists so cwd → project display works
  // immediately; the sheet can call loadProjects() again to retry after an error.
  useEffect(() => {
    if (!online) return;
    if (kind === 'draft' && !sessionId) return;
    void loadProjects();
  }, [online, kind, sessionId, loadProjects]);

  const [pending, setPending] = useState<SessionSettingsPending>({ rename: false, workspace: false });
  const pendingRef = useRef(false);

  const rawCwd = typeof live?.cwd === 'string' ? live.cwd.trim() : '';
  const cwd = rawCwd || (typeof fallbackCwd === 'string' ? fallbackCwd.trim() : '') || null;
  const project = resolveSessionProject(live?.project, cwd, projectList);
  const items = useMemo(() => projectOptions(projectList), [projectList]);

  const stateRef = useRef({
    kind, sessionId, confirmed: sessionConfirmed, title: title ?? '', cwd, writable, archived, online, running,
    busy: !!busy || pendingRef.current, compacting,
    unsupported: workspaceUnsupported,
    takenTitles: takenTitles ?? [],
  });
  stateRef.current = {
    kind, sessionId, confirmed: sessionConfirmed, title: title ?? '', cwd, writable, archived, online, running,
    busy: !!busy || pendingRef.current, compacting,
    unsupported: workspaceUnsupported,
    takenTitles: takenTitles ?? [],
  };
  const callbacks = useRef({ onTitleChanged, onWorkspaceChanged, refreshSession });
  callbacks.current = { onTitleChanged, onWorkspaceChanged, refreshSession };

  const titleEdit = useMemo<EditGuard>(
    () => titleEditGuard({ kind, writable, archived, online, compacting }),
    [kind, writable, archived, online, compacting],
  );
  const workspaceEdit = useMemo<EditGuard>(
    () => workspaceEditGuard({
      kind, writable, archived, online, running,
      busy: !!busy || pending.rename || pending.workspace,
      compacting,
      unsupported: workspaceUnsupported,
    }),
    [kind, writable, archived, online, running, busy, pending.rename, pending.workspace, compacting, workspaceUnsupported],
  );

  const rename = useCallback(async (raw: string): Promise<SessionSettingsResult> => {
    const s = stateRef.current;
    const guard = titleEditGuard({
      kind: s.kind, writable: s.writable, archived: s.archived, online: s.online, compacting: s.compacting,
    });
    if (!guard.enabled) return { ok: false, message: guard.reason ?? '名前を変更できません' };
    if (pendingRef.current) return { ok: false, message: '処理中です' };
    const valid = validateSessionTitle(raw, s.title, s.takenTitles);
    if (!valid.ok) return { ok: false, message: valid.message };
    if (!valid.changed) return { ok: true };
    const id = s.sessionId;
    if (!id) return { ok: false, message: 'セッション情報を取得できません' };
    pendingRef.current = true;
    if (mounted.current) setPending((p) => ({ ...p, rename: true }));
    try {
      const result = await renameSession(client, id, valid.title, { ...fence.current }, profile);
      if (typeof result?.revision === 'number') fence.current.revision = result.revision;
      if (typeof result?.execution_generation === 'number') fence.current.generation = result.execution_generation;
      const serverTitle = typeof result?.title === 'string' ? result.title.trim() : '';
      callbacks.current.onTitleChanged?.(serverTitle || valid.title);
      return { ok: true };
    } catch (e) {
      if (isStaleSessionError(e)) callbacks.current.refreshSession?.();
      return { ok: false, message: sessionSettingErrorMessage(e, 'title') };
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending((p) => ({ ...p, rename: false }));
    }
  }, [client, profile, fence]);

  const setWorkspace = useCallback(async (rawCwdValue: string): Promise<SessionSettingsResult> => {
    const s = stateRef.current;
    const guard = workspaceEditGuard({
      kind: s.kind, writable: s.writable, archived: s.archived, online: s.online, running: s.running,
      busy: s.busy || pendingRef.current, compacting: s.compacting, unsupported: s.unsupported,
    });
    if (!guard.enabled) return { ok: false, message: guard.reason ?? 'Workspace を変更できません' };
    const target = normalizeWorkspacePath(rawCwdValue);
    if (!target) return { ok: false, message: '変更先のフォルダを指定してください' };
    if (s.cwd && normalizeWorkspacePath(s.cwd) === target) return { ok: true };
    const id = s.sessionId;
    if (!id) return { ok: false, message: 'セッション情報を取得できません' };
    pendingRef.current = true;
    if (mounted.current) setPending((p) => ({ ...p, workspace: true }));
    try {
      const result = await setSessionWorkspace(client, id, target, { ...fence.current }, profile);
      if (typeof result?.revision === 'number') fence.current.revision = result.revision;
      if (typeof result?.execution_generation === 'number') fence.current.generation = result.execution_generation;
      const nextCwd = normalizeWorkspacePath(typeof result?.cwd === 'string' ? result.cwd : target) || target;
      const livePatch: SheetLiveInfo = { cwd: nextCwd };
      if (result && typeof result === 'object' && 'project' in result) livePatch.project = projectRefOf(result.project);
      // A session.info published before this answer may already carry the new cwd + project ref: keep it.
      // Without a project in the result/patch, a changed cwd clears the old ref for cwd/list re-resolution.
      setLive((prev) => mergeSheetLiveInfo(prev, livePatch));
      callbacks.current.onWorkspaceChanged?.(nextCwd);
      return { ok: true };
    } catch (e) {
      if (isUnsupportedMutationError(e)) {
        stateRef.current.unsupported = true;
        if (mounted.current) setWorkspaceUnsupported(true);
      }
      if (isStaleSessionError(e)) callbacks.current.refreshSession?.();
      return { ok: false, message: sessionSettingErrorMessage(e, 'workspace') };
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending((p) => ({ ...p, workspace: false }));
    }
  }, [client, profile, fence, setLive]);

  const displayEditable = sessionDisplayEditable(profile, sessionId, sessionConfirmed);
  const overrideKey = displayEditable && sessionId ? sessionDisplayKey(profile, sessionId) : null;
  const override = overrideKey ? displayMap[overrideKey] : undefined;
  const display: SessionSettingsDisplay = { ...effectiveDisplay(override, prefs), editable: displayEditable };

  const setDisplay = useCallback((key: DisplayKey, value: boolean) => {
    const s = stateRef.current;
    if (!s.sessionId || !sessionDisplayEditable(profile, s.sessionId, s.confirmed)) return;
    void sessionDisplayStore.setDisplay(profile, s.sessionId, key, value).catch(() => {});
  }, [profile]);

  const resetDisplay = useCallback(() => {
    const s = stateRef.current;
    if (!s.sessionId || !sessionDisplayEditable(profile, s.sessionId, s.confirmed)) return;
    void sessionDisplayStore.resetDisplay(profile, s.sessionId).catch(() => {});
  }, [profile]);

  const projects = useMemo<ProjectsView>(() => ({
    state: projectState.state,
    items,
    ...(projectState.message ? { message: projectState.message } : {}),
  }), [projectState.state, projectState.message, items]);

  return {
    kind,
    title: (title ?? '').trim(),
    titleEdit,
    rename,
    cwd,
    project,
    workspaceEdit,
    projects,
    loadProjects,
    setWorkspace,
    profileName: profile,
    display,
    setDisplay,
    resetDisplay,
    pending,
  };
}
