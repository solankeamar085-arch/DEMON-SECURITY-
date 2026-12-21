import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

const guildA = '20000000000000001';
const guildB = '20000000000000002';
const actor = '50000000000000001';
const staleRole = '60000000000000001';
const staleChannel = '70000000000000001';

test('stale role and channel whitelist entries can be removed without affecting other scopes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-stale-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    assert.equal(service.addWhitelist(guildA, staleRole, 'role', 'anti_link', actor), true);
    assert.equal(service.addWhitelist(guildA, staleRole, 'role', 'anti_spam', actor), true);
    assert.equal(service.addWhitelist(guildB, staleRole, 'role', 'anti_link', actor), true);
    assert.equal(service.addChannelWhitelist(guildA, staleChannel, 'anti_link', actor), true);
    assert.equal(service.addChannelWhitelist(guildA, staleChannel, 'anti_spam', actor), true);
    assert.equal(service.addChannelWhitelist(guildB, staleChannel, 'anti_link', actor), true);

    assert.equal(service.removeWhitelist(guildA, staleRole, 'role', 'anti_link', actor), true);
    assert.equal(service.removeChannelWhitelist(guildA, staleChannel, 'anti_link', actor), true);

    assert.deepEqual(
      service.listWhitelist(guildA, { moduleKey: 'all' }).map(row => row.module_key),
      ['anti_spam']
    );
    assert.deepEqual(
      service.listWhitelist(guildB, { moduleKey: 'all' }).map(row => row.module_key),
      ['anti_link']
    );
    assert.deepEqual(
      service.listChannelWhitelist(guildA, { moduleKey: 'all' }).map(row => row.module_key),
      ['anti_spam']
    );
    assert.deepEqual(
      service.listChannelWhitelist(guildB, { moduleKey: 'all' }).map(row => row.module_key),
      ['anti_link']
    );
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('channel whitelist service rejects non-message security modules', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-channel-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    assert.throws(
      () => service.addChannelWhitelist(guildA, staleChannel, 'anti_nuke', actor),
      /only supported/
    );
    assert.throws(
      () => service.removeChannelWhitelist(guildA, staleChannel, 'anti_nuke', actor),
      /only supported/
    );
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
