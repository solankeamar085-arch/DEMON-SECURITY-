import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { inspectRole } from '../../services/roles.js';

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('role').setDescription('Inspect and manage server roles.')
    .addSubcommand(s => s.setName('info').setDescription('View role details and permission risks.')
      .addRoleOption(o => o.setName('role').setDescription('Role to inspect').setRequired(true)))
    .addSubcommand(s => s.setName('create').setDescription('Create a basic role without privileged permissions.')
      .addStringOption(o => o.setName('name').setDescription('New role name').setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName('color').setDescription('Hex color, e.g. #9f1239').setRequired(false))),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (i.options.getSubcommand() === 'info') {
      const role = i.options.getRole('role', true);
      const data = inspectRole(role);
      const risky = data.dangerousPermissions.map(flag => new PermissionsBitField([flag]).toArray()[0]);
      const embed = new EmbedBuilder().setColor(role.color || 0x9f1239).setTitle('DEMON • Role Inspector')
        .addFields(
          { name: 'Role', value: role.name + ' • ' + role.id },
          { name: 'Position', value: String(role.position), inline: true },
          { name: 'Members', value: String(role.members.size), inline: true },
          { name: 'Managed', value: data.managed ? 'Yes' : 'No', inline: true },
          { name: 'High-risk permissions', value: risky.join(', ') || 'None detected' }
        ).setTimestamp();
      return i.reply({ embeds: [embed], ephemeral: true });
    }
    if (!i.memberPermissions.has(PermissionsBitField.Flags.ManageRoles)) {
      return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    }
    const name = i.options.getString('name', true).trim();
    const colorInput = i.options.getString('color');
    let color;
    if (colorInput) {
      if (!/^#?[0-9a-fA-F]{6}$/.test(colorInput)) return i.reply({ content: 'Color must be a 6-digit hex value, e.g. #9f1239.', ephemeral: true });
      color = Number.parseInt(colorInput.replace('#', ''), 16);
    }
    if (!i.guild.members.me.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      return i.reply({ content: 'DEMON needs Manage Roles permission.', ephemeral: true });
    }
    const role = await i.guild.roles.create({ name, color, permissions: [], reason: 'Created by DEMON role command' });
    return i.reply({ content: 'Created ' + role + '. It has no permissions by default.', ephemeral: true });
  }
};
