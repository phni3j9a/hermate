// The memory entry screen (#199): binds one MEMORY.md / USER.md entry to the shared DocumentScreen.
// The entry id embeds a content hash, so after a save the refreshed graph yields the new id and
// subsequent loads/saves on this screen use it.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { loadMemoryGraph, loadMemoryDocument, saveMemoryDocument } from '../../hermes/bots/memory-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { DocumentScreen } from '../documents/DocumentScreen';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryEditFooter,
  memoryFileTotalCharsWithDraft, parseMemoryNodeId, resolveMemoryNodeIdAfterSave,
  type MemoryGraph, type MemoryLimits, type MemorySource,
} from './memory-logic';

const EMPTY = { title: 'まだ内容がありません' };

export function MemoryEntryScreen({ navigation, route }: RootScreenProps<'MemoryEntry'>) {
  const { profile } = route.params;
  const initialId = useRef(route.params.id).current;
  const parsed = parseMemoryNodeId(initialId);
  const source: MemorySource = route.params.source ?? parsed?.source ?? 'memory';
  const index = parsed?.index ?? null;
  const entryKey = index !== null ? `${source}:${index}` : null;
  const fileName = MEMORY_FILE_NAMES[source];

  const { theme } = useTheme();
  const client = useHermesClient();
  const idRef = useRef(initialId);
  const [graph, setGraph] = useState<MemoryGraph | null>(null);
  const [limits, setLimits] = useState<MemoryLimits>(DEFAULT_MEMORY_LIMITS);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const limitsRef = useRef(limits);
  limitsRef.current = limits;
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let live = true;
    loadMemoryGraph(client, profile).then((res) => {
      if (!live || 'unsupported' in res) return;
      setGraph(res.graph);
      setLimits(res.limits);
    }, () => {});
    return () => { live = false; };
  }, [client, profile]);

  const load = useCallback(() => loadMemoryDocument(client, profile, idRef.current), [client, profile]);

  const save = useCallback(async (text: string) => {
    const saved = await saveMemoryDocument(client, profile, idRef.current, text, {
      source, limits: limitsRef.current,
    });
    let refreshed: MemoryGraph | null = graphRef.current;
    try {
      const loaded = await loadMemoryGraph(client, profile);
      if (!('unsupported' in loaded)) {
        refreshed = loaded.graph;
        if (alive.current) {
          setGraph(loaded.graph);
          setLimits(loaded.limits);
        }
      }
    } catch {
      // keep the last graph; the id below resolves only when the refreshed card can be verified
    }
    const resolved = resolveMemoryNodeIdAfterSave({
      responseId: saved.id, graph: refreshed, source, index, savedContent: saved.text,
    });
    if (resolved && resolved !== idRef.current) {
      idRef.current = resolved;
      navigation.setParams({ id: resolved });
    }
    return { exists: saved.exists, text: saved.text };
  }, [client, profile, source, index, navigation]);

  const subtitle = useMemo(() => {
    if (!graph) return undefined;
    const entry = buildMemoryEntries(graph).find((item) =>
      item.source === source && (item.globalIndex === index || item.nodeId === idRef.current));
    return entry?.displayTitle;
  }, [graph, source, index]);

  const renderEditFooter = useCallback((draft: string) => {
    const total = graph && entryKey ? memoryFileTotalCharsWithDraft(graph, source, entryKey, draft) : null;
    const limit = limits[source];
    const over = total !== null && total > limit;
    const text = formatMemoryEditFooter(total, limit);
    const color = over ? theme.warnfg : theme.fg2;
    const baseStyle = {
      fontSize: 13, lineHeight: 20, ...fontStyle('400'), ...TABULAR_NUMS,
      color, textAlign: 'right' as const, maxWidth: '100%' as const,
    };
    // When the line is too narrow the overrun wraps first, keeping the count on its own line.
    const splitAt = over ? text.indexOf('（') : -1;
    return (
      <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {splitAt > 0 ? (
          <>
            <Text style={baseStyle}>{text.slice(0, splitAt)}</Text>
            <Text style={baseStyle}>{text.slice(splitAt)}</Text>
          </>
        ) : (
          <Text style={baseStyle}>{text}</Text>
        )}
      </View>
    );
  }, [graph, entryKey, source, limits, theme.warnfg, theme.fg2]);

  return (
    <DocumentScreen
      key={`${profile}\0${initialId}`}
      title={fileName}
      subtitle={subtitle}
      onBack={() => navigation.goBack()}
      load={load}
      save={save}
      empty={EMPTY}
      placeholder="メモリーの内容を入力"
      renderEditFooter={renderEditFooter}
    />
  );
}
