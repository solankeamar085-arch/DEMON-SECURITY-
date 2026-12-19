import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
  category: 'utility',
  data: new SlashCommandBuilder().setName('userinfo').setDescription('View a server member profile.')
    .addUserOption(o => o.setName('user').setDescription('Member to inspect')),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('user') || i.user;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const roles = member ? member.roles.cache.filter(role => role.id !== i.guild.id).sort((a,b) => b.position - a.position).map(role => role.toString()) : [];
    const embed = new EmbedBuilder().setColor(member?.displayColor || 0x9f1239)
      .setTitle('DEMON • User Profile').setThumbnail(user.displayAvatarURL({ extension: 'png', size: 256 }))
      .addFields(
        { name: 'User', value: user.tag || user.username, inline: true },
        { name: 'User ID', value: user.id, inline: true },
        { name: 'Server member', value: member ? 'Yes' : 'No', inline: true },
        { name: 'Account created', value: '<t:' + Math.floor(user.createdTimestamp / 1000) + ':F>', inline: false },
        ...(member ? [
          { name: 'Joined server', value: member.joinedTimestamp ? '<t:' + Math.floor(member.joinedTimestamp / 1000) + ':F>' : 'Unknown', inline: false },
          { name: 'Nickname', value: member.nickname || 'None', inline: true },
          { name: 'Top role', value: member.roles.highest.toString(), inline: true },
          { name: 'Roles (' + roles.length + ')', value: roles.length ? roles.slice(0, 15).join(', ').slice(0, 1024) : 'No additional roles', inline: false }
        ] : [])
      ).setTimestamp();
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
