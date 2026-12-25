// The memory-map share confirmation sheet: shows what the HML code actually
// carries (first lines/labels, categories, counts, state, time, links — never
// the prose or chats), that the receiver is read-only, and the code itself
// before anything reaches the clipboard. A copy is allowed only while the
// captured profile, graph snapshot, account, focus, connection and app lock
// all still match the moment the sheet was opened.
import React, { useEffect } from 'react';
import * as RN from 'react-native';
import { covered } from '../lock/lock-logic';
import { ScrollView, Text, View } from 'react-native';
import { AppIcon, BottomSheet, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import type { MemoryGraph } from './memory-logic';
import { toStarmapGraph } from './starmap/graph';
import { encodeShareCode } from './starmap/share-code';

export const MEMORY_SHARE_TITLE = '記憶の地図を共有';
export const MEMORY_SHARE_LEAD = 'コードを知っている人は、記憶の地図を読み込めます。';
export const MEMORY_SHARE_SCOPE_NOTE = 'スキル名と記憶の先頭行（最大64文字）、カテゴリ、使用回数、時期、関連、状態、ピン留め、記憶の種類と作成元が含まれます。先頭行より後の記憶の本文や会話は含まれません。共有先にご注意ください。';
export const MEMORY_SHARE_READONLY_NOTE = '共有した地図は閲覧専用です。相手は変更できません。';
export const MEMORY_SHARE_SECRET_NOTE = '秘密情報が含まれる場合は共有しないでください。';

export interface MemoryShareAuth {
  origin: string | null;
  username: string | null;
  subject: string | null;
}

export interface MemoryShareAuthState extends MemoryShareAuth {
  state: string;
}

export interface MemoryShareSnapshot {
  profile: string;
  code: string;
  graph: object;
  graphVersion: number;
  accountEpoch: number;
  accountScope: string | null;
  authOrigin: string | null;
  authUsername: string | null;
  authSubject: string | null;
}

export interface MemoryShareLiveState {
  profile: string;
  graph: object | null;
  graphVersion: number;
  auth: MemoryShareAuthState;
  account: { epoch: number; scope: string | null };
  focused: boolean;
  blocked?: boolean;
}

/** Encode the live profile graph with the same HML codec the desktop star map uses. */
export function encodeMemoryShareCode(graph: MemoryGraph | null | undefined): string {
  if (!graph) return '';
  try {
    const map = toStarmapGraph(graph);
    // The wire codec only limits length; keep multiline memory labels within the promised first line.
    for (const node of map.nodes) {
      if (node.kind === 'memory') node.label = node.label.split(/[\r\n\u0085\u2028\u2029]/, 1)[0];
    }
    return encodeShareCode(map);
  } catch {
    return '';
  }
}

export function createMemoryShareSnapshot(input: {
  profile: string;
  code: string;
  graph: object;
  graphVersion: number;
  auth: MemoryShareAuth;
  account: { epoch: number; scope: string | null };
}): MemoryShareSnapshot {
  return {
    profile: input.profile,
    code: input.code,
    graph: input.graph,
    graphVersion: input.graphVersion,
    accountEpoch: input.account.epoch,
    accountScope: input.account.scope,
    authOrigin: input.auth.origin,
    authUsername: input.auth.username,
    authSubject: input.auth.subject,
  };
}

export function memoryShareIsCurrent(snapshot: MemoryShareSnapshot | null, live: MemoryShareLiveState): boolean {
  return !!snapshot
    && snapshot.profile === live.profile
    && snapshot.graph === live.graph
    && snapshot.graphVersion === live.graphVersion
    && live.auth.state === 'connected'
    && snapshot.authOrigin === live.auth.origin
    && snapshot.authUsername === live.auth.username
    && snapshot.authSubject === live.auth.subject
    && snapshot.accountEpoch === live.account.epoch
    && snapshot.accountScope === live.account.scope
    && live.focused
    && !live.blocked;
}

export interface MemoryShareSheetProps {
  code: string;
  onClose: () => void;
  /** Revalidate profile/graph/account right before writing to the clipboard. */
  validate: () => boolean;
  notify: (message: string) => void;
}

export function MemoryShareSheet({ code, onClose, validate, notify }: MemoryShareSheetProps) {
  const { theme } = useTheme();
  const { useLockCovered, getLock } = require('../lock/lock-store') as typeof import('../lock/lock-store');
  const lockCovered = useLockCovered();
  const hidden = lockCovered || RN.AppState.currentState !== 'active';
  useEffect(() => {
    if (hidden) { onClose(); return; }
    const sub = RN.AppState.addEventListener('change', (status) => {
      if (status !== 'active') onClose();
    });
    return () => sub.remove();
  }, [hidden, onClose]);
  if (hidden) return null;

  const copy = async () => {
    const lock = getLock();
    if (!code || RN.AppState.currentState !== 'active' || covered(lock) || lock.celebrating || !validate()) {
      notify('状態が変わったため共有コードをコピーできませんでした');
      onClose();
      return;
    }
    try {
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      if (!await Clipboard.setStringAsync(code)) throw Error('copy failed');
      RN.AccessibilityInfo.announceForAccessibility('共有コードをコピーしました');
      onClose();
      notify('共有コードをコピーしました');
    } catch {
      notify('共有コードをコピーできませんでした');
    }
  };

  return (
    <BottomSheet visible onClose={onClose} title={MEMORY_SHARE_TITLE}>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: 6, gap: 10 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {MEMORY_SHARE_LEAD}
        </Text>
        <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {MEMORY_SHARE_SCOPE_NOTE}
        </Text>
        <View style={{ borderRadius: 18, backgroundColor: theme.fill, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 4 }}>
            <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
              共有コード
            </Text>
            <Tap
              accessibilityLabel="共有コードをコピー"
              accessibilityState={{ disabled: !code }}
              disabled={!code}
              onPress={() => void copy()}
              style={{
                minHeight: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5,
                opacity: code ? 1 : 0.45,
              }}
            >
              <AppIcon name="copy" size={16} strokeWidth={2.2} color={theme.fg} />
              <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>コピー</Text>
            </Tap>
          </View>
          <ScrollView nestedScrollEnabled style={{ maxHeight: 160 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 14 }}>
            <Text style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 22, color: theme.fg }}>
              {code || '—'}
            </Text>
          </ScrollView>
        </View>
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
          {MEMORY_SHARE_READONLY_NOTE}
        </Text>
        <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
          {MEMORY_SHARE_SECRET_NOTE}
        </Text>
      </ScrollView>
    </BottomSheet>
  );
}
