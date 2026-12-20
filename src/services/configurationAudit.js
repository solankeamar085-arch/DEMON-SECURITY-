import { PermissionsBitField, ChannelType } from 'discord.js';

export const AUDIT_MODULES = [
  'anti_nuke','anti_raid','anti_bot','anti_spam','anti_link',
  'anti_phishing','anti_webhook','anti_mass_mention','anti_everyone','anti_alt'
];
export const AUDIT_LOG_TYPES = ['security','moderation','members','messages','roles','channels','voice','tickets'];

const CHANNEL_FLAGS = [
  ['ManageChannels', PermissionsBitField.Flags.ManageChannels, 'Channel creation and setup'],
  ['ManageRoles', PermissionsBitField.Flags.ManageRoles, 'Role assignment and role setup'],
  ['ManageMessages', PermissionsBitField.Flags.ManageMessages, 'Message moderation and AutoMod cleanup'],
  ['ViewAuditLog', PermissionsBitField.Flags.ViewAuditLog, 'Audit-log based security detection'],
  ['BanMembers', PermissionsBitField.Flags.BanMembers, 'Ban moderation action'],
  ['KickMembers', PermissionsBitField.Flags.KickMembers, 'Kick moderation action'],
  ['ModerateMembers', PermissionsBitField.Flags.ModerateMembers, 'Timeout moderation action'],
  ['SendMessages', PermissionsBitField.Flags.SendMessages, 'Send configured messages and logs'],
  ['EmbedLinks', PermissionsBitField.Flags.EmbedLinks, 'Send embeds and rich logs'],
  ['ReadMessageHistory', PermissionsBitField.Flags.ReadMessageHistory, 'Read channel history']
];

function add(findings, severity, code, title, detail, action) {
  findings.push({ severity, code, title, detail, action });
}
function channelFinding(findings, guild, id, label, requiredType = null) {
  if (!id) return;
  const channel = guild.channels.cache.get(id);
  if (!channel) {
    add(findings, 'high', 'missing_channel', label + ' channel is missing', 'Saved channel ID ' + id + ' no longer exists or is unavailable.', 'Open the feature setup panel and select a valid channel.');
    return;
  }
  if (requiredType !== null && channel.type !== requiredType) {
    add(findings, 'medium', 'wrong_channel_type', label + ' channel has the wrong type', 'The saved destination is not a supported text channel.', 'Choose a standard text channel in that feature setup panel.');
  }
}
function roleFinding(findings, guild, id, label) {
  if (!id) return;
  if (!guild.roles.cache.has(id)) add(findings, 'high', 'missing_role', label + ' role is missing', 'Saved role ID ' + id + ' no longer exists.', 'Open the relevant setup panel and select a valid role.');
}

export function collectConfigurationFindings({ db, guild, botMember }) {
  if (!db || !guild) throw new TypeError('Database and guild are required.');
  const findings = [];
  const guildId = guild.id;
  const rows = table => db.prepare('SELECT * FROM ' + table + ' WHERE guild_id = ?').all(guildId);

  const moduleRows = rows('guild_module_settings');
  const enabledModules = new Set(moduleRows.filter(row => row.enabled).map(row => row.module_key));
  for (const key of AUDIT_MODULES) {
    if (!enabledModules.has(key)) add(findings, 'info', 'module_disabled', key.replaceAll('_',' ') + ' is disabled', 'This protection module is not enabled for this server.', 'Review the dedicated /' + key.replaceAll('_','') + ' setup panel if this protection is required.');
  }

  for (const row of rows('log_channels')) channelFinding(findings, guild, row.channel_id, row.log_type + ' logs', ChannelType.GuildText);
  const logRows = rows('log_channels');
  for (const type of AUDIT_LOG_TYPES) {
    if (!logRows.some(row => row.log_type === type)) add(findings, 'info', 'log_unconfigured', type + ' logs are not configured', 'No destination is saved for this log category.', 'Open /logs setup and select a destination channel.');
  }

  for (const row of rows('member_messages')) channelFinding(findings, guild, row.channel_id, row.message_type, ChannelType.GuildText);
  for (const row of rows('ticket_settings')) {
    channelFinding(findings, guild, row.panel_channel_id, 'Ticket panel', ChannelType.GuildText);
    channelFinding(findings, guild, row.transcript_channel_id, 'Ticket transcript archive', ChannelType.GuildText);
    if (row.category_id && !guild.channels.cache.has(row.category_id)) add(findings, 'medium', 'missing_ticket_category', 'Ticket category is missing', 'The saved category no longer exists.', 'Open /ticket setup and choose another category.');
    roleFinding(findings, guild, row.support_role_id, 'Ticket support');
  }
  for (const row of rows('verification_settings')) {
    channelFinding(findings, guild, row.channel_id, 'Verification', ChannelType.GuildText);
    channelFinding(findings, guild, row.log_channel_id, 'Verification log', ChannelType.GuildText);
    roleFinding(findings, guild, row.verified_role_id, 'Verified');
    roleFinding(findings, guild, row.unverified_role_id, 'Unverified');
    if (row.verified_role_id && botMember && guild.roles.cache.has(row.verified_role_id) && guild.roles.cache.get(row.verified_role_id).position >= botMember.roles.highest.position) {
      add(findings, 'high', 'verification_role_hierarchy', 'Verified role is above DEMON', 'The bot cannot assign a role at or above its highest role.', 'Move the verified role below DEMON in Server Settings → Roles.');
    }
  }
  for (const row of rows('rules_panels')) channelFinding(findings, guild, row.channel_id, 'Rules', ChannelType.GuildText);
  for (const row of rows('suggestion_settings')) channelFinding(findings, guild, row.channel_id, 'Suggestions', ChannelType.GuildText);
  for (const row of rows('auto_roles')) {
    if (row.enabled) {
      roleFinding(findings, guild, row.role_id, 'AutoRole');
      const role = guild.roles.cache.get(row.role_id);
      if (role && botMember && role.position >= botMember.roles.highest.position) add(findings, 'high', 'autorole_hierarchy', 'AutoRole is above DEMON', 'The bot cannot assign this role to new members.', 'Move the AutoRole below DEMON or select another role in /roles setup.');
    }
  }
  for (const row of rows('protected_roles')) roleFinding(findings, guild, row.role_id, 'Protected');
  for (const row of rows('role_panels')) {
    channelFinding(findings, guild, row.channel_id, 'Role panel', ChannelType.GuildText);
    const roleRows = db.prepare('SELECT role_id FROM role_panel_roles WHERE guild_id = ? AND panel_id = ?').all(guildId, row.panel_id);
    for (const role of roleRows) roleFinding(findings, guild, role.role_id, 'Role panel option');
  }
  for (const row of rows('reaction_roles')) {
    channelFinding(findings, guild, row.channel_id, 'Reaction role', ChannelType.GuildText);
    roleFinding(findings, guild, row.role_id, 'Reaction role target');
  }
  for (const row of rows('starboard_settings')) if (row.enabled) channelFinding(findings, guild, row.channel_id, 'Starboard', ChannelType.GuildText);

  if (botMember) {
    const missing = CHANNEL_FLAGS.filter(([, flag]) => !botMember.permissions.has(flag));
    for (const [name, , purpose] of missing) add(findings, name === 'ViewAuditLog' ? 'high' : 'medium', 'bot_permission_missing', 'DEMON is missing ' + name, purpose + ' may not work until this permission is granted.', 'Review the bot role permissions and grant only the permission needed for enabled features.');
  } else {
    add(findings, 'medium', 'bot_member_unavailable', 'Could not inspect DEMON permissions', 'The bot member object was not available during this scan.', 'Run /scan again after the bot has joined and cached the server.');
  }

  const incidents = db.prepare("SELECT severity, COUNT(*) AS count FROM security_incidents WHERE guild_id = ? AND status = 'open' GROUP BY severity").all(guildId);
  const incidentCount = incidents.reduce((sum, row) => sum + row.count, 0);
  const backup = db.prepare('SELECT COUNT(*) AS count FROM guild_backups WHERE guild_id = ?').get(guildId)?.count ?? 0;
  if (!backup) add(findings, 'medium', 'no_backup', 'No configuration backup found', 'DEMON has no saved configuration snapshot for this server.', 'Open /backup setup and create a backup. Keep a separate hosting/database backup too.');
  return {
    findings,
    enabledModules: enabledModules.size,
    moduleCount: AUDIT_MODULES.length,
    openIncidents: incidentCount,
    incidentsBySeverity: incidents,
    backups: backup,
    scannedAt: new Date().toISOString()
  };
}
