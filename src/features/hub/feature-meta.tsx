import React from 'react';
import { View } from 'react-native';
import type { IconName } from '../../components/AppIcon';
import type { FeatureId, HubSectionId } from '../../navigation/hub-layout';
import { useTheme } from '../../theme';

export interface FeatureMeta {
  label: string;
  rest: IconName;
  open: IconName;
}

/** Pinned tab and feature labels, in the mock's words and icons. */
export const FEATURES: Record<FeatureId, FeatureMeta> = {
  home: { label: 'チーム', rest: 'face', open: 'face-fill' },
  today: { label: '今日', rest: 'calendar', open: 'calendar' },
  board: { label: 'タスク', rest: 'clipboard-list', open: 'clipboard-list' },
  inbox: { label: '受信', rest: 'inbox', open: 'inbox' },
  connect: { label: '連携', rest: 'link', open: 'link' },
  limits: { label: '利用枠', rest: 'gauge', open: 'gauge' },
  setup: { label: '設定', rest: 'settings', open: 'settings' },
};

export const HUB_SECTIONS: Record<HubSectionId, { label: string; icon: IconName }> = {
  limits: { label: '利用枠', icon: 'gauge' },
  connect: { label: '連携中', icon: 'link' },
  vault: { label: '保管庫', icon: 'lock' },
  brains: { label: 'モデル', icon: 'brain' },
  app: { label: 'アプリ', icon: 'settings' },
};

export function AttentionDot({ border }: { border: string }) {
  const { theme } = useTheme();
  return <View style={{ position: 'absolute', top: -1, right: -3, width: 8, height: 8, borderRadius: 4,
    backgroundColor: theme.yellow, boxShadow: `0 0 0 2px ${border}` }} />;
}
