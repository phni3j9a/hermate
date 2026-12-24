// Board create / edit sheet (Phase 4): name (+ slug on create), description,
// icon, preset color palette, default server workdir, read-only server-derived
// workspace kind, and a Project picker (any agent, "なし" to unlink). Server 400s
// are shown inline; `readOnly` closes the sheet like the reassign sheet.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, FieldNote, PrimaryButton, SecondaryButton, Spinner, Tap, hapticSelection, useKeyboardHeight,
} from '../../components';
import type { KanbanApi, KanbanBoardPatch, NewKanbanBoardInput } from '../../hermes/kanban/kanban-api';
import type { KanbanBoardMeta, KanbanProject } from '../../hermes/kanban/types';
import { fontStyle, luminance, useTheme } from '../../theme';
import { Field, Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  BOARD_COLOR_PRESETS, boardColor, boardFormFromMeta, boardSlugFromName, buildBoardCreateInput,
  buildBoardUpdatePatch, emptyKanbanBoardForm, findBoardProject, groupProjectsByAgent, workspaceKindLabel,
  type KanbanBoardFormState,
} from './kanban-phase4-logic';
import { BriefField, ChoiceRow, SectionTitle, WarnCallout, useAgentName } from './parts';

type FieldKey = 'name' | 'slug' | 'defaultWorkdir';
type FieldErrors = Partial<Record<FieldKey, string>>;

export interface BoardFormSheetProps {
  visible: boolean;
  mode: 'create' | 'edit';
  board: KanbanBoardMeta | null;
  api: KanbanApi;
  readOnly: boolean;
  /** Existing boards (live ones are used to refuse create-slug collisions client-side). */
  existingBoards?: readonly Pick<KanbanBoardMeta, 'slug' | 'archived'>[];
  onClose: () => void;
  onCreate: (input: NewKanbanBoardInput) => Promise<void> | void;
  onUpdate: (slug: string, patch: KanbanBoardPatch) => Promise<void> | void;
}

const swatchCheckColor = (value: string): string => {
  const hex = boardColor(value);
  if (!hex) return '#ffffff';
  const full = hex.length === 4
    ? `#${hex.slice(1).split('').map((c) => `${c}${c}`).join('')}`
    : hex;
  if (!/^#[0-9a-fA-F]{6}$/.test(full)) return full.toLowerCase() === '#ffffff' ? '#1f2937' : '#ffffff';
  return luminance(full) > 0.55 ? '#1f2937' : '#ffffff';
};

export function BoardFormSheet({
  visible, mode, board, api, readOnly, existingBoards, onClose, onCreate, onUpdate,
}: BoardFormSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const nameOf = useAgentName();
  const [form, setForm] = useState<KanbanBoardFormState>(emptyKanbanBoardForm);
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<KanbanProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectsTick, setProjectsTick] = useState(0);
  const [shownTarget, setShownTarget] = useState<{ mode: 'create' | 'edit'; board: KanbanBoardMeta | null }>({ mode, board });
  const busyRef = useRef(false);

  // Keep the last target rendered while the sheet slides out.
  useEffect(() => {
    if (visible) setShownTarget({ mode, board });
  }, [visible, mode, board?.slug]);
  const activeMode = visible ? mode : shownTarget.mode;
  const activeBoard = visible ? board : shownTarget.board;

  // Fresh state each open / target change.
  useEffect(() => {
    if (!visible) return;
    setForm(board ? boardFormFromMeta(board) : emptyKanbanBoardForm());
    setSlugEdited(false);
    setErrors({});
    setServerError(null);
    setBusy(false);
    busyRef.current = false;
  }, [visible, mode, board?.slug]);

  useEffect(() => {
    if (readOnly && visible) onClose();
  }, [readOnly, visible, onClose]);

  // Offer every agent's projects; refetched whenever the sheet opens.
  useEffect(() => {
    if (!visible) return;
    let live = true;
    setProjectsLoading(true);
    setProjectsError(null);
    void api.fetchProjects({ allAgents: true })
      .then((list) => {
        if (!live) return;
        setProjects(Array.isArray(list) ? list : []);
        setProjectsLoading(false);
      })
      .catch((e) => {
        if (!live) return;
        setProjectsError(describeKanbanFailure(e));
        setProjectsLoading(false);
      });
    return () => { live = false; };
  }, [visible, api, projectsTick]);

  // Older boards may not have recorded the owning agent: resolve it from the
  // project list for picker highlighting (the update patch ignores this when
  // the linked project id is unchanged and meta has no owner).
  useEffect(() => {
    if (!visible || mode !== 'edit' || !board?.project_id || board.project_profile) return;
    const match = findBoardProject(projects, board.project_id, '');
    if (!match) return;
    setForm((prev) => prev.projectId === board.project_id && !prev.projectProfile.trim()
      ? { ...prev, projectProfile: (match.profile ?? '').trim() }
      : prev);
  }, [visible, mode, board?.project_id, board?.project_profile, projects]);

  const groups = useMemo(() => groupProjectsByAgent(projects), [projects]);
  const scrollMax = Math.max(170, Math.min(height * 0.6, height - keyboard - 196));
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const label = { ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  const clearError = (key: FieldKey) => {
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
    if (serverError) setServerError(null);
  };

  const changeName = (value: string) => {
    clearError('name');
    if (mode === 'create' && !slugEdited) {
      if (errors.slug) setErrors((prev) => ({ ...prev, slug: undefined }));
    }
    setForm((prev) => ({
      ...prev,
      name: value,
      ...(mode === 'create' && !slugEdited ? { slug: boardSlugFromName(value) } : {}),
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

  const close = () => {
    if (busyRef.current || busy) return;
    onClose();
  };

  const submit = async () => {
    if (busyRef.current || readOnly) return;
    setServerError(null);
    if (activeMode === 'create') {
      const built = buildBoardCreateInput(form, existingBoards);
      if (!built.ok) {
        setErrors({ [built.field]: built.message });
        return;
      }
      setErrors({});
      busyRef.current = true;
      setBusy(true);
      try {
        await onCreate(built.value);
        busyRef.current = false;
        setBusy(false);
        onClose();
      } catch (e) {
        busyRef.current = false;
        setBusy(false);
        setServerError(describeKanbanFailure(e));
      }
      return;
    }
    const built = buildBoardUpdatePatch(form, activeBoard);
    if (!built.ok) {
      setErrors({ [built.field]: built.message });
      return;
    }
    if (!activeBoard) return;
    setErrors({});
    busyRef.current = true;
    setBusy(true);
    try {
      await onUpdate(activeBoard.slug, built.value);
      busyRef.current = false;
      setBusy(false);
      onClose();
    } catch (e) {
      busyRef.current = false;
      setBusy(false);
      setServerError(describeKanbanFailure(e));
    }
  };

  const currentColor = form.color.trim();
  const extraColor = currentColor && !BOARD_COLOR_PRESETS.some((preset) => preset.value.toLowerCase() === currentColor.toLowerCase())
    ? currentColor : '';
  const extraValid = !!boardColor(extraColor);
  const workspaceKind = activeMode === 'edit' && activeBoard
    ? workspaceKindLabel(activeBoard.default_workspace_kind)
    : '保存後にサーバーが決定';

  return (
    <KeyboardSheet visible={visible && !readOnly} onClose={close} title={activeMode === 'create' ? '新しいボード' : 'ボードを編集'}>
      <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          {serverError ? (
            <Notice tone="error" text={serverError} action="閉じる" onAction={() => setServerError(null)} />
          ) : null}

          <Field flat label="ボード名" value={form.name} onChangeText={changeName} autoFocus={activeMode === 'create'}
            placeholder="例: 図書館の改装" error={!!errors.name} autoCorrect={false}>
            {errors.name ? <FieldNote alert>{errors.name}</FieldNote> : null}
          </Field>
          {activeMode === 'create' ? (
            <Field flat label="識別子（slug）" value={form.slug} onChangeText={changeSlug} placeholder="library"
              autoCapitalize="none" autoCorrect={false} error={!!errors.slug}>
              {errors.slug
                ? <FieldNote alert>{errors.slug}</FieldNote>
                : <FieldNote>半角英小文字・数字・-・_（1〜64 文字、先頭は英数字）</FieldNote>}
            </Field>
          ) : (
            <Text style={{ paddingHorizontal: 4, ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
              {`識別子: ${activeBoard?.slug ?? form.slug}`}
            </Text>
          )}

          <BriefField value={form.description}
            onChangeText={(value) => { setForm((prev) => ({ ...prev, description: value })); if (serverError) setServerError(null); }}
            label="説明（任意）" placeholder="ボードの目的やメモ" minHeight={76} />

          <View style={{ gap: 6 }}>
            <Field flat label="アイコン（任意）" value={form.icon} maxLength={8}
              onChangeText={(value) => { setForm((prev) => ({ ...prev, icon: value })); if (serverError) setServerError(null); }}
              placeholder="例: 月" autoCorrect={false}>
              <FieldNote>名前の横に表示する1文字です。</FieldNote>
            </Field>
          </View>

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
                return (
                  <Tap key={preset.value} haptic="selection" accessibilityRole="radio"
                    accessibilityState={{ checked: on }} accessibilityLabel={`色: ${preset.label}`}
                    onPress={() => { setForm((prev) => ({ ...prev, color: preset.value })); if (serverError) setServerError(null); }}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <View style={{
                      width: 32, height: 32, borderRadius: 16, backgroundColor: preset.value,
                      alignItems: 'center', justifyContent: 'center',
                      ...(on ? { boxShadow: `0 0 0 2px ${theme.surface}, 0 0 0 4px ${theme.fg}` } : null),
                    }}>
                      {on ? <AppIcon name="check" size={15} strokeWidth={2.8} color={swatchCheckColor(preset.value)} /> : null}
                    </View>
                  </Tap>
                );
              })}
              {extraValid ? (() => {
                const on = currentColor.toLowerCase() === extraColor.toLowerCase();
                return (
                  <Tap haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                    accessibilityLabel="色: 現在の色"
                    onPress={() => { if (serverError) setServerError(null); }}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <View style={{
                      width: 32, height: 32, borderRadius: 16, backgroundColor: extraColor,
                      alignItems: 'center', justifyContent: 'center',
                      ...(on ? { boxShadow: `0 0 0 2px ${theme.surface}, 0 0 0 4px ${theme.fg}` } : null),
                    }}>
                      {on ? <AppIcon name="check" size={15} strokeWidth={2.8} color={swatchCheckColor(extraColor)} /> : null}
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

          <View style={{ borderRadius: 18, backgroundColor: theme.fill, paddingHorizontal: 14, paddingVertical: 12, gap: 2 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>ワークスペース種別（読み取り専用）</Text>
            <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{workspaceKind}</Text>
            <Text style={sub}>サーバーが作業ディレクトリとプロジェクトから決めます。</Text>
          </View>

          <View style={{ gap: 6 }}>
            <SectionTitle>プロジェクト</SectionTitle>
            {activeMode === 'edit' && activeBoard?.project_owner_missing && activeBoard.project_profile ? (
              <WarnCallout title="プロジェクトの所有者が見つかりません">
                {`このボードのプロジェクトはエージェント「${nameOf(activeBoard.project_profile)}」のものでしたが、そのエージェントにはもうありません。ここでプロジェクトを選び直すまで新しいタスクは作成できません。`}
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
        </View>
      </ScrollView>
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" disabled={busy} onPress={close} />
        <PrimaryButton
          label={busy
            ? (activeMode === 'create' ? '作成中…' : '保存中…')
            : (activeMode === 'create' ? '作成' : '保存')}
          busy={busy}
          disabled={busy}
          onPress={() => void submit()}
          style={{ flex: 1, height: 48, borderRadius: 24 }}
        />
      </View>
    </KeyboardSheet>
  );
}
