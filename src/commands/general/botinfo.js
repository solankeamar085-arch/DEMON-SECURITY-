import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder().setName('botinfo').setDescription('View DEMON bot information.'),
  category: 'general',
  async execute(interaction, client) {
    const user = client.user;
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON — All-in-One')
      .setDescription('A Discord-first, multi-server management bot. No web dashboard required.')
      .setThumbnail(user.displayAvatarURL({ extension: 'png', size: 256 }))
      .addFields(
        { name: 'Servers', value: String(client.guilds.cache.size), inline: true },
        { name: 'Cached users', value: String(client.users.cache.size), inline: true },
        { name: 'Commands', value: String(client.commands.size), inline: true },
        { name: 'Uptime', value: formatUptime(process.uptime()), inline: true },
        { name: 'Node.js', value: process.version, inline: true },
        { name: 'discord.js', value: 'v14', inline: true }
      ).setFooter({ text: 'DEMON • Black / Crimson' }).setTimestamp();
    return interaction.reply({ embeds: [embed], ephemeral: true });
  }
};

function formatUptime(seconds) {
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return [days ? days + 'd' : null, hours ? hours + 'h' : null, minutes ? minutes + 'm' : null, secs + 's'].filter(Boolean).join(' ');
}
