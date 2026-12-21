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

function modalInteraction(db, values) {
  let response = null;
  const guild = {
    id: guildId, ownerId, name: 'Test Guild',
    members: { me: { permissions: { has: () => true } } }
  };
  return {
    customId: 'demon:securitypanel:antinuke:config-modal',
    guildId, guild, user: { id: staffId },
    member: { id: staffId, guild, permissions: { has: () => false }, roles: { cache: new Map([[staffRoleId, {}]]) } },
    memberPermissions: { has: () => false }, deferred: false, replied: false,
    inGuild: () => true,
    isUserSelectMenu: () => false, isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false, isStringSelectMenu: () => false,
    isModalSubmit: () => true, isButton: () => false,
    fields: { getTextInputValue: name => {
      if (!Object.hasOwn(values, name)) throw new TypeError('Missing field: ' + name);
      return values[name];
    } },
    reply: async payload => { response = payload; return payload; },
    followUp: async payload => { response = payload; return payload; },
    get response() { return response; }
  };
}

test('security config modal rejects out-of-range numbers without changing saved configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-modal-range-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const before = createSecurityService(db).getNukeConfig(guildId);
    const interaction = modalInteraction(db, { threshold: '99', window: '10' });
    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(interaction.response.content, /threshold must be 2–15/);
    assert.deepEqual(createSecurityService(db).getNukeConfig(guildId), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security config modal handles a missing required field without saving partial settings', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-modal-missing-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const before = createSecurityService(db).getNukeConfig(guildId);
    const interaction = modalInteraction(db, { threshold: '6' });
    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(interaction.response.content, /Missing field: window/);
    assert.deepEqual(createSecurityService(db).getNukeConfig(guildId), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security config modal hides internal database errors and preserves saved configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-modal-db-error-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const service = createSecurityService(db);
    const before = service.getNukeConfig(guildId);
    db.exec(`CREATE TRIGGER fail_nuke_audit BEFORE INSERT ON audit_events
      WHEN NEW.event_type = 'security.nuke_config_changed'
      BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END;`);
    const interaction = modalInteraction(db, { threshold: '7', window: '20' });
    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(interaction.response.content, /internal error/i);
    assert.doesNotMatch(interaction.response.content, /simulated audit failure|SQLITE|constraint/i);
    assert.deepEqual(service.getNukeConfig(guildId), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
