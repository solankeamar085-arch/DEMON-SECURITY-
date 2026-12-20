import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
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

test('roles setup opens an independent roles control center',()=>{
 const setup=rolesCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const directory=mkdtempSync(join(tmpdir(),'demon-roles-panel-')),db=createDatabase(join(directory,'test.sqlite'));
 try{
  const panel=buildRolesSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Roles Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.includes('demon:rolespanel:disable-autorole:support'));
  assert.ok(ids.includes('demon:rolespanel:autorole:support'));
  assert.ok(ids.includes('demon:rolespanel:staff-role:support'));
  assert.ok(ids.includes('demon:rolespanel:protect-role:support'));
 }finally{db.close();rmSync(directory,{recursive:true,force:true});}
});
