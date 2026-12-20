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

test('anti-nuke activity cooldown expires at the exact 60-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antinuke-cooldown-boundary-'));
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
    service.setNukeConfig(guildId, { threshold: 5, windowSeconds: 60 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    let sequence = 0;
    const emitAudit = () => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(70000000000000000n + BigInt(sequence)),
        action: AuditLogEvent.ChannelDelete,
        executorId: actorId,
        targetId: String(80000000000000000n + BigInt(sequence))
      }, guild);
    };
    const countIncidents = () => service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length;

    for (let i = 0; i < 5; i += 1) emitAudit();
    assert.equal(countIncidents(), 1, 'first threshold crossing should alert');

    now += 59_999;
    emitAudit();
    assert.equal(countIncidents(), 1, 'activity alert inside 60-second cooldown should be suppressed');

    now += 1;
    emitAudit();
    assert.equal(countIncidents(), 2, 'activity alert should be allowed at exact 60-second boundary');
    const latest = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'suspicious_admin_activity');
    assert.equal(latest.severity, 'high');
    assert.equal(JSON.parse(latest.details_json).actionsInWindow, 7);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
