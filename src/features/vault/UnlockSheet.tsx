// The unlock sheet of a password manager (D-Managers' sheet, also opened from D-Connectors' manager row). The master
// password lives only in this component's state: it is cleared when the call settles (either way), on close and on
// unmount, and goes to the server once through unlockSource (which scrubs it from any error). Layout follows
// design/mock PAGES.managers: the brand tile and title, a mono masked field with its explanation, error, キャンセル / 解除.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BrandTile, SecondaryButton, Spinner, Tap } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { describeError } from '../../hermes/vault/secrets';
import { unlockSource, type VaultSourceRow } from '../../hermes/vault/vault-api';
import { fontStyle, useTheme } from '../../theme';
import { Layer, Note, Notice } from '../connectors/parts';
import { useStepUp } from '../lock/use-step-up';
import { KeyboardSheet, SecretField, VaultIcon } from './parts';

export function UnlockSheet({ source, profile, onClose, onDone }: {
  /** The manager to unlock; null closes the sheet. */
  source: VaultSourceRow | null; profile: string; onClose: () => void;
  /** After a successful unlock (the parent closes the sheet and reloads). */
  onDone: () => void;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  // the name stays while the sheet fades out
  const [shown, setShown] = useState(source);
  if (source && source !== shown) setShown(source);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // a run that settles after the sheet was closed (or unmounted) leaves the state alone
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);

  const close = () => {
    run.current++;
    setPassword('');
    setBusy(false);
    setError(null);
    onClose();
  };
  const authorize = useStepUp(profile, source, password);
  const unlock = async () => {
    if (!source || !password || busy) return;
    if (!await authorize('保管庫のロックを解除する')) return;
    const n = ++run.current;
    // the field empties as the request leaves: nothing to reveal while the manager answers
    setPassword('');
    setBusy(true);
    setError(null);
    unlockSource(client, source.name, password, profile).then(
      () => {
        if (n !== run.current) return;
        setPassword(''); // anything typed while it ran must not carry over to the next manager
        setBusy(false);
        onDone();
      },
      (e: unknown) => {
        if (n !== run.current) return;
        setPassword('');
        setBusy(false);
        setError(describeError(e, '解除できませんでした'));
      },
    );
  };

  const name = shown?.displayName ?? '';
  const ready = !!password && !busy;
  const label = busy ? '解除しています…' : '解除';
  const fg = ready ? theme.invfg : theme.fg2;
  return (
    <KeyboardSheet visible={!!source} onClose={close} title={`${name} のロックを解除`}
      icon={shown ? <BrandTile slug={shown.name} name={name} size={32} onCard /> : null}>
      <View style={{ marginTop: 6 }}>
        <SecretField flat mono label="マスターパスワード" placeholder="マスターパスワード" value={password} autoFocus
          onChangeText={(v) => { setPassword(v); if (error) setError(null); }} onSubmitEditing={unlock}>
          <Note icon="lock">{`解除のためにサーバーへ送り、${name} に渡します。\n保存はされず、エージェントにも見えません。`}</Note>
        </SecretField>
        {error ? <Notice tone="error" text={error} style={{ marginTop: 10 }} /> : null}
      </View>
      <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" onPress={close} style={{ flex: 1 }} />
        {/* the primary button (MainButton cannot draw lock-open): an inv layer keyed by state, fill while it cannot act */}
        <Tap accessibilityLabel={label} accessibilityState={{ disabled: !ready, busy }} disabled={!ready} onPress={unlock}
          style={{ flex: 1, height: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Layer key={ready ? 'inv' : 'fill'} radius={24} color={ready ? theme.inv : theme.fill2} />
          {busy ? <Spinner size={16} color={fg} /> : <VaultIcon name="lock-open" size={18} strokeWidth={2.2} color={fg} />}
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: fg }}>{label}</Text>
        </Tap>
      </View>
    </KeyboardSheet>
  );
}
