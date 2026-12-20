import test from 'node:test';
import Database from 'better-sqlite3';
import assert from 'node:assert/strict';
import { createTicketService, handleTicketInteraction, archiveTicketTranscript, hasTicketSupportRole, isPrivateTranscriptArchive, buildTicketTranscript, clearTicketParticipantAccess, buildTicketChannelOverwrites, cleanupTicketChannel, rollbackTicketCreation, captureTicketAccessOverwrite, restoreTicketAccessOverwrite, restoreTicketAccessSnapshots, hasTicketBotPermissions, isTicketStaff, isCurrentTicketPanelInteraction, handleTicketMemberDeparture, reconcileTicketRecords, reportPendingTicketTransitions } from '../src/services/tickets.js';
import { PermissionsBitField } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ticketCommand from '../src/commands/tickets/ticket.js';
import { buildTicketSetupPanel, removePublishedTicketPanel, recoverTicketPanelPublishes, migrateTicketSupportRoleAccess } from '../src/services/ticketSetupPanel.js';
function fakeDb(){
 const rows={settings:new Map(),tickets:[],members:[]};
 return {prepare(sql){return {
  run(...a){
   if(sql.includes('INSERT INTO ticket_settings')){rows.settings.set(a[0],{guild_id:a[0],category_id:a[1],panel_channel_id:a[2],support_role_id:a[3],transcript_channel_id:a[4],max_open_tickets:a[5]??1,updated_by:a[6]??a[5]});return {changes:1};}
   if(sql.includes('INSERT INTO tickets')){const id=rows.tickets.length+1;rows.tickets.push({ticket_id:id,guild_id:a[0],channel_id:a[1],opener_id:a[2],status:'open',claimed_by:null,priority:'normal',assigned_to:null,category_key:'general'});return {lastInsertRowid:id,changes:1};}
   if(sql.includes('SET priority=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(x)x.priority=a[0];return {changes:x?1:0};}
   if(sql.includes('SET assigned_to=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]&&x.status==='open');if(x)x.assigned_to=a[0];return {changes:x?1:0};}
   if(sql.includes('SET category_key=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(x)x.category_key=a[0];return {changes:x?1:0};}
   if(sql.includes('SET status=')){const t=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(t)t.status=a[0];return {changes:t?1:0};}
   if(sql.includes('SET claimed_by=')){const t=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]&&x.status==='open'&&x.claimed_by===null);if(t)t.claimed_by=a[0];return {changes:t?1:0};}
   if(sql.includes('INSERT OR IGNORE INTO ticket_members')){const ticket=rows.tickets.find(t=>t.ticket_id===a[0]&&t.guild_id===a[1]&&t.status==='open');if(!ticket||rows.members.some(m=>m[0]===a[0]&&m[1]===a[1]&&m[2]===a[2]))return {changes:0};rows.members.push(a.slice(0,4));return {changes:1};}
   if(sql.includes('DELETE FROM ticket_members')){const before=rows.members.length;rows.members=rows.members.filter(m=>!(m[0]===a[0]&&m[1]===a[1]&&m[2]===a[2]));return {changes:before-rows.members.length};}
   return {changes:0};
  },
  get(...a){if(sql.includes('COUNT(*) AS count FROM tickets'))return {count:rows.tickets.filter(x=>x.guild_id===a[0]&&x.opener_id===a[1]&&x.status==='open').length};if(sql.includes('SELECT 1 FROM ticket_members'))return rows.members.some(m=>m[0]===a[0]&&m[1]===a[1]&&m[2]===a[2])?{1:1}:undefined;if(sql.includes('FROM ticket_settings'))return rows.settings.get(a[0]);if(sql.includes('WHERE ticket_id=?'))return rows.tickets.find(x=>x.ticket_id===a[0]&&x.guild_id===a[1]);if(sql.includes('WHERE channel_id=?'))return rows.tickets.find(x=>x.channel_id===a[0]&&x.guild_id===a[1]);},
  all(...a){if(sql.includes('FROM ticket_members'))return rows.members.filter(m=>m[0]===a[0]&&m[1]===a[1]).map(m=>({user_id:m[2]}));return rows.tickets.filter(x=>x.guild_id===a[0]).slice(0,a[1]);}
 }},transaction(fn){return (...args)=>fn(...args)}};
}

test('ticket open buttons are accepted only from the currently saved panel message',()=>{
 const settings={panel_channel_id:'panel-channel',panel_message_id:'panel-message'};
 assert.equal(isCurrentTicketPanelInteraction({channelId:'panel-channel',message:{id:'panel-message'}},settings),true);
 assert.equal(isCurrentTicketPanelInteraction({channelId:'other-channel',message:{id:'panel-message'}},settings),false);
 assert.equal(isCurrentTicketPanelInteraction({channelId:'panel-channel',message:{id:'old-message'}},settings),false);
 assert.equal(isCurrentTicketPanelInteraction({channelId:'panel-channel',message:{id:'panel-message'}},{panel_channel_id:'panel-channel',panel_message_id:null}),false);
});

test('ticket open rejects stale or copied panel buttons before any channel operation',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-panel-origin-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'panel-channel',actorId:'u1'});
  service.setPanelMessage('g1','current-message','u1');
  let reply;
  const interaction={isButton:()=>true,customId:'demon:ticket:open',inGuild:()=>true,guildId:'g1',channelId:'old-channel',message:{id:'old-message'},user:{id:'u2'},reply:async payload=>{reply=payload;}};
  const handled=await handleTicketInteraction(interaction,{database:db});
  assert.equal(handled,true);
  assert.equal(reply.ephemeral,true);
  assert.match(reply.content,/currently published DEMON panel/);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket panel startup recovery adopts an already-sent panel and releases a verified empty publish lock',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-recovery-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'c1',actorId:'u1'});
  assert.equal(service.beginPanelPublish('g1'),true);
  const panelMessage={id:'m1',createdTimestamp:10,author:{id:'bot1'},components:[{components:[{customId:'demon:ticket:open'}]}]};
  const channel={guild:{id:'g1'},messages:{fetch:async arg=>arg?.limit?new Map([['m1',panelMessage]]):null}};
  const guild={channels:{fetch:async()=>channel}};
  const client={database:db,user:{id:'bot1'},guilds:{cache:new Map([['g1',guild]]),fetch:async()=>guild},logger:{info(){},warn(){}}};
  const result=await recoverTicketPanelPublishes(client);
  assert.deepEqual(result,{recovered:1,released:0,deferred:0});
  assert.equal(service.getSettings('g1').panel_message_id,'m1');
  assert.equal(service.getSettings('g1').panel_publishing,0);

  service.configure({guildId:'g2',panelChannelId:'c2',actorId:'u1'});
  assert.equal(service.beginPanelPublish('g2'),true);
  const emptyChannel={guild:{id:'g2'},messages:{fetch:async arg=>arg?.limit?new Map():null}};
  const emptyGuild={channels:{fetch:async()=>emptyChannel}};
  client.guilds.cache.set('g2',emptyGuild);
  const second=await recoverTicketPanelPublishes(client);
  assert.deepEqual(second,{recovered:0,released:1,deferred:0});
  assert.equal(service.getSettings('g2').panel_publishing,0);
  assert.equal(service.getSettings('g2').panel_message_id,null);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
test('ticket panel recovery retains its lock when Discord state cannot be verified',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-recovery-error-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'c1',actorId:'u1'});
  service.beginPanelPublish('g1');
  const guild={channels:{fetch:async()=>{throw Object.assign(new Error('Missing Access'),{code:50001});}}};
  const client={database:db,user:{id:'bot1'},guilds:{cache:new Map([['g1',guild]]),fetch:async()=>guild},logger:{info(){},warn(){}}};
  const result=await recoverTicketPanelPublishes(client);
  assert.deepEqual(result,{recovered:0,released:0,deferred:1});
  assert.equal(service.getSettings('g1').panel_publishing,1);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket assignment and metadata updates are blocked while a status transition is active',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-transition-metadata-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'c1',actorId:'owner'});
  const ticket=service.create({guildId:'g1',channelId:'tc1',openerId:'opener'});
  assert.equal(service.assign(ticket.ticket_id,'g1','staff1','staff2'),true);
  assert.equal(service.setPriority(ticket.ticket_id,'g1','high','staff2'),true);
  assert.equal(service.setCategory(ticket.ticket_id,'g1','billing','staff2'),true);
  assert.equal(service.beginTransition(ticket.ticket_id,'g1','open'),true);
  assert.equal(service.assign(ticket.ticket_id,'g1','staff3','staff2'),false);
  assert.equal(service.setPriority(ticket.ticket_id,'g1','urgent','staff2'),false);
  assert.equal(service.setCategory(ticket.ticket_id,'g1','technical','staff2'),false);
  const current=service.getById(ticket.ticket_id,'g1');
  assert.equal(current.assigned_to,'staff1');
  assert.equal(current.priority,'high');
  assert.equal(current.category_key,'billing');
  assert.equal(service.finishTransition(ticket.ticket_id,'g1','closed','staff2','open'),true);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket status can identify transition locks that require manual permission review',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-transition-review-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'c1',actorId:'u1'});
  const ticket=service.create({guildId:'g1',channelId:'tc1',openerId:'u1'});
  assert.deepEqual(service.listTransitioning('g1'),[]);
  assert.equal(service.beginTransition(ticket.ticket_id,'g1','open'),true);
  assert.deepEqual(service.listTransitioning('g1'),[{ticket_id:ticket.ticket_id,channel_id:'tc1',opener_id:'u1',status:'open'}]);
  assert.deepEqual(service.listTransitioning('g2'),[]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('obsolete ticket buttons receive an ephemeral acknowledgement',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-obsolete-button-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'pc1',actorId:'u1'});
  service.create({guildId:'g1',channelId:'ticket1',openerId:'u1'});
  let reply;
  const interaction={isButton:()=>true,customId:'demon:ticket:obsolete-action',inGuild:()=>true,guildId:'g1',channelId:'ticket1',memberPermissions:{has:()=>false},member:{roles:{cache:{has:()=>false}}},user:{id:'u2'},reply:async payload=>{reply=payload;}};
  const handled=await handleTicketInteraction(interaction,{database:db});
  assert.equal(handled,true);
  assert.equal(reply.ephemeral,true);
  assert.match(reply.content,/no longer available/);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('SQLite ticket reservations enforce per-member limits across rapid concurrent-style requests',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-real-limit-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  svc.configure({guildId:'g1',panelChannelId:'p1',maxOpenTickets:2,actorId:'owner'});
  const reservations=Array.from({length:8},(_,n)=>svc.createIfBelowLimit({guildId:'g1',channelId:'c'+n,openerId:'u1'},2));
  assert.equal(reservations.filter(Boolean).length,2);
  assert.equal(svc.countOpenForUser('g1','u1'),2);
  assert.ok(svc.createIfBelowLimit({guildId:'g1',channelId:'other-user',openerId:'u2'},2));
  assert.ok(svc.createIfBelowLimit({guildId:'g2',channelId:'other-guild',openerId:'u1'},2));
  const first=reservations.find(Boolean);
  assert.equal(svc.setStatus(first.ticket_id,'g1','closed','staff','open'),true);
  assert.ok(svc.createIfBelowLimit({guildId:'g1',channelId:'after-close',openerId:'u1'},2));
  assert.equal(svc.countOpenForUser('g1','u1'),2);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket permission rollback reports incomplete restoration so transition lock can remain held',async()=>{
 const calls=[];
 const channel={permissionOverwrites:{edit:async(id,permissions)=>{calls.push(id);if(id==='member-b')throw new Error('Missing Manage Roles');}}};
 const snapshots=new Map([['member-a',{ViewChannel:true,SendMessages:false,ReadMessageHistory:null}],['member-b',{ViewChannel:null,SendMessages:null,ReadMessageHistory:null}]]);
 assert.equal(await restoreTicketAccessSnapshots(channel,snapshots),false);
 assert.deepEqual(calls,['member-a','member-b']);
 const good={permissionOverwrites:{edit:async()=>{}}};
 assert.equal(await restoreTicketAccessSnapshots(good,snapshots),true);
});
test('ticket participant removal does not require the participant to remain in the guild',()=>{
 const command=readFileSync(new URL('../src/commands/tickets/ticket.js',import.meta.url),'utf8');
 const access=command.slice(command.indexOf("const user=i.options.getUser"),command.indexOf("return i.editReply({content:'Removed <@'"));
 const addBranch=access.slice(access.indexOf("if(sub==='add')"),access.indexOf("if(user.id===t.opener_id)"));
 const removeBranch=access.slice(access.indexOf("if(user.id===t.opener_id)"));
 assert.match(addBranch,/i\.guild\.members\.fetch\(user\.id\)/);
 assert.doesNotMatch(removeBranch,/guild\.members\.fetch/);
 assert.match(removeBranch,/clearTicketParticipantAccess\(i\.channel,user\.id\)/);
});

test('ticket close and reopen preflight bot permissions before acquiring transition locks',()=>{
 const service=readFileSync(new URL('../src/services/tickets.js',import.meta.url),'utf8');
 const command=readFileSync(new URL('../src/commands/tickets/ticket.js',import.meta.url),'utf8');
 const buttonClose=service.slice(service.indexOf("if(action==='close')"),service.indexOf("await i.reply({content:'This ticket button is no longer available"));
 assert.match(buttonClose,/hasTicketBotPermissions\(bot\)/);
 assert.ok(buttonClose.indexOf('hasTicketBotPermissions(bot)')<buttonClose.indexOf('beginTransition'));
 const slashClose=command.slice(command.indexOf("if(sub==='close')"),command.indexOf("if(sub==='reopen')"));
 const slashReopen=command.slice(command.indexOf("if(sub==='reopen')"),command.indexOf("const user=i.options.getUser"));
 assert.match(slashClose,/hasTicketBotPermissions\(bot\)/);
 assert.match(slashReopen,/hasTicketBotPermissions\(bot\)/);
 assert.ok(slashClose.indexOf('hasTicketBotPermissions(bot)')<slashClose.indexOf('beginTransition'));
 assert.ok(slashReopen.indexOf('hasTicketBotPermissions(bot)')<slashReopen.indexOf('beginTransition'));
});

test('ticket close button only aborts transition after verified permission restoration',()=>{
 const service=readFileSync(new URL('../src/services/tickets.js',import.meta.url),'utf8');
 const buttonClose=service.slice(service.indexOf("if(action==='close')"),service.indexOf("await i.reply({content:'This ticket button is no longer available"));
 assert.match(buttonClose,/const restored=await restoreTicketAccessSnapshots\(i\.channel,snapshots\);if\(restored\)service\.abortTransition/);
 assert.doesNotMatch(buttonClose,/for\(const \[changedId,snapshot\] of snapshots\).*abortTransition/);
});

test('close and reopen flows do not release transition lock after incomplete permission rollback',()=>{
 const command=readFileSync(new URL('../src/commands/tickets/ticket.js',import.meta.url),'utf8');
 assert.match(command,/const restored=await restoreTicketAccessSnapshots\(i\.channel,snapshots\);if\(restored\)svc\.abortTransition/);
 assert.ok((command.match(/restoreTicketAccessSnapshots\(i\.channel,snapshots\)/g)||[]).length>=4);
});

function makeSupportRoleMigrationChannel({customNew=false,failNew=false}={}) {
 const flags=PermissionsBitField.Flags;
 const cache=new Map();
 const makeOverwrite=(allowNames=[])=>({allow:new Set(allowNames.map(name=>flags[name])),deny:new Set()});
 cache.set('old',makeOverwrite(['ViewChannel','SendMessages','ReadMessageHistory','ManageMessages']));
 if(customNew)cache.set('new',makeOverwrite(['ViewChannel']));
 const channel={guild:{id:'g1'},permissionOverwrites:{cache,edit:async(roleId,patch)=>{
  if(roleId==='new'&&failNew&&patch.ViewChannel===true)throw new Error('simulated permission failure');
  let overwrite=cache.get(roleId)||makeOverwrite();
  for(const [name,value] of Object.entries(patch)){
   const flag=flags[name];overwrite.allow.delete(flag);overwrite.deny.delete(flag);
   if(value===true)overwrite.allow.add(flag);else if(value===false)overwrite.deny.add(flag);
  }
  cache.set(roleId,overwrite);
 },delete:async(roleId)=>{cache.delete(roleId);}}};
 return channel;
}

test('ticket support role selection defers the interaction before migrating existing channels',()=>{
 const panel=readFileSync(new URL('../src/services/ticketSetupPanel.js',import.meta.url),'utf8');
 const handler=panel.slice(panel.indexOf("if (i.isRoleSelectMenu() && action === 'support-role')"),panel.indexOf("if (i.isModalSubmit() && action === 'max-modal')"));
 assert.ok(handler.indexOf('await i.deferUpdate()')<handler.indexOf('migrateTicketSupportRoleAccess'));
 assert.match(handler,/i\.editReply\(panelPayload/);
});

test('support role migration updates existing ticket access and preserves unrelated overwrite flags',async()=>{
 const channel=makeSupportRoleMigrationChannel();
 let saved=false;
 const result=await migrateTicketSupportRoleAccess({id:'g1',channels:{fetch:async()=>channel}},{listAll:()=>[{channel_id:'ticket-1'}]},'old','new',()=>{saved=true;});
 assert.equal(result.ok,true);assert.equal(result.changed,1);assert.equal(saved,true);
 const old=channel.permissionOverwrites.cache.get('old');
 assert.equal(old.allow.has(PermissionsBitField.Flags.ViewChannel),false);
 assert.equal(old.allow.has(PermissionsBitField.Flags.ManageMessages),true);
 const next=channel.permissionOverwrites.cache.get('new');
 assert.equal(next.allow.has(PermissionsBitField.Flags.ViewChannel),true);
 assert.equal(next.allow.has(PermissionsBitField.Flags.SendMessages),true);
});

test('support role migration rolls back the current channel when the new role permission update fails',async()=>{
 const channel=makeSupportRoleMigrationChannel({failNew:true});
 let saved=false;
 const result=await migrateTicketSupportRoleAccess({id:'g1',channels:{fetch:async()=>channel}},{listAll:()=>[{channel_id:'ticket-1'}]},'old','new',()=>{saved=true;});
 assert.equal(result.ok,false);assert.equal(saved,false);
 const old=channel.permissionOverwrites.cache.get('old');
 assert.equal(old.allow.has(PermissionsBitField.Flags.ViewChannel),true);
 assert.equal(old.allow.has(PermissionsBitField.Flags.SendMessages),true);
 assert.equal(old.allow.has(PermissionsBitField.Flags.ManageMessages),true);
});

test('support role migration updates private transcript archive visibility without granting send access',async()=>{
 const flags=PermissionsBitField.Flags;
 const cache=new Map([
  ['everyone',{type:0,allow:new Set(),deny:new Set([flags.ViewChannel])}],
  ['old',{type:0,allow:new Set([flags.ViewChannel]),deny:new Set()}],
  ['bot',{type:1,allow:new Set([flags.ViewChannel]),deny:new Set()}]
 ]);
 const archive={guild:{id:'g1'},permissionOverwrites:{cache,edit:async(roleId,patch)=>{
  const overwrite=cache.get(roleId)||{type:0,allow:new Set(),deny:new Set()};
  for(const [name,value] of Object.entries(patch)){const flag=flags[name];overwrite.allow.delete(flag);overwrite.deny.delete(flag);if(value===true)overwrite.allow.add(flag);else if(value===false)overwrite.deny.add(flag);}
  cache.set(roleId,overwrite);
 },delete:async(roleId)=>{cache.delete(roleId);}}};
 const guild={id:'g1',roles:{everyone:{id:'everyone'}},members:{fetchMe:async()=>({id:'bot'})},channels:{fetch:async()=>archive}};
 const service={listAll:()=>[],getSettings:()=>({transcript_channel_id:'archive'})};
 const result=await migrateTicketSupportRoleAccess(guild,service,'old','new',()=>{});
 assert.equal(result.ok,true);
 assert.equal(cache.get('old').allow.has(flags.ViewChannel),false);
 assert.equal(cache.get('new').allow.has(flags.ViewChannel),true);
 assert.equal(cache.get('new').allow.has(flags.SendMessages),false);
});

test('clearing support role removes its permissions from existing tickets and transcript archive',async()=>{
 const ticket=makeSupportRoleMigrationChannel();
 const flags=PermissionsBitField.Flags;
 const archiveCache=new Map([
  ['everyone',{type:0,allow:new Set(),deny:new Set([flags.ViewChannel])}],
  ['old',{type:0,allow:new Set([flags.ViewChannel]),deny:new Set()}],
  ['bot',{type:1,allow:new Set([flags.ViewChannel]),deny:new Set()}]
 ]);
 const archive={guild:{id:'g1'},permissionOverwrites:{cache:archiveCache,edit:async(roleId,patch)=>{
  const overwrite=archiveCache.get(roleId);
  for(const [name,value] of Object.entries(patch)){const flag=flags[name];overwrite.allow.delete(flag);overwrite.deny.delete(flag);if(value===true)overwrite.allow.add(flag);else if(value===false)overwrite.deny.add(flag);}
 },delete:async roleId=>archiveCache.delete(roleId)}};
 const guild={id:'g1',roles:{everyone:{id:'everyone'}},members:{fetchMe:async()=>({id:'bot'})},channels:{fetch:async id=>id==='archive'?archive:ticket}};
 let saved=false;
 const service={listAll:()=>[{channel_id:'ticket-1'}],getSettings:()=>({transcript_channel_id:'archive'})};
 const result=await migrateTicketSupportRoleAccess(guild,service,'old',null,()=>{saved=true;});
 assert.equal(result.ok,true);assert.equal(saved,true);assert.equal(result.changed,2);
 assert.equal(ticket.permissionOverwrites.cache.get('old').allow.has(flags.ViewChannel),false);
 assert.equal(ticket.permissionOverwrites.cache.get('old').allow.has(flags.SendMessages),false);
 assert.equal(archiveCache.get('old').allow.has(flags.ViewChannel),false);
});

test('support role migration refuses to overwrite an existing custom permission for the new role',async()=>{
 const channel=makeSupportRoleMigrationChannel({customNew:true});
 const result=await migrateTicketSupportRoleAccess({id:'g1',channels:{fetch:async()=>channel}},{listAll:()=>[{channel_id:'ticket-1'}]},'old','new',()=>{throw new Error('must not save');});
 assert.equal(result.ok,false);
 assert.equal(channel.permissionOverwrites.cache.get('old').allow.has(PermissionsBitField.Flags.ViewChannel),true);
});

test('ticket settings and tickets are isolated by guild',()=>{
 const s=createTicketService(fakeDb());s.configure({guildId:'g1',panelChannelId:'p1',actorId:'u1'});s.configure({guildId:'g2',panelChannelId:'p2',actorId:'u2'});
 assert.equal(s.getSettings('g1').panel_channel_id,'p1');assert.equal(s.getSettings('g2').panel_channel_id,'p2');
 const t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});assert.equal(s.getByChannel('c1','g1').ticket_id,t.ticket_id);assert.equal(s.getByChannel('c1','g2'),null);
 s.setStatus(t.ticket_id,'g1','closed','u1');assert.equal(s.getById(t.ticket_id,'g1').status,'closed');
});
test('ticket claim and participant records are supported and guild-scoped',()=>{
 const s=createTicketService(fakeDb()),t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});assert.equal(s.claim(t.ticket_id,'g1','staff'),true);assert.equal(s.addMember(t.ticket_id,'g1','u2','staff'),true);assert.equal(s.hasMember(t.ticket_id,'g1','u2'),true);assert.deepEqual(s.listMembers(t.ticket_id,'g1'),['u2']);assert.equal(s.hasMember(t.ticket_id,'g2','u2'),false);assert.equal(s.removeMember(t.ticket_id,'g1','u2'),true);assert.equal(s.hasMember(t.ticket_id,'g1','u2'),false);assert.equal(s.list('g1').length,1);
});

test('ticket priority, assignment and category are guild-scoped and validated',()=>{
 const s=createTicketService(fakeDb()),t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});
 assert.equal(s.setPriority(t.ticket_id,'g1','urgent','staff'),true);
 assert.equal(s.assign(t.ticket_id,'g1','staff2','staff'),true);
 assert.equal(s.setCategory(t.ticket_id,'g1','billing','staff'),true);
 const updated=s.getById(t.ticket_id,'g1');
 assert.equal(updated.priority,'urgent');assert.equal(updated.assigned_to,'staff2');assert.equal(updated.category_key,'billing');
 assert.equal(s.setPriority(t.ticket_id,'g2','low','staff'),false);
 assert.throws(()=>s.setPriority(t.ticket_id,'g1','critical','staff'),/Invalid ticket priority/);
 assert.throws(()=>s.setCategory(t.ticket_id,'g1','Invalid Category','staff'),/Invalid ticket category/);
});


test('ticket open limit is checked atomically when reserving a ticket',()=>{
 const db=fakeDb(),s=createTicketService(db);
 s.configure({guildId:'g1',panelChannelId:'p1',maxOpenTickets:1,actorId:'owner'});
 const first=s.createIfBelowLimit({guildId:'g1',channelId:'c1',openerId:'u1'},1);
 assert.ok(first);
 const second=s.createIfBelowLimit({guildId:'g1',channelId:'c2',openerId:'u1'},1);
 assert.equal(second,null);
 assert.equal(s.countOpenForUser('g1','u1'),1);
 assert.ok(s.createIfBelowLimit({guildId:'g1',channelId:'c3',openerId:'u2'},1));
 s.setStatus(first.ticket_id,'g1','closed','u1');
 assert.ok(s.createIfBelowLimit({guildId:'g1',channelId:'c4',openerId:'u1'},1));
});

test('atomic ticket reservation rejects invalid limits',()=>{
 const s=createTicketService(fakeDb());
 assert.throws(()=>s.createIfBelowLimit({guildId:'g1',channelId:'c1',openerId:'u1'},0),/between 1 and 5/);
});

test('ticket setup has no slash options and opens an independent panel',()=>{
 const setup=ticketCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);
 assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-panel-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const panel=buildTicketSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Ticket Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.includes('demon:ticketpanel:panel-channel'));
  assert.ok(ids.includes('demon:ticketpanel:support-role'));
  assert.ok(ids.includes('demon:ticketpanel:publish'));
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('ticket support-role checks handle both raw Discord interaction members and cached GuildMembers',()=>{
 const roleId='60000000000000001';
 assert.equal(hasTicketSupportRole({member:{roles:[roleId]}},roleId),true);
 assert.equal(hasTicketSupportRole({member:{roles:['70000000000000001']}},roleId),false);
 assert.equal(hasTicketSupportRole({member:{roles:{cache:new Map([[roleId,{}]])}}},roleId),true);
 assert.equal(hasTicketSupportRole({member:{roles:{cache:new Map()}}},roleId),false);
 assert.equal(hasTicketSupportRole({member:{roles:[roleId]}},null),false);
});


test('ticket transcript fetch failures are surfaced instead of silently exporting partial content',async()=>{
 const channel={messages:{fetch:async()=>{throw new Error('Discord history fetch failed');}}};
 await assert.rejects(()=>buildTicketTranscript(channel),/Discord history fetch failed/);
});

test('ticket transcript exports messages in chronological order with attachment references',async()=>{
 const messages=[
  {id:'2',createdTimestamp:2000,author:{tag:'Member#0002',id:'u2'},cleanContent:'Second',attachments:new Map()},
  {id:'1',createdTimestamp:1000,author:{tag:'Member#0001',id:'u1'},cleanContent:'First',attachments:new Map([['a',{url:'https://cdn.example/file.png'}]])}
 ];
 let fetched=false;
 const channel={messages:{fetch:async()=>{if(fetched)return new Map();fetched=true;return new Map(messages.map(m=>[m.id,m]));}}};
 const transcript=await buildTicketTranscript(channel);
 assert.ok(transcript.indexOf('First')<transcript.indexOf('Second'));
 assert.match(transcript,/https:\/\/cdn\.example\/file\.png/);
});


test('ticket transcript stays within UTF-8 byte limit and marks oversized exports',async()=>{
 const large='🙂'.repeat(80000);
 const message={id:'large',createdTimestamp:1000,author:{tag:'Member',id:'u1'},cleanContent:large,attachments:new Map()};
 let fetched=false;
 const channel={messages:{fetch:async()=>{if(fetched)return new Map();fetched=true;return new Map([['large',message]]);}}};
 const transcript=await buildTicketTranscript(channel);
 assert.ok(Buffer.byteLength(transcript,'utf8')<=180000);
 assert.match(transcript,/Transcript truncated to stay within the 180,000-byte export limit/);
 assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(transcript),'transcript must not contain a broken Unicode surrogate');
 assert.ok(transcript.includes('🙂'),'truncated transcript should preserve message content');
});

test('ticket transcript handles missing author and attachment metadata safely',async()=>{
 const message={id:'m1',createdTimestamp:1000,cleanContent:'Hello'};
 let fetched=false;
 const channel={messages:{fetch:async()=>{if(fetched)return new Map();fetched=true;return new Map([['m1',message]]);}}};
 const transcript=await buildTicketTranscript(channel);
 assert.ok(transcript.includes('Unknown user (unknown): Hello'));
});

test('ticket claim is exclusive and cannot be overwritten by another staff member',()=>{
 const s=createTicketService(fakeDb()),t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});
 assert.equal(s.claim(t.ticket_id,'g1','staff1'),true);
 assert.equal(s.claim(t.ticket_id,'g1','staff2'),false);
 assert.equal(s.getById(t.ticket_id,'g1').claimed_by,'staff1');
});

test('ticket status transitions require the expected current state',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-state-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  const ticket=service.create({guildId:'g1',channelId:'c1',openerId:'u1'});
  assert.equal(service.setStatus(ticket.ticket_id,'g1','closed','staff','open'),true);
  assert.equal(service.setStatus(ticket.ticket_id,'g1','closed','staff','open'),false);
  assert.equal(service.getById(ticket.ticket_id,'g1').status,'closed');
  assert.equal(service.setStatus(ticket.ticket_id,'g1','open','staff','closed'),true);
  assert.equal(service.setStatus(ticket.ticket_id,'g1','closed','staff','closed'),false);
  assert.equal(service.getById(ticket.ticket_id,'g1').status,'open');
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('ticket panel message reference can be saved and updated per guild',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-panel-ref-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const service=createTicketService(db);
  service.configure({guildId:'g1',panelChannelId:'p1',actorId:'owner'});
  assert.equal(service.setPanelMessage('g1','m1','owner'),true);
  assert.equal(service.getSettings('g1').panel_message_id,'m1');
  assert.equal(service.setPanelMessage('g1','m2','owner2'),true);
  assert.equal(service.getSettings('g1').panel_message_id,'m2');
  assert.equal(service.setPanelMessage('g2','m3','owner'),false);
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('transcript archive member lookup failure returns a safe result instead of throwing',async()=>{
 const guild={id:'g1',roles:{everyone:{id:'everyone'}},channels:{fetch:async()=>({id:'archive',guild:{id:'g1'},type:0})},members:{fetchMe:async()=>{throw new Error('Discord unavailable');}}};
 const result=await archiveTicketTranscript(guild,{transcript_channel_id:'archive',support_role_id:'support'},{ticket_id:7},{},'staff');
 assert.equal(result.ok,false);
 assert.match(result.reason,/could not verify its access/);
});

test('transcript archive permission lookup failure returns a safe result instead of throwing',async()=>{
 const flags=PermissionsBitField.Flags;
 const cache=new Map([['everyone',{deny:{has:flag=>flag===flags.ViewChannel},allow:{has:()=>false}}],['bot',{type:1,allow:{has:flag=>flag===flags.ViewChannel},deny:{has:()=>false}}]]);
 const archive={id:'archive',guild:{id:'g1'},type:0,permissionOverwrites:{cache},permissionsFor(){throw new Error('permission cache unavailable');}};
 const guild={id:'g1',roles:{everyone:{id:'everyone'}},channels:{fetch:async()=>archive},members:{fetchMe:async()=>({id:'bot'})}};
 const result=await archiveTicketTranscript(guild,{transcript_channel_id:'archive'}, {ticket_id:8},{},'staff');
 assert.equal(result.ok,false);
 assert.match(result.reason,/Transcript could not be completed or uploaded/);
});

test('transcript archive must deny everyone and restrict explicit view grants to support staff and bot',()=>{
 const view=PermissionsBitField.Flags.ViewChannel;
 const deny={has:permission=>permission===view}, allow={has:permission=>permission===view};
 const make=entries=>({guild:{id:'g1'},permissionOverwrites:{cache:new Map([['everyone',{deny,type:0}],...entries])}});
 const privateChannel=make([]);
 const publicRole=make([['member-role',{allow,type:0}]]);
 const supportRole=make([['support-role',{allow,type:0}]]);
 const botOnly=make([['bot-user',{allow,type:1}]]);
 assert.equal(isPrivateTranscriptArchive(privateChannel,'g1','everyone'),true);
 assert.equal(isPrivateTranscriptArchive(publicRole,'g1','everyone'),false);
 assert.equal(isPrivateTranscriptArchive(supportRole,'g1','everyone',['support-role']),true);
 assert.equal(isPrivateTranscriptArchive(botOnly,'g1','everyone',[],['bot-user']),true);
 assert.equal(isPrivateTranscriptArchive(privateChannel,'g2','everyone'),false);
});


test('removing a ticket participant clears only ticket access flags and preserves unrelated overwrites',async()=>{
 const calls=[];
 const channel={permissionOverwrites:{edit:async(id,permissions)=>{calls.push({id,permissions});}}};
 assert.equal(await clearTicketParticipantAccess(channel,'participant'),true);
 assert.deepEqual(calls,[{id:'participant',permissions:{ViewChannel:null,SendMessages:null,ReadMessageHistory:null}}]);
});

test('ticket participant access cleanup reports permission failures without throwing',async()=>{
 const channel={permissionOverwrites:{edit:async()=>{throw new Error('Missing Manage Roles');}}};
 assert.equal(await clearTicketParticipantAccess(channel,'participant'),false);
});


test('new ticket channels explicitly deny everyone and grant the bot embed permissions',()=>{
 const guild={roles:{everyone:{id:'everyone'}}};
 const opener={id:'opener'},bot={id:'bot'},support={id:'support'};
 const rows=buildTicketChannelOverwrites(guild,opener,bot,support);
 const view=PermissionsBitField.Flags.ViewChannel;
 const send=PermissionsBitField.Flags.SendMessages;
 const embed=PermissionsBitField.Flags.EmbedLinks;
 const history=PermissionsBitField.Flags.ReadMessageHistory;
 assert.deepEqual(rows[0],{id:'everyone',deny:[view]});
 assert.ok(rows[1].allow.includes(view));
 assert.ok(rows[1].allow.includes(send));
 assert.ok(rows[2].allow.includes(view));
 assert.ok(rows[2].allow.includes(send));
 assert.ok(rows[2].allow.includes(embed));
 assert.ok(rows[2].allow.includes(history));
 assert.deepEqual(rows[3].allow,[view,send,history]);
});


test('ticket close/reopen rollback snapshots and restores exact permission states',async()=>{
 const view=PermissionsBitField.Flags.ViewChannel,send=PermissionsBitField.Flags.SendMessages,history=PermissionsBitField.Flags.ReadMessageHistory;
 const overwrite={allow:{has:p=>p===view},deny:{has:p=>p===send}};
 const channel={permissionOverwrites:{cache:new Map([['member',overwrite]]),edit:async(id,permissions)=>{calls.push({id,permissions});}}};
 const calls=[];
 const snapshot=captureTicketAccessOverwrite(channel,'member');
 assert.deepEqual(snapshot,{ViewChannel:true,SendMessages:false,ReadMessageHistory:null});
 assert.equal(await restoreTicketAccessOverwrite(channel,'member',snapshot),true);
 assert.deepEqual(calls,[{id:'member',permissions:{ViewChannel:true,SendMessages:false,ReadMessageHistory:null}}]);
 const missing=captureTicketAccessOverwrite(channel,'missing');
 assert.deepEqual(missing,{ViewChannel:null,SendMessages:null,ReadMessageHistory:null});
});
test('ticket permission restore reports Discord overwrite failures',async()=>{
 const channel={permissionOverwrites:{edit:async()=>{throw new Error('Missing Manage Roles');}}};
 assert.equal(await restoreTicketAccessOverwrite(channel,'member',{ViewChannel:true,SendMessages:false,ReadMessageHistory:null}),false);
});


test('ticket bot requires Manage Channels and Manage Roles server permissions',()=>{
 const both=new PermissionsBitField([PermissionsBitField.Flags.ManageChannels,PermissionsBitField.Flags.ManageRoles]);
 const channelsOnly=new PermissionsBitField([PermissionsBitField.Flags.ManageChannels]);
 const rolesOnly=new PermissionsBitField([PermissionsBitField.Flags.ManageRoles]);
 assert.equal(hasTicketBotPermissions({permissions:both}),true);
 assert.equal(hasTicketBotPermissions({permissions:channelsOnly}),false);
 assert.equal(hasTicketBotPermissions({permissions:rolesOnly}),false);
 assert.equal(hasTicketBotPermissions(null),false);
});

test('ticket staff access matches private-channel support role or Administrator access',()=>{
 const manageOnly={memberPermissions:new PermissionsBitField([PermissionsBitField.Flags.ManageChannels])};
 const admin={memberPermissions:new PermissionsBitField([PermissionsBitField.Flags.Administrator])};
 const support={member:{roles:{cache:new Map([['support-role',{}]])}},memberPermissions:new PermissionsBitField([])};
 const ordinary={memberPermissions:new PermissionsBitField([]),member:{roles:{cache:new Map()}}};
 assert.equal(isTicketStaff(manageOnly,'support-role'),false);
 assert.equal(isTicketStaff(admin,'support-role'),true);
 assert.equal(isTicketStaff(support,'support-role'),true);
 assert.equal(isTicketStaff(ordinary,'support-role'),false);
});

test('SQLite rejects ticket participant additions after the ticket is closed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-member-state-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'g1',channelId:'c1',openerId:'u1'});
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u2','staff'),true);
  assert.equal(svc.setStatus(ticket.ticket_id,'g1','closed','staff','open'),true);
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u3','staff'),false);
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'g1'),['u2']);
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});


test('ticket transition lock blocks participant additions until close/reopen completes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-transition-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'g1',channelId:'c1',openerId:'u1'});
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u2','staff'),true);
  assert.equal(svc.beginTransition(ticket.ticket_id,'g1','open'),true);
  assert.equal(svc.beginTransition(ticket.ticket_id,'g1','open'),false);
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u3','staff'),false);
  assert.equal(svc.removeMember(ticket.ticket_id,'g1','u2'),false);
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'g1'),['u2']);
  assert.equal(svc.finishTransition(ticket.ticket_id,'g1','closed','staff','open'),true);
  assert.equal(svc.getById(ticket.ticket_id,'g1').transitioning,0);
  assert.equal(svc.beginTransition(ticket.ticket_id,'g1','closed'),true);
  assert.equal(svc.beginTransition(ticket.ticket_id,'g1','open'),false);
  assert.equal(svc.finishTransition(ticket.ticket_id,'g1','open','staff','closed'),true);
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u3','staff'),true);
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('ticket transition lock can be aborted after Discord permission failure',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-transition-abort-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'g1',channelId:'c1',openerId:'u1'});
  assert.equal(svc.beginTransition(ticket.ticket_id,'g1','open'),true);
  assert.equal(svc.abortTransition(ticket.ticket_id,'g1','open'),true);
  assert.equal(svc.addMember(ticket.ticket_id,'g1','u2','staff'),true);
  assert.equal(svc.getById(ticket.ticket_id,'g1').status,'open');
  assert.equal(svc.getById(ticket.ticket_id,'g1').transitioning,0);
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});


test('moving a ticket panel removes the old published message and clears its reference',async()=>{
 let deleted=false,cleared=null;
 const message={delete:async()=>{deleted=true;}};
 const guild={id:'g1',channels:{fetch:async id=>({id,messages:{fetch:async messageId=>{assert.equal(messageId,'m1');return message;}}})}};
 const service={setPanelMessage:(guildId,messageId,actorId)=>{cleared={guildId,messageId,actorId};return true;}};
 const result=await removePublishedTicketPanel(guild,{panel_channel_id:'old-channel',panel_message_id:'m1'},service,'owner');
 assert.deepEqual(result,{ok:true,removed:true});
 assert.equal(deleted,true);
 assert.deepEqual(cleared,{guildId:'g1',messageId:null,actorId:'owner'});
});

test('ticket panel move stops when old panel cannot be deleted',async()=>{
 let cleared=false;
 const guild={id:'g1',channels:{fetch:async()=>({messages:{fetch:async()=>({delete:async()=>{throw new Error('missing permission');}})}})}};
 const service={setPanelMessage:()=>{cleared=true;return true;}};
 const result=await removePublishedTicketPanel(guild,{panel_channel_id:'old-channel',panel_message_id:'m1'},service,'owner');
 assert.equal(result.ok,false);
 assert.match(result.reason,/could not remove the old ticket panel/);
 assert.equal(cleared,false);
});

test('ticket panel move clears stale reference when old channel or message is already gone',async()=>{
 let cleared=0;
 const service={setPanelMessage:()=>{cleared++;return true;}};
 const missingChannel={id:'g1',channels:{fetch:async()=>{throw Object.assign(new Error('unknown channel'),{code:10003});}}};
 const first=await removePublishedTicketPanel(missingChannel,{panel_channel_id:'old-channel',panel_message_id:'m1'},service,'owner');
 const missingMessage={id:'g1',channels:{fetch:async()=>({messages:{fetch:async()=>{throw Object.assign(new Error('unknown message'),{code:10008});}}})}};
 const second=await removePublishedTicketPanel(missingMessage,{panel_channel_id:'old-channel',panel_message_id:'m1'},service,'owner');
 assert.equal(first.ok,true);
 assert.equal(second.ok,true);
 assert.equal(cleared,2);
});


test('ticket panel publishing lock prevents duplicate concurrent publishes and releases on save',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-panel-lock-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  svc.configure({guildId:'g1',panelChannelId:'panel',actorId:'owner'});
  assert.equal(svc.beginPanelPublish('g1'),true);
  assert.equal(svc.beginPanelPublish('g1'),false);
  assert.equal(svc.abortPanelPublish('g1'),true);
  assert.equal(svc.beginPanelPublish('g1'),true);
  assert.equal(svc.setPanelMessage('g1','message-1','owner'),true);
  assert.equal(svc.getSettings('g1').panel_message_id,'message-1');
  assert.equal(svc.getSettings('g1').panel_publishing,0);
  assert.equal(svc.beginPanelPublish('g1'),true);
  assert.equal(svc.setPanelMessage('g1',null,'owner'),true);
  assert.equal(svc.getSettings('g1').panel_message_id,null);
  assert.equal(svc.getSettings('g1').panel_publishing,0);
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});


test('slash and button close flows lock participant messaging before transcript capture',()=>{
 const command=readFileSync(new URL('../src/commands/tickets/ticket.js',import.meta.url),'utf8');
 const service=readFileSync(new URL('../src/services/tickets.js',import.meta.url),'utf8');
 const slashClose=command.slice(command.indexOf("if(sub==='close')"),command.indexOf("if(sub==='reopen')"));
 const buttonClose=service.slice(service.indexOf("if(action==='close')"),service.indexOf(" return false;",service.indexOf("if(action==='close')")));
 for(const flow of [slashClose,buttonClose]){
  const lock=flow.indexOf("permissionOverwrites.edit");
  const transcript=flow.indexOf("archiveTicketTranscript");
  const finish=flow.indexOf("finishTransition");
  assert.ok(lock>=0 && transcript>lock && finish>transcript,'close must lock sending, then archive, then commit closed state');
 }
});


test('ticket creation cleanup still runs when closing the failed database record throws',async()=>{
 let deleted=false;
 const service={setStatus(){throw new Error('database unavailable');}};
 const ticket={ticket_id:9};
 const channel={toString:()=>'<#ticket-channel>',delete:async()=>{deleted=true;}};
 const result=await rollbackTicketCreation(service,ticket,'g1',channel,'intro failed');
 assert.deepEqual(result,{recordClosed:false,channelRemoved:true});
 assert.equal(deleted,true);
});

test('ticket channel cleanup reports success and failures without hiding orphan channels',async()=>{
 let deleted=false;
 const good={delete:async()=>{deleted=true;}};
 assert.equal(await cleanupTicketChannel(good,'test cleanup'),true);
 assert.equal(deleted,true);
 const bad={delete:async()=>{throw new Error('Missing Manage Channels');}};
 assert.equal(await cleanupTicketChannel(bad,'test cleanup'),false);
});


test('ticket participant rows cannot reference a different guild than their parent ticket',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-guild-integrity-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'channel-a',openerId:'user-a'});
  assert.throws(()=>db.prepare('INSERT INTO ticket_members (ticket_id,guild_id,user_id,added_by) VALUES (?,?,?,?)').run(ticket.ticket_id,'guild-b','user-b','staff'),/guild_id must match parent ticket/);
  db.prepare('INSERT INTO ticket_members (ticket_id,guild_id,user_id,added_by) VALUES (?,?,?,?)').run(ticket.ticket_id,'guild-a','user-b','staff');
  assert.throws(()=>db.prepare('UPDATE ticket_members SET guild_id=? WHERE ticket_id=? AND user_id=?').run('guild-b',ticket.ticket_id,'user-b'),/guild_id must match parent ticket/);
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'guild-a'),['user-b']);
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'guild-b'),[]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket status is hidden from ordinary members because it exposes configuration and recovery details',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-status-access-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  let reply;
  const interaction={
   inGuild:()=>true,guildId:'guild-a',channelId:'channel-a',user:{id:'member'},
   memberPermissions:new PermissionsBitField([]),
   member:{roles:{cache:new Map()}},
   options:{getSubcommand:()=> 'status'},
   reply:async payload=>{reply=payload;}
  };
  await ticketCommand.execute(interaction,{database:db});
  assert.equal(reply.ephemeral,true);
  assert.match(reply.content,/Only server managers/);
  assert.doesNotMatch(reply.content,/Transcript archive|Tickets needing manual permission review/);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('departed ticket staff are unassigned and claims are cleared',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-departed-staff-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const first=svc.create({guildId:'guild-a',channelId:'channel-1',openerId:'opener'});
  const second=svc.create({guildId:'guild-a',channelId:'channel-2',openerId:'opener-2'});
  const otherGuild=svc.create({guildId:'guild-b',channelId:'channel-3',openerId:'opener-3'});
  svc.assign(first.ticket_id,'guild-a','departed','admin');
  svc.claim(second.ticket_id,'guild-a','departed');
  svc.assign(otherGuild.ticket_id,'guild-b','departed','admin');
  const changed=svc.clearDepartedStaff('guild-a','departed');
  assert.equal(changed,2);
  assert.equal(svc.getById(first.ticket_id,'guild-a').assigned_to,null);
  assert.equal(svc.getById(second.ticket_id,'guild-a').claimed_by,null);
  assert.equal(svc.getById(otherGuild.ticket_id,'guild-b').assigned_to,'departed');
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('departed ticket participants lose their stored membership and direct access',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-member-departure-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'ticket-channel',openerId:'opener'});
  svc.addMember(ticket.ticket_id,'guild-a','departed','staff');
  let overwriteCleared=false;
  const channel={guild:{id:'guild-a'},permissionOverwrites:{edit:async(userId,permissions)=>{assert.equal(userId,'departed');assert.deepEqual(permissions,{ViewChannel:null,SendMessages:null,ReadMessageHistory:null});overwriteCleared=true;}}};
  const member={id:'departed',guild:{id:'guild-a',channels:{fetch:async()=>channel}}};
  const client={database:db,logger:{warn(){}}};
  const result=await handleTicketMemberDeparture(member,client);
  assert.deepEqual(result,{participantsRemoved:1,ownershipCleared:0,permissionFailures:0});
  assert.equal(overwriteCleared,true);
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'guild-a'),[]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket unassign clears only the active assignment for the matching open ticket',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-unassign-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'channel-a',openerId:'opener'});
  const other=svc.create({guildId:'guild-b',channelId:'channel-b',openerId:'opener-b'});
  assert.equal(svc.assign(ticket.ticket_id,'guild-a','staff-a','admin'),true);
  assert.equal(svc.assign(other.ticket_id,'guild-b','staff-b','admin'),true);
  assert.equal(svc.unassign(ticket.ticket_id,'guild-a','moderator'),true);
  assert.equal(svc.getById(ticket.ticket_id,'guild-a').assigned_to,null);
  assert.equal(svc.getById(other.ticket_id,'guild-b').assigned_to,'staff-b');
  assert.equal(svc.unassign(ticket.ticket_id,'guild-a','moderator'),false);
  assert.equal(svc.assign(ticket.ticket_id,'guild-a','staff-a','admin'),true);
  assert.equal(svc.beginTransition(ticket.ticket_id,'guild-a','open'),true);
  assert.equal(svc.unassign(ticket.ticket_id,'guild-a','moderator'),false);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket command exposes a separate unassign subcommand',()=>{
 const names=ticketCommand.data.options.map(option=>option.name);
 assert.ok(names.includes('unassign'));
});


test('ticket departure cleanup preserves participant record when Discord permission cleanup fails',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-departure-failure-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'ticket-channel',openerId:'opener'});
  svc.addMember(ticket.ticket_id,'guild-a','departed','staff');
  const channel={guild:{id:'guild-a'},permissionOverwrites:{edit:async()=>{throw new Error('Missing Manage Roles');}}};
  const member={id:'departed',guild:{id:'guild-a',channels:{fetch:async()=>channel}}};
  const result=await handleTicketMemberDeparture(member,{database:db,logger:{warn(){}}});
  assert.deepEqual(result,{participantsRemoved:0,ownershipCleared:0,permissionFailures:1});
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'guild-a'),['departed']);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket departure cleanup removes participant records when their ticket channel no longer exists',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-departure-missing-channel-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'deleted-channel',openerId:'opener'});
  svc.addMember(ticket.ticket_id,'guild-a','departed','staff');
  const member={id:'departed',guild:{id:'guild-a',channels:{fetch:async()=>{throw Object.assign(new Error('Unknown Channel'),{code:10003});}}}};
  const result=await handleTicketMemberDeparture(member,{database:db,logger:{warn(){}}});
  assert.deepEqual(result,{participantsRemoved:1,ownershipCleared:0,permissionFailures:0});
  assert.deepEqual(svc.listMembers(ticket.ticket_id,'guild-a'),[]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket reconciliation closes only confirmed missing-channel records and preserves uncertain or transitioning records',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-reconcile-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const missing=svc.create({guildId:'guild-a',channelId:'missing-channel',openerId:'member-a'});
  const unavailable=svc.create({guildId:'guild-a',channelId:'unavailable-channel',openerId:'member-b'});
  const pending=svc.create({guildId:'guild-a',channelId:'pending-channel',openerId:'member-c'});
  const duplicateA=svc.create({guildId:'guild-a',channelId:'duplicate-a',openerId:'member-d'});
  const duplicateB=svc.create({guildId:'guild-a',channelId:'duplicate-b',openerId:'member-d'});
  svc.addMember(missing.ticket_id,'guild-a','participant','staff');
  assert.equal(svc.beginTransition(pending.ticket_id,'guild-a','open'),true);
  const guild={id:'guild-a',channels:{fetch:async id=>{
   if(id===undefined)return new Map();
   if(id==='missing-channel')throw Object.assign(new Error('Unknown Channel'),{code:10003});
   if(id==='unavailable-channel')throw Object.assign(new Error('Missing Access'),{code:50001});
   return {id,guild:{id:'guild-a'}};
  }}};
  const result=await reconcileTicketRecords(guild,{database:db,logger:{warn(){}}});
  assert.deepEqual(result,{checked:4,closedMissing:1,unavailable:1,pendingTransitions:1,duplicates:1,orphanCandidates:[],orphanScanUnavailable:false});
  assert.equal(svc.getById(missing.ticket_id,'guild-a').status,'closed');
  assert.deepEqual(svc.listMembers(missing.ticket_id,'guild-a'),[]);
  assert.equal(svc.getById(unavailable.ticket_id,'guild-a').status,'open');
  assert.equal(svc.getById(pending.ticket_id,'guild-a').transitioning,1);
  assert.equal(svc.getById(duplicateA.ticket_id,'guild-a').status,'open');
  assert.equal(svc.getById(duplicateB.ticket_id,'guild-a').status,'open');
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket reconciliation reports DEMON-marked orphan channels without deleting them',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-orphans-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const tracked=svc.create({guildId:'guild-a',channelId:'tracked-channel',openerId:'member-a'});
  const trackedChannel={id:'tracked-channel',guild:{id:'guild-a'},type:0,topic:'DEMON ticket • opener:member-a'};
  const orphan={id:'orphan-channel',guild:{id:'guild-a'},type:0,topic:'DEMON ticket • opener:123456789012345678'};
  const unrelated={id:'ordinary-channel',guild:{id:'guild-a'},type:0,topic:'General chat'};
  const channels=new Map([[trackedChannel.id,trackedChannel],[orphan.id,orphan],[unrelated.id,unrelated]]);
  const guild={id:'guild-a',channels:{fetch:async id=>id?channels.get(id):channels}};
  const result=await reconcileTicketRecords(guild,{database:db,logger:{warn(){}}});
  assert.equal(result.orphanCandidates.length,1);
  assert.deepEqual(result.orphanCandidates[0],{channelId:'orphan-channel',openerId:'123456789012345678'});
  assert.equal(result.orphanScanUnavailable,false);
  assert.equal(svc.getById(tracked.ticket_id,'guild-a').status,'open');
  assert.equal(channels.has('orphan-channel'),true);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket reconciliation marks orphan scan incomplete when Discord channel listing fails',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-orphan-scan-error-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const guild={id:'guild-a',channels:{fetch:async id=>{if(id)throw Object.assign(new Error('Unknown Channel'),{code:10003});throw Object.assign(new Error('Missing Access'),{code:50001});}}};
  const result=await reconcileTicketRecords(guild,{database:db,logger:{warn(){}}});
  assert.equal(result.orphanScanUnavailable,true);
  assert.deepEqual(result.orphanCandidates,[]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket list service paginates in stable newest-first order and scopes counts by guild',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-list-pages-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  for(let n=1;n<=23;n++)svc.create({guildId:'guild-a',channelId:'channel-'+n,openerId:'member-'+n});
  svc.create({guildId:'guild-b',channelId:'other-guild-channel',openerId:'other-member'});
  assert.equal(svc.count('guild-a'),23);
  assert.equal(svc.count('guild-b'),1);
  assert.deepEqual(svc.list('guild-a',10,0).map(t=>t.ticket_id),[23,22,21,20,19,18,17,16,15,14]);
  assert.deepEqual(svc.list('guild-a',10,10).map(t=>t.ticket_id),[13,12,11,10,9,8,7,6,5,4]);
  assert.deepEqual(svc.list('guild-a',10,20).map(t=>t.ticket_id),[3,2,1]);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('ticket list command exposes an optional bounded page option',()=>{
 const list=ticketCommand.data.options.find(option=>option.name==='list');
 assert.ok(list);
 assert.equal(list.options[0].name,'page');
 assert.equal(list.options[0].required,false);
 assert.equal(list.options[0].min_value,1);
 assert.equal(list.options[0].max_value,100000);
});

test('ticket command exposes manager-only reconcile subcommand',()=>{
 const names=ticketCommand.data.options.map(option=>option.name);
 assert.ok(names.includes('reconcile'));
});


test('legacy ticket status updates cannot bypass an active transition lock',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-status-lock-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const ticket=svc.create({guildId:'guild-a',channelId:'channel-a',openerId:'opener'});
  assert.equal(svc.beginTransition(ticket.ticket_id,'guild-a','open'),true);
  assert.equal(svc.setStatus(ticket.ticket_id,'guild-a','closed','system','open'),false);
  assert.equal(svc.getById(ticket.ticket_id,'guild-a').status,'open');
  assert.equal(svc.getById(ticket.ticket_id,'guild-a').transitioning,1);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('startup ticket transition report warns about pending locks without changing them',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-transition-startup-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const svc=createTicketService(db);
  const first=svc.create({guildId:'guild-a',channelId:'channel-a',openerId:'opener-a'});
  const second=svc.create({guildId:'guild-b',channelId:'channel-b',openerId:'opener-b'});
  svc.beginTransition(first.ticket_id,'guild-a','open');
  svc.beginTransition(second.ticket_id,'guild-b','open');
  const warnings=[];
  const count=reportPendingTicketTransitions({database:db,logger:{warn:(message,meta)=>warnings.push({message,meta})}});
  assert.equal(count,2);
  assert.equal(warnings.length,2);
  assert.equal(svc.getById(first.ticket_id,'guild-a').transitioning,1);
  assert.equal(svc.getById(second.ticket_id,'guild-b').transitioning,1);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});


test('ticket database migrations upgrade a legacy schema without losing existing records',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-ticket-legacy-migration-'));
 const path=join(dir,'legacy.sqlite');
 const legacy=new Database(path);
 try {
  legacy.exec(`
   CREATE TABLE ticket_settings (
    guild_id TEXT PRIMARY KEY, category_id TEXT, panel_channel_id TEXT NOT NULL,
    support_role_id TEXT, transcript_channel_id TEXT, updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   );
   CREATE TABLE tickets (
    ticket_id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL, opener_id TEXT NOT NULL, claimed_by TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
    updated_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(guild_id,channel_id)
   );
   CREATE TABLE ticket_members (
    ticket_id INTEGER NOT NULL, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
    added_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(ticket_id,user_id),
    FOREIGN KEY(ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE
   );
   INSERT INTO ticket_settings(guild_id,panel_channel_id,updated_by) VALUES ('guild-a','panel-a','owner');
   INSERT INTO tickets(guild_id,channel_id,opener_id,status) VALUES ('guild-a','ticket-a','member-a','open');
  `);
 } finally {legacy.close();}
 const db=createDatabase(path);
 try {
  const settingColumns=db.prepare('PRAGMA table_info(ticket_settings)').all().map(x=>x.name);
  const ticketColumns=db.prepare('PRAGMA table_info(tickets)').all().map(x=>x.name);
  for(const column of ['max_open_tickets','panel_message_id','panel_publishing'])assert.ok(settingColumns.includes(column));
  for(const column of ['assigned_to','transitioning','priority','category_key'])assert.ok(ticketColumns.includes(column));
  const settings=db.prepare("SELECT * FROM ticket_settings WHERE guild_id='guild-a'").get();
  const ticket=db.prepare("SELECT * FROM tickets WHERE guild_id='guild-a' AND channel_id='ticket-a'").get();
  assert.equal(settings.max_open_tickets,1);
  assert.equal(settings.panel_message_id,null);
  assert.equal(settings.panel_publishing,0);
  assert.equal(ticket.assigned_to,null);
  assert.equal(ticket.transitioning,0);
  assert.equal(ticket.priority,'normal');
  assert.equal(ticket.category_key,'general');
  assert.equal(ticket.opener_id,'member-a');
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('permission snapshot restoration attempts every affected member even after one Discord failure',async()=>{
 const calls=[];
 const channel={permissionOverwrites:{edit:async(userId,permissions)=>{
  calls.push(userId);
  if(userId==='member-b')throw new Error('Missing Manage Roles');
 }}};
 const snapshots=new Map([
  ['member-a',{ViewChannel:null,SendMessages:true,ReadMessageHistory:false}],
  ['member-b',{ViewChannel:true,SendMessages:true,ReadMessageHistory:true}],
  ['member-c',{ViewChannel:false,SendMessages:false,ReadMessageHistory:null}]
 ]);
 const restored=await restoreTicketAccessSnapshots(channel,snapshots);
 assert.equal(restored,false);
 assert.deepEqual(calls,['member-a','member-b','member-c']);
});

test('runtime transcript export rejects public archive access before reading ticket history',async()=>{
 const view=PermissionsBitField.Flags.ViewChannel;
 const everyone={type:0,deny:{has:permission=>permission===view},allow:{has:()=>false}};
 const publicRole={type:0,deny:{has:()=>false},allow:{has:permission=>permission===view}};
 const archive={
  id:'archive',guild:{id:'guild-a'},type:0,
  permissionOverwrites:{cache:new Map([['everyone',everyone],['unexpected-role',publicRole]])},
  permissionsFor:()=>({has:()=>true}),
  send:async()=>{throw new Error('must not send');}
 };
 const guild={
  id:'guild-a',roles:{everyone:{id:'everyone'}},
  channels:{fetch:async()=>archive},
  members:{fetchMe:async()=>({id:'bot'})}
 };
 let historyRead=false;
 const source={messages:{fetch:async()=>{historyRead=true;return new Map();}}};
 const result=await archiveTicketTranscript(guild,{transcript_channel_id:'archive',support_role_id:'support'},{ticket_id:44},source,'staff');
 assert.equal(result.ok,false);
 assert.match(result.reason,/deny @everyone and grant View Channel only/);
 assert.equal(historyRead,false);
});

test('runtime transcript export rejects an archive channel from another guild',async()=>{
 const archive={id:'archive',guild:{id:'guild-b'},type:0};
 const guild={
  id:'guild-a',roles:{everyone:{id:'everyone'}},
  channels:{fetch:async()=>archive},
  members:{fetchMe:async()=>({id:'bot'})}
 };
 let historyRead=false;
 const source={messages:{fetch:async()=>{historyRead=true;return new Map();}}};
 const result=await archiveTicketTranscript(guild,{transcript_channel_id:'archive'},{ticket_id:45},source,'staff');
 assert.equal(result.ok,false);
 assert.match(result.reason,/deny @everyone and grant View Channel only/);
 assert.equal(historyRead,false);
});
