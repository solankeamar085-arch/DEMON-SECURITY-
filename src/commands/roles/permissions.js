import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { scanRolePermissions } from '../../services/permissionSecurity.js';

const COLORS = { critical: 0x7f1d1d, high: 0xdc2626, medium: 0xd97706, low: 0x64748b };

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('permissions').setDescription('Scan server roles for high-risk permissions.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageRoles),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions?.has(PermissionsBitField.Flags.ManageRoles) && i.user.id !== i.guild.ownerId) {
      return i.reply({ content: 'You need Manage Roles permission to run this scan.', ephemeral: true });
    }
    await i.deferReply({ ephemeral: true });
    await i.guild.roles.fetch();
    const report = scanRolePermissions(i.guild.roles.cache);
    const lines = report.results.slice(0, 18).map(row =>
      '**' + row.severity.toUpperCase() + '** • <@&' + row.roleId + '>\n' +
      row.permissions.join(', ') + ' • Position ' + row.position
    );
    const embed = new EmbedBuilder()
      .setColor(report.critical ? COLORS.critical : report.high ? COLORS.high : report.medium ? COLORS.medium : 0x9f1239)
      .setTitle('DEMON • Permission Risk Scan')
      .setDescription(lines.join('\n\n') || 'No selected high-risk permissions were found.')
      .addFields(
        { name: 'Roles scanned', value: String(report.scanned), inline: true },
        { name: 'Flagged', value: String(report.flagged), inline: true },
        { name: 'Critical / High', value: report.critical + ' / ' + report.high, inline: true },
        { name: 'Medium / Low', value: report.medium + ' / ' + report.low, inline: true }
      )
      .setFooter({ text: 'Read-only scan • Includes @everyone • Review findings manually' })
      .setTimestamp();
    await i.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  }
};
