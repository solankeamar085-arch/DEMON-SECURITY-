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

test('anti-webhook cooldowns are isolated between guilds', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-webhook-guild-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';
    const targetId = '60000000000000001';

    for (const guildId of [guildA, guildB]) {
      service.setModule(guildId, 'anti_webhook', true, actorId);
    }
    registerSecurityListeners(client);

    const emitWebhookUpdate = (guildId, entryId) => {
      const guild = {
        id: guildId,
        members: {
          cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]])
        }
      };
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: entryId,
        action: AuditLogEvent.WebhookUpdate,
        executorId: actorId,
        targetId
      }, guild);
    };

    emitWebhookUpdate(guildA, '80000000000000001');
    emitWebhookUpdate(guildB, '80000000000000002');

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
        .filter(row => row.incident_type === 'webhook_updated');
      assert.equal(incidents.length, 1, `expected one independent alert in guild ${guildId}`);
      assert.equal(incidents[0].actor_id, actorId);
      assert.equal(JSON.parse(incidents[0].details_json).targetId, targetId);
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
