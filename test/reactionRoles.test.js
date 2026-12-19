import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createReactionRoleService, normalizeReactionEmoji, reactionEmojiKey } from '../src/services/reactionRoles.js';

test('reaction role mappings are guild-scoped and replaceable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-reaction-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  const service = createReactionRoleService(db);
  service.add({ guildId: '20000000000000001', channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId: '50000000000000001', actorId: '60000000000000001' });
  assert.equal(service.get('20000000000000001', '40000000000000001', '🔥').role_id, '50000000000000001');
  assert.equal(service.get('70000000000000001', '40000000000000001', '🔥'), null);
  service.add({ guildId: '20000000000000001', channelId: '30000000000000001', messageId: '40000000000000001', emojiKey: '🔥', emojiDisplay: '🔥', roleId: '50000000000000002', actorId: '60000000000000001' });
  assert.equal(service.list('20000000000000001').length, 1);
  assert.equal(service.get('20000000000000001', '40000000000000001', '🔥').role_id, '50000000000000002');
  assert.equal(service.remove('20000000000000001', '40000000000000001', '🔥'), true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('reaction emoji normalization accepts unicode and custom emoji formats', () => {
  assert.deepEqual(normalizeReactionEmoji('🔥'), { key: '🔥', display: '🔥' });
  assert.deepEqual(normalizeReactionEmoji('<:party:123456789012345678>'), { key: 'party:123456789012345678', display: '<:party:123456789012345678>' });
  assert.throws(() => normalizeReactionEmoji('not emoji'), /Unicode emoji or a valid custom emoji/);\n  assert.equal(reactionEmojiKey({ name: '🔥', id: null }), '🔥');\n  assert.equal(reactionEmojiKey({ name: 'party', id: '123456789012345678' }), 'party:123456789012345678');
});
