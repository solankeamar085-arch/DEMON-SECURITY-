import { SlashCommandBuilder, EmbedBuilder, ChannelType } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('channelinfo').setDescription('Inspect a text, voice or announcement channel.')
    .addChannelOption(o => o.setName('channel').setDescription('Channel to inspect').setRequired(true)),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const channel = i.options.getChannel('channel', true);
    if (!channel.guild || channel.guild.id !== i.guildId) return i.reply({ content: 'Choose a channel from this server.', ephemeral: true });
    const typeNames = {
      [ChannelType.GuildText]: 'Text', [ChannelType.GuildVoice]: 'Voice',
      [ChannelType.GuildCategory]: 'Category', [ChannelType.GuildAnnouncement]: 'Announcement',
      [ChannelType.AnnouncementThread]: 'Announcement Thread', [ChannelType.PublicThread]: 'Public Thread',
      [ChannelType.PrivateThread]: 'Private Thread', [ChannelType.GuildStageVoice]: 'Stage',
      [ChannelType.GuildForum]: 'Forum', [ChannelType.GuildMedia]: 'Media'
    };
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Channel Inspector')
      .addFields(
        { name: 'Channel', value: channel.toString(), inline: true },
        { name: 'Name', value: channel.name || 'Unnamed', inline: true },
        { name: 'Type', value: typeNames[channel.type] || String(channel.type), inline: true },
        { name: 'Channel ID', value: channel.id, inline: false },
        { name: 'Category', value: channel.parent?.name || 'None', inline: true },
        { name: 'Position', value: String(channel.position ?? 'N/A'), inline: true },
        ...(channel.topic !== undefined ? [{ name: 'Topic', value: channel.topic || 'None', inline: false }] : []),
        ...(channel.rateLimitPerUser !== undefined ? [{ name: 'Slowmode', value: channel.rateLimitPerUser + ' seconds', inline: true }] : []),
        ...(channel.bitrate !== undefined ? [{ name: 'Bitrate', value: Math.round(channel.bitrate / 1000) + ' kbps', inline: true }] : [])
      ).setTimestamp();
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
