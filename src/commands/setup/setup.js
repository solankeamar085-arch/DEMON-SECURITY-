import { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { createSecurityService } from '../../services/security.js';
import { createMemberMessageService, buildMemberMessage } from '../../services/memberMessages.js';
import { createTicketService, buildTicketPanel } from '../../services/tickets.js';
import { createRulesVerificationService } from '../../services/rulesVerification.js';
import { createLogChannelService } from '../../services/logChannels.js';
import { createRoleService } from '../../services/roles.js';
import { createAutoRoleService } from '../../services/autoRoles.js';
import { isSelfAssignableRole } from '../../services/rolePanels.js';
import autoSetupLogsCommand from '../general/setup.js';
import { getStaffLevel } from '../../services/access.js';

export const SETUP_CATEGORIES = [
  ['welcome','Welcome','Welcome messages, channel, banner and preview.','/welcome setup · edit · preview · status · enable · disable'],
  ['goodbye','Goodbye','Member leave messages and goodbye banner.','/goodbye setup · edit · preview · status · enable · disable'],
  ['anti_nuke','Anti-Nuke','Detect suspicious destructive administrator activity.','/antinuke setup · incidents · trusted users/roles/channels'],
  ['anti_raid','Anti-Raid','Detect rapid joins and new-account join patterns.','/antiraid setup · incidents · trusted users/roles/channels'],
  ['anti_bot','Anti-Bot','Record bot joins and review security incidents.','/antibot setup · incidents · trusted users/roles/channels'],
  ['anti_spam','Anti-Spam','Detect repeated messages in a short time window.','/antispam setup · incidents · trusted users/roles/channels'],
  ['anti_link','Anti-Link','Detect messages containing HTTP or HTTPS links.','/antilink setup · incidents · trusted users/roles/channels'],
  ['anti_phishing','Anti-Phishing','Detect selected suspicious link patterns.','/antiphishing setup · incidents · trusted users/roles/channels'],
  ['anti_webhook','Anti-Webhook','Review webhook creation and deletion alerts.','/antiwebhook setup · incidents · trusted users/roles/channels'],
  ['anti_mass_mention','Anti-Mass Mention','Detect messages with many user or role mentions.','/antimassmention setup · incidents · trusted users/roles/channels'],
  ['anti_everyone','Anti-Everyone/Here','Detect @everyone and @here message attempts.','/antieveryone setup · incidents · trusted users/roles/channels'],
  ['anti_alt','Anti-Alt','Flag accounts younger than the configured account-age threshold.','/antialt setup · incidents · trusted users/roles/channels'],
  ['tickets','Tickets','Ticket panel, support role, categories and transcripts.','/ticket setup · status · list · claim · close · reopen · transcript'],
  ['verification','Verification','Verified/unverified roles and verification panel.','/verification setup · status · enable · disable'],
  ['moderation','Moderation','Ban, kick, timeout, warn, purge and case history.','/moderation setup · ban · kick · timeout · warn · purge · warnings · modlog'],
  ['automod','AutoMod','Configure Discord AutoMod rules and exemptions.','/automod setup · status · enable · disable · filters · exemptions'],
  ['roles','Roles','Autoroles, reaction roles, role panels and temporary roles.','/roles setup · autorole · reactionrole · rolepanel · staff · temprole'],
  ['community','Community','Suggestions, polls, giveaways, invite tracking and starboard.','/community setup · suggestions · polls · /giveaway · /invites · /starboard'],
  ['embeds','Embeds','Reusable embeds, fields, images, URL buttons and dropdowns.','/embeds setup · create · edit · preview · publish · list · delete'],
  ['logs','Logs','Security, moderation, member, message, role, channel, voice and ticket logs.','/logs setup · set · status · /setup start · /setup status'],
  ['backup','Backup','Create, list, restore and delete configuration snapshots.','/backup setup · create · list · restore · delete'],
  ['rules','Rules','Configure, publish and review server rules acceptance.','/rules setup · status · publish'],
  ['utility','Utility','Server, member, role, channel and avatar information.','/utility avatar · userinfo · serverinfo · servericon · channelinfo'],
  ['general','General','Bot information, help, ping and server setup status.','/general botinfo · help · ping']
].map(([key,label,description,commands])=>({key,label,description,commands}));

const MODULE_KEYS = new Set(['anti_nuke','anti_raid','anti_bot','anti_spam','anti_link','anti_phishing','anti_webhook','anti_mass_mention','anti_everyone','anti_alt']);
const CATEGORY_MAP = new Map(SETUP_CATEGORIES.map(item=>[item.key,item]));
function staffLevelFor(i, client) {
  const raw = i.member;
  if (!raw || !i.guild) return null;
  const roles = raw.roles?.cache
    ? raw.roles
    : { cache: new Map((Array.isArray(raw.roles) ? raw.roles : []).map(id => [id, true])) };
  return getStaffLevel({ id: i.user.id, guild: i.guild, roles }, client.database);
}
function canOpenSetup(i, client) {
  return i.user.id === i.guild?.ownerId
    || Boolean(i.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    || Boolean(staffLevelFor(i, client));
}
function canAccessCategory(i, client, category) {
  if (i.user.id === i.guild?.ownerId || i.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return true;
  const level = staffLevelFor(i, client);
  if (level === 'high') return true;
  if (level === 'moderator') return ['moderation', 'automod', 'tickets', 'logs', 'general', 'utility'].includes(category);
  if (level === 'support') return category === 'tickets';
  return false;
}

function mainPayload(guildName) {
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Setup Center')
    .setDescription('Choose one feature below. Every feature has its own setup section and server-specific configuration.\n\n**24 separate categories** · Changes are saved per server.')
    .setFooter({text:guildName+' • DEMON Advanced Setup'});
  const menu = new StringSelectMenuBuilder().setCustomId('demon:setup:category').setPlaceholder('Select a setup category')
    .addOptions(SETUP_CATEGORIES.map(item=>({label:item.label,value:item.key,description:item.description.slice(0,100)})));
  return {embeds:[embed],components:[
    new ActionRowBuilder().addComponents(menu),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:auto-logs').setLabel('Auto Setup • Logs').setStyle(ButtonStyle.Success))
  ]};
}

function categoryPayload(interaction, category, client) {
  const item = CATEGORY_MAP.get(category);
  if (!item) return mainPayload(interaction.guild.name);
  const fields = [{name:'Available controls',value:item.commands}];
  let enabled = null;
  if (MODULE_KEYS.has(category)) {
    const security=createSecurityService(client.database);
    enabled = security.isEnabled(interaction.guildId,category);
    fields.unshift({name:'Protection state',value:enabled?'🟢 ENABLED':'⚪ DISABLED'});
    if (category==='anti_nuke') { const cfg=security.getNukeConfig(interaction.guildId); fields.push({name:'Detection threshold',value:cfg.threshold+' sensitive audit actions / '+cfg.windowSeconds+' seconds'}); }
    if (category==='anti_raid') { const cfg=security.getRaidConfig(interaction.guildId); fields.push({name:'Join detection settings',value:cfg.threshold+' joins / '+cfg.windowSeconds+' seconds · account age under '+cfg.minAccountAgeHours+' hours'}); }
    fields.push({name:'Current implementation note',value:'Detection and incident alerts only. No automatic punishment, mass action, or server rollback is performed.'});
  } else if (category === 'welcome' || category === 'goodbye') {
    const cfg = createMemberMessageService(client.database).get(interaction.guildId,category);
    enabled = cfg ? Boolean(cfg.enabled) : null;
    fields.unshift({name:'Current state',value:cfg?(cfg.enabled?'🟢 ENABLED':'⚪ DISABLED')+' · <#'+cfg.channel_id+'>':'Not configured'});
    fields.push({name:'Message placeholders',value:'{user} · {username} · {server} · {memberCount} · {userId} · {createdAt} · {joinedAt}'});
    fields.push({name:'Banner',value:cfg?.banner_url?'Configured · use /'+category+' edit to replace or clear it.':'Not configured · use /'+category+' setup to upload an image banner.'});
  } else if (category === 'tickets') {
    const cfg = createTicketService(client.database).getSettings(interaction.guildId);
    fields.unshift({name:'Current state',value:cfg?'Configured · Panel <#'+cfg.panel_channel_id+'>':'Not configured'});
    fields.push({name:'Ticket category',value:cfg?.category_id?'<#'+cfg.category_id+'>':'Default server channels'});
    fields.push({name:'Support role',value:cfg?.support_role_id?'<@&'+cfg.support_role_id+'>':'Not configured'});
    fields.push({name:'Transcript archive',value:cfg?.transcript_channel_id?'<#'+cfg.transcript_channel_id+'>':'Not configured'});
    fields.push({name:'Maximum open tickets per member',value:String(cfg?.max_open_tickets ?? 1)});
    fields.push({name:'Setup note',value:'Choose a panel channel first. Then configure the optional category, support role, transcript archive and member ticket limit.'});
  } else if (category === 'verification') {
    const cfg = createRulesVerificationService(client.database).getVerification(interaction.guildId);
    enabled = cfg ? Boolean(cfg.enabled) : null;
    fields.unshift({name:'Current state',value:cfg?(cfg.enabled?'🟢 ENABLED':'⚪ DISABLED')+' · <#'+cfg.channel_id+'>':'Not configured'});
  } else if (category === 'roles') {
    const roleService = createRoleService(client.database);
    const grants = roleService.listStaff(interaction.guildId);
    const protectedRoles = roleService.listProtectedRoles(interaction.guildId);
    const autoRole = createAutoRoleService(client.database).get(interaction.guildId);
    fields.unshift({name:'Delegated staff roles',value:grants.length?grants.map(row=>'• <@&'+row.subject_id+'> — '+row.access_level.toUpperCase()).join('\\n'):'No staff roles delegated'});
    fields.push({name:'Protected roles',value:protectedRoles.length?protectedRoles.map(row=>'• <@&'+row.role_id+'>').join('\\n'):'No protected roles'});
    fields.push({name:'Automatic member role',value:autoRole?.enabled?'🟢 ENABLED · <@&'+autoRole.role_id+'>':'⚪ DISABLED / NOT CONFIGURED'});
  } else if (category === 'logs') {
    const rows = createLogChannelService(client.database).list(interaction.guildId);
    fields.unshift({name:'Configured destinations',value:rows.length?rows.map(row=>'• '+row.log_type+': <#'+row.channel_id+'>').join('\n'):'No log destinations configured'});
  }
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • '+item.label+' Setup')
    .setDescription(item.description).addFields(fields)
    .setFooter({text:'Server-specific setup • Use Back to return to categories'});
  const buttons = [];
  if (enabled !== null) buttons.push(new ButtonBuilder().setCustomId('demon:setup:toggle:'+category).setLabel(enabled?'Turn Off':'Turn On').setStyle(enabled?ButtonStyle.Danger:ButtonStyle.Success));
  if (category === 'anti_nuke' || category === 'anti_raid') {
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:security-config:'+category).setLabel('Configure Thresholds').setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:security-whitelist:'+category).setLabel('Whitelist Commands').setStyle(ButtonStyle.Secondary));
  }
  if (category === 'welcome' || category === 'goodbye') {
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:channel:'+category).setLabel('Set Channel').setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:message-edit:'+category).setLabel('Edit Message').setStyle(ButtonStyle.Primary));
    if (enabled !== null) buttons.push(new ButtonBuilder().setCustomId('demon:setup:preview:'+category).setLabel('Preview').setStyle(ButtonStyle.Secondary));
  }
  if (category === 'tickets') {
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-set-panel').setLabel('Panel Channel').setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-set-category').setLabel('Ticket Category').setStyle(ButtonStyle.Secondary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-set-support').setLabel('Support Role').setStyle(ButtonStyle.Secondary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-set-transcript').setLabel('Transcript Channel').setStyle(ButtonStyle.Secondary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-publish-panel').setLabel('Publish Ticket Panel').setStyle(ButtonStyle.Success));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:ticket-limit-config').setLabel('Open Ticket Limit').setStyle(ButtonStyle.Primary));
  }
  if (category === 'roles') {
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:role-protect').setLabel('Protect Role').setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:role-unprotect').setLabel('Unprotect Role').setStyle(ButtonStyle.Secondary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:staff-grant').setLabel('Grant Staff Role').setStyle(ButtonStyle.Success));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:staff-revoke').setLabel('Revoke Staff Role').setStyle(ButtonStyle.Secondary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:auto-role-set').setLabel('Set Auto Role').setStyle(ButtonStyle.Primary));
    buttons.push(new ButtonBuilder().setCustomId('demon:setup:auto-role-disable').setLabel('Disable Auto Role').setStyle(ButtonStyle.Danger));
  }
  buttons.push(new ButtonBuilder().setCustomId('demon:setup:back').setLabel('Back to Categories').setStyle(ButtonStyle.Secondary));
  const rows=[];
  for (let offset=0; offset<buttons.length; offset+=5) rows.push(new ActionRowBuilder().addComponents(buttons.slice(offset,offset+5)));
  return {embeds:[embed],components:rows};
}

export default {
  category:'setup',
  data:new SlashCommandBuilder().setName('setup').setDescription('Open the interactive DEMON feature setup center.'),
  async execute(i,client) {
    if (!i.inGuild()) return i.reply({content:'Use this command inside a server.',ephemeral:true});
    if (!canOpenSetup(i,client)) return i.reply({content:'You need Manage Server permission or a DEMON staff role delegated by the server owner.',ephemeral:true});
    return i.reply({...mainPayload(i.guild.name),ephemeral:true});
  }
};

export async function handleSetupInteraction(i,client) {
  if (!i.customId?.startsWith('demon:setup:')) return false;
  if (!i.inGuild()) { await i.reply({content:'Setup controls only work inside a server.',ephemeral:true}); return true; }
  if (!canOpenSetup(i,client)) { await i.reply({content:'You need Manage Server permission or a DEMON staff role delegated by the server owner.',ephemeral:true}); return true; }
  const parts=i.customId.split(':');
  const action=parts[2];
  // Re-check category authorization on every setup interaction; the ephemeral
  // panel is not an authorization boundary and custom IDs can be replayed.
  if (['channel','message-edit','preview','channel-select','message-modal'].includes(action)
      && ['welcome','goodbye'].includes(parts[3])
      && !canAccessCategory(i,client,parts[3])) {
    await i.reply({content:'Your delegated DEMON access does not include Welcome/Goodbye configuration.',ephemeral:true});
    return true;
  }
  if (action === 'back' && CATEGORY_MAP.has(parts[3]) && !canAccessCategory(i,client,parts[3])) {
    await i.reply({content:'Your delegated DEMON access does not include this setup category.',ephemeral:true});
    return true;
  }
  if (i.isStringSelectMenu() && action==='category') {
    if (!CATEGORY_MAP.has(i.values[0]) || !canAccessCategory(i,client,i.values[0])) { await i.reply({content:'Your delegated DEMON access does not include this setup category.',ephemeral:true}); return true; }
    await i.update(categoryPayload(i,i.values[0],client));
    return true;
  }
  if (i.isButton() && action==='security-config' && ['anti_nuke','anti_raid'].includes(parts[3])) {
    const category=parts[3];
    if (!canAccessCategory(i,client,category)) { await i.reply({content:'Your delegated access does not allow changing security configuration.',ephemeral:true}); return true; }
    const service=createSecurityService(client.database);
    const cfg=category==='anti_nuke'?service.getNukeConfig(i.guildId):service.getRaidConfig(i.guildId);
    const modal=new ModalBuilder().setCustomId('demon:setup:security-modal:'+category).setTitle(category==='anti_nuke'?'Configure Anti-Nuke':'Configure Anti-Raid');
    const fields=category==='anti_nuke' ? [['threshold','Sensitive action threshold (2–15)',cfg.threshold],['window','Detection window seconds (5–60)',cfg.windowSeconds]] : [['threshold','Join threshold (3–30)',cfg.threshold],['window','Detection window seconds (5–120)',cfg.windowSeconds],['age','New account age hours (0–720)',cfg.minAccountAgeHours]];
    for (const [id,label,value] of fields) modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3).setValue(String(value))));
    await i.showModal(modal);
    return true;
  }
  if (i.isButton() && action==='security-whitelist' && ['anti_nuke','anti_raid'].includes(parts[3])) {
    if (!canAccessCategory(i,client,parts[3])) { await i.reply({content:'Your delegated access does not allow security whitelist management.',ephemeral:true}); return true; }
    await i.reply({content:'Manage trusted users and roles with /security whitelist-add, /security whitelist-remove, and /security whitelist-list. Choose the exact module scope to avoid exempting them from unrelated protections.',ephemeral:true});
    return true;
  }
  if (typeof i.isModalSubmit==='function' && i.isModalSubmit() && action==='security-modal' && ['anti_nuke','anti_raid'].includes(parts[3])) {
    const category=parts[3];
    if (!canAccessCategory(i,client,category)) { await i.reply({content:'Your delegated access does not allow changing security configuration.',ephemeral:true}); return true; }
    const number=id=>{ const raw=i.fields.getTextInputValue(id).trim(); if (!/^\d{1,3}$/.test(raw)) return NaN; return Number(raw); };
    const threshold=number('threshold'), windowSeconds=number('window');
    try {
      const service=createSecurityService(client.database);
      if (category==='anti_nuke') service.setNukeConfig(i.guildId,{threshold,windowSeconds},i.user.id);
      else service.setRaidConfig(i.guildId,{threshold,windowSeconds,minAccountAgeHours:number('age')},i.user.id);
      await i.reply({content:'Settings saved. These values control detection thresholds only. DEMON records incidents and alerts; it does not automatically punish members or roll back server changes.',ephemeral:true});
    } catch(error) { await i.reply({content:'Settings were not saved: '+error.message,ephemeral:true}); }
    return true;
  }
  if (i.isButton() && action === 'ticket-limit-config') {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    const cfg=createTicketService(client.database).getSettings(i.guildId);
    if (!cfg) { await i.reply({content:'Set the Ticket Panel Channel first, then configure the open-ticket limit.',ephemeral:true}); return true; }
    const modal=new ModalBuilder().setCustomId('demon:setup:ticket-limit-modal').setTitle('Member Open Ticket Limit');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('limit').setLabel('Maximum open tickets per member (1–5)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(1).setValue(String(cfg.max_open_tickets ?? 1))));
    await i.showModal(modal);
    return true;
  }
  if (typeof i.isModalSubmit === 'function' && i.isModalSubmit() && action === 'ticket-limit-modal') {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    const raw=i.fields.getTextInputValue('limit').trim();
    const value=/^[1-5]$/.test(raw)?Number(raw):NaN;
    try {
      const service=createTicketService(client.database), cfg=service.getSettings(i.guildId);
      if (!cfg) throw new Error('Set the Ticket Panel Channel first.');
      if (!service.setMaxOpenTickets(i.guildId,value,i.user.id)) throw new Error('Ticket settings were not found.');
      await i.reply({content:'Member open-ticket limit saved: '+value+'. Existing open tickets are not closed when you lower this limit.',ephemeral:true});
    } catch(error) { await i.reply({content:'Limit was not saved: '+error.message,ephemeral:true}); }
    return true;
  }
  if (i.isButton() && action === 'ticket-publish-panel') {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    const cfg=createTicketService(client.database).getSettings(i.guildId);
    if (!cfg) { await i.reply({content:'Set the Ticket Panel Channel first.',ephemeral:true}); return true; }
    const panel=await i.guild.channels.fetch(cfg.panel_channel_id).catch(()=>null);
    const bot=await i.guild.members.fetchMe();
    if (!panel || ![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(panel.type) || !panel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks])) {
      await i.reply({content:'The saved panel channel is unavailable or DEMON lacks View Channel, Send Messages and Embed Links.',ephemeral:true});
      return true;
    }
    await panel.send(buildTicketPanel(cfg,i.guild.name));
    await i.reply({content:'Ticket panel published in '+panel+'. Running this again will publish another panel message.',ephemeral:true});
    return true;
  }
  if (i.isButton() && ['ticket-set-panel','ticket-set-category','ticket-set-support','ticket-set-transcript'].includes(action)) {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    if (action === 'ticket-set-support') {
      const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:ticket-role-select').setPlaceholder('Choose the support team role').setMinValues(1).setMaxValues(1);
      await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Ticket Support Role').setDescription('Choose a normal server role. Members with this role can view and manage tickets.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:tickets').setLabel('Back to Tickets').setStyle(ButtonStyle.Secondary))]});
      return true;
    }
    const kind = action === 'ticket-set-panel' ? 'panel' : action === 'ticket-set-category' ? 'category' : 'transcript';
    const channelTypes = kind === 'category' ? [ChannelType.GuildCategory] : [ChannelType.GuildText,ChannelType.GuildAnnouncement];
    const menu = new ChannelSelectMenuBuilder().setCustomId('demon:setup:ticket-channel-select:'+kind).setPlaceholder('Choose the '+kind+' channel').setChannelTypes(...channelTypes).setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Ticket '+kind[0].toUpperCase()+kind.slice(1)).setDescription(kind === 'panel' ? 'Choose where members will see the Create Ticket panel. DEMON checks send and embed permissions before saving.' : kind === 'category' ? 'Choose the Discord category where private ticket channels will be created.' : 'Choose a private staff archive channel where ticket transcripts will be delivered. DEMON checks attachment permissions before saving.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:tickets').setLabel('Back to Tickets').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (typeof i.isRoleSelectMenu === 'function' && i.isRoleSelectMenu() && action === 'ticket-role-select') {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    const role = await i.guild.roles.fetch(i.values[0]).catch(()=>null);
    if (!role || role.id === i.guild.id || role.managed) { await i.reply({content:'Choose a normal, non-managed server role.',ephemeral:true}); return true; }
    const service = createTicketService(client.database), cfg = service.getSettings(i.guildId);
    if (!cfg) { await i.reply({content:'Set the Ticket Panel Channel first, then configure the support role.',ephemeral:true}); return true; }
    service.configure({guildId:i.guildId,panelChannelId:cfg.panel_channel_id,categoryId:cfg.category_id,supportRoleId:role.id,transcriptChannelId:cfg.transcript_channel_id,actorId:i.user.id});
    await i.update(categoryPayload(i,'tickets',client));
    return true;
  }
  if (typeof i.isChannelSelectMenu === 'function' && i.isChannelSelectMenu() && action === 'ticket-channel-select') {
    if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels) && staffLevelFor(i,client) !== 'high') {
      await i.reply({content:'Ticket configuration requires Manage Channels permission or High DEMON staff access.',ephemeral:true});
      return true;
    }
    const kind=parts[3], channel=await i.guild.channels.fetch(i.values[0]).catch(()=>null);
    const expected=kind==='category' ? ChannelType.GuildCategory : [ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel?.type);
    if (!channel || (kind==='category' ? channel.type!==ChannelType.GuildCategory : !expected)) {
      await i.reply({content:'Choose a valid channel of the requested type from this server.',ephemeral:true});
      return true;
    }
    const bot=await i.guild.members.fetchMe();
    if (kind==='panel' && !channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks])) {
      await i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in the panel channel.',ephemeral:true});
      return true;
    }
    if (kind==='transcript' && !channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.AttachFiles])) {
      await i.reply({content:'DEMON needs View Channel, Send Messages and Attach Files in the transcript channel.',ephemeral:true});
      return true;
    }
    const service=createTicketService(client.database), cfg=service.getSettings(i.guildId);
    if (kind!=='panel' && !cfg) { await i.reply({content:'Set the Ticket Panel Channel first.',ephemeral:true}); return true; }
    service.configure({guildId:i.guildId,panelChannelId:kind==='panel'?channel.id:cfg.panel_channel_id,categoryId:kind==='category'?channel.id:cfg?.category_id,supportRoleId:cfg?.support_role_id,transcriptChannelId:kind==='transcript'?channel.id:cfg?.transcript_channel_id,actorId:i.user.id});
    await i.update(categoryPayload(i,'tickets',client));
    return true;
  }
  if (i.isButton() && action==='channel' && ['welcome','goodbye'].includes(parts[3])) {
    const type=parts[3];
    const menu=new ChannelSelectMenuBuilder().setCustomId('demon:setup:channel-select:'+type).setPlaceholder('Choose the '+type+' destination').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • '+(type==='welcome'?'Welcome':'Goodbye')+' Channel').setDescription('Choose a text or announcement channel. DEMON checks its send and embed permissions before saving.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:'+type).setLabel('Back').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (i.isButton() && action==='message-edit' && ['welcome','goodbye'].includes(parts[3])) {
    const type=parts[3], cfg=createMemberMessageService(client.database).get(i.guildId,type);
    if (!cfg) { await i.reply({content:'Set the destination channel first, then edit the message.',ephemeral:true}); return true; }
    const modal=new ModalBuilder().setCustomId('demon:setup:message-modal:'+type).setTitle('Edit '+(type==='welcome'?'Welcome':'Goodbye')+' Message');
    const input=new TextInputBuilder().setCustomId('template').setLabel('Message template').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000).setValue(cfg.template);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await i.showModal(modal);
    return true;
  }
  if (i.isButton() && action==='preview' && ['welcome','goodbye'].includes(parts[3])) {
    const type=parts[3], cfg=createMemberMessageService(client.database).get(i.guildId,type);
    if (!cfg) { await i.reply({content:'Configure this feature first.',ephemeral:true}); return true; }
    const member=await i.guild.members.fetch(i.user.id);
    await i.reply({...buildMemberMessage(member,cfg,type),ephemeral:true});
    return true;
  }
  if (typeof i.isChannelSelectMenu==='function' && i.isChannelSelectMenu() && action==='channel-select' && ['welcome','goodbye'].includes(parts[3])) {
    const type=parts[3], channelId=i.values[0], channel=await i.guild.channels.fetch(channelId).catch(()=>null);
    if (!channel || ![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type)) { await i.reply({content:'Choose a valid text or announcement channel.',ephemeral:true}); return true; }
    const bot=await i.guild.members.fetchMe();
    const needed=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks];
    if (!channel.permissionsFor(bot)?.has(needed)) { await i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in that channel.',ephemeral:true}); return true; }
    const service=createMemberMessageService(client.database), current=service.get(i.guildId,type);
    service.set({guildId:i.guildId,type,channelId:channel.id,template:current?.template, bannerUrl:current?.banner_url ?? null,actorId:i.user.id});
    await i.update(categoryPayload(i,type,client));
    return true;
  }
  if (typeof i.isModalSubmit==='function' && i.isModalSubmit() && action==='message-modal' && ['welcome','goodbye'].includes(parts[3])) {
    const type=parts[3], current=createMemberMessageService(client.database).get(i.guildId,type);
    if (!current) { await i.reply({content:'Set the destination channel first.',ephemeral:true}); return true; }
    const template=i.fields.getTextInputValue('template').trim();
    if (!template) { await i.reply({content:'Message template cannot be empty.',ephemeral:true}); return true; }
    createMemberMessageService(client.database).set({guildId:i.guildId,type,channelId:current.channel_id,template,bannerUrl:current.banner_url,actorId:i.user.id});
    await i.reply({content:(type==='welcome'?'Welcome':'Goodbye')+' message saved. Use Preview to check it.',ephemeral:true});
    return true;
  }
  if (i.isButton() && action==='auto-logs') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can run the initial log Auto Setup.',ephemeral:true}); return true; }
    const adapted = new Proxy(i, { get(target, property) {
      if (property === 'options') return { getSubcommand: () => 'start' };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }});
    await autoSetupLogsCommand.execute(adapted, client);
    return true;
  }
  if (i.isButton() && action==='back') {
    const target = parts[3];
    await i.update(target && CATEGORY_MAP.has(target) ? categoryPayload(i,target,client) : mainPayload(i.guild.name));
    return true;
  }
  if (i.isButton() && action==='auto-role-set') {
    if (!i.memberPermissions?.has(PermissionsBitField.Flags.ManageRoles) && i.user.id !== i.guild.ownerId) { await i.reply({content:'You need Manage Roles permission to configure the automatic member role.',ephemeral:true}); return true; }
    const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:auto-role:select').setPlaceholder('Choose a safe role for new members').setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Automatic Member Role').setDescription('Choose a normal, non-privileged role below DEMON’s highest role. New members will receive it when they join.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (i.isButton() && action==='auto-role-disable') {
    if (!i.memberPermissions?.has(PermissionsBitField.Flags.ManageRoles) && i.user.id !== i.guild.ownerId) { await i.reply({content:'You need Manage Roles permission to change the automatic member role.',ephemeral:true}); return true; }
    createAutoRoleService(client.database).disable(i.guildId);
    await i.update(categoryPayload(i,'roles',client));
    return true;
  }
  if (i.isButton() && action==='staff-revoke') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can revoke DEMON staff access.',ephemeral:true}); return true; }
    const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:staff:revoke').setPlaceholder('Choose a delegated staff role').setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Revoke Staff Role').setDescription('Select the delegated role whose DEMON access should be removed.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (i.isButton() && action==='role-protect') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can protect roles.',ephemeral:true}); return true; }
    const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:role:protect').setPlaceholder('Choose a role to protect').setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Protect a Role').setDescription('Select a role. Protected roles are excluded from supported DEMON role-management/security actions.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (i.isButton() && action==='role-unprotect') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can unprotect roles.',ephemeral:true}); return true; }
    const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:role:unprotect').setPlaceholder('Choose a protected role').setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Unprotect a Role').setDescription('Select the role whose protection should be removed.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (i.isButton() && action==='staff-grant') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can delegate DEMON staff access.',ephemeral:true}); return true; }
    const menu = new RoleSelectMenuBuilder().setCustomId('demon:setup:staff:select').setPlaceholder('Choose a staff role').setMinValues(1).setMaxValues(1);
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Delegate Staff Access').setDescription('Select a role. You will then choose its access level. DEMON does not grant Discord permissions to this role.')],components:[new ActionRowBuilder().addComponents(menu),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (typeof i.isRoleSelectMenu === 'function' && i.isRoleSelectMenu() && action==='auto-role' && parts[3]==='select') {
    if (!i.memberPermissions?.has(PermissionsBitField.Flags.ManageRoles) && i.user.id !== i.guild.ownerId) { await i.reply({content:'You need Manage Roles permission to configure the automatic member role.',ephemeral:true}); return true; }
    const roleId=i.values[0], role=await i.guild.roles.fetch(roleId).catch(()=>null), bot=await i.guild.members.fetchMe();
    if (!isSelfAssignableRole(role,bot,client.database)) { await i.reply({content:'That role is managed, privileged, protected, @everyone, or above DEMON’s highest role.',ephemeral:true}); return true; }
    if (!bot.permissions.has(PermissionsBitField.Flags.ManageRoles)) { await i.reply({content:'DEMON needs Manage Roles to assign automatic roles.',ephemeral:true}); return true; }
    createAutoRoleService(client.database).set(i.guildId,role.id,i.user.id);
    await i.update(categoryPayload(i,'roles',client));
    return true;
  }
  if (typeof i.isRoleSelectMenu === 'function' && i.isRoleSelectMenu() && action==='staff' && parts[3]==='revoke') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can revoke DEMON staff access.',ephemeral:true}); return true; }
    const roleId=i.values[0];
    createRoleService(client.database).revokeStaff(i.guildId,roleId,'role');
    await i.update(categoryPayload(i,'roles',client));
    return true;
  }
  if (typeof i.isRoleSelectMenu === 'function' && i.isRoleSelectMenu() && action==='role') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can change protected roles.',ephemeral:true}); return true; }
    const roleId=i.values[0], role=await i.guild.roles.fetch(roleId).catch(()=>null);
    if (!role || role.id===i.guild.id || role.managed) { await i.reply({content:'Choose a normal server role, not @everyone or a managed integration role.',ephemeral:true}); return true; }
    const service=createRoleService(client.database);
    if (parts[3]==='protect') {
      service.protectRole(i.guildId,role.id,'Protected from supported DEMON role-management actions',i.user.id);
      await i.update(categoryPayload(i,'roles',client));
      return true;
    }
    if (parts[3]==='unprotect') {
      service.unprotectRole(i.guildId,role.id,i.user.id);
      await i.update(categoryPayload(i,'roles',client));
      return true;
    }
  }
  if (typeof i.isRoleSelectMenu === 'function' && i.isRoleSelectMenu() && action==='staff' && parts[3]==='select') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can delegate DEMON staff access.',ephemeral:true}); return true; }
    const roleId=i.values[0], role=await i.guild.roles.fetch(roleId).catch(()=>null);
    if (!role || role.id===i.guild.id || role.managed) { await i.reply({content:'Choose a normal server role, not @everyone or a managed integration role.',ephemeral:true}); return true; }
    const tier=new StringSelectMenuBuilder().setCustomId('demon:setup:staff:tier:'+roleId).setPlaceholder('Choose staff access level').addOptions(
      {label:'Support',value:'support',description:'Ticket/support workflows only'},
      {label:'Moderator',value:'moderator',description:'Routine moderation actions'},
      {label:'High',value:'high',description:'Advanced DEMON management access'}
    );
    await i.update({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Choose Staff Access').setDescription('Selected role: <@&'+roleId+'>\\nChoose the minimum access this role needs.')],components:[new ActionRowBuilder().addComponents(tier),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:setup:back:roles').setLabel('Back to Roles').setStyle(ButtonStyle.Secondary))]});
    return true;
  }
  if (typeof i.isStringSelectMenu === 'function' && i.isStringSelectMenu() && action==='staff' && parts[3]==='tier') {
    if (i.user.id !== i.guild.ownerId) { await i.reply({content:'Only the server owner can delegate DEMON staff access.',ephemeral:true}); return true; }
    const roleId=parts[4], role=await i.guild.roles.fetch(roleId).catch(()=>null);
    if (!role || role.managed || role.id===i.guild.id) { await i.reply({content:'The selected role is no longer available.',ephemeral:true}); return true; }
    createRoleService(client.database).grantStaff({guildId:i.guildId,subjectId:roleId,grantType:'role',level:i.values[0],actorId:i.user.id});
    await i.update(categoryPayload(i,'roles',client));
    return true;
  }
  if (i.isButton() && action==='toggle') {
    const moduleKey=parts[3];
    if (!canAccessCategory(i,client,moduleKey)) { await i.reply({content:'Your delegated DEMON access does not allow changing this feature.',ephemeral:true}); return true; }
    if (MODULE_KEYS.has(moduleKey)) {
      const service=createSecurityService(client.database);
      const next=!service.isEnabled(i.guildId,moduleKey);
      service.setModule(i.guildId,moduleKey,next,i.user.id);
      await i.update(categoryPayload(i,moduleKey,client));
      return true;
    }
    if (moduleKey==='welcome' || moduleKey==='goodbye') {
      const service=createMemberMessageService(client.database);
      const cfg=service.get(i.guildId,moduleKey);
      if (!cfg) { await i.reply({content:'Configure this message feature first using /'+moduleKey+' setup.',ephemeral:true}); return true; }
      if (cfg.enabled) service.disable(i.guildId,moduleKey,i.user.id); else service.enable(i.guildId,moduleKey,i.user.id);
      await i.update(categoryPayload(i,moduleKey,client));
      return true;
    }
    if (moduleKey==='verification') {
      const service=createRulesVerificationService(client.database);
      const cfg=service.getVerification(i.guildId);
      if (!cfg) { await i.reply({content:'Configure verification first using /verification setup.',ephemeral:true}); return true; }
      service.setVerificationEnabled(i.guildId,!cfg.enabled,i.user.id);
      await i.update(categoryPayload(i,moduleKey,client));
      return true;
    }
    await i.reply({content:'This category does not have a direct toggle yet.',ephemeral:true});
    return true;
  }
  return false;
}
