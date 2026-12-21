import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member for a specified number of minutes.')
    .addUserOption(o => o.setName('member').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption(o => o.setName('minutes').setDescription('Duration in minutes (1–40320)').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption(o => o.setName('reason').setDescription('Reason for timeout').setMaxLength(500)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('member', true);
    let target;
    try {
      target = await i.guild.members.fetch(user.id);
    } catch (error) {
      if (error?.code === 10007) return i.reply({ content: 'That user is not currently a member of this server.', ephemeral: true });
      client.logger?.warn('Could not verify timeout target membership; no timeout was attempted', { guildId: i.guildId, targetId: user.id, error: error?.message });
      return i.reply({ content: 'Could not verify that member with Discord. No timeout was attempted; try again.', ephemeral: true });
    }
    if (!(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.ModerateMembers, target }))) return;
    if (!target.moderatable) return i.reply({ content: 'DEMON cannot timeout this member. Check bot permissions and role hierarchy.', ephemeral: true });
    const minutes = i.options.getInteger('minutes', true);
    const reason = i.options.getString('reason') || 'No reason provided';
    const expiresAt = new Date(Date.now() + minutes * 60000).toISOString();
    await i.deferReply({ ephemeral: true });
    const service=createModerationService(client.database);
    let caseNumber; try { caseNumber=service.beginCase({guildId:i.guildId,action:'timeout',targetId:user.id,moderatorId:i.user.id,reason,expiresAt}); } catch(error) { client.logger?.error('Could not create timeout case; action was not attempted',{guildId:i.guildId,error:error.message}); return i.editReply('Could not create a moderation case. No timeout was attempted; check the bot database and try again.'); }
    try { await target.timeout(minutes*60000,`Case #${caseNumber} • ${reason} • Moderator: ${i.user.id}`); }
    catch(error) {
      if(Number.isInteger(error.status)&&error.status>=400&&error.status<500) {
        try { service.failCase(i.guildId,caseNumber,i.user.id,error.code??error.status); }
        catch(recordError) { client.logger?.error('Failed to mark rejected timeout case as failed',{guildId:i.guildId,caseNumber,error:recordError.message}); }
      } else client.logger?.warn('Timeout API result is ambiguous; case left pending for review',{guildId:i.guildId,caseNumber,error:error.message});
      return i.editReply('Timeout was not confirmed. A definitive Discord rejection is marked failed; an uncertain result remains pending for review.');
    }
    try { service.completeCase(i.guildId,caseNumber,i.user.id); }
    catch(error) {
      client.logger?.error('Timeout applied but case completion could not be recorded',{guildId:i.guildId,caseNumber,error:error.message});
      return i.editReply(`Timeout was applied, but case #${caseNumber} remains pending because its completion record could not be saved. Check the moderation log before retrying.`);
    }
    try {
      const delivered = await sendGuildLog(client, i.guildId, 'moderation', { content: `**TIMEOUT • Case #${caseNumber}**\nMember: <@${user.id}>\nModerator: <@${i.user.id}>\nDuration: ${minutes} minute(s)\nReason: ${reason}`, allowedMentions: { parse: [], users: [user.id, i.user.id] } });
      if (!delivered) client.logger?.warn('Timeout succeeded but moderation log was not delivered', { guildId: i.guildId, caseNumber });
    } catch (logError) {
      client.logger?.warn('Timeout succeeded but moderation log delivery failed', { guildId: i.guildId, caseNumber, error: logError.message });
    }
    await i.editReply(`**Timeout applied** • Case #${caseNumber}\nMember: <@${user.id}>\nDuration: ${minutes} minute(s)\nReason: ${reason}`);
  }
};
