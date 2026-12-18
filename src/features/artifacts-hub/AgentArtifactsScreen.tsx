import React, { useMemo, useState } from 'react';
import { Keyboard, Linking, SectionList, View } from 'react-native';
import { EmptyState, Separator, TextButton } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { getPrefs } from '../../storage/prefs-store';
import { ArtifactSheet } from '../artifacts/Artifacts';
import { AgentListScreen, emptyStyle, ListSearch, NoMatches, useAgentListProps } from '../bots/AgentListScreen';
import { useToast } from '../bots/Toast';
import { Note } from '../connectors/parts';
import { ArtifactRow, CodeSheet, KindFilters, KindHeading } from './artifact-parts';
import { ARTIFACTS_UNAVAILABLE_MESSAGE, artifactFileRef, chatJumpParams, filterArtifacts, groupByKind, safeExternalUrl, type ArtifactKindFilter } from './logic';
import type { ArtifactItem, ArtifactKind } from './types';
import { useAgentArtifacts, type UseAgentArtifactsResult } from './useAgentArtifacts';

function ArtifactList({ result, onJump }: { result: UseAgentArtifactsResult; onJump: (item: ArtifactItem) => void }) {
  const { items, failedSessions, truncated, refresh } = result;
  const { origin } = useAuthState();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ArtifactKindFilter>('all');
  const [collapsed, setCollapsed] = useState<Partial<Record<ArtifactKind, boolean>>>({});
  const [file, setFile] = useState<ArtifactItem['ref']>();
  const [preview, setPreview] = useState<{ item: ArtifactItem; visible: boolean }>();
  const counts = useMemo(() => {
    const totals = { all: items.length, code: 0, data: 0, link: 0, image: 0, file: 0 };
    for (const item of items) totals[item.kind]++;
    return totals;
  }, [items]);
  const active = counts[kind] ? kind : 'all';
  const groups = useMemo(() => groupByKind(filterArtifacts(items, query, active)), [items, query, active]);
  const sections = groups.map(group => ({ key: group.kind, label: group.label, count: group.items.length,
    data: collapsed[group.kind] ? [] : group.items }));
  const listProps = useAgentListProps(result, !!items.length && <>
    <ListSearch placeholder="成果物を検索" value={query} onChangeText={text => { setQuery(text); setCollapsed({}); }} />
    <KindFilters counts={counts} value={active} onChange={value => { setKind(value); setCollapsed({}); }} />
  </>);

  const open = (item: ArtifactItem) => {
    Keyboard.dismiss();
    const ref = artifactFileRef(item);
    if (ref) {
      if (currentAccount().demo) return toast.show('デモではファイルを開いたり保存したりできません');
      return setFile(ref);
    }
    if (item.code != null) return setPreview({ item, visible: true });
    if (currentAccount().demo) return toast.show('デモでは外部リンクを開けません');
    const url = safeExternalUrl(item.url, origin);
    if (!url) return toast.show('安全のため、このリンクは開けません');
    void Linking.openURL(url).catch(() => toast.show('リンクを開けませんでした'));
  };

  return <>
    <SectionList {...listProps} sections={sections} keyExtractor={item => item.id} stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => <KindHeading label={section.label} count={section.count} expanded={!collapsed[section.key]}
        onPress={() => { Keyboard.dismiss(); setCollapsed(prev => ({ ...prev, [section.key]: !prev[section.key] })); }} />}
      renderItem={({ item }) => <ArtifactRow item={item} onOpen={() => open(item)} onJump={() => onJump(item)} />}
      ItemSeparatorComponent={() => <Separator left={36} />}
      ListEmptyComponent={items.length ? <NoMatches reset={() => { setQuery(''); setKind('all'); setCollapsed({}); }} />
        : failedSessions.length ? <EmptyState icon="circle-alert" title="成果物を確認できませんでした" style={emptyStyle}>
          <TextButton label="再試行" icon="refresh-cw" onPress={refresh} style={{ height: 'auto', minHeight: 48 }} />
        </EmptyState> : <EmptyState icon="folder" title="最近の会話に成果物はありません" style={emptyStyle}
          body="Agent が会話で作成したコードやファイル、共有したリンクなどがここに表示されます。" />}
      ListFooterComponent={truncated || failedSessions.length ? <View style={{ gap: 4, marginTop: 12 }}>
        {truncated && <Note>最近の会話（最大 20 件）に含まれる成果物の一部を表示しています。</Note>}
        {!!failedSessions.length && <Note>{`${failedSessions.length} 件の会話を読み込めませんでした。`}</Note>}
      </View> : undefined} />
    {file && <ArtifactSheet item={file} onClose={() => setFile(undefined)} />}
    {preview && <CodeSheet key={preview.item.id} item={preview.item} visible={preview.visible}
      onClose={() => setPreview({ ...preview, visible: false })} onJump={() => onJump(preview.item)} />}
    {toast.node}
  </>;
}

export function AgentArtifactsScreen({ navigation, route }: RootScreenProps<'AgentArtifacts'>) {
  const result = useAgentArtifacts(route.params.profile);
  const jump = (item: ArtifactItem) => {
    Keyboard.dismiss();
    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotChat', params: chatJumpParams(item) }));
  };
  return <AgentListScreen title="成果物" onBack={() => navigation.goBack()} result={result} unavailableMessage={ARTIFACTS_UNAVAILABLE_MESSAGE}>
    <ArtifactList result={result} onJump={jump} />
  </AgentListScreen>;
}
