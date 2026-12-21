import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('slowmode').setDescription('Set slowmode for the current channel.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageChannels)
    .addIntegerOption(o => o.setName('seconds').setDescription('0 disables slowmode; maximum 21600 seconds').setRequired(true).setMinValue(0).setMaxValue(21600)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ManageChannels }))) return;
    const channel = i.channel;
    const me = i.guild.members.me;
    if (!channel?.setRateLimitPerUser || !me?.permissionsIn(channel).has(PermissionsBitField.Flags.ManageChannels)) {
      return i.reply({ content: 'DEMON needs Manage Channels in a supported text channel.', ephemeral: true });
    }
    const seconds = i.options.getInteger('seconds', true);
    try {
      await channel.setRateLimitPerUser(seconds, 'Slowmode changed by ' + i.user.id);
    } catch (error) {
      client.logger?.error('Slowmode update failed', { guildId: i.guildId, channelId: channel.id, error: error.message });
      return i.reply({ content: 'Could not update slowmode. Check channel permissions.', ephemeral: true });
    }

    try {
      const delivered = await sendGuildLog(client, i.guildId, 'moderation', {
        content: '**SLOWMODE** • <#' + channel.id + '> set to ' + seconds + ' second(s) by <@' + i.user.id + '>.',
        allowedMentions: { parse: [] }
      });
      if (!delivered) client.logger?.warn('Slowmode changed but moderation log was not delivered', { guildId: i.guildId, channelId: channel.id, seconds });
    } catch (error) {
      client.logger?.warn('Slowmode changed but moderation log delivery failed', { guildId: i.guildId, channelId: channel.id, seconds, error: error.message });
    }

    return i.reply({ content: seconds === 0 ? 'Slowmode disabled in this channel.' : 'Slowmode set to **' + seconds + ' seconds** in this channel.', ephemeral: true });
  }
};
