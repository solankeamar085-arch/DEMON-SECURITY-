import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createTicketService, buildTicketPanel, archiveTicketTranscript } from '../../services/tickets.js';
import { sendGuildLog } from '../../services/logChannels.js';
const manage=PermissionsBitField.Flags.ManageChannels;
export default {
 category:'tickets',
 data:new SlashCommandBuilder().setName('ticket').setDescription('Configure and manage private support tickets.')
 .addSubcommand(s=>s.setName('setup').setDescription('Configure the ticket panel and support access.')
  .addChannelOption(o=>o.setName('panel_channel').setDescription('Where the panel is posted').addChannelTypes(ChannelType.GuildText).setRequired(true))
  .addRoleOption(o=>o.setName('support_role').setDescription('Role allowed to view and manage tickets'))
  .addChannelOption(o=>o.setName('category').setDescription('Optional ticket category').addChannelTypes(ChannelType.GuildCategory))
  .addChannelOption(o=>o.setName('transcript_channel').setDescription('Optional transcript archive').addChannelTypes(ChannelType.GuildText)))
 .addSubcommand(s=>s.setName('status').setDescription('Show ticket configuration.'))
 .addSubcommand(s=>s.setName('list').setDescription('List recent tickets.'))
 .addSubcommand(s=>s.setName('claim').setDescription('Claim this ticket.'))
 .addSubcommand(s=>s.setName('close').setDescription('Close this ticket.'))
 .addSubcommand(s=>s.setName('reopen').setDescription('Reopen this ticket.'))
 .addSubcommand(s=>s.setName('add').setDescription('Add a member to this ticket.').addUserOption(o=>o.setName('member').setDescription('Member to add').setRequired(true)))
 .addSubcommand(s=>s.setName('remove').setDescription('Remove a member from this ticket.').addUserOption(o=>o.setName('member').setDescription('Member to remove').setRequired(true)))
 .addSubcommand(s=>s.setName('assign').setDescription('Assign this ticket to a support member.').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)))
 .addSubcommand(s=>s.setName('priority').setDescription('Set ticket priority.').addStringOption(o=>o.setName('level').setDescription('Priority level').setRequired(true).addChoices({name:'Low',value:'low'},{name:'Normal',value:'normal'},{name:'High',value:'high'},{name:'Urgent',value:'urgent'})))
 .addSubcommand(s=>s.setName('category').setDescription('Set the ticket category label.').addStringOption(o=>o.setName('name').setDescription('Category key (general, billing, report, technical)').setRequired(true).addChoices({name:'General',value:'general'},{name:'Billing',value:'billing'},{name:'Report',value:'report'},{name:'Technical',value:'technical'})))
 .addSubcommand(s=>s.setName('transcript').setDescription('Export this ticket transcript to the archive channel.')) ,
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const svc=createTicketService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup'){
   if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Channels permission.',ephemeral:true});
   const panel=i.options.getChannel('panel_channel',true),cat=i.options.getChannel('category'),role=i.options.getRole('support_role'),archive=i.options.getChannel('transcript_channel'),bot=await i.guild.members.fetchMe();
   if(!bot.permissions.has(manage))return i.reply({content:'DEMON needs Manage Channels permission.',ephemeral:true});
   if(panel.guild?.id!==i.guildId||!panel.isTextBased())return i.reply({content:'Choose a text channel from this server for the ticket panel.',ephemeral:true});
   if(cat&&cat.guild?.id!==i.guildId)return i.reply({content:'Choose a category from this server.',ephemeral:true});
   if(archive&&(archive.guild?.id!==i.guildId||!archive.isTextBased()))return i.reply({content:'Choose a text archive channel from this server.',ephemeral:true});
   if(role&&(role.managed||role.id===i.guildId||role.guild.id!==i.guildId))return i.reply({content:'Choose a normal, non-managed role other than @everyone from this server for support.',ephemeral:true});
   if(!panel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in the panel channel.',ephemeral:true});
   if(archive&&!archive.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.AttachFiles]))return i.reply({content:'DEMON needs View Channel, Send Messages and Attach Files in the transcript archive.',ephemeral:true});
   svc.configure({guildId:i.guildId,panelChannelId:panel.id,categoryId:cat?.id,supportRoleId:role?.id,transcriptChannelId:archive?.id,actorId:i.user.id});
   await panel.send(buildTicketPanel(svc.getSettings(i.guildId),i.guild.name));
   return i.reply({content:'Ticket panel published in '+panel+'. Use /ticket status to verify.',ephemeral:true});
  }
  if(sub==='status'){
   const s=svc.getSettings(i.guildId);
   return i.reply({content:s?'Ticket setup\nPanel: <#'+s.panel_channel_id+'>\nSupport role: '+(s.support_role_id?'<@&'+s.support_role_id+'>':'Not set')+'\nCategory: '+(s.category_id?'<#'+s.category_id+'>':'Default')+'\nTranscript archive: '+(s.transcript_channel_id?'<#'+s.transcript_channel_id+'>':'Not set')+'\nMaximum open tickets per member: '+(s.max_open_tickets??1):'Tickets are not configured. Run /ticket setup.',ephemeral:true});
  }
  if(sub==='list'){
   if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Channels permission.',ephemeral:true});
   const rows=svc.list(i.guildId,15);
   return i.reply({content:rows.length?rows.map(t=>'#'+t.ticket_id+' • '+t.status+' • '+(t.priority||'normal').toUpperCase()+' • '+(t.category_key||'general')+' • <#'+t.channel_id+'> • opener <@'+t.opener_id+'>'+(t.assigned_to?' • assigned <@'+t.assigned_to+'>':'')+(t.claimed_by?' • claimed <@'+t.claimed_by+'>':'')).join('\n'):'No tickets found.',ephemeral:true});
  }
  const t=svc.getByChannel(i.channelId,i.guildId);
  if(!t)return i.reply({content:'This channel is not a registered DEMON ticket.',ephemeral:true});
  const s=svc.getSettings(i.guildId),staff=i.memberPermissions.has(manage)||(s?.support_role_id&&i.member.roles.cache.has(s.support_role_id));
  if(sub==='claim'){if(!staff)return i.reply({content:'Only support staff can claim tickets.',ephemeral:true});if(t.status!=='open')return i.reply({content:'Ticket is closed.',ephemeral:true});if(!svc.claim(t.ticket_id,i.guildId,i.user.id))return i.reply({content:'Ticket could not be claimed. It may have just been closed.',ephemeral:true});await i.reply({content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});return;}
  if(sub==='assign'){
   if(!staff)return i.reply({content:'Only support staff can assign tickets.',ephemeral:true});
   const member=i.options.getMember('member',true);
   if(member.user.bot)return i.reply({content:'Tickets can only be assigned to human staff members.',ephemeral:true});
   if(!member.permissions.has(manage)&&!(s?.support_role_id&&member.roles.cache.has(s.support_role_id)))return i.reply({content:'Choose a member of the configured support team.',ephemeral:true});
   if(!svc.assign(t.ticket_id,i.guildId,member.id,i.user.id))return i.reply({content:'Could not assign this ticket. It may already be closed.',ephemeral:true});
   return i.reply({content:'Ticket #'+t.ticket_id+' assigned to <@'+member.id+'>.'});
  }
  if(sub==='priority'){
   if(!staff)return i.reply({content:'Only support staff can change priority.',ephemeral:true});
   const level=i.options.getString('level',true);svc.setPriority(t.ticket_id,i.guildId,level,i.user.id);
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' priority set to '+level+' by <@'+i.user.id+'>.'});
   return i.reply({content:'Ticket priority updated to **'+level.toUpperCase()+'**.'});
  }
  if(sub==='category'){
   if(!staff)return i.reply({content:'Only support staff can change category.',ephemeral:true});
   const name=i.options.getString('name',true);svc.setCategory(t.ticket_id,i.guildId,name,i.user.id);
   return i.reply({content:'Ticket category set to **'+name+'**.'});
  }
  if(sub==='transcript'){
   if(!staff&&t.opener_id!==i.user.id)return i.reply({content:'Only the opener or support staff can export this transcript.',ephemeral:true});
   const result=await archiveTicketTranscript(i.guild,s,t,i.channel,i.user.id);
   if(!result.ok)return i.reply({content:result.reason,ephemeral:true});
   return i.reply({content:'Transcript exported to <#'+result.channelId+'>.',ephemeral:true});
  }
  if(sub==='close'){
   if(t.opener_id!==i.user.id&&!staff)return i.reply({content:'Only opener or support staff can close this ticket.',ephemeral:true});
   if(t.status==='closed')return i.reply({content:'Ticket is already closed.',ephemeral:true});
   const archived=await archiveTicketTranscript(i.guild,s,t,i.channel,i.user.id);
   svc.setStatus(t.ticket_id,i.guildId,'closed',i.user.id);
   const lock=await i.channel.permissionOverwrites.edit(t.opener_id,{SendMessages:false}).then(()=>true).catch(()=>false);
   await i.reply({content:'Ticket #'+t.ticket_id+' closed.'+(archived.ok?' Transcript saved in <#'+archived.channelId+'>.':' Transcript not saved: '+archived.reason)+(lock?'':' The opener permission could not be updated; check channel permissions.')});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' closed by <@'+i.user.id+'>.'});return;
  }
  if(sub==='reopen'){
   if(!staff)return i.reply({content:'Only support staff can reopen tickets.',ephemeral:true});
   if(t.status==='open')return i.reply({content:'Ticket is already open.',ephemeral:true});
   try{await i.channel.permissionOverwrites.edit(t.opener_id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});}
   catch{return i.reply({content:'Could not restore opener access. Check DEMON channel permissions; ticket remains closed.',ephemeral:true});}
   if(!svc.setStatus(t.ticket_id,i.guildId,'open',i.user.id)){
    await i.channel.permissionOverwrites.edit(t.opener_id,{SendMessages:false}).catch(()=>{});
    return i.reply({content:'Could not update ticket status. Ticket remains closed.',ephemeral:true});
   }
   return i.reply({content:'Ticket #'+t.ticket_id+' reopened.'});
  }
  const user=i.options.getUser('member',true);if(!staff)return i.reply({content:'Only support staff can change ticket access.',ephemeral:true});if(user.bot)return i.reply({content:'Bot accounts cannot be added as participants.',ephemeral:true});
  if(sub==='add'){
   try{await i.channel.permissionOverwrites.edit(user.id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});}
   catch{return i.reply({content:'Could not grant channel access. Check DEMON permissions; no participant record was saved.',ephemeral:true});}
   try{svc.addMember(t.ticket_id,i.guildId,user.id,i.user.id);}
   catch{await i.channel.permissionOverwrites.delete(user.id).catch(()=>{});return i.reply({content:'Could not save the participant record. Channel access rollback was attempted; please verify permissions.',ephemeral:true});}
   return i.reply({content:'Added <@'+user.id+'> to ticket #'+t.ticket_id+'.'});
  }
  if(user.id===t.opener_id)return i.reply({content:'The ticket opener cannot be removed.',ephemeral:true});
  try{await i.channel.permissionOverwrites.delete(user.id);}
  catch{return i.reply({content:'Could not remove channel access. Check DEMON permissions; participant record was kept.',ephemeral:true});}
  try{svc.removeMember(t.ticket_id,i.guildId,user.id);}
  catch{return i.reply({content:'Channel access was removed, but the participant record could not be updated. Please retry or review ticket data.',ephemeral:true});}
  return i.reply({content:'Removed <@'+user.id+'> from ticket #'+t.ticket_id+'.'});
 }
};
