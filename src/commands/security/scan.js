import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { collectConfigurationFindings } from '../../services/configurationAudit.js';

const ICON = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵', info: '⚪' };

export default {
  category: 'security',
  data: new SlashCommandBuilder()
    .setName('scan')
    .setDescription('Audit saved feature configuration, channel/role references and bot permissions.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    await i.deferReply({ ephemeral: true });
    try {
      await Promise.all([i.guild.channels.fetch(), i.guild.roles.fetch()]);
      const botMember = await i.guild.members.fetchMe();
      const report = collectConfigurationFindings({ db: client.database, guild: i.guild, botMember });
      const counts = report.findings.reduce((out, item) => {
        out[item.severity] = (out[item.severity] || 0) + 1;
        return out;
      }, {});
      const high = (counts.critical || 0) + (counts.high || 0);
      const lines = report.findings.slice(0, 12).map(item =>
        (ICON[item.severity] || '•') + ' **' + item.title + '**\n' + item.detail + '\n_Recommended:_ ' + item.action
      );
      const embed = new EmbedBuilder()
        .setColor(high ? 0xdc2626 : (counts.medium ? 0xd97706 : 0x16a34a))
        .setTitle('DEMON • Server Configuration Audit')
        .setDescription('This audit checks saved DEMON configuration references and the bot\'s current permissions. It does not inspect every message/member/server object or guarantee protection.')
        .addFields(
          { name: 'Security modules', value: report.enabledModules + ' / ' + report.moduleCount + ' enabled', inline: true },
          { name: 'Open incidents', value: String(report.openIncidents), inline: true },
          { name: 'Saved backups', value: String(report.backups), inline: true },
          { name: 'Findings', value: '🔴 ' + (counts.critical || 0) + ' Critical · 🟠 ' + (counts.high || 0) + ' High\n🟡 ' + (counts.medium || 0) + ' Medium · ⚪ ' + (counts.info || 0) + ' Info' }
        )
        .setFooter({ text: 'Showing ' + Math.min(12, report.findings.length) + ' of ' + report.findings.length + ' findings • ' + i.guild.name })
        .setTimestamp(new Date(report.scannedAt));
      if (lines.length) embed.addFields({ name: 'Recommended actions', value: lines.join('\n\n').slice(0, 1024) });
      else embed.addFields({ name: 'Result', value: 'No configuration-reference or bot-permission issues were found by these checks.' });
      await i.editReply({ embeds: [embed] });
    } catch (error) {
      client.logger.error('Configuration audit failed', { guildId: i.guildId, error: error.message });
      await i.editReply('The configuration audit could not finish. Check the bot database and server access, then run /scan again.');
    }
  }
};
