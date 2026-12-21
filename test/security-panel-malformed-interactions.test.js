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

function interaction(customId) {
  let response = null;
  const guild = {
    id: guildId, ownerId, name: 'Test Guild',
    members: { me: { permissions: { has: () => true } } }
  };
  return {
    customId, guildId, guild, user: { id: staffId },
    member: { id: staffId, guild, permissions: { has: () => false }, roles: { cache: new Map([[staffRoleId, {}]]) } },
    memberPermissions: { has: () => false }, deferred: false, replied: false,
    inGuild: () => true,
    isUserSelectMenu: () => false, isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false, isStringSelectMenu: () => false,
    isModalSubmit: () => true, isButton: () => false,
    fields: { getTextInputValue: name => ({ threshold: '6', window: '10' })[name] },
    reply: async payload => { response = payload; return payload; },
    followUp: async payload => { response = payload; return payload; },
    get response() { return response; }
  };
}

test('malformed security panel custom IDs are acknowledged without touching the database', async () => {
  const i = interaction('demon:securitypanel:antinuke');
  await handleSecuritySetupPanel(i, { database: null });
  assert.match(i.response.content, /invalid or expired/i);
});

test('unknown security panel modules are acknowledged without touching the database', async () => {
  const i = interaction('demon:securitypanel:unknown:config-modal');
  await handleSecuritySetupPanel(i, { database: null });
  assert.match(i.response.content, /not recognized/i);
});

test('unsupported security panel actions are acknowledged and do not change settings', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-action-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const before = createSecurityService(db).getNukeConfig(guildId);
    const i = interaction('demon:securitypanel:antinuke:unexpected-action');
    await handleSecuritySetupPanel(i, { database: db });
    assert.match(i.response.content, /not supported or has expired/i);
    assert.deepEqual(createSecurityService(db).getNukeConfig(guildId), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('valid security panel action on the wrong interaction type is acknowledged', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-type-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const i = interaction('demon:securitypanel:antinuke:toggle');
    i.isModalSubmit = () => true;
    await handleSecuritySetupPanel(i, { database: db });
    assert.match(i.response.content, /not supported or has expired/i);
    assert.equal(createSecurityService(db).isEnabled(guildId, 'anti_nuke'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security incident review menu closes only the selected guild incident', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-incident-review-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const service = createSecurityService(db);
    const incidentId = service.recordIncident({ guildId, type: 'test.review', severity: 'medium', actorId: staffId });
    let updatePayload = null;
    const i = interaction('demon:securitypanel:antinuke:close-incident');
    i.values = [String(incidentId)];
    i.isModalSubmit = () => false;
    i.isStringSelectMenu = () => true;
    i.update = async payload => { updatePayload = payload; return payload; };
    await handleSecuritySetupPanel(i, { database: db });
    assert.equal(service.listIncidents(guildId, { status: 'open' }).length, 0);
    assert.equal(service.listIncidents(guildId, { status: 'closed' })[0].id, incidentId);
    assert.match(updatePayload.content, /marked reviewed and closed/i);
    assert.equal(updatePayload.components.length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
