import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check DEMON bot and Discord API latency.'),
  category: 'general',
  async execute(interaction, client) {
    const sent = await interaction.reply({ content: 'Checking latency…', fetchReply: true });
    const roundTrip = sent.createdTimestamp - interaction.createdTimestamp;
    await interaction.editReply(
      `🏓 **DEMON is online**\nBot latency: ${roundTrip}ms\nAPI latency: ${Math.round(client.ws.ping)}ms`
    );
  }
};
