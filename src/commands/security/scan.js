import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { createSecurityService } from '../../services/security.js';

export default {
  category: 'security',
  data: new SlashCommandBuilder().setName('scan').setDescription('Run a configuration and recent-incident scan.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const service = createSecurityService(client.database);
    const overview = service.getOverview(i.guildId);
    const enabled = overview.modules.filter(m => m.enabled).length;
    const critical = overview.incidents.filter(row => row.severity === 'critical' || row.severity === 'high').length;
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Security Scan')
      .setDescription('Configuration review only. This scan does not inspect every server object or guarantee protection.')
      .addFields(
        { name: 'Modules enabled', value: `${enabled} / ${overview.modules.length}`, inline: true },
        { name: 'Recent incidents', value: String(overview.incidents.length), inline: true },
        { name: 'High / Critical', value: String(critical), inline: true },
        { name: 'Recommendation', value: enabled ? 'Review enabled modules and incident history.' : 'Enable the protection modules your server needs.' }
      ).setTimestamp();
    await i.reply({ embeds: [embed], ephemeral: true });
  }
};
