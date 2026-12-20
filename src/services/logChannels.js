import { EmbedBuilder, Events, PermissionsBitField } from 'discord.js';

export const LOG_TYPES = ['security','moderation','members','messages','roles','channels','voice','tickets'];
const COLORS={security:0xdc2626,moderation:0xbe123c,members:0x2563eb,messages:0x64748b,roles:0x7c3aed,channels:0x0d9488,voice:0x0891b2,tickets:0xd97706};
const clip=(value,max=900)=>String(value??'').slice(0,max)||'—';
function makeLog(title,description,type,fields=[]){
 const embed=new EmbedBuilder().setColor(COLORS[type]??0x9f1239).setTitle('DEMON • '+title).setDescription(clip(description,3500)).setTimestamp();
 if(fields.length)embed.addFields(fields.slice(0,8).map(field=>({name:clip(field.name,250),value:clip(field.value,1000),inline:Boolean(field.inline)})));
 return {embeds:[embed],allowedMentions:{parse:[]}};
}
export function createLogChannelService(db) {
 function set(guildId,type,channelId,actorId) {
  if(!LOG_TYPES.includes(type))throw new TypeError('Invalid log type.');
  db.prepare('INSERT INTO log_channels (guild_id,log_type,channel_id,updated_by) VALUES (?,?,?,?) ON CONFLICT(guild_id,log_type) DO UPDATE SET channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP').run(guildId,type,channelId,actorId);
 }
 function list(guildId){return db.prepare('SELECT log_type,channel_id,updated_at FROM log_channels WHERE guild_id=? ORDER BY log_type').all(guildId);}
 function get(guildId,type){return db.prepare('SELECT channel_id FROM log_channels WHERE guild_id=? AND log_type=?').get(guildId,type)||null;}
 return {set,list,get};
}
export async function sendGuildLog(client,guildId,type,payload){
 try{
  const config=createLogChannelService(client.database).get(guildId,type);
  if(!config)return false;
  const channel=await client.channels.fetch(config.channel_id);
  if(!channel?.isTextBased()||!channel.guild||channel.guild.id!==guildId)return false;
  const me=channel.guild.members.me;
  if(!me||!channel.permissionsFor(me)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return false;
  await channel.send(payload);return true;
 }catch{return false;}
}
async function log(client,guildId,type,title,description,fields=[]){
 return sendGuildLog(client,guildId,type,makeLog(title,description,type,fields));
}
function safeMessageText(message){const content=message?.content?.trim();return content?clip(content,1000):'[No cached message content / no text]';}
export function registerBasicLogListeners(client){
 client.on(Events.GuildMemberAdd,member=>log(client,member.guild.id,'members','Member joined',member.user.tag+' joined the server.',[
  {name:'Member',value:'<@'+member.id+'>'},{name:'User ID',value:member.id},{name:'Account created',value:'<t:'+Math.floor(member.user.createdTimestamp/1000)+':F>'}
 ]));
 client.on(Events.GuildMemberRemove,member=>log(client,member.guild.id,'members','Member left',(member.user?.tag||member.id)+' left the server.',[
  {name:'User ID',value:member.id},{name:'Member',value:'<@'+member.id+'>'}
 ]));
 client.on(Events.ChannelCreate,channel=>{if(channel.guild)log(client,channel.guild.id,'channels','Channel created','#'+channel.name+' was created.',[{name:'Channel',value:'<#'+channel.id+'>'},{name:'Channel ID',value:channel.id},{name:'Type',value:String(channel.type)}]);});
 client.on(Events.ChannelDelete,channel=>{if(channel.guild)log(client,channel.guild.id,'channels','Channel deleted','#'+channel.name+' was deleted.',[{name:'Channel ID',value:channel.id},{name:'Type',value:String(channel.type)}]);});
 client.on(Events.ChannelUpdate,(oldChannel,newChannel)=>{
  if(!newChannel.guild)return;const changes=[];
  for(const key of ['name','topic','nsfw','rateLimitPerUser','parentId','bitrate','userLimit'])if(oldChannel[key]!==newChannel[key]&&newChannel[key]!==undefined)changes.push({name:key,value:String(oldChannel[key])+' → '+String(newChannel[key])});
  if(changes.length)log(client,newChannel.guild.id,'channels','Channel updated','Changes detected in <#'+newChannel.id+'>.',[{name:'Channel ID',value:newChannel.id},...changes]);
 });
 client.on(Events.RoleCreate,role=>log(client,role.guild.id,'roles','Role created',role.name+' was created.',[{name:'Role',value:'<@&'+role.id+'>'},{name:'Role ID',value:role.id}]));
 client.on(Events.RoleDelete,role=>log(client,role.guild.id,'roles','Role deleted',role.name+' was deleted.',[{name:'Role ID',value:role.id}]));
 client.on(Events.RoleUpdate,(oldRole,newRole)=>{
  const changes=[];
  if(oldRole.name!==newRole.name)changes.push({name:'Name',value:oldRole.name+' → '+newRole.name});
  if(oldRole.color!==newRole.color)changes.push({name:'Color',value:oldRole.hexColor+' → '+newRole.hexColor});
  if(oldRole.hoist!==newRole.hoist)changes.push({name:'Displayed separately',value:String(oldRole.hoist)+' → '+String(newRole.hoist)});
  if(oldRole.mentionable!==newRole.mentionable)changes.push({name:'Mentionable',value:String(oldRole.mentionable)+' → '+String(newRole.mentionable)});
  if(oldRole.position!==newRole.position)changes.push({name:'Position',value:String(oldRole.position)+' → '+String(newRole.position)});
  if(oldRole.permissions.bitfield!==newRole.permissions.bitfield){
   const before=new Set(oldRole.permissions.toArray()),after=new Set(newRole.permissions.toArray());
   const added=[...after].filter(permission=>!before.has(permission));
   const removed=[...before].filter(permission=>!after.has(permission));
   if(added.length)changes.push({name:'Permissions added',value:added.join(', ')});
   if(removed.length)changes.push({name:'Permissions removed',value:removed.join(', ')});
  }
  if(changes.length)log(client,newRole.guild.id,'roles','Role updated',newRole.name+' was modified.',[{name:'Role ID',value:newRole.id},...changes]);
 });
 client.on(Events.MessageUpdate,(oldMessage,newMessage)=>{
  if(!newMessage.guild||newMessage.author?.bot||oldMessage.content===newMessage.content)return;
  log(client,newMessage.guild.id,'messages','Message edited','A message was edited in <#'+newMessage.channelId+'>.',[
   {name:'Author',value:newMessage.author?'<@'+newMessage.author.id+'>':'Unknown'},
   {name:'Before',value:safeMessageText(oldMessage)},{name:'After',value:safeMessageText(newMessage)},
   {name:'Message',value:'https://discord.com/channels/'+newMessage.guild.id+'/'+newMessage.channelId+'/'+newMessage.id}
  ]);
 });
 client.on(Events.MessageDelete,message=>{
  if(!message.guild||message.author?.bot)return;
  log(client,message.guild.id,'messages','Message deleted','A message was deleted in <#'+message.channelId+'>.',[
   {name:'Author',value:message.author?'<@'+message.author.id+'>':'Unknown / uncached'},
   {name:'Content',value:safeMessageText(message)},{name:'Message ID',value:message.id}
  ]);
 });
 client.on(Events.MessageBulkDelete,(messages,channel)=>{
  if(!channel.guild)return;
  const sample=[...messages.values()].slice(0,5).map(message=>'• '+(message.author?.tag||'Unknown')+': '+safeMessageText(message)).join('\n');
  log(client,channel.guild.id,'messages','Bulk message deletion',messages.size+' messages were bulk-deleted in <#'+channel.id+'>.',[
   {name:'Deleted count',value:String(messages.size)},{name:'Sample (up to 5)',value:sample||'No cached message content'}
  ]);
 });
 client.on(Events.VoiceStateUpdate,(oldState,newState)=>{
  const member=newState.member||oldState.member;if(!member||member.user.bot)return;
  let title,description;
  if(!oldState.channelId&&newState.channelId){title='Voice channel joined';description=member.user.tag+' joined <#'+newState.channelId+'>';}
  else if(oldState.channelId&&!newState.channelId){title='Voice channel left';description=member.user.tag+' left <#'+oldState.channelId+'>';}
  else if(oldState.channelId!==newState.channelId){title='Voice channel moved';description=member.user.tag+' moved from <#'+oldState.channelId+'> to <#'+newState.channelId+'>';}
  else{
   const changes=[];
   for(const [key,label] of [['serverMute','Server muted'],['serverDeaf','Server deafened'],['selfMute','Self muted'],['selfDeaf','Self deafened'],['streaming','Streaming'],['selfVideo','Camera']])if(oldState[key]!==newState[key])changes.push(label+': '+oldState[key]+' → '+newState[key]);
   if(!changes.length)return;title='Voice state changed';description=changes.join('\n');
  }
  log(client,member.guild.id,'voice',title,description,[{name:'Member',value:'<@'+member.id+'>'},{name:'User ID',value:member.id}]);
 });
 client.on(Events.GuildMemberUpdate,(oldMember,newMember)=>{
  if(oldMember.nickname!==newMember.nickname)log(client,newMember.guild.id,'members','Nickname changed','<@'+newMember.id+'>'+' updated their nickname.',[
   {name:'Before',value:oldMember.nickname||oldMember.user.username},{name:'After',value:newMember.nickname||newMember.user.username},{name:'User ID',value:newMember.id}
  ]);
  const before=new Set(oldMember.roles.cache.keys()),after=new Set(newMember.roles.cache.keys());
  const added=[...after].filter(id=>!before.has(id)),removed=[...before].filter(id=>!after.has(id));
  if(added.length||removed.length)log(client,newMember.guild.id,'roles','Member roles changed','Role assignments changed for <@'+newMember.id+'>.',[
   {name:'Added',value:added.map(id=>'<@&'+id+'>').join(', ')||'None'},
   {name:'Removed',value:removed.map(id=>'<@&'+id+'>').join(', ')||'None'}
  ]);
  if(oldMember.communicationDisabledUntilTimestamp!==newMember.communicationDisabledUntilTimestamp)log(client,newMember.guild.id,'moderation','Member timeout changed','Timeout status updated for <@'+newMember.id+'>.',[
   {name:'Before',value:oldMember.communicationDisabledUntilTimestamp?'<t:'+Math.floor(oldMember.communicationDisabledUntilTimestamp/1000)+':F>':'Not timed out'},
   {name:'After',value:newMember.communicationDisabledUntilTimestamp?'<t:'+Math.floor(newMember.communicationDisabledUntilTimestamp/1000)+':F>':'Not timed out'}
  ]);
 });
}
