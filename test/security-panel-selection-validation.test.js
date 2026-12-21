import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { handleSecuritySetupPanel } from '../src/services/securitySetupPanel.js';
import { createSecurityService } from '../src/services/security.js';

const guildId = '20000000000000001';
const ownerId = '50000000000000001';
const staffId = '50000000000000002';
const staffRoleId = '60000000000000001';
const selectedId = '70000000000000001';

function makeInteraction(db, action, kind, guildOverrides = {}) {
  let replyPayload = null;
  const guild = {
    id: guildId,
    ownerId,
    name: 'Test Guild',
    members: { fetch: async () => null, me: { permissions: { has: () => true } } },
    roles: { fetch: async () => null },
    channels: { fetch: async () => null },
    ...guildOverrides
  };
  return {
    customId: 'demon:securitypanel:antilink:' + action,
    guildId,
    guild,
    user: { id: staffId },
    member: {
      id: staffId,
      guild,
      permissions: { has: () => false },
      roles: { cache: new Map([[staffRoleId, {}]]) }
    },
    memberPermissions: { has: () => false },
    client: { database: db },
    values: [selectedId],
    deferred: false,
    replied: false,
    inGuild: () => true,
    isRoleSelectMenu: () => kind === 'role',
    isChannelSelectMenu: () => kind === 'channel',
    isUserSelectMenu: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    isButton: () => false,
    reply: async payload => { replyPayload = payload; return payload; },
    followUp: async payload => { replyPayload = payload; return payload; },
    update: async payload => { replyPayload = payload; return payload; },
    get replyPayload() { return replyPayload; }
  };
}

test('security panel rejects a role that was deleted before selection is processed', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-role-selection-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const interaction = makeInteraction(db, 'add-role', 'role');
    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(interaction.replyPayload.content, /normal, non-managed role/);
    assert.equal(createSecurityService(db).listWhitelist(guildId, { moduleKey: 'all' }).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security panel rejects a channel returned from another guild', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-channel-selection-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    createRoleService(db).grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'high', actorId: ownerId });
    const foreignGuildId = '20000000000000002';
    const interaction = makeInteraction(db, 'add-channel', 'channel', {
      channels: { fetch: async () => ({ id: selectedId, guild: { id: foreignGuildId }, type: 0 }) }
    });
    await handleSecuritySetupPanel(interaction, { database: db });
    assert.match(interaction.replyPayload.content, /text or announcement channel/);
    assert.equal(createSecurityService(db).listChannelWhitelist(guildId, { moduleKey: 'all' }).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
