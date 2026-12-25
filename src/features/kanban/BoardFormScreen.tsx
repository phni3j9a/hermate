// D-BoardNew / D-BoardEdit: the board form as its own mock page — fields in the
// mock order (name, slug on create, icon, description, palette colour, default
// workdir, project), the server-derived workspace kind as read-only info, and a
// fixed bottom save action. Edit reuses `editSlug` and keeps the slug immutable;
// validation, project grouping and the create/update API constraints stay shared.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  AppIcon, EmptyState, FieldNote, MockPage, PrimaryButton, Spinner, Tap, hapticSelection,
} from '../../components';
import type { KanbanBoardMeta, KanbanProject } from '../../hermes/kanban/types';
import type { RootScreenProps } from '../../navigation/types';
import { agentColor, fontStyle, readableInk, useTheme } from '../../theme';
import { Field, Note, Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  BOARD_COLOR_PRESETS, boardColor, boardFormFromMeta, boardSlugFromName, buildBoardCreateInput,
  buildBoardUpdatePatch, emptyKanbanBoardForm, findBoardProject, groupProjectsByAgent, workspaceKindLabel,
  type KanbanBoardFormState,
} from './kanban-phase4-logic';
import { BriefField, ChoiceRow, KanbanLoading, SectionTitle, WarnCallout, useAgentName } from './parts';
import { useKanban } from './use-kanban';

type FieldKey = 'name' | 'slug' | 'defaultWorkdir';
type FieldErrors = Partial<Record<FieldKey, string>>;

export function BoardFormScreen({ navigation, route }: RootScreenProps<'BoardForm'>) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const params = route.params;
  const editSlug = (params.editSlug ?? '').trim();
  const editing = editSlug.length > 0;
  const kanban = useKanban({ board: params.board, profile: params.profile, assignee: '' });
  const {
    boards, api, readOnly, state, error, connected,
  } = kanban;

  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);
  const busyRef = useRef(false);
  const editBase = useRef<KanbanBoardMeta | null>(null);

  const [form, setForm] = useState<KanbanBoardFormState>(emptyKanbanBoardForm);
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<KanbanProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectsTick, setProjectsTick] = useState(0);

  const meta = useMemo(
    () => (editing ? (boards ?? []).find((board) => board.slug === editSlug && !board.archived) ?? null : null),
    [boards, editing, editSlug],
  );
  const groups = useMemo(() => groupProjectsByAgent(projects), [projects]);

  // Read-only users cannot edit boards (same guard as the old sheet, now a screen).
  useEffect(() => {
    if (readOnly && navigation.isFocused?.() !== false) navigation.goBack();
  }, [navigation, readOnly]);

  // Populate the form once per target; a live board-list refresh must not overwrite edits.
  useEffect(() => {
    if (editing && !meta) return;
    if (editBase.current?.slug === meta?.slug) return;
    editBase.current = meta;
    setForm(meta ? boardFormFromMeta(meta) : emptyKanbanBoardForm());
    setSlugEdited(false);
    setErrors({});
    setServerError(null);
  }, [editing, editSlug, meta]);

  // Offer every agent's projects; retry refetches.
  useEffect(() => {
    if (readOnly) return;
    let live = true;
    setProjectsLoading(true);
    setProjectsError(null);
    void api.fetchProjects({ allAgents: true }).then((list) => {
      if (!live) return;
      setProjects(Array.isArray(list) ? list : []);
      setProjectsLoading(false);
    }).catch((e) => {
      if (!live) return;
      setProjectsError(describeKanbanFailure(e));
      setProjectsLoading(false);
    });
    return () => { live = false; };
  }, [api, projectsTick, readOnly]);

  // Older boards may not have recorded the owning agent: resolve it from the
  // project list for picker highlighting (the update patch ignores this when
  // the linked project id is unchanged and meta has no owner).
  useEffect(() => {
    if (!editing || !meta?.project_id || meta.project_profile) return;
    const match = findBoardProject(projects, meta.project_id, '');
    if (!match) return;
    setForm((prev) => prev.projectId === meta.project_id && !prev.projectProfile.trim()
      ? { ...prev, projectProfile: (match.profile ?? '').trim() }
      : prev);
  }, [editing, meta?.project_id, meta?.project_profile, projects]);

  const clearError = (key: FieldKey) => {
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
    if (serverError) setServerError(null);
  };

  const changeName = (value: string) => {
    clearError('name');
    if (!editing && !slugEdited && errors.slug) setErrors((prev) => ({ ...prev, slug: undefined }));
    setForm((prev) => ({
      ...prev,
      name: value,
      ...(!editing && !slugEdited ? { slug: boardSlugFromName(value) } : {}),
    }));
  };
  const changeSlug = (value: string) => {
    setSlugEdited(true);
    clearError('slug');
    setForm((prev) => ({ ...prev, slug: value.toLowerCase() }));
  };
  const changeWorkdir = (value: string) => {
    clearError('defaultWorkdir');
    setForm((prev) => ({ ...prev, defaultWorkdir: value }));
  };
  const pickProject = (project: KanbanProject | null) => {
    hapticSelection();
    if (serverError) setServerError(null);
    setForm((prev) => ({
      ...prev,
      projectId: project ? project.id : '',
      projectProfile: project ? (project.profile ?? '').trim() : '',
    }));
  };

  const leave = () => {
    if (!busyRef.current) navigation.goBack();
  };
  const finish = () => {
    if (aliveRef.current && navigation.isFocused?.() !== false) navigation.goBack();
  };
  const submit = async () => {
    if (busyRef.current || readOnly || !connected || state !== 'ready') return;
    setServerError(null);
    if (!editing) {
      const built = buildBoardCreateInput(form, boards);
      if (!built.ok) {
        setErrors({ [built.field]: built.message });
        return;
      }
      setErrors({});
      busyRef.current = true;
      setBusy(true);
      try {
        await kanban.createBoard(built.value);
        busyRef.current = false;
        if (aliveRef.current) setBusy(false);
        finish();
      } catch (e) {
        busyRef.current = false;
        if (!aliveRef.current) return;
        setBusy(false);
        setServerError(describeKanbanFailure(e));
      }
      return;
    }
    if (!meta || meta.slug !== editBase.current?.slug) return;
    const built = buildBoardUpdatePatch(form, editBase.current);
    if (!built.ok) {
      setErrors({ [built.field]: built.message });
      return;
    }
    // Do not overwrite concurrent changes to fields the editor left alone.
    const before = boardFormFromMeta(editBase.current);
    for (const key of ['name', 'icon', 'color', 'description'] as const) {
      if (before[key].trim() === built.value[key]) delete built.value[key];
    }
    if (!Object.keys(built.value).length) return finish();
    setErrors({});
    busyRef.current = true;
    setBusy(true);
    try {
      await kanban.updateBoard(meta.slug, built.value);
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
      finish();
    } catch (e) {
      busyRef.current = false;
      if (!aliveRef.current) return;
      setBusy(false);
      setServerError(describeKanbanFailure(e));
    }
  };

  if (readOnly) return null;

  const title = editing ? 'ボードを編集' : '新しいボード';
  const unsupportedMessage = error?.message ?? 'このサーバーは Kanban に対応していません';
  const noSession = unsupportedMessage.includes('この接続');
  const unavailable = (() => {
    if (!connected) {
      return (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、ボードを編集できます。"
          style={{ paddingHorizontal: 4, paddingBottom: 24 }} />
      );
    }
    if (state === 'unsupported') {
      return (
        <EmptyState icon="cloud-off" title={unsupportedMessage}
          body={noSession ? 'HTTP セッションのある接続で Kanban を利用できます。' : 'サーバーで Kanban プラグインが有効になっている必要があります。'}
          style={{ paddingHorizontal: 4, paddingBottom: 24 }} />
      );
    }
    if (state === 'auth') {
      return (
        <EmptyState icon="circle-alert" title="サインインが必要です" body={error?.message}
          style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
          <PrimaryButton label="再読み込み" icon="refresh-cw" onPress={() => void kanban.reload()}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    }
    if (state === 'error') {
      return (
        <EmptyState icon="circle-alert" title="ボードを読み込めませんでした" body={error?.message}
          style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
          <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void kanban.reload()}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    }
    if (state === 'loading') return <KanbanLoading />;
    if (editing && !meta) {
      return (
        <EmptyState icon="circle-alert" title="ボードが見つかりません" body="削除されたか、アーカイブされた可能性があります。"
          style={{ paddingHorizontal: 4, paddingBottom: 24 }} />
      );
    }
    if (editing && editBase.current?.slug !== editSlug) return <KanbanLoading />;
    return null;
  })();

  if (unavailable) {
    return (
      <MockPage title={title} close onBack={leave}>
        {unavailable}
      </MockPage>
    );
  }

  const currentColor = form.color.trim();
  const extraColor = currentColor && !BOARD_COLOR_PRESETS.some((preset) => preset.value.toLowerCase() === currentColor.toLowerCase())
    ? currentColor : '';
  const extraSwatch = extraColor ? boardColor(extraColor, theme) : null;
  const activeMeta = editing ? meta : null;
  const workspaceKind = activeMeta
    ? workspaceKindLabel(activeMeta.default_workspace_kind)
    : '保存後にサーバーが決定';
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const label = { ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  return (
    <MockPage
      title={title}
      close
      onBack={leave}
      act={{
        label: busy ? (editing ? '保存中…' : '作成中…') : (editing ? '保存' : '作成'),
        onPress: () => submit(),
        disabled: busy,
        busy,
      }}
    >
      <View style={{ gap: 14 }}>
        {serverError ? (
          <Notice tone="error" text={serverError} action="閉じる" onAction={() => setServerError(null)} />
        ) : null}

        <Field flat label="ボード名" value={form.name} onChangeText={changeName} autoFocus={!editing}
          placeholder="例: 図書館の改装" error={!!errors.name} autoCorrect={false}>
          {errors.name ? <FieldNote alert>{errors.name}</FieldNote> : null}
        </Field>
        {!editing ? (
          <Field flat label="識別子（slug）" value={form.slug} onChangeText={changeSlug} placeholder="library"
            autoCapitalize="none" autoCorrect={false} error={!!errors.slug}>
            {errors.slug
              ? <FieldNote alert>{errors.slug}</FieldNote>
              : <FieldNote>半角英小文字・数字・-・_（1〜64 文字、先頭は英数字）</FieldNote>}
          </Field>
        ) : (
          <Text style={{ paddingHorizontal: 4, ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
            {`識別子: ${activeMeta?.slug ?? form.slug}`}
          </Text>
        )}

        <Field flat label="アイコン（任意）" value={form.icon} maxLength={8}
          onChangeText={(value) => { setForm((prev) => ({ ...prev, icon: value })); if (serverError) setServerError(null); }}
          placeholder="例: 月" autoCorrect={false}>
          <FieldNote>名前の横に表示する1文字です。</FieldNote>
        </Field>

        <BriefField value={form.description}
          onChangeText={(value) => { setForm((prev) => ({ ...prev, description: value })); if (serverError) setServerError(null); }}
          label="説明（任意）" placeholder="ボードの目的やメモ" minHeight={76} />

        <View style={{ gap: 6 }}>
          <Text style={{ paddingHorizontal: 4, ...label }}>色（任意）</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="ボードの色"
            style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2 }}>
            <Tap haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: !currentColor }}
              accessibilityLabel="色: なし" onPress={() => { setForm((prev) => ({ ...prev, color: '' })); if (serverError) setServerError(null); }}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{
                width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center',
                ...(!currentColor ? { boxShadow: `0 0 0 2px ${theme.surface}, 0 0 0 4px ${theme.fg}` } : null),
              }}>
                <AppIcon name="x" size={14} strokeWidth={2.2} color={theme.fg2} />
              </View>
            </Tap>
            {BOARD_COLOR_PRESETS.map((preset) => {
              const on = currentColor.toLowerCase() === preset.value.toLowerCase();
              const swatch = agentColor(preset.value, theme.dark);
              return (
                <Tap key={preset.value} haptic="selection" accessibilityRole="radio"
                  accessibilityState={{ checked: on }} accessibilityLabel={`色: ${preset.label}`}
                  onPress={() => { setForm((prev) => ({ ...prev, color: preset.value })); if (serverError) setServerError(null); }}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{
                    width: 32, height: 32, borderRadius: 16, backgroundColor: swatch,
                    alignItems: 'center', justifyContent: 'center',
                    ...(on ? { boxShadow: `0 0 0 2px ${theme.surface}, 0 0 0 4px ${theme.fg}` } : null),
                  }}>
                    {on ? <AppIcon name="check" size={15} strokeWidth={2.8} color={readableInk(swatch)} /> : null}
                  </View>
                </Tap>
              );
            })}
            {extraSwatch ? (() => {
              const on = currentColor.toLowerCase() === extraColor.toLowerCase();
              return (
                <Tap haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                  accessibilityLabel="色: 現在の色"
                  onPress={() => { if (serverError) setServerError(null); }}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{
                    width: 32, height: 32, borderRadius: 16, backgroundColor: extraSwatch,
                    alignItems: 'center', justifyContent: 'center',
                    ...(on ? { boxShadow: `0 0 0 2px ${theme.surface}, 0 0 0 4px ${theme.fg}` } : null),
                  }}>
                    {on ? <AppIcon name="check" size={15} strokeWidth={2.8} color={readableInk(extraSwatch)} /> : null}
                  </View>
                </Tap>
              );
            })() : null}
          </View>
        </View>

        <Field flat label="既定の作業ディレクトリ（任意）" value={form.defaultWorkdir} onChangeText={changeWorkdir}
          placeholder="/path/to/project" autoCapitalize="none" autoCorrect={false} error={!!errors.defaultWorkdir}>
          {errors.defaultWorkdir ? <FieldNote alert>{errors.defaultWorkdir}</FieldNote> : null}
        </Field>
        <Note icon="info">サーバー上の既存の絶対パスを指定します。空欄ならプロジェクトのリポジトリなどボードの既定に従います。</Note>

        <View style={{ gap: 6 }}>
          <SectionTitle>プロジェクト</SectionTitle>
          {editing && activeMeta?.project_owner_missing && activeMeta.project_profile ? (
            <WarnCallout title="プロジェクトの所有者が見つかりません">
              {`このボードのプロジェクトはエージェント「${nameOf(activeMeta.project_profile)}」のものでしたが、そのエージェントにはもうありません。ここでプロジェクトを選び直すまで新しいタスクは作成できません。`}
            </WarnCallout>
          ) : null}
          {projectsLoading ? (
            <View style={{ paddingVertical: 14, alignItems: 'center' }}>
              <Spinner size={18} />
            </View>
          ) : projectsError ? (
            <Notice tone="error" text={projectsError} action="再試行" onAction={() => setProjectsTick((tick) => tick + 1)} />
          ) : (
            <View accessibilityRole="radiogroup" accessibilityLabel="ボードのプロジェクト">
              <ChoiceRow first title="なし" subtitle="プロジェクトを紐付けません（スクラッチのサンドボックス）"
                selected={!form.projectId.trim()} onPress={() => pickProject(null)} />
              {groups.map((group) => (
                <View key={group.profile || '__self__'}>
                  {group.profile ? (
                    <View style={{ marginTop: 4, borderTopWidth: 1, borderTopColor: theme.line, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 2 }}>
                      <Text style={{ ...fontStyle('600'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                        {nameOf(group.profile)}
                      </Text>
                    </View>
                  ) : null}
                  {group.projects.map((project, projectIndex) => {
                    const selected = form.projectId.trim() === project.id
                      && (!form.projectProfile.trim() || form.projectProfile.trim() === (project.profile ?? '').trim());
                    const leading = (
                      <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                        {project.icon
                          ? <Text style={{ fontSize: 13, lineHeight: 18 }}>{project.icon}</Text>
                          : <AppIcon name="folder" size={15} strokeWidth={2} color={theme.fg2} />}
                      </View>
                    );
                    return (
                      <ChoiceRow key={`${group.profile}:${project.id}`}
                        first={!!group.profile && projectIndex === 0}
                        title={project.name || project.id}
                        subtitle={project.primary_path || undefined}
                        leading={leading}
                        selected={selected}
                        accessibilityLabel={`プロジェクト: ${project.name || project.id}`}
                        onPress={() => pickProject(project)} />
                    );
                  })}
                </View>
              ))}
              {!groups.length ? (
                <Text style={{ paddingHorizontal: 2, paddingTop: 8, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
                  利用できるプロジェクトはありません。
                </Text>
              ) : null}
            </View>
          )}
          <Note icon="info">プロジェクトを紐付けると、新しいタスクはそのリポジトリで作業します。プロジェクトの管理は hermes project で行えます。</Note>
        </View>

        <View style={{ borderRadius: 18, backgroundColor: theme.fill, paddingHorizontal: 14, paddingVertical: 12, gap: 2 }}>
          <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>ワークスペース種別（読み取り専用）</Text>
          <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{workspaceKind}</Text>
          <Text style={sub}>サーバーが作業ディレクトリとプロジェクトから決めます。</Text>
        </View>
      </View>
    </MockPage>
  );
}
