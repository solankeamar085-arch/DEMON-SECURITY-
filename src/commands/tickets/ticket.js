import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createTicketService, archiveTicketTranscript, isTicketStaff, hasTicketBotPermissions, clearTicketParticipantAccess, captureTicketAccessOverwrite, restoreTicketAccessOverwrite, restoreTicketAccessSnapshots, reconcileTicketRecords } from '../../services/tickets.js';
import { buildTicketSetupPanel } from '../../services/ticketSetupPanel.js';
import { sendGuildLog } from '../../services/logChannels.js';
const manage=PermissionsBitField.Flags.ManageChannels;
export default {
 category:'tickets',
 data:new SlashCommandBuilder().setName('ticket').setDescription('Configure and manage private support tickets.')
 .addSubcommand(s=>s.setName('setup').setDescription('Open the Ticket Control Center.'))
 .addSubcommand(s=>s.setName('status').setDescription('Show ticket configuration.'))
 .addSubcommand(s=>s.setName('reconcile').setDescription('Check ticket channels and repair confirmed missing-channel records.'))
 .addSubcommand(s=>s.setName('list').setDescription('List tickets with pagination.').addIntegerOption(o=>o.setName('page').setDescription('Page number (10 tickets per page)').setMinValue(1).setMaxValue(100000).setRequired(false)))
 .addSubcommand(s=>s.setName('claim').setDescription('Claim this ticket.'))
 .addSubcommand(s=>s.setName('close').setDescription('Close this ticket.'))
 .addSubcommand(s=>s.setName('reopen').setDescription('Reopen this ticket.'))
 .addSubcommand(s=>s.setName('add').setDescription('Add a member to this ticket.').addUserOption(o=>o.setName('member').setDescription('Member to add').setRequired(true)))
 .addSubcommand(s=>s.setName('remove').setDescription('Remove a member from this ticket.').addUserOption(o=>o.setName('member').setDescription('Member to remove').setRequired(true)))
 .addSubcommand(s=>s.setName('assign').setDescription('Assign this ticket to a support member.').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)))
 .addSubcommand(s=>s.setName('unassign').setDescription('Remove the current staff assignment from this ticket.'))
 .addSubcommand(s=>s.setName('priority').setDescription('Set ticket priority.').addStringOption(o=>o.setName('level').setDescription('Priority level').setRequired(true).addChoices({name:'Low',value:'low'},{name:'Normal',value:'normal'},{name:'High',value:'high'},{name:'Urgent',value:'urgent'})))
 .addSubcommand(s=>s.setName('category').setDescription('Set the ticket category label.').addStringOption(o=>o.setName('name').setDescription('Category key (general, billing, report, technical)').setRequired(true).addChoices({name:'General',value:'general'},{name:'Billing',value:'billing'},{name:'Report',value:'report'},{name:'Technical',value:'technical'})))
 .addSubcommand(s=>s.setName('transcript').setDescription('Export this ticket transcript to the archive channel.')) ,
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const svc=createTicketService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup'){
   if(!i.memberPermissions?.has(manage))return i.reply({content:'You need Manage Channels permission.',ephemeral:true});
   return i.reply(buildTicketSetupPanel(i,client));
  }
  if(sub==='reconcile'){
   if(!i.memberPermissions?.has(manage))return i.reply({content:'You need Manage Channels permission to reconcile ticket records.',ephemeral:true});
   await i.deferReply({ephemeral:true});
   const result=await reconcileTicketRecords(i.guild,client);
   return i.editReply({content:'Ticket reconciliation complete.\nOpen records checked: '+result.checked+'\nConfirmed deleted-channel records closed: '+result.closedMissing+'\nChannels needing another check: '+result.unavailable+'\nPending transitions needing manual permission review: '+result.pendingTransitions+'\nDuplicate open tickets detected: '+result.duplicates+'\nOrphan ticket channels detected: '+result.orphanCandidates.length+(result.orphanCandidates.length?'\nCandidates: '+result.orphanCandidates.slice(0,10).map(item=>'<#'+item.channelId+'> (opener '+item.openerId+')').join(', '):'')+'\nOrphan channel scan: '+(result.orphanScanUnavailable?'incomplete (retry later)':'complete')+'\nNo orphan channel was deleted; no pending transition was automatically unlocked.'});
  }
  if(sub==='status'){
   const s=svc.getSettings(i.guildId);
   if(!i.memberPermissions?.has(manage)&&!isTicketStaff(i,s?.support_role_id))return i.reply({content:'Only server managers, configured support staff or server administrators can view ticket system status.',ephemeral:true});
   const pending=svc.listTransitioning(i.guildId);
   const details=s?'Ticket setup\nPanel: <#'+s.panel_channel_id+'>\nSupport role: '+(s.support_role_id?'<@&'+s.support_role_id+'>':'Not set')+'\nCategory: '+(s.category_id?'<#'+s.category_id+'>':'Default')+'\nTranscript archive: '+(s.transcript_channel_id?'<#'+s.transcript_channel_id+'>':'Not set')+'\nMaximum open tickets per member: '+(s.max_open_tickets??1)+'\nTickets needing manual permission review: '+pending.length+(pending.length?'\n'+pending.map(t=>'#'+t.ticket_id+' • <#'+t.channel_id+'> • database state: '+t.status).join('\n'):''):'Tickets are not configured. Run /ticket setup.';
   return i.reply({content:details,ephemeral:true});
  }
  if(sub==='list'){
   const settings=svc.getSettings(i.guildId);
   if(!isTicketStaff(i,settings?.support_role_id))return i.reply({content:'Only configured support staff or server administrators can list tickets.',ephemeral:true});
   const total=svc.count(i.guildId),pageCount=Math.max(1,Math.ceil(total/10));
   const requestedPage=i.options.getInteger('page')??1,page=Math.min(requestedPage,pageCount);
   const rows=svc.list(i.guildId,10,(page-1)*10);
   const lines=rows.map(t=>'#'+t.ticket_id+' • '+t.status+' • '+(t.priority||'normal').toUpperCase()+' • '+(t.category_key||'general')+' • <#'+t.channel_id+'> • opener <@'+t.opener_id+'>'+(t.assigned_to?' • assigned <@'+t.assigned_to+'>':'')+(t.claimed_by?' • claimed <@'+t.claimed_by+'>':''));
   return i.reply({content:'**Tickets • Page '+page+'/'+pageCount+' • '+total+' total**\n'+(lines.length?lines.join('\n'):'No tickets found.'),ephemeral:true});
  }
  const t=svc.getByChannel(i.channelId,i.guildId);
  if(!t)return i.reply({content:'This channel is not a registered DEMON ticket.',ephemeral:true});
  const s=svc.getSettings(i.guildId),staff=isTicketStaff(i,s?.support_role_id);
  if(sub==='claim'){if(!staff)return i.reply({content:'Only support staff can claim tickets.',ephemeral:true});if(t.status!=='open')return i.reply({content:'Ticket is closed.',ephemeral:true});if(!svc.claim(t.ticket_id,i.guildId,i.user.id))return i.reply({content:'Ticket could not be claimed. It may have just been closed.',ephemeral:true});await i.reply({content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});return;}
  if(sub==='assign'){
   if(!staff)return i.reply({content:'Only support staff can assign tickets.',ephemeral:true});
   const selectedUser=i.options.getUser('member',true);
   await i.deferReply({ephemeral:true});
   const member=await i.guild.members.fetch(selectedUser.id).catch(()=>null);
   if(!member)return i.editReply({content:'Choose a member who is currently in this server.'});
   if(member.user.bot)return i.editReply({content:'Tickets can only be assigned to human staff members.'});
   if(!member.permissions.has(PermissionsBitField.Flags.Administrator)&&!(s?.support_role_id&&member.roles.cache.has(s.support_role_id)))return i.editReply({content:'Choose a member of the configured support team or a server administrator.'});
   if(!svc.assign(t.ticket_id,i.guildId,member.id,i.user.id))return i.editReply({content:'Could not assign this ticket. It may already be closed.'});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' assigned to <@'+member.id+'> by <@'+i.user.id+'>.'});
   return i.editReply({content:'Ticket #'+t.ticket_id+' assigned to <@'+member.id+'>.'});
  }
  if(sub==='unassign'){
   if(!staff)return i.reply({content:'Only support staff can unassign tickets.',ephemeral:true});
   if(t.status!=='open')return i.reply({content:'Only open tickets can be unassigned.',ephemeral:true});
   if(!svc.unassign(t.ticket_id,i.guildId,i.user.id))return i.reply({content:'This ticket has no active assignment, or its state changed. Refresh the ticket and try again.',ephemeral:true});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' unassigned by <@'+i.user.id+'>.'});
   return i.reply({content:'Ticket #'+t.ticket_id+' is now unassigned.'});
  }
  if(sub==='priority'){
   if(!staff)return i.reply({content:'Only support staff can change priority.',ephemeral:true});
   const level=i.options.getString('level',true);
   if(!svc.setPriority(t.ticket_id,i.guildId,level,i.user.id))return i.reply({content:'Could not update this ticket priority. The ticket may no longer exist; refresh and try again.',ephemeral:true});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' priority set to '+level+' by <@'+i.user.id+'>.'});
   return i.reply({content:'Ticket priority updated to **'+level.toUpperCase()+'**.'});
  }
  if(sub==='category'){
   if(!staff)return i.reply({content:'Only support staff can change category.',ephemeral:true});
   const name=i.options.getString('name',true);
   if(!svc.setCategory(t.ticket_id,i.guildId,name,i.user.id))return i.reply({content:'Could not update this ticket category. The ticket may no longer exist; refresh and try again.',ephemeral:true});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' category set to '+name+' by <@'+i.user.id+'>.'});
   return i.reply({content:'Ticket category set to **'+name+'**.'});
  }
  if(sub==='transcript'){
   if(!staff&&t.opener_id!==i.user.id)return i.reply({content:'Only the opener or support staff can export this transcript.',ephemeral:true});
   await i.deferReply({ephemeral:true});
   const result=await archiveTicketTranscript(i.guild,s,t,i.channel,i.user.id);
   if(!result.ok)return i.editReply({content:result.reason});
   return i.editReply({content:'Transcript exported to <#'+result.channelId+'>.'});
  }
  if(sub==='close'){
   if(t.opener_id!==i.user.id&&!staff)return i.reply({content:'Only opener or support staff can close this ticket.',ephemeral:true});
   if(t.status==='closed')return i.reply({content:'Ticket is already closed.',ephemeral:true});
   await i.deferReply({ephemeral:true});
   const bot=await i.guild.members.fetchMe().catch(()=>null);
   if(!hasTicketBotPermissions(bot))return i.editReply({content:'DEMON needs server-level Manage Channels and Manage Roles permissions to safely close this ticket.',ephemeral:true});
   if(!svc.beginTransition(t.ticket_id,i.guildId,'open'))return i.editReply({content:'This ticket is already being closed or has changed state. Please refresh and try again.'});
   const affected=[...new Set([t.opener_id,...svc.listMembers(t.ticket_id,i.guildId)])],snapshots=new Map();
   for(const userId of affected){snapshots.set(userId,captureTicketAccessOverwrite(i.channel,userId));const ok=await i.channel.permissionOverwrites.edit(userId,{SendMessages:false}).then(()=>true).catch(()=>false);if(!ok){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)svc.abortTransition(t.ticket_id,i.guildId,'open');return i.editReply({content:'Ticket could not be closed because DEMON could not lock opener/participant access. Previous permissions were restored where possible; the ticket remains open.',ephemeral:true});}}
   const archived=await archiveTicketTranscript(i.guild,s,t,i.channel,i.user.id);
   let closed=false;try{closed=svc.finishTransition(t.ticket_id,i.guildId,'closed',i.user.id,'open');}catch{}
   if(!closed){const latest=svc.getById(t.ticket_id,i.guildId);if(latest?.status!=='closed'){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)svc.abortTransition(t.ticket_id,i.guildId,'open');}return i.editReply({content:latest?.status==='closed'?'This ticket was already closed by another action.':'Ticket status could not be updated; previous permissions were restored where possible and the ticket remains open.',ephemeral:true});}
   await i.editReply({content:'Ticket #'+t.ticket_id+' closed.'+(archived.ok?' Transcript saved in <#'+archived.channelId+'>.':' Transcript not saved: '+archived.reason)+' Staff can reopen it with /ticket reopen.'});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' closed by <@'+i.user.id+'>.'});return;
  }
  if(sub==='reopen'){
   if(!staff)return i.reply({content:'Only support staff can reopen tickets.',ephemeral:true});
   if(t.status==='open')return i.reply({content:'Ticket is already open.',ephemeral:true});
   await i.deferReply({ephemeral:true});
   const bot=await i.guild.members.fetchMe().catch(()=>null);
   if(!hasTicketBotPermissions(bot))return i.editReply({content:'DEMON needs server-level Manage Channels and Manage Roles permissions to safely reopen this ticket.',ephemeral:true});
   if(!svc.beginTransition(t.ticket_id,i.guildId,'closed'))return i.editReply({content:'This ticket is already being reopened or has changed state. Please refresh and try again.',ephemeral:true});
   const affected=[...new Set([t.opener_id,...svc.listMembers(t.ticket_id,i.guildId)])],snapshots=new Map();
   for(const userId of affected){snapshots.set(userId,captureTicketAccessOverwrite(i.channel,userId));const ok=await i.channel.permissionOverwrites.edit(userId,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true}).then(()=>true).catch(()=>false);if(!ok){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)svc.abortTransition(t.ticket_id,i.guildId,'closed');return i.editReply({content:'Could not restore opener/participant access. Previous permissions were restored where possible; ticket remains closed.',ephemeral:true});}}
   let reopened=false;try{reopened=svc.finishTransition(t.ticket_id,i.guildId,'open',i.user.id,'closed');}catch{}
   if(!reopened){const latest=svc.getById(t.ticket_id,i.guildId);if(latest?.status!=='open'){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)svc.abortTransition(t.ticket_id,i.guildId,'closed');}return i.editReply({content:latest?.status==='open'?'This ticket was already reopened by another action.':'Could not update ticket status. Previous permissions were restored where possible; ticket remains closed.',ephemeral:true});}
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' reopened by <@'+i.user.id+'>.'});
   return i.editReply({content:'Ticket #'+t.ticket_id+' reopened.'});
  }
  const user=i.options.getUser('member',true);if(!staff)return i.reply({content:'Only support staff can change ticket access.',ephemeral:true});if(user.bot)return i.reply({content:'Bot accounts cannot be added as participants.',ephemeral:true});if(t.status!=='open')return i.reply({content:'Ticket access can only be changed while the ticket is open.',ephemeral:true});await i.deferReply({ephemeral:true});
  if(sub==='add'){
   const guildMember=await i.guild.members.fetch(user.id).catch(()=>null);
   if(!guildMember)return i.editReply({content:'Choose a member who is currently in this server.'});
   if(svc.hasMember(t.ticket_id,i.guildId,user.id))return i.editReply({content:'This member is already a ticket participant.'});
   if(i.channel.permissionOverwrites.cache.has(user.id))return i.editReply({content:'This member already has a custom channel permission overwrite. Review it manually before adding them as a participant; DEMON will not overwrite existing custom permissions.'});
   try{await i.channel.permissionOverwrites.edit(user.id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});}
   catch{return i.editReply({content:'Could not grant channel access. Check DEMON permissions; no participant record was saved.'});}
   try{if(!svc.addMember(t.ticket_id,i.guildId,user.id,i.user.id))throw new Error('Participant already exists');}
   catch{await clearTicketParticipantAccess(i.channel,user.id);return i.editReply({content:'Could not save the participant record. Ticket access permissions were rolled back where possible; please verify permissions.'});}
   return i.editReply({content:'Added <@'+user.id+'> to ticket #'+t.ticket_id+'.'});
  }
  if(user.id===t.opener_id)return i.editReply({content:'The ticket opener cannot be removed.'});
  if(!svc.hasMember(t.ticket_id,i.guildId,user.id))return i.editReply({content:'This member is not a registered ticket participant. DEMON will not delete unrelated channel permissions.'});
  if(!await clearTicketParticipantAccess(i.channel,user.id))return i.editReply({content:'Could not remove ticket access. Check DEMON permissions; participant record was kept.'});
  try{if(!svc.removeMember(t.ticket_id,i.guildId,user.id))return i.editReply({content:'Channel access was removed, but the participant record was not found. Please review ticket data.'});}
  catch{return i.editReply({content:'Channel access was removed, but the participant record could not be updated. Please retry or review ticket data.'});}
  return i.editReply({content:'Removed <@'+user.id+'> from ticket #'+t.ticket_id+'.'});
 }
};
