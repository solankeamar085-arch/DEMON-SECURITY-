import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createRulesVerificationService,handleRulesVerificationButton} from '../src/services/rulesVerification.js';

const guildId='20000000000000001',userId='30000000000000001',channelId='40000000000000001',roleId='50000000000000001';
function fixture({rollbackFails=false}={}){
 const dir=mkdtempSync(join(tmpdir(),'demon-verification-recovery-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 const svc=createRulesVerificationService(db);
 svc.saveVerification({guildId,channelId,verifiedRoleId:roleId,message:'Verify',actorId:userId});\n svc.setVerificationPanelMessage(guildId,'active-verification-message');
 svc.setVerificationEnabled(guildId,true,userId);
 db.exec("CREATE TRIGGER fail_verification_record BEFORE INSERT ON verification_records BEGIN SELECT RAISE(ABORT, 'simulated database failure'); END;");
 const role={id:roleId,guild:{id:guildId},managed:false,position:5};
 const bot={permissions:{has:()=>true},roles:{highest:{position:10}}};
 const assigned=new Set();
 const member={roles:{cache:{has:id=>assigned.has(id)},add:async r=>assigned.add(r.id),remove:async r=>{if(rollbackFails)throw new Error('simulated rollback failure');assigned.delete(r.id);}}};
 const guild={members:{fetch:async()=>member,fetchMe:async()=>bot},roles:{fetch:async()=>role},channels:{fetch:async()=>null}};
 const replies=[],errors=[];
 const interaction={isButton:()=>true,customId:'demon:verify:complete',inGuild:()=>true,guildId,channelId,user:{id:userId},guild,message:{id:'active-verification-message'},deferReply:async()=>{},editReply:async value=>replies.push(value)};
 const client={database:db,logger:{error:(...args)=>errors.push(args),warn:()=>{}}};
 return {dir,db,svc,assigned,replies,errors,interaction,client,close(){db.close();rmSync(dir,{recursive:true,force:true});}};
}

test('verification role is rolled back when its durable record cannot be saved',async()=>{
 const f=fixture();try{
  await handleRulesVerificationButton(f.interaction,f.client);
  assert.equal(f.assigned.has(roleId),false);
  assert.ok(f.replies.some(x=>String(x).includes('Verification could not be saved')));
  assert.equal(f.svc.isVerified(guildId,userId),false);
 }finally{f.close();}
});

test('verification reports manual review when record save and role rollback both fail',async()=>{
 const f=fixture({rollbackFails:true});try{
  await handleRulesVerificationButton(f.interaction,f.client);
  assert.equal(f.assigned.has(roleId),true);
  assert.ok(f.replies.some(x=>String(x).includes('manual review')||String(x).includes('contact a server administrator')));
  assert.ok(f.errors.some(x=>String(x[0]).includes('manual review required')));
 }finally{f.close();}
});

test('verification preflight API failures receive a safe response instead of leaving the interaction pending',async()=>{
 const f=fixture();
 try {
  f.interaction.guild.members.fetchMe=async()=>{throw new Error('simulated Discord API outage');};
  await handleRulesVerificationButton(f.interaction,f.client);
  assert.ok(f.replies.some(x=>String(x).includes('could not validate the verification role')));
  assert.equal(f.assigned.has(roleId),false);
  assert.equal(f.svc.isVerified(guildId,userId),false);
 } finally { f.close(); }
});
