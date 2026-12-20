import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Events } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { registerSecurityListeners } from '../src/services/securityListeners.js';

test('anti-bot user and current-role whitelists suppress only matching bot joins', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const ownerId = '90000000000000001';
    const trustedRoleId = '60000000000000001';
    const roleBotId = '50000000000000001';
    const userBotId = '50000000000000002';
    const ordinaryBotId = '50000000000000003';

    service.setModule(guildId, 'anti_bot', true, ownerId);
    service.addWhitelist(guildId, trustedRoleId, 'role', 'anti_bot', ownerId);
    service.addWhitelist(guildId, userBotId, 'user', 'anti_bot', ownerId);
    registerSecurityListeners(client);

    const emitBotJoin = (botId, entryRoleIds = []) => client.emit(Events.GuildMemberAdd, {
      id: botId,
      guild: { id: guildId },
      user: { id: botId, bot: true, createdTimestamp: Date.now() - 86_400_000 },
      roles: { cache: new Map(entryRoleIds.map(id => [id, { id }])) }
    });

    emitBotJoin(roleBotId, [trustedRoleId]);
    emitBotJoin(userBotId);
    emitBotJoin(ordinaryBotId);
    emitBotJoin(roleBotId);

    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'bot_joined');
    assert.equal(incidents.length, 2, 'only the ordinary bot and role-whitelisted bot after role removal should alert');
    assert.deepEqual(new Set(incidents.map(row => row.actor_id)), new Set([ordinaryBotId, roleBotId]));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid user and current-role whitelists do not contribute to the join threshold', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antiraid-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const ownerId = '90000000000000001';
    const trustedRoleId = '60000000000000001';
    const roleMemberId = '50000000000000001';
    const userMemberId = '50000000000000002';
    const normalMembers = ['50000000000000003', '50000000000000004', '50000000000000005'];

    service.setModule(guildId, 'anti_raid', true, ownerId);
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 30, minAccountAgeHours: 24 }, ownerId);
    service.addWhitelist(guildId, trustedRoleId, 'role', 'anti_raid', ownerId);
    service.addWhitelist(guildId, userMemberId, 'user', 'anti_raid', ownerId);
    registerSecurityListeners(client);

    const emitJoin = (memberId, roleIds = []) => client.emit(Events.GuildMemberAdd, {
      id: memberId,
      guild: { id: guildId },
      user: { id: memberId, bot: false, createdTimestamp: Date.now() - 48 * 3_600_000 },
      roles: { cache: new Map(roleIds.map(id => [id, { id }])) }
    });

    emitJoin(roleMemberId, [trustedRoleId]);
    emitJoin(userMemberId);
    emitJoin(roleMemberId);
    let incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidents.length, 0, 'trusted joins should not count toward the raid threshold');

    emitJoin(roleMemberId);
    emitJoin(normalMembers[0]);
    emitJoin(normalMembers[1]);
    emitJoin(normalMembers[2]);
    incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidents.length, 1, 'removing the trusted role makes that member count again');
    assert.equal(JSON.parse(incidents[0].details_json).joinsInWindow, 3);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
