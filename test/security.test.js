import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('security modules default off, can be changed per guild, and incidents are isolated', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createSecurityService(db);
  const guildA = '20000000000000001';
  const guildB = '40000000000000001';
  const actor = '50000000000000001';

  assert.equal(service.isEnabled(guildA, 'anti_nuke'), false);
  service.setModule(guildA, 'anti_nuke', true, actor);
  assert.equal(service.isEnabled(guildA, 'anti_nuke'), true);
  assert.equal(service.isEnabled(guildB, 'anti_nuke'), false);
  service.recordIncident({ guildId: guildA, type: 'test_detection', severity: 'high', actorId: actor, details: { count: 3 } });
  assert.equal(service.getOverview(guildA).incidents.length, 1);
  assert.equal(service.getOverview(guildB).incidents.length, 0);\n  const incidentId = service.getOverview(guildA).incidents[0].id;\n  assert.equal(service.listIncidents(guildA, { status: 'open' }).length, 1);\n  assert.equal(service.closeIncident(guildA, incidentId, actor), true);\n  assert.equal(service.closeIncident(guildA, incidentId, actor), false);\n  assert.equal(service.listIncidents(guildA, { status: 'open' }).length, 0);\n  assert.equal(service.listIncidents(guildA, { status: 'closed' }).length, 1);
  assert.throws(() => service.setModule(guildA, 'not_a_module', true, actor), /Unknown security module/);\n  assert.throws(() => service.recordIncident({ guildId: guildA, type: 'bad', severity: 'urgent' }), /Invalid incident severity/);

  db.close();
  rmSync(directory, { recursive: true, force: true });
});
