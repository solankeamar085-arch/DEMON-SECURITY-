import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommunityService,buildSuggestionEmbed,buildPollPayload,handlePollButton} from '../src/services/community.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createRoleService} from '../src/services/roles.js';
import communityCommand from '../src/commands/community/community.js';
import {buildCommunitySetupPanel,handleCommunitySetupPanel} from '../src/services/communitySetupPanel.js';
function fakeDb(){const suggestions=[],polls=[],votes=[],settings=new Map();let sid=0,pid=0;return {prepare(sql){return {run(...a){
 if(sql.startsWith('INSERT INTO suggestion_settings')){settings.set(a[0],{guild_id:a[0],channel_id:a[1]});return {changes:1};}
 if(sql.startsWith('INSERT INTO suggestions')){suggestions.push({suggestion_id:++sid,guild_id:a[0],channel_id:a[1],message_id:a[2],author_id:a[3],content:a[4],status:'pending'});return {lastInsertRowid:sid};}
 if(sql.startsWith('DELETE FROM suggestions')){const i=suggestions.findIndex(x=>x.suggestion_id===a[0]&&x.guild_id===a[1]&&x.status==='pending'&&x.message_id===null);if(i<0)return {changes:0};suggestions.splice(i,1);return {changes:1};}
 if(sql.startsWith('UPDATE suggestions SET message_id')){const r=suggestions.find(x=>x.suggestion_id===a[1]&&x.guild_id===a[2]&&x.status==='pending'&&x.message_id===null);if(!r)return {changes:0};r.message_id=a[0];return {changes:1};}
 if(sql.startsWith('UPDATE suggestions SET status')){const r=suggestions.find(x=>x.suggestion_id===a[2]&&x.guild_id===a[3]&&x.status==='pending');if(r)r.status=a[0];return {changes:r?1:0};}
 if(sql.startsWith('INSERT INTO community_polls')){polls.push({poll_id:++pid,guild_id:a[0],channel_id:a[1],message_id:a[2],creator_id:a[3],question:a[4],options_json:a[5],ends_at:a[6],status:'open'});return {lastInsertRowid:pid};}
 if(sql.startsWith('UPDATE community_polls SET message_id')){const p=polls.find(x=>x.poll_id===a[1]&&x.guild_id===a[2]&&x.status==='open'&&x.message_id===null);if(!p)return {changes:0};p.message_id=a[0];return {changes:1};}
 if(sql.startsWith('DELETE FROM community_polls')){const i=polls.findIndex(x=>x.poll_id===a[0]&&x.guild_id===a[1]&&x.status==='open'&&x.message_id===null);if(i<0)return {changes:0};polls.splice(i,1);return {changes:1};}
 if(sql.startsWith('INSERT INTO poll_votes')){const old=votes.find(x=>x.poll_id===a[0]&&x.user_id===a[2]);if(old)old.option_index=a[3];else votes.push({poll_id:a[0],guild_id:a[1],user_id:a[2],option_index:a[3]});return {changes:1};}
 if(sql.startsWith('UPDATE community_polls SET status')){const p=polls.find(x=>x.poll_id===a[1]&&x.guild_id===a[2]&&x.status==='open');if(p)p.status='closed';return {changes:p?1:0};}
 return {changes:0};},
 get(...a){if(sql.includes('suggestion_settings'))return settings.get(a[0]);if(sql.includes('FROM suggestions'))return suggestions.find(x=>x.suggestion_id===a[0]&&x.guild_id===a[1]);if(sql.includes('FROM community_polls'))return polls.find(x=>x.poll_id===a[0]&&x.guild_id===a[1]);},
 all(...a){if(sql.includes('FROM suggestions'))return suggestions.filter(x=>x.guild_id===a[0]);if(sql.includes("status='open'"))return polls.filter(x=>x.status==='open'&&x.ends_at).map(x=>({poll_id:x.poll_id,guild_id:x.guild_id,ends_at:x.ends_at}));if(sql.includes('FROM community_polls'))return polls.filter(x=>x.guild_id===a[0]);if(sql.includes('FROM poll_votes'))return votes.filter(x=>x.poll_id===a[0]&&x.guild_id===a[1]).reduce((acc,v)=>{let r=acc.find(x=>x.option_index===v.option_index);if(!r){r={option_index:v.option_index,votes:0};acc.push(r);}r.votes++;return acc;},[]);return [];}
 };}};}
test('suggestions are guild-scoped and review only once',()=>{const s=createCommunityService(fakeDb());const a=s.createSuggestion({guildId:'g1',authorId:'u',content:'Idea'});assert.equal(s.getSuggestion(a.suggestion_id,'g2'),null);assert.equal(s.setSuggestionStatus(a.suggestion_id,'g1','approved','mod'),true);assert.equal(s.setSuggestionStatus(a.suggestion_id,'g1','rejected','mod'),false);assert.equal(s.getSuggestion(a.suggestion_id,'g1').status,'approved');});
test('poll votes can be changed and counts are computed',()=>{const s=createCommunityService(fakeDb());const p=s.createPoll({guildId:'g1',creatorId:'u',question:'Pick',options:['A','B']});assert.deepEqual(s.vote(p.poll_id,'g1','user',0),{ok:true});assert.deepEqual(s.vote(p.poll_id,'g1','user',1),{ok:true});assert.deepEqual(s.pollCounts(p),[{label:'A',votes:0},{label:'B',votes:1}]);assert.equal(s.getPoll(p.poll_id,'g2'),null);});
test('poll payload has one button per option and closed payload has no controls',()=>{const p={poll_id:3,question:'Choose',options_json:'["One","Two"]'};assert.equal(buildPollPayload(p).components[0].components.length,2);assert.equal(buildPollPayload(p,true,[{votes:1},{votes:0}]).components.length,0);});
test('suggestion embed displays its current status',()=>{assert.equal(buildSuggestionEmbed({suggestion_id:1,content:'Idea',status:'approved',author_id:'u'}).data.fields[0].value,'APPROVED');});

test('expired polls reject further votes',()=>{const s=createCommunityService(fakeDb());const p=s.createPoll({guildId:'g1',creatorId:'u',question:'Expired?',options:['Yes','No'],endsAt:'2000-01-01T00:00:00.000Z'});assert.deepEqual(s.vote(p.poll_id,'g1','voter',0),{ok:false,reason:'expired'});assert.equal(s.getPoll(p.poll_id,'g1').status,'open');assert.equal(s.activePolls().some(x=>x.poll_id===p.poll_id),true);});

test('community setup opens its own suggestion and poll control panel',()=>{
 const setup=communityCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const panel=buildCommunitySetupPanel({guildId:'g1',guild:{name:'Test Server'}},{database:fakeDb()});
 assert.equal(panel.ephemeral,true);
 assert.equal(panel.embeds[0].toJSON().title,'DEMON • Community Control Center');
 const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
 assert.ok(ids.includes('demon:communitysetup:suggestion-channel:none'));
 assert.ok(ids.includes('demon:communitysetup:poll-channel:none'));
 assert.ok(ids.includes('demon:communitysetup:create-poll:none'));
});

test('unpublished suggestions can be safely rolled back without touching published rows',()=>{const s=createCommunityService(fakeDb());const row=s.createSuggestion({guildId:'g1',authorId:'u',content:'Pending'});assert.equal(s.deleteUnpublishedSuggestion(row.suggestion_id,'g1'),true);assert.equal(s.getSuggestion(row.suggestion_id,'g1'),null);assert.equal(s.deleteUnpublishedSuggestion(row.suggestion_id,'g1'),false);});
test('unpublished polls can be safely rolled back without touching published rows',()=>{const s=createCommunityService(fakeDb());const row=s.createPoll({guildId:'g1',creatorId:'u',question:'Q?',options:['A','B']});assert.equal(s.deleteUnpublishedPoll(row.poll_id,'g1'),true);assert.equal(s.getPoll(row.poll_id,'g1'),null);assert.equal(s.deleteUnpublishedPoll(row.poll_id,'g1'),false);});

test('active poll recovery only returns open polls with a deadline',()=>{const s=createCommunityService(fakeDb());const timed=s.createPoll({guildId:'g1',creatorId:'u',question:'Timed',options:['A','B'],endsAt:new Date(Date.now()+60000).toISOString()});s.createPoll({guildId:'g1',creatorId:'u',question:'No deadline',options:['A','B']});assert.deepEqual(s.activePolls().map(x=>x.poll_id),[timed.poll_id]);});

test('poll button rejects a poll opened from another channel',async()=>{
 const db=fakeDb(),s=createCommunityService(db),p=s.createPoll({guildId:'g1',channelId:'c1',creatorId:'u',question:'Pick',options:['A','B']});
 let reply;
 const interaction={isButton:()=>true,customId:'demon:poll:'+p.poll_id+':0',inGuild:()=>true,guildId:'g1',channelId:'c2',user:{id:'v'},reply:async value=>{reply=value;}};
 assert.equal(await handlePollButton(interaction,{database:db}),true);
 assert.match(reply.content,/unavailable/i);
});
test('poll button records a vote only in the configured channel',async()=>{
 const db=fakeDb(),s=createCommunityService(db),p=s.createPoll({guildId:'g1',channelId:'c1',creatorId:'u',question:'Pick',options:['A','B']});
 let reply;
 const interaction={isButton:()=>true,customId:'demon:poll:'+p.poll_id+':1',inGuild:()=>true,guildId:'g1',channelId:'c1',user:{id:'v'},reply:async value=>{reply=value;}};
 assert.equal(await handlePollButton(interaction,{database:db}),true);
 assert.match(reply.content,/vote has been recorded/i);
 assert.deepEqual(s.pollCounts(p),[{label:'A',votes:0},{label:'B',votes:1}]);
});


test('community suggestion setup accepts delegated high staff access', async () => {
 const dir=mkdtempSync(join(tmpdir(),'demon-community-staff-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 const guildId='20000000000000001',actorId='30000000000000001',roleId='40000000000000001';
 try {
  createRoleService(db).grantStaff({guildId,subjectId:roleId,grantType:'role',level:'high',actorId:'10000000000000001'});
  let reply;
  const channel={id:'50000000000000001',guildId,permissionsFor:()=>({has:()=>true})};
  const interaction={
   client:{database:db},guildId,user:{id:actorId},guild:{id:guildId,ownerId:'10000000000000001',members:{fetchMe:async()=>({})}},
   member:{roles:[roleId],permissions:'0'},memberPermissions:{has:()=>false},inGuild:()=>true,
   options:{getSubcommand:()=> 'suggestion-setup',getChannel:()=>channel},
   reply:async payload=>{reply=payload;}
  };
  await communityCommand.execute(interaction,{database:db});
  assert.match(reply.content,/Suggestion channel set/);
  assert.equal(createCommunityService(db).suggestionSettings(guildId).channel_id,channel.id);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('community setup rolls back a poll record when Discord publishing fails',async()=>{
 const db=fakeDb(),guildId='20000000000000001',ownerId='30000000000000001';
 let updated;
 const channel={id:'40000000000000001',guild:{id:guildId},permissionsFor:()=>({has:()=>true}),send:async()=>{throw new Error('Discord unavailable');}};
 const interaction={
  customId:'demon:communitysetup:poll-modal:'+channel.id,isModalSubmit:()=>true,isButton:()=>false,isChannelSelectMenu:()=>false,
  inGuild:()=>true,guildId,guild:{id:guildId,ownerId,name:'Test Server',channels:{fetch:async()=>channel},members:{fetchMe:async()=>({})}},
  user:{id:ownerId},member:{id:ownerId,guild:{id:guildId,ownerId},permissions:{has:()=>true}},memberPermissions:{has:()=>true},
  fields:{getTextInputValue:key=>({question:'Choose',options:'A;B',duration:''})[key]},
  update:async payload=>{updated=payload;}
 };
 await handleCommunitySetupPanel(interaction,{database:db,logger:{error:()=>{}}});
 assert.match(updated.embeds[0].data.description,/could not be published safely/i);
 assert.deepEqual(createCommunityService(db).listPolls(guildId),[]);
});

test('direct community poll command rolls back its record when Discord publishing fails',async()=>{
 const db=fakeDb(),service=createCommunityService(db);
 const channel={id:'70000000000000001',permissionsFor:()=>({has:()=>true}),send:async()=>{throw new Error('Discord send failed');}};
 let response=null;
 const interaction={
  inGuild:()=>true,guildId:'20000000000000001',channelId:channel.id,channel,
  guild:{members:{fetchMe:async()=>({})}},
  user:{id:'50000000000000001'},
  options:{getSubcommand:()=> 'poll',getString:name=>name==='question'?'Choose?':'Yes;No',getInteger:()=>null},
  reply:async payload=>{response=payload;return payload;}
 };
 await communityCommand.execute(interaction,{database:db,logger:{error:()=>{}}});
 assert.match(response.content,/rolled back the incomplete poll record/i);
 assert.equal(service.listPolls(interaction.guildId).length,0);
});


test('direct suggestion command rolls back the Discord message and record when its database reference cannot be saved',async()=>{
 const db=fakeDb(),service=createCommunityService(db),guildId='20000000000000001',userId='50000000000000001';
 service.setSuggestionChannel(guildId,'70000000000000001',userId);
 const originalPrepare=db.prepare.bind(db);
 db.prepare=(sql)=>sql.startsWith('UPDATE suggestions SET message_id')?{run:()=>({changes:0})}:originalPrepare(sql);
 let deleted=false,response=null;
 const sent={id:'80000000000000001',delete:async()=>{deleted=true;}};
 const channel={id:'70000000000000001',guildId,isTextBased:()=>true,permissionsFor:()=>({has:()=>true}),send:async()=>sent};
 const interaction={
  inGuild:()=>true,guildId,user:{id:userId},
  guild:{channels:{fetch:async()=>channel},members:{fetchMe:async()=>({})}},
  options:{getSubcommand:()=> 'suggest',getString:()=> 'A useful idea'},
  reply:async value=>{response=value;return value;},deferReply:async()=>{},editReply:async value=>{response=value;return value;}
 };
 await communityCommand.execute(interaction,{database:db,logger:{error:()=>{}}});
 assert.match(response,/rolled back the incomplete suggestion record/i);
 assert.equal(deleted,true);
 assert.equal(service.listSuggestions(guildId).length,0);
});
