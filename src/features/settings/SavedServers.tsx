// Compact saved-server list shared by SignIn and 接続先: host with port, username, Hermes / nanoHermes and the active
// marker. Tapping a row switches in one tap without signing out or deleting anything; deleting asks first and names
// the exact server and its local data loss. Loading and failures stay on the list instead of blocking the screen.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AppIcon, ConfirmDialog, PressableRow, Spinner, Tap } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { SavedConnection } from '../../storage/auth-record';
import { fontStyle, useTheme } from '../../theme';
import { backendKindLabel } from '../backend-features';
import { clearSignInEntryRequest, requestSignInEntry } from '../auth/add-server';
import {
  SAVED_DELETE_ERROR, SAVED_LOAD_ERROR, SAVED_SWITCH_ERROR, canSwitchToConnection, connectionHost,
  deleteConnectionCopy, savedServerAccessibilityLabel, savedServerDeleteLabel,
} from './saved-servers-logic';

export interface SavedServersListProps {
  /** SignIn disables switching while its own sign-in request is in flight. */
  disabled?: boolean;
  /** `page` matches 接続先's 18 dp section headings; `gate` matches SignIn's 14 dp field labels. */
  heading?: 'page' | 'gate';
  title?: string;
  /** Shown when the list loaded successfully but is empty. Null hides the empty state on SignIn. */
  emptyText?: string | null;
  onSwitched?: (connection: SavedConnection) => void;
  onDeleted?: (connection: SavedConnection) => void;
}

export function SavedServersList({
  disabled = false, heading = 'page', title = '保存したサーバー', emptyText = null, onSwitched, onDeleted,
}: SavedServersListProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const snap = useAuthState();
  const [items, setItems] = useState<SavedConnection[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState<SavedConnection | null>(null);
  const mounted = useRef(true);
  const loadSeq = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (snap.demo) {
      setItems([]);
      setLoadFailed(false);
      return;
    }
    const seq = ++loadSeq.current;
    setLoadFailed(false);
    try {
      const list = await client.listConnections();
      if (!mounted.current || seq !== loadSeq.current) return;
      setItems(list);
    } catch {
      if (!mounted.current || seq !== loadSeq.current) return;
      setLoadFailed(true);
    }
  }, [client, snap.demo]);

  useEffect(() => {
    if (snap.demo) {
      setItems([]);
      setLoadFailed(false);
      return;
    }
    void load();
  }, [load, snap.connectionId, snap.state]);

  const switchTo = async (connection: SavedConnection) => {
    if (disabled || busyId || !canSwitchToConnection(connection, snap.state)) return;
    setBusyId(connection.id);
    setActionError(null);
    try {
      const ok = await client.switchConnection(connection.id);
      if (!mounted.current) return;
      if (!ok) setActionError(SAVED_SWITCH_ERROR);
      else {
        onSwitched?.(connection);
        await load();
      }
    } catch {
      if (mounted.current) setActionError(SAVED_SWITCH_ERROR);
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  const remove = async (connection: SavedConnection) => {
    setAskDelete(null);
    if (disabled || busyId) return;
    setBusyId(connection.id);
    setActionError(null);
    if (connection.active) requestSignInEntry();
    try {
      const ok = await client.deleteConnection(connection.id);
      if (!mounted.current) return;
      if (!ok) {
        if (connection.active) clearSignInEntryRequest();
        setActionError(SAVED_DELETE_ERROR);
      } else {
        onDeleted?.(connection);
        await load();
      }
    } catch {
      if (connection.active) clearSignInEntryRequest();
      if (mounted.current) setActionError(SAVED_DELETE_ERROR);
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  // Demo mode never shows or touches real saved connections.
  if (snap.demo) return null;

  const loading = items === null && !loadFailed;
  const show = loading || loadFailed || !!items?.length || !!emptyText || !!actionError;
  if (!show) return null;

  const confirm = askDelete ? deleteConnectionCopy(askDelete) : { title: '', body: '' };
  const titleStyle = heading === 'page'
    ? { ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg, marginTop: 20 }
    : { ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg };

  return (
    <View>
      {heading === 'gate' ? <Text accessibilityRole="header" style={{ ...titleStyle, marginTop: 14, marginBottom: 6 }}>{title}</Text>
        : <Text accessibilityRole="header" style={titleStyle}>{title}</Text>}
      <View style={{ marginTop: heading === 'page' ? 6 : 0 }}>
        {loading ? (
          <View accessible accessibilityLabel={`${title}を読み込んでいます`} style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Spinner size={14} />
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>読み込んでいます…</Text>
          </View>
        ) : loadFailed ? (
          <View accessibilityRole="alert" style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.warn} />
            <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.warn }}>{SAVED_LOAD_ERROR}</Text>
            <Tap accessibilityLabel="保存したサーバーを再読み込み" onPress={() => { setItems(null); void load(); }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>再読み込み</Text>
            </Tap>
          </View>
        ) : items?.length ? (
          <View style={{ backgroundColor: theme.fill, borderRadius: 20, overflow: 'hidden', paddingHorizontal: 12 }}>
            {items.map((connection, index) => {
              const canSwitch = canSwitchToConnection(connection, snap.state);
              const busy = busyId === connection.id;
              const rowDisabled = disabled || !!busyId || !canSwitch;
              return (
                <View key={connection.id} style={{
                  flexDirection: 'row', alignItems: 'center',
                  borderTopWidth: index ? 1 : 0, borderTopColor: theme.line,
                }}>
                  <PressableRow
                    accessibilityLabel={savedServerAccessibilityLabel(connection)}
                    accessibilityState={{ selected: connection.active, disabled: rowDisabled, busy }}
                    disabled={rowDisabled}
                    onPress={() => void switchTo(connection)}
                    style={{ flex: 1, minHeight: 58, paddingVertical: 8, paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                  >
                    <AppIcon name="server" size={20} strokeWidth={2} color={theme.fg} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>
                        {connectionHost(connection)}
                      </Text>
                      <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                        {`${connection.username || 'ユーザー名なし'} · ${backendKindLabel(connection.kind)}`}
                      </Text>
                    </View>
                    {busy ? <Spinner size={15} />
                      : connection.active ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3,
                          borderRadius: 11, backgroundColor: theme.inv }}>
                          <AppIcon name="check" size={12} strokeWidth={2.8} color={theme.invfg} />
                          <Text style={{ ...fontStyle('700'), fontSize: 11, lineHeight: 16, color: theme.invfg }}>使用中</Text>
                        </View>
                      ) : null}
                  </PressableRow>
                  <Tap
                    accessibilityRole="button"
                    accessibilityLabel={savedServerDeleteLabel(connection)}
                    accessibilityState={{ disabled: disabled || !!busyId }}
                    disabled={disabled || !!busyId}
                    onPress={() => setAskDelete(connection)}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled || busyId ? 0.5 : 1 }}
                  >
                    <AppIcon name="trash-2" size={18} strokeWidth={2} color={theme.fg2} />
                  </Tap>
                </View>
              );
            })}
          </View>
        ) : emptyText ? (
          <Text style={{ paddingVertical: 8, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{emptyText}</Text>
        ) : null}
        {actionError ? (
          <View accessibilityRole="alert" style={{ marginTop: 6, flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
            <View style={{ height: 20, justifyContent: 'center' }}><AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.warn} /></View>
            <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.warn }}>{actionError}</Text>
          </View>
        ) : null}
      </View>

      <ConfirmDialog
        visible={!!askDelete}
        title={confirm.title}
        body={confirm.body}
        confirmLabel={askDelete?.active ? 'サインアウトして削除' : '削除する'}
        confirmIcon="trash-2"
        onCancel={() => setAskDelete(null)}
        onConfirm={() => { if (askDelete) void remove(askDelete); }}
      />
    </View>
  );
}
