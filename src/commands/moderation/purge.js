import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('purge').setDescription('Bulk delete recent messages in this channel.')
    .addIntegerOption(o => o.setName('amount').setDescription('Number of recent messages (1–100)').setRequired(true).setMinValue(1).setMaxValue(100)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ManageMessages }))) return;
    const channel = i.channel;
    const me = i.guild.members.me;
    if (!channel?.bulkDelete || !me?.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages)) {
      return i.reply({ content: 'DEMON needs Manage Messages in this channel.', ephemeral: true });
    }
    const amount = i.options.getInteger('amount', true);
    await i.deferReply({ ephemeral: true });

    let deletedCount;
    try {
      if (amount === 1) {
        const messages = await channel.messages.fetch({ limit: 1 });
        const latest = messages.first();
        deletedCount = 0;
        if (latest && Date.now() - latest.createdTimestamp < 14 * 24 * 60 * 60 * 1000) {
          await latest.delete();
          deletedCount = 1;
        }
      } else {
        const deleted = await channel.bulkDelete(amount, true);
        deletedCount = deleted.size;
      }
    } catch (error) {
      client.logger?.error('Purge request failed before a confirmed result', { guildId: i.guildId, channelId: channel.id, error: error.message });
      return i.editReply('Purge could not be completed. Check channel permissions and try again.');
    }

    try {
      const delivered = await sendGuildLog(client, i.guildId, 'moderation', {
        content: '**PURGE** • ' + deletedCount + ' recent message(s) removed in <#' + channel.id + '> by <@' + i.user.id + '>.',
        allowedMentions: { parse: [] }
      });
      if (!delivered) client.logger?.warn('Purge succeeded but moderation log was not delivered', { guildId: i.guildId, channelId: channel.id, deletedCount });
    } catch (error) {
      client.logger?.warn('Purge succeeded but moderation log delivery failed', { guildId: i.guildId, channelId: channel.id, deletedCount, error: error.message });
    }

    return i.editReply('Deleted **' + deletedCount + '** recent message(s). Messages older than 14 days are not deleted by this command.');
  }
};
