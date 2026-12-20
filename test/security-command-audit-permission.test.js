import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import securityCommand from '../src/commands/security/security.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

function interaction(db, moduleKey, enabled, hasAuditLog) {
  let replyPayload = null;
  return {
    client: { database: db },
    guildId: '20000000000000001',
    guild: {
      members: {
        me: {
          permissions: { has: permission => hasAuditLog && permission !== undefined }
        }
      }
    },
    user: { id: '50000000000000001' },
    member: null,
    memberPermissions: { has: () => true },
    inGuild: () => true,
    options: {
      getSubcommand: () => 'module',
      getString: name => name === 'name' ? moduleKey : null,
      getBoolean: () => enabled
    },
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('legacy security module command requires View Audit Log to enable Anti-Nuke and Anti-Webhook', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-command-audit-permission-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    for (const moduleKey of ['anti_nuke', 'anti_webhook']) {
      const denied = interaction(db, moduleKey, true, false);
      await securityCommand.execute(denied, denied.client);
      assert.match(denied.replyPayload.content, /View Audit Log/);
      assert.equal(service.isEnabled(denied.guildId, moduleKey), false);

      const allowed = interaction(db, moduleKey, true, true);
      await securityCommand.execute(allowed, allowed.client);
      assert.equal(service.isEnabled(allowed.guildId, moduleKey), true);
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
