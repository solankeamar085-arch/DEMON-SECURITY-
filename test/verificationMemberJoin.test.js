import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createRoleService} from '../src/services/roles.js';
import {createRulesVerificationService,handleVerificationMemberJoin} from '../src/services/rulesVerification.js';

const guildId='20000000000000001',userId='30000000000000001';
const channelId='40000000000000001',verifiedId='50000000000000001',pendingId='60000000000000001';
function setup(){
 const dir=mkdtempSync(join(tmpdir(),'demon-verification-join-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 const roles=new Map([
  [verifiedId,{id:verifiedId,guild:{id:guildId},managed:false,position:5}],
  [pendingId,{id:pendingId,guild:{id:guildId},managed:false,position:4}]
 ]);
 const guild={id:guildId,roles:{fetch:async id=>roles.get(id)||null},members:{fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{position:10}}})}};
 const service=createRulesVerificationService(db);
 service.saveVerification({guildId,channelId,verifiedRoleId:verifiedId,unverifiedRoleId:pendingId,message:'Verify',actorId:userId});
 const assigned=[];
 const member={id:userId,user:{bot:false},guild,roles:{cache:{has:id=>assigned.includes(id)},add:async role=>assigned.push(role.id)}};
 const client={database:db,logger:{warn:()=>{}}};
 return {dir,db,service,roles,member,assigned,client,close(){db.close();rmSync(dir,{recursive:true,force:true});}};
}

test('verification assigns the configured unverified role to a new member',async()=>{
 const f=setup();try{
  f.service.setVerificationEnabled(guildId,true,userId);
  assert.equal(await handleVerificationMemberJoin(f.member,f.client),true);
  assert.deepEqual(f.assigned,[pendingId]);
 }finally{f.close();}
});

test('verification restores verified role to a previously verified returning member',async()=>{
 const f=setup();try{
  f.service.setVerificationEnabled(guildId,true,userId);
  f.service.recordVerified(guildId,userId);
  assert.equal(await handleVerificationMemberJoin(f.member,f.client),true);
  assert.deepEqual(f.assigned,[verifiedId]);
 }finally{f.close();}
});

test('verification join handler does nothing when disabled or for bot accounts',async()=>{
 const f=setup();try{
  assert.equal(await handleVerificationMemberJoin(f.member,f.client),false);
  f.service.setVerificationEnabled(guildId,true,userId);
  f.member.user.bot=true;
  assert.equal(await handleVerificationMemberJoin(f.member,f.client),false);
  assert.deepEqual(f.assigned,[]);
 }finally{f.close();}
});

test('verification join handler refuses protected roles and leaves member unchanged',async()=>{
 const f=setup();try{
  f.service.setVerificationEnabled(guildId,true,userId);
  createRoleService(f.db).protectRole(guildId,pendingId,'Keep protected',userId);
  assert.equal(await handleVerificationMemberJoin(f.member,f.client),false);
  assert.deepEqual(f.assigned,[]);
 }finally{f.close();}
});
