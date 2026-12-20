import test from 'node:test';import assert from 'node:assert/strict';import {parseStarEmoji,buildStarboardEmbed,canPublishToStarboard} from '../src/services/starboard.js';
import {PermissionsBitField} from 'discord.js';
test('unicode star emoji is accepted',()=>assert.deepEqual(parseStarEmoji('⭐'),{key:'⭐',display:'⭐'}));
test('custom emoji markup uses emoji ID as stable key',()=>assert.deepEqual(parseStarEmoji('<:goldstar:123456789012345678>'),{key:'123456789012345678',display:'<:goldstar:123456789012345678>'}));
test('invalid multiword emoji input is rejected',()=>assert.throws(()=>parseStarEmoji('star emoji')));
test('starboard embed links to original message',()=>{const e=buildStarboardEmbed({author:{tag:'Member#0001',id:'123',displayAvatarURL:()=> 'https://cdn.example/avatar.png'},content:'Hello',url:'https://discord.com/channels/g/c/m',guild:{name:'Test'},attachments:[]},5,'⭐');assert.match(e.data.fields[0].value,/Jump to message/);assert.match(e.data.description,/Hello/);});

test('starboard destination requires view, send, embed and history permissions',()=>{const required=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks,PermissionsBitField.Flags.ReadMessageHistory];const channel=bits=>({guild:{id:'g1'},isTextBased:()=>true,permissionsFor:()=>({has:flags=>flags.every(flag=>bits.includes(flag))})});const member={id:'bot'};assert.equal(canPublishToStarboard(channel(required),member,'g1'),true);assert.equal(canPublishToStarboard(channel(required.slice(0,3)),member,'g1'),false);assert.equal(canPublishToStarboard(channel(required),null,'g1'),false);assert.equal(canPublishToStarboard(null,member,'g1'),false);});
test('starboard refuses a destination from another server',()=>{const required=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks,PermissionsBitField.Flags.ReadMessageHistory];const channel={guild:{id:'g2'},isTextBased:()=>true,permissionsFor:()=>({has:()=>true})};assert.equal(canPublishToStarboard(channel,{id:'bot'},'g1'),false);});

import {EventEmitter} from 'node:events';
import {createStarboardService,registerStarboardListeners} from '../src/services/starboard.js';
function starDb(){
 const settings=new Map(),rows=new Map();
 return {prepare(sql){return {
  get(...a){if(sql.includes('FROM starboard_settings'))return settings.get(a[0])||null;if(sql.includes('FROM starboard_messages'))return rows.get(a[0]+':'+a[1])||null;return null;},
  run(...a){if(sql.startsWith('INSERT INTO starboard_settings')){const row={guild_id:a[0],channel_id:a[1],threshold:a[2],emoji_key:a[3],emoji_display:a[4],enabled:1};settings.set(a[0],row);return {changes:1};}
   if(sql.startsWith('INSERT INTO starboard_messages')){rows.set(a[0]+':'+a[1],{guild_id:a[0],source_message_id:a[1],starboard_channel_id:a[2],starboard_message_id:a[3],reaction_count:a[4]});return {changes:1};}
   if(sql.startsWith('DELETE FROM starboard_messages'))return {changes:rows.delete(a[0]+':'+a[1])?1:0};
   if(sql.startsWith('UPDATE starboard_settings')){const row=settings.get(a[1]);if(row)row.enabled=0;return {changes:row?1:0};}
   return {changes:0};}
 };}};
}
function makeReactionHarness({count=1,fetchError=null,existingPost=null}={}){
 const db=starDb(),svc=createStarboardService(db);svc.set('g1','star-channel',1,{key:'⭐',display:'⭐'},'owner');
 const events=new EventEmitter(),calls={sent:0,deleted:0,edited:0,logs:[]};
 const channel={id:'star-channel',guild:{id:'g1'},isTextBased:()=>true,permissionsFor:()=>({has:()=>true}),messages:{fetch:async()=>{if(fetchError)throw fetchError;return existingPost||{id:'star-post',edit:async()=>{calls.edited++;},delete:async()=>{calls.deleted++;}};}},send:async()=>{calls.sent++;return {id:'star-post'};}};
 const guild={id:'g1',name:'Test',channels:{fetch:async()=>channel},members:{fetchMe:async()=>({id:'bot'})}};
 const message={id:'source',guild,author:{id:'author',tag:'Author#0001',bot:false,displayAvatarURL:()=>null},content:'Hello starboard',url:'https://discord.com/channels/g1/source',channelId:'source-channel',attachments:[],partial:false};
 const users=Array.from({length:count},(_,i)=>({id:'voter'+i,bot:false}));
 const reaction={partial:false,message,emoji:{id:null,name:'⭐'},users:{fetch:async()=>({filter:fn=>({size:users.filter(fn).length})})}};
 const logger={error:(...x)=>calls.logs.push(x),warn:(...x)=>calls.logs.push(x)};
 const client=Object.assign(events,{database:db,logger,channels:{fetch:async()=>channel}});
 registerStarboardListeners(client);
 return {client,db,svc,calls,channel,message,reaction};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
test('Starboard reaction-add listener publishes and tracks a qualifying message',async()=>{
 const h=makeReactionHarness();h.client.emit('messageReactionAdd',h.reaction,{bot:false});await tick();
 assert.equal(h.calls.sent,1);assert.equal(h.svc.entry('g1','source').starboard_message_id,'star-post');
});
test('Starboard reaction-remove listener removes a post below threshold',async()=>{
 const h=makeReactionHarness({count:0});h.svc.save('g1','source','star-channel','star-post',1);h.client.emit('messageReactionRemove',h.reaction,{bot:false});await tick();
 assert.equal(h.calls.deleted,1);assert.equal(h.svc.entry('g1','source'),null);
});
test('Starboard retains its tracking when fetching an existing post fails transiently',async()=>{
 const h=makeReactionHarness({count:2,fetchError:Object.assign(new Error('temporary permission/API failure'),{code:50013})});h.svc.save('g1','source','star-channel','star-post',1);h.client.emit('messageReactionAdd',h.reaction,{bot:false});await tick();
 assert.ok(h.svc.entry('g1','source'));assert.equal(h.calls.sent,0);assert.ok(h.calls.logs.length>0);
});
test('Starboard source-delete listener deletes the linked post and tracking',async()=>{
 const h=makeReactionHarness();h.svc.save('g1','source','star-channel','star-post',1);h.client.emit('messageDelete',h.message);await tick();
 assert.equal(h.calls.deleted,1);assert.equal(h.svc.entry('g1','source'),null);
});
