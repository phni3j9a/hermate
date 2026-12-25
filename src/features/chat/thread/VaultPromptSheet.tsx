// A vault answer goes directly to its live RPC, never through the chat composer or its draft.
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { BottomSheet, PrimaryButton, SecondaryButton } from '../../../components';
import { Field, Note, Notice } from '../../connectors/parts';
import { useStepUp } from '../../lock/use-step-up';
import { SecretField } from '../../vault/parts';
import { vaultPromptAnswer, type VaultAnswerResult, type VaultPromptInfo } from '../logic/vault-prompts';

const labels = {
  'vault.unlock_prompt': { title: 'パスワード管理のロック解除', field: 'マスターパスワード', submit: 'ロックを解除' },
  'vault.save_login': { title: 'ログイン情報を保存', field: 'パスワード', submit: '保存して入力' },
  'vault.code': { title: 'ワンタイムコード', field: '確認コード', submit: 'コードを送信' },
};

export function VaultPromptSheet({ prompt, onAnswer }: {
  prompt: VaultPromptInfo | null;
  onAnswer: (prompt: VaultPromptInfo, value: string) => VaultAnswerResult;
}) {
  const [identifier, setIdentifier] = useState('');
  const [secret, setSecret] = useState('');
  const [failed, setFailed] = useState(false);
  const [previous, setPrevious] = useState(prompt);
  const authorize = useStepUp(prompt, identifier, secret);
  const clear = () => { setIdentifier(''); setSecret(''); setFailed(false); };
  // A replay after a disconnect can have the same id. It must still get an empty form.
  if (prompt !== previous) {
    setPrevious(prompt);
    clear();
  }
  const reply = (value: string) => {
    if (!prompt) return;
    clear();
    if (onAnswer(prompt, value) === 'unsent') setFailed(true);
  };
  const cancel = () => reply('');
  const save = prompt?.method === 'vault.save_login';
  const code = prompt?.method === 'vault.code';
  const copy = prompt && labels[prompt.method];
  const ready = !!secret && (!save || !!identifier.trim()) && (!code || !!secret.replace(/[\s-]/g, ''));
  const submit = async () => {
    if (!ready || !prompt || !copy) return;
    if (!code && !await authorize(copy.title)) return;
    const value = vaultPromptAnswer(prompt.method, { identifier, password: secret, code: secret });
    if (value !== null) reply(value);
  };
  return (
    <BottomSheet visible={!!prompt} avoidKeyboard title={copy?.title ?? ''} onClose={cancel}>
      {prompt && copy ? (
        <ScrollView key={prompt.id} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 6, gap: 12 }}>
          <Note icon="shield">{save ? `${prompt.site}（${prompt.origin}）のログイン情報をサーバーの保管庫に保存します。`
            : code ? `${prompt.site || '表示中のサイト'} に入力するコードを送ります。`
            : `${prompt.displayName} に保存されたログイン情報をこの会話で使います。`}</Note>
          {code && prompt.hint ? <Note icon="info">{prompt.hint}</Note> : null}
          {save ? (
            <Field flat label="メールアドレスまたはユーザー名" placeholder="you@example.com" autoFocus
              value={identifier} onChangeText={setIdentifier} autoComplete="off" textContentType="none" importantForAutofill="no"
              autoCapitalize="none" autoCorrect={false} spellCheck={false} />
          ) : null}
          <SecretField flat mono label={copy.field} placeholder={copy.field} value={secret} onChangeText={setSecret}
            autoFocus={!save} onSubmitEditing={submit}>
            <Note icon="lock">{`${copy.field}はサーバーに直接送られ、チャットには残りません。`}</Note>
          </SecretField>
          {failed ? <Notice tone="error" text="送信できませんでした。接続を確認して、もう一度お試しください。" /> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={cancel} />
            <PrimaryButton label={copy.submit} disabled={!ready} onPress={submit} style={{ flex: 1.3, height: 48, borderRadius: 24 }} />
          </View>
        </ScrollView>
      ) : null}
    </BottomSheet>
  );
}
