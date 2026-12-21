import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createRolePanelService, isSelfAssignableRole, canManageRoleTarget, buildRolePanelMessage, commitRolePanelPublication } from '../../services/rolePanels.js';
import { buildRolePanelSetupPanel } from '../../services/rolePanelSetupPanel.js';

const manage = PermissionsBitField.Flags.ManageRoles;

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('rolepanel').setDescription('Create and publish safe self-service role panels.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the independent Role Panel Control Center.'))
    .addSubcommand(s => s.setName('create').setDescription('Create a draft with up to five safe roles.')
      .addStringOption(o => o.setName('title').setDescription('Panel title').setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName('description').setDescription('Panel instructions').setRequired(true).setMaxLength(1000))
      .addRoleOption(o => o.setName('role1').setDescription('First role').setRequired(true))
      .addRoleOption(o => o.setName('role2').setDescription('Second role').setRequired(false))
      .addRoleOption(o => o.setName('role3').setDescription('Third role').setRequired(false))
      .addRoleOption(o => o.setName('role4').setDescription('Fourth role').setRequired(false))
      .addRoleOption(o => o.setName('role5').setDescription('Fifth role').setRequired(false)))
    .addSubcommand(s => s.setName('publish').setDescription('Publish a saved panel.')
      .addStringOption(o => o.setName('id').setDescription('Panel ID from /rolepanel list').setRequired(true).setMaxLength(32))
      .addChannelOption(o => o.setName('channel').setDescription('Target text channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(false)))
    .addSubcommand(s => s.setName('list').setDescription('List this server role panels.'))
    .addSubcommand(s => s.setName('delete').setDescription('Delete a saved panel.')
      .addStringOption(o => o.setName('id').setDescription('Panel ID').setRequired(true).setMaxLength(32))),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions.has(manage)) return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    const service = createRolePanelService(client.database);
    const sub = i.options.getSubcommand();
    if (sub === 'setup') return i.reply(buildRolePanelSetupPanel(i, client));
    if (sub === 'create') {
      const [botMember, actor] = await Promise.all([i.guild.members.fetchMe(), i.guild.members.fetch(i.user.id)]);
      const roles = ['role1','role2','role3','role4','role5'].map(key => i.options.getRole(key)).filter(Boolean);
      const unique = [...new Map(roles.map(role => [role.id, role])).values()];
      const unsafe = unique.filter(role => !canManageRoleTarget(role, actor) || !isSelfAssignableRole(role, botMember, client.database));
      if (unsafe.length) return i.reply({ content: 'These roles cannot be self-assigned (managed, privileged, @everyone, or above the bot): ' + unsafe.map(r => r.name).join(', '), ephemeral: true });
      const panelId = service.create({
        guildId: i.guildId, title: i.options.getString('title', true),
        description: i.options.getString('description', true), creatorId: i.user.id,
        roles: unique.map(role => ({ roleId: role.id, label: role.name }))
      });
      return i.reply({ content: `Draft saved. Panel ID: \x60${panelId}\x60. Publish with \x60/rolepanel publish id:${panelId}\x60.`, ephemeral: true });
    }
    if (sub === 'publish') {
      const panel = service.get(i.options.getString('id', true), i.guildId);
      if (!panel) return i.reply({ content: 'Panel not found in this server.', ephemeral: true });
      const channel = i.options.getChannel('channel') || i.channel;
      if (!channel?.isTextBased() || !channel.guild || channel.guild.id !== i.guildId) return i.reply({ content: 'Choose a text channel in this server.', ephemeral: true });
      const botMember = await i.guild.members.fetchMe();
      if (!botMember.permissions.has(manage)) return i.reply({ content: 'DEMON needs Manage Roles permission before role panels can be published.', ephemeral: true });
      const required = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks];
      if (!channel.permissionsFor(botMember)?.has(required)) return i.reply({ content: 'DEMON needs View Channel, Send Messages and Embed Links in the target channel.', ephemeral: true });
      await i.guild.roles.fetch();
      const payload = buildRolePanelMessage(panel, i.guild, botMember, client.database);
      if (!payload.components.length) return i.reply({ content: 'No eligible roles remain in this panel. Edit by creating a new panel with safe roles.', ephemeral: true });
      let sent = null;
      if (panel.channel_id === channel.id && panel.message_id) {
        const existing = await channel.messages.fetch(panel.message_id).catch(() => null);
        if (existing) sent = await existing.edit(payload).catch(() => null);
      }
      if (sent) {
        return i.reply({ content: `Role panel updated in <#${channel.id}>.`, ephemeral: true });
      }

      sent = await channel.send(payload);
      const publication = await commitRolePanelPublication({
        service, guild: i.guild, panel, channelId: channel.id, message: sent, logger: client.logger
      });
      if (!publication.ok) {
        const detail = publication.cleanupFailed
          ? ' The new public message may still exist and needs administrator review.'
          : publication.rolledBack === false
            ? ' The stored publication reference may need administrator review.'
            : '';
        return i.reply({
          content: 'The new role panel could not be safely published because its database reference or previous message cleanup failed.' + detail,
          ephemeral: true
        });
      }
      return i.reply({ content: `Role panel published in <#${channel.id}>.`, ephemeral: true });
    }
    if (sub === 'list') {
      const panels = service.list(i.guildId);
      return i.reply({ content: panels.length ? panels.map(p => `• **${p.title}** — ID: \x60${p.panel_id}\x60 — ${p.message_id ? `published in channel ${p.channel_id}` : 'draft'}`).join('\n') : 'No role panels saved for this server.', ephemeral: true });
    }
    const id = i.options.getString('id', true);
    const panel = service.get(id, i.guildId);
    if (!panel) return i.reply({ content: 'Panel not found in this server.', ephemeral: true });
    if (!(await deletePublishedRolePanelMessage(i.guild, panel))) {
      return i.reply({ content: 'The panel was kept in storage because its published message could not be safely removed. Check DEMON channel permissions and try again.', ephemeral: true });
    }
    service.remove(id, i.guildId);
    return i.reply({ content: 'Panel configuration deleted.', ephemeral: true });
  }
};
