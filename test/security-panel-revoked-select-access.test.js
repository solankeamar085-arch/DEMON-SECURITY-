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
const staffRoleId = '60000000000000001';
const selectedRoleId = '60000000000000002';

test('revoked HIGH staff cannot add a whitelist role through an already-open select menu', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-revoked-select-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const roles = createRoleService(db);
    roles.grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    assert.equal(roles.revokeStaff(guildId, staffRoleId, 'role'), true);

    let response = null;
    let fetched = false;
    const guild = {
      id: guildId, ownerId, name: 'Test Guild',
      members: { me: { permissions: { has: () => true } } },
      roles: { fetch: async () => { fetched = true; return { id: selectedRoleId, managed: false, guild: { id: guildId } }; } }
    };
    const interaction = {
      customId: 'demon:securitypanel:antilink:add-role',
      guildId, guild, user: { id: staffId }, memberPermissions: { has: () => false },
      member: { id: staffId, guild, permissions: { has: () => false }, roles: { cache: new Map([[staffRoleId, {}]]) } },
      client: { database: db }, values: [selectedRoleId], deferred: false, replied: false,
      inGuild: () => true, isUserSelectMenu: () => false, isRoleSelectMenu: () => true,
      isChannelSelectMenu: () => false, isStringSelectMenu: () => false,
      isModalSubmit: () => false, isButton: () => false,
      reply: async payload => { response = payload; return payload; },
      followUp: async payload => { response = payload; return payload; }
    };

    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(response.content, /Manage Server permission/);
    assert.equal(fetched, false);
    assert.equal(createSecurityService(db).listWhitelist(guildId, { moduleKey: 'all' }).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
