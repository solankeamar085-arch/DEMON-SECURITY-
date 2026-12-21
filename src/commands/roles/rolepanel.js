import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { buildRolePanelSetupPanel } from '../../services/rolePanelSetupPanel.js';

const manage = PermissionsBitField.Flags.ManageRoles;

export default {
  category: 'roles',
  data: new SlashCommandBuilder()
    .setName('rolepanel')
    .setDescription('Create and publish safe self-service role panels.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the independent Role Panel Control Center.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions?.has(manage)) return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    return i.reply(buildRolePanelSetupPanel(i, client));
  }
};
