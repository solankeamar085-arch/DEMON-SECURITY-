import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRolePanelService, isSelfAssignableRole, canBotManageRole, canManageRoleTarget, handleRolePanelButton, deletePublishedRolePanelMessage, commitRolePanelPublication } from '../src/services/rolePanels.js';
import { createAutoRoleService, registerAutoRoleListener } from '../src/services/autoRoles.js';
import { createLogChannelService } from '../src/services/logChannels.js';
import { createRoleService } from '../src/services/roles.js';
import autoRoleCommand from '../src/commands/roles/autorole.js';
import { buildAutoRoleSetupPanel, handleAutoRoleSetupPanel } from '../src/services/autoRoleSetupPanel.js';
import rolePanelCommand from '../src/commands/roles/rolepanel.js';
import { buildRolePanelSetupPanel } from '../src/services/rolePanelSetupPanel.js';
import reactionRoleCommand from '../src/commands/roles/reactionrole.js';
import { createReactionRoleService } from '../src/services/reactionRoles.js';
import { buildReactionRoleSetupPanel, handleReactionRoleSetupPanel } from '../src/services/reactionRoleSetupPanel.js';
import temporaryRoleCommand from '../src/commands/roles/temprole.js';
import { createTemporaryRoleService } from '../src/services/temporaryRoles.js';
import { buildTemporaryRoleSetupPanel, handleTemporaryRoleSetupPanel } from '../src/services/temporaryRoleSetupPanel.js';
import staffCommand from '../src/commands/roles/staff.js';
import { buildStaffSetupPanel } from '../src/services/staffSetupPanel.js';
import protectedRoleCommand from '../src/commands/roles/protectedrole.js';
import { buildProtectedRoleSetupPanel } from '../src/services/protectedRoleSetupPanel.js';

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

test('role panel configured roles can be replaced without crossing guild boundaries', () => {
  const ctx = setup();
  try {
    const service = createRolePanelService(ctx.db);
    const guildId = '20000000000000001';
    const id = service.create({ guildId, title: 'Choose roles', description: 'Pick', creatorId: '30000000000000001', roles: [{ roleId: '40000000000000001', label: 'Member' }] });
    assert.equal(service.updateRoles(id, '50000000000000001', [{ roleId: '40000000000000002', label: 'Wrong guild' }]), false);
    assert.deepEqual(service.get(id, guildId).roles, [{ role_id: '40000000000000001', label: 'Member' }]);
    assert.equal(service.updateRoles(id, guildId, [{ roleId: '40000000000000002', label: 'Verified' }, { roleId: '40000000000000003', label: 'Events' }]), true);
    assert.deepEqual(service.get(id, guildId).roles, [{ role_id: '40000000000000002', label: 'Verified' }, { role_id: '40000000000000003', label: 'Events' }]);
    assert.throws(() => service.updateRoles(id, guildId, []), /1–5 roles/);
    assert.throws(() => service.updateRoles(id, guildId, [{ roleId: '40000000000000002', label: 'One' }, { roleId: '40000000000000002', label: 'Duplicate' }]), /unique and valid/);
  } finally { ctx.close(); }
});

test('role panel builder updates only the matching guild panel text', () => {
  const ctx = setup();
  try {
    const service = createRolePanelService(ctx.db);
    const id = service.create({ guildId: '20000000000000001', title: 'Old title', description: 'Old text', creatorId: '30000000000000001', roles: [{ roleId: '40000000000000001', label: 'Member' }] });
    assert.equal(service.updateDetails(id, '50000000000000001', 'Wrong guild', 'No update'), false);
    assert.equal(service.updateDetails(id, '20000000000000001', 'New title', 'New instructions'), true);
    const updated = service.get(id, '20000000000000001');
    assert.equal(updated.title, 'New title');
    assert.equal(updated.description, 'New instructions');
    assert.equal(updated.roles.length, 1);
  } finally { ctx.close(); }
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

test('protected roles are isolated by guild, auditable and cannot be self-assigned', () => {
  const ctx = setup();
  const service = createRoleService(ctx.db);
  const guildId = '20000000000000001';
  const roleId = '40000000000000001';
  service.protectRole(guildId, roleId, 'Staff-only role', '30000000000000001');
  assert.equal(service.isRoleProtected(guildId, roleId), true);
  assert.equal(service.isRoleProtected('50000000000000001', roleId), false);
  assert.equal(service.listProtectedRoles(guildId)[0].reason, 'Staff-only role');
  const role = { id: roleId, guild: { id: guildId }, managed: false, position: 2, permissions: { has: () => false } };
  const bot = { roles: { highest: { position: 10 } } };
  assert.equal(isSelfAssignableRole(role, bot, ctx.db), false);
  assert.equal(service.unprotectRole(guildId, roleId, '30000000000000001'), true);
  assert.equal(isSelfAssignableRole(role, bot, ctx.db), true);
  const audit = ctx.db.prepare("SELECT event_type FROM audit_events WHERE guild_id=? ORDER BY id").all(guildId);
  assert.deepEqual(audit.map(row => row.event_type), ['role.protected', 'role.unprotected']);
  ctx.close();
});

test('AutoRole setup panel refuses role selection when the bot lacks Manage Roles', async () => {
  const ctx = setup();
  try {
    const guildId = '20000000000000001';
    const role = {
      id: '40000000000000001', name: 'Member', guild: { id: guildId },
      managed: false, position: 2, permissions: { has: () => false }
    };
    let response;
    const interaction = {
      inGuild: () => true,
      isRoleSelectMenu: () => true,
      customId: 'demon:autorolesetup:select',
      values: [role.id],
      guildId,
      user: { id: '30000000000000001' },
      memberPermissions: { has: () => true },
      guild: {
        roles: { fetch: async () => role },
        members: {
          fetchMe: async () => ({ permissions: { has: () => false }, roles: { highest: { position: 10 } } }),
          fetch: async id => ({ id, guild: { id: guildId }, roles: { highest: { position: 5 } } })
        }
      },
      reply: async value => { response = value; }
    };
    await handleAutoRoleSetupPanel(interaction, { database: ctx.db });
    assert.match(response.content, /unavailable or unsafe/i);
    assert.equal(createAutoRoleService(ctx.db).get(guildId), null);
  } finally { ctx.close(); }
});

test('role panel button refuses assignment when bot lacks Manage Roles', async () => {
  const ctx = setup();
  try {
    const guildId = '20000000000000001';
    const roleId = '40000000000000001';
    const panelId = createRolePanelService(ctx.db).create({
      guildId, title: 'Roles', description: 'Choose', creatorId: '30000000000000001',
      roles: [{ roleId, label: 'Member' }]
    });
    let response;
    const role = { id: roleId, guild: { id: guildId }, managed: false, position: 2, permissions: { has: () => false } };
    const interaction = {
      customId: 'demon:rp:' + panelId + ':' + roleId,
      guildId, user: { id: '50000000000000001' },
      inGuild: () => true,
      guild: {
        roles: { fetch: async () => role },
        members: { fetchMe: async () => ({ permissions: { has: () => false }, roles: { highest: { position: 10 } } }) }
      },
      deferReply: async () => {},
      editReply: async value => { response = value; }
    };
    assert.equal(await handleRolePanelButton(interaction, ctx.db), true);
    assert.match(response, /DEMON needs Manage Roles/);
  } finally { ctx.close(); }
});

test('AutoRole has an independent setup command and private control panel', async () => {
  const ctx = setup();
  try {
    const commandJson = autoRoleCommand.data.toJSON();
    assert.ok(commandJson.options.some(option => option.name === 'setup' && option.type === 1));
    let response;
    const interaction = {
      inGuild: () => true,
      guildId: '20000000000000001',
      guild: { name: 'Test Guild', roles: { cache: new Map() } },
      memberPermissions: { has: () => true },
      options: { getSubcommand: () => 'setup' },
      reply: async value => { response = value; }
    };
    await autoRoleCommand.execute(interaction, { database: ctx.db });
    assert.equal(response.ephemeral, true);
    assert.equal(response.embeds[0].data.title, 'DEMON • AutoRole Control Center');
    assert.equal(response.components.length, 2);
    assert.equal(response.components[0].toJSON().components[0].custom_id, 'demon:autorolesetup:select');
    assert.equal(typeof buildAutoRoleSetupPanel, 'function');
  } finally { ctx.close(); }
});


test('self-service role panel lets a member remove a role protected after it was granted', async () => {
  const ctx = setup();
  try {
    const guildId = '20000000000000001', roleId = '40000000000000001';
    const protectedRoles = createRoleService(ctx.db);
    protectedRoles.protectRole(guildId, roleId, 'Owner-only role', '30000000000000001');
    const panelId = createRolePanelService(ctx.db).create({
      guildId, title: 'Roles', description: 'Choose', creatorId: '30000000000000001',
      roles: [{ roleId, label: 'Member' }]
    });
    let removed = 0, response;
    const role = { id: roleId, guild: { id: guildId }, managed: false, position: 2, name: 'Member', permissions: { has: () => false } };
    const member = { roles: { cache: { has: id => id === roleId }, remove: async () => { removed++; } } };
    const bot = { permissions: { has: () => true }, roles: { highest: { position: 10 } } };
    const interaction = {
      customId: 'demon:rp:' + panelId + ':' + roleId, guildId, user: { id: '50000000000000001' },
      inGuild: () => true,
      guild: { roles: { fetch: async () => role }, members: { fetchMe: async () => bot, fetch: async () => member } },
      deferReply: async () => {}, editReply: async value => { response = value; }
    };
    assert.equal(await handleRolePanelButton(interaction, ctx.db), true);
    assert.equal(removed, 1);
    assert.match(response, /Removed/);
    assert.equal(isSelfAssignableRole(role, bot, ctx.db), false);
    assert.equal(canBotManageRole(role, bot), true);
  } finally { ctx.close(); }
});

test('Role Panel has an independent setup command and private review panel', async () => {
 const ctx=setup();
 try {
  const json=rolePanelCommand.data.toJSON();
  assert.ok(json.options.some(option=>option.name==='setup'&&option.type===1));
  const interaction={inGuild:()=>true,guildId:'20000000000000001',user:{id:'30000000000000001'},guild:{name:'Test Guild'},memberPermissions:{has:()=>true}};
  const panel=buildRolePanelSetupPanel(interaction,{database:ctx.db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].data.title,'DEMON • Role Panel Control Center');
  assert.match(panel.embeds[0].data.fields[3].value,/Select up to 5 roles|Select 1–5 roles|Create Draft/i);
  assert.equal(panel.components.length,3);
  assert.equal(panel.components[0].toJSON().components[0].type,6);
  assert.equal(panel.components[1].toJSON().components[0].disabled,true);
  assert.equal(typeof buildRolePanelSetupPanel,'function');
 } finally {ctx.close();}
});

test('ReactionRole has an independent setup panel and removes only the selected mapping', async () => {
 const ctx=setup();
 try {
  const guildId='20000000000000001';
  const service=createReactionRoleService(ctx.db);
  service.add({guildId,channelId:'60000000000000001',messageId:'70000000000000001',emojiKey:'🔥',emojiDisplay:'🔥',roleId:'40000000000000001',actorId:'30000000000000001'});
  const json=reactionRoleCommand.data.toJSON();
  assert.ok(json.options.some(option=>option.name==='setup'&&option.type===1));
  const interaction={inGuild:()=>true,guildId,guild:{name:'Test Guild'},memberPermissions:{has:()=>true}};
  const client={database:ctx.db};
  const panel=buildReactionRoleSetupPanel(interaction,client);
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].data.title,'DEMON • ReactionRole Control Center');
  assert.equal(panel.components.length,2);
  const selectInteraction={
   ...interaction,customId:'demon:reactionrolesetup:select',values:['0'],
   isStringSelectMenu:()=>true,isButton:()=>false,
   update:async value=>{selectInteraction.response=value;}
  };
  await handleReactionRoleSetupPanel(selectInteraction,client);
  assert.equal(selectInteraction.response.components[1].toJSON().components[0].disabled,false);
  const removeId=selectInteraction.response.components[1].toJSON().components[0].custom_id;
  const removeInteraction={
   ...interaction,customId:removeId,isButton:()=>true,isStringSelectMenu:()=>false,
   update:async value=>{removeInteraction.response=value;}
  };
  await handleReactionRoleSetupPanel(removeInteraction,client);
  assert.equal(service.list(guildId).length,0);
 } finally {ctx.close();}
});

test('TemporaryRole has an independent setup command and private assignment panel', () => {
 const ctx=setup();
 try {
  const guildId='20000000000000001';
  createTemporaryRoleService(ctx.db).add({guildId,userId:'50000000000000001',roleId:'40000000000000001',expiresAt:Date.now()+60000,actorId:'30000000000000001',reason:'Test'});
  const json=temporaryRoleCommand.data.toJSON();
  assert.ok(json.options.some(option=>option.name==='setup'&&option.type===1));
  const interaction={inGuild:()=>true,guildId,guild:{name:'Test Guild'},memberPermissions:{has:()=>true}};
  const panel=buildTemporaryRoleSetupPanel(interaction,{database:ctx.db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].data.title,'DEMON • TemporaryRole Control Center');
  assert.equal(panel.components.length,2);
  assert.equal(panel.components[1].toJSON().components[0].disabled,true);
  assert.equal(panel.components[0].toJSON().components[0].options.length,1);
 } finally {ctx.close();}
});

test('Staff has an independent owner-only setup panel', () => {
 const ctx=setup();
 try {
  const json=staffCommand.data.toJSON();
  assert.ok(json.options.some(option=>option.name==='setup'&&option.type===1));
  const interaction={inGuild:()=>true,guildId:'20000000000000001',guild:{name:'Test Guild'},user:{id:'30000000000000001'}};
  const panel=buildStaffSetupPanel(interaction,{database:ctx.db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].data.title,'DEMON • Staff Access Control Center');
  assert.equal(panel.components.length,4);
 } finally {ctx.close();}
});

test('ProtectedRole has an independent owner-only setup panel', () => {
 const ctx=setup();
 try {
  const json=protectedRoleCommand.data.toJSON();
  assert.ok(json.options.some(option=>option.name==='setup'&&option.type===1));
  const interaction={inGuild:()=>true,guildId:'20000000000000001',guild:{name:'Test Guild'}};
  const panel=buildProtectedRoleSetupPanel(interaction,{database:ctx.db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].data.title,'DEMON • Protected Roles Control Center');
  assert.equal(panel.components.length,2);
 } finally {ctx.close();}
});


test('published role panel deletion refuses to forget a message when Discord deletion fails', async () => {
  const guild = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        messages: { fetch: async () => ({ delete: async () => { const error = new Error('Missing permissions'); error.code = 50013; throw error; } }) }
      })
    }
  };
  const panel = { channel_id: '60000000000000001', message_id: '70000000000000001' };
  assert.equal(await deletePublishedRolePanelMessage(guild, panel), false);
});

test('published role panel deletion treats an already deleted message as clean', async () => {
  const guild = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        messages: { fetch: async () => { const error = new Error('Unknown Message'); error.code = 10008; throw error; } }
      })
    }
  };
  const panel = { channel_id: '60000000000000001', message_id: '70000000000000001' };
  assert.equal(await deletePublishedRolePanelMessage(guild, panel), true);
});

test('staff list is restricted to the server owner', async () => {
  const ctx = setup();
  try {
    let response;
    const interaction = {
      inGuild: () => true,
      guild: { ownerId: '30000000000000001' },
      guildId: '20000000000000001',
      user: { id: '40000000000000001' },
      options: { getSubcommand: () => 'list' },
      reply: async value => { response = value; }
    };
    await staffCommand.execute(interaction, { database: ctx.db });
    assert.match(response.content, /Only the server owner can manage DEMON staff access/);
    assert.equal(response.embeds, undefined);
  } finally { ctx.close(); }
});


test('role management helper enforces actor hierarchy and server-owner authority', () => {
  const guild = { id: '20000000000000001', ownerId: '30000000000000001' };
  const role = { id: '40000000000000001', guild, position: 5 };
  const below = { id: '50000000000000001', guild, roles: { highest: { position: 6 } } };
  const equal = { id: '50000000000000002', guild, roles: { highest: { position: 5 } } };
  const owner = { id: guild.ownerId, guild, roles: { highest: { position: 1 } } };
  const otherGuild = { id: '50000000000000003', guild: { ...guild, id: '60000000000000001' }, roles: { highest: { position: 10 } } };
  assert.equal(canManageRoleTarget(role, below), true);
  assert.equal(canManageRoleTarget(role, equal), false);
  assert.equal(canManageRoleTarget(role, owner), true);
  assert.equal(canManageRoleTarget(role, otherGuild), false);
});


test('AutoRole listener catches database failures without an unhandled rejection',async()=>{
 let listener;
 const warnings=[];
 const client={
  database:{prepare(){throw new Error('private database failure');}},
  on:(event,handler)=>{if(event==='guildMemberAdd')listener=handler;},
  logger:{warn:(message,meta)=>warnings.push({message,meta})}
 };
 registerAutoRoleListener(client);
 await assert.doesNotReject(()=>listener({guild:{id:'20000000000000001'}}));
 assert.equal(warnings.length,1);
});

test('role panel button handles database lookup failures without an unhandled rejection',async()=>{
 const replies=[];
 const interaction={
  customId:'demon:rp:0123456789abcdef:40000000000000001',
  inGuild:()=>true,guildId:'20000000000000001',
  reply:async payload=>{replies.push(payload);}
 };
 const db={prepare(){throw new Error('private database failure');}};
 assert.equal(await handleRolePanelButton(interaction,db),true);
 assert.match(replies[0].content,/internal error/i);
 assert.doesNotMatch(replies[0].content,/private database failure/i);
});


test('TemporaryRole command fails closed on transient target member lookup errors',async()=>{
 const replies=[],guildId='20000000000000001',actorId='50000000000000001';
 const guild={id:guildId,ownerId:'60000000000000001',members:{
  fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{position:20}}}),
  fetch:async id=>{if(id===actorId)return {id:actorId,guild,roles:{highest:{position:10}}};throw Object.assign(new Error('network unavailable'),{code:'ECONNRESET'});}
 }};
 const role={id:'40000000000000001',guild,position:5,managed:false,permissions:{has:()=>false}};
 const interaction={
  inGuild:()=>true,guildId,guild,user:{id:actorId,tag:'Staff#0001'},
  memberPermissions:{has:()=>true},
  options:{getSubcommand:()=> 'add',getUser:()=>({id:'30000000000000001'}),getRole:()=>role,getInteger:()=>30,getString:()=> 'test'},
  reply:async payload=>{replies.push(payload);return payload;}
 };
 await temporaryRoleCommand.execute(interaction,{database:{},logger:{warn:()=>{}}});
 assert.match(replies[0].content,/could not verify that member/i);
 assert.doesNotMatch(replies[0].content,/not currently in this server/i);
});


test('self-service role eligibility blocks additional administrative permissions',()=>{
 const guild={id:'20000000000000001'};
 const bot={roles:{highest:{position:20}}};
 const role={
  id:'40000000000000001',guild,managed:false,position:5,
  permissions:{has:flag=>flag===PermissionsBitField.Flags.ManageEvents}
 };
 assert.equal(isSelfAssignableRole(role,bot),false);
});


test('RolePanel publication removes the newly sent message when database persistence fails', async () => {
  let deleted = 0;
  const result = await commitRolePanelPublication({
    service: { setPublished() { throw new Error('database unavailable'); } },
    guild: { id: '20000000000000001' },
    panel: { panel_id: 'panel12345678901', channel_id: null, message_id: null },
    channelId: '30000000000000001',
    message: { id: '40000000000000001', delete: async () => { deleted++; } },
    logger: { error() {} }
  });
  assert.deepEqual(result, { ok: false, reason: 'save_failed', cleanupFailed: false });
  assert.equal(deleted, 1);
});

test('RolePanel publication preserves the old reference and removes the new message when old cleanup fails', async () => {
  const updates = [], deletedNew = [];
  const service = { setPublished(...args) { updates.push(args); return true; } };
  const guild = { id: '20000000000000001', channels: { fetch: async () => ({
    isTextBased: () => true,
    messages: { fetch: async () => ({ delete: async () => { const error = new Error('Missing permissions'); error.code = 50013; throw error; } }) }
  }) } };
  const result = await commitRolePanelPublication({
    service, guild,
    panel: { panel_id: 'panel12345678901', channel_id: '30000000000000001', message_id: '40000000000000001' },
    channelId: '30000000000000002',
    message: { id: '50000000000000001', delete: async () => { deletedNew.push(true); } }
  });
  assert.deepEqual(result, { ok: false, reason: 'old_message_cleanup_failed', rolledBack: true, cleanupFailed: false });
  assert.deepEqual(updates, [
    ['panel12345678901', guild.id, '30000000000000002', '50000000000000001'],
    ['panel12345678901', guild.id, '30000000000000001', '40000000000000001']
  ]);
  assert.equal(deletedNew.length, 1);
});

test('RolePanel publication commits new metadata and retires the previous message', async () => {
  let saved, oldDeleted = 0;
  const guild = { id: '20000000000000001', channels: { fetch: async () => ({
    isTextBased: () => true,
    messages: { fetch: async () => ({ delete: async () => { oldDeleted++; } }) }
  }) } };
  const result = await commitRolePanelPublication({
    service: { setPublished(...args) { saved = args; return true; } },
    guild,
    panel: { panel_id: 'panel12345678901', channel_id: '30000000000000001', message_id: '40000000000000001' },
    channelId: '30000000000000002',
    message: { id: '50000000000000001', delete: async () => {} }
  });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(saved, ['panel12345678901', guild.id, '30000000000000002', '50000000000000001']);
  assert.equal(oldDeleted, 1);
});

test('AutoRole listener skips bot accounts without loading or granting the configured role',async()=>{
 let listener,fetches=0;
 const client={
  database:{prepare(){throw new Error('database should not be queried for bot joins');}},
  on:(event,handler)=>{if(event==='guildMemberAdd')listener=handler;},
  logger:{warn:()=>{}}
 };
 registerAutoRoleListener(client);
 const botMember={user:{bot:true},guild:{id:'20000000000000001',roles:{fetch:async()=>{fetches++;},},members:{fetchMe:async()=>{fetches++;}}}};
 await listener(botMember);
 assert.equal(fetches,0);
});

test('TemporaryRole setup panel cancels an assignment when the member has left the server',async()=>{
 const guildId='20000000000000001',actorId='50000000000000001',userId='30000000000000001',roleId='40000000000000001';
 const dir=mkdtempSync(join(tmpdir(),'demon-temp-role-departed-cancel-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try{
  const svc=createTemporaryRoleService(db);
  svc.add({guildId,userId,roleId,expiresAt:Date.now()+3600000,actorId,reason:'test'});
  const assignment=svc.list(guildId)[0];
  const guild={id:guildId,ownerId:'60000000000000001',members:{
   fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{position:20}}}),
   fetch:async id=>{if(id===actorId)return {id:actorId,guild,roles:{highest:{position:10}}};throw Object.assign(new Error('Unknown Member'),{code:10007});}
  },roles:{fetch:async()=>({id:roleId,guild,managed:false,position:5})}};
  let response;
  const interaction={inGuild:()=>true,isStringSelectMenu:()=>false,isButton:()=>true,customId:'demon:temprolesetup:cancel:'+assignment.temporary_role_id,
   guildId,guild,user:{id:actorId},memberPermissions:{has:()=>true},
   update:async payload=>{response=payload;return payload;},reply:async payload=>{response=payload;return payload;}};
  const client={database:db,logger:{warn:()=>{},error:()=>{}}};
  await handleTemporaryRoleSetupPanel(interaction,client);
  assert.match(response.embeds?.[0]?.toJSON?.().description||response.content,/Temporary assignment cancelled/i);
  assert.equal(svc.list(guildId).length,0);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
