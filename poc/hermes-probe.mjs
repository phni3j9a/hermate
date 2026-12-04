#!/usr/bin/env node
// Phase 0 read-only probe of a Hermes gateway's JSON-RPC WebSocket (/api/ws). Node >= 22, no deps.
//
//   node poc/hermes-probe.mjs attach            # same-user local path: `hermes gateway attach --json`
//   HERMATE_USERNAME=.. HERMATE_PASSWORD=.. \
//   node poc/hermes-probe.mjs remote https://host[:port]   # mobile path: password-login -> ws-ticket -> /api/ws
//
// Prints only shapes and counts (keys, numbers), never message text, titles or credentials.
import { execFileSync } from 'node:child_process'

// Only these methods may be sent: the probe must never write to a production gateway.
const READ_ONLY = new Set(['runtime.describe', 'gateway.capabilities', 'profiles.list', 'session.list'])

const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).sort() : typeof o)

function attachLocal() {
  const out = JSON.parse(execFileSync('hermes', ['gateway', 'attach', '--json'], { encoding: 'utf8' }))
  if (out.state !== 'ready') throw new Error(`gateway not ready: ${out.reason_code ?? out.state}`)
  const { code_sha, capabilities, runtime_protocol } = out.endpoint
  console.log('attach', { protocol: out.protocol, code_sha, capabilities, runtime_protocol })
  return { url: out.url, protocols: out.protocols }
}

async function remoteLogin(base) {
  const status = await (await fetch(`${base}/api/status`)).json()
  const { version, auth_required, auth_providers, auth_flows } = status
  console.log('status', { version, auth_required, auth_providers, auth_flows })
  const { HERMATE_USERNAME: username, HERMATE_PASSWORD: password } = process.env
  if (!username || !password) throw new Error('set HERMATE_USERNAME and HERMATE_PASSWORD')
  const login = await fetch(`${base}/auth/password-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: auth_providers?.[0], username, password }),
  })
  if (!login.ok) throw new Error(`password-login HTTP ${login.status}`)
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const res = await fetch(`${base}/api/auth/ws-ticket`, { method: 'POST', headers: { cookie } })
  if (!res.ok) throw new Error(`ws-ticket HTTP ${res.status}`)
  const { ticket, ttl_seconds } = await res.json()
  console.log('ws-ticket', { ttl_seconds })
  const url = new URL('/api/ws', base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return { url: url.toString(), protocols: ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`] }
}

function connect({ url, protocols }) {
  const ws = new WebSocket(url, protocols)
  const pending = new Map()
  let nextId = 1
  let onReady
  const ready = new Promise((resolve, reject) => {
    onReady = resolve
    setTimeout(() => reject(new Error('no gateway.ready within 10s')), 10_000).unref()
    ws.onerror = () => reject(new Error('websocket error'))
    ws.onclose = (e) => reject(new Error(`websocket closed ${e.code} ${e.reason}`))
  })
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data)
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(`${msg.error.code} ${msg.error.message}`)) : resolve(msg.result)
    } else if (msg.method === 'event') {
      const { type, payload } = msg.params ?? {}
      console.log('event', type, keys(payload))
      if (type === 'gateway.ready') onReady(payload)
    } else {
      console.log('other message', keys(msg))
    }
  }
  const call = (method, params = {}) => {
    if (!READ_ONLY.has(method)) throw new Error(`refusing non-read-only method ${method}`)
    const id = nextId++
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
  }
  return { ready, call, close: () => ws.close() }
}

const [mode, base] = process.argv.slice(2)
const target = mode === 'attach' ? attachLocal() : mode === 'remote' && base ? await remoteLogin(base) : null
if (!target) {
  console.error('usage: hermes-probe.mjs attach | remote <base-url>')
  process.exit(2)
}
const gw = connect(target)
const ready = await gw.ready
console.log('gateway.ready', { payload_keys: keys(ready), heartbeat: ready?.heartbeat })

const describe = await gw.call('runtime.describe')
console.log('runtime.describe', { capabilities: describe.capabilities, session_create: describe.session_create })
console.log('gateway.capabilities', await gw.call('gateway.capabilities'))

const profiles = await gw.call('profiles.list')
console.log('profiles.list', { result_keys: keys(profiles), bot_mode_protocol: profiles.bot_mode_protocol })
for (const p of profiles.profiles ?? []) {
  console.log('  profile', p.name, {
    keys: keys(p),
    canonical_session: p.canonical_session ? keys(p.canonical_session) : null,
    ui_meta_namespaces: keys(p.ui_meta),
  })
}

// Canonical gateway: scope 'live' (default) lists open sessions, 'stored' lists history.
// Bot Chat is created hidden, so it should only appear with include_hidden.
for (const params of [{}, { scope: 'stored' }, { scope: 'stored', include_hidden: true }]) {
  const sessions = await gw.call('session.list', { limit: 20, ...params })
  const rows = sessions.sessions ?? []
  console.log('session.list', params, { scope: sessions.scope, count: rows.length, row_keys: keys(rows[0]) })
}
gw.close()
