import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createReactionRoleService, normalizeReactionEmoji, reconcileReactionRoleMappings } from '../../services/reactionRoles.js';
import { isSelfAssignableRole, canManageRoleTarget } from '../../services/rolePanels.js';
import { buildReactionRoleSetupPanel } from '../../services/reactionRoleSetupPanel.js';

export default {
  category: 'roles',
  data: new SlashCommandBuilder().setName('reactionrole').setDescription('Configure emoji reaction role mappings.')
    .addSubcommand(s => s.setName('setup').setDescription('Open the independent ReactionRole Control Center.'))
    .addSubcommand(s => s.setName('add').setDescription('Add or update a reaction role on a message.')
      .addChannelOption(o => o.setName('channel').setDescription('Channel containing the target message').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(o => o.setName('message_id').setDescription('Target message ID').setRequired(true).setMinLength(17).setMaxLength(20))
      .addStringOption(o => o.setName('emoji').setDescription('Unicode emoji or custom emoji such as <:name:id>').setRequired(true).setMaxLength(100))
      .addRoleOption(o => o.setName('role').setDescription('Safe role to grant').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('Remove a reaction role mapping.')
      .addStringOption(o => o.setName('message_id').setDescription('Target message ID').setRequired(true).setMinLength(17).setMaxLength(20))
      .addStringOption(o => o.setName('emoji').setDescription('Mapped emoji').setRequired(true).setMaxLength(100)))
    .addSubcommand(s => s.setName('list').setDescription('List this server reaction roles.'))
    .addSubcommand(s => s.setName('cleanup').setDescription('Remove mappings for confirmed-deleted messages, channels or roles.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions.has(PermissionsBitField.Flags.ManageRoles)) return i.reply({ content: 'You need Manage Roles permission.', ephemeral: true });
    const service = createReactionRoleService(client.database);
    const sub = i.options.getSubcommand();
    if (sub === 'setup') return i.reply(buildReactionRoleSetupPanel(i, client));
    if (sub === 'cleanup') {
      await i.deferReply({ ephemeral: true });
      try {
        const result = await reconcileReactionRoleMappings(i.guild, client.database);
        return i.editReply(`ReactionRole cleanup complete. Checked: ${result.checked}. Removed stale mappings: ${result.removed.length}. Preserved for retry (temporary/API errors): ${result.skipped}. Existing member roles were not changed.`);
      } catch (error) {
        client.logger?.warn?.('ReactionRole cleanup failed', { guildId: i.guildId, error: error.message });
        return i.editReply('ReactionRole cleanup could not complete because of an internal error. No unverified mappings were removed.');
      }
    }
    if (sub === 'list') {
      const rows = service.list(i.guildId);
      const lines = rows.slice(0, 20).map(row => `• ${row.emoji_display} → <@&${row.role_id}> on message \`${row.message_id}\` in <#${row.channel_id}>`);
      return i.reply({ content: rows.length ? lines.join('\\n') : 'No reaction roles configured.', ephemeral: true });
    }
    const messageId = i.options.getString('message_id', true);
    let emoji;
    try {
      emoji = normalizeReactionEmoji(i.options.getString('emoji', true));
    } catch (error) {
      return i.reply({ content: error.message, ephemeral: true });
    }
    if (sub === 'remove') {
      const removed = service.remove(i.guildId, messageId, emoji.key);
      return i.reply({ content: removed ? 'Reaction role mapping removed. Existing member roles are not automatically removed.' : 'No matching mapping found.', ephemeral: true });
    }
    const channel = i.options.getChannel('channel', true);
    const role = i.options.getRole('role', true);
    const [botMember, actor] = await Promise.all([i.guild.members.fetchMe(), i.guild.members.fetch(i.user.id)]);
    if (!canManageRoleTarget(role, actor)) return i.reply({ content: 'You cannot configure a role at or above your highest role.', ephemeral: true });
    if (!isSelfAssignableRole(role, botMember, client.database)) return i.reply({ content: 'That role is unsafe for self-assignment or above the bot role.', ephemeral: true });
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return i.reply({ content: 'DEMON needs Manage Roles permission.', ephemeral: true });
    const permissions = channel.permissionsFor(botMember);
    if (!permissions?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory, PermissionsBitField.Flags.AddReactions])) {
      return i.reply({ content: 'I need View Channel, Read Message History and Add Reactions in the target channel.', ephemeral: true });
    }
    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (!message || message.guildId !== i.guildId) return i.reply({ content: 'Message not found in that server channel.', ephemeral: true });
    let botReaction;
    try {
      botReaction = await message.react(emoji.display);
    } catch {
      return i.reply({ content: 'I could not add that reaction. Check whether the emoji is available and I have Add Reactions permission.', ephemeral: true });
    }
    try {
      service.add({ guildId: i.guildId, channelId: channel.id, messageId, emojiKey: emoji.key, emojiDisplay: emoji.display, roleId: role.id, actorId: i.user.id });
    } catch (error) {
      try { await botReaction.users.remove(client.user.id); }
      catch (rollbackError) {
        client.logger?.error?.('ReactionRole mapping save and reaction rollback both failed; manual review required', { guildId: i.guildId, channelId: channel.id, messageId, error: error.message, rollbackError: rollbackError.message });
        return i.reply({ content: 'DEMON could not save the mapping or remove its reaction afterward. The reaction may remain visible but will not grant a role; ask a server administrator to remove it.', ephemeral: true });
      }
      client.logger?.error?.('ReactionRole mapping save failed; bot reaction was rolled back', { guildId: i.guildId, error: error.message });
      return i.reply({ content: 'DEMON could not save the reaction-role mapping. Its reaction was rolled back; no mapping was created.', ephemeral: true });
    }
    return i.reply({ content: `Reaction role saved: ${emoji.display} → ${role}. Members can add or remove the reaction to toggle the role.`, ephemeral: true });
  }
};
