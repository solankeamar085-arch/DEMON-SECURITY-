import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';

const HIGH_RISK = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'KickMembers', 'ManageWebhooks', 'MentionEveryone'];

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('permissions').setDescription('Scan server roles for high-risk permissions.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageRoles),
  async execute(i) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    await i.deferReply({ ephemeral: true });
    const results = [];
    for (const role of i.guild.roles.cache.values()) {
      if (role.id === i.guild.id || role.managed) continue;
      const risky = HIGH_RISK.filter(name => role.permissions.has(PermissionsBitField.Flags[name]));
      if (risky.length) results.push(role.name + ': ' + risky.join(', '));
    }
    const embed = new EmbedBuilder().setColor(results.length ? 0xdc2626 : 0x16a34a)
      .setTitle('DEMON • Permission Scan')
      .setDescription(results.slice(0, 15).join('\n') || 'No roles with the selected high-risk permissions were found.')
      .setFooter({ text: results.length + ' role(s) flagged • Review manually before changing permissions' });
    await i.editReply({ embeds: [embed] });
  }
};
