import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SETUP_CATEGORIES, default as setupCommand, handleSetupInteraction } from '../src/commands/setup/setup.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { createRoleService } from '../src/services/roles.js';

test('setup center exposes distinct feature categories in one interactive menu', async () => {
  const keys = SETUP_CATEGORIES.map(item => item.key);
  assert.equal(keys.length, 24);
  assert.equal(new Set(keys).size, keys.length);
  let payload;
  const interaction = {
    user: { id: '20000000000000001' },
    guild: { id: '30000000000000001', ownerId: '20000000000000001', name: 'Test Server' },
    guildId: '30000000000000001',
    memberPermissions: { has: () => false },
    inGuild: () => true,
    reply: async value => { payload = value; }
  };
  await setupCommand.execute(interaction, {});
  assert.equal(payload.ephemeral, true);
  assert.equal(payload.components[0].components[0].options.length, 24);
  assert.equal(payload.components[1].components[0].data.label, 'Auto Setup • Logs');
  assert.equal(payload.embeds[0].data.title, 'DEMON • Setup Center');
});

test('setup center security toggle persists only the selected guild module', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-setup-center-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const client = { database: db };
  let updated;
  const interaction = {
    customId: 'demon:setup:toggle:anti_nuke',
    user: { id: actorId },
    guild: { id: guildId, ownerId: actorId, name: 'Test Server' },
    guildId,
    memberPermissions: { has: () => false },
    inGuild: () => true,
    isButton: () => true,
    isStringSelectMenu: () => false,
    update: async value => { updated = value; },
    reply: async value => { throw new Error(value.content); }
  };
  try {
    assert.equal(createSecurityService(db).isEnabled(guildId, 'anti_nuke'), false);
    assert.equal(await handleSetupInteraction(interaction, client), true);
    assert.equal(createSecurityService(db).isEnabled(guildId, 'anti_nuke'), true);
    assert.equal(createSecurityService(db).isEnabled('40000000000000001', 'anti_nuke'), false);
    assert.equal(updated.embeds[0].data.title, 'DEMON • Anti-Nuke Setup');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('role setup controls protect roles and delegate a selected staff tier', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const roleId = '40000000000000001';
  const role = { id: roleId, managed: false };
  const guild = {
    id: guildId, ownerId: actorId, name: 'Test Server',
    roles: { fetch: async id => id === roleId ? role : null }
  };
  const client = { database: db };
  const base = {
    user: { id: actorId }, guild, guildId,
    memberPermissions: { has: () => false }, inGuild: () => true,
    reply: async value => { throw new Error(value.content); }
  };
  try {
    const protect = { ...base, customId: 'demon:setup:role:protect', values: [roleId], isRoleSelectMenu: () => true, isButton: () => false, isStringSelectMenu: () => false, update: async () => {} };
    await handleSetupInteraction(protect, client);
    assert.equal(createRoleService(db).isRoleProtected(guildId, roleId), true);

    const chooseStaffRole = { ...base, customId: 'demon:setup:staff:select', values: [roleId], isRoleSelectMenu: () => true, isButton: () => false, isStringSelectMenu: () => false, update: async () => {} };
    await handleSetupInteraction(chooseStaffRole, client);

    const chooseTier = { ...base, customId: 'demon:setup:staff:tier:'+roleId, values: ['moderator'], isRoleSelectMenu: () => false, isButton: () => false, isStringSelectMenu: () => true, update: async () => {} };
    await handleSetupInteraction(chooseTier, client);
    assert.equal(createRoleService(db).listStaff(guildId).some(row => row.subject_id === roleId && row.access_level === 'moderator'), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
