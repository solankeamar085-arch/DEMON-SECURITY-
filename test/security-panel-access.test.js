import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { createSecuritySetupCommand } from '../src/services/securitySetupPanel.js';

const guildId = '20000000000000001';
const ownerId = '50000000000000001';
const memberId = '50000000000000002';
const staffRoleId = '60000000000000001';

function interaction(db, roleIds = []) {
  let replyPayload = null;
  return {
    client: { database: db },
    guildId,
    guild: { id: guildId, ownerId, name: 'Test Guild', members: { me: { permissions: { has: () => true } } } },
    user: { id: memberId },
    member: { roles: roleIds },
    memberPermissions: { has: () => false },
    inGuild: () => true,
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('security setup panel denies ordinary members and accepts delegated HIGH staff', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-access-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const roles = createRoleService(db);
    const command = createSecuritySetupCommand('antinuke');

    const ordinary = interaction(db);
    await command.execute(ordinary, ordinary.client);
    assert.match(ordinary.replyPayload.content, /Manage Server/);

    roles.grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const delegated = interaction(db, [staffRoleId]);
    await command.execute(delegated, delegated.client);
    assert.equal(delegated.replyPayload.embeds.length, 1);
    assert.match(delegated.replyPayload.embeds[0].data.title, /Anti-Nuke Control Center/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
