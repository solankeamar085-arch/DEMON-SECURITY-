import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('ban').setDescription('Ban a member from this server.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.BanMembers)
    .addUserOption(o => o.setName('member').setDescription('Member to ban').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the ban').setMaxLength(500))
    .addIntegerOption(o => o.setName('delete_days').setDescription('Delete recent message history (0–7 days)').setMinValue(0).setMaxValue(7)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('member', true);
    const reason = i.options.getString('reason') || 'No reason provided';
    const days = i.options.getInteger('delete_days') ?? 0;
    const target = await i.guild.members.fetch(user.id).catch(() => null);
    if (target && !(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.BanMembers, target }))) return;
    if (user.id === i.user.id || user.id === i.guild.ownerId) return i.reply({ content: 'You cannot ban yourself or the server owner.', ephemeral: true });
    if (!target && !i.memberPermissions.has(PermissionsBitField.Flags.BanMembers)) return i.reply({ content: 'You need Ban Members permission.', ephemeral: true });
    if (target?.bannable === false) return i.reply({ content: 'DEMON cannot ban this member. Check bot permissions and role hierarchy.', ephemeral: true });
    await i.deferReply({ ephemeral: true });
    await i.guild.members.ban(user.id, { reason: `Case pending • ${reason} • Moderator: ${i.user.id}`, deleteMessageSeconds: days * 86400 });
    const caseNumber = createModerationService(client.database).addCase({ guildId: i.guildId, action: 'ban', targetId: user.id, moderatorId: i.user.id, reason });
    await sendGuildLog(client, i.guildId, 'moderation', { content: `**BAN • Case #${caseNumber}**\\nMember: <@${user.id}>\\nModerator: <@${i.user.id}>\\nReason: ${reason}`, allowedMentions: { users: [user.id, i.user.id] } });
    await i.editReply(`**Ban successful** • Case #${caseNumber}\nMember: <@${user.id}>\nReason: ${reason}`);
  }
};
