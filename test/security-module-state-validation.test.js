import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('security module enable state accepts only booleans and rejects truthy non-boolean values', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-module-state-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createSecurityService(db);
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';

  try {
    for (const invalid of ['false', 'true', 0, 1, null, undefined, {}, []]) {
      assert.throws(
        () => service.setModule(guildId, 'anti_link', invalid, actorId),
        { name: 'TypeError', message: 'Security module enabled state must be a boolean.' }
      );
      assert.equal(service.isEnabled(guildId, 'anti_link'), false);
    }

    service.setModule(guildId, 'anti_link', true, actorId);
    assert.equal(service.isEnabled(guildId, 'anti_link'), true);

    service.setModule(guildId, 'anti_link', false, actorId);
    assert.equal(service.isEnabled(guildId, 'anti_link'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
