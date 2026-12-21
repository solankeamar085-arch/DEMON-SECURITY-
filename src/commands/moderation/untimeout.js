import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';
import {sendGuildLog} from '../../services/logChannels.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('untimeout').setDescription('Remove a member timeout.')
 .addUserOption(o=>o.setName('member').setDescription('Member to untimeout').setRequired(true))
 .addStringOption(o=>o.setName('reason').setDescription('Reason for removing timeout').setMaxLength(500)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const user=i.options.getUser('member',true);
  let target;
  try { target=await i.guild.members.fetch(user.id); }
  catch(error) {
   if(error?.code===10007)return i.reply({content:'That user is not currently a member of this server.',ephemeral:true});
   client.logger?.warn('Could not verify untimeout target membership; no action was attempted',{guildId:i.guildId,targetId:user.id,error:error?.message});
   return i.reply({content:'Could not verify that member with Discord. No timeout removal was attempted; try again.',ephemeral:true});
  }
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ModerateMembers,target})))return;
  if(!target.isCommunicationDisabled())return i.reply({content:'This member does not currently have an active timeout.',ephemeral:true});
  if(!target.moderatable)return i.reply({content:'DEMON cannot modify this member because of bot permissions or role hierarchy.',ephemeral:true});
  const reason=i.options.getString('reason')||'No reason provided';await i.deferReply({ephemeral:true});
  const service=createModerationService(client.database);
  let n; try { n=service.beginCase({guildId:i.guildId,action:'untimeout',targetId:user.id,moderatorId:i.user.id,reason}); } catch(error) { client.logger?.error('Could not create untimeout case; action was not attempted',{guildId:i.guildId,error:error.message}); return i.editReply('Could not create a moderation case. No timeout removal was attempted; check the bot database and try again.'); }
  try { await target.timeout(null,`Case #${n} • ${reason} • Moderator: ${i.user.id}`); }
  catch(error) {
   if(Number.isInteger(error.status)&&error.status>=400&&error.status<500) {
    try { service.failCase(i.guildId,n,i.user.id,error.code??error.status); }
    catch(recordError) { client.logger?.error('Failed to mark rejected untimeout case as failed',{guildId:i.guildId,caseNumber:n,error:recordError.message}); }
   } else client.logger?.warn('Untimeout API result is ambiguous; case left pending for review',{guildId:i.guildId,caseNumber:n,error:error.message});
   return i.editReply(`Could not confirm timeout removal: ${error.code===50013?'DEMON is missing Moderate Members permission.':'Discord did not confirm the action; the case remains pending if the result is uncertain.'}`);
  }
  try { service.completeCase(i.guildId,n,i.user.id); }
  catch(error) {
   client.logger?.error('Timeout removed but case completion could not be recorded',{guildId:i.guildId,caseNumber:n,error:error.message});
   return i.editReply(`Timeout was removed, but case #${n} remains pending because its completion record could not be saved. Check the moderation log before retrying.`);
  }
  try { if(!await sendGuildLog(client,i.guildId,'moderation',{content:`**UNTIMEOUT • Case #${n}**\nMember: <@${user.id}>\nModerator: <@${i.user.id}>\nReason: ${reason}`,allowedMentions:{parse:[],users:[user.id,i.user.id]}})) client.logger?.warn('Untimeout succeeded but moderation log was not delivered',{guildId:i.guildId,caseNumber:n}); }
  catch(error) { client.logger?.warn('Untimeout applied but moderation channel log delivery failed',{guildId:i.guildId,caseNumber:n,error:error.message}); }
  return i.editReply(`Timeout removed • Case #${n}\nMember: <@${user.id}>\nReason: ${reason}`);
 }
};
