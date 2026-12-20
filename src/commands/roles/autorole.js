import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { createAutoRoleService } from '../../services/autoRoles.js';
import { isSelfAssignableRole, canManageRoleTarget } from '../../services/rolePanels.js';
import { buildAutoRoleSetupPanel } from '../../services/autoRoleSetupPanel.js';

const MANAGE = PermissionsBitField.Flags.ManageRoles;

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('autorole').setDescription('Configure the automatic role for new members.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the independent AutoRole Control Center.'))
    .addSubcommand(s => s.setName('set').setDescription('Set the role for new members.')
      .addRoleOption(o => o.setName('role').setDescription('Safe role to assign').setRequired(true)))
    .addSubcommand(s => s.setName('disable').setDescription('Disable automatic role assignment.'))
    .addSubcommand(s => s.setName('status').setDescription('View automatic role settings.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions.has(MANAGE)) return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    const sub = i.options.getSubcommand();
    if (sub === 'setup') return i.reply(buildAutoRoleSetupPanel(i, client));
    const service = createAutoRoleService(client.database);
    if (sub === 'set') {
      const role = i.options.getRole('role', true);
      const botMember = await i.guild.members.fetchMe();
      if (!botMember.permissions.has(MANAGE)) return i.reply({ content: 'DEMON needs Manage Roles permission before Auto Role can be enabled.', ephemeral: true });
      const actor = await i.guild.members.fetch(i.user.id);
      if (!canManageRoleTarget(role, actor)) return i.reply({ content: 'You cannot configure a role at or above your highest role.', ephemeral: true });
      if (!isSelfAssignableRole(role, botMember, client.database)) return i.reply({ content: 'That role is unsafe for automatic assignment or is above the bot role.', ephemeral: true });
      service.set(i.guildId, role.id, i.user.id);
      return i.reply({ content: `Auto Role enabled. New members will receive ${role}.`, ephemeral: true });
    }
    if (sub === 'disable') {
      service.disable(i.guildId);
      return i.reply({ content: 'Auto Role disabled.', ephemeral: true });
    }
    const config = service.get(i.guildId);
    const role = config ? await i.guild.roles.fetch(config.role_id).catch(() => null) : null;
    return i.reply({ content: config ? `Auto Role: ${config.enabled ? 'ENABLED' : 'DISABLED'}\nRole: ${role ? role.toString() : 'Role deleted'}` : 'Auto Role is not configured.', ephemeral: true });
  }
};
