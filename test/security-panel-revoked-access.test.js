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

function makeInteraction(db, customId, type, roleIds = [roleId]) {
  let replyPayload = null;
  return {
    client: { database: db },
    customId,
    guildId,
    guild: { id: guildId, ownerId, name: 'Test Guild', members: { me: { permissions: { has: () => true } } } },
    user: { id: staffId },
    member: { roles: roleIds },
    memberPermissions: { has: () => false },
    values: [],
    inGuild: () => true,
    isButton: () => type === 'button',
    isUserSelectMenu: () => type === 'user',
    isRoleSelectMenu: () => type === 'role',
    isChannelSelectMenu: () => type === 'channel',
    isStringSelectMenu: () => type === 'select',
    isModalSubmit: () => type === 'modal',
    reply: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('revoked delegated staff cannot toggle a security module from an already-open panel', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-revoked-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const roles = createRoleService(db);
    const security = createSecurityService(db);
    roles.grantStaff({ guildId, subjectId: roleId, grantType: 'role', level: 'high', actorId: ownerId });
    roles.revokeStaff(guildId, roleId, 'role');

    const i = makeInteraction(db, 'demon:securitypanel:antinuke:toggle', 'button');
    await handleSecuritySetupPanel(i, { database: db });
    assert.match(i.replyPayload.content, /Manage Server/);
    assert.equal(security.isEnabled(guildId, 'anti_nuke'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('revoked delegated staff cannot change detection settings through a stale modal', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-modal-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const roles = createRoleService(db);
    const security = createSecurityService(db);
    roles.grantStaff({ guildId, subjectId: roleId, grantType: 'role', level: 'high', actorId: ownerId });
    const before = security.getNukeConfig(guildId);
    roles.revokeStaff(guildId, roleId, 'role');

    const i = makeInteraction(db, 'demon:securitypanel:antinuke:config-modal', 'modal');
    i.fields = { getTextInputValue: name => name === 'threshold' ? '2' : '5' };
    await handleSecuritySetupPanel(i, { database: db });
    assert.match(i.replyPayload.content, /Manage Server/);
    assert.deepEqual(security.getNukeConfig(guildId), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
