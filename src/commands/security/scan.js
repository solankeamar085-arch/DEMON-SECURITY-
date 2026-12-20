import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { runServerAudit } from '../../services/serverAudit.js';
import { createSecurityService } from '../../services/security.js';
import { scanRolePermissions } from '../../services/permissionSecurity.js';
import { hasInteractionPermission } from '../../services/access.js';

const severityLabel = value => value === 'high' ? '🔴 HIGH' : value === 'medium' ? '🟠 MEDIUM' : '🟢 PASS';

export default {
  category: 'security',
  data: new SlashCommandBuilder().setName('scan').setDescription('Audit server configuration, permissions and saved resource references.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!hasInteractionPermission(i, PermissionsBitField.Flags.ManageGuild, client.database)) return i.reply({ content: 'Only the server owner or a member with Manage Server can run this scan.', ephemeral: true });
    await i.deferReply({ ephemeral: true });
    try {
      const audit = await runServerAudit(i.guild, client);
      const overview = createSecurityService(client.database).getOverview(i.guildId);
      const rolePermissions = scanRolePermissions(i.guild.roles.cache);
      const embed = new EmbedBuilder().setColor((audit.summary.high || rolePermissions.critical || rolePermissions.high) ? 0xdc2626 : (audit.summary.medium || rolePermissions.medium) ? 0xd97706 : 0x16a34a)
        .setTitle('DEMON • Server Configuration Scan')
        .setDescription('Configuration and bot-permission audit. This does not inspect every message/member, perform a malware scan, or guarantee protection.')
        .addFields(
          { name: 'Checks passed', value: String(audit.summary.passed), inline: true },
          { name: 'High priority', value: String(audit.summary.high), inline: true },
          { name: 'Needs review', value: String(audit.summary.medium), inline: true },
          { name: 'Detection modules', value: audit.summary.enabledModules + ' / ' + audit.summary.totalModules, inline: true },
          { name: 'Open incidents', value: String(audit.summary.openIncidents), inline: true },
          { name: 'Recent incident records', value: String(overview.incidents.length), inline: true },
          { name: 'Risky roles', value: String(rolePermissions.flagged), inline: true },
          { name: 'Critical permission roles', value: String(rolePermissions.critical), inline: true }
        );
      const visible = audit.checks.filter(item => item.severity !== 'ok').slice(0, 12);
      const passing = audit.checks.filter(item => item.severity === 'ok').slice(0, 4);
      for (const item of [...visible, ...passing]) {
        embed.addFields({ name: severityLabel(item.severity) + ' • ' + item.area, value: item.message + (item.repair ? '\n' + item.repair : ''), inline: false });
      }
      const riskyRoles = rolePermissions.results.slice(0, 4);
      if (riskyRoles.length) embed.addFields({ name: 'Role permission review', value: riskyRoles.map(row => row.severity.toUpperCase() + ' • <@&' + row.roleId + '> — ' + row.permissions.join(', ')).join('\n').slice(0, 1000) });
      if (!visible.length && !riskyRoles.length) embed.addFields({ name: 'Result', value: 'No configuration issues or selected high-risk role permissions were detected in the checks performed.' });
      embed.setFooter({ text: audit.checks.length + ' checks performed • Run /fix to review safe cleanup actions' }).setTimestamp();
      await i.editReply({ embeds: [embed] });
    } catch (error) {
      client.logger.error('Server configuration scan failed', { guildId: i.guildId, error: error.message });
      await i.editReply('The configuration scan could not finish. Check the bot logs and try again.');
    }
  }
};
