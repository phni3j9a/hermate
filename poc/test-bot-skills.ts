// bun poc/test-bot-skills.ts — pure Skills & Tools list rules (#235): tab search/filter pills, and the notes shown
// for toolsets/MCP servers without inventing counts or descriptions.
import assert from 'node:assert/strict';
import {
  filterSkillItems, mcpTransportNote, SKILL_LIST_FILTERS, toolsetNote, type SkillFilterItem,
} from '../src/features/bots/skills-logic';

const rows: SkillFilterItem[] = [
  { name: 'axolotl', label: 'axolotl', note: 'research/axolotl', on: true },
  { name: 'demo-notes', label: 'demo-notes', on: false },
  { name: 'library-guide', label: 'library-guide', note: '司書ガイド', on: true },
];

assert.deepEqual(SKILL_LIST_FILTERS, [
  { value: 'all', label: 'すべて' },
  { value: 'on', label: 'オン' },
  { value: 'off', label: 'オフ' },
]);

// All / on / off pills
assert.deepEqual(filterSkillItems(rows, '', 'all'), rows);
assert.deepEqual(filterSkillItems(rows, '', 'on').map((r) => r.name), ['axolotl', 'library-guide']);
assert.deepEqual(filterSkillItems(rows, '', 'off').map((r) => r.name), ['demo-notes']);

// Name, label and note search; trimmed and case-insensitive, whitespace-only means no query
for (const query of ['axo', '  AXO  ', 'RESEARCH/']) {
  assert.deepEqual(filterSkillItems(rows, query, 'all').map((r) => r.name), ['axolotl'], `query ${JSON.stringify(query)}`);
}
assert.deepEqual(filterSkillItems(rows, '司書', 'all').map((r) => r.name), ['library-guide']);
assert.deepEqual(filterSkillItems(rows, 'demo', 'on'), []);
assert.deepEqual(filterSkillItems(rows, 'demo', 'off').map((r) => r.name), ['demo-notes']);
assert.deepEqual(filterSkillItems(rows, '  ', 'on'), filterSkillItems(rows, '', 'on'));
assert.deepEqual(filterSkillItems(rows, 'no-such-item', 'all'), []);

// Filtering returns a new list and keeps the original rows untouched
const result = filterSkillItems(rows, '', 'on');
result.pop();
assert.equal(rows.length, 3);
assert.deepEqual(rows.map((r) => r.name), ['axolotl', 'demo-notes', 'library-guide']);

// Toolset notes: only what profiles.describe returned (count, description, both, or neither)
assert.equal(toolsetNote({}), undefined);
assert.equal(toolsetNote({ tool_count: 0 }), '0個のツール');
assert.equal(toolsetNote({ tool_count: 12 }), '12個のツール');
assert.equal(toolsetNote({ description: '  ファイルを読む  ' }), 'ファイルを読む');
assert.equal(toolsetNote({ tool_count: 12, description: 'ファイルを読む' }), '12個のツール・ファイルを読む');
assert.equal(toolsetNote({ description: '   ', tool_count: Number.NaN }), undefined);
assert.equal(toolsetNote({ tool_count: -1 }), undefined);

// MCP notes: transport only when present (no invented tool count)
assert.equal(mcpTransportNote(undefined), undefined);
assert.equal(mcpTransportNote(''), undefined);
assert.equal(mcpTransportNote('stdio'), 'stdio');
assert.equal(mcpTransportNote('http'), 'HTTP');
assert.equal(mcpTransportNote('sse'), 'HTTP');

console.log('bot skills filters and notes OK');
