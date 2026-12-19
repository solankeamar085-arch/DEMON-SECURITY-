import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('warnings').setDescription('View recent warnings for a member.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers)
    .addUserOption(o => o.setName('member').setDescription('Member whose warnings to view').setRequired(true)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ModerateMembers }))) return;
    const user = i.options.getUser('member', true);
    const rows = createModerationService(client.database).getWarnings(i.guildId, user.id);
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle(`Warnings • ${user.tag}`)
      .setDescription(rows.length ? rows.map(row => `**Case #${row.case_number}** • <t:${Math.floor(new Date(row.created_at + ' UTC').getTime()/1000)}:R>\nModerator: <@${row.moderator_id}>\nReason: ${row.reason}`).join('\n\n').slice(0, 4000) : 'No warnings recorded for this member.')
      .setFooter({ text: 'Showing up to 25 latest warnings' });
    await i.reply({ embeds: [embed], ephemeral: true });
  }
};
