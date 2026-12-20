import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SETUP_CATEGORIES, default as setupCommand, handleSetupInteraction } from '../src/commands/setup/setup.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { createRoleService } from '../src/services/roles.js';
import { createAutoRoleService } from '../src/services/autoRoles.js';
import { createMemberMessageService } from '../src/services/memberMessages.js';
import { createTicketService } from '../src/services/tickets.js';

test('setup center exposes distinct feature categories in one interactive menu', async () => {
  const keys = SETUP_CATEGORIES.map(item => item.key);
  assert.equal(keys.length, 24);
  assert.equal(new Set(keys).size, keys.length);
  let payload;
  const interaction = {
    user: { id: '20000000000000001' },
    guild: { id: '30000000000000001', ownerId: '20000000000000001', name: 'Test Server' },
    guildId: '30000000000000001',
    memberPermissions: { has: () => false },
    inGuild: () => true,
    reply: async value => { payload = value; }
  };
  await setupCommand.execute(interaction, {});
  assert.equal(payload.ephemeral, true);
  assert.equal(payload.components[0].components[0].options.length, 24);
  assert.equal(payload.components[1].components[0].data.label, 'Auto Setup • Logs');
  assert.equal(payload.embeds[0].data.title, 'DEMON • Setup Center');
});

test('setup center security toggle persists only the selected guild module', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-setup-center-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const client = { database: db };
  let updated;
  const interaction = {
    customId: 'demon:setup:toggle:anti_nuke',
    user: { id: actorId },
    guild: { id: guildId, ownerId: actorId, name: 'Test Server' },
    guildId,
    memberPermissions: { has: () => false },
    inGuild: () => true,
    isButton: () => true,
    isStringSelectMenu: () => false,
    update: async value => { updated = value; },
    reply: async value => { throw new Error(value.content); }
  };
  try {
    assert.equal(createSecurityService(db).isEnabled(guildId, 'anti_nuke'), false);
    assert.equal(await handleSetupInteraction(interaction, client), true);
    assert.equal(createSecurityService(db).isEnabled(guildId, 'anti_nuke'), true);
    assert.equal(createSecurityService(db).isEnabled('40000000000000001', 'anti_nuke'), false);
    assert.equal(updated.embeds[0].data.title, 'DEMON • Anti-Nuke Setup');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('role setup controls protect roles and delegate a selected staff tier', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const roleId = '40000000000000001';
  const role = { id: roleId, managed: false };
  const guild = {
    id: guildId, ownerId: actorId, name: 'Test Server',
    roles: { fetch: async id => id === roleId ? role : null }
  };
  const client = { database: db };
  const base = {
    user: { id: actorId }, guild, guildId,
    memberPermissions: { has: () => false }, inGuild: () => true,
    reply: async value => { throw new Error(value.content); }
  };
  try {
    const protect = { ...base, customId: 'demon:setup:role:protect', values: [roleId], isRoleSelectMenu: () => true, isButton: () => false, isStringSelectMenu: () => false, update: async () => {} };
    await handleSetupInteraction(protect, client);
    assert.equal(createRoleService(db).isRoleProtected(guildId, roleId), true);

    const chooseStaffRole = { ...base, customId: 'demon:setup:staff:select', values: [roleId], isRoleSelectMenu: () => true, isButton: () => false, isStringSelectMenu: () => false, update: async () => {} };
    await handleSetupInteraction(chooseStaffRole, client);

    const chooseTier = { ...base, customId: 'demon:setup:staff:tier:'+roleId, values: ['moderator'], isRoleSelectMenu: () => false, isButton: () => false, isStringSelectMenu: () => true, update: async () => {} };
    await handleSetupInteraction(chooseTier, client);
    assert.equal(createRoleService(db).listStaff(guildId).some(row => row.subject_id === roleId && row.access_level === 'moderator'), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('role setup assigns a safe automatic member role and exposes valid action rows', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-auto-role-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const roleId = '40000000000000001';
  const guild = { id:guildId, ownerId:actorId, name:'Test Server' };
  const role = { id:roleId, guild, managed:false, position:2, permissions:{has:()=>false} };
  guild.roles = { fetch: async id => id === roleId ? role : null };
  guild.members = { fetchMe: async () => ({ permissions:{has:()=>true}, roles:{highest:{position:10}} }) };
  const client = { database:db };
  let updated;
  const interaction = {
    customId:'demon:setup:auto-role:select', values:[roleId],
    user:{id:actorId}, guild, guildId,
    memberPermissions:{has:()=>true}, inGuild:()=>true,
    isRoleSelectMenu:()=>true, isButton:()=>false, isStringSelectMenu:()=>false,
    update:async payload=>{updated=payload;},
    reply:async payload=>{throw new Error(payload.content);}
  };
  try {
    await handleSetupInteraction(interaction,client);
    assert.equal(createAutoRoleService(db).get(guildId).role_id,roleId);
    assert.equal(createAutoRoleService(db).get(guildId).enabled,1);
    assert.equal(updated.embeds[0].data.title,'DEMON • Roles Setup');
    assert.ok(updated.components.length <= 5);
    assert.ok(updated.components.every(row=>row.components.length <= 5));
  } finally {
    db.close();
    rmSync(directory,{recursive:true,force:true});
  }
});

test('delegated support staff can open tickets but cannot open security configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-delegated-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const ownerId = '20000000000000001';
  const staffId = '20000000000000002';
  const staffRoleId = '40000000000000001';
  const roleService = createRoleService(db);
  roleService.grantStaff({ guildId, subjectId: staffRoleId, grantType: 'role', level: 'support', actorId: ownerId });
  const client = { database: db };
  let updated = false;
  let denied = false;
  const makeInteraction = category => ({
    customId: 'demon:setup:category',
    values: [category],
    user: { id: staffId },
    guild: { id: guildId, ownerId, name: 'Test Server' },
    guildId,
    member: { roles: { cache: new Map([[staffRoleId, {}]]) } },
    memberPermissions: { has: () => false },
    inGuild: () => true,
    isStringSelectMenu: () => true,
    isButton: () => false,
    update: async () => { updated = true; },
    reply: async payload => { denied = /does not include/.test(payload.content); }
  });
  try {
    assert.equal(await handleSetupInteraction(makeInteraction('tickets'), client), true);
    assert.equal(updated, true);
    updated = false;
    assert.equal(await handleSetupInteraction(makeInteraction('anti_nuke'), client), true);
    assert.equal(updated, false);
    assert.equal(denied, true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('welcome setup channel selector and message modal persist per-guild settings', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-welcome-panel-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const ownerId = '20000000000000001';
  const channelId = '40000000000000001';
  const channel = {
    id: channelId,
    type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => true })
  };
  const guild = {
    id: guildId, ownerId, name: 'Test Server',
    channels: { fetch: async id => id === channelId ? channel : null },
    members: { fetchMe: async () => ({}) }
  };
  const client = { database: db };
  let updated = false;
  let replied = false;
  const base = {
    user: { id: ownerId }, guild, guildId,
    memberPermissions: { has: () => false }, inGuild: () => true,
    reply: async () => { replied = true; },
    update: async () => { updated = true; }
  };
  try {
    const selectChannel = {
      ...base, customId: 'demon:setup:channel-select:welcome', values: [channelId],
      isChannelSelectMenu: () => true, isButton: () => false,
      isStringSelectMenu: () => false, isRoleSelectMenu: () => false,
      isModalSubmit: () => false
    };
    await handleSetupInteraction(selectChannel, client);
    assert.equal(updated, true);
    assert.equal(createMemberMessageService(db).get(guildId, 'welcome').channel_id, channelId);
    assert.equal(createMemberMessageService(db).get(guildId, 'welcome').enabled, 1);

    const submitModal = {
      ...base, customId: 'demon:setup:message-modal:welcome',
      isChannelSelectMenu: () => false, isButton: () => false,
      isStringSelectMenu: () => false, isRoleSelectMenu: () => false,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => 'Hello {username}, welcome to {server}!' }
    };
    await handleSetupInteraction(submitModal, client);
    assert.equal(replied, true);
    assert.equal(createMemberMessageService(db).get(guildId, 'welcome').template, 'Hello {username}, welcome to {server}!');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Anti-Nuke and Anti-Raid setup modals save validated guild thresholds', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-panel-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const actorId = '20000000000000001';
  const client = { database: db };
  const base = {
    user: { id: actorId },
    guild: { id: guildId, ownerId: actorId, name: 'Test Server' },
    guildId,
    memberPermissions: { has: () => false },
    inGuild: () => true,
    isModalSubmit: () => true,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false
  };
  try {
    const values = { threshold: '6', window: '12', age: '72' };
    let saved = false;
    const nuke = {
      ...base, customId: 'demon:setup:security-modal:anti_nuke',
      fields: { getTextInputValue: key => values[key] },
      reply: async payload => { saved = /Settings saved/.test(payload.content); }
    };
    await handleSetupInteraction(nuke, client);
    assert.equal(saved, true);
    assert.deepEqual(createSecurityService(db).getNukeConfig(guildId), { threshold: 6, windowSeconds: 12 });

    saved = false;
    const raid = {
      ...base, customId: 'demon:setup:security-modal:anti_raid',
      fields: { getTextInputValue: key => values[key] },
      reply: async payload => { saved = /Settings saved/.test(payload.content); }
    };
    await handleSetupInteraction(raid, client);
    assert.equal(saved, true);
    assert.deepEqual(createSecurityService(db).getRaidConfig(guildId), { threshold: 6, windowSeconds: 12, minAccountAgeHours: 72 });

    const invalid = {
      ...base, customId: 'demon:setup:security-modal:anti_nuke',
      fields: { getTextInputValue: key => key === 'threshold' ? '99' : '12' },
      reply: async payload => { saved = /not saved/.test(payload.content); }
    };
    await handleSetupInteraction(invalid, client);
    assert.equal(saved, true);
    assert.deepEqual(createSecurityService(db).getNukeConfig(guildId), { threshold: 6, windowSeconds: 12 });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('ticket setup center saves panel, category, support role and transcript destinations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-ticket-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const ownerId = '20000000000000001';
  const panelId = '40000000000000001';
  const categoryId = '40000000000000002';
  const archiveId = '40000000000000003';
  const supportRoleId = '40000000000000004';
  const allowed = { has: () => true };
  const channels = new Map([
    [panelId, { id:panelId, type:ChannelType.GuildText, permissionsFor:()=>allowed }],
    [categoryId, { id:categoryId, type:ChannelType.GuildCategory }],
    [archiveId, { id:archiveId, type:ChannelType.GuildText, permissionsFor:()=>allowed }]
  ]);
  const role = { id:supportRoleId, managed:false };
  const guild = {
    id:guildId, ownerId, name:'Ticket Test Server',
    channels:{ fetch:async id=>channels.get(id)||null },
    roles:{ fetch:async id=>id===supportRoleId?role:null },
    members:{ fetchMe:async()=>({}) }
  };
  const client = { database:db };
  const base = {
    user:{id:ownerId}, guild, guildId, memberPermissions:{has:()=>false}, inGuild:()=>true,
    isButton:()=>false, isStringSelectMenu:()=>false, isRoleSelectMenu:()=>false,
    isChannelSelectMenu:()=>true, isModalSubmit:()=>false,
    reply:async payload=>{throw new Error(payload.content);},
    update:async()=>{}
  };
  try {
    const panelSelect={...base,customId:'demon:setup:ticket-channel-select:panel',values:[panelId]};
    await handleSetupInteraction(panelSelect,client);
    assert.equal(createTicketService(db).getSettings(guildId).panel_channel_id,panelId);

    const categorySelect={...base,customId:'demon:setup:ticket-channel-select:category',values:[categoryId]};
    await handleSetupInteraction(categorySelect,client);
    assert.equal(createTicketService(db).getSettings(guildId).category_id,categoryId);

    const archiveSelect={...base,customId:'demon:setup:ticket-channel-select:transcript',values:[archiveId]};
    await handleSetupInteraction(archiveSelect,client);
    assert.equal(createTicketService(db).getSettings(guildId).transcript_channel_id,archiveId);

    const supportSelect={...base,customId:'demon:setup:ticket-role-select',values:[supportRoleId],isChannelSelectMenu:()=>false,isRoleSelectMenu:()=>true};
    await handleSetupInteraction(supportSelect,client);
    assert.equal(createTicketService(db).getSettings(guildId).support_role_id,supportRoleId);
    assert.equal(createTicketService(db).getSettings('40000000000000005'),null);
  } finally {
    db.close();
    rmSync(directory,{recursive:true,force:true});
  }
});


test('ticket open limit is validated, persisted and enforced per member', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-ticket-limit-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '30000000000000001';
  const ownerId = '20000000000000001';
  const service = createTicketService(db);
  try {
    service.configure({guildId,panelChannelId:'40000000000000001',actorId:ownerId});
    assert.equal(service.getSettings(guildId).max_open_tickets,1);
    assert.equal(service.setMaxOpenTickets(guildId,3,ownerId),true);
    assert.equal(service.getSettings(guildId).max_open_tickets,3);
    service.configure({guildId,panelChannelId:'40000000000000002',actorId:ownerId});
    assert.equal(service.getSettings(guildId).max_open_tickets,3);
    service.create({guildId,channelId:'50000000000000001',openerId:'20000000000000002'});
    service.create({guildId,channelId:'50000000000000002',openerId:'20000000000000002'});
    assert.equal(service.countOpenForUser(guildId,'20000000000000002'),2);
    assert.throws(()=>service.setMaxOpenTickets(guildId,6,ownerId),/between 1 and 5/);
    assert.equal(service.countOpenForUser('40000000000000001','20000000000000002'),0);
  } finally {
    db.close();
    rmSync(directory,{recursive:true,force:true});
  }
});

test('ticket setup limit modal saves only validated values', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-ticket-limit-modal-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId='30000000000000001', ownerId='20000000000000001';
  const service=createTicketService(db);
  service.configure({guildId,panelChannelId:'40000000000000001',actorId:ownerId});
  const client={database:db};
  let response='';
  const base={
    customId:'demon:setup:ticket-limit-modal',
    user:{id:ownerId},
    guild:{id:guildId,ownerId,name:'Ticket Test Server'},
    guildId,memberPermissions:{has:()=>false},inGuild:()=>true,
    isModalSubmit:()=>true,isButton:()=>false,isStringSelectMenu:()=>false,
    isRoleSelectMenu:()=>false,isChannelSelectMenu:()=>false,
    reply:async payload=>{response=payload.content;}
  };
  try {
    await handleSetupInteraction({...base,fields:{getTextInputValue:()=> '4'}},client);
    assert.match(response,/limit saved: 4/);
    assert.equal(service.getSettings(guildId).max_open_tickets,4);
    await handleSetupInteraction({...base,fields:{getTextInputValue:()=> '9'}},client);
    assert.match(response,/not saved/);
    assert.equal(service.getSettings(guildId).max_open_tickets,4);
  } finally {
    db.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
