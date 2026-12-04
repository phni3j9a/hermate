// Read-only: does what hermate writes show up where the official Desktop reads it? Desktop's chat
// sidebar lists sessions over HTTP GET /api/sessions (apps/desktop/src/api/sessions.ts). This asks the
// same endpoint, authenticated like Desktop's SSH/local connection: a one-use `native-http` ticket
// from `hermes gateway tickets --serve` in the x-hermes-gateway-ticket header.
//   bun ./poc/verify-desktop-listing.ts
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { TEST_PROFILE } from './lib.ts'

const proc = spawn('hermes', ['-p', TEST_PROFILE, 'gateway', 'tickets', '--serve'], { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: proc.stdout! })[Symbol.asyncIterator]()
const hello = JSON.parse((await lines.next()).value)
const origin: string = hello.endpoint?.api_origin ?? 'http://127.0.0.1:9120'
let n = 0
const ticket = async () => {
  proc.stdin!.write(JSON.stringify({ id: ++n, purpose: 'native-http' }) + '\n')
  const reply = JSON.parse((await lines.next()).value)
  if (!reply.ticket) throw new Error(`no ticket: ${reply.error?.code ?? 'unknown'}`)
  return reply.ticket as string
}
const get = async (path: string) => {
  const res = await fetch(origin + path, { headers: { 'x-hermes-gateway-ticket': await ticket() } })
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}`)
  return res.json()
}

const list = await get('/api/sessions?limit=20&offset=0&min_messages=0&archived=exclude&order=recent')
const rows: any[] = list.sessions ?? []
console.log('GET /api/sessions', { keys: Object.keys(list), count: rows.length, row_keys: Object.keys(rows[0] ?? {}).sort() })
for (const r of rows) console.log('  ', { id: String(r.id).slice(0, 16), title: r.title, source: r.source, messages: r.message_count, pinned: r.pinned })
const found = await get('/api/sessions/search?q=' + encodeURIComponent('都道府県') + '&limit=5')
console.log('GET /api/sessions/search', { keys: Object.keys(found), hits: (found.results ?? found.sessions ?? []).length })
proc.stdin!.end()
process.exit(0)
