// メンバーを変更 (#290): the member editor opened from GroupDetailScreen in the existing BottomSheet.
// Saved seats keep their exact wire descriptors and order, peer/lead seats stay locked, additions are the
// intersection of the gateway's seatable_profiles and the live Bots (never every Bot when capability is
// missing), and a busy room or unavailable pick blocks Save. A conflict re-reads groups.state and resets the
// selection instead of overwriting the newer roster; the surrounding context draft is owned by the caller.
import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { BottomSheet, FieldNote, PrimaryButton, SecondaryButton, TextButton } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import {
  groupErrorReason, groupMemberEditError, memberName,
} from '../../hermes/groups/group-format';
import type {
  GroupsCapabilitiesResult, Room, RoomContext, RoomDriverStatus, RoomMember,
} from '../../hermes/vendor/gateway-contract.generated';
import type { ProfileRow } from '../../hermes/transport/client';
import { fontStyle, useTheme } from '../../theme';
import { uuid } from '../chat/logic/api';
import { rosterBlocked } from '../../hermes/groups/groups-api';
import { MemberFaceGrid } from './member-grid';
import {
  GROUP_MAX_MEMBERS, GROUP_MIN_MEMBERS, buildMemberChoices, buildUpdatedMembers, canEditGroupMembers,
  groupRoomBusy, groupSeatableProfiles, payloadMember, unavailableSelectedMembers, type MemberChoice,
} from './group-view';

export interface MemberEditorApi {
  updateMembers(room: Room, members: RoomMember[], eventId: string): Promise<{ room: Room }>;
}

export interface GroupMemberEditorOptions {
  api: MemberEditorApi;
  room?: Room;
  /** Saved room context (not the unsaved draft): the lead lock follows the server's current routing. */
  context?: RoomContext | null;
  driver?: RoomDriverStatus | null;
  capabilities?: GroupsCapabilitiesResult | null;
  profiles: readonly ProfileRow[];
  disabled?: boolean;
  /** Updates the caller's room state, then re-fetches groups.state; must keep unsaved context edits. */
  onSaved: (room: Room) => Promise<void> | void;
  /** Re-fetches groups.state and returns the fresh room for a safe reselect after a conflict. */
  onReload: () => Promise<Room | null>;
}

const memberId = (member: RoomMember) => (typeof member.member_id === 'string' ? member.member_id : '');

function snapshotRoom(room: Room): Room {
  return { ...room, members: room.members.map(payloadMember) };
}

function choiceNote(choice: MemberChoice): string | undefined {
  if (choice.unavailable) return '現在は利用できません。チェックを外すか、復帰を待ってください。';
  if (choice.conflict) return 'このボットの名前またはハンドルは、すでにこのグループチャットで使われています。';
  if (choice.lockReason === 'peer') return '別のゲートウェイ · このグループチャットに残ります';
  if (choice.lockReason === 'lead') return 'リーダー · 先に回答者からリーダーを変更してください';
  return undefined;
}

export function useGroupMemberEditor({
  api, room, context, driver, capabilities, profiles, disabled, onSaved, onReload,
}: GroupMemberEditorOptions) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [base, setBase] = useState<Room | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [picked, setPicked] = useState<Map<string, { member: RoomMember; label: string }>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const intent = useRef<{ key: string; id: string } | null>(null);
  const canEdit = canEditGroupMembers(room, capabilities, !!room && rosterBlocked(room.members));
  const canOpen = canEdit && !disabled;

  const bots = useMemo(
    () => profiles.map((row) => ({ profile: row.name, label: displayName(row) })),
    [profiles],
  );
  const seatables = useMemo(() => groupSeatableProfiles(capabilities), [capabilities]);
  const choices = useMemo(
    () => (base ? buildMemberChoices({
      members: base.members,
      bots,
      seatable: seatables,
      routing: context?.routing,
      leadMemberId: context?.lead_member_id,
      picked,
      selected,
    }) : []),
    [base, bots, seatables, context?.routing, context?.lead_member_id, picked, selected],
  );
  const members = useMemo(
    () => (base ? buildUpdatedMembers(base.members, choices, selected) : []),
    [base, choices, selected],
  );
  const original = useMemo(() => (base ? base.members.map(payloadMember) : []), [base]);
  const changed = JSON.stringify(members) !== JSON.stringify(original);
  const unavailable = unavailableSelectedMembers(choices, selected).length > 0;
  const roomBusy = groupRoomBusy(driver);
  const canSave = open && !!base && canEditGroupMembers(base, capabilities, rosterBlocked(base.members))
    && !rosterBlocked(members) && !disabled && !saving && !reloading && !roomBusy
    && !unavailable && members.length >= GROUP_MIN_MEMBERS && members.length <= GROUP_MAX_MEMBERS && changed;

  function openEditor() {
    if (!room || !canOpen || saving) return;
    const snapshot = snapshotRoom(room);
    setBase(snapshot);
    setSelected(new Set(snapshot.members.map(memberId).filter(Boolean)));
    setPicked(new Map());
    setError('');
    setNotice('');
    intent.current = null;
    setOpen(true);
  }

  function closeEditor() {
    if (saving || reloading) return;
    setOpen(false);
    setBase(null);
    setSelected(new Set());
    setPicked(new Map());
    setError('');
    setNotice('');
    intent.current = null;
  }

  function toggleChoice(id: string) {
    if (saving || reloading || roomBusy) return;
    const choice = choices.find((entry) => memberId(entry.member) === id);
    if (!choice || choice.locked || choice.conflict) return;
    const isSelected = selected.has(id);
    if (!isSelected && members.length >= GROUP_MAX_MEMBERS) return;
    if (!isSelected && !choice.existing && !choice.unavailable) {
      setPicked((current) => new Map(current).set(id, { member: payloadMember(choice.member), label: choice.label }));
    }
    setSelected((current) => {
      const next = new Set(current);
      if (isSelected) next.delete(id);
      else next.add(id);
      return next;
    });
    setError('');
    setNotice('');
  }

  function clearSelection() {
    if (!base || saving || reloading) return;
    setSelected(new Set(base.members.map(memberId).filter(Boolean)));
    setPicked(new Map());
    setError('');
    setNotice('');
    intent.current = null;
  }

  function adoptRoom(fresh: Room) {
    const snapshot = snapshotRoom(fresh);
    setBase(snapshot);
    setSelected(new Set(snapshot.members.map(memberId).filter(Boolean)));
    setPicked(new Map());
    intent.current = null;
  }

  async function reloadBusyRoom() {
    if (saving || reloading) return;
    setReloading(true);
    setError('');
    setNotice('');
    try {
      const fresh = await onReload();
      if (!fresh) throw new Error('missing room');
      adoptRoom(fresh);
      setNotice('最新の状態を読み込みました。メンバーを選び直してください。');
    } catch {
      setError('グループの内容を読み込めませんでした。通信を確認してもう一度お試しください。');
    } finally {
      setReloading(false);
    }
  }

  async function save() {
    if (!canSave || !base) return;
    setSaving(true);
    setError('');
    setNotice('');
    const key = JSON.stringify({ room_id: base.room_id, expected_revision: base.revision, members });
    if (intent.current?.key !== key) intent.current = { key, id: uuid() };
    const eventId = intent.current.id;
    try {
      const result = await api.updateMembers(base, members, eventId);
      intent.current = null;
      await onSaved(result.room);
      setSaving(false);
      setOpen(false);
      setBase(null);
      setSelected(new Set());
      setPicked(new Map());
      setError('');
      setNotice('');
    } catch (e) {
      if (groupErrorReason(e) === 'room_membership_conflict') {
        setError(groupMemberEditError(e));
        setNotice('最新の状態を読み込み直しています…');
        try {
          const fresh = await onReload();
          if (fresh) {
            adoptRoom(fresh);
            setError('');
            setNotice('グループの内容を読み込み直しました。メンバーを選び直してください。');
          } else {
            setError('グループの内容を読み込めませんでした。もう一度お試しください。');
            setNotice('');
          }
        } catch {
          setError('グループの内容を読み込めませんでした。通信を確認してもう一度お試しください。');
          setNotice('');
        }
        setSaving(false);
        return;
      }
      setError(groupMemberEditError(e));
      setSaving(false);
    }
  }

  const items = choices.map((choice) => {
    const id = memberId(choice.member);
    const checked = selected.has(id);
    const note = choiceNote(choice);
    const label = choice.label || memberName(choice.member);
    const atLimit = !checked && members.length >= GROUP_MAX_MEMBERS;
    const checkboxDisabled = saving || reloading || roomBusy || choice.locked || choice.conflict
      || (choice.unavailable ? false : atLimit);
    return {
      id,
      label,
      member: choice.member,
      checked,
      disabled: checkboxDisabled,
      note,
      accessibilityLabel: note ? `${label}、${note}` : label,
    };
  });

  const statusText = roomBusy
    ? 'グループで作業中です。完了するか停止してから、メンバーを変更してください。'
    : unavailable
      ? '現在は利用できないメンバーが含まれています。チェックを外すと保存できます。'
      : members.length < GROUP_MIN_MEMBERS || members.length > GROUP_MAX_MEMBERS
        ? `メンバーは${GROUP_MIN_MEMBERS}〜${GROUP_MAX_MEMBERS}人で選んでください。`
        : `メンバー ${members.length}人`;

  const sheet = (
    <BottomSheet visible={open} title="メンバーを変更" onClose={closeEditor}>
      {open && base ? (
        <View style={{ marginTop: 4 }}>
          <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {`「${base.name}」のボットを${GROUP_MIN_MEMBERS}〜${GROUP_MAX_MEMBERS}体選んでください。グループチャット、履歴、メンバーのセッションはそのまま保持されます。`}
          </Text>
          {notice ? <View style={{ marginTop: 10 }}><FieldNote>{notice}</FieldNote></View> : null}
          {error ? <View style={{ marginTop: 10 }}><FieldNote alert>{error}</FieldNote></View> : null}
          <ScrollView
            accessibilityLabel="メンバー"
            keyboardShouldPersistTaps="handled"
            style={{ marginTop: 12, maxHeight: 300 }}
          >
            {MemberFaceGrid({ theme, items, onToggle: toggleChoice })}
          </ScrollView>
          {seatables === null ? (
            <View style={{ marginTop: 8 }}>
              <FieldNote>追加できるボットを確認できませんでした。</FieldNote>
            </View>
          ) : !choices.some((choice) => !choice.existing) ? (
            <View style={{ marginTop: 8 }}>
              <FieldNote>追加できるボットはいません。</FieldNote>
            </View>
          ) : null}
          <View
            accessible
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
            style={{ marginTop: 12, paddingHorizontal: 4 }}
          >
            <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: roomBusy || unavailable ? theme.warn : theme.fg2 }}>
              {statusText}
            </Text>
          </View>
          {roomBusy ? (
            <TextButton
              label="再読み込み"
              accessibilityLabel="再読み込み"
              icon="refresh-cw"
              disabled={saving || reloading}
              onPress={() => void reloadBusyRoom()}
              style={{ alignSelf: 'center' }}
            />
          ) : null}
          <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" disabled={saving || reloading} onPress={closeEditor} style={{ flex: 1 }} />
            <PrimaryButton label="保存" accessibilityLabel="メンバーを保存" busy={saving} disabled={!canSave} onPress={() => void save()} style={{ flex: 1 }} />
          </View>
          <TextButton
            label="選択をクリア"
            accessibilityLabel="選択をクリア"
            disabled={saving || reloading || !changed}
            onPress={clearSelection}
            style={{ alignSelf: 'center' }}
          />
        </View>
      ) : null}
    </BottomSheet>
  );

  return { canEdit, canOpen, openEditor, sheet, open, saving };
}
