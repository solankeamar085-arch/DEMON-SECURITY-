import { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { requireGuildAccess } from '../../services/access.js';
import { createModerationService } from '../../services/moderation.js';

export default {
  category: 'moderation',
  data: new SlashCommandBuilder().setName('modlog').setDescription('View a case, member history, or pending moderation cases.')
    .addIntegerOption(o => o.setName('case').setDescription('Case number').setMinValue(1))
    .addUserOption(o => o.setName('member').setDescription('Member whose history to view'))
    .addBooleanOption(o => o.setName('pending_only').setDescription('Show cases awaiting outcome review (Manage Server required)')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const pendingOnly = i.options.getBoolean('pending_only') === true;
    const permission = pendingOnly ? PermissionsBitField.Flags.ManageGuild : PermissionsBitField.Flags.ModerateMembers;
    if (!(await requireGuildAccess(i, { permissions: permission }))) return;

    const number = i.options.getInteger('case');
    const member = i.options.getUser('member');
    if (pendingOnly) {
      if (number || member) return i.reply({ content: 'Use pending_only by itself; do not combine it with case or member.', ephemeral: true });
      let rows;
      try { rows = createModerationService(client.database).listPendingCases(i.guildId, 25); }
      catch (error) {
        client.logger?.error('Pending moderation case lookup failed', { guildId: i.guildId, error: error.message });
        return i.reply({ content: 'DEMON could not load pending moderation cases because of an internal error. No records were changed; try again later.', ephemeral: true });
      }
      const description = rows.length
        ? rows.map(row => '**Case #' + row.case_number + ' • ' + row.action.toUpperCase() + '**\nTarget: <@' + row.target_id + '>\nModerator: <@' + row.moderator_id + '>\nReason: ' + row.reason.slice(0, 300)).join('\n\n').slice(0, 3900)
        : 'No pending moderation cases were found.';
      const embed = new EmbedBuilder().setColor(0xd97706).setTitle('Pending Moderation Cases').setDescription(description)
        .setFooter({ text: 'Latest 25 • server-scoped • pending cases require manual outcome review' });
      return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }

    if (Boolean(number) === Boolean(member)) {
      return i.reply({ content: 'Provide exactly one option: case OR member.', ephemeral: true });
    }
    let service;
    try { service = createModerationService(client.database); }
    catch (error) {
      client.logger?.error('Moderation log service initialization failed', { guildId: i.guildId, error: error.message });
      return i.reply({ content: 'DEMON could not load moderation records because of an internal error. No records were changed; try again later.', ephemeral: true });
    }
    if (number) {
      let row;
      try { row = service.getCase(i.guildId, number); }
      catch (error) {
        client.logger?.error('Moderation case lookup failed', { guildId: i.guildId, caseNumber: number, error: error.message });
        return i.reply({ content: 'DEMON could not load that moderation case because of an internal error. No records were changed; try again later.', ephemeral: true });
      }
      if (!row) return i.reply({ content: 'Case #' + number + ' was not found in this server.', ephemeral: true });
      const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('Moderation Case #' + row.case_number)
        .addFields(
          { name: 'Action', value: row.action, inline: true },
          { name: 'Target', value: '<@' + row.target_id + '>\n' + row.target_id, inline: true },
          { name: 'Moderator', value: '<@' + row.moderator_id + '>', inline: true },
          { name: 'Reason', value: row.reason.slice(0, 1024) },
          { name: 'Status', value: row.status, inline: true },
          { name: 'Created', value: row.created_at, inline: true }
        );
      return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }

    let rows;
    try { rows = service.listCases(i.guildId, member.id, 15); }
    catch (error) {
      client.logger?.error('Moderation member history lookup failed', { guildId: i.guildId, error: error.message });
      return i.reply({ content: 'DEMON could not load this member history because of an internal error. No records were changed; try again later.', ephemeral: true });
    }
    const description = rows.length
      ? rows.map(row => '**#' + row.case_number + ' • ' + row.action.toUpperCase() + '** — <t:' + Math.floor(new Date(row.created_at + ' UTC').getTime() / 1000) + ':R>\nModerator: <@' + row.moderator_id + '>\n' + row.reason).join('\n\n').slice(0, 3900)
      : 'No moderation cases recorded for this member.';
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('Case History • ' + member.tag).setDescription(description)
      .setFooter({ text: 'Latest 15 cases • server-scoped' });
    return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
  }
};
