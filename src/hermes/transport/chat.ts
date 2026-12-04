import { JsonRpcGatewayClient } from '../vendor/json-rpc-gateway';
import type { SocketTicket } from './ticket';

export const PROFILE = 'hermate-test';
type Snapshot = { session_id: string; execution_generation: number | null; admission?: string };
type Row = { name: string; canonical_session?: { id: string; resolved_id?: string } | null };

export class Chat {
  private readonly rpc: JsonRpcGatewayClient;
  private authority = '';
  private current?: Snapshot;
  private used = false;
  constructor(private endpoint: SocketTicket) {
    this.rpc = new JsonRpcGatewayClient({
      socketFactory: (url) => {
        const ticket = this.endpoint.ticket;
        this.endpoint.ticket = '';
        if (!ticket) throw Error('Fresh ticket required');
        const protocols = ['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket];
        if (__DEV__ && this.endpoint.nativeAttach) {
          // RN Android adds a browser Origin by default. Native attach uses the loopback native ticket issuer.
          const NativeSocket = WebSocket as new (
            url: string,
            protocols: string[],
            options: { headers: { origin: string } },
          ) => WebSocket;
          return new NativeSocket(url, protocols, { headers: { origin: '' } });
        }
        return new WebSocket(url, protocols);
      },
    });
  }
  async connect(
    onClosed: () => void,
    delta: (text: string) => void,
    complete: (status: string, text?: string) => void,
    canStop: () => void,
  ) {
    if (this.used) throw Error('Fresh ticket required');
    this.used = true;
    this.rpc.onState((state) => {
      if (state === 'closed' || state === 'error') {
        this.authority = '';
        this.current = undefined;
        onClosed();
      }
    });
    // Only our own turn: a shared Bot Chat can be running another client's admission (e.g. Desktop).
    // Turn frames carry the owner's admission_id stamp (gateway/session_authority.py).
    const mine = (e: { session_id?: string; admission_id?: string }) =>
      !!this.current?.admission && e.session_id === this.current.session_id && e.admission_id === this.current.admission;
    this.rpc.onEvent((e) => {
      if (
        this.current &&
        mine(e) &&
        ['message.start', 'message.delta', 'thinking.delta'].includes(e.type) &&
        typeof e.execution_generation === 'number'
      ) {
        this.current.execution_generation = e.execution_generation;
        canStop();
      }
    });
    this.rpc.on('message.delta', (e) => {
      if (mine(e) && e.payload?.text) delta(e.payload.text);
    });
    this.rpc.on('message.complete', (e) => {
      if (mine(e))
        complete(
          String(e.payload?.status ?? 'complete'),
          typeof e.payload?.text === 'string' ? e.payload.text : undefined,
        );
    });
    await this.rpc.connect(this.endpoint.url);
    const { profile_id } = await this.rpc.request<{ profile_id: string }>('runtime.describe');
    this.authority = profile_id;
    const profiles = await this.rows();
    const { sessions } = await this.rpc.request<{ sessions: unknown[] }>('session.list', {
      scope: 'live',
      limit: 20,
    });
    return { names: profiles.map((p) => p.name), count: sessions.length, writable: this.writable };
  }
  private async rows() {
    return (await this.rpc.request<{ profiles: Row[] }>('profiles.list', {})).profiles;
  }
  private get writable() {
    return this.authority?.endsWith('/profiles/' + PROFILE) && this.rpc.connectionState === 'open';
  }
  private write<T>(method: string, params: Record<string, unknown>) {
    if (!this.writable || ('profile' in params && params.profile !== PROFILE))
      throw Error('Test authority required');
    return this.rpc.request<T>(method, params);
  }
  async open(bot: boolean) {
    this.current = undefined;
    const lookup = async () => {
      const row = (await this.rows()).find((p) => p.name === PROFILE);
      if (!row) throw Error('Test profile missing');
      return row.canonical_session?.resolved_id || row.canonical_session?.id;
    };
    // The PoC shows no history: do not pull the transcript into memory.
    const resume = (id: string) => this.write<Snapshot>('session.resume', { session_id: id, omit_messages: true });
    const id = bot && (await lookup());
    let result: Snapshot;
    if (id) result = await resume(id);
    else {
      try {
        result = await this.write<Snapshot>('session.create', {
          profile: PROFILE,
          ...(bot ? { title: 'Bot Chat', hidden: true, follow_profile_config: true } : { source: 'gui' }),
        });
      } catch (err) {
        if (!bot || !/already in use/i.test(String(err))) throw err;
        const winner = await lookup();
        if (!winner) throw err;
        result = await resume(winner);
      }
    }
    if (typeof result.session_id !== 'string' || !result.session_id) throw Error('Invalid session snapshot');
    this.current = { session_id: result.session_id, execution_generation: result.execution_generation ?? null };
  }
  async submit(text: string, submissionId: string) {
    const s = this.current;
    if (!s) throw Error('No session');
    // Queued admissions have no generation until the owner stamps a turn event.
    s.execution_generation = null;
    s.admission = undefined;
    const result = await this.write<{ admission_id?: string; execution_generation?: number }>('prompt.submit', {
      session_id: s.session_id,
      text,
      submission_id: submissionId,
    });
    // shortcut: frames that arrive before this answer are not shown; message.complete still carries the final text.
    s.admission = result.admission_id;
    if (typeof result.execution_generation === 'number') s.execution_generation = result.execution_generation;
  }
  async stop() {
    const s = this.current;
    if (!s) throw Error('No session');
    if (!Number.isInteger(s.execution_generation)) throw Error('Awaiting turn generation');
    await this.write('session.interrupt', {
      session_id: s.session_id,
      execution_generation: s.execution_generation,
    });
  }
  close() {
    this.rpc.close();
  }
}
