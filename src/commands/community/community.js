import {SlashCommandBuilder,PermissionsBitField,ChannelType} from 'discord.js';
import {createCommunityService,buildSuggestionEmbed,buildPollPayload,schedulePollExpiry} from '../../services/community.js';
import {buildCommunitySetupPanel} from '../../services/communitySetupPanel.js';
import {hasInteractionPermission} from '../../services/access.js';
const manage=PermissionsBitField.Flags.ManageGuild;
export default {
 category:'community',
 data:new SlashCommandBuilder().setName('community').setDescription('Suggestions and community polls.')
 .addSubcommand(s=>s.setName('setup').setDescription('Open the Community Control Center.'))
 .addSubcommand(s=>s.setName('suggestion-setup').setDescription('Set the public suggestion channel.')
  .addChannelOption(o=>o.setName('channel').setDescription('Suggestion channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
 .addSubcommand(s=>s.setName('suggest').setDescription('Submit a server suggestion.')
  .addStringOption(o=>o.setName('idea').setDescription('Your suggestion').setRequired(true).setMaxLength(1500)))
 .addSubcommand(s=>s.setName('suggestion-list').setDescription('List recent suggestions.'))
 .addSubcommand(s=>s.setName('approve').setDescription('Approve a pending suggestion.')
  .addIntegerOption(o=>o.setName('id').setDescription('Suggestion ID').setRequired(true).setMinValue(1)))
 .addSubcommand(s=>s.setName('reject').setDescription('Reject a pending suggestion.')
  .addIntegerOption(o=>o.setName('id').setDescription('Suggestion ID').setRequired(true).setMinValue(1)))
 .addSubcommand(s=>s.setName('poll').setDescription('Create a button-vote poll.')
  .addStringOption(o=>o.setName('question').setDescription('Poll question').setRequired(true).setMaxLength(200))
  .addStringOption(o=>o.setName('options').setDescription('2–5 options separated by semicolons').setRequired(true).setMaxLength(400))
  .addIntegerOption(o=>o.setName('duration').setDescription('Duration in hours (1–168)').setMinValue(1).setMaxValue(168)))
 .addSubcommand(s=>s.setName('poll-end').setDescription('Close a poll and show results.')
  .addIntegerOption(o=>o.setName('id').setDescription('Poll ID').setRequired(true).setMinValue(1)))
 .addSubcommand(s=>s.setName('poll-list').setDescription('List recent polls.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const svc=createCommunityService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup'){
   if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Server permission.',ephemeral:true});
   return i.reply(buildCommunitySetupPanel(i,client));
  }
  if(sub==='suggestion-setup'){
   if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Server permission or eligible DEMON High Staff access.',ephemeral:true});
   const channel=i.options.getChannel('channel',true),bot=await i.guild.members.fetchMe();
   if(channel.guildId!==i.guildId)return i.reply({content:'Choose a text channel from this server.',ephemeral:true});
   const perms=channel.permissionsFor(bot);
   if(!perms?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in the suggestion channel.',ephemeral:true});
   svc.setSuggestionChannel(i.guildId,channel.id,i.user.id);
   return i.reply({content:'Suggestion channel set to '+channel+'.',ephemeral:true});
  }
  if(sub==='suggest'){
   const cfg=svc.suggestionSettings(i.guildId);if(!cfg)return i.reply({content:'Suggestions are not configured. Ask an administrator to run /community suggestion-setup.',ephemeral:true});
   await i.deferReply({ephemeral:true});
   const channel=await i.guild.channels.fetch(cfg.channel_id).catch(()=>null);
   if(!channel?.isTextBased())return i.editReply('Suggestion channel is unavailable. Ask an administrator to configure it again.');
   const bot=await i.guild.members.fetchMe(),perms=channel.permissionsFor(bot);
   if(!perms?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.editReply('DEMON is missing View Channel, Send Messages or Embed Links in the suggestion channel. Ask an administrator to fix channel permissions.');
   const row=svc.createSuggestion({guildId:i.guildId,channelId:channel.id,authorId:i.user.id,content:i.options.getString('idea',true)});
   let sent=null;
   try{
    sent=await channel.send({embeds:[buildSuggestionEmbed(row)],allowedMentions:{parse:[]}});
    const saved=client.database.prepare("UPDATE suggestions SET message_id=? WHERE suggestion_id=? AND guild_id=? AND status='pending' AND message_id IS NULL").run(sent.id,row.suggestion_id,i.guildId);
    if(saved.changes!==1)throw new Error('Suggestion message reference was not saved.');
   }catch(error){
    if(sent){try{await sent.delete('Rolling back DEMON suggestion because its database reference could not be saved');}catch(cleanupError){client.logger?.error('Suggestion message rollback failed',{guildId:i.guildId,suggestionId:row.suggestion_id,error:cleanupError?.message||String(cleanupError)});}}
    const removed=svc.deleteUnpublishedSuggestion(row.suggestion_id,i.guildId);
    client.logger?.error('Suggestion publish failed',{guildId:i.guildId,suggestionId:row.suggestion_id,recordRemoved:removed,error:error?.message||String(error)});
    return i.editReply('Suggestion could not be published safely. DEMON rolled back the incomplete suggestion record; please try again later.');
   }
   return i.editReply('Suggestion #'+row.suggestion_id+' submitted in '+channel+'.');
  }
  if(sub==='suggestion-list'){
   if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Server permission or eligible DEMON High Staff access.',ephemeral:true});
   const rows=svc.listSuggestions(i.guildId);
   return i.reply({content:rows.length?rows.map(x=>'#'+x.suggestion_id+' • '+x.status+' • <@'+x.author_id+'> • '+x.content.slice(0,100)).join('\n'):'No suggestions yet.',ephemeral:true,allowedMentions:{parse:[]}});
  }
  if(sub==='approve'||sub==='reject'){
   if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Server permission or eligible DEMON High Staff access.',ephemeral:true});
   const id=i.options.getInteger('id',true),status=sub==='approve'?'approved':'rejected',row=svc.getSuggestion(id,i.guildId);
   if(!row)return i.reply({content:'Suggestion not found in this server.',ephemeral:true});
   if(!svc.setSuggestionStatus(id,i.guildId,status,i.user.id))return i.reply({content:'This suggestion has already been reviewed.',ephemeral:true});
   const updated=svc.getSuggestion(id,i.guildId);const channel=updated.channel_id?await i.guild.channels.fetch(updated.channel_id).catch(()=>null):null;
   const msg=channel?.isTextBased()?await channel.messages.fetch(updated.message_id).catch(()=>null):null;
   if(msg)await msg.edit({embeds:[buildSuggestionEmbed(updated)],allowedMentions:{parse:[]}});
   return i.reply({content:'Suggestion #'+id+' '+status+'.'+(msg?'':' Original message could not be updated.'),ephemeral:true});
  }
  if(sub==='poll'){
   const question=i.options.getString('question',true),options=i.options.getString('options',true).split(';').map(x=>x.trim()).filter(Boolean);
   if(options.length<2||options.length>5||options.some(x=>x.length>80)||new Set(options.map(x=>x.toLowerCase())).size!==options.length)return i.reply({content:'Provide 2–5 unique options separated by semicolons; each must be 1–80 characters.',ephemeral:true});
   const hours=i.options.getInteger('duration'),endsAt=hours?new Date(Date.now()+hours*3600000).toISOString():null;
   const pollPerms=i.channel.permissionsFor(await i.guild.members.fetchMe());
   if(!pollPerms?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in this channel to publish polls.',ephemeral:true});
   const row=svc.createPoll({guildId:i.guildId,channelId:i.channelId,creatorId:i.user.id,question,options,endsAt});
   let sent=null;
   try{
    sent=await i.channel.send(buildPollPayload(row));
    const saved=client.database.prepare("UPDATE community_polls SET message_id=? WHERE poll_id=? AND guild_id=? AND status='open' AND message_id IS NULL").run(sent.id,row.poll_id,i.guildId);
    if(saved.changes!==1)throw new Error('Poll message reference was not saved.');
   }catch(error){
    if(sent){try{await sent.delete('Rolling back DEMON poll because its database reference could not be saved');}catch(cleanupError){client.logger?.error('Poll message rollback failed',{guildId:i.guildId,pollId:row.poll_id,error:cleanupError?.message||String(cleanupError)});}}
    const removed=svc.deleteUnpublishedPoll(row.poll_id,i.guildId);
    client.logger?.error('Poll publish failed',{guildId:i.guildId,pollId:row.poll_id,recordRemoved:removed,error:error?.message||String(error)});
    return i.reply({content:'Poll could not be published safely. DEMON rolled back the incomplete poll record; please try again later.',ephemeral:true});
   }
   if(endsAt)schedulePollExpiry(client,row.poll_id,i.guildId,endsAt);
   return i.reply({content:'Poll #'+row.poll_id+' published here.',ephemeral:true});
  }
  if(sub==='poll-list'){
   const rows=svc.listPolls(i.guildId);
   return i.reply({content:rows.length?rows.map(x=>'#'+x.poll_id+' • '+x.status+' • '+x.question).join('\n'):'No polls found.',ephemeral:true,allowedMentions:{parse:[]}});
  }
  if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Server permission or eligible DEMON High Staff access to end a poll.',ephemeral:true});
  const id=i.options.getInteger('id',true),poll=svc.getPoll(id,i.guildId);
  if(!poll)return i.reply({content:'Poll not found in this server.',ephemeral:true});
  // Expired polls are marked closed by the vote handler; still allow staff to publish their final results.
  if(poll.status==='open')svc.closePoll(id,i.guildId,i.user.id);
  const updated=svc.getPoll(id,i.guildId),counts=svc.pollCounts(updated),channel=await i.guild.channels.fetch(updated.channel_id).catch(()=>null),msg=channel?.isTextBased()&&updated.message_id?await channel.messages.fetch(updated.message_id).catch(()=>null):null;
  if(msg)await msg.edit(buildPollPayload(updated,true,counts));
  return i.reply({content:'Poll #'+id+' closed. '+counts.map(x=>x.label+': '+x.votes).join(' • '),ephemeral:true,allowedMentions:{parse:[]}});
 }
};