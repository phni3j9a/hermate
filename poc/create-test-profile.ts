// Create the dedicated test profile the way Desktop's "new bot" dialog does (create-dialog.tsx),
// without cloning and with shared (not copied) auth, then hide it from the Desktop roster via
// BotMeta (CAS on ui_meta). Idempotent.   bun poc/create-test-profile.ts
import { TEST_PROFILE, attach } from './lib.ts'

const { client } = await attach() // default profile's socket: profiles.* address profiles by name
const list = async () => (await client.request('profiles.list', { include_sessions: false })).profiles as any[]

let row = (await list()).find((p) => p.name === TEST_PROFILE)
if (!row) {
  const base = (await list()).find((p) => p.is_default)
  const created = await client.request('profiles.create', {
    name: TEST_PROFILE,
    description: 'hermate 開発用テスト Profile（本番データなし）',
    clone_from: null,
    no_skills: true,
    share_auth: true, // one auth pool with default: no credential copy
    ...(base?.model && base?.provider ? { model: base.model, provider: base.provider } : {}),
  })
  console.log('profiles.create', { ok: created.ok, name: created.name, warnings: created.warnings })
  row = (await list()).find((p) => p.name === TEST_PROFILE)
}

const revision = row?.ui_meta_revisions?.['hermes-bots'] ?? 0
if (!row?.ui_meta?.['hermes-bots']?.hidden) {
  const res = await client.request('profiles.configure', {
    name: TEST_PROFILE,
    ui_meta: { 'hermes-bots': { title: 'hermate test', hidden: true, created: Date.now() } },
    ui_meta_expected_revisions: { 'hermes-bots': revision },
  })
  console.log('profiles.configure applied', res.applied)
}
row = (await list()).find((p) => p.name === TEST_PROFILE)
console.log('test profile', { name: row.name, model: row.model, provider: row.provider, ui_meta: row.ui_meta, revisions: row.ui_meta_revisions })
client.close()
process.exit(0)
