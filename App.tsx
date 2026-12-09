import { uuid } from 'expo';
import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Keyboard,
  Linking,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { Chat, PROFILE } from './src/hermes/transport/chat';
import { devTicket, login, type GatewaySession, type SocketTicket } from './src/hermes/transport/ticket';

export default function App() {
  const active = useRef<Chat | null>(null);
  const sessionRef = useRef<GatewaySession | null>(null);
  const attempt = useRef(0);
  const [connection, state] = useState('Disconnected');
  const [summary, list] = useState('');
  const [write, allow] = useState(false);
  const [base, setBase] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState('');
  const [prompt, edit] = useState('');
  const [reply, render] = useState('');
  const [stage, status] = useState('');
  const [busy, lock] = useState(false);
  const [stoppable, canStop] = useState(false);
  const [running, run] = useState(false);
  const dark = useColorScheme() === 'dark';
  const color = dark ? '#f2f2f2' : '#171717';
  const input = { color, borderBottomWidth: 1, borderColor: '#888', padding: 8 };

  async function connect(acquire: () => Promise<{ ticket: SocketTicket; session?: GatewaySession }>) {
    const id = ++attempt.current;
    active.current?.close();
    active.current = null;
    const prevSession = sessionRef.current;
    sessionRef.current = null;
    if (prevSession) void prevSession.logout().catch(() => {});
    state('Connecting');
    allow(false);
    list('');
    setMode('');
    status('');
    render('');
    run(false);
    lock(false);
    let step = 'ticket';
    try {
      const { ticket: endpoint, session } = await acquire();
      if (id !== attempt.current) {
        if (session) void session.logout().catch(() => {});
        return;
      }
      sessionRef.current = session ?? null;
      step = 'socket';
      const c = new Chat(endpoint);
      active.current = c;
      const result = await c.connect(
        () => {
          if (id === attempt.current) {
            state('Disconnected');
            allow(false);
            run(false);
          }
        },
        (text) => {
          status('Streaming');
          render((old) => old + text);
        },
        (result, text) => {
          if (text) render(text);
          status('message.complete · ' + result);
          run(false);
        },
        () => canStop(true),
      );
      if (id !== attempt.current) return;
      let httpLine = '';
      if (session) {
        step = 'sessions';
        const data = (await (
          await session.request(`/api/sessions?profile=${encodeURIComponent(PROFILE)}&limit=10`)
        ).json()) as { total?: number; sessions?: unknown[] };
        if (id !== attempt.current) return;
        const count = typeof data.total === 'number' ? data.total : (data.sessions?.length ?? 0);
        httpLine = `\nHTTP history (${PROFILE}): ${count}`;
      }
      state('Connected');
      list(`Profiles: ${result.names.join(', ')}\nLive sessions: ${result.count}${httpLine}`);
      allow(result.writable);
      if (!result.writable) status('Read only — attach to the test profile to chat.');
    } catch {
      if (id === attempt.current) {
        active.current?.close();
        const s = sessionRef.current;
        sessionRef.current = null;
        if (s) void s.logout().catch(() => {});
        state(`Connection failed (${step}) — sign in again or attach with a fresh ticket.`);
      }
    }
  }

  async function signOut() {
    ++attempt.current;
    active.current?.close();
    active.current = null;
    const s = sessionRef.current;
    sessionRef.current = null;
    if (s) await s.logout().catch(() => {});
    state('Disconnected');
    allow(false);
    list('');
    setMode('');
    render('');
    run(false);
    status('Signed out');
  }

  useEffect(() => {
    let mounted = true;
    const handle = (url: string | null | undefined) => {
      if (mounted && __DEV__ && url === 'hermate://dev-attach')
        void connect(async () => ({ ticket: await devTicket() }));
    };
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    void Linking.getInitialURL().then(handle);
    return () => {
      mounted = false;
      ++attempt.current;
      sub.remove();
      active.current?.close();
      const s = sessionRef.current;
      sessionRef.current = null;
      if (s) void s.logout().catch(() => {});
    };
  }, []);

  async function act(work: (c: Chat) => Promise<void>) {
    const c = active.current;
    if (!c || busy) return;
    lock(true);
    Keyboard.dismiss();
    try {
      await work(c);
    } catch {
      if (active.current === c) {
        status('RPC failed — check gateway and session');
        run(false);
      }
    } finally {
      if (active.current === c) lock(false);
    }
  }

  function open(bot: boolean) {
    void act(async (c) => {
      setMode('');
      await c.open(bot);
      if (c !== active.current) return;
      setMode(bot ? 'Bot Chat' : 'Test chat');
      render('');
      status('Ready');
    });
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: dark ? '#151515' : '#fafafa' }}
      contentContainerStyle={{
        padding: 20,
        paddingTop: (StatusBar.currentHeight ?? 0) + 16,
        paddingBottom: 64,
        gap: 12,
      }}
    >
      <Text accessibilityRole="header" style={{ color, fontSize: 30, fontWeight: '600' }}>
        Hermate
      </Text>
      <Text style={{ color }}>{connection}</Text>
      {summary ? <Text style={{ color }}>{summary}</Text> : null}
      {connection === 'Connected' && (
        <Button title="Sign out" disabled={busy} onPress={() => void signOut()} />
      )}
      {connection !== 'Connected' && (
        <>
          <TextInput
            accessibilityLabel="Gateway URL"
            style={input}
            placeholder="Gateway URL"
            autoCapitalize="none"
            keyboardType="url"
            value={base}
            onChangeText={setBase}
          />
          <TextInput
            accessibilityLabel="Username"
            style={input}
            placeholder="Username"
            autoCapitalize="none"
            value={user}
            onChangeText={setUser}
          />
          <TextInput
            accessibilityLabel="Password"
            style={input}
            placeholder="Password"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />
          <Button
            title="Sign in"
            disabled={!base || !user || !password || connection === 'Connecting'}
            onPress={() => {
              const secret = password;
              setPassword('');
              void connect(() => login(base.trim(), user.trim(), secret, { profile: PROFILE }));
            }}
          />
        </>
      )}
      {write && (
        <>
          <Text style={{ color, fontSize: 18 }}>{PROFILE}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="Test chat" disabled={busy || running} onPress={() => open(false)} />
            <Button title="Bot Chat" disabled={busy || running} onPress={() => open(true)} />
          </View>
          {!!mode && (
            <>
              <Text style={{ color, fontWeight: '600' }}>{mode}</Text>
              <TextInput
                accessibilityLabel="Message"
                style={input}
                placeholder="Message"
                value={prompt}
                onChangeText={edit}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  title="Send"
                  disabled={busy || running || !prompt.trim()}
                  onPress={() =>
                    void act(async (c) => {
                      render('');
                      status('Awaiting response');
                      canStop(false);
                      run(true);
                      const text = prompt.trim();
                      await c.submit(text, uuid.v4());
                      edit((draft) => (draft.trim() === text ? '' : draft)); // keep a newer draft
                    })
                  }
                />
                <Button
                  title="Stop"
                  disabled={busy || !running || !stoppable}
                  onPress={() =>
                    void act(async (c) => {
                      await c.stop();
                    })
                  }
                />
              </View>
            </>
          )}
        </>
      )}
      <Text accessibilityLiveRegion="polite" style={{ color }}>
        {stage}
      </Text>
      <Text selectable style={{ color, fontSize: 17 }}>
        {reply}
      </Text>
    </ScrollView>
  );
}
