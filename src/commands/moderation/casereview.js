import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';

export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('casereview').setDescription('Manually resolve a pending moderation case after checking Discord.')
  .addIntegerOption(o=>o.setName('case_number').setDescription('Pending case number').setRequired(true).setMinValue(1))
  .addStringOption(o=>o.setName('outcome').setDescription('Verified outcome').setRequired(true)
   .addChoices({name:'Action was applied',value:'applied'},{name:'Action was not applied',value:'not_applied'}))
  .addStringOption(o=>o.setName('note').setDescription('Review note (optional)').setMaxLength(300)),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ManageGuild})))return;
  const number=i.options.getInteger('case_number',true),outcome=i.options.getString('outcome',true),note=i.options.getString('note')||'';
  let service,row;
  try {
   service=createModerationService(client.database);
   row=service.getCase(i.guildId,number);
  } catch(error) {
   client.logger?.error('Moderation case review lookup failed',{guildId:i.guildId,caseNumber:number,error:error.message});
   return i.reply({content:'DEMON could not load this case because of an internal error. No records were changed; try again later.',ephemeral:true});
  }
  if(!row)return i.reply({content:'That case number was not found in this server.',ephemeral:true});
  if(row.status!=='pending')return i.reply({content:'This case is already resolved as **'+row.status+'**. No change was made.',ephemeral:true});
  try{
   const changed=service.reviewPendingCase(i.guildId,number,i.user.id,outcome,note);
   if(!changed)return i.reply({content:'This case was resolved by another moderator before your review was saved. Refresh /modlog pending_only:true.',ephemeral:true});
  }catch(error){
   client.logger?.error('Pending moderation case review failed',{guildId:i.guildId,caseNumber:number,error:error.message});
   return i.reply({content:'DEMON could not save this case review. The case was not changed; try again later.',ephemeral:true});
  }
  const status=outcome==='applied'?'marked applied':'marked not applied';
  return i.reply({content:'Case #'+number+' was **'+status+'** after manual review. The review was recorded in the audit log. '+(note?'Note: '+note:''),ephemeral:true,allowedMentions:{parse:[]}});
 }
};
