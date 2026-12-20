import { EmbedBuilder, PermissionsBitField } from 'discord.js';
import { sendGuildLog } from './logChannels.js';
export function createStarboardService(db){
 function get(g){return db.prepare('SELECT * FROM starboard_settings WHERE guild_id=?').get(g)||null;}
 function set(g,channel,threshold,emoji,actor){db.prepare(`INSERT INTO starboard_settings (guild_id,channel_id,threshold,emoji_key,emoji_display,enabled,updated_by) VALUES (?,?,?,?,?,1,?) ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id,threshold=excluded.threshold,emoji_key=excluded.emoji_key,emoji_display=excluded.emoji_display,enabled=1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(g,channel,threshold,emoji.key,emoji.display,actor);return get(g);}
 function disable(g,actor){return db.prepare("UPDATE starboard_settings SET enabled=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?").run(actor,g).changes>0;}
 function entry(g,source){return db.prepare('SELECT * FROM starboard_messages WHERE guild_id=? AND source_message_id=?').get(g,source)||null;}
 function save(g,source,channel,starMsg,count){db.prepare(`INSERT INTO starboard_messages (guild_id,source_message_id,starboard_channel_id,starboard_message_id,reaction_count,updated_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(guild_id,source_message_id) DO UPDATE SET starboard_channel_id=excluded.starboard_channel_id,starboard_message_id=excluded.starboard_message_id,reaction_count=excluded.reaction_count,updated_at=CURRENT_TIMESTAMP`).run(g,source,channel,starMsg,count);}
 function remove(g,source){return db.prepare('DELETE FROM starboard_messages WHERE guild_id=? AND source_message_id=?').run(g,source).changes>0;}
 return {get,set,disable,entry,save,remove};
}
export function parseStarEmoji(raw){
 const custom=raw.match(/^<a?:([\w~]+):(\d{17,20})>$/);
 if(custom)return {key:custom[2],display:raw};
 const unicode=raw.trim();if(!unicode||unicode.length>32||/[\s<>]/u.test(unicode))throw new TypeError('Provide one Unicode emoji or a server custom emoji.');
 return {key:unicode,display:unicode};
}
export function canPublishToStarboard(channel,botMember,guildId){
 if(!channel?.isTextBased?.()||!botMember||(guildId&&channel.guild?.id!==guildId))return false;
 const permissions=channel.permissionsFor(botMember);
 return Boolean(permissions?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks,PermissionsBitField.Flags.ReadMessageHistory]));
}
export function buildStarboardEmbed(message,count,emojiDisplay){
 const e=new EmbedBuilder().setColor(0xf5c542).setAuthor({name:message.author?.tag||message.author?.username||'Unknown user',iconURL:message.author?.displayAvatarURL?.()}).setDescription((message.content||'*No text content*').slice(0,4000)).addFields({name:'Source',value:'[Jump to message]('+message.url+')'}).setFooter({text:'⭐ '+count+' • '+message.guild.name+' • '+message.author?.id});
 const image=message.attachments?.find(a=>a.contentType?.startsWith('image/'));
 if(image)e.setImage(image.url);
 return e;
}
async function syncStar(reaction,client){
 if(reaction.partial)reaction=await reaction.fetch().catch(()=>null);if(!reaction)return;
 let message=reaction.message;if(message.partial)message=await message.fetch().catch(()=>null);if(!message?.guild||!message.author||message.author.bot)return;
 const svc=createStarboardService(client.database),cfg=svc.get(message.guild.id);if(!cfg?.enabled)return;
 const emojiKey=reaction.emoji.id||reaction.emoji.name;if(emojiKey!==cfg.emoji_key)return;
 const users=await reaction.users.fetch().catch(()=>null);if(!users)return;
 const count=users.filter(u=>!u.bot&&u.id!==message.author.id).size,existing=svc.entry(message.guild.id,message.id);
 const channel=await message.guild.channels.fetch(cfg.channel_id).catch(()=>null);
 if(!channel?.isTextBased())return;
 const botMember=await message.guild.members.fetchMe().catch(()=>null);
 if(!canPublishToStarboard(channel,botMember,message.guild.id)){client.logger?.error('Starboard destination permissions missing',{guildId:message.guild.id,channelId:cfg.channel_id});return;}
 if(count<cfg.threshold){
  if(existing){
   let old;
   try{old=await channel.messages.fetch(existing.starboard_message_id);}
   catch(error){if(error.code===10008){svc.remove(message.guild.id,message.id);return;}client.logger?.error('Starboard post fetch failed during threshold cleanup; tracking retained',{guildId:message.guild.id,messageId:existing.starboard_message_id,error:error.message});return;}
   try{await old.delete();}
   catch(error){if(error.code===10008){svc.remove(message.guild.id,message.id);return;}client.logger?.error('Starboard post removal failed',{guildId:message.guild.id,messageId:existing.starboard_message_id,error:error.message});return;}
   svc.remove(message.guild.id,message.id);
  }
  return;
 }
 const embed=buildStarboardEmbed(message,count,cfg.emoji_display);
 if(existing){
  let old;
  try{old=await channel.messages.fetch(existing.starboard_message_id);}
  catch(error){if(error.code===10008){svc.remove(message.guild.id,message.id);}else{client.logger?.error('Starboard post fetch failed during update; tracking retained',{guildId:message.guild.id,messageId:existing.starboard_message_id,error:error.message});return;}}
  if(old){await old.edit({content:cfg.emoji_display+' **'+count+'** | <#'+message.channelId+'>',embeds:[embed],allowedMentions:{parse:[]}});svc.save(message.guild.id,message.id,channel.id,old.id,count);return;}
 }
 const sent=await channel.send({content:cfg.emoji_display+' **'+count+'** | <#'+message.channelId+'>',embeds:[embed],allowedMentions:{parse:[]}});
 svc.save(message.guild.id,message.id,channel.id,sent.id,count);
 void sendGuildLog(client,message.guild.id,'members',{content:'⭐ Starboard featured a message from <@'+message.author.id+'> ('+count+' reactions).'});
}
export function registerStarboardListeners(client){
 client.on('messageReactionAdd',(reaction,user)=>{if(user.bot)return;syncStar(reaction,client).catch(e=>client.logger?.error('Starboard add failed',{error:e.message}));});
 client.on('messageReactionRemove',(reaction,user)=>{if(user.bot)return;syncStar(reaction,client).catch(e=>client.logger?.error('Starboard remove failed',{error:e.message}));});
 client.on('messageUpdate',async(_old,message)=>{try{if(message.partial)message=await message.fetch();if(!message.guild)return;const cfg=createStarboardService(client.database).get(message.guild.id);if(!cfg?.enabled)return;const target=message.reactions.cache.find(r=>(r.emoji.id||r.emoji.name)===cfg.emoji_key);if(target)await syncStar(target,client);}catch(e){client.logger?.error('Starboard message update failed',{error:e.message});}});
 client.on('messageDelete',async message=>{
  try{
   if(!message.guild)return;
   const svc=createStarboardService(client.database),row=svc.entry(message.guild.id,message.id);
   if(!row)return;
   let ch;
   try{ch=await client.channels.fetch(row.starboard_channel_id);}
   catch(error){client.logger?.error('Starboard cleanup could not fetch destination; tracking retained',{guildId:message.guild.id,channelId:row.starboard_channel_id,error:error.message});return;}
   if(!ch?.isTextBased()||ch.guild?.id!==message.guild.id){
    client.logger?.warn('Starboard cleanup destination unavailable or belongs to another server; tracking retained',{guildId:message.guild.id,channelId:row.starboard_channel_id});
    return;
   }
   let post;
   try{post=await ch.messages.fetch(row.starboard_message_id);}
   catch(error){
    if(error.code===10008){svc.remove(message.guild.id,message.id);return;}
    client.logger?.error('Starboard post fetch failed; tracking retained',{guildId:message.guild.id,messageId:row.starboard_message_id,error:error.message});
    return;
   }
   try{await post.delete();}
   catch(error){
    if(error.code===10008){svc.remove(message.guild.id,message.id);return;}
    client.logger?.error('Starboard post deletion failed; tracking retained',{guildId:message.guild.id,messageId:row.starboard_message_id,error:error.message});
    return;
   }
   svc.remove(message.guild.id,message.id);
  }catch(error){client.logger?.error('Starboard source-delete cleanup failed',{error:error.message});}
 });
}
