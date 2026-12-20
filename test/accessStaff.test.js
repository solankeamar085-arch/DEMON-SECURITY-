import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import { hasGuildPermission, hasInteractionPermission, getStaffLevel } from '../src/services/access.js';
import banCommand from '../src/commands/moderation/ban.js';
import kickCommand from '../src/commands/moderation/kick.js';
import modlogCommand from '../src/commands/moderation/modlog.js';
import purgeCommand from '../src/commands/moderation/purge.js';
import timeoutCommand from '../src/commands/moderation/timeout.js';
import unbanCommand from '../src/commands/moderation/unban.js';
import untimeoutCommand from '../src/commands/moderation/untimeout.js';
import warnconfigCommand from '../src/commands/moderation/warnconfig.js';
import warningsCommand from '../src/commands/moderation/warnings.js';
import autoModCommand from '../src/commands/moderation/automod.js';
import scanCommand from '../src/commands/security/scan.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createRoleService} from '../src/services/roles.js';

function makeMember(id, roleIds = []) {
  return {
    id,
    guild: { id: '20000000000000001', ownerId: '10000000000000001' },
    permissions: { has: required => required.every(() => false) },
    roles: { cache: new Map(roleIds.map(roleId => [roleId, {}])) }
  };
}
function database(rows) {
  return { prepare: () => ({ all: () => rows }) };
}

test('moderator staff grant can use moderation permissions but not server configuration', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'moderator' }]);
  assert.equal(hasGuildPermission(member, 'BanMembers', db), true);
  assert.equal(hasGuildPermission(member, 'ModerateMembers', db), true);
  assert.equal(hasGuildPermission(member, 'ManageGuild', db), false);
});
test('high staff can manage guild and moderation but never receives Administrator', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'high' }]);
  assert.equal(hasGuildPermission(member, 'ManageGuild', db), true);
  assert.equal(hasGuildPermission(member, 'ManageMessages', db), true);
  assert.equal(hasGuildPermission(member, 'Administrator', db), false);
});
test('support grant does not bypass Discord permission checks', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'support' }]);
  assert.equal(getStaffLevel(member, db), 'support');
  assert.equal(hasGuildPermission(member, 'BanMembers', db), false);
});
test('matching role grant resolves staff level', () => {
  const member = makeMember('30000000000000001', ['40000000000000001']);
  const db = database([{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'moderator' }]);
  assert.equal(getStaffLevel(member, db), 'moderator');
});

test('interaction permission helper normalizes raw Discord member role arrays for delegated staff', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'high' }]);
  const interaction = {
    user: { id: member.id },
    guild: member.guild,
    member: { roles: ['40000000000000001'], permissions: '0' },
    memberPermissions: { has: () => false }
  };
  assert.equal(hasInteractionPermission(interaction, 'ManageGuild', db), true);
  assert.equal(hasInteractionPermission(interaction, 'ManageMessages', db), true);
  assert.equal(hasInteractionPermission(interaction, 'Administrator', db), false);
});

test('commands using delegated staff permissions remain visible and enforce access at runtime', () => {
  const delegatedCommands = [banCommand, kickCommand, modlogCommand, purgeCommand, timeoutCommand, unbanCommand, untimeoutCommand, warnconfigCommand, warningsCommand, autoModCommand, scanCommand];
  for (const command of delegatedCommands) {
    assert.ok(!command.data.toJSON().default_member_permissions, command.data.name + ' should not hide itself from delegated DEMON staff');
  }
});

test('delegated staff permissions map real Discord permission bitfields to named access levels', () => {
  const member = makeMember('30000000000000001', ['40000000000000001']);
  const db = database([{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'high' }]);
  assert.equal(hasGuildPermission(member, PermissionsBitField.Flags.ManageGuild, db), true);
  assert.equal(hasGuildPermission(member, PermissionsBitField.Flags.ManageMessages, db), true);
  assert.equal(hasGuildPermission(member, PermissionsBitField.Flags.Administrator, db), false);
  assert.equal(hasGuildPermission(member, PermissionsBitField.Flags.ManageRoles, db), false);
  assert.equal(hasGuildPermission(member, PermissionsBitField.Flags.ManageChannels, db), false);
});


test('ban command honors delegated moderator access when target is not a current member',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ban-staff-')),db=createDatabase(join(dir,'test.sqlite'));
 const guildId='20000000000000001',actorId='30000000000000001',targetId='40000000000000001';
 createRoleService(db).grantStaff({guildId,subjectId:actorId,grantType:'user',level:'moderator',actorId:'10000000000000001'});
 let banned=false,replies=[];
 const member={
  id:actorId,guild:{id:guildId,ownerId:'10000000000000001'},
  permissions:{has:()=>false},roles:{cache:new Map()}
 };
 const interaction={
  client:{database:db},user:{id:actorId},guildId,
  guild:{id:guildId,ownerId:'10000000000000001',members:{
   async fetch(){return null;},
   async ban(id){assert.equal(id,targetId);banned=true;}
  }},
  member,memberPermissions:{has:()=>false},
  inGuild:()=>true,deferred:false,replied:false,
  options:{
   getUser(){return {id:targetId};},
   getString(){return null;},
   getInteger(){return null;}
  },
  async deferReply(){this.deferred=true;},
  async reply(payload){replies.push(payload);this.replied=true;},
  async editReply(payload){replies.push(payload);}
 };
 try{
  await banCommand.execute(interaction,{database:db});
  assert.equal(banned,true,'delegated moderator should be able to ban an absent user');
  assert.match(String(replies.at(-1)),/Ban successful/);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
