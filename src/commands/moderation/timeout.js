import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member for a specified number of minutes.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers)
    .addUserOption(o => o.setName('member').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption(o => o.setName('minutes').setDescription('Duration in minutes (1–40320)').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption(o => o.setName('reason').setDescription('Reason for timeout').setMaxLength(500)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('member', true);
    const target = await i.guild.members.fetch(user.id).catch(() => null);
    if (!target) return i.reply({ content: 'That user is not currently a member of this server.', ephemeral: true });
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ModerateMembers, target }))) return;
    if (!target.moderatable) return i.reply({ content: 'DEMON cannot timeout this member. Check bot permissions and role hierarchy.', ephemeral: true });
    const minutes = i.options.getInteger('minutes', true);
    const reason = i.options.getString('reason') || 'No reason provided';
    const expiresAt = new Date(Date.now() + minutes * 60000).toISOString();
    await i.deferReply({ ephemeral: true });
    await target.timeout(minutes * 60000, `Case pending • ${reason} • Moderator: ${i.user.id}`);
    const caseNumber = createModerationService(client.database).addCase({ guildId: i.guildId, action: 'timeout', targetId: user.id, moderatorId: i.user.id, reason, expiresAt });
    await sendGuildLog(client, i.guildId, 'moderation', { content: `**TIMEOUT • Case #${caseNumber}**\\nMember: <@${user.id}>\\nModerator: <@${i.user.id}>\\nDuration: ${minutes} minute(s)\\nReason: ${reason}`, allowedMentions: { users: [user.id, i.user.id] } });
    await i.editReply(`**Timeout applied** • Case #${caseNumber}\nMember: <@${user.id}>\nDuration: ${minutes} minute(s)\nReason: ${reason}`);
  }
};
