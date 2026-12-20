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

test('anti-nuke critical escalation cooldown expires at the exact 60-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-critical-cooldown-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 60 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    let sequence = 0;
    const emitAudit = () => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(90000000000000000n + BigInt(sequence)),
        action: AuditLogEvent.ChannelDelete,
        executorId: actorId,
        targetId: String(70000000000000000n + BigInt(sequence))
      }, { id: guildId });
    };
    const incidents = () => service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');

    emitAudit();
    emitAudit();
    emitAudit();
    emitAudit();
    let rows = incidents();
    assert.equal(rows.length, 2, 'threshold and first critical escalation should both be recorded');
    assert.equal(rows[0].severity, 'critical');
    assert.equal(rows[1].severity, 'high');

    now += 59_999;
    emitAudit();
    rows = incidents();
    assert.equal(rows.length, 2, 'critical escalation inside its cooldown should be suppressed');

    now += 1;
    emitAudit();
    rows = incidents();
    assert.equal(rows.length, 3, 'critical escalation should be allowed at exact 60-second boundary');
    assert.equal(rows[0].severity, 'critical');
    assert.equal(JSON.parse(rows[0].details_json).escalation, false,\n      'at the exact boundary the normal cooldown has also expired, so this is a fresh critical alert');
    assert.equal(rows[0].actor_id, actorId);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
