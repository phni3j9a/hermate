import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, AppSwitch, BottomSheet, Card, FieldNote, PressableRow, PrimaryButton, SecondaryButton, Separator,
  Spinner, Tap, TextButton, TextField, useKeyboardHeight,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { baseName } from '../chat/logic/attachments';
import { ContextDetails, ContextSummary, type ContextDetailsProps } from '../chat/thread/ContextSheet';
import { Icon } from '../chat/thread/Icon';
import { BotIcon, type BotIconName } from './bot-icons';
import { normalizeWorkspacePath, TITLE_MAX_LENGTH, type DisplayKey, type ProjectOption } from './session-settings';
import type { SessionSettings } from './useSessionSettings';

const TITLES = { root: 'セッション設定', usage: '使用状況', title: 'タイトルを変更', workspace: 'ワークスペース' };
type Page = keyof typeof TITLES;
type Props = ContextDetailsProps & { settings: SessionSettings; onProfile: () => void };
const row = { paddingHorizontal: 16, paddingVertical: 12, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 } as const;
const labelStyle = { ...fontStyle('500'), fontSize: 15, lineHeight: 22 };
const noteStyle = { ...fontStyle(), fontSize: 13, lineHeight: 20 };

function Heading({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={{ paddingHorizontal: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>;
}

function InfoRow({ icon, label, value, note, stacked, onPress }: {
  icon: BotIconName; label: string; value: string; note?: string; stacked?: boolean; onPress?: () => void;
}) {
  const { theme } = useTheme();
  return <PressableRow accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={[label, value, note].filter(Boolean).join('、')}
    accessibilityState={{ disabled: !onPress }} disabled={!onPress} onPress={onPress} style={row}>
    <BotIcon name={icon} size={20} color={theme.fg2} />
    <View style={{ flex: 1, gap: 2 }}>
      <View style={stacked ? { gap: 2 } : { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 8 }}>
        <Text style={{ ...labelStyle, color: theme.fg }}>{label}</Text>
        <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{value}</Text>
      </View>
      {note && <Text style={{ ...noteStyle, color: theme.fg2 }}>{note}</Text>}
    </View>
    {onPress && <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />}
  </PressableRow>;
}

function DisplayRow({ settings, option, label, description }: {
  settings: SessionSettings; option: DisplayKey; label: string; description: string;
}) {
  const { theme } = useTheme();
  const { value, overridden } = settings.display[option];
  const scope = overridden ? 'この会話のみ' : '設定に従う';
  return <View style={row}>
    <Icon name={option === 'toolCalls' ? 'wrench' : 'brain'} size={20} color={theme.fg2} />
    <View style={{ flex: 1, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8 }}>
        <Text style={{ ...labelStyle, color: theme.fg }}>{label}</Text>
        <Text style={{ ...fontStyle(overridden ? '600' : '400'), fontSize: 12, lineHeight: 18, color: overridden ? theme.fg : theme.fg2 }}>{scope}</Text>
      </View>
      <Text style={{ ...noteStyle, color: theme.fg2 }}>{description}</Text>
    </View>
    <AppSwitch label={`${label}を表示、${scope}`} value={value} disabled={!settings.display.editable}
      onValueChange={next => settings.setDisplay(option, next)} />
  </View>;
}

function Overview({ settings, usage, breakdown, loading, open, onProfile }: Pick<Props, 'settings' | 'usage' | 'breakdown' | 'loading' | 'onProfile'> & {
  open: (page: Page) => void;
}) {
  const { theme } = useTheme();
  const { kind, title, titleEdit, cwd, project, profileName, display } = settings;
  const workspace = project?.name ?? (cwd ? baseName(cwd) : '未取得');
  const overridden = display.toolCalls.overridden || display.thinking.overridden;
  return <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 8, paddingBottom: 8, gap: 14 }}>
    <ContextSummary usage={usage} breakdown={breakdown} loading={loading} onPress={() => open('usage')} />
    <Card style={{ boxShadow: theme.elevSoft }}>
      <InfoRow icon="pencil" label="タイトル" stacked value={kind === 'main' ? 'メインチャット' : title || 'タイトルなし'}
        note={titleEdit.reason} onPress={titleEdit.enabled ? () => open('title') : undefined} />
      <Separator left={48} />
      <InfoRow icon="folder" label="ワークスペース" value={workspace} note={cwd && cwd !== workspace ? cwd : undefined} onPress={() => open('workspace')} />
      <Separator left={48} />
      <InfoRow icon="user-round" label="プロフィール" value={profileName} onPress={onProfile} />
    </Card>
    <View style={{ gap: 4 }}>
      <View style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', alignItems: 'center', justifyContent: 'space-between' }}>
        <Heading>この会話で表示</Heading>
        {overridden && <Tap accessibilityLabel="この会話の表示を既定に戻す" haptic="selection" onPress={settings.resetDisplay}
          style={{ minHeight: 44, paddingHorizontal: 4, flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <BotIcon name="history" size={16} />
          <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>既定に戻す</Text>
        </Tap>}
      </View>
      <Card style={{ boxShadow: theme.elevSoft }}>
        <DisplayRow settings={settings} option="toolCalls" label="ツール呼び出し" description="ツールの実行内容を会話内に表示" />
        <Separator left={48} />
        <DisplayRow settings={settings} option="thinking" label="Thinking" description="対応モデルの思考過程を表示" />
      </Card>
      {!display.editable && <FieldNote>会話が保存されると表示を変更できます。</FieldNote>}
    </View>
  </ScrollView>;
}

function Projects({ settings, choose, target, error }: {
  settings: SessionSettings; choose: (project: ProjectOption) => void; target?: string; error?: string;
}) {
  const { theme } = useTheme();
  const { projects, loadProjects, cwd, pending } = settings;
  useEffect(() => { void loadProjects(); }, [loadProjects]);
  if (projects.state === 'loading' || projects.state === 'idle') return <FieldNote icon={<Spinner size={16} />}>プロジェクトを読み込んでいます…</FieldNote>;
  if (projects.state === 'error') return <View>
    <FieldNote alert>{projects.message ?? 'プロジェクト一覧を取得できませんでした'}</FieldNote>
    <TextButton label="再試行" accessibilityLabel="プロジェクト一覧の読み込みを再試行" icon="refresh-cw" onPress={loadProjects}
      style={{ height: 'auto', minHeight: 48 }} disabled={pending.workspace} />
  </View>;
  if (projects.state === 'unsupported') return <FieldNote>{projects.message ?? 'プロジェクト一覧には対応していません'}</FieldNote>;
  if (!projects.items.length) return <FieldNote>選択できるプロジェクトはありません</FieldNote>;
  return <Card style={{ boxShadow: theme.elevSoft }}>
    {projects.items.map((project, i) => {
      const selected = normalizeWorkspacePath(cwd) === project.primary_path;
      const busy = pending.workspace && target === project.id;
      return <React.Fragment key={project.id}>
        {i > 0 && <Separator />}
        <PressableRow accessibilityLabel={`${project.name}、${project.primary_path}`} accessibilityHint="このフォルダに変更します"
          accessibilityState={{ selected, disabled: pending.workspace, busy }} disabled={pending.workspace} haptic="selection"
          onPress={() => choose(project)} style={row}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ ...labelStyle, color: theme.fg }}>{project.name}</Text>
            <Text style={{ ...noteStyle, color: theme.fg2 }}>{project.primary_path}</Text>
          </View>
          {busy ? <Spinner size={18} /> : selected && <AppIcon name="check" size={20} color={theme.blue} />}
        </PressableRow>
        {target === project.id && error && <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}><FieldNote alert>{error}</FieldNote></View>}
      </React.Fragment>;
    })}
  </Card>;
}

function Editor({ settings, workspace, back }: { settings: SessionSettings; workspace: boolean; back: () => void }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const bottom = useSafeAreaInsets().bottom;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const fieldTop = useRef(0);
  const revealInput = () => { if (keyboard) scroll.current?.scrollTo({ y: fieldTop.current, animated: false }); };
  const [value, setValue] = useState(workspace ? settings.cwd ?? '' : settings.title);
  const [error, setError] = useState<string>();
  const [target, setTarget] = useState<string>();
  const guard = workspace ? settings.workspaceEdit : settings.titleEdit;
  const pending = workspace ? settings.pending.workspace : settings.pending.rename;
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const save = async (project?: ProjectOption) => {
    if (pending || !guard.enabled) return;
    Keyboard.dismiss();
    setTarget(project?.id);
    setError(undefined);
    const result = workspace ? await settings.setWorkspace(project?.primary_path ?? value) : await settings.rename(value);
    if (!mounted.current) return;
    if (result.ok) back();
    else setError(result.message);
  };
  const button = { height: 'auto', minHeight: 52, paddingVertical: 10, flexGrow: 1, flexShrink: 1, flexBasis: 104 * fontScale } as const;
  return <>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} onLayout={revealInput} onContentSizeChange={revealInput}
      contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 12, paddingBottom: 8, gap: 18 }}>
      {workspace && <View style={{ gap: 4 }}>
        <Heading>現在のフォルダ</Heading>
        {settings.project && <Text style={{ ...labelStyle, paddingHorizontal: 4, color: theme.fg }}>{settings.project.name}</Text>}
        <Text selectable style={{ ...fontStyle('400', true), fontSize: 14, lineHeight: 22, paddingHorizontal: 4, color: theme.fg }}>{settings.cwd ?? '未取得'}</Text>
      </View>}
      {/* The workspace guard also closes while our own request is pending. Keep the controls in place. */}
      {guard.enabled || pending ? <>
        {workspace && <View style={{ gap: 8 }}>
          <Heading>プロジェクトから選択</Heading>
          <Projects settings={settings} choose={save} target={target} error={error} />
        </View>}
        <View onLayout={e => { fieldTop.current = e.nativeEvent.layout.y; }} style={{ gap: 16 }}>
          <TextField label={workspace ? 'サーバー上の絶対パス' : 'タイトル'} placeholder={workspace ? '/home/user/project' : 'タイトルを入力'}
            value={value} onChangeText={text => { setValue(text); setError(undefined); }} autoFocus={!workspace} editable={!pending}
            autoCapitalize="none" autoCorrect={false} autoComplete="off" returnKeyType="done" onSubmitEditing={() => void save()}
            accessibilityState={{ disabled: pending }} error={!!error && !target}>
            {!workspace && <FieldNote>{`${TITLE_MAX_LENGTH}文字以内`}</FieldNote>}
            {error && !target && <FieldNote alert>{error}</FieldNote>}
          </TextField>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={back} disabled={pending} style={button} />
            <PrimaryButton label={workspace ? '適用' : '保存'} busy={pending && !target} disabled={!value.trim() || pending}
              onPress={() => void save()} style={button} />
          </View>
        </View>
      </> : <FieldNote alert={!!error}>{error ?? guard.reason ?? '変更できません'}</FieldNote>}
    </ScrollView>
    {keyboard > bottom && <View style={{ height: keyboard - bottom }} />}
  </>;
}

export function SessionSettingsSheet({ settings, onProfile, ...context }: Props) {
  const [page, setPage] = useState<Page>('root');
  // Keep the current page throughout the close animation; each new presentation starts at the summary.
  useEffect(() => { if (context.visible) setPage('root'); }, [context.visible]);
  const back = () => { Keyboard.dismiss(); setPage('root'); };
  const close = () => { Keyboard.dismiss(); context.onClose(); };
  return <BottomSheet visible={context.visible} title={TITLES[page]} onBack={page === 'root' ? undefined : back} onClose={close}>
    {/* The translucent Android Modal can extend below the app's own navigation-bar inset. */}
    <SafeAreaView edges={['bottom']} style={{ flexShrink: 1 }}>
      {page === 'root' ? <Overview settings={settings} usage={context.usage} breakdown={context.breakdown} loading={context.loading}
        open={setPage} onProfile={() => { close(); onProfile(); }} />
        : page === 'usage' ? <ContextDetails {...context} onClose={close} />
        : <Editor key={page} settings={settings} workspace={page === 'workspace'} back={back} />}
    </SafeAreaView>
  </BottomSheet>;
}
