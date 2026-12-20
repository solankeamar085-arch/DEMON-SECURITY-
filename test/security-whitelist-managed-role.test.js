import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import securityCommand from '../src/commands/security/security.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

function interaction(db, role, subcommand = 'whitelist-add') {
  let replyPayload = null;
  return {
    client: { database: db },
    guildId: '20000000000000001',
    guild: { id: '20000000000000001' },
    user: { id: '50000000000000001' },
    member: null,
    memberPermissions: { has: () => true },
    inGuild: () => true,
    options: {
      getSubcommand: () => subcommand,
      getUser: () => null,
      getRole: () => role,
      getString: () => 'anti_link'
    },
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('legacy security whitelist rejects managed integration roles but accepts normal roles', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-managed-role-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const managedRole = { id: '60000000000000001', managed: true };
    const denied = interaction(db, managedRole);
    await securityCommand.execute(denied, denied.client);
    assert.match(denied.replyPayload.content, /Managed integration roles/);
    assert.equal(service.listWhitelist(denied.guildId, { moduleKey: 'anti_link', limit: 10 }).length, 0);

    const normalRole = { id: '60000000000000002', managed: false };
    const allowed = interaction(db, normalRole);
    await securityCommand.execute(allowed, allowed.client);
    assert.match(allowed.replyPayload.content, /added to/);
    assert.equal(service.listWhitelist(allowed.guildId, { moduleKey: 'anti_link', limit: 10 }).length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
