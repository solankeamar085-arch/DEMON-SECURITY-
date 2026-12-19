import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { inspectRole, createRoleService } from '../../services/roles.js';

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('role').setDescription('Inspect, create and protect server roles.')
    .addSubcommand(s => s.setName('info').setDescription('View role details and permission risks.')
      .addRoleOption(o => o.setName('role').setDescription('Role to inspect').setRequired(true)))
    .addSubcommand(s => s.setName('create').setDescription('Create a basic role without privileged permissions.')
      .addStringOption(o => o.setName('name').setDescription('New role name').setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName('color').setDescription('Hex color, e.g. #9f1239').setRequired(false)))
    .addSubcommand(s => s.setName('protect').setDescription('Protect a role from DEMON-managed automatic assignment.')
      .addRoleOption(o => o.setName('role').setDescription('Role to protect').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Why this role is protected').setMaxLength(300)))
    .addSubcommand(s => s.setName('unprotect').setDescription('Remove DEMON protection from a role.')
      .addRoleOption(o => o.setName('role').setDescription('Role to unprotect').setRequired(true)))
    .addSubcommand(s => s.setName('protected').setDescription('List protected roles in this server.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const service = createRoleService(client.database);
    const sub = i.options.getSubcommand();
    if (['protect', 'unprotect', 'protected'].includes(sub) && i.user.id !== i.guild.ownerId) {
      return i.reply({ content: 'Only the server owner can manage the protected-role registry.', ephemeral: true });
    }
    if (sub === 'protected') {
      const rows = service.listProtectedRoles(i.guildId);
      const lines = rows.slice(0, 25).map(row => '• <@&' + row.role_id + '> — ' + row.reason);
      return i.reply({ content: lines.length ? '**DEMON Protected Roles**\n' + lines.join('\n') : 'No protected roles configured.', ephemeral: true, allowedMentions: { parse: [] } });
    }
    if (sub === 'protect' || sub === 'unprotect') {
      const role = i.options.getRole('role', true);
      if (role.id === i.guildId) return i.reply({ content: 'The @everyone role cannot be added to this registry.', ephemeral: true });
      if (sub === 'protect') {
        const reason = i.options.getString('reason') || 'Protected by server owner';
        service.protectRole(i.guildId, role.id, reason, i.user.id);
        return i.reply({ content: 'Protected ' + role + '. DEMON self-service panels, reaction roles, auto-role and temporary-role assignment will refuse this role.', ephemeral: true, allowedMentions: { parse: [] } });
      }
      const removed = service.unprotectRole(i.guildId, role.id, i.user.id);
      return i.reply({ content: removed ? 'Protection removed for ' + role + '.' : 'That role was not protected.', ephemeral: true, allowedMentions: { parse: [] } });
    }
    if (sub === 'info') {
      const role = i.options.getRole('role', true);
      const data = inspectRole(role);
      const risky = data.dangerousPermissions.map(flag => new PermissionsBitField([flag]).toArray()[0]);
      const protectedStatus = service.isRoleProtected(i.guildId, role.id) ? 'YES' : 'NO';
      const embed = new EmbedBuilder().setColor(role.color || 0x9f1239).setTitle('DEMON • Role Inspector')
        .addFields(
          { name: 'Role', value: role.name + ' • ' + role.id },
          { name: 'Position', value: String(role.position), inline: true },
          { name: 'Members', value: String(role.members.size), inline: true },
          { name: 'Managed', value: data.managed ? 'Yes' : 'No', inline: true },
          { name: 'Protected from DEMON automation', value: protectedStatus, inline: true },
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
    const botMember = await i.guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      return i.reply({ content: 'DEMON needs Manage Roles permission.', ephemeral: true });
    }
    const role = await i.guild.roles.create({ name, color, permissions: [], reason: 'Created by DEMON role command' });
    return i.reply({ content: 'Created ' + role + '. It has no permissions by default.', ephemeral: true });
  }
};
