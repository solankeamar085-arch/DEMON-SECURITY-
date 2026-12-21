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
    const caseNumber = createModerationService(client.database).addCase({ guildId: i.guildId, action: 'warn', targetId: user.id, moderatorId: i.user.id, reason });
    const tools = createModerationToolsService(client.database);
    const warningCount = tools.countWarnings(i.guildId, user.id);
    const threshold = tools.getWarningThreshold(i.guildId);
    const thresholdNotice = warningCount >= threshold ? '\n⚠️ Warning threshold reached (' + warningCount + '/' + threshold + '). Staff review recommended; no automatic punishment is applied.' : '';
    if(!await sendGuildLog(client, i.guildId, 'moderation', { content: `**WARN • Case #${caseNumber}**\nMember: <@${user.id}>\nModerator: <@${i.user.id}>\nReason: ${reason}\nWarnings: ${warningCount}/${threshold}${thresholdNotice}`, allowedMentions: { parse: [], users: [user.id, i.user.id] } })) client.logger?.warn('Warning recorded but moderation log was not delivered',{guildId:i.guildId,caseNumber});
    await i.reply({ content: `**Warning recorded** • Case #${caseNumber}\nMember: <@${user.id}>\nReason: ${reason}\nWarnings: ${warningCount}/${threshold}${thresholdNotice}`, ephemeral: true, allowedMentions: { parse: [] } });
  }
};
