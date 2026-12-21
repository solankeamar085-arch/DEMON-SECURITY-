import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { createSecurityService } from '../src/services/security.js';
import { handleSecuritySetupPanel } from '../src/services/securitySetupPanel.js';

const guildId = '20000000000000001';
const ownerId = '50000000000000001';
const staffId = '50000000000000002';
const roleId = '60000000000000001';
const targetId = '50000000000000003';

function makeInteraction(db, memberResult) {
  let replyPayload = null;
  let updatePayload = null;
  return {
    client: { database: db },
    customId: 'demon:securitypanel:antinuke:add-user',
    guildId,
    guild: {
      id: guildId, ownerId, name: 'Test Guild',
      members: {
        me: { permissions: { has: () => true } },
        fetch: async id => id === targetId ? memberResult : null
      }
    },
    user: { id: staffId },
    member: { roles: [roleId] },
    memberPermissions: { has: () => false },
    values: [targetId],
    inGuild: () => true,
    isUserSelectMenu: () => true,
    isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    isButton: () => false,
    reply: async payload => { replyPayload = payload; return payload; },
    update: async payload => { updatePayload = payload; return payload; },
    followUp: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; },
    get updatePayload() { return updatePayload; }
  };
}

test('security panel refuses to whitelist a user who is not a current guild member', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-user-membership-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: roleId, grantType: 'role', level: 'high', actorId: ownerId });
    const security = createSecurityService(db);
    const i = makeInteraction(db, null);
    await handleSecuritySetupPanel(i, { database: db });
    assert.match(i.replyPayload.content, /current member/);
    assert.equal(security.listWhitelist(guildId, { moduleKey: 'anti_nuke' }).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security panel accepts and stores a verified current guild member', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-user-membership-valid-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: roleId, grantType: 'role', level: 'high', actorId: ownerId });
    const security = createSecurityService(db);
    const member = { id: targetId, guild: { id: guildId } };
    const i = makeInteraction(db, member);
    await handleSecuritySetupPanel(i, { database: db });
    assert.equal(i.replyPayload, null);
    assert.ok(i.updatePayload);
    assert.equal(security.listWhitelist(guildId, { moduleKey: 'anti_nuke' })[0].subject_id, targetId);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
