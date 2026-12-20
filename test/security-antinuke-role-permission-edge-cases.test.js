import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { AuditLogEvent, Events, PermissionsBitField } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { registerSecurityListeners } from '../src/services/securityListeners.js';

function createFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-edge-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const client = new EventEmitter();
  client.database = db;
  const service = createSecurityService(db);
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  service.setModule(guildId, 'anti_nuke', true, actorId);
  registerSecurityListeners(client);
  return {
    client, service, guildId, actorId,
    close() {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  };
}

test('anti-nuke does not report dangerous role permissions that were removed', () => {
  const fixture = createFixture();
  try {
    const { client, service, guildId, actorId } = fixture;
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: '60000000000000001',
      changes: [{
        key: 'permissions',
        old: String(PermissionsBitField.Flags.Administrator | PermissionsBitField.Flags.ManageRoles),
        new: '0'
      }]
    }, { id: guildId });
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.equal(incidents.length, 0,
      'removing dangerous permissions is not a newly granted permission');
  } finally {
    fixture.close();
  }
});

test('anti-nuke records an unparsed role permission change without crashing the listener', () => {
  const fixture = createFixture();
  try {
    const { client, service, guildId, actorId } = fixture;
    assert.doesNotThrow(() => client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: '60000000000000002',
      changes: [{ key: 'permissions', old: '0', new: 'not-a-permission-bitfield' }]
    }, { id: guildId }));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'role_permission_change_unparsed');
    assert.ok(incident);
    assert.equal(incident.severity, 'medium');
    assert.equal(incident.actor_id, actorId);
    assert.equal(JSON.parse(incident.details_json).detectionOnly, true);
  } finally {
    fixture.close();
  }
});


test('anti-nuke detects dangerous permissions on newly created roles', () => {
  const fixture = createFixture();
  try {
    const { client, service, guildId, actorId } = fixture;
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleCreate,
      executorId: actorId,
      targetId: '60000000000000003',
      changes: [{
        key: 'permissions',
        new: String(PermissionsBitField.Flags.ManageWebhooks | PermissionsBitField.Flags.MentionEveryone)
      }]
    }, { id: guildId });
    const incident = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.ok(incident);
    assert.equal(incident.severity, 'high');
    assert.deepEqual(JSON.parse(incident.details_json).addedPermissions.sort(),
      ['ManageWebhooks', 'MentionEveryone'].sort());
    assert.equal(JSON.parse(incident.details_json).action, 'role_created');
  } finally {
    fixture.close();
  }
});
