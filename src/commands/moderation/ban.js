import { SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';
import { sendGuildLog } from '../../services/logChannels.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('ban').setDescription('Ban a member from this server.')
    .addUserOption(o => o.setName('member').setDescription('Member to ban').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the ban').setMaxLength(500))
    .addIntegerOption(o => o.setName('delete_days').setDescription('Delete recent message history (0–7 days)').setMinValue(0).setMaxValue(7)),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const user = i.options.getUser('member', true);
    const reason = i.options.getString('reason') || 'No reason provided';
    const days = i.options.getInteger('delete_days') ?? 0;
    let target = null;
    try {
      target = await i.guild.members.fetch(user.id);
    } catch (error) {
      // Only Discord's explicit Unknown Member response means the user is not
      // currently in the guild. Network, permission, and server errors must
      // not silently skip the actor's target-hierarchy check.
      if (error?.code !== 10007) {
        client.logger?.warn('Could not verify ban target membership; ban was not attempted', {
          guildId: i.guildId,
          targetId: user.id,
          error: error?.message
        });
        return i.reply({
          content: 'Could not verify whether that user is a current server member. No ban was attempted; try again.',
          ephemeral: true
        });
      }
    }
    if (target && !(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.BanMembers, target }))) return;
    if (user.id === i.user.id || user.id === i.guild.ownerId) return i.reply({ content: 'You cannot ban yourself or the server owner.', ephemeral: true });
    if (!target && !(await requireGuildAccess(i, { permissions: PermissionsBitField.Flags.BanMembers }))) return;
    if (target?.bannable === false) return i.reply({ content: 'DEMON cannot ban this member. Check bot permissions and role hierarchy.', ephemeral: true });
    await i.deferReply({ ephemeral: true });
    const service=createModerationService(client.database);
    let caseNumber; try { caseNumber=service.beginCase({guildId:i.guildId,action:'ban',targetId:user.id,moderatorId:i.user.id,reason}); } catch(error) { client.logger?.error('Could not create ban case; action was not attempted',{guildId:i.guildId,error:error.message}); return i.editReply('Could not create a moderation case. No ban was attempted; check the bot database and try again.'); }
    try { await i.guild.members.ban(user.id,{reason:`Case #${caseNumber} • ${reason} • Moderator: ${i.user.id}`,deleteMessageSeconds:days*86400}); }
    catch(error) {
      if(Number.isInteger(error.status)&&error.status>=400&&error.status<500) {
        try { service.failCase(i.guildId,caseNumber,i.user.id,error.code??error.status); }
        catch(recordError) { client.logger?.error('Failed to mark rejected ban case as failed',{guildId:i.guildId,caseNumber,error:recordError.message}); }
      } else client.logger?.warn('Ban API result is ambiguous; case left pending for review',{guildId:i.guildId,caseNumber,error:error.message});
      return i.editReply('Ban was not confirmed. A definitive Discord rejection is marked failed; an uncertain result remains pending for review.');
    }
    try { service.completeCase(i.guildId,caseNumber,i.user.id); }
    catch(error) {
      client.logger?.error('Ban applied but case completion could not be recorded',{guildId:i.guildId,caseNumber,error:error.message});
      return i.editReply(`Ban was applied, but case #${caseNumber} remains pending because its completion record could not be saved. Check the moderation log before retrying.`);
    }
    try {
      const delivered = await sendGuildLog(client, i.guildId, 'moderation', { content: `**BAN • Case #${caseNumber}**\nMember: <@${user.id}>\nModerator: <@${i.user.id}>\nReason: ${reason}`, allowedMentions: { parse: [], users: [user.id, i.user.id] } });
      if (!delivered) client.logger?.warn('Ban succeeded but moderation log was not delivered', { guildId: i.guildId, caseNumber });
    } catch (logError) {
      client.logger?.warn('Ban succeeded but moderation log delivery failed', { guildId: i.guildId, caseNumber, error: logError.message });
    }
    await i.editReply(`**Ban successful** • Case #${caseNumber}\nMember: <@${user.id}>\nReason: ${reason}`);
  }
};
