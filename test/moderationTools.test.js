import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createModerationToolsService} from '../src/services/moderationTools.js';
import {createModerationService} from '../src/services/moderation.js';
import moderationCommand from '../src/commands/moderation/moderation.js';
import {buildModerationSetupPanel,handleModerationSetupPanel} from '../src/services/moderationSetupPanel.js';
import lockdownCommand from '../src/commands/moderation/lockdown.js';
test('warning thresholds are guild-scoped, bounded and count recorded warnings',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-tools-')),db=createDatabase(join(dir,'test.sqlite'));
 const tools=createModerationToolsService(db),mod=createModerationService(db);
 const a='20000000000000001',b='40000000000000001',target='30000000000000001',actor='50000000000000001';
 assert.equal(tools.getWarningThreshold(a),3);
 tools.setWarningThreshold(a,5,actor);
 mod.addCase({guildId:a,action:'warn',targetId:target,moderatorId:actor,reason:'one'});
 mod.addCase({guildId:a,action:'warn',targetId:target,moderatorId:actor,reason:'two'});
 assert.equal(tools.countWarnings(a,target),2);
 assert.equal(tools.getWarningThreshold(a),5);
 assert.equal(tools.getWarningThreshold(b),3);
 assert.throws(()=>tools.setWarningThreshold(a,0,actor),/between 1 and 25/);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('channel lockdown state is guild-scoped and can be cleared',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-lockdown-')),db=createDatabase(join(dir,'test.sqlite'));
 const tools=createModerationToolsService(db),g='20000000000000001',other='40000000000000001',channel='30000000000000001',everyone='60000000000000001',actor='50000000000000001';
 tools.saveLockdown({guildId:g,channelId:channel,everyoneRoleId:everyone,previousState:-1,actorId:actor});
 assert.equal(tools.getLockdown(g,channel).previous_send_messages,-1);
 assert.equal(tools.listLockdowns(g).length,1);
 assert.equal(tools.listLockdowns(other).length,0);
 assert.equal(tools.getLockdown(other,channel),null);
 assert.equal(tools.clearLockdown(g,channel,actor).previous_send_messages,-1);
 assert.equal(tools.getLockdown(g,channel),null);
 db.close();rmSync(dir,{recursive:true,force:true});
});

test('moderation setup opens a dedicated control center',()=>{
 const setup=moderationCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-moderation-panel-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const panel=buildModerationSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Moderation Control Center');
  assert.ok(panel.components[0].components.some(component=>component.data.custom_id==='demon:moderationpanel:warning'));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});


test('warning threshold update rolls back when audit logging fails',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-warn-audit-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const tools=createModerationToolsService(db),guild='20000000000000001',actor='50000000000000001';
  tools.setWarningThreshold(guild,4,actor);
  db.exec("CREATE TRIGGER reject_mod_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  assert.throws(()=>tools.setWarningThreshold(guild,7,actor),/audit unavailable/);
  assert.equal(tools.getWarningThreshold(guild),4);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('unlock record remains when audit logging fails so recovery can be retried',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-unlock-audit-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const tools=createModerationToolsService(db),guild='20000000000000001',channel='30000000000000001',everyone='60000000000000001',actor='50000000000000001';
  tools.saveLockdown({guildId:guild,channelId:channel,everyoneRoleId:everyone,previousState:-1,actorId:actor});
  db.exec("CREATE TRIGGER reject_mod_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  assert.throws(()=>tools.clearLockdown(guild,channel,actor),/audit unavailable/);
  assert.equal(tools.getLockdown(guild,channel).previous_send_messages,-1);
  db.exec('DROP TRIGGER reject_mod_audit');
  assert.equal(tools.clearLockdown(guild,channel,actor).previous_send_messages,-1);
  assert.equal(tools.getLockdown(guild,channel),null);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('moderation warning panel hides internal database errors',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-panel-error-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guild='20000000000000001',actor='50000000000000001',errors=[],replies=[];
  db.exec("CREATE TRIGGER reject_mod_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'private SQL failure'); END");
  const interaction={
   inGuild:()=>true,guildId:guild,guild:{ownerId:'60000000000000001'},user:{id:actor},
   member:{id:actor,guild:{ownerId:'60000000000000001'},permissions:{has:()=>true}},
   customId:'demon:moderationpanel:warning-modal',deferred:false,replied:false,
   isModalSubmit:()=>true,fields:{getTextInputValue:()=> '5'},
   reply:async payload=>{replies.push(payload);return payload;}
  };
  await handleModerationSetupPanel(interaction,{database:db,logger:{error:(message,meta)=>errors.push({message,meta})}});
  assert.match(replies[0].content,/internal error/i);
  assert.doesNotMatch(replies[0].content,/private SQL failure|SQL/i);
  assert.equal(createModerationToolsService(db).getWarningThreshold(guild),3);
  assert.ok(errors.length>=1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('lockdown retains its recovery record when Discord permission update fails',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-lockdown-api-failure-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',channelId='30000000000000001',actorId='50000000000000001',everyoneId='60000000000000001';
  const replies=[],warnings=[];
  const channel={
   id:channelId,permissionOverwrites:{cache:new Map(),edit:async()=>{throw new Error('Discord request timed out');}},
  };
  const guild={
   id:guildId,ownerId:'70000000000000001',roles:{everyone:{id:everyoneId}},
   members:{me:{permissionsIn:()=>({has:()=>true})}}
  };
  const client={database:db,logger:{warn:(message,meta)=>warnings.push({message,meta})}};
  const interaction={
   inGuild:()=>true,guildId,guild,client,user:{id:actorId},
   member:{id:actorId,guild,permissions:{has:()=>true}},
   options:{getChannel:()=>channel,getSubcommand:()=>'lock'},
   reply:async payload=>{replies.push(payload);return payload;}
  };
  await lockdownCommand.execute(interaction,client);
  const saved=createModerationToolsService(db).getLockdown(guildId,channelId);
  assert.ok(saved,'recovery record must remain after an ambiguous Discord API failure');
  assert.equal(saved.previous_send_messages,-1);
  assert.match(replies[0].content,/saved previous permission state was retained/i);
  assert.equal(warnings.length,1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});


test('moderation panel returns a safe message when initial database reads fail',()=>{
 const errors=[];
 const panel=buildModerationSetupPanel({guildId:'20000000000000001',guild:{name:'Test'}},{
  database:{prepare(){throw new Error('private database failure');},transaction(fn){return (...args)=>fn(...args);}},
  logger:{error:(message,meta)=>errors.push({message,meta})}
 });
 assert.match(panel.content,/internal error/i);
 assert.doesNotMatch(panel.content,/private database failure/i);
 assert.equal(errors.length,1);
});

test('moderation panel case list handles database read failures safely',async()=>{
 const replies=[],errors=[],guildId='20000000000000001',actorId='50000000000000001';
 const guild={id:guildId,ownerId:'60000000000000001'};
 const interaction={
  inGuild:()=>true,guildId,guild,user:{id:actorId},
  member:{id:actorId,guild,permissions:{has:()=>true}},
  customId:'demon:moderationpanel:cases',deferred:false,replied:false,
  isModalSubmit:()=>false,isButton:()=>true,
  reply:async payload=>{replies.push(payload);return payload;}
 };
 await handleModerationSetupPanel(interaction,{
  database:{prepare(){throw new Error('private database failure');},transaction(fn){return (...args)=>fn(...args);}},
  logger:{error:(message,meta)=>errors.push({message,meta})}
 });
 assert.match(replies[0].content,/internal error/i);
 assert.doesNotMatch(replies[0].content,/private database failure/i);
 assert.equal(errors.length,1);
});


test('unlock reports restored permissions separately when recovery record audit cannot be cleared',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-unlock-audit-command-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',channelId='30000000000000001',actorId='50000000000000001',everyoneId='60000000000000001';
  const tools=createModerationToolsService(db);
  tools.saveLockdown({guildId,channelId,everyoneRoleId:everyoneId,previousState:-1,actorId});
  db.exec("CREATE TRIGGER reject_unlock_audit BEFORE INSERT ON audit_events WHEN NEW.event_type='moderation.channel_unlocked' BEGIN SELECT RAISE(ABORT,'private audit failure'); END");
  let restored=null;
  const channel={id:channelId,permissionOverwrites:{cache:new Map(),edit:async(_role,permissions)=>{restored=permissions.SendMessages;}}};
  const guild={id:guildId,ownerId:'70000000000000001',roles:{everyone:{id:everyoneId}},members:{me:{permissionsIn:()=>({has:()=>true})}}};
  const replies=[];
  const interaction={
   inGuild:()=>true,guildId,guild,user:{id:actorId},member:{id:actorId,guild,permissions:{has:()=>true}},
   options:{getChannel:()=>channel,getSubcommand:()=> 'unlock'},
   reply:async payload=>{replies.push(payload);return payload;}
  };
  await lockdownCommand.execute(interaction,{database:db,logger:{error:()=>{},warn:()=>{}}});
  assert.equal(restored,null);
  assert.match(replies[0].content,/permission state was restored/i);
  assert.ok(tools.getLockdown(guildId,channelId),'recovery record remains available for manual review');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
