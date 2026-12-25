import React, { useEffect, useRef, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, HeaderCircleButton, SecondaryButton, Spinner, Tap } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { ArtifactError, fetchGatewayFile, fetchGroupAttachment } from '../../hermes/artifacts/download';
import { parseMediaRefs, rasterMime, saveOnly, type ArtifactRef } from '../../hermes/artifacts/refs';
import { fontStyle, useTheme } from '../../theme';
import { describe, type Attachment } from '../chat/logic/attachments';
import { FilePill, ImagePreview } from '../chat/thread/Attachments';
import { Markdown } from '../chat/thread/Markdown';
import { useLockCovered } from '../lock/lock-store';
import { onAccountChange } from '../../storage/account-data';
import { cacheDownload, openExternal, removeTemp, saveLocal, sha256, sweepCache, type LocalFile } from './files';
import { ARTIFACT_PREVIEW_MAX_BYTES, TEXT_PREVIEW_HINT, previewableMime, textPreview } from './preview';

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
function ArtifactSheet({ item, onClose }: { item: ArtifactRef; onClose: () => void }) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const covered = useLockCovered();
  const active = useRef<AbortController | null>(null);
  const local = useRef<LocalFile | null>(null);
  const bytes = useRef<Uint8Array | null>(null);
  const [size, setSize] = useState<number | null>('size' in item ? item.size : null);
  const [image, setImage] = useState<LocalFile | null>(null);
  const [preview, setPreview] = useState<{ name: string; meta: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; action?: Action } | null>(null);
  useEffect(() => {
    // Also clear leftovers from a previous process if the sheet is opened but no action is chosen.
    try { sweepCache(); } catch { /* retry on download, where errors are shown */ }
    const off = onAccountChange(close);
    return () => {
      off();
      active.current?.abort();
      bytes.current = null;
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
        // Keep only bounded text in JS. A single extra byte lets the decoder report an oversized file.
        if (!cached.saveOnly && previewableMime(cached.mime)) {
          bytes.current = data.bytes.slice(0, ARTIFACT_PREVIEW_MAX_BYTES + 1);
        }
        setSize(data.size);
      }
      const file = local.current;
      if (action === '保存') {
        await saveLocal(file, signal);
        if (!signal.aborted) close();
      } else if (file.saveOnly || saveOnly(item)) {
        setError({ message: 'このファイルは保存のみ可能です' });
      } else if (action === '開く' && rasterMime(file.name) === file.mime) {
        setImage(file);
      } else if (action === '開く') {
        const raw = bytes.current;
        if (!raw) { setError({ message: 'ファイルを取得できませんでした' }); return; }
        const result = textPreview(raw, file.mime);
        if (!result.ok) {
          setError({ message: `${result.message}。${TEXT_PREVIEW_HINT}` });
          return;
        }
        const kind = file.mime.startsWith('image/') ? 'image' : 'file';
        setPreview({ name: file.name, meta: describe({ name: file.name, kind, size: raw.byteLength }), text: result.text });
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
  const file = local.current ?? item;
  const viewable = rasterMime(file.name) === file.mime || previewableMime(file.mime);
  const actions: Action[] = saveOnly(item) || local.current?.saveOnly ? ['保存']
    : viewable ? ['開く', '保存', '他のアプリで開く'] : ['保存', '他のアプリで開く'];
  const name = local.current?.name ?? item.name;
  const pill: Pick<Attachment, 'name' | 'kind' | 'size'> = { name,
    kind: item.mime.startsWith('image/') ? 'image' : 'file', size };
  return <>
    <BottomSheet visible title={name} onClose={close}>
      <View style={{ gap: 10, paddingTop: 4 }}>
        <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{describe(pill)}</Text>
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
      {!covered && <ImagePreview image={image} onClose={() => setImage(null)} />}
    </BottomSheet>
    {!covered && preview && <TextPreview preview={preview} onClose={() => setPreview(null)} />}
  </>;
}

function TextPreview({ preview, onClose }: {
  preview: { name: string; meta: string; text: string }; onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  return <Modal visible transparent={false} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <View accessibilityViewIsModal accessibilityLabel="ファイルのプレビュー" style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <HeaderCircleButton icon="arrow-left" label="プレビューを閉じる" onPress={onClose} />
        <View accessible accessibilityRole="header" style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 23, color: theme.fg }}>{preview.name}</Text>
          <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{preview.meta}</Text>
        </View>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: insets.bottom + 28 }}>
        <View style={{ borderRadius: 24, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 14, boxShadow: theme.elevSoft }}>
          <Text selectable accessibilityLabel={`${preview.name} の内容`}
            style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>
            {preview.text || 'このファイルは空です'}
          </Text>
        </View>
      </ScrollView>
    </View>
  </Modal>;
}
