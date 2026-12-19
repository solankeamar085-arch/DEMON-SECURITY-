import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder().setName('ping').setDescription('Check DEMON bot and Discord API latency.'),
  category: 'general',
  async execute(interaction, client) {
    const started = Date.now();
    await interaction.deferReply({ ephemeral: true });
    const roundTrip = Date.now() - interaction.createdTimestamp;
    const api = Number.isFinite(client.ws.ping) ? Math.round(client.ws.ping) : -1;
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Connection Status')
      .addFields(
        { name: 'Bot response', value: Math.max(0, roundTrip) + ' ms', inline: true },
        { name: 'Discord gateway', value: api >= 0 ? api + ' ms' : 'Unavailable', inline: true },
        { name: 'Processing', value: Math.max(0, Date.now() - started) + ' ms', inline: true }
      ).setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  }
};
