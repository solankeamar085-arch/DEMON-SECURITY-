import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { createRoleService } from '../../services/roles.js';
import { buildStaffSetupPanel } from '../../services/staffSetupPanel.js';

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('staff').setDescription('Manage DEMON staff access grants.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the independent Staff Access Control Center.'))
    .addSubcommand(s => s.setName('grant').setDescription('Grant a staff access level (server owner only).')
      .addMentionableOption(o => o.setName('member_or_role').setDescription('Member or role').setRequired(true))
      .addStringOption(o => o.setName('level').setDescription('Access level').setRequired(true)
        .addChoices({ name: 'High Staff', value: 'high' }, { name: 'Moderator', value: 'moderator' }, { name: 'Support', value: 'support' })))
    .addSubcommand(s => s.setName('revoke').setDescription('Revoke a staff access grant (server owner only).')
      .addMentionableOption(o => o.setName('member_or_role').setDescription('Member or role').setRequired(true)))
    .addSubcommand(s => s.setName('list').setDescription('List configured staff grants.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    const service = createRoleService(client.database);
    const sub = i.options.getSubcommand();
    if (i.user.id !== i.guild.ownerId) {
      return i.reply({ content: 'Only the Server Owner can view, grant, or revoke DEMON staff access.', ephemeral: true });
    }
    if (sub === 'grant' || sub === 'revoke') {
      const subject = i.options.getMentionable('member_or_role', true);
      const isRole = subject?.members !== undefined && subject?.user === undefined;
      const grantType = isRole ? 'role' : 'user';
      if (sub === 'grant') {
        service.grantStaff({ guildId: i.guildId, subjectId: subject.id, grantType, level: i.options.getString('level', true), actorId: i.user.id });
        return i.reply({ content: 'Staff access saved for ' + (isRole ? subject.name : subject.user.tag) + '.', ephemeral: true });
      }
      const removed = service.revokeStaff(i.guildId, subject.id, grantType, i.user.id);
      return i.reply({ content: removed ? 'Staff grant revoked.' : 'No matching staff grant was found.', ephemeral: true });
    }
    const rows = service.listStaff(i.guildId);
    const lines = rows.map(row => '• ' + (row.grant_type === 'role' ? '<@&' : '<@') + row.subject_id + '> — **' + row.access_level.toUpperCase() + '**');
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Staff Access')
      .setDescription(lines.join('\n').slice(0, 4000) || 'No custom staff grants configured.')
      .setFooter({ text: 'Server owner controls delegation' });
    return i.reply({ embeds: [embed], ephemeral: true });
  }
};
