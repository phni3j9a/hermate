// The waiting things no conversation event reports: approvals inside groups, blocked tasks of every board and the
// connections that need the person. One store per client and account; it follows the gateway while anything listens.
// Pure TS over injected loaders, so the bun test drives it with fakes.
import { pendingAction } from '../../hermes/groups/group-format';
import type { groupsApi } from '../../hermes/groups/groups-api';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanBoard } from '../../hermes/kanban/types';
import { accountKey } from '../../hermes/routines/routines-api';
import type { HermesClient } from '../../hermes/transport/client';
import type { GroupsChangedPayload, Room } from '../../hermes/vendor/gateway-contract.generated';
import { onAccountChange } from '../../storage/account-data';
import type { HubLink } from '../hub/home-model';
import type { BlockedTask, RoomAsk } from './waiting-model';

type GroupsApi = Pick<ReturnType<typeof groupsApi>, 'list' | 'state'>;

/** The approvals each room waits on. A room that cannot be read keeps what `last` knew. */
export async function fetchRoomAsks(api: GroupsApi, last: readonly RoomAsk[] = [], only?: readonly string[]): Promise<RoomAsk[]> {
  const rooms = await api.list();
  const asks = await Promise.all(rooms.map(async (room) => {
    const known = last.filter((a) => a.room.room_id === room.room_id);
    if (only && !only.includes(room.room_id)) return known;
    try {
      return roomAsks(room, (await api.state(room.room_id)).driver_status?.pending_actions);
    } catch {
      return known;
    }
  }));
  return asks.flat();
}

export function roomAsks(room: Room, actions: readonly Record<string, unknown>[] | null | undefined): RoomAsk[] {
  return (actions ?? []).flatMap((raw): RoomAsk[] => {
    const action = pendingAction(raw);
    return action?.kind === 'approval' ? [{ room, action }] : [];
  });
}

export const blockedOf = (board: Pick<KanbanBoard, 'columns'> | null | undefined, slug: string, name: string): BlockedTask[] =>
  (board?.columns ?? []).flatMap((c) => c.tasks ?? []).filter((t) => t.status === 'blocked')
    .map((task) => ({ board: slug, boardName: name, task }));

/** The blocked tasks of every board; only boards that report some are read. */
export async function fetchBlockedTasks(
  api: (board: string) => Pick<KanbanApi, 'fetchBoards' | 'fetchBoard' | 'dispose'>, last: readonly BlockedTask[] = [],
): Promise<BlockedTask[]> {
  const read = async <T>(board: string, run: (a: ReturnType<typeof api>) => Promise<T>) => {
    const a = api(board);
    try { return await run(a); } finally { a.dispose(); }
  };
  const { boards } = await read('', (a) => a.fetchBoards());
  const lists = await Promise.all((boards ?? []).filter((b) => b.archived !== true && (b.counts ? (b.counts.blocked ?? 0) > 0 : b.is_current))
    .map((b) => read(b.slug, (a) => a.fetchBoard())
      .then((board) => blockedOf(board, b.slug, b.name || b.slug), () => last.filter((t) => t.board === b.slug))));
  return lists.flat();
}

export interface WaitingSnapshot { rooms: readonly RoomAsk[]; tasks: readonly BlockedTask[]; links: readonly HubLink[] }
export interface WaitingLoaders {
  rooms(last: readonly RoomAsk[], only?: readonly string[]): Promise<RoomAsk[]>;
  tasks(last: readonly BlockedTask[]): Promise<BlockedTask[]>;
  links(): Promise<HubLink[]>;
}
type Part = keyof WaitingSnapshot;

const POLL_MS = 60_000;
/** A run writes its session several times in a row, and each may be the one that blocked a task. */
const TASKS_AFTER_MS = 4000;
const ROOMS_AFTER_MS = 500;

export class WaitingStore {
  private snap: WaitingSnapshot = { rooms: [], tasks: [], links: [] };
  private listeners = new Set<() => void>();
  private offs: (() => void)[] = [];
  private poll?: ReturnType<typeof setInterval>;
  private timers: Partial<Record<Part, ReturnType<typeof setTimeout>>> = {};
  /** The newest read of each part: an older one landing later is dropped. */
  private turn: Record<Part, number> = { rooms: 0, tasks: 0, links: 0 };
  /** The rooms to read again, until a read of them lands; undefined = all of them. */
  private changed: Set<string> | undefined = new Set();
  /** Of those, the ones named since the read under way began. */
  private since: Set<string> | undefined = new Set();
  /** Boards read by a screen while the tasks are being read: theirs is the newer answer. */
  private noted = new Map<string, readonly BlockedTask[]>();
  private connected = false;

  constructor(
    private client: Pick<HermesClient, 'on' | 'subscribe' | 'getSnapshot'>,
    private load: WaitingLoaders,
    private current: () => boolean = () => true,
  ) {}

  getSnapshot = () => this.snap;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    };
  };

  private start() {
    this.offs = [
      this.client.on('groups.changed', (e) => {
        const ids = (e.payload as GroupsChangedPayload | undefined)?.room_ids;
        this.mark(ids);
        this.after('rooms', ROOMS_AFTER_MS, () => this.read('rooms'));
      }),
      this.client.on('sessions.changed', () => {
        if (!this.timers.tasks) this.after('tasks', TASKS_AFTER_MS, () => this.read('tasks'));
      }),
      this.client.subscribe(() => this.follow()),
    ];
    this.connected = false;
    this.follow();
    this.poll = setInterval(() => { if (this.connected) { this.mark(); void this.read('rooms'); void this.read('tasks'); } }, POLL_MS);
  }

  private stop() {
    for (const off of this.offs) off();
    this.offs = [];
    clearInterval(this.poll);
    for (const t of Object.values(this.timers)) clearTimeout(t);
    this.timers = {};
  }

  private follow() {
    const now = this.client.getSnapshot().state === 'connected';
    if (now && !this.connected) void this.refresh();
    this.connected = now;
  }

  private after(part: Part, ms: number, run: () => void) {
    clearTimeout(this.timers[part]);
    this.timers[part] = setTimeout(() => { delete this.timers[part]; run(); }, ms);
  }

  private set(patch: Partial<WaitingSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  /** These rooms (without a list: all of them) have to be read again. */
  private mark(ids?: readonly string[] | null) {
    if (!ids) this.changed = this.since = undefined;
    else for (const id of ids) { this.changed?.add(id); this.since?.add(id); }
  }

  private async read(part: Part) {
    if (!this.current()) return;
    const n = ++this.turn[part];
    if (part === 'rooms') this.since = new Set();
    if (part === 'tasks') this.noted.clear();
    try {
      const value = part === 'rooms' ? { rooms: await this.load.rooms(this.snap.rooms, this.changed && [...this.changed]) }
        : part === 'tasks' ? { tasks: await this.load.tasks(this.snap.tasks) } : { links: await this.load.links() };
      if (n !== this.turn[part] || !this.current()) return; // a newer read brings what this one was asked for
      if (part === 'rooms') this.changed = this.since;
      if (value.tasks) for (const [board, tasks] of this.noted) value.tasks = [...value.tasks.filter((t) => t.board !== board), ...tasks];
      this.set(value);
    } catch {
      // an old gateway without groups or boards, or a failed read: what is shown stays
    }
  }

  refresh = async (): Promise<void> => {
    this.mark();
    await Promise.all([this.read('rooms'), this.read('tasks'), this.read('links')]);
  };

  /** A board that was just read somewhere else. */
  noteBoard(slug: string, tasks: readonly BlockedTask[]) {
    this.noted.set(slug, tasks);
    if (!tasks.length && !this.snap.tasks.some((t) => t.board === slug)) return;
    this.set({ tasks: [...this.snap.tasks.filter((t) => t.board !== slug), ...tasks] });
  }
  /** Answered here: gone at once, confirmed by the next read. */
  dropTask(board: string, id: string) {
    this.turn.tasks++;
    this.set({ tasks: this.snap.tasks.filter((t) => t.board !== board || t.task.id !== id) });
    this.after('tasks', TASKS_AFTER_MS, () => this.read('tasks'));
  }
  dropRoomAsk(room: string, request: string) {
    this.turn.rooms++;
    this.set({ rooms: this.snap.rooms.filter((a) => a.room.room_id !== room || a.action.request !== request) });
    this.mark([room]);
    this.after('rooms', TASKS_AFTER_MS, () => this.read('rooms'));
  }
}

let stores = new WeakMap<object, Map<string, WaitingStore>>();
onAccountChange(() => { stores = new WeakMap(); });

/** The store of `client`'s account, made on first use. */
export function waitingStore(client: object, account: string, make: () => WaitingStore): WaitingStore {
  const byAccount = stores.get(client) ?? new Map<string, WaitingStore>();
  stores.set(client, byAccount);
  const store = byAccount.get(account) ?? make();
  byAccount.set(account, store);
  return store;
}

/** The board a screen has just read, so the slip agrees with what is on screen. */
export function noteBoardRead(client: Pick<HermesClient, 'getSnapshot'>, slug: string, name: string, board: KanbanBoard): void {
  stores.get(client)?.get(accountKey(client.getSnapshot()))?.noteBoard(slug, blockedOf(board, slug, name));
}
