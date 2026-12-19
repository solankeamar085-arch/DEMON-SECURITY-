import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('avatar').setDescription("Show a user's Discord avatar.")
    .addUserOption(o => o.setName('user').setDescription('User whose avatar you want')),
  async execute(i) {
    const user = i.options.getUser('user') || i.user;
    const url = user.displayAvatarURL({ extension: 'png', size: 1024 });
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle(user.username + ' • Avatar').setImage(url)
      .setDescription('[Open full-size avatar](' + url + ')');
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
