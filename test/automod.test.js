import test from 'node:test';
import {EventEmitter} from 'node:events';
import {Events,PermissionsBitField} from 'discord.js';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createAutoModService} from '../src/services/automod.js';
import automodCommand from '../src/commands/moderation/automod.js';
import {buildAutoModSetupPanel} from '../src/services/autoModSetupPanel.js';
import {registerAutoModListeners} from '../src/services/automodListener.js';
test('AutoMod settings and filters are isolated per guild',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-automod-'));const db=createDatabase(join(dir,'test.sqlite')),s=createAutoModService(db);
 const a='20000000000000001',b='40000000000000001',actor='50000000000000001';
 assert.equal(s.getSettings(a).enabled,false);
 s.setEnabled(a,true,actor);s.setFilter(a,'caps',true,actor);
 assert.equal(s.getSettings(a).enabled,true);assert.equal(s.getSettings(a).filters.caps,true);
 assert.equal(s.getSettings(b).enabled,false);assert.equal(s.getSettings(b).filters.caps,false);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('AutoMod exemptions support users, roles and channels and remain guild-scoped',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-automod-exempt-'));const db=createDatabase(join(dir,'test.sqlite')),s=createAutoModService(db);
 const g='20000000000000001',other='40000000000000001',actor='50000000000000001',user='30000000000000001',role='60000000000000001',channel='70000000000000001';
 s.addExemption(g,'user',user,actor);s.addExemption(g,'role',role,actor);s.addExemption(g,'channel',channel,actor);
 assert.equal(s.isExempt(g,{userId:user}),true);assert.equal(s.isExempt(g,{roleIds:[role]}),true);assert.equal(s.isExempt(g,{channelId:channel}),true);
 assert.equal(s.isExempt(other,{userId:user}),false);assert.equal(s.removeExemption(g,'user',user,actor),true);assert.equal(s.isExempt(g,{userId:user}),false);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('AutoMod rejects invalid filters and identifiers',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-automod-invalid-'));const db=createDatabase(join(dir,'test.sqlite')),s=createAutoModService(db);
 assert.throws(()=>s.setFilter('bad','unknown',true,'50000000000000001'),/Invalid Discord ID/);
 assert.throws(()=>s.setFilter('20000000000000001','unknown',true,'50000000000000001'),/Unknown AutoMod filter/);
 db.close();rmSync(dir,{recursive:true,force:true});
});

test('AutoMod setup opens a standalone panel with filter and exemption controls',()=>{
 const setup=automodCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-automod-panel-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const panel=buildAutoModSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • AutoMod Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.includes('demon:automodpanel:enable'));
  assert.ok(ids.includes('demon:automodpanel:filter'));
  assert.ok(ids.includes('demon:automodpanel:add-user'));
  assert.ok(ids.includes('demon:automodpanel:add-role'));
  assert.ok(ids.includes('demon:automodpanel:add-channel'));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});


test('AutoMod still filters messages that begin with the configured command prefix',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-automod-prefix-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 const client=new EventEmitter();client.database=db;client.logger={error(){}};
 registerAutoModListeners(client);
 const guildId='20000000000000001',userId='30000000000000001';
 const member={roles:{cache:{map(){return [];}}}};
 let deleted=false;
 const message={
  guild:{
   id:guildId,
   members:{me:{permissionsIn(){
    return {has(flag){return flag===PermissionsBitField.Flags.ManageMessages;}};
   }}}
  },
  author:{id:userId,bot:false},webhookId:null,system:false,
  content:'d!hello discord.gg/exampleInvite',channelId:'70000000000000001',id:'80000000000000001',
  member,mentions:{users:new Map(),roles:new Map()},
  async delete(){deleted=true;}
 };
 try{
  const service=createAutoModService(db);service.setEnabled(guildId,true,'50000000000000001');
  const handler=client.listeners(Events.MessageCreate)[0];
  await handler(message);
  assert.equal(deleted,true,'prefix-prefixed invite content must not bypass AutoMod');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM security_incidents WHERE guild_id=?').get(guildId).count,1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
