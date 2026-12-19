import { SlashCommandBuilder, EmbedBuilder, ChannelType } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('channelinfo').setDescription('Inspect a text, voice or announcement channel.')
    .addChannelOption(o => o.setName('channel').setDescription('Channel to inspect').setRequired(true)),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const channel = i.options.getChannel('channel', true);
    const typeNames = Object.fromEntries(Object.entries(ChannelType).filter(([key]) => Number.isNaN(Number(key))).map(([key,value]) => [value,key]));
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
