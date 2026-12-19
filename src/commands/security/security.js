import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { createSecurityService } from '../../services/security.js';

const choices = [
  ['Anti-Nuke', 'anti_nuke'], ['Anti-Raid', 'anti_raid'], ['Anti-Bot', 'anti_bot'],
  ['Anti-Spam', 'anti_spam'], ['Anti-Link', 'anti_link'], ['Anti-Phishing', 'anti_phishing'],
  ['Anti-Webhook', 'anti_webhook'], ['Anti-Mass Mention', 'anti_mass_mention'],
  ['Anti-Everyone/Here', 'anti_everyone'], ['Anti-Alt', 'anti_alt'], ['Anti-Scam', 'anti_scam']
];

export default {
  category: 'security',
  data: new SlashCommandBuilder().setName('security').setDescription('Configure and inspect DEMON security modules.')
    .addSubcommand(s => s.setName('status').setDescription('View security module status and recent incidents.'))
    .addSubcommand(s => s.setName('module').setDescription('Enable or disable a security module.')
      .addStringOption(o => o.setName('name').setDescription('Security module').setRequired(true)
        .addChoices(...choices.map(([name, value]) => ({ name, value }))))
      .addBooleanOption(o => o.setName('enabled').setDescription('Enable this module').setRequired(true))),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const service = createSecurityService(client.database);
    if (i.options.getSubcommand() === 'module') {
      if (!i.memberPermissions.has(PermissionsBitField.Flags.ManageGuild) && i.user.id !== i.guild.ownerId) {
        return i.reply({ content: 'You need Manage Server permission to change security settings.', ephemeral: true });
      }
      const name = i.options.getString('name', true);
      const enabled = i.options.getBoolean('enabled', true);
      service.setModule(i.guildId, name, enabled, i.user.id);
      return i.reply({ content: `**${name}** is now **${enabled ? 'ENABLED' : 'DISABLED'}**. Detection is active only for implemented listeners; this setting does not promise automatic punishment.`, ephemeral: true });
    }
    const overview = service.getOverview(i.guildId);
    const enabled = overview.modules.filter(m => m.enabled).map(m => m.key.replaceAll('_', ' '));
    const recent = overview.incidents.slice(0, 5).map(row => `#${row.id} • **${row.severity.toUpperCase()}** • ${row.incident_type}`).join('\n');
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Security Center')
      .addFields(
        { name: `Enabled modules (${enabled.length}/${overview.modules.length})`, value: enabled.length ? enabled.join(', ') : 'No modules enabled yet.' },
        { name: 'Recent incidents', value: recent || 'No incidents recorded.' }
      ).setFooter({ text: 'Detection and incident recording • Per-server settings' }).setTimestamp();
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
