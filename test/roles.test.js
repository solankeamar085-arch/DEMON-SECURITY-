import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { PermissionsBitField } from 'discord.js';
import { createRoleService, inspectRole } from '../src/services/roles.js';
import rolesCommand from '../src/commands/roles/roles.js';
import { buildRolesSetupPanel } from '../src/services/rolesSetupPanel.js';

test('staff grants are guild-scoped, updateable, revocable, and ranked', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-roles-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const service = createRoleService(db);
  const guildId = '20000000000000001';
  const actorId = '30000000000000001';
  service.grantStaff({ guildId, subjectId: '40000000000000001', grantType: 'user', level: 'support', actorId });
  service.grantStaff({ guildId, subjectId: '40000000000000001', grantType: 'user', level: 'high', actorId });
  assert.equal(service.listStaff(guildId).length, 1);
  assert.equal(service.listStaff(guildId)[0].access_level, 'high');
  assert.equal(service.revokeStaff(guildId, '40000000000000001', 'user'), true);
  assert.equal(service.revokeStaff(guildId, '40000000000000001', 'user'), false);
  assert.equal(service.listStaff('50000000000000001').length, 0);
  assert.throws(() => service.grantStaff({ guildId, subjectId: '40000000000000001', grantType: 'user', level: 'owner', actorId }), /Invalid staff access level/);
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test('roles setup is a directory that points to independent feature panels', () => {
  const setup = rolesCommand.data.toJSON().options.find(option => option.name === 'setup');
  assert.ok(setup);
  assert.deepEqual(setup.options || [], []);

  const panel = buildRolesSetupPanel({ guild: { name: 'Test Server' } });
  assert.equal(panel.ephemeral, true);
  const embed = panel.embeds[0].toJSON();
  assert.equal(embed.title, 'DEMON • Role Features Directory');
  const fields = embed.fields.map(field => field.name + ' ' + field.value).join('\n');
  for (const command of ['/roles autorole setup', '/roles reactionrole setup', '/roles temprole setup', '/roles staff setup', '/protectedrole setup', '/roles rolepanel setup']) {
    assert.ok(fields.includes(command), 'missing independent setup command: ' + command);
  }
  assert.equal(panel.components, undefined);
});


test('role inspection flags additional elevated permissions as dangerous',()=>{
 const role={
  id:'40000000000000001',name:'Event Manager',hexColor:'#000000',position:4,managed:false,
  permissions:{toArray:()=>['ManageEvents'],has:flag=>flag===PermissionsBitField.Flags.ManageEvents}
 };
 const details=inspectRole(role);
 assert.deepEqual(details.dangerousPermissions,[PermissionsBitField.Flags.ManageEvents]);
});
