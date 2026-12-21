import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { buildLogsSetupPanel } from '../../services/logSetupPanel.js';
import { hasInteractionPermission } from '../../services/access.js';

export default {
  category: 'general',
  data: new SlashCommandBuilder()
    .setName('logs')
    .setDescription('Configure this server log channels.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the Logs Control Center.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!hasInteractionPermission(i, PermissionsBitField.Flags.ManageGuild, client.database)) {
      return i.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    }
    return i.reply(buildLogsSetupPanel(i, client));
  }
};
