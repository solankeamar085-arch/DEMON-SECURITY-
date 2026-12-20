import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createLogChannelService, LOG_TYPES } from '../../services/logChannels.js';
import { buildLogsSetupPanel } from '../../services/logSetupPanel.js';
import { hasInteractionPermission } from '../../services/access.js';

const descriptions = {
  security: 'Security incidents and detection events',
  moderation: 'Moderation actions and case updates',
  members: 'Member joins and leaves',
  messages: 'Message edits, deletions and bulk deletions',
  roles: 'Role creation, deletion, updates and member role changes',
  channels: 'Channel creation, deletion and updates',
  voice: 'Voice joins, leaves, moves, mute, deafen and camera state changes',
  tickets: 'Ticket lifecycle and transcript events'
};

export default {
  category: 'general',
  data: new SlashCommandBuilder().setName('logs').setDescription('Configure this server log channels.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the Logs Control Center.'))
    .addSubcommand(s => s.setName('set').setDescription('Set a log channel for a category.')
      .addStringOption(o => o.setName('type').setDescription('Log category').setRequired(true)
        .addChoices(...LOG_TYPES.map(type => ({ name: type[0].toUpperCase() + type.slice(1), value: type }))))
      .addChannelOption(o => o.setName('channel').setDescription('Destination channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand(s => s.setName('status').setDescription('View all configured log channels.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!hasInteractionPermission(i, PermissionsBitField.Flags.ManageGuild, client.database)) return i.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    const service = createLogChannelService(client.database);
    if (i.options.getSubcommand() === 'setup') return i.reply(buildLogsSetupPanel(i, client));
    if (i.options.getSubcommand() === 'set') {
      const type = i.options.getString('type', true);
      const channel = i.options.getChannel('channel', true);
      const botMember = await i.guild.members.fetchMe();
      const permissions = channel.permissionsFor(botMember);
      if (!permissions?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
        return i.reply({ content: 'I need View Channel, Send Messages and Embed Links in that log channel.', ephemeral: true });
      }
      service.set(i.guildId, type, channel.id, i.user.id);
      return i.reply({ content: `**${type}** logs will be sent to ${channel}.\n${descriptions[type]}.`, ephemeral: true });
    }
    const rows = service.list(i.guildId);
    const text = LOG_TYPES.map(type => {
      const row = rows.find(item => item.log_type === type);
      return `• **${type}** — ${row ? `<#${row.channel_id}>` : 'Not configured'}`;
    });
    return i.reply({ content: '**DEMON • Log Channels**\n' + text.join('\n') + '\n\nMessage, member, role, channel and voice event logs are active when their destinations are configured.', ephemeral: true });
  }
};
