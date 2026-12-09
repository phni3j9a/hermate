import { File, Paths } from 'expo-file-system';
import type { SocketTicket } from './session';

export {
  GatewaySession,
  login,
  loginSession,
  validateGatewayOrigin,
  type GatewaySessionOptions,
  type SocketTicket,
} from './session';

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
