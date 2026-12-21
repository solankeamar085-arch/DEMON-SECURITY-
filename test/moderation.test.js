import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createModerationService} from '../src/services/moderation.js';
test('moderation case numbering, lookup and history are guild-scoped',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-')); const db=createDatabase(join(dir,'test.sqlite'));
 const s=createModerationService(db),a='20000000000000001',b='40000000000000001',u='30000000000000001',m='50000000000000001';
 assert.equal(s.addCase({guildId:a,action:'warn',targetId:u,moderatorId:m,reason:'First'}),1);
 assert.equal(s.addCase({guildId:a,action:'timeout',targetId:u,moderatorId:m,reason:'Second'}),2);
 assert.equal(s.addCase({guildId:b,action:'warn',targetId:u,moderatorId:m,reason:'Other server'}),1);
 assert.equal(s.getCase(a,2).action,'timeout'); assert.equal(s.getCase(b,2),null);
 assert.equal(s.listCases(a,u).length,2); assert.equal(s.getWarnings(a,u).length,1);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('moderation service validates IDs and actions and sanitizes reasons',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-invalid-'));const db=createDatabase(join(dir,'test.sqlite'));const s=createModerationService(db);
 const base={guildId:'20000000000000001',targetId:'30000000000000001',moderatorId:'50000000000000001'};
 assert.throws(()=>s.addCase({...base,action:'unknown'}),/Invalid moderation action/);
 assert.throws(()=>s.addCase({...base,guildId:'invalid',action:'warn'}),/Invalid Discord ID/);
 const n=s.addCase({...base,action:'warn',reason:'hello\nworld'});assert.equal(s.getCase(base.guildId,n).reason,'hello world');
 db.close();rmSync(dir,{recursive:true,force:true});
});

test('recent moderation cases are listed in reverse case order and guild-scoped',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-recent-cases-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const service=createModerationService(db),guild='20000000000000001',other='40000000000000001',user='30000000000000001',actor='50000000000000001';
  service.addCase({guildId:guild,action:'warn',targetId:user,moderatorId:actor,reason:'First'});
  service.addCase({guildId:guild,action:'timeout',targetId:user,moderatorId:actor,reason:'Second'});
  assert.deepEqual(service.listRecentCases(guild,10).map(row=>row.case_number),[2,1]);
  assert.equal(service.listRecentCases(other,10).length,0);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('warning history rejects malformed guild and target IDs without querying',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-warning-scope-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const service=createModerationService(db),guild='20000000000000001',target='30000000000000001',actor='50000000000000001';
  service.addCase({guildId:guild,action:'warn',targetId:target,moderatorId:actor,reason:'Valid warning'});
  assert.equal(service.getWarnings(guild,target).length,1);
  assert.deepEqual(service.getWarnings('invalid',target),[]);
  assert.deepEqual(service.getWarnings(guild,'invalid'),[]);
  assert.deepEqual(service.getWarnings(null,target),[]);
  assert.deepEqual(service.getWarnings(guild,null),[]);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('moderation action cases move from pending to active or failed exactly once',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-action-state-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const service=createModerationService(db),guild='20000000000000001',target='30000000000000001',actor='50000000000000001';
  const pending=service.beginCase({guildId:guild,action:'ban',targetId:target,moderatorId:actor,reason:'Review'});
  assert.equal(service.getCase(guild,pending).status,'pending');
  assert.equal(service.completeCase(guild,pending,actor),true);
  assert.equal(service.getCase(guild,pending).status,'active');
  assert.equal(service.completeCase(guild,pending,actor),false);
  const failed=service.beginCase({guildId:guild,action:'kick',targetId:target,moderatorId:actor,reason:'Rejected'});
  assert.equal(service.failCase(guild,failed,actor,50013),true);
  assert.equal(service.getCase(guild,failed).status,'failed');
  assert.equal(service.failCase(guild,failed,actor,50013),false);
  const events=db.prepare("SELECT event_type FROM audit_events WHERE guild_id=? ORDER BY id").all(guild).map(x=>x.event_type);
  assert.deepEqual(events,['moderation.action_pending','moderation.action_completed','moderation.action_pending','moderation.action_failed']);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('moderation action state and audit writes roll back together',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-action-atomic-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const service=createModerationService(db),guild='20000000000000001',target='30000000000000001',actor='50000000000000001';
  db.exec("CREATE TRIGGER reject_pending_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  assert.throws(()=>service.beginCase({guildId:guild,action:'ban',targetId:target,moderatorId:actor}),/audit unavailable/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM moderation_cases').get().count,0);
  db.exec('DROP TRIGGER reject_pending_audit');
  const n=service.beginCase({guildId:guild,action:'ban',targetId:target,moderatorId:actor});
  db.exec("CREATE TRIGGER reject_finish_audit BEFORE INSERT ON audit_events WHEN NEW.event_type='moderation.action_completed' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  assert.throws(()=>service.completeCase(guild,n,actor),/audit unavailable/);
  assert.equal(service.getCase(guild,n).status,'pending');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
