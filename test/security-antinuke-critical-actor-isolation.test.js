import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { AuditLogEvent, Events } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { registerSecurityListeners } from '../src/services/securityListeners.js';

test('anti-nuke critical escalation cooldowns are isolated between actors', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-critical-actor-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorA = '50000000000000001';
    const actorB = '50000000000000002';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 60 }, actorA);
    service.setModule(guildId, 'anti_nuke', true, actorA);
    registerSecurityListeners(client);
    let sequence = 0;
    const emitAudit = actorId => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(90000000000000000n + BigInt(sequence)),
        action: AuditLogEvent.ChannelDelete,
        executorId: actorId,
        targetId: String(70000000000000000n + BigInt(sequence))
      }, { id: guildId });
    };
    for (let i = 0; i < 4; i += 1) emitAudit(actorA);
    for (let i = 0; i < 4; i += 1) emitAudit(actorB);

    const rows = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');
    assert.equal(rows.length, 4, 'each actor should receive one high alert and one critical escalation');
    const criticalRows = rows.filter(row => row.severity === 'critical');
    const highRows = rows.filter(row => row.severity === 'high');
    assert.equal(criticalRows.length, 2);
    assert.equal(highRows.length, 2);
    assert.deepEqual(new Set(criticalRows.map(row => row.actor_id)), new Set([actorA, actorB]));
    assert.deepEqual(new Set(highRows.map(row => row.actor_id)), new Set([actorA, actorB]));
    assert.ok(criticalRows.every(row => JSON.parse(row.details_json).escalation === true));
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
