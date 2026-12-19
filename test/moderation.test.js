import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createModerationService } from '../src/services/moderation.js';

test('moderation cases increment per guild and warnings remain guild-scoped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-mod-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createModerationService(db);
  const guildA = '20000000000000001';
  const guildB = '40000000000000001';
  const target = '30000000000000001';
  const moderator = '50000000000000001';

  assert.equal(service.addCase({ guildId: guildA, action: 'warn', targetId: target, moderatorId: moderator, reason: 'First' }), 1);
  assert.equal(service.addCase({ guildId: guildA, action: 'warn', targetId: target, moderatorId: moderator, reason: 'Second' }), 2);
  assert.equal(service.addCase({ guildId: guildB, action: 'warn', targetId: target, moderatorId: moderator, reason: 'Other server' }), 1);
  assert.equal(service.getWarnings(guildA, target).length, 2);
  assert.equal(service.getWarnings(guildB, target).length, 1);

  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test('moderation service validates Discord IDs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-mod-invalid-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createModerationService(db);
  assert.throws(() => service.addCase({
    guildId: 'invalid', action: 'warn', targetId: '30000000000000001',
    moderatorId: '50000000000000001', reason: 'x'
  }), /Invalid Discord ID/);
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
