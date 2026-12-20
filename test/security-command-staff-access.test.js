import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import securityCommand from '../src/commands/security/security.js';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { createSecurityService } from '../src/services/security.js';

const guildId = '20000000000000001';
const ownerId = '50000000000000001';
const actorId = '50000000000000002';
const trustedUserId = '50000000000000003';
const staffRoleId = '60000000000000001';

function interaction(db, { roleIds = [], discordManageGuild = false } = {}) {
  let replyPayload = null;
  return {
    client: { database: db },
    guildId,
    guild: { id: guildId, ownerId },
    user: { id: actorId },
    member: { roles: roleIds },
    memberPermissions: { has: () => discordManageGuild },
    inGuild: () => true,
    options: {
      getSubcommand: () => 'whitelist-add',
      getUser: () => ({ id: trustedUserId }),
      getRole: () => null,
      getString: () => 'anti_link'
    },
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('legacy security command permits HIGH delegated staff and denies SUPPORT-only staff', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-staff-access-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const roles = createRoleService(db);
    const security = createSecurityService(db);
    roles.grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });

    const high = interaction(db, { roleIds: [staffRoleId] });
    await securityCommand.execute(high, high.client);
    assert.match(high.replyPayload.content, /added to/);
    assert.equal(security.listWhitelist(guildId, { moduleKey: 'anti_link', limit: 10 }).length, 1);

    roles.grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'support', actorId: ownerId });
    const support = interaction(db, { roleIds: [staffRoleId] });
    await securityCommand.execute(support, support.client);
    assert.match(support.replyPayload.content, /Manage Server/);
    assert.equal(security.listWhitelist(guildId, { moduleKey: 'anti_link', limit: 10 }).length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
