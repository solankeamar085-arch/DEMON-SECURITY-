import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Open the DEMON command help center.'),
  category: 'general',
  async execute(interaction, client) {
    const categories = new Map();
    for (const command of client.commands.values()) {
      const list = categories.get(command.category) || [];
      list.push(`\`/${command.data.name}\` — ${command.data.description}`);
      categories.set(command.category, list);
    }
    const embed = new EmbedBuilder()
      .setColor(0x9f1239)
      .setTitle('DEMON • Help Center')
      .setDescription('Choose a category as modules become available. Commands shown here are currently loaded.')
      .addFields([...categories.entries()].map(([name, commands]) => ({
        name: name[0].toUpperCase() + name.slice(1),
        value: commands.join('\n').slice(0, 1024)
      })))
      .setFooter({ text: 'Advanced configuration will use the server prefix (default: d!)' });
    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
