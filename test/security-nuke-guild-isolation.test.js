import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Events, AuditLogEvent } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { registerSecurityListeners } from '../src/services/securityListeners.js';

test('anti-nuke activity windows and cooldowns are isolated between guilds', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-guild-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';

    for (const guildId of [guildA, guildB]) {
      service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 30 }, actorId);
      service.setModule(guildId, 'anti_nuke', true, actorId);
    }
    registerSecurityListeners(client);

    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '80000000000000001',
      action: AuditLogEvent.ChannelDelete,
      executorId: actorId,
      targetId: '90000000000000001'
    }, { id: guildA });
    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '80000000000000002',
      action: AuditLogEvent.ChannelDelete,
      executorId: actorId,
      targetId: '90000000000000002'
    }, { id: guildB });

    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '80000000000000003',
      action: AuditLogEvent.ChannelDelete,
      executorId: actorId,
      targetId: '90000000000000003'
    }, { id: guildA });
    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '80000000000000004',
      action: AuditLogEvent.ChannelDelete,
      executorId: actorId,
      targetId: '90000000000000004'
    }, { id: guildB });

    const incidentsA = service.listIncidents(guildA, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');
    const incidentsB = service.listIncidents(guildB, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');
    assert.equal(incidentsA.length, 1);
    assert.equal(incidentsB.length, 1);
    assert.equal(incidentsA[0].actor_id, actorId);
    assert.equal(incidentsB[0].actor_id, actorId);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
