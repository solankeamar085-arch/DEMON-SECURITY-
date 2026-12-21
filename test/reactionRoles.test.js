import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { createReactionRoleService, normalizeReactionEmoji, reactionEmojiKey, reconcileReactionRoleMappings, registerReactionRoleListeners } from '../src/services/reactionRoles.js';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'demon-reaction-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  return { db, close() { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('reaction role mappings are guild-scoped and replaceable', () => {
  const ctx = setup();
  try {
    const service = createReactionRoleService(ctx.db);
    service.add({ guildId: '20000000000000001', channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId: '50000000000000001', actorId: '60000000000000001' });
    assert.equal(service.get('20000000000000001', '40000000000000001', '🔥').role_id, '50000000000000001');
    assert.equal(service.get('70000000000000001', '40000000000000001', '🔥'), null);
    service.add({ guildId: '20000000000000001', channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId: '50000000000000002', actorId: '60000000000000001' });
    assert.equal(service.list('20000000000000001').length, 1);
    assert.equal(service.get('20000000000000001', '40000000000000001', '🔥').role_id, '50000000000000002');
    assert.equal(service.remove('20000000000000001', '40000000000000001', '🔥'), true);
  } finally { ctx.close(); }
});

test('reaction emoji normalization accepts unicode and custom emoji formats', () => {
  assert.deepEqual(normalizeReactionEmoji('🔥'), { key: '🔥', display: '🔥' });
  assert.deepEqual(normalizeReactionEmoji('<:party:123456789012345678>'), { key: 'party:123456789012345678', display: '<:party:123456789012345678>' });
  assert.throws(() => normalizeReactionEmoji('not emoji'), /Unicode emoji or a valid custom emoji/);
  assert.equal(reactionEmojiKey({ name: '🔥', id: null }), '🔥');
  assert.equal(reactionEmojiKey({ name: 'party', id: '123456789012345678' }), 'party:123456789012345678');
});


test('reaction removal still works after a mapped role becomes protected', async () => {
  const ctx = setup();
  try {
    const guildId = '20000000000000001', roleId = '50000000000000001';
    const service = createReactionRoleService(ctx.db);
    service.add({ guildId, channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId, actorId: '60000000000000001' });
    createRoleService(ctx.db).protectRole(guildId, roleId, 'Owner-only role', '60000000000000001');
    let removeCount = 0, removeHandler;
    const role = { id: roleId, guild: { id: guildId }, managed: false, position: 2, permissions: { has: () => false } };
    const member = { roles: { cache: { has: id => id === roleId }, remove: async () => { removeCount++; } } };
    const guild = {
      id: guildId,
      roles: { fetch: async () => role },
      members: { fetchMe: async () => ({ permissions: { has: () => true }, roles: { highest: { position: 10 } } }), fetch: async () => member }
    };
    const client = { database: ctx.db, on: (event, handler) => { if (event === 'messageReactionRemove') removeHandler = handler; }, logger: { warn() {} } };
    registerReactionRoleListeners(client);
    const reaction = { partial: false, emoji: { name: '🔥', id: null }, message: { partial: false, id: '40000000000000001', guild } };
    await removeHandler(reaction, { id: '70000000000000001', bot: false });
    assert.equal(removeCount, 1);
  } finally { ctx.close(); }
});

test('reaction role reconciliation removes only confirmed missing messages, channels and roles', async () => {
  const ctx = setup();
  try {
    const service = createReactionRoleService(ctx.db), guildId = '20000000000000001';
    for (let n = 1; n <= 4; n++) service.add({ guildId, channelId: `3000000000000000${n}`, messageId: `4000000000000000${n}`, emojiKey: `e${n}`, emojiDisplay: '🔥', roleId: `5000000000000000${n}`, actorId: '60000000000000001' });
    const missing = code => Object.assign(new Error('missing'), { code });
    const guild = {
      id: guildId,
      channels: { fetch: async id => {
        if (id.endsWith('1')) throw missing(10003);
        return { isTextBased: () => true, messages: { fetch: async messageId => {
          if (messageId.endsWith('2')) throw missing(10008);
          if (messageId.endsWith('4')) throw Object.assign(new Error('temporary'), { code: 'ECONNRESET' });
          return { id: messageId };
        } } };
      } },
      roles: { fetch: async id => {
        if (id.endsWith('3')) throw missing(10011);
        return { id };
      } }
    };
    const result = await reconcileReactionRoleMappings(guild, ctx.db);
    assert.equal(result.checked, 4);
    assert.equal(result.removed.length, 3);
    assert.equal(result.skipped, 1);
    assert.deepEqual(service.list(guildId).map(row => row.emoji_key), ['e4']);
  } finally { ctx.close(); }
});

test('reaction role reconciliation preserves mappings when channel lookup has a transient error', async () => {
  const ctx = setup();
  try {
    const service = createReactionRoleService(ctx.db), guildId = '20000000000000001';
    service.add({ guildId, channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId: '50000000000000001', actorId: '60000000000000001' });
    const result = await reconcileReactionRoleMappings({ id: guildId, channels: { fetch: async () => { throw Object.assign(new Error('rate limited'), { code: 429 }); } } }, ctx.db);
    assert.equal(result.removed.length, 0);
    assert.equal(result.skipped, 1);
    assert.equal(service.list(guildId).length, 1);
  } finally { ctx.close(); }
});
