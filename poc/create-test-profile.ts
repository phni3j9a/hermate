// Create the dedicated test profile the way Desktop's "new bot" dialog does (create-dialog.tsx),
// without cloning, then hide it from the Desktop roster via BotMeta (CAS on ui_meta). Idempotent.
//   bun ./poc/create-test-profile.ts
import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { TEST_PROFILE, attach } from './lib.ts'

const expectedDir = join(process.env.HERMES_HOME ?? `${process.env.HOME}/.hermes`, 'profiles', TEST_PROFILE)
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
    share_auth: true, // auth.json: one pool with default, not copied
    // Like Desktop's bot creation: the launch .env (model API keys) is mirrored into the new
    // profile (0600) so it can run turns. That is a copy of secrets on this host; see docs/hermes-api.md §5.
    mirror_credentials: true,
    ...(base?.model && base?.provider ? { model: base.model, provider: base.provider } : {}),
  })
  console.log('profiles.create', { ok: created.ok, name: created.name, warnings: created.warnings })
  row = (await list()).find((p) => p.name === TEST_PROFILE)
}

// Writes below go to the directory behind this name: refuse a link or a directory other than ours.
if (!row || lstatSync(expectedDir).isSymbolicLink() || realpathSync(row.path) !== expectedDir) {
  throw new Error(`refusing to configure: ${row?.path} is not ${expectedDir}`)
}

const meta = row.ui_meta?.['hermes-bots'] ?? {}
if (!meta.hidden) {
  const res = await client.request('profiles.configure', {
    name: TEST_PROFILE,
    // ui_meta replaces the whole namespace value: keep what Desktop may have set.
    ui_meta: { 'hermes-bots': { title: 'hermate test', created: Date.now(), ...meta, hidden: true } },
    ui_meta_expected_revisions: { 'hermes-bots': row.ui_meta_revisions?.['hermes-bots'] ?? 0 },
  })
  console.log('profiles.configure applied', res.applied)
  if (res.applied?.ui_meta !== true) throw new Error('ui_meta not applied (revision conflict?): re-run')
}
row = (await list()).find((p) => p.name === TEST_PROFILE)
console.log('test profile', { name: row.name, model: row.model, provider: row.provider, ui_meta: row.ui_meta, revisions: row.ui_meta_revisions })
client.close()
process.exit(0)
