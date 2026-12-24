// bun poc/test-avatar-look.ts — pure look resolution/saving shared by Avatar and BotEdit, random look and test-mode guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHAPES, normalizeOutline } from '../src/components/face-shapes';
import { AGENT_PALETTE } from '../src/theme/tokens';
import { TEST_PROFILE } from '../src/hermes/transport/client';
import {
  agentFaceColor, avatarLookPatch, randomAvatarLook, resolveAvatarLook, type AvatarDraft,
} from '../src/features/bots/avatar-draft';
import { canWriteProfile } from '../src/features/bots/guard-message';

const auto = 'sora';
const baseMeta = {};

// Explicit colour wins; otherwise the face's palette default.
assert.equal(agentFaceColor('#EFA29B', 'haru'), '#EFA29B');
assert.equal(agentFaceColor('#98A5DE', 'haru'), '#BAC4EE'); // dark hex → light
assert.equal(agentFaceColor(undefined, 'haru'), '#8CD0C5'); // 青磁

// resolveAvatarLook: the draft over the saved look.
assert.deepEqual(resolveAvatarLook(baseMeta, { face: 'ren', custom: false } as AvatarDraft, auto), {
  face: auto, color: '#7ABADC', outline: undefined, fixed: false,
});
assert.deepEqual(resolveAvatarLook(baseMeta, { face: 'ren', custom: true } as AvatarDraft, auto), {
  face: 'ren', color: '#B3D6A9', outline: undefined, fixed: true,
});
assert.deepEqual(resolveAvatarLook({ color: '#E5C98B' }, { face: 'ren', custom: true, color: '#C59CD4' } as AvatarDraft, auto), {
  face: 'ren', color: '#C59CD4', outline: undefined, fixed: true,
});
const savedOutline = [...SHAPES.kumo];
const withOutline = resolveAvatarLook({ outline: savedOutline }, { face: 'ren', custom: false } as AvatarDraft, auto);
assert.deepEqual(withOutline.outline, savedOutline);
assert.equal(withOutline.fixed, true);
assert.equal(resolveAvatarLook({ outline: savedOutline }, { face: 'ren', custom: false, clearOutline: true } as AvatarDraft, auto).outline, undefined);
const drawn = Array(48).fill(1.2);
assert.deepEqual(resolveAvatarLook({ outline: savedOutline }, { face: 'ren', custom: true, outline: drawn } as AvatarDraft, auto).outline, drawn);
assert.equal(resolveAvatarLook({ outline: savedOutline }, { face: 'ren', custom: true, outline: null } as AvatarDraft, auto).outline, undefined);

// avatarLookPatch: untouched drafts write nothing, untouched look fields stay out of the patch.
const initial = { face: auto, custom: false };
assert.deepEqual(avatarLookPatch({ meta: { ...baseMeta, outline: savedOutline }, draft: { face: auto, custom: false }, initial, auto }), { meta: {} });

// Colour only: no shape/outline/image keys.
assert.deepEqual(avatarLookPatch({ meta: baseMeta, draft: { face: auto, custom: false, color: '#C59CD4' }, initial, auto }), {
  meta: { color: '#C59CD4' },
});
assert.deepEqual(avatarLookPatch({ meta: { color: '#C59CD4' }, draft: { face: auto, custom: false, color: '#C59CD4' }, initial, auto }), { meta: {} });

// Picking a named shape pins it and removes any saved freehand outline (mock wirePick + setPic(null)).
assert.deepEqual(avatarLookPatch({
  meta: { outline: savedOutline }, draft: { face: 'hana', custom: true, clearOutline: true, outline: null }, initial, auto,
}), { meta: { custom: true, shape: 'hana', outline: undefined } });

// Drawing a freehand outline pins it; the pending outline is saved as a copy.
const shape = Array(48).fill(1.1);
const outlinePatch = avatarLookPatch({
  meta: baseMeta, draft: { face: auto, custom: true, outline: shape, clearOutline: false }, initial, auto,
});
assert.deepEqual(outlinePatch.meta, { custom: true, shape: auto, outline: shape });
assert.notEqual(outlinePatch.meta.outline, shape);
assert.ok(normalizeOutline(outlinePatch.meta.outline));

// Unpinning removes the freehand outline and follows the name again.
assert.deepEqual(avatarLookPatch({
  meta: { outline: savedOutline }, draft: { face: auto, custom: false, clearOutline: true, outline: null, auto }, initial, auto,
}), { meta: { outline: undefined } });
assert.deepEqual(avatarLookPatch({
  meta: baseMeta, draft: { face: 'hana', custom: false, clearOutline: true, outline: null }, initial: { face: 'hana', custom: true }, auto,
}), { meta: { custom: false, shape: auto } });
assert.deepEqual(avatarLookPatch({
  meta: baseMeta, draft: { face: auto, custom: false, clearOutline: true, outline: null }, initial, auto,
}), { meta: {} });

// Pictures: a new PNG is returned with imageKind photo; removing it clears the asset and goes back to shape.
assert.deepEqual(avatarLookPatch({ meta: baseMeta, draft: { face: auto, custom: false, image: 'data:image/png;base64,AA' }, initial, auto }), {
  meta: { imageKind: 'photo' }, image: 'data:image/png;base64,AA',
});
assert.deepEqual(avatarLookPatch({ meta: { imageKind: 'photo' }, draft: { face: auto, custom: false, image: null }, initial, auto }), {
  meta: { imageKind: 'shape' }, image: null,
});

// Random: a different shape from the 13 and a different palette colour.
const dice = randomAvatarLook('sora', '#7ABADC', () => 0);
assert.notEqual(dice.face, 'sora');
assert.ok(Object.prototype.hasOwnProperty.call(SHAPES, dice.face));
assert.notEqual(dice.color, '#7ABADC');
assert.ok(AGENT_PALETTE.some((entry) => entry.light === dice.color));
assert.equal(randomAvatarLook('sora', '#7ABADC', () => 0.999999).color, '#D5CAC0'); // last non-blue colour

// Test-mode guard: only the test profile may be written while TEST_PROFILE_ONLY is on.
assert.equal(canWriteProfile('default', false), true);
assert.equal(canWriteProfile('default', true), false);
assert.equal(canWriteProfile(TEST_PROFILE, true), true);

// Screen contracts kept by this redesign.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const edit = read('../src/features/bots/BotEditScreen.tsx');
const editBody = edit.slice(edit.indexOf('export function BotEditScreen'));
const early = editBody.indexOf('if (!routeProfile)');
assert(early > 0 && early < editBody.indexOf('const { theme } = useTheme()'), 'BotEdit branches to BotCreateScreen before edit hooks');
assert(!edit.includes('DraftModelList') && !edit.includes('createBot('), 'create-only code is gone from BotEdit');
const detail = read('../src/features/bots/BotDetailScreen.tsx');
for (const text of ['agentSurface', '思考と記憶', 'タスク', '表示と通知', '会話', '外見', '記憶', '画面', '返信や承認を通知', '保管中のログイン']) {
  assert(detail.includes(text), `BotDetail has ${text}`);
}
const soul = read('../src/features/bots/BotSoulScreen.tsx');
assert(soul.includes('paper') && soul.includes('save={canWrite ? save : undefined}') && soul.includes('TEST_MODE_NOTICE'));
const avatar = read('../src/features/bots/AvatarScreen.tsx');
for (const text of ['顔', '画像を生成', '写真', '一筆で描き直す', '顔を固定', '顔に戻す', 'StrokeCanvas', 'AgentColorPicker', 'avatarLookPatch']) {
  assert(avatar.includes(text), `Avatar has ${text}`);
}

console.log('avatar look: resolution, patch, random, test-mode guard and screen contracts OK');
