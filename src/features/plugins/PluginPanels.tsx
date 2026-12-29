// Shared pieces of the plugin sheets: inspect review (name, full SHA, warnings/insecure, capabilities), scan
// findings, consent delta, and classified failure notices. Only shows what the gateway/demo returned.
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Notice } from '../connectors/parts';
import { fontStyle, useTheme } from '../../theme';
import type { PluginFailure } from '../../hermes/plugins/plugins-api';
import type { PluginScanFinding } from '../../hermes/vendor/gateway-contract.generated';
import { scanFindingLines, type PluginInspectionView } from './plugins-logic';

export function failureTone(failure: PluginFailure): 'error' | 'offline' | 'info' | 'warn' {
  switch (failure.kind) {
    case 'unsupported': return 'info';
    case 'temporary': return 'offline';
    case 'auth':
    case 'profile': return 'warn';
    case 'not_found':
    case 'invalid':
    case 'source_moved':
    case 'exists': return 'warn';
    default: return 'error';
  }
}

export function FailureNotice({ failure, style }: { failure: PluginFailure; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  const showDetail = !!failure.detail && failure.detail !== failure.message
    && (failure.kind === 'refused' || failure.kind === 'other');
  return (
    <View style={style}>
      <Notice tone={failureTone(failure)} text={failure.message} />
      {showDetail ? (
        <Text numberOfLines={5} selectable
          style={{ marginTop: 5, paddingHorizontal: 6, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
          {failure.detail}
        </Text>
      ) : null}
    </View>
  );
}

const sectionTitle = { ...fontStyle('700'), fontSize: 13, lineHeight: 18 } as const;
const bodyText = { ...fontStyle('400'), fontSize: 14, lineHeight: 22 } as const;
const monoText = { ...fontStyle('400', true), fontSize: 12, lineHeight: 18 } as const;

function MetaLine({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
      <Text style={{ width: 104, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <Text selectable style={{ flex: 1, minWidth: 0, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{value}</Text>
    </View>
  );
}

/** The reviewed source details an install or update confirmation is based on. */
export function InspectionPanel({ inspection }: { inspection: PluginInspectionView }) {
  const { theme } = useTheme();
  const sha = inspection.sha ?? inspection.rawSha;
  return (
    <View style={{ gap: 10 }}>
      <MetaLine label="対象名" value={inspection.targetName} />
      <MetaLine label="含まれる部分" value={[
        `エージェント用: ${inspection.agent ? 'あり' : 'なし'}`,
        `デスクトップ用: ${inspection.desktop ? 'あり' : 'なし'}`,
      ].join(' / ')} />
      <View style={{ gap: 4 }}>
        <Text style={[sectionTitle, { color: theme.fg2 }]}>確認した SHA（全桁）</Text>
        <Text selectable style={[monoText, { color: theme.fg }]}>{sha ?? '取得できません'}</Text>
      </View>

      {inspection.insecure ? (
        <Notice tone="warn" text="危険: 安全でない接続方式（http:// や file://）が含まれています。信頼できる配布元か確認してください。" />
      ) : null}

      {inspection.warnings.length ? (
        <View style={{ gap: 4, padding: 12, borderRadius: 16, backgroundColor: theme.fill }}>
          <Text style={[sectionTitle, { color: theme.fg2 }]}>警告</Text>
          {inspection.warnings.map((warning, index) => (
            <Text key={`${index}:${warning}`} style={[bodyText, { color: theme.fg }]}>・{warning}</Text>
          ))}
        </View>
      ) : null}

      <View style={{ gap: 6 }}>
        <Text style={[sectionTitle, { color: theme.fg2 }]}>要求される権限</Text>
        {inspection.capabilities?.length ? (
          <>
            {inspection.capabilities.map((capability) => (
              <View key={capability.id} style={{ gap: 1 }}>
                <Text selectable style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{capability.id}</Text>
                <Text style={[bodyText, { fontSize: 13, lineHeight: 20, color: theme.fg2 }]}>{capability.description}</Text>
              </View>
            ))}
            {inspection.capabilityHash ? (
              <View style={{ gap: 2, marginTop: 2 }}>
                <Text style={[sectionTitle, { color: theme.fg2 }]}>権限ハッシュ</Text>
                <Text selectable style={[monoText, { color: theme.fg2 }]}>{inspection.capabilityHash}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <Text style={[bodyText, { color: theme.fg2 }]}>申告された権限はありません。</Text>
        )}
      </View>
    </View>
  );
}

/** Why an update stopped: verdict + findings. Never offers a force retry. */
export function FindingsPanel({ verdict, findings }: { verdict: string; findings: readonly PluginScanFinding[] }) {
  const { theme } = useTheme();
  const { lines, hidden } = scanFindingLines(findings);
  return (
    <View style={{ gap: 8 }}>
      <Notice tone="warn" text={`セキュリティスキャンにより停止しました（判定: ${verdict}）。変更は適用されていません。`} />
      <View style={{ gap: 4, padding: 12, borderRadius: 16, backgroundColor: theme.fill }}>
        <Text style={[sectionTitle, { color: theme.fg2 }]}>検出内容</Text>
        {lines.length ? lines.map((line, index) => (
          <Text key={`${index}:${line}`} selectable style={[monoText, { color: theme.fg }]}>{line}</Text>
        )) : <Text style={[bodyText, { color: theme.fg2 }]}>詳細な検出内容はありません。</Text>}
        {hidden > 0 ? <Text style={[bodyText, { fontSize: 13, color: theme.fg2 }]}>ほか {hidden} 件</Text> : null}
      </View>
    </View>
  );
}

export function DeltaPanel({ lines }: { lines: readonly string[] }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 5, padding: 12, borderRadius: 16, backgroundColor: theme.fill }}>
      <Text style={[sectionTitle, { color: theme.fg2 }]}>追加される内容</Text>
      {lines.length
        ? lines.map((line, index) => <Text key={`${index}:${line}`} style={[bodyText, { color: theme.fg }]}>・{line}</Text>)
        : <Text style={[bodyText, { color: theme.fg2 }]}>差分の詳細はありません。</Text>}
    </View>
  );
}
