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

test('anti-webhook cooldown expires at the exact 10-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-webhook-boundary-'));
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
    const targetId = '60000000000000001';
    service.setModule(guildId, 'anti_webhook', true, actorId);
    registerSecurityListeners(client);
    const guild = {
      id: guildId,
      members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) }
    };
    const emitUpdate = () => client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookUpdate, executorId: actorId, targetId
    }, guild);

    emitUpdate();
    now += 9_999;
    emitUpdate();
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'webhook_updated').length, 1,
    'repeat inside the cooldown must be suppressed');

    now += 1;
    emitUpdate();
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'webhook_updated');
    assert.equal(incidents.length, 2,
      'a repeat at exactly 10 seconds must be recorded again');
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
