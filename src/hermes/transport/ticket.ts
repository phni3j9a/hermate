import { File, Paths } from 'expo-file-system';

export interface SocketTicket {
  url: string;
  ticket: string;
  nativeAttach?: true;
}

export async function login(base: string, username: string, password: string): Promise<SocketTicket> {
  const url = new URL(base);
  if (
    (url.protocol !== 'https:' && !(__DEV__ && url.origin === 'http://127.0.0.1:9120')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Invalid gateway origin');
  const request = async (path: string, options?: RequestInit) => {
    const response = await fetch(url.origin + path, {
      credentials: 'include',
      redirect: 'error',
      ...options,
    });
    if (!response.ok) throw Error(`Gateway HTTP ${response.status}`);
    return response;
  };
  const { auth_providers } = await (await request('/api/status')).json();
  const provider = auth_providers?.[0];
  if (typeof provider !== 'string' || !provider) throw Error('No login provider');
  await request('/auth/password-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, username, password }),
  });
  const { ticket } = await (await request('/api/auth/ws-ticket', { method: 'POST' })).json();
  if (typeof ticket !== 'string' || !ticket) throw Error('No ticket');
  return { url: url.origin.replace(/^http/, 'ws') + '/api/ws', ticket };
}

// Android logs VIEW intent URIs. Keep the ticket in the debug app's private cache instead.
export async function devTicket(): Promise<SocketTicket> {
  if (!__DEV__) throw Error('Debug builds only');
  const file = new File(Paths.cache, 'hermate-attach.json');
  let raw: string;
  try {
    raw = file.textSync();
  } finally {
    if (file.exists) file.delete();
  }
  const { url, ticket } = JSON.parse(raw);
  if (url !== 'ws://127.0.0.1:9120/api/ws' || typeof ticket !== 'string' || !/^[\w.-]+$/.test(ticket))
    throw Error('Invalid attach ticket');
  return { url, ticket, nativeAttach: true };
}
