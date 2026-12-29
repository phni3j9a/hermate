// + から開く追加シート: カタログ lookup または識別子入力 → inspect（対象名・全 SHA・警告/危険・権限）→
// 明示確認後のみ install。force は送らず、source_moved は再 inspect して再確認をやり直す。exists は上書きしない。
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  BottomSheet, ConfirmDialog, FieldNote, SegmentedControl, TextField,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  inspectPlugin, installPlugin, lookupCatalogPlugin, pluginFailureOf, type PluginFailure, type PluginInstallRequest,
  type PluginSource,
} from '../../hermes/plugins/plugins-api';
import type { PluginsManageResult } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { MainButton, Notice, Note } from '../connectors/parts';
import { FailureNotice, InspectionPanel } from './PluginPanels';
import {
  catalogLookupProblem, describePluginInspection, installRequestFromInspection, installUncertainNote,
  pluginInstallProblem, validatePluginSourceInput, type AddMode, type PluginInspectionView,
} from './plugins-logic';

type Busy = 'lookup' | 'inspect' | 'install' | null;

interface ReviewState {
  source: PluginSource;
  inspection: PluginInspectionView;
  label: string;
}

export interface PluginAddSheetProps {
  visible: boolean;
  profile: string;
  writable: boolean;
  writeBlockedText: string | null;
  onClose: () => void;
  onInstalled: (result: PluginsManageResult, displayName: string) => void;
  /** Any install failure may have placed the plugin before failing; reload the list to show the truth. */
  onReloadAfterUncertain: () => void;
}

export function PluginAddSheet({
  visible, profile, writable, writeBlockedText, onClose, onInstalled, onReloadAfterUncertain,
}: PluginAddSheetProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const [mode, setMode] = useState<AddMode>('catalog');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<PluginFailure | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const busyRef = useRef<Busy>(null);
  const tokenRef = useRef(0);

  useEffect(() => {
    tokenRef.current++;
    busyRef.current = null;
    setConfirmOpen(false);
    if (!visible) return;
    setMode('catalog');
    setValue('');
    setBusy(null);
    setFieldError(null);
    setFailure(null);
    setReview(null);
    setReviewNotice(null);
  }, [visible, profile]);

  const close = () => {
    if (busyRef.current || confirmOpen) return;
    onClose();
  };

  const toReview = (source: PluginSource, inspection: PluginInspectionView): ReviewState => ({
    source,
    inspection,
    label: source.kind === 'catalog' ? `カタログ: ${source.catalogName}` : `識別子: ${source.identifier}`,
  });

  const verify = async () => {
    if (busyRef.current || !writable) return;
    const checked = validatePluginSourceInput(mode, value);
    if (!checked.source) {
      setFieldError(checked.error);
      setFailure(null);
      return;
    }
    setFieldError(null);
    setFailure(null);
    setReview(null);
    setReviewNotice(null);
    const token = ++tokenRef.current;
    const epoch = currentAccount().epoch;
    const alive = () => token === tokenRef.current && epoch === currentAccount().epoch;
    busyRef.current = mode === 'catalog' ? 'lookup' : 'inspect';
    setBusy(busyRef.current);
    try {
      let source = checked.source;
      if (source.kind === 'catalog') {
        const lookup = await lookupCatalogPlugin(client, profile, source.catalogName);
        if (!alive()) return;
        if (lookup.status !== 'found' || !lookup.entry?.name?.trim()) {
          setFieldError(catalogLookupProblem(lookup.status === 'found' ? 'unknown' : lookup.status).message);
          return;
        }
        source = { kind: 'catalog', catalogName: lookup.entry.name.trim() };
      }
      busyRef.current = 'inspect';
      setBusy('inspect');
      const result = await inspectPlugin(client, profile, source);
      if (!alive()) return;
      const inspection = describePluginInspection(result, source.kind === 'catalog'
        ? { catalogName: source.catalogName } : { identifier: source.identifier });
      if (!inspection.ok) {
        setFailure({
          kind: 'refused', message: inspection.error ?? '内容を確認できませんでした。', detail: null, code: null, reason: null,
        });
        return;
      }
      setReview(toReview(source, inspection));
    } catch (error) {
      if (!alive()) return;
      setFailure(pluginFailureOf(error, '配布元を確認できませんでした。'));
      setReview(null);
    } finally {
      if (alive()) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  /** Re-inspects the same source after `source_moved`; the old reviewed SHA is never resent. */
  const reinspect = async (source: PluginSource, token: number, epoch: number) => {
    const alive = () => token === tokenRef.current && epoch === currentAccount().epoch;
    busyRef.current = 'inspect';
    setBusy('inspect');
    setFailure(null);
    setReviewNotice(null);
    try {
      const result = await inspectPlugin(client, profile, source);
      if (!alive()) return;
      const inspection = describePluginInspection(result, source.kind === 'catalog'
        ? { catalogName: source.catalogName } : { identifier: source.identifier });
      if (!inspection.ok) {
        setReview(null);
        setFailure({
          kind: 'refused', message: inspection.error ?? '最新の内容を確認できませんでした。', detail: null, code: null, reason: null,
        });
        return;
      }
      setReview(toReview(source, inspection));
      setReviewNotice('配布元で新しい版が公開されました。新しい内容を確認してから追加してください。');
    } catch (error) {
      if (!alive()) return;
      setReview(null);
      setFailure(pluginFailureOf(error, '最新の内容を確認できませんでした。'));
    }
  };

  const performInstall = async () => {
    setConfirmOpen(false);
    if (!review || !writable || busyRef.current) return;
    if (pluginInstallProblem(review.inspection)) return;
    let request: PluginInstallRequest;
    try {
      request = installRequestFromInspection(review.inspection, review.source);
    } catch (error) {
      setFailure(pluginFailureOf(error, '追加できませんでした。'));
      return;
    }
    const token = tokenRef.current;
    const epoch = currentAccount().epoch;
    const alive = () => token === tokenRef.current && epoch === currentAccount().epoch;
    busyRef.current = 'install';
    setBusy('install');
    setFailure(null);
    setReviewNotice(null);
    try {
      const result = await installPlugin(client, profile, request);
      if (!alive()) return;
      if (result.ok === true) {
        const displayName = result.plugin_name?.trim() || review.inspection.targetName
          || (review.source.kind === 'catalog' ? review.source.catalogName : review.source.identifier);
        onInstalled(result, displayName);
        return;
      }
      throw new Error(result.error || 'インストールできませんでした。');
    } catch (error) {
      if (!alive()) return;
      const nextFailure = pluginFailureOf(error, 'インストールできませんでした。');
      // A 5026 refusal may mean the plugin was placed but activation failed.
      onReloadAfterUncertain();
      if (nextFailure.kind === 'source_moved') {
        await reinspect(review.source, token, epoch);
        return;
      }
      setFailure(nextFailure);
    } finally {
      if (alive()) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  const installNote = failure ? installUncertainNote(failure) : null;
  const problem = review ? pluginInstallProblem(review.inspection) : null;
  const verifyBusy = busy === 'lookup' || busy === 'inspect';
  const installing = busy === 'install';
  const canInstall = !!review && writable && !busy && !problem && !failure;
  const inputNote = mode === 'catalog'
    ? 'カタログに登録された名前を確認します。'
    : 'Git リポジトリの URL または識別子を指定します。';

  const reviewBody = review ? (
    <>
      <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{review.label}</Text>
      <InspectionPanel inspection={review.inspection} />
      {reviewNotice ? <Notice tone="info" text={reviewNotice} style={{ marginTop: 10 }} /> : null}
      {problem ? <Notice tone="warn" text={problem} style={{ marginTop: 10 }} /> : null}
      {failure ? <FailureNotice failure={failure} style={{ marginTop: 10 }} /> : null}
      {installNote ? <Note style={{ marginTop: 6 }}>{installNote}</Note> : null}
      <Note style={{ marginTop: 10 }}>
        プラグインはサーバー上でコードを実行します。信頼できる配布元だけを追加してください。
      </Note>
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <MainButton label="入力に戻る" tone="secondary" height={50} disabled={!!busy}
          onPress={() => {
            if (busyRef.current) return;
            setReview(null);
            setReviewNotice(null);
            setFailure(null);
            setConfirmOpen(false);
          }} style={{ flex: 1 }} />
        <MainButton label={installing ? '追加しています' : '追加する'} busy={installing} icon="plus" height={50}
          disabled={!canInstall} onPress={() => setConfirmOpen(true)} style={{ flex: 1.4 }} />
      </View>
    </>
  ) : null;

  return (
    <>
      <BottomSheet visible={visible} onClose={close} title="プラグインを追加" avoidKeyboard>
        {review ? (
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingTop: 10, paddingBottom: 4 }}>
            {reviewBody}
          </ScrollView>
        ) : (
          <View style={{ paddingTop: 8, paddingBottom: 4 }}>
            {writeBlockedText ? <Notice tone="info" text={writeBlockedText} style={{ marginBottom: 10 }} /> : null}
            <SegmentedControl<AddMode> label="追加方法" track="seg" stretch
              options={[{ value: 'catalog', label: 'カタログ名' }, { value: 'identifier', label: '識別子' }]}
              value={mode} onChange={(next) => {
                if (busy) return;
                setMode(next);
                setValue('');
                setFieldError(null);
                setFailure(null);
              }} />
            <View style={{ marginTop: 12 }}>
              <TextField
                label={mode === 'catalog' ? 'カタログ名' : '識別子（リポジトリ URL・名前）'}
                value={value} onChangeText={(text) => { setValue(text); if (fieldError) setFieldError(null); }}
                placeholder={mode === 'catalog' ? '例: moon-notes' : '例: https://example.invalid/toolbox'}
                autoCapitalize="none" autoCorrect={false} autoComplete="off"
                editable={!busy && writable} error={!!fieldError}
              >
                {fieldError ? <FieldNote alert>{fieldError}</FieldNote> : <FieldNote>{inputNote}</FieldNote>}
              </TextField>
            </View>
            <Note style={{ marginTop: 10 }}>
              追加の前に、配布元の内容と要求される権限を確認します。既存のプラグインは上書きしません。
            </Note>
            {failure ? <FailureNotice failure={failure} style={{ marginTop: 10 }} /> : null}
            <MainButton label={verifyBusy ? (busy === 'lookup' ? 'カタログを確認中' : '内容を確認中') : '内容を確認'}
              icon="search" busy={verifyBusy} height={50}
              disabled={!writable || !!busy || !value.trim()} onPress={() => { void verify(); }} style={{ marginTop: 14 }} />
          </View>
        )}
      </BottomSheet>

      <ConfirmDialog
        visible={confirmOpen && !!review}
        title={review ? `「${review.inspection.targetName}」を追加しますか？` : ''}
        body={review ? [
          `対象名: ${review.inspection.targetName}`,
          `SHA: ${review.inspection.sha ?? '—'}`,
          review.inspection.insecure ? '危険: 安全でない接続方式が含まれています。' : null,
          review.inspection.warnings.length ? `警告: ${review.inspection.warnings.length} 件` : null,
          review.inspection.capabilities?.length
            ? `要求される権限: ${review.inspection.capabilities.map((capability) => capability.id).join('、')}`
            : '申告された権限はありません。',
          '表示された権限に同意して追加し、有効にします。確認した版が変わった場合は追加されません。',
        ].filter(Boolean).join('\n') : ''}
        confirmLabel="追加" confirmIcon="plus"
        onCancel={() => { if (!installing) setConfirmOpen(false); }}
        onConfirm={() => { void performInstall(); }}
      />
    </>
  );
}
