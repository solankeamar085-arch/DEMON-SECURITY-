import { SlashCommandBuilder, PermissionsBitField, ChannelType, AttachmentBuilder } from 'discord.js';
import { createTicketService, buildTicketPanel, buildTicketTranscript } from '../../services/tickets.js';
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
 .addSubcommand(s=>s.setName('remove').setDescription('Remove a member from this ticket.').addUserOption(o=>o.setName('member').setDescription('Member to remove').setRequired(true))),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const svc=createTicketService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup'){
   if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Channels permission.',ephemeral:true});
   const panel=i.options.getChannel('panel_channel',true),cat=i.options.getChannel('category'),role=i.options.getRole('support_role'),archive=i.options.getChannel('transcript_channel'),bot=await i.guild.members.fetchMe();
   if(!bot.permissions.has(manage))return i.reply({content:'DEMON needs Manage Channels permission.',ephemeral:true});
   if(role&&role.managed)return i.reply({content:'Choose a normal server role for support.',ephemeral:true});
   svc.configure({guildId:i.guildId,panelChannelId:panel.id,categoryId:cat?.id,supportRoleId:role?.id,transcriptChannelId:archive?.id,actorId:i.user.id});
   await panel.send(buildTicketPanel(svc.getSettings(i.guildId),i.guild.name));
   return i.reply({content:'Ticket panel published in '+panel+'. Use /ticket status to verify.',ephemeral:true});
  }
  if(sub==='status'){
   const s=svc.getSettings(i.guildId);
   return i.reply({content:s?'Ticket setup\nPanel: <#'+s.panel_channel_id+'>\nSupport role: '+(s.support_role_id?'<@&'+s.support_role_id+'>':'Not set')+'\nCategory: '+(s.category_id?'<#'+s.category_id+'>':'Default')+'\nTranscript archive: '+(s.transcript_channel_id?'<#'+s.transcript_channel_id+'>':'Not set'):'Tickets are not configured. Run /ticket setup.',ephemeral:true});
  }
  if(sub==='list'){
   if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Channels permission.',ephemeral:true});
   const rows=svc.list(i.guildId,15);
   return i.reply({content:rows.length?rows.map(t=>'#'+t.ticket_id+' • '+t.status+' • <#'+t.channel_id+'> • opener <@'+t.opener_id+'>'+(t.claimed_by?' • claimed <@'+t.claimed_by+'>':'')).join('\n'):'No tickets found.',ephemeral:true});
  }
  const t=svc.getByChannel(i.channelId,i.guildId);
  if(!t)return i.reply({content:'This channel is not a registered DEMON ticket.',ephemeral:true});
  const s=svc.getSettings(i.guildId),staff=i.memberPermissions.has(manage)||(s?.support_role_id&&i.member.roles.cache.has(s.support_role_id));
  if(sub==='claim'){if(!staff)return i.reply({content:'Only support staff can claim tickets.',ephemeral:true});if(t.status!=='open')return i.reply({content:'Ticket is closed.',ephemeral:true});svc.claim(t.ticket_id,i.guildId,i.user.id);await i.reply({content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});return;}
  if(sub==='close'){
   if(t.opener_id!==i.user.id&&!staff)return i.reply({content:'Only opener or support staff can close this ticket.',ephemeral:true});
   if(t.status==='closed')return i.reply({content:'Ticket is already closed.',ephemeral:true});
   const transcript=await buildTicketTranscript(i.channel);
   if(s?.transcript_channel_id){const archive=await i.guild.channels.fetch(s.transcript_channel_id).catch(()=>null);if(archive?.isTextBased())await archive.send({content:'Transcript for ticket #'+t.ticket_id,files:[new AttachmentBuilder(Buffer.from(transcript,'utf8'),{name:'ticket-'+t.ticket_id+'.txt'})]}).catch(()=>{});}
   svc.setStatus(t.ticket_id,i.guildId,'closed',i.user.id);await i.channel.permissionOverwrites.edit(t.opener_id,{SendMessages:false}).catch(()=>{});
   await i.reply({content:'Ticket #'+t.ticket_id+' closed. Transcript archive: '+(s?.transcript_channel_id?'<#'+s.transcript_channel_id+'>':'not configured')+'.'});
   void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' closed by <@'+i.user.id+'>.'});return;
  }
  if(sub==='reopen'){if(!staff)return i.reply({content:'Only support staff can reopen tickets.',ephemeral:true});if(t.status==='open')return i.reply({content:'Ticket is already open.',ephemeral:true});svc.setStatus(t.ticket_id,i.guildId,'open',i.user.id);await i.channel.permissionOverwrites.edit(t.opener_id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});return i.reply({content:'Ticket #'+t.ticket_id+' reopened.'});}
  const user=i.options.getUser('member',true);if(!staff)return i.reply({content:'Only support staff can change ticket access.',ephemeral:true});if(user.bot)return i.reply({content:'Bot accounts cannot be added as participants.',ephemeral:true});
  if(sub==='add'){svc.addMember(t.ticket_id,i.guildId,user.id,i.user.id);await i.channel.permissionOverwrites.edit(user.id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});return i.reply({content:'Added <@'+user.id+'> to ticket #'+t.ticket_id+'.'});}
  if(user.id===t.opener_id)return i.reply({content:'The ticket opener cannot be removed.',ephemeral:true});
  svc.removeMember(t.ticket_id,i.guildId,user.id);await i.channel.permissionOverwrites.delete(user.id).catch(()=>{});return i.reply({content:'Removed <@'+user.id+'> from ticket #'+t.ticket_id+'.'});
 }
};
