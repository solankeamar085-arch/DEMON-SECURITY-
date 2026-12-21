import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { buildAutoRoleSetupPanel } from '../../services/autoRoleSetupPanel.js';

const MANAGE = PermissionsBitField.Flags.ManageRoles;

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('autorole').setDescription('Configure the automatic role for new members.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the AutoRole Control Center.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions?.has(MANAGE)) return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    return i.reply(buildAutoRoleSetupPanel(i, client));
  }
};
