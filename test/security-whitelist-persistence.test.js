import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('security user, role and channel whitelists survive database restart with guild and module scope intact', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-whitelist-restart-'));
  const databasePath = join(directory, 'test.sqlite');
  const guildId = '20000000000000001';
  const otherGuildId = '40000000000000001';
  const actorId = '50000000000000001';
  const trustedUserId = '50000000000000002';
  const trustedRoleId = '60000000000000001';
  const trustedChannelId = '70000000000000001';
  let db = createDatabase(databasePath);
  try {
    const service = createSecurityService(db);
    service.setModule(guildId, 'anti_link', true, actorId);
    assert.equal(service.addWhitelist(guildId, trustedUserId, 'user', 'anti_link', actorId), true);
    assert.equal(service.addWhitelist(guildId, trustedRoleId, 'role', 'anti_phishing', actorId), true);
    assert.equal(service.addWhitelist(guildId, '60000000000000002', 'role', 'all', actorId), true);
    assert.equal(service.addChannelWhitelist(guildId, trustedChannelId, 'anti_link', actorId), true);
    assert.equal(service.addChannelWhitelist(guildId, '70000000000000002', 'all', actorId), true);
    db.close();

    db = createDatabase(databasePath);
    const restarted = createSecurityService(db);
    assert.equal(restarted.isEnabled(guildId, 'anti_link'), true);
    assert.equal(restarted.isWhitelisted(guildId, trustedUserId, [], 'anti_link'), true);
    assert.equal(restarted.isWhitelisted(guildId, '50000000000000003', [trustedRoleId], 'anti_phishing'), true);
    assert.equal(restarted.isWhitelisted(guildId, '50000000000000003', ['60000000000000002'], 'anti_spam'), true);
    assert.equal(restarted.isWhitelisted(guildId, trustedUserId, [], 'anti_phishing'), false);
    assert.equal(restarted.isWhitelisted(otherGuildId, trustedUserId, [], 'anti_link'), false);
    assert.equal(restarted.isChannelWhitelisted(guildId, trustedChannelId, 'anti_link'), true);
    assert.equal(restarted.isChannelWhitelisted(guildId, '70000000000000002', 'anti_phishing'), true);
    assert.equal(restarted.isChannelWhitelisted(guildId, trustedChannelId, 'anti_spam'), false);
    assert.equal(restarted.isChannelWhitelisted(otherGuildId, trustedChannelId, 'anti_link'), false);
  } finally {
    if (db.open) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
