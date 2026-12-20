import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import securityCommand from '../src/commands/security/security.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

const guildId = '20000000000000001';
const ownerId = '50000000000000001';
const memberId = '50000000000000002';

function interaction(db, { owner = false, hasManageGuild = false } = {}) {
  let replyPayload = null;
  const actorId = owner ? ownerId : memberId;
  return {
    client: { database: db },
    guildId,
    guild: { id: guildId, ownerId },
    user: { id: actorId },
    member: { roles: [] },
    memberPermissions: { has: () => hasManageGuild },
    inGuild: () => true,
    options: { getSubcommand: () => 'status' },
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('security status does not disclose incident details to ordinary members', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-status-access-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createSecurityService(db).recordIncident({
      guildId, type: 'test_security_event', severity: 'high', actorId: memberId
    });
    const denied = interaction(db);
    await securityCommand.execute(denied, denied.client);
    assert.match(denied.replyPayload.content, /Manage Server/);
    assert.equal(denied.replyPayload.embeds, undefined);

    const owner = interaction(db, { owner: true });
    await securityCommand.execute(owner, owner.client);
    assert.equal(owner.replyPayload.embeds.length, 1);
    assert.match(owner.replyPayload.embeds[0].data.fields.at(-1).value, /test_security_event/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
