import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('botinfo')
    .setDescription('View DEMON bot information.'),
  category: 'general',
  async execute(interaction, client) {
    const embed = new EmbedBuilder()
      .setColor(0x9f1239)
      .setTitle('DEMON — All-in-One')
      .setDescription('A Discord-first server management and protection bot.')
      .addFields(
        { name: 'Servers', value: String(client.guilds.cache.size), inline: true },
        { name: 'Users cached', value: String(client.users.cache.size), inline: true },
        { name: 'Runtime', value: `${Math.floor(process.uptime())} seconds`, inline: true }
      )
      .setFooter({ text: 'DEMON • Black / Crimson' })
      .setTimestamp();
    await interaction.reply({ embeds: [embed] });
  }
};
