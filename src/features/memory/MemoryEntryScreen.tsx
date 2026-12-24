// The memory entry screen (#199): binds one MEMORY.md / USER.md entry to the shared DocumentScreen.
// The entry id embeds a content hash, so after a save the refreshed graph yields the new id and
// subsequent loads/saves on this screen use it. If that resolution fails the entry stays
// unresolved: the next save/load retries reconciliation and never writes with the stale id.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  loadMemoryGraph, loadMemoryDocument, resolveMemorySaveOrThrow, saveMemoryDocument,
  type MemorySaveReconciliation,
} from '../../hermes/bots/memory-api';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { agentFaceColor } from '../bots/avatar-draft';
import { useBot } from '../bots/use-bot';
import { DocumentScreen } from '../documents/DocumentScreen';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_FILE_NAMES, buildMemoryEntries, formatMemoryEditFooter,
  memoryFileTotalCharsWithDraft, parseMemoryNodeId,
  type MemoryGraph, type MemoryLimits, type MemorySource,
} from './memory-logic';

const EMPTY = {
  title: 'まだ内容がありません',
  body: 'この項目を編集して\n内容を書き直せます。',
};

export function MemoryEntryScreen({ navigation, route }: RootScreenProps<'MemoryEntry'>) {
  const { profile } = route.params;
  const initialId = useRef(route.params.id).current;
  const parsed = parseMemoryNodeId(initialId);
  const source: MemorySource = route.params.source ?? parsed?.source ?? 'memory';
  const initialEntryKey = parsed ? `${source}:${parsed.index}` : null;
  const fileName = MEMORY_FILE_NAMES[source];

  const { theme } = useTheme();
  const client = useHermesClient();
  const bot = useBot(profile);
  const surface = agentSurface(agentFaceColor(bot.meta.color, bot.face), theme);
  const idRef = useRef(initialId);
  const [id, setId] = useState(initialId);
  const [entryKey, setEntryKey] = useState<string | null>(initialEntryKey);
  const [graph, setGraph] = useState<MemoryGraph | null>(null);
  const [limits, setLimits] = useState<MemoryLimits>(DEFAULT_MEMORY_LIMITS);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const limitsRef = useRef(limits);
  limitsRef.current = limits;
  const alive = useRef(true);
  /** Last successful PUT whose new id has not been confirmed yet. */
  const pendingSaveRef = useRef<{ content: string; responseId: string | null } | null>(null);
  const unresolvedRef = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let live = true;
    loadMemoryGraph(client, profile).then((res) => {
      if (!live || 'unsupported' in res) return;
      graphRef.current = res.graph;
      limitsRef.current = res.limits;
      setGraph(res.graph);
      setLimits(res.limits);
    }, () => {});
    return () => { live = false; };
  }, [client, profile]);

  const applyReconciled = useCallback((res: MemorySaveReconciliation) => {
    const previousId = idRef.current;
    idRef.current = res.id;
    pendingSaveRef.current = null;
    unresolvedRef.current = false;
    const nextKey = res.entry ? `${res.entry.source}:${res.entry.globalIndex}` : null;
    if (!alive.current) return;
    setId(res.id);
    setEntryKey(nextKey);
    if (res.graph) {
      graphRef.current = res.graph;
      setGraph(res.graph);
    }
    if (res.limits) {
      limitsRef.current = res.limits;
      setLimits(res.limits);
    }
    if (res.id !== previousId) navigation.setParams({ id: res.id });
  }, [navigation]);

  /** Retry refetch + id resolution for a successful PUT whose entry is still unresolved. */
  const reconcile = useCallback(async () => {
    const pending = pendingSaveRef.current;
    if (!pending) {
      unresolvedRef.current = false;
      return;
    }
    const resolved = await resolveMemorySaveOrThrow(client, profile, {
      responseId: pending.responseId, source, savedContent: pending.content,
    });
    applyReconciled(resolved);
  }, [client, profile, source, applyReconciled]);

  const load = useCallback(async () => {
    if (unresolvedRef.current || pendingSaveRef.current) await reconcile();
    return loadMemoryDocument(client, profile, idRef.current);
  }, [client, profile, reconcile]);

  const save = useCallback(async (text: string) => {
    if (unresolvedRef.current || pendingSaveRef.current) await reconcile();
    const saved = await saveMemoryDocument(client, profile, idRef.current, text, {
      source, limits: limitsRef.current,
    });
    pendingSaveRef.current = { content: saved.text, responseId: saved.id };
    unresolvedRef.current = true;
    try {
      await reconcile();
    } catch {
      // The PUT succeeded; keep the unresolved state so the next save/load retries and no
      // request ever goes out with the stale id. This save itself still succeeded.
    }
    return { exists: saved.exists, text: saved.text };
  }, [client, profile, source, reconcile]);

  const subtitle = useMemo(() => {
    if (!graph) return undefined;
    const entries = buildMemoryEntries(graph);
    const byId = entries.find((item) => item.source === source && item.nodeId === id);
    if (byId) return byId.displayTitle;
    if (!entryKey) return undefined;
    return entries.find((item) => item.key === entryKey)?.displayTitle;
  }, [graph, source, id, entryKey]);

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
      paper
      surface={surface}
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
