import {SlashCommandBuilder,PermissionsBitField,ChannelType} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationToolsService} from '../../services/moderationTools.js';
import {sendGuildLog} from '../../services/logChannels.js';
const channelTypes=[ChannelType.GuildText,ChannelType.GuildAnnouncement,ChannelType.GuildForum];
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('lockdown').setDescription('Lock or unlock a channel for @everyone.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels)
  .addSubcommand(s=>s.setName('lock').setDescription('Deny Send Messages for @everyone.')
   .addChannelOption(o=>o.setName('channel').setDescription('Channel (defaults to this channel)').addChannelTypes(...channelTypes)))
  .addSubcommand(s=>s.setName('unlock').setDescription('Restore the previous @everyone Send Messages state.')
   .addChannelOption(o=>o.setName('channel').setDescription('Channel (defaults to this channel)').addChannelTypes(...channelTypes))),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ManageChannels})))return;
  const channel=i.options.getChannel('channel')||i.channel,me=i.guild.members.me;
  if(!channel||!channel.permissionOverwrites||!me?.permissionsIn(channel).has(PermissionsBitField.Flags.ManageChannels))return i.reply({content:'DEMON needs Manage Channels in a supported text channel.',ephemeral:true});
  const svc=createModerationToolsService(client.database),sub=i.options.getSubcommand(),everyone=i.guild.roles.everyone;
  if(sub==='lock'){
   if(svc.getLockdown(i.guildId,channel.id))return i.reply({content:'This channel is already locked by DEMON. Use /lockdown unlock to restore its saved state.',ephemeral:true});
   const overwrite=channel.permissionOverwrites.cache.get(everyone.id);
   const flag=PermissionsBitField.Flags.SendMessages;
   const previous=overwrite?.allow.has(flag)?1:overwrite?.deny.has(flag)?0:-1;
   try{
    svc.saveLockdown({guildId:i.guildId,channelId:channel.id,everyoneRoleId:everyone.id,previousState:previous,actorId:i.user.id});
    await channel.permissionOverwrites.edit(everyone,{SendMessages:false},'Channel lockdown by '+i.user.id);
   }catch(error){
    client.logger?.warn('Channel lockdown permission update failed; recovery record retained',{guildId:i.guildId,channelId:channel.id,error:error.message});
    return i.reply({content:'DEMON could not confirm the channel lock. Its saved previous permission state was retained for safety. Use /lockdown unlock to restore that state, or retry after checking permissions.',ephemeral:true});
   }
   try{svc.recordLockdownApplied(i.guildId,channel.id,i.user.id,previous);}
   catch{return i.reply({content:'Channel is locked and its previous permission state is saved, but the audit entry failed. You can still use /lockdown unlock.',ephemeral:true});}
   try {
    const delivered=await sendGuildLog(client,i.guildId,'moderation',{content:'**LOCKDOWN** • <#'+channel.id+'> locked for @everyone by <@'+i.user.id+'>.',allowedMentions:{parse:[]}});
    if(!delivered)client.logger?.warn('Channel locked but moderation log was not delivered',{guildId:i.guildId,channelId:channel.id});
   } catch(error) {
    client.logger?.warn('Channel locked but moderation log delivery failed',{guildId:i.guildId,channelId:channel.id,error:error.message});
   }
   return i.reply({content:'Channel <#'+channel.id+'> is locked for @everyone. Existing role-specific allows may still grant access.',ephemeral:true});
  }
  const saved=svc.getLockdown(i.guildId,channel.id);
  if(!saved)return i.reply({content:'No saved DEMON lockdown exists for this channel. Nothing was changed.',ephemeral:true});
  const restored=saved.previous_send_messages===1?true:saved.previous_send_messages===0?false:null;
  try {
   await channel.permissionOverwrites.edit(everyone,{SendMessages:restored},'Restore channel permissions after DEMON lockdown by '+i.user.id);
  } catch(error) {
   client.logger?.warn('Channel unlock permission update failed; recovery record retained',{guildId:i.guildId,channelId:channel.id,error:error.message});
   return i.reply({content:'Could not restore this channel permission state. The saved recovery record is retained; try again after checking permissions.',ephemeral:true});
  }
  try {
   svc.clearLockdown(i.guildId,channel.id,i.user.id);
  } catch(error) {
   client.logger?.error('Channel permissions restored but lockdown recovery record could not be cleared',{guildId:i.guildId,channelId:channel.id,error:error.message});
   return i.reply({content:'The previous channel permission state was restored, but DEMON could not clear its recovery record because the audit save failed. The record is retained; contact an administrator before retrying.',ephemeral:true});
  }
  try {
   const delivered=await sendGuildLog(client,i.guildId,'moderation',{content:'**UNLOCK** • <#'+channel.id+'> restored its previous @everyone Send Messages state by <@'+i.user.id+'>.',allowedMentions:{parse:[]}});
   if(!delivered)client.logger?.warn('Channel unlocked but moderation log was not delivered',{guildId:i.guildId,channelId:channel.id});
  } catch(error) {
   client.logger?.warn('Channel unlocked but moderation log delivery failed',{guildId:i.guildId,channelId:channel.id,error:error.message});
  }
  return i.reply({content:'Restored the saved @everyone Send Messages permission state for <#'+channel.id+'>.',ephemeral:true});
 }
};
