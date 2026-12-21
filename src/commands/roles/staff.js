import { SlashCommandBuilder } from 'discord.js';
import { buildStaffSetupPanel } from '../../services/staffSetupPanel.js';

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('staff').setDescription('Manage DEMON staff access grants.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the Staff Access Control Center.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (i.user.id !== i.guild.ownerId) return i.reply({ content: 'Only the server owner can manage DEMON staff access.', ephemeral: true });
    return i.reply(buildStaffSetupPanel(i, client));
  }
};
