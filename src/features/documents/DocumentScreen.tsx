// A shared Markdown document screen (view, full-screen edit, save, discard guard). Generic over the document:
// titles, empty wording, placeholder and load/save come from the caller; no Agent or Gateway concepts live here.
import { usePreventRemove } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomActionBar, ConfirmDialog, EmptyState, FieldNote, hapticSuccess, HeaderBack, HeaderCircleButton, PrimaryButton, ScreenHeader, Spinner, Tap, useHeaderPad, useKeyboardHeight } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { Markdown } from '../chat/thread/Markdown';
import { isDocumentDirty, isDocumentEmpty, resolveBack, saveFailureText, splitFrontmatter, type DocumentLoadResult, type DocumentValue, type FrontmatterView } from './document-logic';

export type DocumentScreenProps = {
  title: string;
  subtitle?: string;
  onBack: () => void;
  load: () => Promise<DocumentLoadResult>;
  save?: (text: string) => Promise<DocumentValue>;
  empty: { title: string; body?: string; actionLabel?: string };
  placeholder?: string;
  /** View-only: a leading YAML frontmatter is shown as quiet fields above the Markdown body (editing keeps the raw text). */
  frontmatter?: boolean;
  /** Optional caller-rendered line directly under the edit input, above any save error. Nothing is rendered when omitted. */
  renderEditFooter?: (draft: string) => React.ReactNode;
  /** Optional view-only details below the Markdown body (e.g. SKILL.md usage). Not rendered while editing. */
  more?: React.ReactNode;
  /** Paper layout on the Agent colour (BotSoul): title head above a rounded paper sheet. */
  paper?: boolean;
  /** Page ground colour for paper mode. */
  surface?: string;
  /** Optional notice at the top of the paper (e.g. the test-mode banner). */
  notice?: React.ReactNode;
};

type LoadState = { kind: 'loading' } | { kind: 'failed'; unsupported: boolean; message?: string } | { kind: 'ready' };

const EMPTY_STATE = { flex: 0, paddingHorizontal: 32 } as const;
const PRIMARY_ACTION = { marginTop: 16, paddingLeft: 22, paddingRight: 28, height: 'auto', minHeight: 52, paddingVertical: 10 } as const;

function HeaderCenter({ title, subtitle }: { title: string; subtitle?: string }) {
  const { theme } = useTheme();
  const sub = subtitle?.trim() ? subtitle : undefined;
  return (
    <View pointerEvents="none" accessible accessibilityRole="header"
      accessibilityLabel={sub ? `${title}、${sub}` : title}
      style={{ flex: 1, height: 44, marginHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}>
      {sub ? (
        <>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1}
            style={{ fontSize: 17, lineHeight: 22, ...fontStyle('600'), color: theme.fg, textAlign: 'center' }}>{title}</Text>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1}
            style={{ fontSize: 12, lineHeight: 16, ...fontStyle('400'), color: theme.fg2, textAlign: 'center' }}>{sub}</Text>
        </>
      ) : (
        <Text numberOfLines={1} maxFontSizeMultiplier={1.1}
          style={{ fontSize: 17, lineHeight: 24, ...fontStyle('600'), color: theme.fg, textAlign: 'center' }}>{title}</Text>
      )}
    </View>
  );
}

/** Frontmatter as a two-column list in the secondary text colour, ruled off from the body; YAML the reader does not
 * follow is shown verbatim instead, wrapped. */
function FrontmatterFields({ view }: { view: FrontmatterView }) {
  const { theme } = useTheme();
  const value = { flex: 1, fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;
  return (
    <View style={{ marginBottom: 24, paddingBottom: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line, gap: 6 }}>
      {view.fields ? view.fields.map((f, i) => (
        <View key={`${f.key}\0${i}`} style={{ flexDirection: 'row', gap: 12 }}>
          <Text style={{ width: 88, fontSize: 13, lineHeight: 22, ...fontStyle('400'), color: theme.fg2 }}>{f.label}</Text>
          <Text selectable style={{ ...value, ...(f.nested ? { ...fontStyle('400', true), fontSize: 13 } : fontStyle('400')) }}>{f.value}</Text>
        </View>
      )) : (
        <Text selectable style={{ ...value, ...fontStyle('400', true), fontSize: 13 }}>{view.raw}</Text>
      )}
    </View>
  );
}

export function DocumentScreen({ title, subtitle, onBack, load, save, empty, placeholder, frontmatter, renderEditFooter, more, paper, surface, notice }: DocumentScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const headerPad = useHeaderPad(72);
  const top = paper ? 22 : headerPad;
  const keyboard = useKeyboardHeight();
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' });
  const [saved, setSaved] = useState<DocumentValue>({ exists: false, text: '' });
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const front = useMemo(() => (frontmatter ? splitFrontmatter(saved.text) : null), [frontmatter, saved.text]);
  const [saving, setSaving] = useState(false);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const alive = useRef(true);
  const loadSeq = useRef(0);
  const loadingRef = useRef(false);
  const savingRef = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const saveRef = useRef(save);
  saveRef.current = save;

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offsetRef = useRef(0);
  const viewportRef = useRef(0);
  const contentHeightRef = useRef(0);
  const pendingRestore = useRef<number | null>(null);
  const kbBeforeDialog = useRef(false);

  const dirty = isDocumentDirty(draft, saved.text);
  const isEmpty = isDocumentEmpty(saved);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const runLoad = useCallback(() => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const seq = ++loadSeq.current;
    setLoadState({ kind: 'loading' });
    setEditing(false);
    setConfirming(false);
    savingRef.current = false;
    setSaving(false);
    setSaveFailure(null);
    pendingRestore.current = null;
    loadRef.current().then(
      (res) => {
        if (!alive.current || seq !== loadSeq.current) return;
        loadingRef.current = false;
        if ('unsupported' in res) {
          setLoadState({ kind: 'failed', unsupported: true });
          return;
        }
        if ('error' in res) {
          setLoadState({ kind: 'failed', unsupported: false, message: res.error });
          return;
        }
        setSaved(res);
        setDraft(res.text);
        setLoadState({ kind: 'ready' });
      },
      () => {
        if (!alive.current || seq !== loadSeq.current) return;
        loadingRef.current = false;
        setLoadState({ kind: 'failed', unsupported: false });
      },
    );
  }, []);

  useEffect(() => {
    runLoad();
    return () => { loadSeq.current++; loadingRef.current = false; };
  }, [runLoad]);

  const maybeRestore = useCallback(() => {
    const target = pendingRestore.current;
    if (target == null || !scrollRef.current) return;
    const viewport = viewportRef.current;
    const content = contentHeightRef.current;
    if (viewport <= 0 || content <= 0) return;
    pendingRestore.current = null;
    scrollRef.current.scrollTo({ y: Math.max(0, Math.min(target, Math.max(0, content - viewport))), animated: false });
  }, []);

  const onContentSize = useCallback((_width: number, height: number) => {
    contentHeightRef.current = height;
    maybeRestore();
  }, [maybeRestore]);

  const onViewLayout = useCallback((height: number) => {
    viewportRef.current = height;
    maybeRestore();
  }, [maybeRestore]);

  // Focus the empty input's start on entering edit (once; never pin `selection` for later typing).
  useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelection(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  const startEdit = () => {
    if (!save) return;
    viewportRef.current = 0;
    contentHeightRef.current = 0;
    setDraft(saved.text);
    setSaveFailure(null);
    setEditing(true);
  };

  const exitEdit = () => {
    setConfirming(false);
    setEditing(false);
    setSaving(false);
    setSaveFailure(null);
    if (isEmpty) {
      offsetRef.current = 0;
      pendingRestore.current = null;
    } else {
      pendingRestore.current = offsetRef.current;
    }
  };

  const openConfirm = () => {
    kbBeforeDialog.current = keyboard > 0;
    setConfirming(true);
    Keyboard.dismiss();
  };

  const requestCancel = () => {
    const outcome = resolveBack({ editing, saving, dirty, confirming });
    if (outcome === 'close-edit') exitEdit();
    else if (outcome === 'confirm-discard') openConfirm();
  };

  usePreventRemove(editing, () => {
    const outcome = resolveBack({ editing, saving, dirty, confirming });
    if (outcome === 'close-edit') exitEdit();
    else if (outcome === 'confirm-discard') openConfirm();
  });

  const submit = () => {
    const doSave = saveRef.current;
    if (!doSave || savingRef.current || saving || !dirty) return;
    savingRef.current = true;
    const text = draft;
    setSaving(true);
    setSaveFailure(null);
    Keyboard.dismiss();
    doSave(text).then(
      (res) => {
        savingRef.current = false;
        if (!alive.current) return;
        const nextEmpty = isDocumentEmpty(res);
        setSaved(res);
        setDraft(res.text);
        setConfirming(false);
        setEditing(false);
        setSaving(false);
        setSaveFailure(null);
        if (nextEmpty) {
          offsetRef.current = 0;
          pendingRestore.current = null;
        } else {
          pendingRestore.current = offsetRef.current;
        }
        hapticSuccess();
        AccessibilityInfo.announceForAccessibility('保存しました');
      },
      (error) => {
        savingRef.current = false;
        if (!alive.current) return;
        setSaving(false);
        const message = saveFailureText(error);
        setSaveFailure(message);
        if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
      },
    );
  };

  const onChangeText = (next: string) => {
    setDraft(next);
    if (saveFailure && !isDocumentDirty(next, saved.text)) setSaveFailure(null);
  };

  const cancelDialog = () => {
    setConfirming(false);
    if (kbBeforeDialog.current) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const confirmDiscard = () => {
    setDraft(saved.text);
    exitEdit();
  };

  const headerLeft = (
    <View pointerEvents="box-none" style={{ minWidth: 92, height: 44, alignItems: 'flex-start', justifyContent: 'center' }}>
      {editing ? (
        <View pointerEvents={saving ? 'none' : 'auto'} style={{ opacity: saving ? 0.5 : 1 }}>
          <HeaderCircleButton icon="x" label="編集をキャンセル" onPress={requestCancel}
            accessibilityState={{ disabled: saving }} />
        </View>
      ) : (
        <HeaderBack label="戻る" onPress={onBack} />
      )}
    </View>
  );

  const editable = loadState.kind === 'ready' && !!save;
  const showEdit = editable && !isEmpty && !editing;
  const headerRight = (
    <View pointerEvents="box-none" style={{ minWidth: 92, height: 44, alignItems: 'flex-end', justifyContent: 'center' }}>
      {showEdit ? (
        <HeaderCircleButton icon="pencil" label={`${title} を編集`} onPress={startEdit}
          iconSize={22} strokeWidth={2.2} />
      ) : null}
    </View>
  );

  const statusPadding = {
    paddingTop: top,
    paddingBottom: insets.bottom + 40,
    paddingLeft: insets.left,
    paddingRight: insets.right,
  };
  let body: React.ReactNode;
  if (loadState.kind === 'loading') {
    body = (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[statusPadding, { flexGrow: 1, justifyContent: 'center' }]}>
        <View accessible accessibilityLabel="読み込んでいます" accessibilityState={{ busy: true }}
          style={{ alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={24} />
        </View>
      </ScrollView>
    );
  } else if (loadState.kind === 'failed') {
    body = (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[statusPadding, { flexGrow: 1, justifyContent: 'center' }]}>
        <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center' }}>
          <EmptyState
            icon={loadState.unsupported ? 'info' : 'circle-alert'}
            title={loadState.unsupported ? 'サーバーが未対応です' : '読み込めませんでした'}
            body={loadState.unsupported ? 'Gateway を更新してから\nもう一度お試しください。'
              : loadState.message ?? '接続を確認して、\nもう一度お試しください。'}
            style={EMPTY_STATE}>
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={runLoad} style={PRIMARY_ACTION} />
          </EmptyState>
        </View>
      </ScrollView>
    );
  } else if (editing && save) {
    body = (
      <View style={{
        flex: 1,
        paddingTop: top,
        paddingBottom: 12,
        paddingLeft: 20 + insets.left,
        paddingRight: 20 + insets.right,
      }}>
        <View style={{ flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          <TextInput
            ref={inputRef}
            multiline
            scrollEnabled
            submitBehavior="newline"
            disableFullscreenUI
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            smartInsertDelete={false}
            value={draft}
            onChangeText={onChangeText}
            editable={!saving}
            placeholder={placeholder}
            placeholderTextColor={theme.fg2}
            cursorColor={theme.fg}
            selectionColor={Platform.OS === 'ios' ? theme.fg : theme.badge}
            selectionHandleColor={Platform.OS === 'android' ? theme.fg : undefined}
            underlineColorAndroid={theme.bg0}
            textAlignVertical="top"
            accessibilityLabel={`${title} の本文`}
            style={{ flex: 1, minHeight: 0, padding: 0, ...fontStyle('400', !!paper), fontSize: 16, lineHeight: 26, color: theme.fg,
              ...(paper && { padding: 16, borderRadius: 20, backgroundColor: theme.fill }) }}
          />
          {renderEditFooter ? renderEditFooter(draft) : null}
          {saveFailure ? (
            <View style={{ marginTop: 8, marginHorizontal: -4 }}>
              <ScrollView style={{ maxHeight: 120 }} showsVerticalScrollIndicator={false} nestedScrollEnabled>
                <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
                  {saveFailure}
                </FieldNote>
              </ScrollView>
            </View>
          ) : null}
        </View>
      </View>
    );
  } else if (isEmpty) {
    body = (
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[statusPadding, { flexGrow: 1, justifyContent: 'center' }]}>
        <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center' }}>
          <EmptyState
            icon="book-open"
            title={empty.title}
            body={save ? empty.body : undefined}
            style={EMPTY_STATE}>
            {save ? (
              <PrimaryButton label={empty.actionLabel ?? '書き始める'} icon="square-pen" onPress={startEdit} style={PRIMARY_ACTION} />
            ) : null}
          </EmptyState>
        </View>
      </ScrollView>
    );
  } else {
    body = (
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        onScroll={(e) => { offsetRef.current = e.nativeEvent.contentOffset.y; }}
        onLayout={(e) => onViewLayout(e.nativeEvent.layout.height)}
        onContentSizeChange={onContentSize}
        contentContainerStyle={{
          paddingTop: top,
          paddingBottom: insets.bottom + 40,
          paddingLeft: 20 + insets.left,
          paddingRight: 20 + insets.right,
        }}
      >
        <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {front ? <FrontmatterFields view={front} /> : null}
          {!front || front.body.trim() ? <Markdown text={front ? front.body : saved.text} variant="document" onSurface={!!paper} /> : null}
          {more}
        </View>
      </ScrollView>
    );
  }

  // The edit bar stays fixed at the bottom; lift it above the keyboard while the editor is open.
  const barBottomPad = Math.max(12, insets.bottom);
  const editBar = editing && save ? (
    <View style={{ paddingBottom: Math.max(0, keyboard - barBottomPad) }}>
      <BottomActionBar>
        <View style={{
          flexDirection: 'row', alignItems: 'stretch', gap: 6, padding: 6,
          minHeight: 68, borderRadius: 34, backgroundColor: theme.inv,
        }}>
          <BarAction label="キャンセル" tone="alt" grow={false} disabled={saving} onPress={requestCancel} />
          <BarAction label={saving ? '保存しています…' : '保存'} tone="act" grow disabled={!dirty} busy={saving} onPress={submit} />
        </View>
      </BottomActionBar>
    </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: surface ?? theme.bg }}>
      <View style={{ flex: 1 }}>
        {paper ? (
          <>
            <View style={{ paddingTop: headerPad, paddingHorizontal: 22, paddingBottom: 16 }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, color: theme.fg }}>{title}</Text>
              {subtitle ? <Text numberOfLines={1} style={{ marginTop: 4, ...fontStyle('700'), fontSize: 14, color: theme.fg2 }}>{subtitle}</Text> : null}
            </View>
            <View style={{ flex: 1, overflow: 'hidden', borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface }}>
              {notice ? <View style={{ marginTop: 18, marginHorizontal: 20 }}>{notice}</View> : null}
              {body}
            </View>
          </>
        ) : body}
        {paper ? (
          <View pointerEvents="box-none" style={{
            position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0,
            paddingTop: insets.top + 6, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
          }}>
            {headerLeft}{headerRight}
          </View>
        ) : (
          <ScreenHeader
            // the two-line title reaches T + 50: text scrolled under it stays hidden until then
            fade={14}
            left={headerLeft}
            center={<HeaderCenter title={title} subtitle={subtitle} />}
            right={headerRight}
          />
        )}
      </View>
      {editBar}
      <ConfirmDialog
        visible={confirming}
        title="変更を破棄しますか？"
        body={'保存せずに編集を終了します。\nこの操作は取り消せません。'}
        confirmLabel="破棄"
        confirmIcon="trash-2"
        onCancel={cancelDialog}
        onConfirm={confirmDiscard}
      />
    </View>
  );
}

/** A fixed-bar action: the main (ink) Save or the quieter Cancel pill beside it (mock .actb). */
function BarAction({ label, tone, grow, onPress, disabled, busy }: {
  label: string; tone: 'act' | 'alt'; grow: boolean; onPress: () => void; disabled?: boolean; busy?: boolean;
}) {
  const { theme } = useTheme();
  const off = !!(disabled || busy);
  const fg = theme.invfg;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={{
        flexGrow: grow ? 1 : 0,
        flexShrink: 1,
        flexBasis: grow ? 0 : undefined,
        minHeight: 56,
        paddingVertical: 10,
        paddingHorizontal: tone === 'alt' ? 20 : 18,
        borderRadius: 28,
        backgroundColor: tone === 'act' ? theme.inv : theme.dockActive,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {busy ? <Spinner size={18} color={fg} /> : null}
      <Text style={{ flexShrink: 1, textAlign: 'center', ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: fg }}>{label}</Text>
    </Tap>
  );
}
