// Task detail 完了通知（ホームチャネル）: one switch per gateway home channel
// configured on the Hermes side (`GET /home-channels?task_id=...`). Toggling
// subscribes/unsubscribes through `POST|DELETE /tasks/{id}/home-subscribe/{platform}`
// with an optimistic flip and rollback on failure; read-only shows the current
// state with disabled switches. No home channels -> setup guidance.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AppIcon, AppSwitch, Card, Separator, Spinner } from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanHomeChannel } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  canToggleSubscription, homeChannelTarget, kanbanPhase4Capabilities, planSubscriptionToggle, platformLabel,
  withChannelSubscription,
} from './kanban-phase4-logic';
import { SectionTitle } from './parts';

export interface TaskNotificationsProps {
  taskId: string;
  api: KanbanApi;
  readOnly: boolean;
  onToast?: (message: string) => void;
}

export function TaskNotifications({ taskId, api, readOnly, onToast }: TaskNotificationsProps) {
  const { theme } = useTheme();
  const caps = kanbanPhase4Capabilities(readOnly);
  const [channels, setChannels] = useState<KanbanHomeChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);
  const pendingRef = useRef<Set<string>>(new Set());

  // Reload when the task or board (the API instance) changes; a stale response
  // or an in-flight toggle from the previous task is ignored.
  useEffect(() => {
    const seq = ++seqRef.current;
    pendingRef.current = new Set();
    setPending({});
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    setChannels([]);
    void api.fetchHomeChannels({ taskId }).then((list) => {
      if (seq !== seqRef.current) return;
      setChannels(list);
      setLoading(false);
    }).catch((e) => {
      if (seq !== seqRef.current) return;
      setLoadError(describeKanbanFailure(e));
      setLoading(false);
    });
    return () => { seqRef.current++; };
  }, [api, taskId, reloadTick]);

  const toggle = async (channel: KanbanHomeChannel, next: boolean) => {
    const platform = channel.platform;
    if (!caps.toggleSubscriptions || !canToggleSubscription(readOnly, pendingRef.current.has(platform))) return;
    const plan = planSubscriptionToggle(channels, platform, next);
    if (!plan) return;
    pendingRef.current.add(platform);
    setPending((prev) => ({ ...prev, [platform]: true }));
    setActionError(null);
    setChannels(plan.optimistic);
    const seq = seqRef.current;
    try {
      if (plan.action === 'subscribe') await api.subscribeHomeChannel(taskId, platform);
      else await api.unsubscribeHomeChannel(taskId, platform);
      if (seq !== seqRef.current) return;
      const label = platformLabel(platform);
      onToast?.(next
        ? `${label} のホームチャネルへ通知するようにしました`
        : `${label} のホームチャネルへの通知を停止しました`);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setChannels((prev) => withChannelSubscription(prev, platform, plan.previous));
      setActionError(`通知の購読を変更できませんでした: ${describeKanbanFailure(e)}`);
    } finally {
      if (seq === seqRef.current) {
        pendingRef.current.delete(platform);
        setPending((prev) => ({ ...prev, [platform]: false }));
      }
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle style={{ paddingHorizontal: 2 }}>完了通知（ホームチャネル）</SectionTitle>
      {actionError ? (
        <Notice tone="error" text={actionError} action="閉じる" onAction={() => setActionError(null)} />
      ) : null}
      {loading ? (
        <Card>
          <View accessible accessibilityLabel="通知先を読み込んでいます"
            style={{ paddingVertical: 20, alignItems: 'center', justifyContent: 'center' }}>
            <Spinner size={20} />
          </View>
        </Card>
      ) : loadError ? (
        <Card>
          <View style={{ padding: 12 }}>
            <Notice tone="error" text={loadError} action="再試行" onAction={() => setReloadTick((tick) => tick + 1)} />
          </View>
        </Card>
      ) : !channels.length ? (
        <Card>
          <View style={{ padding: 12, gap: 6 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>
              ホームチャネルが設定されていません
            </Text>
            <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {'Telegram や Discord などのメッセンジャーから /sethome を実行するか、config.yaml の gateway.platforms.<platform>.home_channel を設定すると、このタスクの完了・ブロック・停止をホームチャネルへ通知できます。'}
            </Text>
          </View>
        </Card>
      ) : (
        <Card>
          {channels.map((channel, index) => {
            const busy = pending[channel.platform] === true;
            return (
              <View key={channel.platform}>
                {index > 0 ? <Separator left={12} /> : null}
                <View style={{ minHeight: 58, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name={channel.subscribed ? 'bell-ring' : 'bell-off'} size={17} strokeWidth={2.1}
                      color={channel.subscribed ? theme.fg : theme.fg2} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
                      {platformLabel(channel.platform)}
                    </Text>
                    <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                      {homeChannelTarget(channel) || channel.platform}
                    </Text>
                  </View>
                  {busy ? <Spinner size={14} /> : null}
                  <AppSwitch
                    label={`${platformLabel(channel.platform)} の完了通知`}
                    value={channel.subscribed === true}
                    disabled={readOnly || busy}
                    onValueChange={(next) => void toggle(channel, next)}
                  />
                </View>
              </View>
            );
          })}
          <Separator left={12} />
          <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
            <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
              オンのプラットフォームには、このタスクが完了・ブロック・停止したときにホームチャネルへ通知が届きます。
            </Text>
            {readOnly ? (
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                テストモード中は通知の購読を変更できません。現在の購読状態のみ表示しています。
              </Text>
            ) : null}
          </View>
        </Card>
      )}
    </View>
  );
}
