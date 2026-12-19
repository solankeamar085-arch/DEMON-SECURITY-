import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {sendGuildLog} from '../../services/logChannels.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('purge').setDescription('Bulk delete recent messages in this channel.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .addIntegerOption(o=>o.setName('amount').setDescription('Number of recent messages (1–100)').setRequired(true).setMinValue(1).setMaxValue(100)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ManageMessages})))return;
  const channel=i.channel,me=i.guild.members.me;
  if(!channel?.bulkDelete||!me?.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages))return i.reply({content:'DEMON needs Manage Messages in this channel.',ephemeral:true});
  const amount=i.options.getInteger('amount',true);
  await i.deferReply({ephemeral:true});
  try{
   let deletedCount=0;
   if(amount===1){
    const messages=await channel.messages.fetch({limit:1});
    const latest=messages.first();
    if(latest&&Date.now()-latest.createdTimestamp<14*24*60*60*1000){await latest.delete();deletedCount=1;}
   }else{
    const deleted=await channel.bulkDelete(amount,true);deletedCount=deleted.size;
   }
   await sendGuildLog(client,i.guildId,'moderation',{content:'**PURGE** • '+deletedCount+' recent message(s) removed in <#'+channel.id+'> by <@'+i.user.id+'>.',allowedMentions:{parse:[]}});
   return i.editReply('Deleted **'+deletedCount+'** recent message(s). Messages older than 14 days are not deleted by this command.');
  }catch(error){return i.editReply('Purge failed. Check channel permissions and try again.');}
 }
};
