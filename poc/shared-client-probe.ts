// Phase 0: can hermate reuse the official JsonRpcGatewayClient (apps/shared) instead of its own client?
// Runs it unmodified against the local gateway with a `hermes gateway attach` ticket. Read-only calls.
//
//   HERMES_SRC=~/.cache/hermate/hermes-agent bun poc/shared-client-probe.ts
import { execFileSync } from 'node:child_process'

const src = process.env.HERMES_SRC ?? `${process.env.HOME}/.cache/hermate/hermes-agent`
const { JsonRpcGatewayClient } = await import(`${src}/apps/shared/src/json-rpc-gateway.ts`)

const attach = JSON.parse(execFileSync('hermes', ['gateway', 'attach', '--json'], { encoding: 'utf8' }))
// The only hermate-specific piece: put the one-use ticket in the subprotocol list (RN's WebSocket takes it too).
const client = new JsonRpcGatewayClient({ socketFactory: (url: string) => new WebSocket(url, attach.protocols) })
client.onEvent((e: { type: string }) => console.log('event', e.type))
await client.connect(attach.url)

const describe = await client.request<{ capabilities: string[] }>('runtime.describe')
console.log('runtime.describe capabilities', describe.capabilities.length)
const profiles = await client.request<{ profiles: { name: string }[] }>('profiles.list', { include_sessions: false })
console.log('profiles.list', profiles.profiles.map((p) => p.name))
const stored = await client.request<{ sessions: unknown[] }>('session.list', { scope: 'stored', limit: 20 })
console.log('session.list stored count', stored.sessions.length)
client.close()
process.exit(0)
