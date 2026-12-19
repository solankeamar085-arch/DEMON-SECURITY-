import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';
import {sendGuildLog} from '../../services/logChannels.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('untimeout').setDescription('Remove a member timeout.')
 .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers)
 .addUserOption(o=>o.setName('member').setDescription('Member to untimeout').setRequired(true))
 .addStringOption(o=>o.setName('reason').setDescription('Reason for removing timeout').setMaxLength(500)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const user=i.options.getUser('member',true),target=await i.guild.members.fetch(user.id).catch(()=>null);
  if(!target)return i.reply({content:'That user is not currently a member of this server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ModerateMembers,target})))return;
  if(!target.isCommunicationDisabled())return i.reply({content:'This member does not currently have an active timeout.',ephemeral:true});
  if(!target.moderatable)return i.reply({content:'DEMON cannot modify this member because of bot permissions or role hierarchy.',ephemeral:true});
  const reason=i.options.getString('reason')||'No reason provided';await i.deferReply({ephemeral:true});
  try{
   await target.timeout(null,`${reason} • Moderator: ${i.user.id}`);
   const n=createModerationService(client.database).addCase({guildId:i.guildId,action:'untimeout',targetId:user.id,moderatorId:i.user.id,reason});
   await sendGuildLog(client,i.guildId,'moderation',{content:`**UNTIMEOUT • Case #${n}**\nMember: <@${user.id}>\nModerator: <@${i.user.id}>\nReason: ${reason}`,allowedMentions:{users:[user.id,i.user.id]}});
   return i.editReply(`Timeout removed • Case #${n}\nMember: <@${user.id}>\nReason: ${reason}`);
  }catch(error){return i.editReply(`Could not remove timeout: ${error.code===50013?'DEMON is missing Moderate Members permission.':'Discord rejected the action.'}`);}
 }
};
