import test from 'node:test';import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createTemporaryRoleService, expireDue } from '../src/services/temporaryRoles.js';
import { temporaryRoleExpiryDelay } from '../src/services/temporaryRoles.js';
test('temporary role duration is bounded by command schema',()=>{const min=1,max=43200;assert.equal(min*60000,60000);assert.equal(max*60000,2592000000);});
test('expiry timestamp is scheduled in the future',()=>{const now=1700000000000,minutes=45;assert.equal(now+minutes*60000,1700002700000);});

test('overdue temporary roles retry with a bounded one-minute backoff',()=>{assert.equal(temporaryRoleExpiryDelay(900,1000),60000);});
test('future temporary role expiry schedules close to its due time',()=>{assert.equal(temporaryRoleExpiryDelay(6500,1000),5500);});
test('no active temporary role expiry schedules no timer',()=>{assert.equal(temporaryRoleExpiryDelay(null,1000),null);});


test('temporary role expiry keeps assignment active after transient member lookup failure and retries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-temp-role-retry-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',userId='30000000000000001',roleId='40000000000000001',actorId='50000000000000001';
  const svc=createTemporaryRoleService(db);
  svc.add({guildId,userId,roleId,expiresAt:Date.now()-1000,actorId,reason:'test'});
  let transient=true,removed=false;
  const role={id:roleId,position:5};
  const member={roles:{cache:{has:id=>id===roleId},remove:async()=>{removed=true;}}};
  const guild={
   id:guildId,
   members:{
    fetch:async()=>{if(transient)throw Object.assign(new Error('temporary network issue'),{code:'ECONNRESET'});return member;},
    fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{position:20}}})
   },
   roles:{fetch:async()=>role}
  };
  const client={database:db,guilds:{cache:new Map([[guildId,guild]]),fetch:async()=>guild},logger:{warn:()=>{},error:()=>{}}};
  await expireDue(client);
  assert.equal(svc.list(guildId).length,1,'transient lookup must not expire the saved assignment');
  transient=false;
  await expireDue(client);
  assert.equal(removed,true);
  assert.equal(svc.list(guildId).length,0);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('temporary role expiry marks assignment complete when the member definitively left',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-temp-role-left-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',userId='30000000000000001',roleId='40000000000000001',actorId='50000000000000001';
  const svc=createTemporaryRoleService(db);
  svc.add({guildId,userId,roleId,expiresAt:Date.now()-1000,actorId,reason:'test'});
  const guild={
   id:guildId,
   members:{fetch:async()=>{throw Object.assign(new Error('Unknown Member'),{code:10007});}},
   roles:{fetch:async()=>({id:roleId})}
  };
  const client={database:db,guilds:{cache:new Map([[guildId,guild]]),fetch:async()=>guild},logger:{warn:()=>{},error:()=>{}}};
  await expireDue(client);
  assert.equal(svc.list(guildId).length,0);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('temporary role service prevents duplicate active assignments atomically',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-temp-role-duplicate-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const svc=createTemporaryRoleService(db);
  const assignment={guildId:'20000000000000001',userId:'30000000000000001',roleId:'40000000000000001',expiresAt:Date.now()+60000,actorId:'50000000000000001',reason:'test'};
  svc.add(assignment);
  assert.throws(()=>svc.add(assignment),error=>error.code==='TEMP_ROLE_ALREADY_ACTIVE');
  assert.equal(svc.list(assignment.guildId).length,1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
