import {ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder} from 'discord.js';
import {sendGuildLog} from './logChannels.js';

export function createCommunityService(db){
 const suggestionSettings=g=>db.prepare('SELECT * FROM suggestion_settings WHERE guild_id=?').get(g)||null;
 function setSuggestionChannel(guildId,channelId,actorId){db.prepare(`INSERT INTO suggestion_settings (guild_id,channel_id,updated_by) VALUES (?,?,?) ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(guildId,channelId,actorId);return suggestionSettings(guildId);}
 function createSuggestion(v){const r=db.prepare("INSERT INTO suggestions (guild_id,channel_id,message_id,author_id,content,status) VALUES (?,?,?,?,?,'pending')").run(v.guildId,v.channelId,v.messageId||null,v.authorId,v.content);return getSuggestion(Number(r.lastInsertRowid),v.guildId);}
 const getSuggestion=(id,g)=>db.prepare('SELECT * FROM suggestions WHERE suggestion_id=? AND guild_id=?').get(id,g)||null;
 function deleteUnpublishedSuggestion(id,g){return db.prepare("DELETE FROM suggestions WHERE suggestion_id=? AND guild_id=? AND status='pending' AND message_id IS NULL").run(id,g).changes>0;}
 function setSuggestionStatus(id,g,status,actor){if(!['approved','rejected'].includes(status))throw new TypeError('Invalid suggestion status.');return db.prepare("UPDATE suggestions SET status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE suggestion_id=? AND guild_id=? AND status='pending'").run(status,actor,id,g).changes>0;}
 function listSuggestions(g,limit=15){return db.prepare('SELECT * FROM suggestions WHERE guild_id=? ORDER BY suggestion_id DESC LIMIT ?').all(g,limit);}
 function createPoll(v){const r=db.prepare("INSERT INTO community_polls (guild_id,channel_id,message_id,creator_id,question,options_json,ends_at,status) VALUES (?,?,?,?,?,?,?,'open')").run(v.guildId,v.channelId,v.messageId||null,v.creatorId,v.question,JSON.stringify(v.options),v.endsAt||null);return getPoll(Number(r.lastInsertRowid),v.guildId);}
 const getPoll=(id,g)=>db.prepare('SELECT * FROM community_polls WHERE poll_id=? AND guild_id=?').get(id,g)||null;
 function deleteUnpublishedPoll(id,g){return db.prepare("DELETE FROM community_polls WHERE poll_id=? AND guild_id=? AND status='open' AND message_id IS NULL").run(id,g).changes>0;}
 function vote(pollId,guildId,userId,optionIndex){const p=getPoll(pollId,guildId);if(!p||p.status!=='open')return {ok:false,reason:'closed'};if(p.ends_at&&Number.isFinite(Date.parse(p.ends_at))&&Date.now()>=Date.parse(p.ends_at))return {ok:false,reason:'expired'};const options=JSON.parse(p.options_json);if(!Number.isInteger(optionIndex)||optionIndex<0||optionIndex>=options.length)return {ok:false,reason:'option'};db.prepare(`INSERT INTO poll_votes (poll_id,guild_id,user_id,option_index) VALUES (?,?,?,?) ON CONFLICT(poll_id,user_id) DO UPDATE SET option_index=excluded.option_index,voted_at=CURRENT_TIMESTAMP`).run(pollId,guildId,userId,optionIndex);return {ok:true};}
 function pollCounts(p){const rows=db.prepare('SELECT option_index,COUNT(*) AS votes FROM poll_votes WHERE poll_id=? AND guild_id=? GROUP BY option_index').all(p.poll_id,p.guild_id);return JSON.parse(p.options_json).map((label,index)=>({label,votes:rows.find(r=>r.option_index===index)?.votes||0}));}
 function closePoll(id,g,actor){return db.prepare("UPDATE community_polls SET status='closed',closed_by=?,closed_at=CURRENT_TIMESTAMP WHERE poll_id=? AND guild_id=? AND status='open'").run(actor,id,g).changes>0;}
 function listPolls(g,limit=10){return db.prepare('SELECT * FROM community_polls WHERE guild_id=? ORDER BY poll_id DESC LIMIT ?').all(g,limit);}
 function activePolls(){return db.prepare("SELECT poll_id,guild_id,ends_at FROM community_polls WHERE status='open' AND ends_at IS NOT NULL").all();}
 return {suggestionSettings,setSuggestionChannel,createSuggestion,getSuggestion,deleteUnpublishedSuggestion,setSuggestionStatus,listSuggestions,createPoll,getPoll,deleteUnpublishedPoll,vote,pollCounts,closePoll,listPolls,activePolls};
}
export function buildSuggestionEmbed(row){return new EmbedBuilder().setColor(row.status==='approved'?0x16a34a:row.status==='rejected'?0x64748b:0x9f1239).setTitle('Community Suggestion #'+row.suggestion_id).setDescription(row.content).addFields({name:'Status',value:row.status.toUpperCase(),inline:true},{name:'Submitted by',value:'<@'+row.author_id+'>',inline:true}).setFooter({text:'DEMON Community'}).setTimestamp();}
export function buildPollPayload(poll,closed=false,counts=[]){
 const options=JSON.parse(poll.options_json),embed=new EmbedBuilder().setColor(0x9f1239).setTitle('📊 '+poll.question).setDescription(options.map((label,i)=>{const count=counts[i]?.votes||0;return '**'+(i+1)+'. '+label+'**'+(closed?' — '+count+' vote(s)':'');}).join('\n')).setFooter({text:'Poll #'+poll.poll_id+' • '+(closed?'Closed':'Vote by selecting an option')});
 const rows=closed?[]:[new ActionRowBuilder().addComponents(options.map((label,i)=>new ButtonBuilder().setCustomId('demon:poll:'+poll.poll_id+':'+i).setLabel(label.slice(0,80)).setStyle(ButtonStyle.Secondary)))];
 return {embeds:[embed],components:rows,allowedMentions:{parse:[]}};
}
const pollExpiryTimers=new Map();
async function publishExpiredPoll(client,guildId,pollId){
 const svc=createCommunityService(client.database),before=svc.getPoll(pollId,guildId);
 if(!before)return;
 if(before.status==='open'&&!svc.closePoll(pollId,guildId,'system-expiry'))return;
 const poll=svc.getPoll(pollId,guildId),counts=svc.pollCounts(poll);
 const channel=await client.channels.fetch(poll.channel_id).catch(error=>{client.logger?.error('Expired poll channel fetch failed',{guildId,pollId,error:error.message});return null;});
 if(!channel?.isTextBased()||channel.guild?.id!==guildId){client.logger?.warn('Expired poll results could not be published: channel unavailable',{guildId,pollId});return;}
 const message=await channel.messages.fetch(poll.message_id).catch(error=>{client.logger?.error('Expired poll message fetch failed',{guildId,pollId,error:error.message});return null;});
 if(!message)return;
 try{await message.edit(buildPollPayload(poll,true,counts));}
 catch(error){client.logger?.error('Expired poll results could not be published',{guildId,pollId,error:error.message});}
}
export function schedulePollExpiry(client,pollId,guildId,endsAt){
 const key=guildId+':'+pollId,old=pollExpiryTimers.get(key);if(old)clearTimeout(old);
 const delay=Math.max(0,Date.parse(endsAt)-Date.now());
 const timer=setTimeout(async()=>{
  pollExpiryTimers.delete(key);
  try{await publishExpiredPoll(client,guildId,pollId);}
  catch(error){client.logger?.error('Poll expiry processing failed',{guildId,pollId,error:error.message});}
 },Math.min(delay,2_147_000_000));
 timer.unref?.();pollExpiryTimers.set(key,timer);
}
export function resumePolls(client){
 for(const poll of createCommunityService(client.database).activePolls())schedulePollExpiry(client,poll.poll_id,poll.guild_id,poll.ends_at);
}
export async function handlePollButton(i,client){
 if(!i.isButton()||!i.customId.startsWith('demon:poll:'))return false;
 if(!i.inGuild()){await i.reply({content:'Poll voting is only available in a server.',ephemeral:true});return true;}
 const [, ,rawId,rawIndex]=i.customId.split(':'),id=Number(rawId),index=Number(rawIndex);
 if(!Number.isSafeInteger(id)||!Number.isInteger(index)){await i.reply({content:'Invalid poll option.',ephemeral:true});return true;}
 const svc=createCommunityService(client.database),poll=svc.getPoll(id,i.guildId);
 if(!poll||poll.channel_id!==i.channelId){await i.reply({content:'This poll is unavailable.',ephemeral:true});return true;}
 const result=svc.vote(id,i.guildId,i.user.id,index);
 if(!result.ok){await i.reply({content:result.reason==='expired'?'Voting time has ended. An administrator can run /community poll-end to publish the final results.':result.reason==='closed'?'This poll is closed.':'Invalid poll option.',ephemeral:true});return true;}
 await i.reply({content:'Your vote has been recorded. You can change your vote by selecting another option.',ephemeral:true});
 return true;
}
export async function publishSuggestionStatus(client,guildId,row){
 if(!row.message_id||!row.channel_id)return false;
 const channel=await client.channels.fetch(row.channel_id).catch(()=>null);
 if(!channel?.isTextBased()||channel.guild?.id!==guildId)return false;
 const msg=await channel.messages.fetch(row.message_id).catch(()=>null);
 if(!msg)return false;
 await msg.edit({embeds:[buildSuggestionEmbed(row)],allowedMentions:{parse:[]}});
 void sendGuildLog(client,guildId,'members',{content:'Suggestion #'+row.suggestion_id+' marked '+row.status+'.'});
 return true;
}
