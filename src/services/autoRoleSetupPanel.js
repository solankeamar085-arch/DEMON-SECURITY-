import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, RoleSelectMenuBuilder } from 'discord.js';
import { createAutoRoleService } from './autoRoles.js';
import { isSelfAssignableRole, canManageRoleTarget } from './rolePanels.js';

const PREFIX = 'demon:autorolesetup:';
const MANAGE = PermissionsBitField.Flags.ManageRoles;

function payload(i, client, notice = '') {
  const service = createAutoRoleService(client.database);
  const config = service.get(i.guildId);
  const role = config?.role_id ? i.guild.roles.cache.get(config.role_id) : null;
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • AutoRole Control Center')
    .setDescription((notice ? notice + '\n\n' : '') + 'Automatically assign one safe role to members when they join this server. This panel controls only AutoRole.')
    .addFields(
      { name: 'Status', value: config?.enabled ? '🟢 ENABLED' : '⚪ DISABLED', inline: true },
      { name: 'Configured role', value: role ? role.toString() : config?.role_id ? 'Role deleted or not cached' : 'Not configured', inline: true },
      { name: 'Safety', value: 'DEMON checks Manage Roles, role hierarchy, managed roles, protected roles and privileged permissions before assignment.' }
    ).setFooter({ text: i.guild.name + ' • Manage Roles permission required' });
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(PREFIX + 'select').setPlaceholder('Choose the automatic member role').setMinValues(1).setMaxValues(1)),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(PREFIX + 'disable').setLabel('Disable AutoRole').setStyle(ButtonStyle.Danger).setDisabled(!config?.enabled),
        new ButtonBuilder().setCustomId(PREFIX + 'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
      )
    ],
    ephemeral: true
  };
}

export function buildAutoRoleSetupPanel(i, client) { return payload(i, client); }

export async function handleAutoRoleSetupPanel(i, client) {
  if (!i.inGuild() || !i.memberPermissions?.has(MANAGE)) {
    const reply = { content: 'You need Manage Roles permission to use AutoRole setup.', ephemeral: true };
    return i.deferred || i.replied ? i.followUp(reply) : i.reply(reply);
  }
  const service = createAutoRoleService(client.database);
  if (i.isRoleSelectMenu() && i.customId === PREFIX + 'select') {
    const role = await i.guild.roles.fetch(i.values[0]).catch(() => null);
    const [bot, actor] = await Promise.all([i.guild.members.fetchMe(), i.guild.members.fetch(i.user.id)]);
    if (!role || role.guild.id !== i.guildId || !bot.permissions.has(MANAGE) || !canManageRoleTarget(role, actor) || !isSelfAssignableRole(role, bot, client.database)) {
      return i.reply({ content: 'That role is unavailable or unsafe. Check bot permissions, role hierarchy and protected-role settings.', ephemeral: true });
    }
    service.set(i.guildId, role.id, i.user.id);
    return i.update(payload(i, client, 'AutoRole enabled for ' + role.toString() + '.'));
  }
  if (!i.isButton()) return;
  if (i.customId === PREFIX + 'disable') {
    service.disable(i.guildId);
    return i.update(payload(i, client, 'AutoRole disabled. Existing members are not changed.'));
  }
  if (i.customId === PREFIX + 'refresh') return i.update(payload(i, client));
}
