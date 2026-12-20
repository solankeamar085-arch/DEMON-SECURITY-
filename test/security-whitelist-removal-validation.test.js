import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('whitelist removals reject invalid actor IDs without deleting entries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-whitelist-remove-actor-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createSecurityService(db);
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const userId = '50000000000000002';
  const channelId = '70000000000000001';

  try {
    service.addWhitelist(guildId, userId, 'user', 'anti_link', actorId);
    service.addChannelWhitelist(guildId, channelId, 'anti_link', actorId);

    for (const invalidActor of ['', 'not-a-discord-id', null, undefined, 123]) {
      assert.throws(
        () => service.removeWhitelist(guildId, userId, 'user', 'anti_link', invalidActor),
        { name: 'TypeError', message: 'Invalid Discord ID.' }
      );
      assert.throws(
        () => service.removeChannelWhitelist(guildId, channelId, 'anti_link', invalidActor),
        { name: 'TypeError', message: 'Invalid Discord ID.' }
      );
      assert.equal(service.isWhitelisted(guildId, userId, [], 'anti_link'), true);
      assert.equal(service.isChannelWhitelisted(guildId, channelId, 'anti_link'), true);
    }

    assert.equal(service.removeWhitelist(guildId, userId, 'user', 'anti_link', actorId), true);
    assert.equal(service.removeChannelWhitelist(guildId, channelId, 'anti_link', actorId), true);
    assert.equal(service.isWhitelisted(guildId, userId, [], 'anti_link'), false);
    assert.equal(service.isChannelWhitelisted(guildId, channelId, 'anti_link'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
