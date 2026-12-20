import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { sendGuildLog } from './logChannels.js';

export function hasTicketBotPermissions(member) {
 return Boolean(member?.permissions?.has?.([PermissionsBitField.Flags.ManageChannels,PermissionsBitField.Flags.ManageRoles]));
}

export function hasTicketSupportRole(interaction, roleId) {
  if (!roleId) return false;
  const roles = interaction?.member?.roles;
  if (roles?.cache?.has) return roles.cache.has(roleId);
  return Array.isArray(roles) && roles.includes(roleId);
}

export function isTicketStaff(interaction, supportRoleId) {
  return Boolean(interaction?.memberPermissions?.has?.(PermissionsBitField.Flags.Administrator)) ||
    hasTicketSupportRole(interaction, supportRoleId);
}

export function isPrivateTranscriptArchive(channel, guildId, everyoneRoleId, allowedRoleIds = [], allowedMemberIds = []) {
  const overwrites = channel?.permissionOverwrites?.cache;
  const everyone = overwrites?.get(everyoneRoleId);
  if (channel?.guild?.id !== guildId || !everyone?.deny?.has(PermissionsBitField.Flags.ViewChannel)) return false;
  for (const [id, overwrite] of overwrites) {
    if (!overwrite.allow?.has(PermissionsBitField.Flags.ViewChannel)) continue;
    if (overwrite.type === 0 && !allowedRoleIds.includes(id)) return false;
    if (overwrite.type === 1 && !allowedMemberIds.includes(id)) return false;
    if (overwrite.type !== 0 && overwrite.type !== 1) return false;
  }
  return true;
}

export function buildTicketChannelOverwrites(guild, opener, bot, supportRole = null) {
 const overwrites=[
  {id:guild.roles.everyone.id,deny:[PermissionsBitField.Flags.ViewChannel]},
  {id:opener.id,allow:[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.ReadMessageHistory,PermissionsBitField.Flags.AttachFiles]},
  {id:bot.id,allow:[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks,PermissionsBitField.Flags.ReadMessageHistory,PermissionsBitField.Flags.ManageChannels,PermissionsBitField.Flags.AttachFiles]}
 ];
 if(supportRole) overwrites.push({id:supportRole.id,allow:[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.ReadMessageHistory]});
 return overwrites;
}

const TICKET_ACCESS_FLAGS = ['ViewChannel','SendMessages','ReadMessageHistory'];
export function captureTicketAccessOverwrite(channel,userId) {
 const overwrite=channel?.permissionOverwrites?.cache?.get(userId);
 return Object.fromEntries(TICKET_ACCESS_FLAGS.map(flag=>[flag,overwrite?.allow?.has(PermissionsBitField.Flags[flag])?true:overwrite?.deny?.has(PermissionsBitField.Flags[flag])?false:null]));
}
export async function restoreTicketAccessOverwrite(channel,userId,snapshot) {
 try {
  await channel.permissionOverwrites.edit(userId,Object.fromEntries(TICKET_ACCESS_FLAGS.map(flag=>[flag,snapshot?.[flag]??null])));
  return true;
 } catch { return false; }
}


export async function restoreTicketAccessSnapshots(channel,snapshots) {
 let restored=true;
 for(const [userId,snapshot] of snapshots) {
  if(!await restoreTicketAccessOverwrite(channel,userId,snapshot)) restored=false;
 }
 return restored;
}

export async function clearTicketParticipantAccess(channel, userId) {
  try {
    await channel.permissionOverwrites.edit(userId, {
      ViewChannel: null,
      SendMessages: null,
      ReadMessageHistory: null
    });
    return true;
  } catch {
    return false;
  }
}

export function createTicketService(db) {
 function configure(v) { const max=getSettings(v.guildId)?.max_open_tickets ?? 1; db.prepare("INSERT INTO ticket_settings (guild_id,category_id,panel_channel_id,support_role_id,transcript_channel_id,max_open_tickets,updated_by) VALUES (?,?,?,?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET category_id=excluded.category_id,panel_channel_id=excluded.panel_channel_id,support_role_id=excluded.support_role_id,transcript_channel_id=excluded.transcript_channel_id,max_open_tickets=excluded.max_open_tickets,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(v.guildId,v.categoryId||null,v.panelChannelId,v.supportRoleId||null,v.transcriptChannelId||null,v.maxOpenTickets ?? max,v.actorId); }
 function setMaxOpenTickets(guildId,value,actorId) { if(!Number.isInteger(value)||value<1||value>5) throw new RangeError('Maximum open tickets must be between 1 and 5.'); return db.prepare('UPDATE ticket_settings SET max_open_tickets=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(value,actorId,guildId).changes>0; }
 function beginPanelPublish(guildId) { return db.prepare('UPDATE ticket_settings SET panel_publishing=1 WHERE guild_id=? AND panel_publishing=0').run(guildId).changes>0; }
 function abortPanelPublish(guildId) { return db.prepare('UPDATE ticket_settings SET panel_publishing=0 WHERE guild_id=?').run(guildId).changes>0; }
 function setPanelMessage(guildId,messageId,actorId) { return db.prepare('UPDATE ticket_settings SET panel_message_id=?,panel_publishing=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(messageId,actorId,guildId).changes>0; }
 function countOpenForUser(guildId,userId) { return db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE guild_id=? AND opener_id=? AND status='open'").get(guildId,userId).count; }
 function getSettings(g) { return db.prepare('SELECT * FROM ticket_settings WHERE guild_id=?').get(g)||null; }
 function create(v) { const r=db.prepare("INSERT INTO tickets (guild_id,channel_id,opener_id,status) VALUES (?,?,?,'open')").run(v.guildId,v.channelId,v.openerId); return getById(Number(r.lastInsertRowid),v.guildId); }
 function createIfBelowLimit(v,maxOpen) { if(!Number.isInteger(maxOpen)||maxOpen<1||maxOpen>5) throw new RangeError('Maximum open tickets must be between 1 and 5.'); const reserve=db.transaction(()=>{ const count=db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE guild_id=? AND opener_id=? AND status='open'").get(v.guildId,v.openerId).count; if(count>=maxOpen)return null; const r=db.prepare("INSERT INTO tickets (guild_id,channel_id,opener_id,status) VALUES (?,?,?,'open')").run(v.guildId,v.channelId,v.openerId); return getById(Number(r.lastInsertRowid),v.guildId); }); return reserve(); }
 function getById(id,g) { return db.prepare('SELECT * FROM tickets WHERE ticket_id=? AND guild_id=?').get(id,g)||null; }
 function getByChannel(c,g) { return db.prepare('SELECT * FROM tickets WHERE channel_id=? AND guild_id=?').get(c,g)||null; }
 function setPriority(id,g,priority,actor) { if(!['low','normal','high','urgent'].includes(priority)) throw new TypeError('Invalid ticket priority.'); return db.prepare('UPDATE tickets SET priority=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND transitioning=0').run(priority,actor,id,g).changes>0; }
 function assign(id,g,user,actor) { return db.prepare("UPDATE tickets SET assigned_to=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0").run(user,actor,id,g).changes>0; }
 function setCategory(id,g,category,actor) { if(!/^[a-z0-9_-]{1,32}$/.test(category)) throw new TypeError('Invalid ticket category.'); return db.prepare('UPDATE tickets SET category_key=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND transitioning=0').run(category,actor,id,g).changes>0; }
 function setStatus(id,g,status,actor,expectedStatus) { if(!['open','closed'].includes(status)) throw new TypeError('Invalid ticket status.'); const sql=expectedStatus===undefined?'UPDATE tickets SET status=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND transitioning=0':'UPDATE tickets SET status=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status=? AND transitioning=0'; const args=expectedStatus===undefined?[status,actor,id,g]:[status,actor,id,g,expectedStatus]; return db.prepare(sql).run(...args).changes>0; }
 function beginTransition(id,g,expectedStatus) { if(!['open','closed'].includes(expectedStatus)) throw new TypeError('Invalid ticket transition state.'); return db.prepare('UPDATE tickets SET transitioning=1 WHERE ticket_id=? AND guild_id=? AND status=? AND transitioning=0').run(id,g,expectedStatus).changes>0; }
 function finishTransition(id,g,status,actor,expectedStatus) { if(!['open','closed'].includes(status)||!['open','closed'].includes(expectedStatus)) throw new TypeError('Invalid ticket transition state.'); return db.prepare('UPDATE tickets SET status=?,transitioning=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status=? AND transitioning=1').run(status,actor,id,g,expectedStatus).changes>0; }
 function abortTransition(id,g,expectedStatus) { return db.prepare('UPDATE tickets SET transitioning=0 WHERE ticket_id=? AND guild_id=? AND status=? AND transitioning=1').run(id,g,expectedStatus).changes>0; }
 function claim(id,g,actor) { return db.prepare("UPDATE tickets SET claimed_by=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0 AND claimed_by IS NULL").run(actor,actor,id,g).changes>0; }
 function unassign(id,g,actor) { return db.prepare("UPDATE tickets SET assigned_to=NULL,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0 AND assigned_to IS NOT NULL").run(actor,id,g).changes>0; }
 function addMember(id,g,user,actor) { return db.prepare("INSERT OR IGNORE INTO ticket_members (ticket_id,guild_id,user_id,added_by) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0)").run(id,g,user,actor,id,g).changes>0; }
 function hasMember(id,g,user) { return Boolean(db.prepare('SELECT 1 FROM ticket_members WHERE ticket_id=? AND guild_id=? AND user_id=?').get(id,g,user)); }
 function listMembers(id,g) { return db.prepare('SELECT user_id FROM ticket_members WHERE ticket_id=? AND guild_id=?').all(id,g).map(row=>row.user_id); }
 function listMemberTickets(g,user) { return db.prepare('SELECT t.ticket_id,t.channel_id FROM tickets t JOIN ticket_members m ON m.ticket_id=t.ticket_id AND m.guild_id=t.guild_id WHERE t.guild_id=? AND m.user_id=?').all(g,user); }
 function removeMemberAfterDeparture(id,g,user) { return db.prepare('DELETE FROM ticket_members WHERE ticket_id=? AND guild_id=? AND user_id=?').run(id,g,user).changes>0; }
 function clearDepartedStaff(g,user) { return db.prepare("UPDATE tickets SET assigned_to=CASE WHEN assigned_to=? THEN NULL ELSE assigned_to END,claimed_by=CASE WHEN claimed_by=? THEN NULL ELSE claimed_by END,updated_by='system',updated_at=CURRENT_TIMESTAMP WHERE guild_id=? AND status='open' AND (assigned_to=? OR claimed_by=?)").run(user,user,g,user,user).changes; }
 function removeMember(id,g,user) { return db.prepare("DELETE FROM ticket_members WHERE ticket_id=? AND guild_id=? AND user_id=? AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0)").run(id,g,user,id,g).changes>0; }
 function list(g,limit=20,offset=0) { return db.prepare('SELECT * FROM tickets WHERE guild_id=? ORDER BY ticket_id DESC LIMIT ? OFFSET ?').all(g,limit,offset); }
 function count(g) { return db.prepare('SELECT COUNT(*) AS count FROM tickets WHERE guild_id=?').get(g).count; }
 function listAll(g) { return db.prepare('SELECT * FROM tickets WHERE guild_id=? ORDER BY ticket_id DESC').all(g); }
 function listTransitioning(g) { return db.prepare('SELECT ticket_id,channel_id,opener_id,status FROM tickets WHERE guild_id=? AND transitioning=1 ORDER BY ticket_id').all(g); }
 function closeMissingChannel(id,g,actor='system-reconcile') {
  return db.transaction(()=>{
   const changed=db.prepare("UPDATE tickets SET status='closed',updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND guild_id=? AND status='open' AND transitioning=0").run(actor,id,g).changes;
   if(changed) db.prepare('DELETE FROM ticket_members WHERE ticket_id=? AND guild_id=?').run(id,g);
   return changed>0;
  })();
 }
 return {configure,getSettings,setMaxOpenTickets,setPanelMessage,beginPanelPublish,abortPanelPublish,countOpenForUser,create,createIfBelowLimit,getById,getByChannel,setStatus,beginTransition,finishTransition,abortTransition,claim,unassign,assign,setPriority,setCategory,addMember,hasMember,listMembers,listMemberTickets,removeMember,removeMemberAfterDeparture,clearDepartedStaff,closeMissingChannel,list,count,listAll,listTransitioning};
}
export async function handleTicketMemberDeparture(member, client) {
 const guildId=member?.guild?.id,userId=member?.id;
 if(!guildId||!userId||!client?.database)return {participantsRemoved:0,ownershipCleared:0,permissionFailures:0};
 const service=createTicketService(client.database);
 const participantTickets=service.listMemberTickets(guildId,userId);
 let permissionFailures=0,participantsRemoved=0;
 for(const ticket of participantTickets){
  let channel=null,channelMissing=false;
  try { channel=await member.guild.channels.fetch(ticket.channel_id); }
  catch(error) {
   if(error?.code===10003) channelMissing=true;
   else { permissionFailures++; continue; }
  }
  if(channel) {
   if(channel.guild?.id!==guildId) { permissionFailures++; continue; }
   const cleared=await clearTicketParticipantAccess(channel,userId);
   if(!cleared) { permissionFailures++; continue; }
  }
  if((channelMissing||channel)&&service.removeMemberAfterDeparture(ticket.ticket_id,guildId,userId))participantsRemoved++;
 }
 const ownershipCleared=service.clearDepartedStaff(guildId,userId);
 if(permissionFailures)client.logger?.warn?.('Ticket departure cleanup needs permission review',{guildId,userId,permissionFailures});
 return {participantsRemoved,ownershipCleared,permissionFailures};
}

export async function cleanupTicketChannel(channel,reason) {
 try { await channel.delete(reason); return true; } catch { return false; }
}

export async function rollbackTicketCreation(service, ticket, guildId, channel, reason) {
 let recordClosed = false;
 try { recordClosed = service.setStatus(ticket.ticket_id, guildId, 'closed', 'system', 'open'); } catch {}
 const channelRemoved = await cleanupTicketChannel(channel, reason);
 return { recordClosed, channelRemoved };
}

export function isCurrentTicketPanelInteraction(interaction, settings) {
 return Boolean(settings?.panel_channel_id && settings?.panel_message_id &&
  interaction?.channelId === settings.panel_channel_id &&
  interaction?.message?.id === settings.panel_message_id);
}

export function buildTicketPanel(settings,guildName) {
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Support Center').setDescription('Need help? Press Create Ticket below. A private support channel will be created.').setFooter({text:guildName});
 const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:ticket:open').setLabel('Create Ticket').setStyle(ButtonStyle.Danger).setEmoji('🎫'));
 return {embeds:[embed],components:[row]};
}
async function createTicketChannel(i,client,settings) {
 const service=createTicketService(client.database);
 if(!i.deferred&&!i.replied) await i.deferReply({ephemeral:true});
 const reply=payload=>i.editReply(payload);
 const oldTicket=client.database.prepare("SELECT * FROM tickets WHERE guild_id=? AND opener_id=? AND status='open' ORDER BY ticket_id DESC LIMIT 1").get(i.guildId,i.user.id);
 if(oldTicket) {
  let old=null;
  try { old=await i.guild.channels.fetch(oldTicket.channel_id); }
  catch(error) {
   if(error?.code!==10003) return reply({content:'DEMON could not verify your existing ticket because Discord returned an error. Please try again shortly.'});
  }
  if(old) return reply({content:'You already have an open ticket: '+old});
  let staleRecordClosed=false;
  try { staleRecordClosed=service.setStatus(oldTicket.ticket_id,i.guildId,'closed','system','open'); } catch {}
  if(!staleRecordClosed) return reply({content:'Your previous ticket channel is missing, but DEMON could not safely update its database record. Please ask an administrator to review /ticket status before trying again.'});
 }
 const maxOpen=settings.max_open_tickets ?? 1;
 let bot,category,supportRole;
 try {
  bot=await i.guild.members.fetchMe();
  [category,supportRole]=await Promise.all([
   settings.category_id?i.guild.channels.fetch(settings.category_id):Promise.resolve(null),
   settings.support_role_id?i.guild.roles.fetch(settings.support_role_id):Promise.resolve(null)
  ]);
 } catch {
  return reply({content:'DEMON could not load the ticket category or support settings from Discord. Please try again.'});
 }
 if(!hasTicketBotPermissions(bot)) return reply({content:'DEMON needs both Manage Channels and Manage Roles server permissions to create and manage private tickets. Please update its role permissions.'});
 if(settings.category_id&&(!category||category.guild?.id!==i.guildId||category.type!==ChannelType.GuildCategory))return reply({content:'The saved ticket category is missing or invalid. Ask an administrator to update /ticket setup.'});
 if(settings.support_role_id&&(!supportRole||supportRole.guild?.id!==i.guildId||supportRole.id===i.guildId||supportRole.managed))return reply({content:'The saved support role no longer exists or is invalid (managed roles cannot be used). Ask an administrator to update /ticket setup.'});
 let channel;
 try {
  channel=await i.guild.channels.create({
   name:'ticket-'+(i.user.username.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,16)||'member'),
   type:ChannelType.GuildText,
   parent:category?.id,
   permissionOverwrites:buildTicketChannelOverwrites(i.guild,i.user,bot,supportRole),
   topic:'DEMON ticket • opener:'+i.user.id,
   reason:'DEMON ticket opened'
  });
 } catch(error) {
  return reply({content:'DEMON could not create the ticket channel. Check server-level Manage Channels and Manage Roles permissions, plus the selected category settings, then try again.'});
 }
 let ticket;
 try {
  ticket=service.createIfBelowLimit({guildId:i.guildId,channelId:channel.id,openerId:i.user.id},maxOpen);
 } catch(error) {
  const removed=await cleanupTicketChannel(channel,'Rolling back ticket channel because its database reservation failed');
  return reply({content:'The ticket record could not be saved. '+(removed?'DEMON removed the unused channel.':'DEMON could not remove the unused private channel '+channel.toString()+'; ask an administrator to remove it.')+' Please try again.'});
 }
 if(!ticket){const removed=await cleanupTicketChannel(channel,'Ticket limit reached while this ticket was being created');return reply({content:'You have reached this server’s limit of '+maxOpen+' open ticket(s). Close an existing ticket before opening another.'+(removed?'': ' DEMON could not remove the extra private channel '+channel.toString()+'; ask an administrator to remove it.')});}
 const controls=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:ticket:claim').setLabel('Claim').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId('demon:ticket:close').setLabel('Close').setStyle(ButtonStyle.Danger));
 const intro=new EmbedBuilder().setColor(0x9f1239).setTitle('Ticket #'+ticket.ticket_id).setDescription('Hello <@'+i.user.id+'>. Describe your issue and our support team will help you.\n\nOpener: <@'+i.user.id+'>\nStatus: Open').setTimestamp();
 try {
  await channel.send({content:(supportRole?'<@&'+supportRole.id+'> ':'')+'<@'+i.user.id+'>',embeds:[intro],components:[controls],allowedMentions:{users:[i.user.id],roles:supportRole?[supportRole.id]:[]}});
 } catch(error) {
  const rollback=await rollbackTicketCreation(service,ticket,i.guildId,channel,'Ticket setup message could not be delivered; rolling back ticket creation');
  return reply({content:'The ticket channel was created, but DEMON could not post its setup message. '+(rollback.recordClosed?'The ticket record was rolled back.':'The ticket database record could not be closed; ask an administrator to review /ticket status. ')+(rollback.channelRemoved?'The unused channel was removed.':'DEMON could not remove the unused private channel '+channel.toString()+'; ask an administrator to remove it.')+' Check Send Messages and Embed Links permissions in the ticket category.'});
 }
 await reply({content:'Your ticket is ready: '+channel});
 void sendGuildLog(client,i.guildId,'tickets',{content:'🎫 Ticket #'+ticket.ticket_id+' opened by <@'+i.user.id+'> in '+channel+'.'});
}
export async function archiveTicketTranscript(guild,settings,ticket,sourceChannel,requestedBy) {
 const archiveId=settings?.transcript_channel_id;
 if(!archiveId)return {ok:false,reason:'Transcript archive is not configured.'};
 try {
  const archive=await guild.channels.fetch(archiveId).catch(()=>null);
  if(!archive||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(archive.type))return {ok:false,reason:'Transcript archive channel is unavailable.'};
  let bot;
  try { bot=await guild.members.fetchMe(); }
  catch { return {ok:false,reason:'DEMON could not verify its access to the transcript archive. The ticket can still be closed without an exported transcript.'}; }
  if(!isPrivateTranscriptArchive(archive,guild.id,guild.roles.everyone.id,settings.support_role_id?[settings.support_role_id]:[],[bot.id]))return {ok:false,reason:'Transcript archive must deny @everyone and grant View Channel only to the configured support role and DEMON. Review archive channel overwrites before exporting transcripts.'};
  const required=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.AttachFiles];
  if(!archive.permissionsFor(bot)?.has(required))return {ok:false,reason:'DEMON needs View Channel, Send Messages and Attach Files in the transcript archive.'};
  const transcript=await buildTicketTranscript(sourceChannel);
  await archive.send({content:'Transcript for ticket #'+ticket.ticket_id+' • requested by <@'+requestedBy+'>',files:[new AttachmentBuilder(Buffer.from(transcript,'utf8'),{name:'ticket-'+ticket.ticket_id+'.txt'})],allowedMentions:{parse:[]}});
  return {ok:true,channelId:archive.id};
 } catch(error) {
  return {ok:false,reason:'Transcript could not be completed or uploaded: '+(error?.message||'unknown error')};
 }
}
export async function handleTicketInteraction(i,client) {
 if(!i.isButton()||!i.customId.startsWith('demon:ticket:')) return false;
 if(!i.inGuild()){await i.reply({content:'Tickets are only available in servers.',ephemeral:true});return true;}
 const action=i.customId.split(':')[2],service=createTicketService(client.database);
 if(action==='open'){const s=service.getSettings(i.guildId);if(!s){await i.reply({content:'Tickets are not configured. Ask an administrator to run /ticket setup.',ephemeral:true});return true;}if(!isCurrentTicketPanelInteraction(i,s)){await i.reply({content:'This ticket button is not from the currently published DEMON panel. Please use the latest panel or ask an administrator to republish it.',ephemeral:true});return true;}await createTicketChannel(i,client,s);return true;}
 const t=service.getByChannel(i.channelId,i.guildId);
 if(!t){await i.reply({content:'This is not a registered DEMON ticket.',ephemeral:true});return true;}
 const s=service.getSettings(i.guildId),staff=isTicketStaff(i,s?.support_role_id);
 if(action==='claim'){if(!staff){await i.reply({content:'Only support staff can claim tickets.',ephemeral:true});return true;}if(t.status!=='open'){await i.reply({content:'This ticket is closed.',ephemeral:true});return true;}if(!service.claim(t.ticket_id,i.guildId,i.user.id)){await i.reply({content:'Could not claim this ticket. It may have just been closed or claimed.',ephemeral:true});return true;}await i.reply({content:'Ticket claimed by <@'+i.user.id+'>.'});void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' claimed by <@'+i.user.id+'>.'});return true;}
 if(action==='close'){if(t.opener_id!==i.user.id&&!staff){await i.reply({content:'Only the opener or support staff can close this ticket.',ephemeral:true});return true;}if(t.status==='closed'){await i.reply({content:'This ticket is closed.',ephemeral:true});return true;}await i.deferReply({ephemeral:true});const bot=await i.guild.members.fetchMe().catch(()=>null);if(!hasTicketBotPermissions(bot)){await i.editReply({content:'DEMON needs server-level Manage Channels and Manage Roles permissions to safely close this ticket.'});return true;}if(!service.beginTransition(t.ticket_id,i.guildId,'open')){await i.editReply({content:'This ticket is already being closed or has changed state. Please refresh and try again.'});return true;}const affected=[...new Set([t.opener_id,...service.listMembers(t.ticket_id,i.guildId)])],snapshots=new Map();for(const userId of affected){snapshots.set(userId,captureTicketAccessOverwrite(i.channel,userId));const ok=await i.channel.permissionOverwrites.edit(userId,{SendMessages:false}).then(()=>true).catch(()=>false);if(!ok){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)service.abortTransition(t.ticket_id,i.guildId,'open');await i.editReply({content:'Ticket could not be closed because DEMON could not lock opener/participant access. Previous permissions were restored where possible; the ticket remains open.'});return true;}}const archived=await archiveTicketTranscript(i.guild,s,t,i.channel,i.user.id);let closed=false;try{closed=service.finishTransition(t.ticket_id,i.guildId,'closed',i.user.id,'open');}catch{}if(!closed){const latest=service.getById(t.ticket_id,i.guildId);if(latest?.status!=='closed'){const restored=await restoreTicketAccessSnapshots(i.channel,snapshots);if(restored)service.abortTransition(t.ticket_id,i.guildId,'open');}await i.editReply({content:latest?.status==='closed'?'This ticket was already closed by another action.':'Ticket status could not be updated; previous permissions were restored where possible and the ticket remains open.'});return true;}await i.editReply({content:'Ticket #'+t.ticket_id+' closed.'+(archived.ok?' Transcript saved in <#'+archived.channelId+'>.':' Transcript not saved: '+archived.reason)+' Staff can reopen it with /ticket reopen.'});void sendGuildLog(client,i.guildId,'tickets',{content:'Ticket #'+t.ticket_id+' closed by <@'+i.user.id+'>.'});return true;}
 await i.reply({content:'This ticket button is no longer available. Please refresh the ticket panel or contact support.',ephemeral:true});
 return true;
}
export async function buildTicketTranscript(channel) {
 const collected=[];
 let before;
 let hitMessageLimit=false;
 for(let page=0;page<5;page++){
  const batch=await channel.messages.fetch({limit:100,...(before?{before}:{})});
  if(!batch)throw new Error('Discord returned no message page while building the transcript.');
  collected.push(...batch.values());
  if(batch.size<100)break;
  const nextBefore=batch.last()?.id;
  if(!nextBefore||nextBefore===before)throw new Error('Discord message pagination did not advance while building the transcript.');
  before=nextBefore;
  if(page===4)hitMessageLimit=true;
 }
 if(!collected.length)return 'Transcript unavailable or empty.';
 const maxBytes=180000;
 const contentLimit=maxBytes-256;
 const parts=[];
 let usedBytes=0;
 let truncated=hitMessageLimit;
 const append=(value)=>{
  const text=String(value);
  const remaining=contentLimit-usedBytes;
  if(remaining<=0){truncated=true;return false;}
  const total=Buffer.byteLength(text,'utf8');
  if(total<=remaining){parts.push(text);usedBytes+=total;return true;}
  let chunk='';
  let chunkBytes=0;
  for(const character of text){
   const size=Buffer.byteLength(character,'utf8');
   if(chunkBytes+size>remaining)break;
   chunk+=character;
   chunkBytes+=size;
  }
  if(chunk)parts.push(chunk);
  usedBytes+=chunkBytes;
  truncated=true;
  return false;
 };
 const messages=collected.sort((a,b)=>(a.createdTimestamp||0)-(b.createdTimestamp||0));
 for(const message of messages){
  const timestamp=Number.isFinite(message.createdTimestamp)?new Date(message.createdTimestamp).toISOString():'Unknown time';
  const authorTag=message.author?.tag||message.author?.username||'Unknown user';
  const authorId=message.author?.id||'unknown';
  const body=message.cleanContent||'[no text content]';
  const attachmentUrls=[...(message.attachments?.values?.()||[])].map(item=>item.url).filter(Boolean);
  const line='['+timestamp+'] '+authorTag+' ('+authorId+'): '+body+(attachmentUrls.length?'\nAttachments: '+attachmentUrls.join(' '):'')+'\n';
  if(!append(line))break;
 }
 if(truncated){
  const notice='\n[Transcript truncated to stay within the 180,000-byte export limit'+(hitMessageLimit?'; only the latest 500 messages were fetched':'')+'.]';
  parts.push(notice);
 }
 return parts.join('');
}

export async function reconcileTicketRecords(guild, client) {
 const guildId=guild?.id;
 if(!guildId||!client?.database)return {checked:0,closedMissing:0,unavailable:0,pendingTransitions:0,duplicates:0,orphanCandidates:[],orphanScanUnavailable:true};
 const service=createTicketService(client.database);
 const rows=service.listAll(guildId);
 const knownChannelIds=new Set(rows.map(row=>row.channel_id));
 const result={checked:0,closedMissing:0,unavailable:0,pendingTransitions:service.listTransitioning(guildId).length,duplicates:0,orphanCandidates:[],orphanScanUnavailable:false};
 const openByMember=new Map();
 for(const row of rows) {
  if(row.status!=='open'||row.transitioning)continue;
  result.checked++;
  try {
   const channel=await guild.channels.fetch(row.channel_id);
   if(!channel||channel.guild?.id!==guildId){result.unavailable++;continue;}
   openByMember.set(row.opener_id,(openByMember.get(row.opener_id)||0)+1);
  } catch(error) {
   if(error?.code===10003) {
    if(service.closeMissingChannel(row.ticket_id,guildId))result.closedMissing++;
   } else result.unavailable++;
  }
 }
 result.duplicates=[...openByMember.values()].filter(count=>count>1).reduce((sum,count)=>sum+count-1,0);
 // The topic marker is written by DEMON when creating ticket channels. Scan
 // all guild channels and report matching channels with no database record.
 // Detection only: no candidate is deleted or modified automatically.
 try {
  if(typeof guild.channels.fetch!=='function')throw new Error('Guild channel fetch is unavailable');
  const channels=await guild.channels.fetch();
  for(const channel of channels?.values?.()||[]) {
   if(channel?.guild?.id!==guildId||channel.type!==ChannelType.GuildText)continue;
   const match=/^DEMON ticket • opener:(\d{5,25})$/.exec(channel.topic||'');
   if(match&&!knownChannelIds.has(channel.id))result.orphanCandidates.push({channelId:channel.id,openerId:match[1]});
  }
 } catch(error) {
  result.orphanScanUnavailable=true;
  client.logger?.warn?.('Orphan ticket channel scan could not be completed; no channels were changed.',{guildId,error:error?.message||String(error)});
 }
 if(result.pendingTransitions)client.logger?.warn?.('Ticket transitions require manual permission review after reconciliation',{guildId,count:result.pendingTransitions});
 if(result.unavailable)client.logger?.warn?.('Some ticket channels could not be verified during reconciliation',{guildId,count:result.unavailable});
 return result;
}
 
export function reportPendingTicketTransitions(client) {
 if(!client?.database)return 0;
 const rows=client.database.prepare('SELECT guild_id,ticket_id,channel_id,status FROM tickets WHERE transitioning=1 ORDER BY guild_id,ticket_id').all();
 if(rows.length) {
  const grouped=new Map();
  for(const row of rows) {
   if(!grouped.has(row.guild_id))grouped.set(row.guild_id,[]);
   grouped.get(row.guild_id).push(row);
  }
  for(const [guildId,tickets] of grouped) {
   client.logger?.warn?.('Ticket transitions persisted across restart and require manual permission review; locks were intentionally retained.',{
    guildId,tickets:tickets.map(ticket=>({ticketId:ticket.ticket_id,channelId:ticket.channel_id,databaseStatus:ticket.status}))
   });
  }
 }
 return rows.length;
}
