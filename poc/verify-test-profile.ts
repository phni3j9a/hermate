// Phase 0 write verification, ONLY in the hermate-test profile (socket bound to it, asserted).
// Normal chat (stream, receipt, stop), disconnect mid-turn + resume, canonical Bot Chat (create,
// concurrent-create conflict, hidden from the normal list).   bun ./poc/verify-test-profile.ts
import { randomUUID } from 'node:crypto'
import { TEST_PROFILE, assertTestProfile, attach } from './lib.ts'

type Ev = { type: string; session_id?: string; payload?: any; seq?: number }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function connect() {
  const { client, endpoint } = await attach(TEST_PROFILE)
  assertTestProfile(endpoint)
  const events: Ev[] = []
  client.onEvent((e: Ev) => events.push(e))
  const waitFor = async (sids: string[], type: string, timeoutMs = 180_000) => {
    const start = Date.now()
    for (;;) {
      const hit = events.find((e) => e.type === type && sids.includes(e.session_id ?? ''))
      if (hit) return hit
      if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${type}`)
      await sleep(100)
    }
  }
  return { client, events, waitFor }
}

const counts = (evs: Ev[], sids: string[]) =>
  evs.filter((e) => sids.includes(e.session_id ?? '')).reduce<Record<string, number>>((m, e) => ((m[e.type] = (m[e.type] ?? 0) + 1), m), {})

let c = await connect()
const results: Record<string, unknown> = {}
process.on('exit', () => console.log(JSON.stringify(results, null, 2))) // partial results on failure too

// 1. Normal chat: create → submit → stream → complete → receipt
// No title: a titled create resolves an existing session of that title instead of minting one.
const created = await c.client.request('session.create', { source: 'gui' })
const sid: string = created.session_id
const stored: string = created.stored_session_id
const ids = [sid, stored]
const sub1 = await c.client.request('prompt.submit', { session_id: sid, text: 'テストです。「OK」とだけ返答してください。', submission_id: randomUUID() })
const done1 = await c.waitFor(ids, 'message.complete')
const receipt = await c.client.request('prompt.receipt', { session_id: sid, admission_id: sub1.admission_id })
results.chat = {
  runtime_equals_stored: sid === stored,
  submit: { status: sub1.status, execution_generation: sub1.execution_generation },
  complete: { status: done1.payload?.status, text: String(done1.payload?.text ?? '').slice(0, 40) },
  receipt: { status: receipt.status, outcome: receipt.outcome },
  event_counts: counts(c.events, ids),
}

// 2. Stop: interrupt after the first delta
c.events.length = 0
const sub2 = await c.client.request('prompt.submit', { session_id: sid, text: '1から300までの数字を、1行に1つずつ書いてください。', submission_id: randomUUID() })
// The submit answer's generation can be null while queued; the owner stamps it on every turn frame.
const firstDelta: any = await c.waitFor(ids, 'message.delta')
const generation = firstDelta.execution_generation ?? sub2.execution_generation
const intr = await c.client.request('session.interrupt', { session_id: sid, execution_generation: generation })
const done2 = await c.waitFor(ids, 'message.complete')
results.stop = { submit_generation: sub2.execution_generation, event_generation: firstDelta.execution_generation, interrupt: intr.execution_state ?? intr, complete_status: done2.payload?.status, partial: done2.payload?.partial }

// 3. Disconnect mid-turn, reconnect with a fresh socket (app killed and reopened), resume
c.events.length = 0
await c.client.request('prompt.submit', { session_id: sid, text: '日本の都道府県を北から順に10個、1行に1つずつ挙げてください。', submission_id: randomUUID() })
await c.waitFor(ids, 'message.delta')
c.client.close()
await sleep(8_000)
c = await connect()
const resumed = await c.client.request('session.resume', { session_id: stored, omit_messages: true })
const rids = [resumed.session_id, stored]
if (resumed.running) await c.waitFor(rids, 'message.complete')
const page = await c.client.request('session.transcript', { session_id: stored, order: 'oldest', limit: 50 })
const last = page.rows?.filter((r: any) => r.role === 'assistant').at(-1)
results.reconnect = {
  running_at_resume: resumed.running,
  pending: resumed.pending?.length,
  last_assistant_chars: String(last?.text ?? last?.content ?? '').length,
  transcript_row_keys: Object.keys(page.rows?.[0] ?? {}),
}
// Canonical sessions are in the 'live' feed; 'stored' only offers legacy rows to native transports.
const listed = await c.client.request('session.list', { limit: 50 })
results.listed_in_live = listed.sessions.some((s: any) => s.id === stored)

// 4. Canonical Bot Chat. On the canonical gateway a titled session.create is resolve-or-create under
// one owner lock (gateway/session_controls.py::_create), and `session.title` is not served (-32601),
// so Desktop's eager-title step is unnecessary here. A second create must adopt, never fork.
const roster = async () => (await c.client.request('profiles.list', {})).profiles.find((p: any) => p.name === TEST_PROFILE)
const before = (await roster())?.canonical_session
const botCreate = () => c.client.request('session.create', { source: 'gui', title: 'Bot Chat', hidden: true, follow_profile_config: true })
const [first, second] = await Promise.all([botCreate(), botCreate()]) // concurrent mint
results.botchat_create = {
  existing_before: before?.id ?? null,
  first: first.stored_session_id,
  second_same: first.stored_session_id === second.stored_session_id,
  adopted_existing: before?.id ? before.id === first.stored_session_id : null,
}
const canonical = (await roster())?.canonical_session
const bot = await c.client.request('session.resume', { session_id: canonical.id, omit_messages: true })
c.events.length = 0
await c.client.request('prompt.submit', { session_id: bot.session_id, text: 'こんにちは。「OK」とだけ返答してください。', submission_id: randomUUID() })
const done4 = await c.waitFor([bot.session_id, canonical.id], 'message.complete')
const visible = await c.client.request('session.list', { limit: 50 })
const hidden = await c.client.request('session.list', { limit: 50, include_hidden: true })
const has = (l: any) => l.sessions.some((s: any) => s.id === canonical.id || s.session_id === canonical.id)
results.botchat = {
  canonical_title: canonical.title,
  complete_status: done4.payload?.status,
  in_default_list: has(visible),
  in_hidden_list: has(hidden),
  canonical_after: (await roster())?.canonical_session?.message_count,
}

c.client.close()
process.exit(0)
