import { randomInt } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { sendGuildLog } from './logChannels.js';
export function createGiveawayService(db) {
 const get=(id,g)=>db.prepare('SELECT * FROM giveaways WHERE giveaway_id=? AND guild_id=?').get(id,g)||null;
 function create(v){const r=db.prepare("INSERT INTO giveaways (guild_id,channel_id,message_id,host_id,prize,winner_count,ends_at,status) VALUES (?,?,NULL,?,?,?,?,'active')").run(v.guildId,v.channelId,v.hostId,v.prize,v.winnerCount,v.endsAt);return get(Number(r.lastInsertRowid),v.guildId);}
 const setMessage=(id,g,m)=>db.prepare('UPDATE giveaways SET message_id=? WHERE giveaway_id=? AND guild_id=?').run(m,id,g).changes>0;
 function entries(id,g){return db.prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id=? AND guild_id=? ORDER BY user_id').all(id,g).map(x=>x.user_id);}
 function join(id,g,u){const row=get(id,g);if(!row||row.status!=='active')return {ok:false,reason:'ended'};if(Date.now()>=Date.parse(row.ends_at))return {ok:false,reason:'expired'};const r=db.prepare('INSERT OR IGNORE INTO giveaway_entries (giveaway_id,guild_id,user_id) VALUES (?,?,?)').run(id,g,u);return {ok:true,joined:r.changes>0};}
 function draw(pool,count){const a=[...pool],w=[];for(let i=0;i<Math.min(count,a.length);i++){const j=i+randomInt(a.length-i);[a[i],a[j]]=[a[j],a[i]];w.push(a[i]);}return w;}
 function end(id,g,actor='system'){const row=get(id,g);if(!row||row.status!=='active')return {ok:false,reason:'ended'};const entrants=entries(id,g),winners=draw(entrants,row.winner_count);const tx=db.transaction(()=>{const changed=db.prepare("UPDATE giveaways SET status='ended',ended_by=?,ended_at=CURRENT_TIMESTAMP WHERE giveaway_id=? AND guild_id=? AND status='active'").run(actor,id,g).changes;if(!changed)return false;const ins=db.prepare('INSERT OR IGNORE INTO giveaway_winners (giveaway_id,guild_id,user_id) VALUES (?,?,?)');for(const u of winners)ins.run(id,g,u);return true;});if(!tx())return {ok:false,reason:'ended'};return {ok:true,giveaway:get(id,g),winners,entryCount:entrants.length};}
 function reroll(id,g){const row=get(id,g);if(!row||row.status!=='ended')return {ok:false,reason:'not_ended'};const prev=new Set(db.prepare('SELECT user_id FROM giveaway_winners WHERE giveaway_id=? AND guild_id=?').all(id,g).map(x=>x.user_id));const pool=entries(id,g).filter(x=>!prev.has(x)),w=draw(pool,1);if(!w.length)return {ok:false,reason:'no_eligible'};db.prepare('INSERT INTO giveaway_winners (giveaway_id,guild_id,user_id) VALUES (?,?,?)').run(id,g,w[0]);return {ok:true,winner:w[0]};}
 const list=(g,n=10)=>db.prepare('SELECT * FROM giveaways WHERE guild_id=? ORDER BY giveaway_id DESC LIMIT ?').all(g,n);
 const active=()=>db.prepare("SELECT giveaway_id,guild_id,ends_at FROM giveaways WHERE status='active'").all();
 const pendingResults=()=>db.prepare("SELECT giveaway_id,guild_id,ends_at FROM giveaways WHERE status='ended' AND (result_message_updated=0 OR result_announcement_sent=0)").all();
 function markResultDelivery(id,g,stage){if(!['result_message_updated','result_announcement_sent'].includes(stage))throw new TypeError('Invalid giveaway delivery stage');return db.prepare("UPDATE giveaways SET "+stage+"=1 WHERE giveaway_id=? AND guild_id=? AND status='ended'").run(id,g).changes>0;}
 return {get,create,setMessage,entries,join,end,reroll,list,active,pendingResults,markResultDelivery};
}
export function buildGiveawayPayload(g,count=0,ended=false,winners=[]){const e=new EmbedBuilder().setColor(0x9f1239).setTitle('🎉 DEMON Giveaway').setDescription('**Prize**\n'+g.prize+'\n\n**Winners:** '+g.winner_count+'\n**Hosted by:** <@'+g.host_id+'>\n**Entries:** '+count+'\n**Ends:** <t:'+Math.floor(Date.parse(g.ends_at)/1000)+':R>');if(ended)e.addFields({name:'Result',value:winners.length?winners.map(x=>'<@'+x+'>').join(', '):'No eligible entries.'}).setFooter({text:'Giveaway #'+g.giveaway_id+' • Ended'}).setTimestamp();else e.setFooter({text:'Giveaway #'+g.giveaway_id+' • Press Enter to join'});return {embeds:[e],components:ended?[]:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:giveaway:enter:'+g.giveaway_id).setLabel('Enter Giveaway').setEmoji('🎉').setStyle(ButtonStyle.Danger))],allowedMentions:{parse:[]}};}
async function publishEnd(client,guildId,r){
 const g=r.giveaway;if(!g?.message_id)return false;
 const svc=createGiveawayService(client.database),fresh=svc.get(g.giveaway_id,guildId);
 if(!fresh)return false;
 let channel;
 try{channel=await client.channels.fetch(g.channel_id);}
 catch(e){client.logger?.warn('Giveaway result channel fetch failed; retry required',{guildId,giveawayId:g.giveaway_id,error:e.message});return false;}
 if(!channel?.isTextBased()||channel.guild?.id!==guildId){client.logger?.warn('Giveaway result channel is unavailable; retry required',{guildId,giveawayId:g.giveaway_id});return false;}
 if(!fresh.result_message_updated){
  let message;
  try{message=await channel.messages.fetch(g.message_id);}
  catch(e){
   if(e.code===10008){svc.markResultDelivery(g.giveaway_id,guildId,'result_message_updated');}
   else{client.logger?.warn('Giveaway original message fetch failed; retry required',{guildId,giveawayId:g.giveaway_id,error:e.message});return false;}
  }
  if(message){
   try{await message.edit(buildGiveawayPayload(fresh,r.entryCount,true,r.winners));}
   catch(e){client.logger?.error('Giveaway result message update failed; retry required',{guildId,giveawayId:g.giveaway_id,error:e.message});return false;}
   svc.markResultDelivery(g.giveaway_id,guildId,'result_message_updated');
  }
 }
 const latest=svc.get(g.giveaway_id,guildId);
 if(!latest.result_announcement_sent){
  const content=r.winners.length?'🎉 Giveaway #'+g.giveaway_id+' ended! Winner(s): '+r.winners.map(x=>'<@'+x+'>').join(', '):'Giveaway #'+g.giveaway_id+' ended with no eligible entries.';
  try{await channel.send({content,allowedMentions:{users:r.winners}});}
  catch(e){client.logger?.error('Giveaway result announcement failed; retry required',{guildId,giveawayId:g.giveaway_id,error:e.message});return false;}
  svc.markResultDelivery(g.giveaway_id,guildId,'result_announcement_sent');
  void sendGuildLog(client,guildId,'members',{content:'Giveaway #'+g.giveaway_id+' ended; '+r.entryCount+' entries; '+r.winners.length+' winner(s).'});
 }
 return true;
}
const timers=new Map();
const retryAttempts=new Map();
const resultRetryAttempts=new Map();
const MAX_TIMER_DELAY=2_147_000_000;
function logGiveawayError(client,message,guildId,id,error){client.logger?.error(message,{guildId,giveawayId:id,error:error?.message||String(error)});}
export function scheduleGiveawayResultRetry(client,id,guildId){
 const key='result:'+guildId+':'+id,old=timers.get(key);if(old)clearTimeout(old);
 const timer=setTimeout(async()=>{
  timers.delete(key);
  try{
   const svc=createGiveawayService(client.database),g=svc.get(id,guildId);
   if(!g||g.status!=='ended'||(g.result_message_updated&&g.result_announcement_sent)){resultRetryAttempts.delete(key);return;}
   const entries=svc.entries(id,guildId),winners=client.database.prepare('SELECT user_id FROM giveaway_winners WHERE giveaway_id=? AND guild_id=? ORDER BY selected_at').all(id,guildId).map(x=>x.user_id);
   const done=await publishEnd(client,guildId,{giveaway:g,entryCount:entries.length,winners});
   if(done){resultRetryAttempts.delete(key);return;}
  }catch(e){logGiveawayError(client,'Giveaway result retry failed',guildId,id,e);}
  const attempts=(resultRetryAttempts.get(key)||0)+1;resultRetryAttempts.set(key,attempts);
  const retryDelay=Math.min(10_000*Math.pow(2,attempts-1),15*60_000);
  const retryTimer=setTimeout(()=>{timers.delete(key);scheduleGiveawayResultRetry(client,id,guildId);},retryDelay);
  retryTimer.unref?.();timers.set(key,retryTimer);
 },10_000);
 timer.unref?.();timers.set(key,timer);
}
export function scheduleGiveaway(client,id,guildId,endsAt){
 const key=guildId+':'+id,old=timers.get(key);if(old)clearTimeout(old);
 const remaining=Date.parse(endsAt)-Date.now();
 const delay=Math.min(Math.max(0,remaining),MAX_TIMER_DELAY);
 const timer=setTimeout(async()=>{
  timers.delete(key);
  if(remaining>MAX_TIMER_DELAY){scheduleGiveaway(client,id,guildId,endsAt);return;}
  try{
   const r=createGiveawayService(client.database).end(id,guildId);
   retryAttempts.delete(key);
   if(r.ok&&!await publishEnd(client,guildId,r))scheduleGiveawayResultRetry(client,id,guildId);
  }catch(e){
   logGiveawayError(client,'Giveaway auto-end processing failed',guildId,id,e);
   const current=createGiveawayService(client.database).get(id,guildId);
   if(current?.status==='ended'){scheduleGiveawayResultRetry(client,id,guildId);return;}
   const attempts=(retryAttempts.get(key)||0)+1;retryAttempts.set(key,attempts);
   const retryDelay=Math.min(5_000*Math.pow(3,attempts-1),60_000);
   const retryTimer=setTimeout(()=>{timers.delete(key);scheduleGiveaway(client,id,guildId,endsAt);},retryDelay);
   retryTimer.unref?.();timers.set(key,retryTimer);
  }
 },delay);
 timer.unref?.();timers.set(key,timer);
}
export function resumeGiveaways(client){const svc=createGiveawayService(client.database);for(const g of svc.active())scheduleGiveaway(client,g.giveaway_id,g.guild_id,g.ends_at);for(const g of svc.pendingResults())scheduleGiveawayResultRetry(client,g.giveaway_id,g.guild_id);}
export async function handleGiveawayButton(i,client){if(!i.isButton()||!i.customId.startsWith('demon:giveaway:enter:'))return false;if(!i.inGuild()){await i.reply({content:'Giveaways can only be joined inside a server.',ephemeral:true});return true;}const id=Number(i.customId.split(':').at(-1));if(!Number.isSafeInteger(id)||id<1){await i.reply({content:'Invalid giveaway.',ephemeral:true});return true;}const svc=createGiveawayService(client.database),g=svc.get(id,i.guildId);if(!g||g.channel_id!==i.channelId){await i.reply({content:'This giveaway is unavailable.',ephemeral:true});return true;}const r=svc.join(id,i.guildId,i.user.id);if(!r.ok){await i.reply({content:r.reason==='expired'?'Entry time has ended.':'This giveaway has ended.',ephemeral:true});return true;}await i.reply({content:r.joined?'You entered giveaway #'+id+'!':'You are already entered in this giveaway.',ephemeral:true});return true;}
export async function finishGiveaway(client,guildId,id,actor){const r=createGiveawayService(client.database).end(id,guildId,actor);if(r.ok){try{if(!await publishEnd(client,guildId,r))scheduleGiveawayResultRetry(client,id,guildId);}catch(error){logGiveawayError(client,'Manual giveaway result publishing failed; retry scheduled',guildId,id,error);scheduleGiveawayResultRetry(client,id,guildId);}}return r;}
export async function announceReroll(client,guildId,id,winner){const g=createGiveawayService(client.database).get(id,guildId),ch=g?await client.channels.fetch(g.channel_id).catch(()=>null):null;if(ch?.isTextBased())await ch.send({content:'🎉 Giveaway #'+id+' reroll winner: <@'+winner+'>',allowedMentions:{users:[winner]}}).catch(()=>{});}
