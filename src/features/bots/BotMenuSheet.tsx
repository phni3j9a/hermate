// D-Bot/Group/thread menus: the shared bottom sheet (head / menu rows / folder view), the Bot long-press menu
// and profile menu, the thread rename sheet and the confirmation sheet. Writes keep the sheet open: a failure is
// told in a toast over the sheet; picking a folder or deleting closes it.
import React, { useState } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CopyButton, SecondaryButton, Spinner, Tap, useKeyboardHeight, usePresence } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import { addFolder, folderChoices } from '../../hermes/bots/local-state';
import { fontStyle, useTheme } from '../../theme';
import { useLockCovered } from '../lock/lock-store';
import { BotAvatar } from './BotAvatar';
import { BotIcon, type BotIconName } from './bot-icons';
import { guardMessage, useBotActions } from './bot-actions';
import { updateBotsLocal, useBotsLocal } from './bots-store';
import { useToast } from './Toast';
import { useBot } from './use-bot';

/** One action at a time; a failure becomes a toast. */
export function useRunner(show: (text: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (key: string, task: () => Promise<unknown>, then?: () => void) => {
    if (busy) return;
    setBusy(key);
    task().then(() => then?.(), (e: unknown) => show(guardMessage(e))).finally(() => setBusy(null));
  };
  return { busy, run };
}

function Shade({ progress, onPress }: { progress: Animated.Value; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onPress}
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
    </Animated.View>
  );
}

/** The sheet (shade / sheet / grab) with any head; it rides up over the keyboard. Shared by every menu. */
export function Sheet({ visible, onClose, onBack = onClose, label, pad, children, toast }: {
  visible: boolean; onClose: () => void; onBack?: () => void; label: string; pad: number; children: React.ReactNode; toast: React.ReactNode;
}) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardHeight();
  const { mounted, progress } = usePresence(visible, 200);
  const covered = useLockCovered();
  if (!mounted || covered) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onBack}>
      <Shade progress={progress} onPress={onClose} />
      <Animated.View accessibilityViewIsModal accessibilityLabel={label}
        style={{
          position: 'absolute', left: 0, right: 0, bottom: keyboard, maxHeight: '90%', paddingTop: 10, paddingHorizontal: 12,
          paddingBottom: pad + (keyboard ? 0 : bottom), borderTopLeftRadius: 28, borderTopRightRadius: 28,
          backgroundColor: theme.surface, boxShadow: theme.elev2, opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        }}>
        <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: theme.fill2 }} />
        {children}
      </Animated.View>
      {toast}
    </Modal>
  );
}

export function CloseButton({ onPress }: { onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel="閉じる" onPress={onPress}
      style={{ width: 44, height: 44, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
        <BotIcon name="x" size={17} strokeWidth={2.4} />
      </View>
    </Tap>
  );
}

/** mrow: 52 dp, a 20 dp icon, the label; the pressed fill is its own view (Fabric drops a toggled rounded fill). */
export function MenuRow({ icon, iconColor, label, value, chevron, busy, disabled, onPress, role, checked, trailing }: {
  icon: BotIconName | React.ReactNode; iconColor?: string; label: string; value?: string; chevron?: boolean; busy?: boolean; disabled?: boolean;
  onPress: () => void; role?: 'radio'; checked?: boolean; trailing?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole={role ?? 'button'} accessibilityLabel={value ? `${label}、${value}` : label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy, ...(role && { checked: !!checked }) }}
      disabled={disabled} onPress={onPress}
      style={{ height: 52, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 14, opacity: disabled ? 0.45 : 1 }}>
      {({ pressed }) => (
        <>
          {pressed ? <View style={[StyleSheet.absoluteFill, { borderRadius: 16, backgroundColor: theme.fill }]} /> : null}
          {busy ? <View style={{ width: 20, alignItems: 'center' }}><Spinner size={16} /></View>
            : typeof icon === 'string' ? <BotIcon name={icon as BotIconName} size={20} strokeWidth={2} color={iconColor} /> : icon}
          <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
          {value ? <Text numberOfLines={1} style={{ maxWidth: '40%', ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{value}</Text> : null}
          {chevron ? <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
          {trailing}
        </>
      )}
    </Pressable>
  );
}

/** The head of a mock menu: optional face, name, sub line and close. */
export function MenuHead({ face, title, sub, onClose }: {
  face?: React.ReactNode; title: string; sub?: string; onClose: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 8, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {face ?? null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 24, color: theme.fg }}>{title}</Text>
        {sub ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      <CloseButton onPress={onClose} />
    </View>
  );
}

const makeId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** The radio list of folders (なし + local and server-known ones) and the new-folder row. */
export function FolderPicker({ current, onAssign, done, runner }: {
  current: string; onAssign: (id: string, folderName: string, created?: boolean) => Promise<unknown> | unknown;
  done: () => void; runner: ReturnType<typeof useRunner>;
}) {
  const { theme } = useTheme();
  const local = useBotsLocal(), rows = useProfiles();
  const [draft, setDraft] = useState('');
  const maxList = useWindowDimensions().height * 0.45;
  const { busy, run } = runner;
  const choices = [{ id: '', name: 'なし' }, ...folderChoices(local, rows)];
  const name = draft.trim(), ok = !!name && !choices.some((c) => c.name === name);
  const pick = (id: string, folderName: string) => id === current ? done() : run('f:' + id, () => Promise.resolve(onAssign(id, folderName)), done);
  const create = () => {
    if (!ok) return;
    run('new', async () => {
      const made: { folder?: { id: string; name: string } | null } = {};
      await updateBotsLocal((s) => { const r = addFolder(s, name, makeId); made.folder = r.folder; return r.state; });
      if (!made.folder) throw Error('Folder not added');
      await onAssign(made.folder.id, made.folder.name, true);
      setDraft('');
    }, done);
  };
  return (
    <>
      <ScrollView style={{ marginTop: 4, maxHeight: maxList }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View accessibilityRole="radiogroup" accessibilityLabel="フォルダへ移動">
          {choices.map((c) => {
            const on = c.id === current;
            return (
              <MenuRow key={c.id || 'none'} role="radio" checked={on} icon="folder" label={c.name}
                busy={busy === 'f:' + c.id} disabled={!!busy} onPress={() => pick(c.id, c.name)}
                trailing={
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2,
                    alignItems: 'center', justifyContent: 'center' }}>
                    {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
                  </View>
                } />
            );
          })}
        </View>
      </ScrollView>
      <View style={{ height: 1, marginVertical: 6, marginHorizontal: 8, backgroundColor: theme.line }} />
      <View style={{ height: 52, paddingLeft: 8, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {busy === 'new' ? <View style={{ width: 20, alignItems: 'center' }}><Spinner size={16} /></View> : <BotIcon name="folder-plus" size={20} />}
        <TextInput value={draft} onChangeText={setDraft} placeholder="新しいフォルダ" accessibilityLabel="新しいフォルダの名前"
          placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge} returnKeyType="done"
          onSubmitEditing={create} maxLength={60}
          style={{ flex: 1, height: 44, padding: 0, ...fontStyle(), fontSize: 16, color: theme.fg }} />
        <Tap accessibilityLabel="作成" accessibilityState={{ disabled: !ok || !!busy }} disabled={!ok || !!busy} onPress={create}
          style={{ height: 44, justifyContent: 'center' }}>
          <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center' }}>
            <View style={[StyleSheet.absoluteFill, { borderRadius: 18, backgroundColor: ok ? theme.inv : theme.fill2 }]} />
            <Text style={{ ...fontStyle('600'), fontSize: 14, color: ok ? theme.invfg : theme.fg2 }}>作成</Text>
          </View>
        </Tap>
      </View>
    </>
  );
}

export function FolderHead({ onBack, onClose }: { onBack?: () => void; onClose?: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: onBack ? 8 : 10, flexDirection: 'row', alignItems: 'center', gap: onBack ? 4 : 8 }}>
      {onBack ? (
        <Tap accessibilityLabel="メニューに戻る" onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BotIcon name="arrow-left" size={21} />
        </Tap>
      ) : null}
      <Text accessibilityRole="header" numberOfLines={1}
        style={{ flex: 1, paddingLeft: onBack ? 0 : 4, ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
        フォルダへ移動
      </Text>
      {onClose ? <CloseButton onPress={onClose} /> : null}
    </View>
  );
}

/** The folder view alone (Bot detail): picking a folder closes it. */
export function FolderSheet({ profile, visible, onClose }: { profile: string; visible: boolean; onClose: () => void }) {
  const toast = useToast();
  const runner = useRunner(toast.show);
  const { meta } = useBot(profile);
  const { saveMeta } = useBotActions();
  const assign = (id: string, folderName: string) =>
    saveMeta(profile, id ? { sectionId: id, sectionName: folderName } : { sectionId: null, sectionName: null });
  return (
    <Sheet visible={visible} onClose={onClose} label="フォルダへ移動" pad={16} toast={toast.node}>
      <FolderHead onClose={onClose} />
      <FolderPicker current={meta.sectionId || ''} onAssign={assign} runner={runner} done={onClose} />
    </Sheet>
  );
}

export function DeleteBotDialog({ visible, name, onCancel, onConfirm }: { visible: boolean; name: string; onCancel: () => void; onConfirm: () => void }) {
  const { theme } = useTheme();
  const { mounted, progress } = usePresence(visible, 160);
  const covered = useLockCovered();
  if (!mounted || covered) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onCancel}>
      <Shade progress={progress} onPress={onCancel} />
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28 }]}>
        <Animated.View accessibilityRole="alert" accessibilityViewIsModal
          style={{ paddingTop: 22, paddingHorizontal: 20, paddingBottom: 16, borderRadius: 28, backgroundColor: theme.surface,
            boxShadow: theme.elev2, gap: 8, opacity: progress,
            transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
            {`「${name}」を削除しますか？`}
          </Text>
          <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {`${name}と、その Hermes プロファイルを\n完全に削除します。\n会話、記憶、スキルも削除されます。\n元に戻せません。`}
          </Text>
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={onCancel} />
            {/* DangerButton's icon is an AppIcon, which has no trash-2 */}
            <Tap accessibilityLabel="削除する" onPress={onConfirm}
              style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: theme.red_t, flexDirection: 'row',
                alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <BotIcon name="trash-2" size={17} strokeWidth={2.2} color={theme.red} />
              <Text style={{ ...fontStyle('600'), fontSize: 15, color: theme.fg }}>削除する</Text>
            </Tap>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** A delete that completed while the server's identity settlement is still pending: the profile is gone,
 *  so never offer to retry the delete. The server's retry command is shown and can be copied, not run. */
export function ProfileDeletePendingDialog({ visible, name, retryCommand, onClose }: {
  visible: boolean; name: string; retryCommand?: string | null; onClose: () => void;
}) {
  const { theme } = useTheme();
  const { mounted, progress } = usePresence(visible, 160);
  const covered = useLockCovered();
  if (!mounted || covered) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Shade progress={progress} onPress={onClose} />
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28 }]}>
        <Animated.View accessibilityRole="alert" accessibilityViewIsModal
          style={{ paddingTop: 22, paddingHorizontal: 20, paddingBottom: 16, borderRadius: 28, backgroundColor: theme.surface,
            boxShadow: theme.elev2, gap: 8, opacity: progress,
            transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
            {`「${name}」を削除しました`}
          </Text>
          <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {'削除は完了しましたが、後処理待ちです（セッションやルーティングの整理）。\n削除をもう一度やり直す必要はありません。'}
          </Text>
          {retryCommand ? (
            <View style={{ marginTop: 4, gap: 6 }}>
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
                後処理のコマンド（サーバーで実行）
              </Text>
              <Text selectable accessibilityLabel={`後処理のコマンド ${retryCommand}`}
                style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg,
                  padding: 10, borderRadius: 12, backgroundColor: theme.fill }}>
                {retryCommand}
              </Text>
              <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
                このアプリからは実行しません。コピーしてサーバーで実行してください。
              </Text>
              <View style={{ flexDirection: 'row', marginTop: 2 }}>
                <CopyButton value={retryCommand} label="コマンドをコピー" copiedLabel="コピーしました"
                  accessibilityLabel="後処理のコマンドをコピー" />
              </View>
            </View>
          ) : null}
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="閉じる" onPress={onClose} />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** A bottom-sheet confirmation: title, body, cancel and a danger button (mock `sure`). */
export function ConfirmActionSheet({ visible, onClose, title, body, confirmLabel, onConfirm, toast }: {
  visible: boolean; onClose: () => void; title: string; body: string; confirmLabel: string; onConfirm: () => void; toast?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} label={title} pad={16} toast={toast ?? null}>
      <View style={{ marginTop: 8, gap: 8 }}>
        <Text accessibilityRole="header" style={{ ...fontStyle('600'), fontSize: 20, lineHeight: 28, color: theme.fg }}>{title}</Text>
        <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{body}</Text>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" onPress={onClose} />
          <Tap accessibilityLabel={confirmLabel} onPress={onConfirm}
            style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: theme.red_t, flexDirection: 'row',
              alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <BotIcon name="trash-2" size={17} strokeWidth={2.2} color={theme.red} />
            <Text style={{ ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{confirmLabel}</Text>
          </Tap>
        </View>
      </View>
    </Sheet>
  );
}

export interface MenuAction {
  icon: BotIconName | React.ReactNode;
  label: string;
  value?: string;
  danger?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}

/** The common bottom menu for a group or a conversation row: head then rows; picking one closes it first. */
export function ActionMenuSheet({ visible, onClose, title, sub, face, actions, label, toast }: {
  visible: boolean; onClose: () => void; title: string; sub?: string; face?: React.ReactNode; actions: MenuAction[];
  label?: string; toast?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} label={label ?? title} pad={12} toast={toast ?? null}>
      <MenuHead face={face} title={title} sub={sub} onClose={onClose} />
      <View style={{ marginTop: 8 }}>
        {actions.map((action, i) => (
          <MenuRow key={`${i}:${action.label}`} icon={action.icon} iconColor={action.danger ? theme.red : undefined}
            label={action.label} value={action.value} busy={action.busy} disabled={action.disabled}
            onPress={() => { onClose(); action.onPress(); }} />
        ))}
      </View>
    </Sheet>
  );
}

/** The shared name edit sheet for a conversation. */
export function RenameSheet({ visible, onClose, initial, onSave, title = '会話の名前を変える', maxLength = 120 }: {
  visible: boolean; onClose: () => void; initial: string; onSave: (title: string) => void; title?: string; maxLength?: number;
}) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState(initial);
  const [shown, setShown] = useState(visible);
  if (shown !== visible) {
    setShown(visible);
    if (visible) setDraft(initial);
  }
  const text = draft.trim();
  const save = () => { if (text) onSave(text); };
  return (
    <Sheet visible={visible} onClose={onClose} label={title} pad={16} toast={null}>
      <Text accessibilityRole="header" style={{ marginTop: 8, ...fontStyle('600'), fontSize: 20, lineHeight: 28, color: theme.fg }}>{title}</Text>
      <Text style={{ marginTop: 14, ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>名前</Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        autoFocus
        selectTextOnFocus
        maxLength={maxLength}
        returnKeyType="done"
        onSubmitEditing={save}
        accessibilityLabel="会話の名前"
        placeholder="会話の名前"
        placeholderTextColor={theme.fg2}
        cursorColor={theme.fg}
        selectionColor={theme.badge}
        style={{ marginTop: 6, height: 52, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 18, backgroundColor: theme.fill,
          ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg }}
      />
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" onPress={onClose} />
        <Tap accessibilityLabel="保存" accessibilityState={{ disabled: !text }} disabled={!text} onPress={save}
          style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: text ? theme.inv : theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('600'), fontSize: 15, color: text ? theme.invfg : theme.fg2 }}>保存</Text>
        </Tap>
      </View>
    </Sheet>
  );
}

export interface BotDetailMenuProps {
  profile: string;
  visible: boolean;
  onClose: () => void;
  canWrite: boolean;
  hidden: boolean;
  onEdit: () => void;
  onToggleHidden: () => void;
  onShare: () => void;
  onDelete: () => void;
}

/** The profile screen's ... menu (mock agent.js): edit, hide, copy share code, delete. */
export function BotDetailMenu({ profile, visible, onClose, canWrite, hidden, onEdit, onToggleHidden, onShare, onDelete }: BotDetailMenuProps) {
  const { theme } = useTheme();
  const bot = useBot(profile);
  const leave = (go: () => void) => () => { onClose(); go(); };
  return (
    <Sheet visible={visible} onClose={onClose} label={`${bot.name}の操作`} pad={12} toast={null}>
      <MenuHead face={<BotAvatar row={bot.row} meta={bot.meta} size={60} box={54} />} title={bot.name} sub={bot.tag} onClose={onClose} />
      <View style={{ marginTop: 8 }}>
        <MenuRow icon="pencil" label="名前と説明を編集" disabled={!canWrite} onPress={leave(onEdit)} />
        <MenuRow icon={hidden ? 'eye' : 'eye-off'} label={hidden ? '一覧に表示する' : '一覧に表示しない'} disabled={!canWrite} onPress={leave(onToggleHidden)} />
        <MenuRow icon="link" label="共有コードをコピー" onPress={leave(onShare)} />
        <MenuRow icon="trash-2" iconColor={theme.red} label="削除" disabled={!canWrite} onPress={leave(onDelete)} />
      </View>
    </Sheet>
  );
}

export interface BotMenuSheetProps {
  profile: string;
  visible: boolean;
  onClose: () => void;
  /** 会話を開く (main chat; the sheet is already closing). */
  onMainChat?: () => void;
  /** 新しいサイドチャット (the sheet is already closing). */
  onChat: () => void;
  /** Kept for callers: editing lives on the profile screen in the mock menu. */
  onEdit: () => void;
  /** プロフィール (the sheet is already closing). */
  onDetail?: () => void;
  /** 画面を開く (the sheet is already closing); the row is shown only with it. */
  onComputer?: () => void;
  /** Shows a message after the sheet has closed (duplicate / delete). */
  onNotify?: (text: string) => void;
}

export function BotMenuSheet(props: BotMenuSheetProps) {
  const { profile, visible, onClose, onMainChat, onChat, onDetail, onComputer } = props;
  const { theme } = useTheme();
  const bot = useBot(profile);
  const local = useBotsLocal(), rows = useProfiles();
  const { saveMeta, duplicateBot, deleteBot } = useBotActions();
  const toast = useToast();
  const runner = useRunner(toast.show);
  const { busy, run } = runner;
  const [step, setStep] = useState<'main' | 'folders' | 'confirm'>('main');
  const [shown, setShown] = useState(visible);
  const [deletePending, setDeletePending] = useState<{ name: string; retryCommand: string | null } | null>(null);
  if (shown !== visible) { // every opening starts at the menu
    setShown(visible);
    if (visible) setStep('main');
  }
  const { meta } = bot;
  const folder = meta.sectionId ? folderChoices(local, rows).find((f) => f.id === meta.sectionId)?.name ?? meta.sectionName ?? 'なし' : 'なし';
  const leave = (go: () => void) => () => { onClose(); go(); };
  const assign = async (id: string, folderName: string, created?: boolean) => {
    await saveMeta(profile, id ? { sectionId: id, sectionName: folderName } : { sectionId: null, sectionName: null });
    toast.show(created ? `「${folderName}」を作成して移動しました` : folderName ? `「${folderName}」に移動しました` : 'フォルダから出しました');
  };
  const hide = () => run('hide', () => saveMeta(profile, { hidden: !meta.hidden }), () =>
    toast.show(meta.hidden ? `${bot.name}を一覧に戻しました` : `${bot.name}を非表示にしました`));

  return (
    <>
      <Sheet visible={visible && step !== 'confirm'} onClose={onClose} onBack={step === 'folders' ? () => setStep('main') : onClose}
        label={step === 'folders' ? 'フォルダへ移動' : bot.name} pad={step === 'folders' ? 16 : 12} toast={toast.node}>
        {step === 'folders' ? (
          <>
            <FolderHead onBack={() => setStep('main')} />
            <FolderPicker current={meta.sectionId || ''} onAssign={assign} runner={runner} done={() => setStep('main')} />
          </>
        ) : (
          <>
            <MenuHead face={<BotAvatar row={bot.row} meta={meta} size={60} box={48} />} title={bot.name} sub={bot.tag} onClose={onClose} />
            <ScrollView style={{ marginTop: 8 }}>
              {onMainChat ? <MenuRow icon="message-circle" label="会話を開く" value="メインチャット" disabled={!!busy} onPress={leave(onMainChat)} /> : null}
              <MenuRow icon="plus" label="新しいサイドチャット" disabled={!!busy} onPress={leave(onChat)} />
              {onDetail ? <MenuRow icon="user-round" label="プロフィール" disabled={!!busy} onPress={leave(onDetail)} /> : null}
              {onComputer ? <MenuRow icon="monitor" label="画面を開く" disabled={!!busy} onPress={leave(onComputer)} /> : null}
              <MenuRow icon="star" label={meta.pinned ? 'お気に入りから外す' : 'お気に入りに追加'} busy={busy === 'fav'} disabled={!!busy}
                onPress={() => run('fav', () => saveMeta(profile, { pinned: !meta.pinned }), () =>
                  toast.show(meta.pinned ? 'お気に入りから外しました' : 'お気に入りに追加しました'))} />
              <MenuRow icon="folder" label="フォルダへ移動" value={folder} chevron disabled={!!busy} onPress={() => setStep('folders')} />
              <MenuRow icon="copy" label="複製" busy={busy === 'copy'} disabled={!!busy}
                onPress={() => run('copy', () => duplicateBot(profile), () => {
                  onClose();
                  (props.onNotify ?? toast.show)(`${bot.name}のコピーを作成しました`);
                })} />
              <MenuRow icon={meta.hidden ? 'eye' : 'eye-off'} label={meta.hidden ? '一覧に表示する' : '一覧に表示しない'} busy={busy === 'hide'} disabled={!!busy}
                onPress={hide} />
              <MenuRow icon="trash-2" iconColor={theme.red} label="削除" busy={busy === 'delete'} disabled={!!busy} onPress={() => setStep('confirm')} />
            </ScrollView>
          </>
        )}
      </Sheet>
      <DeleteBotDialog visible={visible && step === 'confirm'} name={bot.name} onCancel={() => setStep('main')}
        onConfirm={() => {
          const name = bot.name;
          setStep('main');
          run('delete', async () => {
            const outcome = await deleteBot(profile);
            if (outcome?.settlementPending) {
              setDeletePending({ name, retryCommand: outcome.retryCommand });
              onClose();
              return;
            }
            onClose();
            (props.onNotify ?? toast.show)('削除しました');
          });
        }} />
      <ProfileDeletePendingDialog visible={deletePending != null} name={deletePending?.name ?? bot.name}
        retryCommand={deletePending?.retryCommand ?? null} onClose={() => setDeletePending(null)} />
    </>
  );
}
