import test from 'node:test';
import assert from 'node:assert/strict';
import {createRulesVerificationService,buildRulesPanel,buildVerificationPanel} from '../src/services/rulesVerification.js';
import verificationCommand from '../src/commands/verification/verification.js';
import {buildVerificationSetupPanel} from '../src/services/verificationSetupPanel.js';

function fakeDb(){
 const rules=new Map(),verification=new Map(),accepted=new Set(),verified=new Set();
 return {prepare(sql){return {
  run(...a){
   if(sql.startsWith('DELETE FROM rules_acceptances')){for(const k of [...accepted])if(k.startsWith(a[0]+':'))accepted.delete(k);return {changes:1};}
   if(sql.startsWith('INSERT INTO rules_panels')){rules.set(a[0],{guild_id:a[0],channel_id:a[1],title:a[2],description:a[3],banner_url:a[4],updated_by:a[5]});return {changes:1};}
   if(sql.startsWith('INSERT INTO verification_settings')){verification.set(a[0],{guild_id:a[0],channel_id:a[1],verified_role_id:a[2],unverified_role_id:a[3],log_channel_id:a[4],message:a[5],banner_url:a[6],enabled:1,updated_by:a[7]});return {changes:1};}
   if(sql.startsWith('UPDATE verification_settings SET enabled')){const r=verification.get(a[2]);if(r){r.enabled=a[0];r.updated_by=a[1];}return {changes:r?1:0};}
   if(sql.startsWith('INSERT OR IGNORE INTO rules_acceptances')){const k=a.join(':');if(accepted.has(k))return {changes:0};accepted.add(k);return {changes:1};}
   if(sql.startsWith('INSERT OR IGNORE INTO verification_records')){const k=a.join(':');if(verified.has(k))return {changes:0};verified.add(k);return {changes:1};}
   return {changes:0};
  },
  get(...a){
   if(sql.includes('FROM rules_panels'))return rules.get(a[0]);
   if(sql.includes('FROM verification_settings'))return verification.get(a[0]);
   if(sql.includes('FROM rules_acceptances'))return accepted.has(a.join(':'))?{ok:1}:undefined;
   if(sql.includes('FROM verification_records'))return verified.has(a.join(':'))?{ok:1}:undefined;
   return undefined;
  }
 };}};
}
test('rules and verification configuration is isolated by guild',()=>{
 const svc=createRulesVerificationService(fakeDb());
 svc.saveRules({guildId:'guild-a',channelId:'rules-a',title:'Rules',description:'Be kind',actorId:'admin'});
 svc.saveVerification({guildId:'guild-a',channelId:'verify-a',verifiedRoleId:'role-a',message:'Verify',actorId:'admin'});
 assert.equal(svc.getRules('guild-b'),null);
 assert.equal(svc.getVerification('guild-b'),null);
 assert.equal(svc.getRules('guild-a').channel_id,'rules-a');
});
test('rules acceptance and verification records are idempotent and guild scoped',()=>{
 const svc=createRulesVerificationService(fakeDb());
 assert.equal(svc.hasAcceptedRules('g1','u1'),false);
 assert.equal(svc.acceptRules('g1','u1'),true);
 assert.equal(svc.acceptRules('g1','u1'),false);
 assert.equal(svc.hasAcceptedRules('g1','u1'),true);
 assert.equal(svc.hasAcceptedRules('g2','u1'),false);
 assert.equal(svc.recordVerified('g1','u1'),true);
 assert.equal(svc.recordVerified('g1','u1'),false);
 assert.equal(svc.isVerified('g2','u1'),false);
});
test('verification enable toggle updates only configured guild',()=>{
 const svc=createRulesVerificationService(fakeDb());
 svc.saveVerification({guildId:'g1',channelId:'c',verifiedRoleId:'r',message:'Verify',actorId:'a'});
 assert.equal(svc.setVerificationEnabled('g1',false,'a'),true);
 assert.equal(svc.getVerification('g1').enabled,0);
 assert.equal(svc.setVerificationEnabled('g2',true,'a'),false);
});
test('rules and verification panels expose their expected action buttons',()=>{
 const rules=buildRulesPanel({title:'Rules',description:'Read carefully'},'Test Server');
 const verify=buildVerificationPanel({message:'Press verify'},'Test Server');
 assert.equal(rules.components[0].components[0].data.custom_id,'demon:rules:accept');
 assert.equal(verify.components[0].components[0].data.custom_id,'demon:verify:complete');
});


test('changing published rules requires members to accept the updated rules again',()=>{
 const svc=createRulesVerificationService(fakeDb());
 svc.saveRules({guildId:'g1',channelId:'rules',title:'Rules v1',description:'Be respectful',actorId:'owner'});
 assert.equal(svc.acceptRules('g1','u1'),true);
 assert.equal(svc.hasAcceptedRules('g1','u1'),true);
 svc.saveRules({guildId:'g1',channelId:'rules',title:'Rules v2',description:'Be respectful',actorId:'owner'});
 assert.equal(svc.hasAcceptedRules('g1','u1'),false);
 assert.equal(svc.acceptRules('g1','u1'),true);
 assert.equal(svc.hasAcceptedRules('g1','u1'),true);
});

test('verification setup opens its own panel without slash options',()=>{
 const setup=verificationCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const client={database:fakeDb()};
 const panel=buildVerificationSetupPanel({guildId:'g1',guild:{name:'Test Server'}},client);
 assert.equal(panel.ephemeral,true);
 assert.equal(panel.embeds[0].toJSON().title,'DEMON • Verification Control Center');
 const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
 assert.ok(ids.some(id=>id.startsWith('demon:verifysetup:channel:')));
 assert.ok(ids.some(id=>id.startsWith('demon:verifysetup:verified:')));
 assert.ok(ids.some(id=>id.startsWith('demon:verifysetup:publish:')));
});
