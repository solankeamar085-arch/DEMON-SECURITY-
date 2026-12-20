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

test('anti-webhook whitelist applies only to the configured module and currently held roles', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-webhook-whitelist-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    const userWhitelistedId = '50000000000000002';
    const ownerId = '90000000000000001';

    service.setModule(guildId, 'anti_webhook', true, ownerId);
    service.addWhitelist(guildId, roleId, 'role', 'anti_webhook', ownerId);
    service.addWhitelist(guildId, userWhitelistedId, 'user', 'anti_webhook', ownerId);
    registerSecurityListeners(client);

    const emitWebhook = (executorId, entryId, roles = []) => {
      const guild = {
        id: guildId,
        members: {
          cache: new Map([[executorId, {
            id: executorId,
            roles: { cache: new Map(roles.map(id => [id, { id }])) }
          }]])
        }
      };
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: entryId,
        action: AuditLogEvent.WebhookCreate,
        executorId,
        targetId: '70000000000000001'
      }, guild);
    };

    emitWebhook(actorId, '80000000000000001', [roleId]);
    assert.equal(
      service.listIncidents(guildId, { status: 'all', limit: 20 })
        .filter(row => row.incident_type === 'webhook_created').length,
      0,
      'a member currently holding the trusted role should be exempt'
    );

    emitWebhook(actorId, '80000000000000002', []);
    let incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'webhook_created');
    assert.equal(incidents.length, 1, 'a stale role whitelist must not exempt a member who no longer holds the role');

    emitWebhook(userWhitelistedId, '80000000000000003', []);
    incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'webhook_created');
    assert.equal(incidents.length, 1, 'a user whitelist should suppress that user independently');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
