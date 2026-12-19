import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';
import {sendGuildLog} from '../../services/logChannels.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('unban').setDescription('Remove a ban using a Discord user ID.')
 .setDefaultMemberPermissions(PermissionsBitField.Flags.BanMembers)
 .addStringOption(o=>o.setName('user_id').setDescription('17–20 digit Discord user ID').setRequired(true))
 .addStringOption(o=>o.setName('reason').setDescription('Reason for unban').setMaxLength(500)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.BanMembers})))return;
  const id=i.options.getString('user_id',true).trim();if(!/^\d{17,20}$/.test(id))return i.reply({content:'Enter a valid 17–20 digit Discord user ID.',ephemeral:true});
  const reason=i.options.getString('reason')||'No reason provided';await i.deferReply({ephemeral:true});
  try{
   const ban=await i.guild.bans.fetch(id).catch(()=>null);if(!ban)return i.editReply('That user is not currently banned in this server.');
   await i.guild.members.unban(id,`${reason} • Moderator: ${i.user.id}`);
   const n=createModerationService(client.database).addCase({guildId:i.guildId,action:'unban',targetId:id,moderatorId:i.user.id,reason});
   await sendGuildLog(client,i.guildId,'moderation',{content:`**UNBAN • Case #${n}**\nUser ID: ${id}\nModerator: <@${i.user.id}>\nReason: ${reason}`,allowedMentions:{users:[i.user.id]}});
   return i.editReply(`Unban successful • Case #${n}\nUser ID: ${id}\nReason: ${reason}`);
  }catch(error){return i.editReply(`Unban failed: ${error.code===50013?'DEMON is missing Ban Members permission.':'Discord rejected the action. Check permissions and try again.'}`);}
 }
};
