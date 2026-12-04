// Shared helpers for the Phase 0 bun probes: attach to the local gateway with the official
// apps/shared JsonRpcGatewayClient (unmodified). Writes are only ever made in TEST_PROFILE.
import { execFileSync } from 'node:child_process'

export const TEST_PROFILE = 'hermate-test'
const src = process.env.HERMES_SRC ?? `${process.env.HOME}/.cache/hermate/hermes-agent`
const { JsonRpcGatewayClient } = await import(`${src}/apps/shared/src/json-rpc-gateway.ts`)

type Client = {
  connect(url: string): Promise<void>
  close(): void
  request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>
  onEvent(handler: (e: { type: string; session_id?: string; payload?: any }) => void): () => void
}

/** `hermes [-p profile] gateway attach`: a 30 s one-use ticket bound to that profile. */
export async function attach(profile?: string): Promise<{ client: Client; endpoint: any }> {
  const args = [...(profile ? ['-p', profile] : []), 'gateway', 'attach', '--json']
  const out = JSON.parse(execFileSync('hermes', args, { encoding: 'utf8' }))
  if (out.state !== 'ready') throw new Error(`gateway not ready: ${out.reason_code ?? out.state}`)
  const client: Client = new JsonRpcGatewayClient({ socketFactory: (url: string) => new WebSocket(url, out.protocols) })
  await client.connect(out.url)
  return { client, endpoint: out.endpoint }
}

/** Refuse to write unless the socket is bound to the test profile's home. */
export function assertTestProfile(endpoint: { profile_id?: string }) {
  if (!endpoint?.profile_id?.endsWith(`/profiles/${TEST_PROFILE}`)) {
    throw new Error(`refusing writes: attached to ${endpoint?.profile_id}, not ${TEST_PROFILE}`)
  }
}
