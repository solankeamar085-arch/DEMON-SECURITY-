import { SlashCommandBuilder, EmbedBuilder, ChannelType } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('serverinfo').setDescription('View this server information.'),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const guild = i.guild;
    const owner = await guild.fetchOwner().catch(() => null);
    const channels = guild.channels.cache;
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Server Overview')
      .setThumbnail(guild.iconURL({ extension: 'png', size: 256 }))
      .addFields(
        { name: 'Server', value: guild.name, inline: true },
        { name: 'Server ID', value: guild.id, inline: true },
        { name: 'Owner', value: owner ? owner.user.tag : 'Unavailable', inline: true },
        { name: 'Members', value: String(guild.memberCount), inline: true },
        { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
        { name: 'Emojis', value: String(guild.emojis.cache.size), inline: true },
        { name: 'Text channels', value: String(channels.filter(c => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)).size), inline: true },
        { name: 'Voice channels', value: String(channels.filter(c => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(c.type)).size), inline: true },
        { name: 'Created', value: '<t:' + Math.floor(guild.createdTimestamp / 1000) + ':F>', inline: false },
        { name: 'Verification', value: String(guild.verificationLevel), inline: true }
      ).setTimestamp();
    if (guild.iconURL()) embed.setImage(guild.iconURL({ extension: 'png', size: 512 }));
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
