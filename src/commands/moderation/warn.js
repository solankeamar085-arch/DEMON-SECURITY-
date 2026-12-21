import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';
import { sendGuildLog } from '../../services/logChannels.js';
import { createModerationToolsService } from '../../services/moderationTools.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('warn').setDescription('Issue a recorded warning to a member.')
    .addUserOption(o => o.setName('member').setDescription('Member to warn').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the warning').setRequired(true).setMaxLength(500)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('member', true);
    const target = await i.guild.members.fetch(user.id).catch(() => null);
    if (!target) return i.reply({ content: 'That user is not currently a member of this server.', ephemeral: true });
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ModerateMembers, target }))) return;

    const reason = i.options.getString('reason', true);
    let caseNumber;
    try {
      caseNumber = createModerationService(client.database).addCase({
        guildId: i.guildId, action: 'warn', targetId: user.id, moderatorId: i.user.id, reason
      });
    } catch (error) {
      client.logger?.error('Could not record warning; no warning was issued', { guildId: i.guildId, error: error.message });
      return i.reply({ content: 'DEMON could not save the warning case, so no warning was issued. Please try again later.', ephemeral: true });
    }

    let warningCount = null;
    let threshold = null;
    try {
      const tools = createModerationToolsService(client.database);
      warningCount = tools.countWarnings(i.guildId, user.id);
      threshold = tools.getWarningThreshold(i.guildId);
    } catch (error) {
      client.logger?.warn('Warning was recorded but warning statistics could not be loaded', { guildId: i.guildId, caseNumber, error: error.message });
    }

    const stats = warningCount === null ? 'Warning total: temporarily unavailable.' : `Warnings: ${warningCount}/${threshold}`;
    const thresholdNotice = warningCount !== null && warningCount >= threshold
      ? '\\n⚠️ Warning threshold reached. Staff review recommended; no automatic punishment is applied.'
      : '';
    try {
      const logDelivered = await sendGuildLog(client, i.guildId, 'moderation', {
        content: `**WARN • Case #${caseNumber}**\\nMember: <@${user.id}>\\nModerator: <@${i.user.id}>\\nReason: ${reason}\\n${stats}${thresholdNotice}`,
        allowedMentions: { parse: [], users: [user.id, i.user.id] }
      });
      if (!logDelivered) client.logger?.warn('Warning recorded but moderation log was not delivered', { guildId: i.guildId, caseNumber });
    } catch (error) {
      client.logger?.warn('Warning recorded but moderation log delivery failed', { guildId: i.guildId, caseNumber, error: error.message });
    }

    return i.reply({
      content: `**Warning recorded** • Case #${caseNumber}\\nMember: <@${user.id}>\\nReason: ${reason}\\n${stats}${thresholdNotice}`,
      ephemeral: true,
      allowedMentions: { parse: [] }
    });
  }
};
