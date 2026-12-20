import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { createSecurityService } from '../../services/security.js';
import { hasInteractionPermission } from '../../services/access.js';
import { sendGuildLog } from '../../services/logChannels.js';

const choices = [
  ['Anti-Nuke', 'anti_nuke'], ['Anti-Raid', 'anti_raid'], ['Anti-Bot', 'anti_bot'],
  ['Anti-Spam', 'anti_spam'], ['Anti-Link', 'anti_link'], ['Anti-Phishing', 'anti_phishing'],
  ['Anti-Webhook', 'anti_webhook'], ['Anti-Mass Mention', 'anti_mass_mention'],
  ['Anti-Everyone/Here', 'anti_everyone'], ['Anti-Alt', 'anti_alt']
];
const canManage = (i, client) => hasInteractionPermission(i, PermissionsBitField.Flags.ManageGuild, client.database);

export default {
  category: 'security',
  data: new SlashCommandBuilder().setName('security').setDescription('Configure and inspect DEMON security modules.')
    .addSubcommand(s => s.setName('status').setDescription('View enabled modules and recent incidents.'))
    .addSubcommand(s => s.setName('module').setDescription('Enable or disable a detection module.')
      .addStringOption(o => o.setName('name').setDescription('Security module').setRequired(true)
        .addChoices(...choices.map(([name, value]) => ({ name, value }))))
      .addBooleanOption(o => o.setName('enabled').setDescription('Enable this module').setRequired(true)))
    .addSubcommand(s => s.setName('incidents').setDescription('Review recent security incidents.')
      .addStringOption(o => o.setName('status').setDescription('Incident status')
        .addChoices({ name: 'Open', value: 'open' }, { name: 'Closed', value: 'closed' }, { name: 'All', value: 'all' }))
      .addIntegerOption(o => o.setName('limit').setDescription('Number of incidents').setMinValue(1).setMaxValue(25)))
    .addSubcommand(s => s.setName('incident-close').setDescription('Mark an incident reviewed and closed.')
      .addIntegerOption(o => o.setName('id').setDescription('Incident ID').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('whitelist-add').setDescription('Trust a user or role for selected security detections.')
      .addStringOption(o => o.setName('module').setDescription('Module scope').setRequired(true).addChoices({name:'All security modules',value:'all'}, ...choices.map(([name,value])=>({name,value}))))
      .addUserOption(o => o.setName('user').setDescription('Trusted user'))
      .addRoleOption(o => o.setName('role').setDescription('Trusted role')))
    .addSubcommand(s => s.setName('whitelist-remove').setDescription('Remove a trusted user or role.')
      .addStringOption(o => o.setName('module').setDescription('Module scope').setRequired(true).addChoices({name:'All security modules',value:'all'}, ...choices.map(([name,value])=>({name,value}))))
      .addUserOption(o => o.setName('user').setDescription('User to remove'))
      .addRoleOption(o => o.setName('role').setDescription('Role to remove')))
    .addSubcommand(s => s.setName('whitelist-list').setDescription('List trusted users and roles.')
      .addStringOption(o => o.setName('module').setDescription('Filter by module').addChoices({name:'All security modules',value:'all'}, ...choices.map(([name,value])=>({name,value})))))
    .addSubcommand(s => s.setName('nuke-config').setDescription('Configure suspicious administrator activity thresholds.')
      .addIntegerOption(o => o.setName('threshold').setDescription('Sensitive audit actions before alert (2–15)').setMinValue(2).setMaxValue(15).setRequired(true))
      .addIntegerOption(o => o.setName('window_seconds').setDescription('Detection window (5–60 seconds)').setMinValue(5).setMaxValue(60).setRequired(true)))
    .addSubcommand(s => s.setName('raid-config').setDescription('Set this server anti-raid detection thresholds.')
      .addIntegerOption(o => o.setName('threshold').setDescription('Joins that trigger an alert (3–30)').setMinValue(3).setMaxValue(30).setRequired(true))
      .addIntegerOption(o => o.setName('window_seconds').setDescription('Join detection window (5–120 seconds)').setMinValue(5).setMaxValue(120).setRequired(true))
      .addIntegerOption(o => o.setName('min_account_age_hours').setDescription('Flag accounts younger than this (0–720 hours)').setMinValue(0).setMaxValue(720).setRequired(true))),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const service = createSecurityService(client.database);
    const sub = i.options.getSubcommand();

    if (sub === 'status' && !canManage(i, client)) {
      return i.reply({ content: 'Manage Server or server-owner access is required to view the security status and recent incidents.', ephemeral: true });
    }

    if (sub === 'whitelist-add' || sub === 'whitelist-remove') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required to manage the security whitelist.', ephemeral: true });
      const user = i.options.getUser('user');
      const role = i.options.getRole('role');
      if (Boolean(user) === Boolean(role)) return i.reply({ content: 'Choose exactly one user or one role.', ephemeral: true });
      if (role?.id === i.guildId) return i.reply({ content: 'The @everyone role cannot be added to the trusted security list.', ephemeral: true });
      if (sub === 'whitelist-add' && role?.managed) return i.reply({ content: 'Managed integration roles cannot be added to the trusted security list. Choose a normal server role.', ephemeral: true });
      const subjectId = user?.id || role.id;
      const subjectType = user ? 'user' : 'role';
      const moduleKey = i.options.getString('module', true);
      const changed = sub === 'whitelist-add'
        ? service.addWhitelist(i.guildId, subjectId, subjectType, moduleKey, i.user.id)
        : service.removeWhitelist(i.guildId, subjectId, subjectType, moduleKey, i.user.id);
      const action = sub === 'whitelist-add' ? 'added to' : 'removed from';
      return i.reply({
        content: changed
          ? (user ? '<@' + user.id + '>' : '<@&' + role.id + '>') + ' ' + action + ' the **' + moduleKey + '** security whitelist.'
          : 'No change: this exact whitelist entry already exists or was not found.',
        ephemeral: true,
        allowedMentions: { parse: [] }
      });
    }

    if (sub === 'whitelist-list') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required to view the security whitelist.', ephemeral: true });
      const moduleKey = i.options.getString('module') || 'all';
      const rows = service.listWhitelist(i.guildId, { moduleKey, limit: 25 });
      const description = rows.length
        ? rows.map(row => (row.subject_type === 'user' ? '<@' + row.subject_id + '>' : '<@&' + row.subject_id + '>') + ' • **' + row.module_key + '**').join('\n').slice(0, 3900)
        : 'No trusted entries found for this filter.';
      const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Trusted Security List')
        .setDescription(description).setFooter({ text: 'Guild-scoped • Up to 25 entries shown' }).setTimestamp();
      return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }

    if (sub === 'nuke-config') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required to change Anti-Nuke settings.', ephemeral: true });
      const config = service.setNukeConfig(i.guildId, {
        threshold: i.options.getInteger('threshold', true),
        windowSeconds: i.options.getInteger('window_seconds', true)
      }, i.user.id);
      return i.reply({
        content: '**DEMON • Anti-Nuke Configuration Saved**\n' +
          'Sensitive audit actions: **' + config.threshold + '**\n' +
          'Detection window: **' + config.windowSeconds + ' seconds**\n\n' +
          'Enable Anti-Nuke with `/security module`. Detection creates incidents and alerts only; no automatic ban, kick, role removal or channel rollback is performed.',
        ephemeral: true
      });
    }

    if (sub === 'raid-config') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required to change Anti-Raid settings.', ephemeral: true });
      const config = service.setRaidConfig(i.guildId, {
        threshold: i.options.getInteger('threshold', true),
        windowSeconds: i.options.getInteger('window_seconds', true),
        minAccountAgeHours: i.options.getInteger('min_account_age_hours', true)
      }, i.user.id);
      return i.reply({
        content: '**DEMON • Anti-Raid Configuration Saved**\n' +
          'Join threshold: **' + config.threshold + '**\n' +
          'Time window: **' + config.windowSeconds + ' seconds**\n' +
          'New-account signal: **under ' + config.minAccountAgeHours + ' hours**\n\n' +
          'Enable with `/security module` and choose Anti-Raid. Alerts are detection-only; no automatic member action is taken.',
        ephemeral: true
      });
    }

    if (sub === 'module') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required.', ephemeral: true });
      const name = i.options.getString('name', true);
      const enabled = i.options.getBoolean('enabled', true);
      if (enabled && ['anti_nuke', 'anti_webhook'].includes(name) &&
          i.guild?.members?.me?.permissions?.has(PermissionsBitField.Flags.ViewAuditLog) !== true) {
        return i.reply({
          content: 'DEMON needs the **View Audit Log** permission before Anti-Nuke or Anti-Webhook can be enabled. Grant the permission, then try again.',
          ephemeral: true
        });
      }
      service.setModule(i.guildId, name, enabled, i.user.id);
      return i.reply({ content: '**' + name + '** is now **' + (enabled ? 'ENABLED' : 'DISABLED') + '**. This controls detection listeners only; it does not enable automatic punishment.', ephemeral: true });
    }

    if (sub === 'incidents') {
      if (!canManage(i, client)) return i.reply({ content: 'Manage Server or server-owner access is required to review security incidents.', ephemeral: true });
      const rows = service.listIncidents(i.guildId, { status: i.options.getString('status') || 'open', limit: i.options.getInteger('limit') || 10 });
      const desc = rows.length
        ? rows.map(r => '**#' + r.id + ' • ' + r.severity.toUpperCase() + ' • ' + r.status.toUpperCase() + '**\n' +
          r.incident_type + ' • <t:' + Math.floor(new Date(r.created_at + ' UTC').getTime() / 1000) + ':R>' +
          (r.actor_id ? '\nActor: <@' + r.actor_id + '>' : '')).join('\n\n').slice(0, 3900)
        : 'No incidents match this filter.';
      const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Security Incidents')
        .setDescription(desc).setFooter({ text: 'Incident review only • No automatic punishment' }).setTimestamp();
      return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }

    if (sub === 'incident-close') {
      if (!canManage(i, client)) return i.reply({ content: 'Only the server owner or a member with Manage Server can close incidents.', ephemeral: true });
      const id = i.options.getInteger('id', true);
      if (!service.closeIncident(i.guildId, id, i.user.id)) return i.reply({ content: 'Incident not found in this server, or it is already closed.', ephemeral: true });
      await sendGuildLog(client, i.guildId, 'security', {
        content: 'Security incident #' + id + ' marked reviewed/closed by <@' + i.user.id + '>.',
        allowedMentions: { users: [i.user.id] }
      });
      return i.reply({ content: 'Security incident **#' + id + '** marked reviewed and closed. No moderation or server changes were performed.', ephemeral: true });
    }

    const raidConfig = service.getRaidConfig(i.guildId);
    const nukeConfig = service.getNukeConfig(i.guildId);
    const overview = service.getOverview(i.guildId);
    const enabled = overview.modules.filter(m => m.enabled).map(m => m.key.replaceAll('_', ' '));
    const recent = overview.incidents.slice(0, 5).map(r => '#' + r.id + ' • **' + r.severity.toUpperCase() + '** • ' + r.incident_type + ' • ' + r.status).join('\n');
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Security Center').addFields(
      { name: 'Enabled modules (' + enabled.length + '/' + overview.modules.length + ')', value: enabled.length ? enabled.join(', ') : 'No modules enabled yet.' },
      { name: 'Anti-Nuke settings', value: nukeConfig.threshold + ' sensitive actions / ' + nukeConfig.windowSeconds + 's' },
      { name: 'Anti-Raid settings', value: raidConfig.threshold + ' joins / ' + raidConfig.windowSeconds + 's • account age under ' + raidConfig.minAccountAgeHours + 'h' },
      { name: 'Recent incidents', value: recent || 'No incidents recorded.' }
    ).setFooter({ text: 'Detection and incident recording • Per-server settings' }).setTimestamp();
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
