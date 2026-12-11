// The project a new chat starts in (#53): the greeting with its project control (Home and an unsent chat), the sheet
// that picks one (プロジェクトなし / a registered project / フォルダから選ぶ…) and the folder picker over the app,
// whose path field and list follow each other both ways. Plus the project's initial badge (the drawer's rows, a chat).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, Modal, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, EmptyState, FieldNote, HeaderCircleButton, PressableRow, PrimaryButton, ScreenHeader, Spinner, Tap,
  hapticSelection, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { SPRING_SHEET, useSpringPresence } from '../../components/motion';
import { useHermesClient } from '../../hermes/client-context';
import type { ProjectInfo } from '../../hermes/vendor/gateway-contract.generated';
import { fontStyle, useTheme } from '../../theme';
import type { useProjects } from './hooks/useProjects';
import * as api from './logic/api';
import {
  breadcrumbs, browseFolder, isNoProjectPath, liveProjects, normalizePath, parentPath, projectBadge, projectChoice, projectPath,
  type Browse, type FsEntry, type ProjectChoice, type ProjectTag,
} from './logic/projects';
import { ChatIcon, RoundRow, type ChatIconName } from './parts';
import { useDelayed } from './thread/hooks';

type Projects = ReturnType<typeof useProjects>;

/** The flash when projects.create failed and the chat starts in the bare folder (useProjects `openFolder`). */
export const PROJECT_FALLBACK_NOTE = 'プロジェクトを登録できませんでした。フォルダだけを使います';

/** A choice's tag, keyed as the history's are (`p:<id>` / `d:<path>`), so a project keeps its badge colour. */
export const choiceTag = (c: NonNullable<ProjectChoice>): ProjectTag => ({
  key: c.projectId ? 'p:' + c.projectId : 'd:' + normalizePath(c.cwd),
  name: c.name,
  path: c.cwd,
  ...(c.projectId && { projectId: c.projectId }),
});

/** The project's initial on its accent tint (a rounded square). Decorative: its name is always written beside it. */
export function ProjectBadge({ tag, size = 22 }: { tag: Pick<ProjectTag, 'key' | 'name'>; size?: number }) {
  const { theme } = useTheme();
  const { initial, accent } = projectBadge(tag);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.32), backgroundColor: theme[`${accent}_t` as const],
        alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ ...fontStyle('600'), fontSize: Math.round(size * 0.52), lineHeight: size, color: theme[accent], textAlign: 'center' }}>
        {initial}
      </Text>
    </View>
  );
}

const clip = (name: string, max = 24) => {
  const chars = Array.from(name);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : name;
};
// a Latin name is set apart from the Japanese after it
const gap = (name: string) => (/[\x21-\x7e]$/.test(name) ? ' ' : '');
/** The chip's row under the heading; the same room above keeps the heading where it is in both states. */
const CHIP_ROOM = 50;

/**
 * 何から始めますか？ with the project control: the underlined project name in the heading itself, or the quiet
 * プロジェクトなし chip under it. The heading stays put when the choice changes.
 */
export function ProjectGreeting({ project, onPick }: { project: ProjectChoice; onPick: () => void }) {
  const { theme } = useTheme();
  const heading = {
    fontSize: 26, ...fontStyle('600'), lineHeight: 36, letterSpacing: -0.26, color: theme.fg, textAlign: 'center',
  } as const;
  const open = () => {
    Keyboard.dismiss();
    onPick();
  };
  if (project) {
    const name = clip(project.name);
    // the padding makes a 44 dp target; the margins keep the heading where the plain one sits
    return (
      <Tap accessibilityLabel={`プロジェクト: ${project.name}。タップして変更`} accessibilityHint="何から始めますか？" onPress={open}
        style={{ marginTop: -20, marginBottom: -4, paddingVertical: 4, paddingHorizontal: 6 }}>
        <Text style={heading}>
          <Text style={{ textDecorationLine: 'underline' }}>{name}</Text>
          {gap(name)}で何から始めますか？
        </Text>
      </Tap>
    );
  }
  return (
    <View style={{ marginTop: -16, alignItems: 'center' }}>
      <View pointerEvents="none" style={{ height: CHIP_ROOM }} />
      <Text accessibilityRole="header" style={heading}>何から始めますか？</Text>
      <Tap accessibilityLabel="プロジェクト: プロジェクトなし。タップして選択" onPress={open}
        style={{ height: 44, marginTop: CHIP_ROOM - 44, justifyContent: 'center' }}>
        <View style={{ height: 32, paddingLeft: 11, paddingRight: 9, borderRadius: 16, backgroundColor: theme.fill,
          flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AppIcon name="folder" size={15} strokeWidth={2.1} color={theme.fg2} />
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>プロジェクトなし</Text>
          <AppIcon name="chevron-down" size={14} strokeWidth={2.4} color={theme.fg2} />
        </View>
      </Tap>
    </View>
  );
}

/** A quiet line naming the project an ongoing chat runs in (nothing for プロジェクトなし). */
export function ProjectLabel({ tag }: { tag: Pick<ProjectTag, 'key' | 'name'> }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`プロジェクト: ${tag.name}`}
      style={{ height: 28, maxWidth: 280, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <ProjectBadge tag={tag} size={18} />
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{tag.name}</Text>
    </View>
  );
}

// --- the sheet ---

function SheetRow({ lead, title, sub, path, on, chevron, onPress }: {
  lead: React.ReactNode;
  title: string;
  sub?: string;
  /** `sub` is a path: cut at its head so the folder's own name stays. */
  path?: boolean;
  on?: boolean;
  chevron?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <RoundRow radius={16} accessibilityLabel={`${title}${on ? '、選択中' : ''}`} accessibilityHint={sub} accessibilityState={{ selected: !!on }}
      onPress={onPress}
      style={{ minHeight: 56, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 28, alignItems: 'center' }}>{lead}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>{title}</Text>
        {sub ? (
          <Text numberOfLines={1} ellipsizeMode={path ? 'head' : 'tail'}
            style={{ fontSize: 12, lineHeight: 16, ...fontStyle('400', path), color: theme.fg2 }}>{sub}</Text>
        ) : null}
      </View>
      {on ? <ChatIcon name="check" size={18} strokeWidth={2.4} /> : chevron ? <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </RoundRow>
  );
}

function RowIcon({ name }: { name: ChatIconName }) {
  const { theme } = useTheme();
  return <ChatIcon name={name} size={20} strokeWidth={2} color={theme.fg2} />;
}

export interface ProjectSheetProps {
  visible: boolean;
  onClose: () => void;
  value: ProjectChoice;
  onChange: (choice: ProjectChoice) => void;
  /** A short note for the screen's flash (a folder that could not be registered as a project). */
  onNotice?: (message: string) => void;
  projects: Projects;
}

/** Where a new chat starts: プロジェクトなし, a registered project, or a folder opened on the server. */
export function ProjectSheet({ visible, onClose, value, onChange, onNotice, projects }: ProjectSheetProps) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const [browsing, setBrowsing] = useState(false);
  const { refresh, openFolder } = projects;
  // the list may have changed on the desktop since this screen loaded it
  useEffect(() => {
    if (visible) void refresh().catch(() => {});
    else setBrowsing(false);
  }, [visible, refresh]);

  const live = liveProjects(projects.projects);
  const isOn = (p: ProjectInfo) =>
    !!value && (value.projectId ? value.projectId === p.id : normalizePath(value.cwd) === normalizePath(projectPath(p)));
  // a folder picked without a project (its registration failed) is shown, so the check has a row to sit on
  const loose = value && !live.some(isOn) ? value : null;
  const pick = (c: ProjectChoice) => {
    hapticSelection();
    onChange(c);
    onClose();
  };
  const line = <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} />;

  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} title="プロジェクトを選ぶ">
        <ScrollView style={{ marginTop: 6, maxHeight: height * 0.62 }} showsVerticalScrollIndicator={false}>
          <SheetRow lead={<RowIcon name="message-circle" />} title="プロジェクトなし" sub="サーバーの既定のフォルダで始めます"
            on={!value} onPress={() => pick(null)} />
          {loose ? (
            <SheetRow lead={<ProjectBadge tag={choiceTag(loose)} size={26} />} title={loose.name} sub={loose.cwd} path on
              onPress={() => pick(loose)} />
          ) : null}
          {live.length ? (
            <>
              {line}
              <Text accessibilityRole="header"
                style={{ paddingTop: 4, paddingHorizontal: 12, paddingBottom: 2, fontSize: 12, lineHeight: 16, ...fontStyle('600'), color: theme.fg2 }}>
                プロジェクト
              </Text>
              {live.map((p) => (
                <SheetRow key={p.id} lead={<ProjectBadge tag={{ key: 'p:' + p.id, name: p.name }} size={26} />} title={p.name}
                  sub={projectPath(p)} path on={isOn(p)} onPress={() => pick(projectChoice(p))} />
              ))}
            </>
          ) : null}
          {line}
          <SheetRow lead={<RowIcon name="folder-search" />} title="フォルダから選ぶ…" sub="サーバーのフォルダを開きます" chevron
            onPress={() => setBrowsing(true)} />
        </ScrollView>
      </BottomSheet>
      {/* mounted after the sheet, so it opens over it; closing it goes back to the sheet */}
      <FolderPicker
        visible={visible && browsing}
        start={value?.cwd}
        onClose={() => setBrowsing(false)}
        openFolder={openFolder}
        onPicked={(r) => {
          hapticSelection();
          onChange(r.choice);
          if (r.error) onNotice?.(PROJECT_FALLBACK_NOTE);
          setBrowsing(false);
          onClose();
        }}
      />
    </>
  );
}

// --- the folder picker ---

type Picked = Awaited<ReturnType<Projects['openFolder']>>;

interface FolderPickerProps {
  visible: boolean;
  /** Where it opens: the current choice's folder, else the server's default folder. */
  start?: string;
  onClose: () => void;
  openFolder: Projects['openFolder'];
  onPicked: (result: Picked) => void;
}

/** A page over the app (not a route): the path field, what it says about it, the trail, the folders, and the pick. */
export function FolderPicker({ visible, ...rest }: FolderPickerProps) {
  const { theme } = useTheme();
  const { mounted, progress } = useSpringPresence(visible, SPRING_SHEET);
  const rise = useAnimatedStyle(() => ({
    opacity: Math.min(progress.value, 1),
    transform: [{ translateY: 28 * (1 - progress.value) }],
  }));
  if (!mounted) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={rest.onClose}>
      <Animated.View accessibilityViewIsModal style={[{ flex: 1, backgroundColor: theme.bg }, rise]}>
        <Browser {...rest} open={visible} />
      </Animated.View>
    </Modal>
  );
}

const DEBOUNCE_MS = 300;

function Browser({ start, onClose, openFolder, onPicked, open }: Omit<FolderPickerProps, 'visible'> & { open: boolean }) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const insets = useSafeAreaInsets();
  const headerPad = useHeaderPad();
  const keyboard = useKeyboardHeight();
  const [text, setText] = useState(start ? normalizePath(start) : '');
  const [result, setResult] = useState<Browse | null>(null);
  const [loading, setLoading] = useState(true);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  // every browse and every keystroke takes a number; an answer for an older one is dropped
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touched = useRef(false);
  const trail = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const list = useRef<FlatList<FsEntry>>(null);
  const slow = useDelayed(loading, 180);
  // closed (× / back) while a pick was registering: its answer must not change the choice any more
  const picks = useRef(0);
  useEffect(() => {
    if (open) return;
    picks.current++;
    setBusy(false);
  }, [open]);

  /** List what `input` names. `settle`: an explicit go puts the folder's clean path back in the field. */
  const browse = useCallback(async (input: string, settle = false) => {
    clearTimeout(timer.current);
    setTyping(false);
    const n = ++seq.current;
    setLoading(true);
    const r = await browseFolder((p) => api.listFolder(client, p), input);
    if (n !== seq.current) return;
    setResult(r);
    setLoading(false);
    if (settle && r.canPick) setText(r.dir);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [client]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const from = start || (await api.defaultCwd(client).then((v) => String(v?.cwd ?? '')).catch(() => ''));
      if (!live || touched.current) return;
      const dir = from.startsWith('/') ? normalizePath(from) : '/';
      setText(dir);
      void browse(dir, true);
    })();
    return () => {
      live = false;
      seq.current++;
      clearTimeout(timer.current);
    };
  }, []); // once, when the picker opens

  /** A tapped folder, `..` or crumb: the field says where at once, the list follows. */
  const go = (path: string) => {
    touched.current = true;
    setText(path);
    void browse(path);
  };
  const onType = (v: string) => {
    touched.current = true;
    setText(v);
    seq.current++;
    setTyping(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void browse(v), DEBOUNCE_MS);
  };

  const dir = result?.dir ?? '';
  const exact = !!result && normalizePath(text) === dir;
  const settled = !typing && !loading;
  const pathless = !!result?.canPick && isNoProjectPath(dir);
  const pickable = !!result?.canPick && exact && settled && !pathless;
  const ring = !!result?.error && settled;
  const crumbs = dir.startsWith('/') ? breadcrumbs(dir) : [];
  const up = dir.startsWith('/') && dir !== '/' ? parentPath(dir) : null;
  const entries = result?.entries ?? [];
  const target = (e: FsEntry) => normalizePath(e.path?.startsWith('/') ? e.path : `${dir}/${e.name}`);

  const confirm = async () => {
    if (!pickable || busy) return;
    setBusy(true);
    const n = ++picks.current;
    const r = await openFolder(dir);
    if (n !== picks.current) return;
    setBusy(false);
    onPicked(r);
  };

  const caption = busy || pickable ? dir
    : !settled ? '確認しています…'
    : pathless ? 'このフォルダはプロジェクトにできません。中のフォルダを開いてください'
    : '使うフォルダを開くと、ここで選べます';

  const empty = !result ? (
    <View accessible accessibilityLabel="フォルダを読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 40 }}>
      <Spinner size={20} />
    </View>
  ) : result.error ? null : (
    <EmptyState icon="folder" title="サブフォルダはありません" body={result.canPick && !pathless ? 'このフォルダをそのまま使えます。' : undefined}
      style={{ paddingBottom: 40 }} />
  );

  return (
    <View style={{ flex: 1 }}>
      <View pointerEvents={busy ? 'none' : 'auto'} style={{ flex: 1, paddingTop: headerPad }}>
        {/* the path: typing lists it (or its parent, narrowed to what is typed); go / Enter lists it at once */}
        <View style={{ marginHorizontal: 16, height: 48, paddingLeft: 14, borderRadius: 16, backgroundColor: theme.surface,
          boxShadow: ring ? `0 0 0 1.5px ${theme.red}` : theme.elev, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppIcon name="folder" size={17} strokeWidth={2.1} color={theme.fg2} />
          <TextInput
            value={text}
            onChangeText={onType}
            onSubmitEditing={() => void browse(text, true)}
            returnKeyType="go"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            placeholder="/ から始まるパス"
            placeholderTextColor={theme.fg2}
            accessibilityLabel="フォルダのパス"
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ flex: 1, height: 48, padding: 0, ...fontStyle('400', true), fontSize: 14, color: theme.fg }}
          />
          {slow && result ? (
            <View accessible accessibilityLabel="読み込んでいます" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Spinner size={16} />
            </View>
          ) : typing || (result && !exact) ? (
            <Tap accessibilityLabel="このパスを開く" onPress={() => void browse(text, true)}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                <ChatIcon name="arrow-right" size={16} strokeWidth={2.4} />
              </View>
            </Tap>
          ) : (
            <View style={{ width: 14 }} />
          )}
        </View>

        {result?.message && !typing ? (
          <View style={{ marginTop: 8, paddingHorizontal: 16 }}>
            <FieldNote alert={result.error}
              icon={<ChatIcon name={result.error ? 'circle-alert' : 'search'} size={15} strokeWidth={2.2} color={result.error ? theme.red : theme.fg2} />}>
              {result.message}
            </FieldNote>
          </View>
        ) : null}

        {crumbs.length ? (
          <ScrollView ref={trail} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            accessibilityLabel="フォルダの場所"
            onContentSizeChange={() => trail.current?.scrollToEnd({ animated: false })}
            style={{ flexGrow: 0, marginTop: 4 }} contentContainerStyle={{ paddingHorizontal: 10, alignItems: 'center' }}>
            {crumbs.map((c, i) => {
              const last = i === crumbs.length - 1;
              return (
                <React.Fragment key={c.path}>
                  {i ? <ChatIcon name="chevron-right" size={13} strokeWidth={2.2} color={theme.fg2} /> : null}
                  <Tap accessibilityLabel={`${c.path === '/' ? 'ルート' : c.name} を開く`} accessibilityState={{ selected: last }}
                    onPress={() => go(c.path)} style={{ height: 44, paddingHorizontal: 8, justifyContent: 'center' }}>
                    <Text style={{ ...fontStyle(last ? '600' : '500'), fontSize: 13, lineHeight: 18, color: last ? theme.fg : theme.fg2 }}>{c.name}</Text>
                  </Tap>
                </React.Fragment>
              );
            })}
          </ScrollView>
        ) : null}

        <FlatList
          ref={list}
          data={entries}
          keyExtractor={(e) => e.path || e.name}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          style={{ flex: 1, opacity: slow ? 0.5 : 1 }}
          contentContainerStyle={{ flexGrow: 1, paddingTop: 2, paddingBottom: 8 }}
          ListHeaderComponent={up ? (
            <PressableRow accessibilityLabel={`上のフォルダを開く（${up}）`} onPress={() => go(up)}
              style={{ height: 52, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <ChatIcon name="corner-left-up" size={20} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('500', true), fontSize: 15, lineHeight: 22, color: theme.fg }}>..</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>上のフォルダ</Text>
            </PressableRow>
          ) : undefined}
          ListEmptyComponent={empty ?? undefined}
          renderItem={({ item }) => (
            <PressableRow accessibilityLabel={`${item.name} を開く`} onPress={() => go(target(item))}
              style={{ height: 52, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <AppIcon name="folder" size={20} strokeWidth={2} color={theme.fg2} />
              <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{item.name}</Text>
              <ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          )}
        />

        <View style={{ paddingTop: 10, paddingHorizontal: 16, paddingBottom: (keyboard || insets.bottom) + 12, borderTopWidth: 1,
          borderTopColor: theme.line, backgroundColor: theme.bg, gap: 10 }}>
          <Text accessibilityLiveRegion="polite" numberOfLines={busy || pickable ? 1 : 2} ellipsizeMode={busy || pickable ? 'head' : 'tail'}
            style={{ paddingHorizontal: 4, textAlign: 'center', ...fontStyle('400', busy || pickable), fontSize: 12.5, lineHeight: 18,
              color: theme.fg2 }}>
            {caption}
          </Text>
          <PrimaryButton label="このフォルダを使う" icon="check" disabled={!pickable && !busy} busy={busy}
            accessibilityLabel={pickable ? `このフォルダを使う: ${dir}` : 'このフォルダを使う'} onPress={() => void confirm()} />
        </View>
      </View>

      <ScreenHeader title="フォルダを選ぶ" left={<HeaderCircleButton icon="x" label="閉じる" onPress={onClose} />} />
    </View>
  );
}
