import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createModerationService} from '../src/services/moderation.js';
import {listAuditEvents} from '../src/services/audit.js';
import command from '../src/commands/moderation/casereview.js';

test('manual pending-case review is guild-scoped, one-time and audited',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-case-review-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const svc=createModerationService(db),guild='20000000000000001',other='20000000000000002',actor='50000000000000001',target='30000000000000001';
  const applied=svc.beginCase({guildId:guild,action:'ban',targetId:target,moderatorId:actor,reason:'uncertain'});
  const notApplied=svc.beginCase({guildId:guild,action:'kick',targetId:target,moderatorId:actor,reason:'rejected'});
  const foreign=svc.beginCase({guildId:other,action:'ban',targetId:target,moderatorId:actor,reason:'other'});
  assert.equal(svc.reviewPendingCase(guild,applied,actor,'applied','Checked Discord ban list'),true);
  assert.equal(svc.getCase(guild,applied).status,'active');
  assert.equal(svc.reviewPendingCase(guild,applied,actor,'not_applied','duplicate'),false);
  assert.equal(svc.reviewPendingCase(guild,notApplied,actor,'not_applied','Confirmed absent'),true);
  assert.equal(svc.getCase(guild,notApplied).status,'failed');
  assert.equal(svc.getCase(other,foreign).status,'pending');
  const event=listAuditEvents(db,guild,10).find(row=>row.event_type==='moderation.action_reviewed');
  assert.equal(event.actor_id,actor);
  assert.equal(event.details.reviewedManually,true);
  assert.equal(event.details.reviewNote,'Confirmed absent');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('manual pending-case review rolls back if audit write fails',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-case-review-atomic-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const svc=createModerationService(db),guild='20000000000000001',actor='50000000000000001',target='30000000000000001';
  const number=svc.beginCase({guildId:guild,action:'timeout',targetId:target,moderatorId:actor,reason:'uncertain'});
  db.exec("CREATE TRIGGER reject_case_review BEFORE INSERT ON audit_events WHEN NEW.event_type='moderation.action_reviewed' BEGIN SELECT RAISE(ABORT,'private SQL detail'); END");
  assert.throws(()=>svc.reviewPendingCase(guild,number,actor,'applied','verified'),/private SQL detail/);
  assert.equal(svc.getCase(guild,number).status,'pending');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('casereview command requires Manage Server and records owner review privately',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-case-review-command-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',actorId='50000000000000001',targetId='30000000000000001';
  const number=createModerationService(db).beginCase({guildId,action:'ban',targetId,moderatorId:actorId,reason:'needs review'});
  const replies=[],guild={id:guildId,ownerId:actorId};
  const interaction={
   guild,guildId,user:{id:actorId},member:{id:actorId,guild,permissions:{has:()=>false}},inGuild:()=>true,
   options:{getInteger:()=>number,getString:name=>name==='outcome'?'applied':'Reviewed Discord ban status'},
   reply:async payload=>{replies.push(payload);return payload;}
  };
  await command.execute(interaction,{database:db,logger:{error:()=>{}}});
  assert.equal(replies[0].ephemeral,true);
  assert.match(replies[0].content,/marked applied/i);
  assert.equal(createModerationService(db).getCase(guildId,number).status,'active');
  const denied=[];
  const otherGuild={id:guildId,ownerId:'50000000000000009'};
  await command.execute({...interaction,guild:otherGuild,member:{id:actorId,guild:otherGuild,permissions:{has:()=>false}},reply:async p=>{denied.push(p);return p;}},{database:db});
  assert.match(denied[0].content,/required server permission/i);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
