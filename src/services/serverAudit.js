import { ChannelType, GatewayIntentBits, PermissionsBitField } from 'discord.js';

const LOG_TYPES = ['security','moderation','members','messages','roles','channels','voice','tickets'];
const MODULES = ['anti_nuke','anti_raid','anti_bot','anti_spam','anti_link','anti_phishing','anti_webhook','anti_mass_mention','anti_everyone','anti_alt'];

function add(checks, severity, area, message, repair = 'Open the matching feature setup panel and review its configuration.') {
  checks.push({ severity, area, message, repair });
}
function hasBotPermissions(channel, botMember, required) {
  return Boolean(channel && botMember && channel.permissionsFor(botMember)?.has(required));
}
function getRow(db, sql, guildId) {
  return db.prepare(sql).get(guildId) || null;
}
function getRows(db, sql, guildId) {
  return db.prepare(sql).all(guildId);
}

/**
 * Audits stored configuration references and the bot's current Discord access.
 * This is a configuration audit, not a full content/member scan or security guarantee.
 */
export async function runServerAudit(guild, client) {
  if (!guild?.id || !client?.database) throw new TypeError('A guild and database-backed client are required.');
  await guild.channels.fetch().catch(() => null);
  await guild.roles.fetch().catch(() => null);
  const db = client.database;
  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  const checks = [];
  const enabledModules = getRows(db, 'SELECT module_key FROM guild_module_settings WHERE guild_id=? AND enabled=1', guild.id)
    .map(row => row.module_key);
  const knownEnabled = enabledModules.filter(key => MODULES.includes(key));
  const autoMod = getRow(db, 'SELECT enabled FROM automod_settings WHERE guild_id=?', guild.id);
  if (!knownEnabled.length) add(checks, 'high', 'Security', 'No DEMON detection modules are enabled.', 'Open the individual /anti… setup panels and enable only the detections your server needs.');
  else add(checks, 'ok', 'Security', knownEnabled.length + ' of ' + MODULES.length + ' detection modules enabled.');
  const messageModules = ['anti_spam','anti_link','anti_phishing','anti_mass_mention','anti_everyone'];
  if ((enabledModules.some(key => messageModules.includes(key)) || Boolean(autoMod?.enabled)) && !client.options?.intents?.has?.(GatewayIntentBits.MessageContent)) {
    add(checks, 'high', 'Intents', 'Message Content intent is not enabled in DEMON.', 'Message-based security detectors cannot reliably inspect message text.', 'Enable Message Content Intent in the Discord Developer Portal and in DEMON startup intents.');
  }
  const memberModules = ['anti_raid','anti_alt','anti_bot'];
  const memberFeatures = ['welcome','goodbye'];
  const hasMemberFeature = memberFeatures.some(kind => Boolean(db.prepare('SELECT 1 FROM member_messages WHERE guild_id=? AND message_type=? AND enabled=1').get(guild.id, kind)));
  if ((enabledModules.some(key => memberModules.includes(key)) || hasMemberFeature ) &&
      !client.options?.intents?.has?.(GatewayIntentBits.GuildMembers)) {
    add(checks, 'high', 'Intents', 'Server Members intent is not enabled in DEMON.', 'Join/leave events, AutoRole and member-based security checks may not work.', 'Enable Server Members Intent in the Discord Developer Portal and in DEMON startup intents.');
  }
  const unknownModules = enabledModules.filter(key => !MODULES.includes(key));
  if (unknownModules.length) add(checks, 'medium', 'Security', 'Unknown enabled module keys found: ' + unknownModules.join(', '), 'Review stored module configuration before changing it.');

  const logRows = getRows(db, 'SELECT log_type,channel_id FROM log_channels WHERE guild_id=?', guild.id);
  const logMap = new Map(logRows.map(row => [row.log_type, row.channel_id]));
  for (const type of LOG_TYPES) {
    const channelId = logMap.get(type);
    if (!channelId) {
      add(checks, 'medium', 'Logs', 'The ' + type + ' log destination is not configured.', 'Open /logs setup and select a destination channel.');
      continue;
    }
    const channel = guild.channels.cache.get(channelId);
    if (!channel) {
      add(checks, 'high', 'Logs', 'The saved ' + type + ' log channel no longer exists or is inaccessible.', 'Review /logs setup and select a valid text channel.');
      continue;
    }
    if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
      add(checks, 'high', 'Logs', 'DEMON lacks View Channel, Send Messages or Embed Links in the ' + type + ' destination.', 'Adjust the channel permissions manually; DEMON will not overwrite existing permission rules.');
    } else add(checks, 'ok', 'Logs', type + ' logs → #' + channel.name + ' (bot access verified).');
  }

  for (const kind of ['welcome','goodbye']) {
    const config = db.prepare('SELECT channel_id,enabled FROM member_messages WHERE guild_id=? AND message_type=?').get(guild.id, kind);
    if (!config) { add(checks, 'medium', kind, 'No ' + kind + ' message configuration is saved.', 'Open /' + kind + ' setup to configure this feature.'); continue; }
    const channel = guild.channels.cache.get(config.channel_id);
    if (!channel) add(checks, 'high', kind, 'The configured ' + kind + ' channel is missing.', 'Choose a new channel in /' + kind + ' setup.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'high', kind, 'DEMON cannot send ' + kind + ' messages in the configured channel.', 'Review channel permissions manually.');
    else add(checks, 'ok', kind, (config.enabled ? 'Enabled' : 'Disabled') + ' · #' + channel.name);
  }

  const ticket = getRow(db, 'SELECT panel_channel_id,category_id,support_role_id,transcript_channel_id FROM ticket_settings WHERE guild_id=?', guild.id);
  if (!ticket) add(checks, 'medium', 'Tickets', 'Ticket system is not configured.', 'Open /ticket setup to configure its independent control panel.');
  else {
    const panel = guild.channels.cache.get(ticket.panel_channel_id);
    if (!panel) add(checks, 'high', 'Tickets', 'The configured ticket panel channel is missing.', 'Select a valid panel channel in /ticket setup.');
    else if (!hasBotPermissions(panel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'high', 'Tickets', 'DEMON lacks permission to publish the ticket panel.', 'Review the panel channel permissions manually.');
    else add(checks, 'ok', 'Tickets', 'Ticket panel destination exists and bot access is valid.');
    if (ticket.category_id && !guild.channels.cache.has(ticket.category_id)) add(checks, 'medium', 'Tickets', 'The saved ticket category is missing.', 'Choose a new category in /ticket setup or clear the optional category.');
    if (ticket.support_role_id && !guild.roles.cache.has(ticket.support_role_id)) add(checks, 'medium', 'Tickets', 'The saved support role is missing.', 'Choose a valid support role in /ticket setup.');
    if (ticket.transcript_channel_id) {
      const archive = guild.channels.cache.get(ticket.transcript_channel_id);
      if (!archive) add(checks, 'medium', 'Tickets', 'The transcript archive channel is missing.', 'Choose a valid transcript channel in /ticket setup.');
      else if (!hasBotPermissions(archive, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AttachFiles]))
        add(checks, 'medium', 'Tickets', 'DEMON cannot save ticket transcripts in the archive channel.', 'Grant View Channel, Send Messages and Attach Files in the archive channel.');
    }
  }

  const verification = getRow(db, 'SELECT channel_id,verified_role_id,unverified_role_id,log_channel_id,enabled FROM verification_settings WHERE guild_id=?', guild.id);
  if (!verification) add(checks, 'medium', 'Verification', 'Verification is not configured.', 'Open /verification setup to configure the verification panel.');
  else {
    const verifyChannel = guild.channels.cache.get(verification.channel_id);
    if (!verifyChannel) add(checks, 'high', 'Verification', 'The verification channel is missing.', 'Select a valid channel in /verification setup.');
    else if (!hasBotPermissions(verifyChannel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'high', 'Verification', 'DEMON cannot publish the verification panel in its saved channel.', 'Grant View Channel, Send Messages and Embed Links in that channel.');
    const verifiedRole = guild.roles.cache.get(verification.verified_role_id);
    if (!verifiedRole) add(checks, 'high', 'Verification', 'The verified role is missing.', 'Select a valid verified role in /verification setup.');
    else if (verifiedRole.id === guild.id || verifiedRole.managed) add(checks, 'high', 'Verification', 'The configured verified role cannot be assigned by DEMON.', 'Choose a normal, non-managed role.');
    else if (botMember && verifiedRole.position >= botMember.roles.highest.position) add(checks, 'high', 'Verification', 'The verified role is at or above DEMON’s highest role.', 'Move the verified role below DEMON in Server Settings → Roles.');
    if (verification.unverified_role_id) {
      const pendingRole = guild.roles.cache.get(verification.unverified_role_id);
      if (!pendingRole) add(checks, 'medium', 'Verification', 'The unverified role is missing.', 'Review the optional unverified role in /verification setup.');
      else if (pendingRole.id === guild.id || pendingRole.managed || (botMember && pendingRole.position >= botMember.roles.highest.position))
        add(checks, 'medium', 'Verification', 'The unverified role cannot be safely removed by DEMON.', 'Move it below DEMON or clear the optional unverified role.');
    }
    if (verification.log_channel_id) {
      const verifyLog = guild.channels.cache.get(verification.log_channel_id);
      if (!verifyLog) add(checks, 'medium', 'Verification', 'The verification log channel is missing.', 'Choose a valid log channel in /verification setup.');
      else if (!hasBotPermissions(verifyLog, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
        add(checks, 'medium', 'Verification', 'DEMON cannot send verification logs to the saved channel.', 'Review View Channel, Send Messages and Embed Links for DEMON.');
    }
    add(checks, 'ok', 'Verification', 'Verification config exists (' + (verification.enabled ? 'enabled' : 'disabled') + ').');
  }

  const rules = getRow(db, 'SELECT channel_id FROM rules_panels WHERE guild_id=?', guild.id);
  if (rules) {
    const rulesChannel = guild.channels.cache.get(rules.channel_id);
    if (!rulesChannel) add(checks, 'medium', 'Rules', 'The saved rules channel is missing.', 'Open /rules setup and select a valid channel.');
    else if (!hasBotPermissions(rulesChannel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Rules', 'DEMON cannot publish the rules panel in its saved channel.', 'Grant View Channel, Send Messages and Embed Links in that channel.');
    else add(checks, 'ok', 'Rules', 'Rules destination exists and bot access is valid.');
  }

  const suggestion = getRow(db, 'SELECT channel_id FROM suggestion_settings WHERE guild_id=?', guild.id);
  if (suggestion) {
    const channel = guild.channels.cache.get(suggestion.channel_id);
    if (!channel) add(checks, 'medium', 'Community', 'The suggestion channel is missing.', 'Open /community setup and choose a valid suggestion channel.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Community', 'DEMON cannot publish suggestions in the saved channel.', 'Grant View Channel, Send Messages and Embed Links in that channel.');
  }
  const openPolls = getRows(db, "SELECT DISTINCT channel_id FROM community_polls WHERE guild_id=? AND status='open'", guild.id);
  for (const row of openPolls) {
    const channel = guild.channels.cache.get(row.channel_id);
    if (!channel) add(checks, 'medium', 'Community', 'An open poll points to a missing channel.', 'Poll channel ID ' + row.channel_id + ' no longer exists.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Community', 'DEMON cannot access an open poll channel.', 'Review View Channel, Send Messages and Embed Links for DEMON.');
  }
  const publishedEmbeds = getRows(db, 'SELECT DISTINCT published_channel_id FROM embed_templates WHERE guild_id=? AND published_channel_id IS NOT NULL', guild.id);
  for (const row of publishedEmbeds) {
    const channel = guild.channels.cache.get(row.published_channel_id);
    if (!channel) add(checks, 'medium', 'Embeds', 'A published embed points to a missing channel.', 'Review the template and publish it to a valid channel.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Embeds', 'DEMON cannot send embeds to a saved publish channel.', 'Grant View Channel, Send Messages and Embed Links.');
  }

  const autoRole = getRow(db, 'SELECT role_id,enabled FROM auto_roles WHERE guild_id=?', guild.id);
  if (autoRole?.enabled && !client.options?.intents?.has?.(GatewayIntentBits.GuildMembers)) {
    add(checks, 'high', 'Intents', 'Server Members intent is required for AutoRole.', 'New member join events may not be delivered to DEMON.', 'Enable Server Members Intent in the Discord Developer Portal and in DEMON startup intents.');
  }
  if (autoRole?.enabled && guild.roles.cache.has(autoRole.role_id) && botMember &&
      guild.roles.cache.get(autoRole.role_id).position >= botMember.roles.highest.position) {
    add(checks, 'high', 'Roles', 'The enabled AutoRole is at or above DEMON’s highest role.', 'DEMON cannot assign this role to new members.', 'Move the AutoRole below DEMON or select another role in /roles setup.');
  }
  if (autoRole?.enabled && !guild.roles.cache.has(autoRole.role_id)) add(checks, 'high', 'Roles', 'The enabled AutoRole points to a deleted role.', 'Open /roles setup and select a valid AutoRole or disable it.');

  const rolePanels = getRows(db, 'SELECT panel_id,channel_id FROM role_panels WHERE guild_id=?', guild.id);
  for (const panel of rolePanels) {
    const channel = panel.channel_id ? guild.channels.cache.get(panel.channel_id) : null;
    if (panel.channel_id && !channel) add(checks, 'medium', 'Roles', 'Role panel ' + panel.panel_id + ' points to a missing channel.', 'Review the role panel using /roles rolepanel list.');
    else if (channel && !hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Roles', 'DEMON cannot publish or update role panel ' + panel.panel_id + '.', 'Grant View Channel, Send Messages and Embed Links in its channel.');
    const roleRows = db.prepare('SELECT role_id FROM role_panel_roles WHERE guild_id=? AND panel_id=?').all(guild.id, panel.panel_id);
    for (const row of roleRows) {
      const role = guild.roles.cache.get(row.role_id);
      if (!role) add(checks, 'medium', 'Roles', 'A role panel option points to a missing role.', 'Panel ' + panel.panel_id + ' has stale role ID ' + row.role_id + '.');
      else if (botMember && role.position >= botMember.roles.highest.position) add(checks, 'high', 'Roles', 'A role panel option is at or above DEMON’s highest role.', 'Move that self-assignable role below DEMON or remove it from the panel.');
    }
  }

  const reactionRoles = getRows(db, 'SELECT channel_id,role_id FROM reaction_roles WHERE guild_id=?', guild.id);
  if (reactionRoles.length && botMember && !botMember.permissions.has(PermissionsBitField.Flags.ManageRoles))
    add(checks, 'high', 'Roles', 'DEMON lacks Manage Roles for reaction roles.', 'Reaction-role assignments cannot be applied.', 'Grant Manage Roles and keep target roles below DEMON.');
  for (const mapping of reactionRoles) {
    const channel = guild.channels.cache.get(mapping.channel_id);
    const role = guild.roles.cache.get(mapping.role_id);
    if (!channel) add(checks, 'medium', 'Roles', 'A reaction-role mapping points to a missing channel.', 'Review /roles reactionrole list.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory]))
      add(checks, 'medium', 'Roles', 'DEMON cannot read the reaction-role source channel.', 'Grant View Channel and Read Message History.');
    if (!role) add(checks, 'medium', 'Roles', 'A reaction-role mapping points to a missing role.', 'Review /roles reactionrole list.');
    else if (botMember && role.position >= botMember.roles.highest.position) add(checks, 'high', 'Roles', 'A reaction-role target is at or above DEMON’s highest role.', 'Move the role below DEMON or remove the mapping.');
  }

  const starboard = getRow(db, 'SELECT channel_id,enabled FROM starboard_settings WHERE guild_id=?', guild.id);
  if (starboard?.enabled) {
    const channel = guild.channels.cache.get(starboard.channel_id);
    if (!channel) add(checks, 'medium', 'Community', 'The starboard destination is missing.', 'Open /starboard setup and select a valid channel.');
    else if (!hasBotPermissions(channel, botMember, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]))
      add(checks, 'medium', 'Community', 'DEMON cannot publish starboard messages.', 'Grant View Channel, Send Messages and Embed Links in the destination.');
    if (!client.options?.intents?.has?.(GatewayIntentBits.GuildMessageReactions))
      add(checks, 'high', 'Intents', 'Message Reactions intent is required for Starboard.', 'Enable Guild Message Reactions in DEMON startup intents.');
    if (!client.options?.intents?.has?.(GatewayIntentBits.MessageContent))
      add(checks, 'high', 'Intents', 'Message Content intent is required for Starboard previews.', 'Enable Message Content Intent in the Discord Developer Portal and DEMON startup intents.');
  }
  if (reactionRoles.length && !client.options?.intents?.has?.(GatewayIntentBits.GuildMessageReactions))
    add(checks, 'high', 'Intents', 'Message Reactions intent is required for reaction roles.', 'Enable Guild Message Reactions in DEMON startup intents.');

  if (enabledModules.some(key => ['anti_nuke','anti_webhook'].includes(key)) && !client.options?.intents?.has?.(GatewayIntentBits.GuildModeration)) {
    add(checks, 'high', 'Intents', 'Guild Moderation intent is required for audit-log security events.', 'Anti-Nuke and Anti-Webhook audit events may not reach DEMON.', 'Enable Guild Moderation in DEMON startup intents.');
  }
  if (enabledModules.some(key => ['anti_nuke','anti_webhook'].includes(key)) && botMember &&
      !botMember.permissions.has(PermissionsBitField.Flags.ViewAuditLog)) {
    add(checks, 'high', 'Security', 'DEMON lacks View Audit Log.', 'Anti-Nuke and Anti-Webhook audit event detection may not work correctly.', 'Grant View Audit Log to DEMON if these detectors are enabled.');
  }
  if (autoMod?.enabled && botMember && !botMember.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
    add(checks, 'high', 'AutoMod', 'DEMON lacks Manage Messages for AutoMod.', 'Matching messages cannot be removed in channels where this permission is missing.', 'Grant Manage Messages to DEMON or disable filters that require message deletion.');
  }
  if (autoMod?.enabled && botMember) {
    const exemptChannelIds = new Set(getRows(db, "SELECT subject_id FROM automod_exemptions WHERE guild_id=? AND subject_type='channel'", guild.id).map(row => row.subject_id));
    const blockedChannels = [...guild.channels.cache.values()].filter(channel =>
      [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) &&
      !exemptChannelIds.has(channel.id) &&
      !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ManageMessages)
    );
    if (blockedChannels.length) add(checks, 'medium', 'AutoMod', 'AutoMod cannot delete matching messages in ' + blockedChannels.length + ' non-exempt channel(s).', blockedChannels.slice(0, 5).map(channel => '#' + channel.name).join(', '), 'Review channel-specific Manage Messages overwrites for DEMON or add intentional exemptions in /automod setup.');
  }
  if (ticket && botMember && !botMember.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
    add(checks, 'high', 'Tickets', 'DEMON lacks Manage Channels.', 'Ticket channel creation and management may fail.', 'Grant Manage Channels if ticket channel automation is required.');
  }
  if (verification && botMember && !botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    add(checks, 'high', 'Verification', 'DEMON lacks Manage Roles.', 'The bot cannot assign the verified role.', 'Grant Manage Roles and place DEMON above the verified role.');
  }
  if (autoRole?.enabled && botMember && !botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    add(checks, 'high', 'Roles', 'DEMON lacks Manage Roles for AutoRole.', 'New members will not receive the configured role.', 'Grant Manage Roles and keep the AutoRole below DEMON.');
  }

  const protectedRoles = getRows(db, 'SELECT role_id FROM protected_roles WHERE guild_id=?', guild.id);
  for (const row of protectedRoles) if (!guild.roles.cache.has(row.role_id)) {
    add(checks, 'medium', 'Roles', 'A protected-role record points to a deleted role.', 'Saved protected role ID ' + row.role_id + ' is stale.', 'Remove the stale protected-role record in /roles setup.');
  }
  const trustedRoles = getRows(db, "SELECT subject_id FROM whitelist_entries WHERE guild_id=? AND subject_type='role'", guild.id);
  for (const row of trustedRoles) if (!guild.roles.cache.has(row.subject_id)) {
    add(checks, 'medium', 'Whitelist', 'A trusted security role no longer exists.', 'Saved trusted role ID ' + row.subject_id + ' is stale.', 'Remove the stale entry in the matching security setup panel.');
  }
  const trustedChannels = getRows(db, 'SELECT channel_id FROM security_channel_whitelist WHERE guild_id=?', guild.id);
  for (const row of trustedChannels) if (!guild.channels.cache.has(row.channel_id)) {
    add(checks, 'medium', 'Whitelist', 'A trusted security channel no longer exists.', 'Saved trusted channel ID ' + row.channel_id + ' is stale.', 'Remove the stale entry in the matching security setup panel.');
  }
  const exemptions = getRows(db, 'SELECT subject_type,subject_id FROM automod_exemptions WHERE guild_id=?', guild.id);
  for (const row of exemptions) {
    if (row.subject_type === 'channel' && !guild.channels.cache.has(row.subject_id)) add(checks, 'medium', 'AutoMod', 'An exempt channel no longer exists.', 'Saved channel ID ' + row.subject_id + ' is stale.', 'Remove the exemption or select a valid channel.');
    if (row.subject_type === 'role' && !guild.roles.cache.has(row.subject_id)) add(checks, 'medium', 'AutoMod', 'An exempt role no longer exists.', 'Saved role ID ' + row.subject_id + ' is stale.', 'Remove the exemption or select a valid role.');
  }
  const staffRoles = getRows(db, "SELECT subject_id FROM staff_grants WHERE guild_id=? AND grant_type='role'", guild.id);
  for (const row of staffRoles) if (!guild.roles.cache.has(row.subject_id)) {
    add(checks, 'high', 'Permissions', 'A delegated staff role no longer exists.', 'Saved staff access role ID ' + row.subject_id + ' is stale.', 'Only the server owner should remove or replace the stale staff grant.');
  }
  const inviteSettings = getRow(db, 'SELECT enabled FROM invite_tracking_settings WHERE guild_id=?', guild.id);
  if (inviteSettings?.enabled && !client.options?.intents?.has?.(GatewayIntentBits.GuildInvites)) {
    add(checks, 'high', 'Intents', 'Guild Invites intent is required for invite tracking.', 'Invite attribution and tracking updates may not work.', 'Enable Guild Invites in DEMON startup intents.');
  }
  if (logMap.has('voice') && !client.options?.intents?.has?.(GatewayIntentBits.GuildVoiceStates)) {
    add(checks, 'medium', 'Intents', 'Guild Voice States intent is required for voice logs.', 'Voice join/leave/update log events may not be delivered.', 'Enable Guild Voice States in DEMON startup intents.');
  }
  const incidents = db.prepare("SELECT COUNT(*) AS count FROM security_incidents WHERE guild_id=? AND status='open'").get(guild.id)?.count || 0;
  if (incidents) add(checks, 'high', 'Incidents', incidents + ' open security incident(s) need review.', 'Review /security incidents; close only after investigating each incident.');
  else add(checks, 'ok', 'Incidents', 'No open security incidents.');

  const high = checks.filter(item => item.severity === 'high').length;
  const medium = checks.filter(item => item.severity === 'medium').length;
  const passed = checks.filter(item => item.severity === 'ok').length;
  return { checks, summary: { total: checks.length, passed, high, medium, enabledModules: knownEnabled.length, totalModules: MODULES.length, openIncidents: incidents } };
}
