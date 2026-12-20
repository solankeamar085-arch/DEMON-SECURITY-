import { SlashCommandBuilder, PermissionsBitField, ChannelType, EmbedBuilder } from 'discord.js';
import { createLogChannelService } from '../../services/logChannels.js';

const LOGS = [
  ['security', 'security-logs', 'Security incidents and detections'],
  ['moderation', 'moderation-logs', 'Moderation actions and cases'],
  ['members', 'member-logs', 'Member joins and leaves'],
  ['roles', 'role-logs', 'Role creation and deletion'],
  ['channels', 'channel-logs', 'Channel creation, deletion and updates'],
  ['messages', 'message-logs', 'Message edits, deletions and bulk deletions'],
  ['voice', 'voice-logs', 'Voice joins, leaves, moves and state changes'],
  ['tickets', 'ticket-logs', 'Ticket activity and transcripts']
];

export default {
  category: 'general',
  data: new SlashCommandBuilder().setName('logs-setup').setDescription('Create and check DEMON private log channels.')
    .addSubcommand(s => s.setName('start').setDescription('Create and configure private DEMON log channels.'))
    .addSubcommand(s => s.setName('status').setDescription('Check DEMON setup and log channel readiness.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command inside a server.', ephemeral: true });
    if (i.user.id !== i.guild.ownerId) return i.reply({ content: 'Only the server owner can run the initial Auto Setup.', ephemeral: true });
    const bot = await i.guild.members.fetchMe();
    const service = createLogChannelService(client.database);
    const sub = i.options.getSubcommand();
    if (sub === 'status') {
      const configured = service.list(i.guildId);
      const lines = LOGS.map(([type, name]) => {
        const row = configured.find(item => item.log_type === type);
        const channel = row ? i.guild.channels.cache.get(row.channel_id) : null;
        return `• **${type}** — ${channel ? channel.toString() : 'Not configured / channel missing'}`;
      });
      const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Setup Status')
        .setDescription(lines.join('\n'))
        .setFooter({ text: 'Setup status is stored separately for every server.' });
      return i.reply({ embeds: [embed], ephemeral: true });
    }
    if (!bot.permissions.has([PermissionsBitField.Flags.ManageChannels, PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages])) {
      return i.reply({ content: 'DEMON needs Manage Channels, View Channels and Send Messages to create its private log area.', ephemeral: true });
    }

    await i.deferReply({ ephemeral: true });
    let category = i.guild.channels.cache.find(channel => channel.type === ChannelType.GuildCategory && channel.name === 'DEMON LOGS');
    try {
      if (!category) {
        category = await i.guild.channels.create({
          name: 'DEMON LOGS',
          type: ChannelType.GuildCategory,
          permissionOverwrites: [
            { id: i.guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
            { id: i.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory] },
            { id: bot.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks, PermissionsBitField.Flags.ReadMessageHistory] }
          ],
          reason: 'DEMON initial private log setup'
        });
      }
      const privateOverwrites = [
        { id: i.guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
        { id: i.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory] },
        { id: bot.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks, PermissionsBitField.Flags.ReadMessageHistory] }
      ];
      const created = [];
      const reused = [];
      for (const [type, channelName, topic] of LOGS) {
        const existingConfig = service.get(i.guildId, type);
        let channel = existingConfig ? await i.guild.channels.fetch(existingConfig.channel_id).catch(() => null) : null;
        if (!channel || channel.type !== ChannelType.GuildText) {
          channel = category.children.cache.find(item => item.name === channelName) || null;
        }
        if (!channel) {
          channel = await i.guild.channels.create({
            name: channelName,
            type: ChannelType.GuildText,
            parent: category.id,
            topic: topic + ' • Managed by DEMON',
            permissionOverwrites: [
              { id: i.guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
              { id: i.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] },
              { id: bot.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks, PermissionsBitField.Flags.ReadMessageHistory] }
            ],
            reason: 'DEMON initial private log setup'
          });
          created.push(channelName);
        }
        // Never rewrite permissions on an existing channel. Reuse only a destination
        // that is already private to @everyone; otherwise create a new private channel.
        const everyoneCanView = channel.permissionsFor(i.guild.roles.everyone)?.has(PermissionsBitField.Flags.ViewChannel) ?? true;
        if (everyoneCanView) {
          channel = await i.guild.channels.create({
            name: channelName,
            type: ChannelType.GuildText,
            parent: category.id,
            topic: topic + ' • Managed by DEMON',
            permissionOverwrites: [
              { id: i.guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
              { id: i.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] },
              { id: bot.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks, PermissionsBitField.Flags.ReadMessageHistory] }
            ],
            reason: 'DEMON initial private log setup'
          });
          created.push(channelName);
        } else if (!created.includes(channelName)) {
          reused.push(channelName);
        }
        if (!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
          throw new Error('DEMON lacks access to the log destination ' + channelName);
        }
        service.set(i.guildId, type, channel.id, i.user.id);
      }
      const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Auto Setup Complete')
        .setDescription('Private log category and destinations are configured. The server owner and DEMON can view these channels by default.')
        .addFields(
          { name: 'Log category', value: category.toString() },
          { name: 'Created', value: created.join(', ') || 'No new channels needed' },
          { name: 'Reused', value: reused.join(', ') || 'None' },
          { name: 'Next', value: 'Open `/setup` and select Logs to verify. You can also run `/general logs-setup status`.' }
        ).setTimestamp();
      await i.editReply({ embeds: [embed] });
    } catch (error) {
      await i.editReply('Auto Setup stopped because Discord rejected a channel operation. Check Manage Channels permission and category/channel limits, then run `/general logs-setup start` again. Existing saved settings are kept.');
      client.logger.error('Auto setup failed', { guildId: i.guildId, error: error.message });
    }
  }
};
