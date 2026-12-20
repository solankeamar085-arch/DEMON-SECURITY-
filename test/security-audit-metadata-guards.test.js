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

test('audit listener ignores entries without an executor and safely records webhook entries without a target', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-audit-metadata-guards-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_webhook', true, actorId);
    registerSecurityListeners(client);

    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '91000000000000001',
      action: AuditLogEvent.WebhookCreate,
      targetId: '60000000000000001'
    }, { id: guildId });

    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '91000000000000002',
      action: AuditLogEvent.WebhookCreate,
      executorId: actorId,
      targetId: null
    }, { id: guildId });

    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'webhook_created');
    assert.equal(incidents.length, 1, 'an entry without executor identity must not be attributed to a member');
    assert.equal(incidents[0].actor_id, actorId);
    assert.equal(JSON.parse(incidents[0].details_json).targetId, null);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
