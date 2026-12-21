// Task detail attachments: list (filename, size, content type, uploader/time),
// add (image via expo-image-picker or file via expo-document-picker, following
// the chat composer's picker/byte-read path), in-app preview for images
// (ImagePreview with a data URI) and text-like files (text viewer sheet), and
// save/open for everything else through `cacheDownload` + `saveLocal` /
// `openExternal` (with a friendly message in demo mode). Delete asks first.
// Add/delete UI is hidden while read-only; viewing stays available.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, Card, ConfirmDialog, PillButton, PressableRow, PrimaryButton, SecondaryButton,
  Separator, Spinner, Tap,
} from '../../components';
import type { Download } from '../../hermes/artifacts/download';
import { KANBAN_ATTACHMENT_MAX_BYTES, KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE, type KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanAttachment, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import {
  cacheDownload, openExternal, removeTemp, saveLocal, sweepCache, type LocalFile,
} from '../artifacts/files';
import { ImagePreview } from '../chat/thread/Attachments';
import { deviceIO, discard, pickAttachments } from '../chat/thread/pickers';
import { Note, Notice } from '../connectors/parts';
import {
  attachmentDataUri, attachmentPreviewKind, clipKanbanTextPreview, decodeKanbanText,
  describeAttachmentFailure, describeKanbanFailure, formatAttachmentSize, formatTaskTime,
} from './kanban-logic';
import { SectionTitle, useAgentName } from './parts';

export interface TaskAttachmentsProps {
  task: KanbanTask;
  attachments: KanbanAttachment[];
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

const importMimeFor = (filename: string) => {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  return 'image/jpeg';
};

const metaOf = (a: KanbanAttachment, nameOf: (name?: string | null) => string) => {
  const type = (a.content_type ?? '').split(';', 1)[0]?.trim() ?? '';
  const file = [formatAttachmentSize(a.size), type].filter(Boolean).join(' · ');
  const by = [
    a.uploaded_by ? `追加: ${nameOf(a.uploaded_by)}` : '',
    a.created_at ? formatTaskTime(a.created_at) : '',
  ].filter(Boolean).join(' · ');
  return { file, by, all: [file, by].filter(Boolean).join(' · ') };
};

export function TaskAttachments({
  task, attachments, workflow, readOnly, api, onChanged, onWriteError, onToast,
}: TaskAttachmentsProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useAgentName();
  const canWrite = !readOnly;

  const [menuOpen, setMenuOpen] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteAsk, setDeleteAsk] = useState<KanbanAttachment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [fileSheet, setFileSheet] = useState<KanbanAttachment | null>(null);
  const [fileBusy, setFileBusy] = useState<'open' | 'save' | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [textView, setTextView] = useState<{
    att: KanbanAttachment; data: Download; text: string; truncated: boolean;
  } | null>(null);
  const [textSaving, setTextSaving] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{ uri: string; name: string; mime: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const localFilesRef = useRef<LocalFile[]>([]);
  const taskId = task.id;

  const cleanupLocal = () => {
    for (const file of localFilesRef.current) removeTemp(file.dir);
    localFilesRef.current = [];
  };

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    cleanupLocal();
    setMenuOpen(false);
    setUploading(null);
    setOpeningId(null);
    setError(null);
    setDeleteAsk(null);
    setDeleting(false);
    setFileSheet(null);
    setFileBusy(null);
    setFileError(null);
    setTextView(null);
    setTextSaving(false);
    setTextError(null);
    setImagePreview(null);
  }, [taskId]);

  useEffect(() => () => {
    abortRef.current?.abort();
    localFilesRef.current.forEach((file) => removeTemp(file.dir));
    localFilesRef.current = [];
  }, []);

  useEffect(() => {
    if (!canWrite) {
      setMenuOpen(false);
      setDeleteAsk(null);
    }
  }, [canWrite]);

  const chooseSource = async (source: 'image' | 'file') => {
    if (!canWrite || uploading) return;
    setMenuOpen(false);
    setError(null);
    let picked;
    try {
      picked = await pickAttachments(source === 'image' ? 'library' : 'file', 1);
    } catch (e) {
      setError(describeAttachmentFailure(e, 'upload'));
      return;
    }
    const item = picked[0];
    if (!item) return;
    if (item.size != null && item.size > KANBAN_ATTACHMENT_MAX_BYTES) {
      discard(item.uri);
      setError(KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE);
      return;
    }
    setUploading(item.name);
    try {
      const bytes = await deviceIO.bytes(item.uri);
      await api.uploadAttachment(task.id, { filename: item.name, contentType: item.mime, bytes });
      onToast('添付しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setError(describeAttachmentFailure(e, 'upload'));
    } finally {
      discard(item.uri);
      setUploading(null);
    }
  };

  const openAttachment = async (att: KanbanAttachment) => {
    if (openingId !== null) return;
    const kind = attachmentPreviewKind(att.filename, att.content_type);
    if (kind === 'download') {
      setFileError(null);
      setFileBusy(null);
      setFileSheet(att);
      return;
    }
    setError(null);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setOpeningId(att.id);
    try {
      const data = await api.downloadAttachment(att, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (kind === 'image') {
        const declared = (att.content_type ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
        const fetched = data.mime.split(';', 1)[0]?.trim().toLowerCase() ?? '';
        const mime = /^image\//.test(fetched) ? fetched
          : /^image\//.test(declared) ? declared : importMimeFor(att.filename);
        setImagePreview({
          uri: attachmentDataUri(data.bytes, mime),
          name: att.filename || data.name,
          mime,
        });
      } else {
        const clipped = clipKanbanTextPreview(decodeKanbanText(data.bytes));
        setTextError(null);
        setTextView({ att, data, text: clipped.text, truncated: clipped.truncated });
      }
    } catch (e) {
      if (controller.signal.aborted || /cancel/i.test(String((e as Error)?.message ?? e))) return;
      setError(describeAttachmentFailure(e, 'open'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setOpeningId(null);
    }
  };

  const runFileAction = async (action: 'open' | 'save') => {
    if (!fileSheet || fileBusy) return;
    const att = fileSheet;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setFileBusy(action);
    setFileError(null);
    try {
      const data = await api.downloadAttachment(att, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const dir = sweepCache();
      const local = await cacheDownload(dir, data);
      localFilesRef.current.push(local);
      if (controller.signal.aborted) { removeTemp(local.dir); return; }
      if (action === 'save') {
        await saveLocal(local, controller.signal);
        if (controller.signal.aborted) return;
        onToast('保存しました');
        setFileSheet(null);
      } else {
        if (local.saveOnly) {
          setFileError('このファイルは保存のみ可能です');
          return;
        }
        await openExternal(local, controller.signal);
        if (controller.signal.aborted) return;
        setFileSheet(null);
      }
    } catch (e) {
      if (controller.signal.aborted || /cancel/i.test(String((e as Error)?.message ?? e))) return;
      setFileError(describeAttachmentFailure(e, action));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setFileBusy(null);
    }
  };

  const saveText = async () => {
    if (!textView || textSaving) return;
    const { data } = textView;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setTextSaving(true);
    setTextError(null);
    try {
      const dir = sweepCache();
      const local = await cacheDownload(dir, data);
      localFilesRef.current.push(local);
      if (controller.signal.aborted) { removeTemp(local.dir); return; }
      await saveLocal(local, controller.signal);
      if (controller.signal.aborted) return;
      onToast('保存しました');
      setTextView(null);
    } catch (e) {
      if (controller.signal.aborted || /cancel/i.test(String((e as Error)?.message ?? e))) return;
      setTextError(describeAttachmentFailure(e, 'save'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setTextSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteAsk || deleting) return;
    const att = deleteAsk;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteAttachment(att.id);
      setDeleteAsk(null);
      onToast('削除しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setDeleteAsk(null);
      setError(describeKanbanFailure(e, workflow));
      await onChanged();
    } finally {
      setDeleting(false);
    }
  };

  const fileMeta = fileSheet ? metaOf(fileSheet, nameOf) : { file: '', by: '', all: '' };
  const textMax = Math.max(180, height * 0.52);

  return (
    <View style={{ gap: 8 }}>
      <View style={{ paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <SectionTitle style={{ paddingHorizontal: 0, flex: 1 }}>添付ファイル</SectionTitle>
        {canWrite ? (
          <PillButton label="追加" icon="plus" onCard disabled={uploading !== null}
            accessibilityLabel="添付ファイルを追加"
            onPress={() => { setError(null); setMenuOpen(true); }} />
        ) : null}
      </View>

      {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}

      {uploading ? (
        <View accessible accessibilityLabel={`${uploading}をアップロードしています`}
          style={{ minHeight: 52, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Spinner size={16} />
          <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg }}>
            アップロード中… {uploading}
          </Text>
        </View>
      ) : null}

      {attachments.length ? (
        <Card>
          {attachments.map((att, index) => {
            const kind = attachmentPreviewKind(att.filename, att.content_type);
            const meta = metaOf(att, nameOf);
            const busy = openingId === att.id;
            return (
              <View key={att.id}>
                {index > 0 ? <Separator left={16} /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <PressableRow
                    accessibilityLabel={`${att.filename}を開く、${meta.all}`}
                    disabled={openingId !== null}
                    onPress={() => void openAttachment(att)}
                    style={{ flex: 1, minHeight: 60, paddingLeft: 14, paddingRight: 4, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    {busy ? <Spinner size={18} /> : (
                      <AppIcon name={kind === 'image' ? 'image' : 'paperclip'} size={20} strokeWidth={2} color={theme.fg2} />
                    )}
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 21, color: theme.fg }}>
                        {att.filename}
                      </Text>
                      {meta.file ? (
                        <Text numberOfLines={1} style={{ fontSize: 12, ...fontStyle('400'), lineHeight: 17, color: theme.fg2 }}>
                          {meta.file}
                        </Text>
                      ) : null}
                      {meta.by ? (
                        <Text numberOfLines={1} style={{ fontSize: 12, ...fontStyle('400'), lineHeight: 17, color: theme.fg2 }}>
                          {meta.by}
                        </Text>
                      ) : null}
                    </View>
                  </PressableRow>
                  {canWrite ? (
                    <Tap accessibilityLabel={`${att.filename}を削除`} accessibilityState={{ disabled: deleting || uploading !== null }}
                      disabled={deleting || uploading !== null} onPress={() => setDeleteAsk(att)}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name="trash-2" size={18} strokeWidth={2} color={theme.fg2} />
                    </Tap>
                  ) : null}
                </View>
              </View>
            );
          })}
        </Card>
      ) : (
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
          添付ファイルはありません。
        </Text>
      )}

      <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="添付を追加">
        <View style={{ padding: 4, borderRadius: 18, backgroundColor: theme.fill }}>
          <PressableRow accessibilityLabel="画像を選ぶ" haptic="selection" onPress={() => void chooseSource('image')}
            style={{ minHeight: 60, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppIcon name="image" size={20} strokeWidth={2} color={theme.fg2} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>画像を選ぶ</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>端末の写真から選びます</Text>
            </View>
          </PressableRow>
          <PressableRow accessibilityLabel="ファイルを選ぶ" haptic="selection" onPress={() => void chooseSource('file')}
            style={{ minHeight: 60, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppIcon name="paperclip" size={20} strokeWidth={2} color={theme.fg2} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>ファイルを選ぶ</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>書類やテキストなどを選びます</Text>
            </View>
          </PressableRow>
        </View>
      </BottomSheet>

      <BottomSheet visible={!!fileSheet} title="添付ファイル"
        onClose={() => { if (!fileBusy) { setFileSheet(null); setFileError(null); } }}>
        {fileSheet ? (
          <View style={{ gap: 10, paddingTop: 4 }}>
            <View style={{ padding: 12, borderRadius: 16, backgroundColor: theme.fill2, gap: 2 }}>
              <Text numberOfLines={2} style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>
                {fileSheet.filename}
              </Text>
              {fileMeta.file ? (
                <Text numberOfLines={2} style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>
                  {fileMeta.file}
                </Text>
              ) : null}
              {fileMeta.by ? (
                <Text numberOfLines={2} style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>
                  {fileMeta.by}
                </Text>
              ) : null}
            </View>
            {fileError ? <Notice tone="error" text={fileError} /> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <SecondaryButton label={fileBusy === 'save' ? '保存中…' : '保存'} disabled={fileBusy !== null}
                onPress={() => void runFileAction('save')} style={{ flex: 1 }} />
              <PrimaryButton label={fileBusy === 'open' ? '開いています…' : '開く'} busy={fileBusy === 'open'}
                disabled={fileBusy !== null} onPress={() => void runFileAction('open')} style={{ flex: 1, height: 48 }} />
            </View>
            <Note icon="info">「開く」は端末の対応アプリで表示します。対応アプリがない場合は「保存」をお試しください。</Note>
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={!!textView} title={textView?.att.filename ?? 'テキスト'}
        onClose={() => { if (!textSaving) setTextView(null); }}>
        {textView ? (
          <View style={{ gap: 10, paddingTop: 4 }}>
            <ScrollView style={{ maxHeight: textMax }} showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingVertical: 4 }}>
              <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>
                {textView.text}
              </Text>
            </ScrollView>
            {textView.truncated ? <Note icon="info">長いファイルのため先頭のみ表示しています。</Note> : null}
            {textError ? <Notice tone="error" text={textError} /> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <SecondaryButton label="閉じる" disabled={textSaving} onPress={() => setTextView(null)} style={{ flex: 1 }} />
              <PrimaryButton label={textSaving ? '保存中…' : '保存'} busy={textSaving} disabled={textSaving}
                onPress={() => void saveText()} style={{ flex: 1, height: 48 }} />
            </View>
          </View>
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={!!deleteAsk}
        title="添付ファイルを削除しますか？"
        body={deleteAsk ? `「${deleteAsk.filename}」を削除します。\n元に戻せません。` : ''}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => { if (!deleting) setDeleteAsk(null); }}
        onConfirm={() => void confirmDelete()}
      />

      <ImagePreview image={imagePreview} onClose={() => setImagePreview(null)} />
    </View>
  );
}
