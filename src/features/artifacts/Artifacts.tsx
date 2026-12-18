import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BottomSheet, SecondaryButton, Spinner, Tap } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { ArtifactError, fetchGatewayFile, fetchGroupAttachment } from '../../hermes/artifacts/download';
import { parseMediaRefs, rasterMime, saveOnly, type ArtifactRef } from '../../hermes/artifacts/refs';
import { fontStyle, useTheme } from '../../theme';
import { describe, type Attachment } from '../chat/logic/attachments';
import { FilePill, ImagePreview } from '../chat/thread/Attachments';
import { Markdown } from '../chat/thread/Markdown';
import { onAccountChange } from '../../storage/account-data';
import { cacheDownload, openExternal, removeTemp, saveLocal, sha256, sweepCache, type LocalFile } from './files';

export function AssistantText({ text, complete, profile, sessionId }: {
  text: string; complete: boolean; profile: string; sessionId: string | null;
}) {
  const parsed = parseMediaRefs(text, { complete });
  if (!parsed.refs.length) return <Markdown text={text} />;
  return <View style={{ gap: 8 }}>
    {!!parsed.text.trim() && <Markdown text={parsed.text} />}
    <ArtifactChips items={parsed.refs.map(r => ({ ...r, profile, sessionId: sessionId ?? '' }))} />
  </View>;
}

const OpenArtifact = React.createContext<((item: ArtifactRef) => void) | null>(null);

// The selected file outlives virtualized rows and live turns replaced by transcript rows.
export function ArtifactHost({ children }: React.PropsWithChildren) {
  const [selected, setSelected] = useState<ArtifactRef | null>(null);
  return <OpenArtifact.Provider value={setSelected}>
    {children}
    {selected && <ArtifactSheet item={selected} onClose={() => setSelected(null)} />}
  </OpenArtifact.Provider>;
}

export function ArtifactChips({ items }: { items: ArtifactRef[] }) {
  const { theme } = useTheme();
  const { devAttach } = useAuthState();
  const open = React.useContext(OpenArtifact);
  if (!open) throw Error('ArtifactChips requires ArtifactHost');
  const first = items[0];
  const notice = first?.kind !== 'gateway-file' ? '' : devAttach ? new ArtifactError('no-http').message
    : !first.profile || !first.sessionId ? 'セッションを確認できないためファイルを取得できません' : '';
  return <View style={{ gap: 6 }}>
    {items.map(item => {
      const pill: Pick<Attachment, 'name' | 'kind' | 'size'> = { name: item.name,
        kind: item.mime.startsWith('image/') ? 'image' : 'file', size: 'size' in item ? item.size : null };
      return <Tap key={item.kind === 'gateway-file' ? item.path : item.attachmentId}
        accessibilityLabel={`${item.name}、${describe(pill)}、${notice || 'ファイル操作を表示'}`}
        disabled={!!notice} accessibilityState={{ disabled: !!notice }} onPress={() => open(item)}
        style={{ alignSelf: 'flex-start', opacity: notice ? 0.6 : 1 }}>
        <FilePill item={pill} />
      </Tap>;
    })}
    {!!notice && <Text style={{ ...fontStyle(), color: theme.fg2, fontSize: 13 }}>{notice}</Text>}
  </View>;
}

type Action = '開く' | '保存' | '他のアプリで開く';
export function ArtifactSheet({ item, onClose }: { item: ArtifactRef; onClose: () => void }) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const active = useRef<AbortController | null>(null);
  const local = useRef<LocalFile | null>(null);
  const [image, setImage] = useState<LocalFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; action?: Action } | null>(null);
  useEffect(() => {
    // Also clear leftovers from a previous process if the sheet is opened but no action is chosen.
    try { sweepCache(); } catch { /* retry on download, where errors are shown */ }
    const off = onAccountChange(() => active.current?.abort());
    return () => {
      off();
      active.current?.abort();
      if (local.current) removeTemp(local.current.dir);
    };
  }, []);
  function close() {
    active.current?.abort();
    onClose();
  }

  async function run(action: Action) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setError(null);
    setBusy(true);
    try {
      if (!local.current) {
        const dir = sweepCache();
        const data = item.kind === 'gateway-file' ? await fetchGatewayFile(client, item, { signal })
          : await fetchGroupAttachment(client, item, { sha256, signal });
        if (signal.aborted) return;
        const cached = await cacheDownload(dir, data);
        if (signal.aborted) { removeTemp(cached.dir); return; }
        local.current = cached;
      }
      const file = local.current;
      if (action === '保存') {
        await saveLocal(file, signal);
        if (!signal.aborted) close();
      } else if (file.saveOnly || saveOnly(item)) {
        setError({ message: 'このファイルは保存のみ可能です' });
      } else if (action === '開く' && rasterMime(file.name) === file.mime) {
        setImage(file);
      } else {
        await openExternal(file, signal);
      }
    } catch (err) {
      if (signal.aborted || /cancel/i.test(String(err))) return;
      const message = err instanceof ArtifactError ? err.message : !local.current ? '一時ファイルを作成できませんでした'
        : action === '保存' ? 'ファイルを保存できませんでした' : '開けるアプリがありません。「保存」をお試しください';
      setError({ message, action });
    } finally {
      if (!signal.aborted) { active.current = null; setBusy(false); }
    }
  }
  const actions: Action[] = saveOnly(item) || local.current?.saveOnly ? ['保存']
    : ['開く', '保存', '他のアプリで開く'];
  return <BottomSheet visible title="ファイル" onClose={close}>
    <View style={{ gap: 10, paddingTop: 8 }}>
      <Text numberOfLines={2} style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{local.current?.name ?? item.name}</Text>
      {busy ? <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Spinner size={18} />
          <Text accessibilityLiveRegion="polite" style={{ ...fontStyle(), color: theme.fg2 }}>ダウンロード中…</Text>
        </View>
        <SecondaryButton style={{ flex: 0 }} label="キャンセル" onPress={close} />
      </> : <>
        {error && <Text accessibilityRole="alert" style={{ ...fontStyle(), color: theme.red }}>{error.message}</Text>}
        {error?.action && <SecondaryButton style={{ flex: 0 }} label="再試行" onPress={() => void run(error.action!)} />}
        {actions.map(action => <SecondaryButton style={{ flex: 0 }} key={action} label={action} onPress={() => void run(action)} />)}
      </>}
    </View>
    <ImagePreview image={image} onClose={() => setImage(null)} />
  </BottomSheet>;
}
