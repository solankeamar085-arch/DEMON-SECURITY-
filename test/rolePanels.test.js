import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRolePanelService } from '../src/services/rolePanels.js';
import { createAutoRoleService } from '../src/services/autoRoles.js';
import { createLogChannelService } from '../src/services/logChannels.js';

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'demon-panels-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  return { db, close() { db.close(); rmSync(directory, { recursive: true, force: true }); } };
}

test('role panels persist per guild and published message metadata', () => {
  const ctx = setup();
  const service = createRolePanelService(ctx.db);
  const id = service.create({
    guildId: '20000000000000001', title: 'Choose roles', description: 'Click to toggle',
    creatorId: '30000000000000001',
    roles: [{ roleId: '40000000000000001', label: 'Member' }]
  });
  assert.equal(service.get(id, '50000000000000001'), null);
  assert.equal(service.get(id, '20000000000000001').roles.length, 1);
  assert.equal(service.setPublished(id, '20000000000000001', '60000000000000001', '70000000000000001'), true);
  assert.equal(service.list('20000000000000001')[0].message_id, '70000000000000001');
  assert.equal(service.remove(id, '20000000000000001'), true);
  assert.equal(service.get(id, '20000000000000001'), null);
  ctx.close();
});

test('auto-role configuration is isolated and can be disabled', () => {
  const ctx = setup();
  const service = createAutoRoleService(ctx.db);
  service.set('20000000000000001', '40000000000000001', '30000000000000001');
  assert.equal(service.get('20000000000000001').enabled, 1);
  assert.equal(service.get('50000000000000001'), null);
  assert.equal(service.disable('20000000000000001'), true);
  assert.equal(service.get('20000000000000001').enabled, 0);
  ctx.close();
});

test('log channels are stored independently by guild and category', () => {
  const ctx = setup();
  const service = createLogChannelService(ctx.db);
  service.set('20000000000000001', 'security', '60000000000000001', '30000000000000001');
  service.set('20000000000000001', 'members', '60000000000000002', '30000000000000001');
  assert.equal(service.get('20000000000000001', 'security').channel_id, '60000000000000001');
  assert.equal(service.get('50000000000000001', 'security'), null);
  assert.equal(service.list('20000000000000001').length, 2);
  assert.throws(() => service.set('20000000000000001', 'unknown', '60000000000000001', '30000000000000001'), /Invalid log type/);
  ctx.close();
});
