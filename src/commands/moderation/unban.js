import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';
import {sendGuildLog} from '../../services/logChannels.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('unban').setDescription('Remove a ban using a Discord user ID.')
 .addStringOption(o=>o.setName('user_id').setDescription('17–20 digit Discord user ID').setRequired(true))
 .addStringOption(o=>o.setName('reason').setDescription('Reason for unban').setMaxLength(500)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.BanMembers})))return;
  const id=i.options.getString('user_id',true).trim();if(!/^\d{17,20}$/.test(id))return i.reply({content:'Enter a valid 17–20 digit Discord user ID.',ephemeral:true});
  const reason=i.options.getString('reason')||'No reason provided';await i.deferReply({ephemeral:true});
  try{
   let ban;
   try { ban=await i.guild.bans.fetch(id); }
   catch(error) {
    if(error?.code===10026)return i.editReply('That user is not currently banned in this server.');
    client.logger?.warn('Could not verify ban status; no unban was attempted',{guildId:i.guildId,targetId:id,error:error?.message});
    return i.editReply('Could not verify that ban with Discord. No unban was attempted; try again.');
   }
   const service=createModerationService(client.database);
   let n; try { n=service.beginCase({guildId:i.guildId,action:'unban',targetId:id,moderatorId:i.user.id,reason}); } catch(error) { client.logger?.error('Could not create unban case; action was not attempted',{guildId:i.guildId,error:error.message}); return i.editReply('Could not create a moderation case. No unban was attempted; check the bot database and try again.'); }
   try { await i.guild.members.unban(id,`Case #${n} • ${reason} • Moderator: ${i.user.id}`); }
   catch(error) {
    if(Number.isInteger(error.status)&&error.status>=400&&error.status<500) {
     try { service.failCase(i.guildId,n,i.user.id,error.code??error.status); }
     catch(recordError) { client.logger?.error('Failed to mark rejected unban case as failed',{guildId:i.guildId,caseNumber:n,error:recordError.message}); }
    } else client.logger?.warn('Unban API result is ambiguous; case left pending for review',{guildId:i.guildId,caseNumber:n,error:error.message});
    return i.editReply('Unban was not confirmed. A definitive Discord rejection is marked failed; an uncertain result remains pending for review.');
   }
   try { service.completeCase(i.guildId,n,i.user.id); }
   catch(error) {
    client.logger?.error('Unban applied but case completion could not be recorded',{guildId:i.guildId,caseNumber:n,error:error.message});
    return i.editReply(`Unban was applied, but case #${n} remains pending because its completion record could not be saved. Check the moderation log before retrying.`);
   }
   try {
   const delivered=await sendGuildLog(client,i.guildId,'moderation',{content:`**UNBAN • Case #${n}**\nUser ID: ${id}\nModerator: <@${i.user.id}>\nReason: ${reason}`,allowedMentions:{parse:[],users:[i.user.id]}} );
   if(!delivered) client.logger?.warn('Unban succeeded but moderation log was not delivered',{guildId:i.guildId,caseNumber:n});
   } catch(logError) { client.logger?.warn('Unban succeeded but moderation log delivery failed',{guildId:i.guildId,caseNumber:n,error:logError.message}); }
   return i.editReply(`Unban successful • Case #${n}\nUser ID: ${id}\nReason: ${reason}`);
  }catch(error){
   client.logger?.error('Unexpected unban command error',{guildId:i.guildId,error:error.message});
   return i.editReply('An unexpected error occurred while processing the unban. Check the moderation case before retrying.');
  }
 }
};
