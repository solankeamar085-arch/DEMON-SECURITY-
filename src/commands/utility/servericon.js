import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('servericon').setDescription('Show this server icon.'),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const url = i.guild.iconURL({ extension: 'png', size: 1024 });
    if (!url) return i.reply({ content: 'This server has no custom icon.', ephemeral: true });
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle(i.guild.name + ' • Server Icon').setImage(url)
      .setDescription('[Open full-size icon](' + url + ')');
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
