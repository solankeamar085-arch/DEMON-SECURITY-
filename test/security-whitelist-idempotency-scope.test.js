import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('duplicate whitelist additions are idempotent and create only one audit event', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-whitelist-duplicates-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const userId = '50000000000000002';
    const channelId = '70000000000000001';

    assert.equal(service.addWhitelist(guildId, userId, 'user', 'anti_link', actorId), true);
    assert.equal(service.addWhitelist(guildId, userId, 'user', 'anti_link', actorId), false);
    assert.equal(service.addChannelWhitelist(guildId, channelId, 'anti_link', actorId), true);
    assert.equal(service.addChannelWhitelist(guildId, channelId, 'anti_link', actorId), false);

    const events = db.prepare("SELECT event_type, COUNT(*) AS count FROM audit_events WHERE guild_id=? AND event_type IN ('security.whitelist_added','security.channel_whitelist_added') GROUP BY event_type ORDER BY event_type").all(guildId);
    assert.deepEqual(events, [
      { event_type: 'security.channel_whitelist_added', count: 1 },
      { event_type: 'security.whitelist_added', count: 1 }
    ]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('whitelist removal is exact-scoped by guild, subject, type and module', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-whitelist-remove-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';
    const userId = '50000000000000002';
    const channelId = '70000000000000001';

    assert.equal(service.addWhitelist(guildA, userId, 'user', 'anti_link', actorId), true);
    assert.equal(service.addWhitelist(guildA, userId, 'user', 'anti_phishing', actorId), true);
    assert.equal(service.addWhitelist(guildB, userId, 'user', 'anti_link', actorId), true);
    assert.equal(service.addChannelWhitelist(guildA, channelId, 'anti_link', actorId), true);
    assert.equal(service.addChannelWhitelist(guildB, channelId, 'anti_link', actorId), true);

    assert.equal(service.removeWhitelist(guildA, userId, 'user', 'anti_link', actorId), true);
    assert.equal(service.removeWhitelist(guildA, userId, 'user', 'anti_link', actorId), false);
    assert.equal(service.isWhitelisted(guildA, userId, [], 'anti_link'), false);
    assert.equal(service.isWhitelisted(guildA, userId, [], 'anti_phishing'), true);
    assert.equal(service.isWhitelisted(guildB, userId, [], 'anti_link'), true);

    assert.equal(service.removeChannelWhitelist(guildA, channelId, 'anti_link', actorId), true);
    assert.equal(service.removeChannelWhitelist(guildA, channelId, 'anti_link', actorId), false);
    assert.equal(service.isChannelWhitelisted(guildA, channelId, 'anti_link'), false);
    assert.equal(service.isChannelWhitelisted(guildB, channelId, 'anti_link'), true);

    const removedEvents = db.prepare("SELECT event_type, COUNT(*) AS count FROM audit_events WHERE guild_id=? AND event_type IN ('security.whitelist_removed','security.channel_whitelist_removed') GROUP BY event_type ORDER BY event_type").all(guildA);
    assert.deepEqual(removedEvents, [
      { event_type: 'security.channel_whitelist_removed', count: 1 },
      { event_type: 'security.whitelist_removed', count: 1 }
    ]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
