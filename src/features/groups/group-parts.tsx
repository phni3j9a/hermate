// Pieces of D-Group / D-GroupNew / D-GroupDetail and the group rows of D-Bots: member faces, the face disc,
// the flat member / radio rows of the mock page, the mock's crew rows (CrewPicker faces built from room
// members), the leader chip of a turn, and a 52 dp sheet row.
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import AtSign from 'lucide-react-native/icons/at-sign';
import CornerDownRight from 'lucide-react-native/icons/corner-down-right';
import Users from 'lucide-react-native/icons/users';
import { AppIcon, PressableRow, Tap, faceOf } from '../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { groupsApi } from '../../hermes/groups/groups-api';
import { memberName } from '../../hermes/groups/group-format';
import { timeLabel } from '../../hermes/bots/roster';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import { BOT_META_KEY, botTag, faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import type { Room, RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { BotAvatar } from '../bots/BotAvatar';
import { BotIcon, type BotIconName } from '../bots/bot-icons';

export function useGroups(profile?: string) {
  const client = useHermesClient();
  return useMemo(() => groupsApi(client, profile), [client, profile]);
}

/** The mock `.fl` label inside a page sheet (14 / 700). */
export function GroupLabel({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <Text style={[{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }, style]}>
      {children}
    </Text>
  );
}

/** The mock `.note1` line under a block (14 / 400, soft ink). */
export function GroupNote({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <Text style={[{ marginTop: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 24, color: theme.fg2 }, style]}>
      {children}
    </Text>
  );
}

/** The mock `.sh` section heading (18 / 700, at least 44 dp tall). */
export function GroupSection({ children, first, style }: { children: string; first?: boolean; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ marginTop: first ? -8 : 20, minHeight: 44, justifyContent: 'center' }, style]}>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
        {children}
      </Text>
    </View>
  );
}

/** The mock `.crew`: 44 dp real faces with their names, one radio row per member. Only members with a member_id can lead. */
export function useCrewRows(members: readonly RoomMember[]): ProfileRow[] {
  const profiles = useProfiles();
  return useMemo(() => members.flatMap((m): ProfileRow[] => {
    const id = m.member_id;
    if (!id) return [];
    const name = memberName(m);
    const local = (m.target == null || m.target.kind === 'local')
      ? profiles.find((r) => r.name === m.profile)
      : undefined;
    if (local) {
      const meta = readBotMeta(local);
      const shape = faceKeyOf(local, meta);
      const raw = local.ui_meta?.[BOT_META_KEY];
      const inner: Record<string, unknown> = {
        ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}),
        custom: true, shape, imageKind: 'shape', title: name,
      };
      if (meta.color) inner.color = meta.color;
      if (meta.outline) inner.outline = meta.outline;
      return [{
        ...local,
        name: id,
        path: local.path,
        display_name: name,
        has_avatar: false,
        ui_meta: { ...(local.ui_meta ?? {}), [BOT_META_KEY]: inner },
      }];
    }
    // Never borrow a local Bot's meta for a peer: its face comes from the member's own profile name.
    const shape = faceOf(m.profile || m.handle || id || name);
    return [{
      name: id,
      path: '',
      display_name: name,
      ui_meta: { [BOT_META_KEY]: { custom: true, shape, imageKind: 'shape', title: name } },
    }];
  }), [members, profiles]);
}

const GROUP_ICONS = { 'at-sign': AtSign, users: Users, 'corner-down-right': CornerDownRight };
export type GroupIconName = keyof typeof GROUP_ICONS | BotIconName;
export function GroupIcon({ name, size = 20, strokeWidth = 2, color }: { name: GroupIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  const Icon = GROUP_ICONS[name as keyof typeof GROUP_ICONS];
  return Icon ? (
    <Icon size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />
  ) : (
    <BotIcon name={name as BotIconName} size={size} strokeWidth={strokeWidth} color={color} />
  );
}

function useRowOf() {
  const profiles = useProfiles();
  // A peer member's profile name may collide with a local Bot: never borrow the local face or role for it.
  const local = (m?: RoomMember) => m?.target == null || m.target.kind === 'local';
  return (m?: RoomMember) => (local(m) && profiles.find((r) => r.name === m?.profile)) || { name: m?.profile || '', path: '' };
}
/** The role a member's Bot was given (btag), from its profile. */
export function useMemberTag() {
  const rowOf = useRowOf();
  return (m?: RoomMember) => (m?.profile && (m.target == null || m.target.kind === 'local') ? botTag(rowOf(m)) : '');
}
/** A member's face at `size`, centred in `box` when given (the mock's face boxes). */
export function MemberFace({ member, size, box }: { member?: RoomMember; size: number; box?: number }) {
  const rowOf = useRowOf();
  return <BotAvatar size={size} box={box} row={rowOf(member)} />;
}
// Where up to three faces sit in the disc, as fractions of its size (D-Group header 48, D-Bots 48).
const SPOTS = [[], [[0.28, 0.28]], [[0.077, 0.28], [0.48, 0.28]], [[0.077, 0.115], [0.48, 0.115], [0.28, 0.46]]];
/** Up to three faces gathered in a fill disc: the group's avatar. */
export function FaceCluster({ members, size }: { members: RoomMember[]; size: number }) {
  const { theme } = useTheme();
  const shown = members.slice(0, 3),
    face = Math.ceil(size * 0.44);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.fill }}
    >
      {shown.map((m, i) => (
        <View key={i} style={{ position: 'absolute', left: Math.round(SPOTS[shown.length][i][0] * size), top: Math.round(SPOTS[shown.length][i][1] * size) }}>
          <MemberFace member={m} size={face} />
        </View>
      ))}
    </View>
  );
}

/** リーダー: chip (fill, 20 dp) in a turn's who line; chip2 (fill2, 22 dp) on a card. */
export function LeadChip({ onCard }: { onCard?: boolean }) {
  const { theme } = useTheme();
  const height = onCard ? 22 : 20;
  return (
    <View
      style={{
        height,
        paddingHorizontal: onCard ? 8 : 7,
        borderRadius: height / 2,
        backgroundColor: onCard ? theme.fill2 : theme.fill,
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: 12, ...fontStyle('600'), color: theme.fg }}>リーダー</Text>
    </View>
  );
}
/** 22 dp ring (inv when chosen, fg2 when not) with a 10 dp dot when chosen. */
export function Radio({ on }: { on: boolean }) {
  const { theme } = useTheme();
  return (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: on ? theme.inv : theme.fg2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
    </View>
  );
}

/** A radio row of the mock pages and sheets (.rows.rad .r): optional lead face/mark, title, sub line and a radio ring. */
export function RadioRow({
  lead,
  title,
  sub,
  checked,
  onPress,
  disabled,
  first,
}: {
  lead?: React.ReactNode;
  title: string;
  sub?: string;
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  first?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      accessibilityRole="radio"
      accessibilityLabel={[title, sub].filter(Boolean).join('、')}
      accessibilityState={{ checked, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 56,
        paddingVertical: 9,
        width: '100%',
        borderTopWidth: first ? 0 : 1,
        borderTopColor: theme.line,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: disabled ? 0.48 : 1,
      }}
    >
      {lead ? (
        <View style={{ flexShrink: 0, minWidth: 24, alignItems: 'center', justifyContent: 'center' }}>{lead}</View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 16, ...fontStyle('700'), lineHeight: 23, color: theme.fg }}>{title}</Text>
        {sub ? (
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{sub}</Text>
        ) : null}
      </View>
      <Radio on={checked} />
    </PressableRow>
  );
}

/** A Bot in the group detail (mock .rows .r): face 44, name (700) over the role tag, optional リーダー and a chevron. */
export function MemberRow({
  member,
  name,
  lead,
  onPress,
  first,
  disabled,
}: {
  member: RoomMember;
  name: string;
  lead?: boolean;
  onPress: () => void;
  first?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  const tag = useMemberTag()(member);
  return (
    <PressableRow
      disabled={disabled}
      accessibilityLabel={[name, tag, lead && 'リーダー'].filter(Boolean).join('、')}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      style={{
        minHeight: 58,
        paddingVertical: 9,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: theme.line,
        opacity: disabled ? 0.48 : 1,
      }}
    >
      <MemberFace member={member} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('700'), lineHeight: 23, color: theme.fg }}>
          {name}
        </Text>
        {tag ? (
          <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
            {tag}
          </Text>
        ) : null}
      </View>
      {lead ? (
        <Text style={{ flexShrink: 0, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>リーダー</Text>
      ) : null}
      <AppIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
}

/** What the Bot list knows of a group beyond the room: its newest message (`at` in epoch seconds) and whether it waits
 * on the user. Every part may be missing. */
export interface RoomPreview {
  text?: string;
  who?: string;
  at?: number;
  attention?: boolean;
}

/** A group in the Bot list (D-Bots 64-71): the face disc, name and 「N Bot」 over the newest message (its members while
 * that is unknown), the time on the right; a yellow question mark and dot while the room waits on the user. */
export function RoomRow({ room, onPress, preview, now = new Date() }: { room: Room; onPress: () => void; preview?: RoomPreview; now?: Date }) {
  const { theme } = useTheme();
  const count = `${room.members.length} Agent${room.members.length === 1 ? '' : 's'}`;
  const attention = !!preview?.attention;
  const snippet = preview?.text ? (preview.who ? `${preview.who}: ${preview.text}` : preview.text) : '';
  const line = snippet || room.members.map(memberName).join('、') || 'まだ会話はありません';
  const time = preview?.at ? timeLabel(preview.at, now) : '';
  const timeText = (style?: StyleProp<TextStyle>) => (
    <Text style={[{ ...fontStyle(), fontSize: 12, lineHeight: 22, color: theme.fg2, ...TABULAR_NUMS }, style]}>{time}</Text>
  );
  return (
    <PressableRow
      accessibilityLabel={[`${room.name}、グループチャット、${count}`, line, attention && '要対応', time].filter(Boolean).join('。')}
      onPress={onPress}
      style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <FaceCluster members={room.members} size={48} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg }}>
            {room.name}
          </Text>
          <Text style={{ ...fontStyle(), fontSize: 12, color: theme.fg2, ...TABULAR_NUMS }}>{count}</Text>
        </View>
        <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {attention ? <BotIcon name="message-circle-question" size={15} strokeWidth={2.2} color={theme.yellow} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: attention && snippet ? theme.fg : theme.fg2 }}>
            {line}
          </Text>
        </View>
      </View>
      {attention ? (
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          {timeText()}
          <View style={{ height: 20, justifyContent: 'center' }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.yellow }} />
          </View>
        </View>
      ) : time ? (
        timeText({ alignSelf: 'flex-start', marginTop: 12 })
      ) : null}
    </PressableRow>
  );
}

/** A 52 dp row of a sheet list: a 36 dp mark, a name (600 in a choice list, 500 in a menu) and a sub line, a check when chosen. The pressed fill is its own view. */
export function SheetRow({
  lead,
  title,
  sub,
  checked,
  onPress,
}: {
  lead: React.ReactNode;
  title: string;
  sub?: string;
  /** Given: the row is a radio and shows a check while chosen. */
  checked?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole={checked == null ? 'button' : 'radio'}
      accessibilityState={checked == null ? undefined : { checked }}
      accessibilityLabel={[title, sub].filter(Boolean).join('、')}
      onPress={onPress}
      style={{ minHeight: 52, paddingVertical: 6, paddingLeft: 8, paddingRight: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}
    >
      {({ pressed }) => (
        <>
          {pressed ? <View style={[StyleSheet.absoluteFill, { borderRadius: 16, backgroundColor: theme.fill }]} /> : null}
          <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>{lead}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle(checked == null ? '500' : '600'), lineHeight: 20, color: theme.fg }}>
              {title}
            </Text>
            {sub ? (
              <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>
                {sub}
              </Text>
            ) : null}
          </View>
          {checked ? <AppIcon name="check" size={18} strokeWidth={2.4} /> : null}
        </>
      )}
    </Pressable>
  );
}
