import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createMemberMessageService, buildMemberMessage } from '../../services/memberMessages.js';

const TYPE = 'goodbye';
const DEFAULT = '**{username}** has left **{server}**. We now have {memberCount} members.';
const PLACEHOLDERS = 'Placeholders: {user}, {username}, {server}, {memberCount}, {memberNumber}, {userId}, {createdAt}, {joinedAt}.';

export default {
  category: 'welcome',
  data: new SlashCommandBuilder().setName('goodbye').setDescription('Configure goodbye messages.')
    .addSubcommand(s => s.setName('setup').setDescription('Create or replace goodbye settings.')
      .addChannelOption(o => o.setName('channel').setDescription('Goodbye destination').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(o => o.setName('message').setDescription(PLACEHOLDERS).setMaxLength(1000))
      .addAttachmentOption(o => o.setName('banner').setDescription('Optional separate banner image')))
    .addSubcommand(s => s.setName('edit').setDescription('Edit message, channel or banner without resetting other settings.')
      .addChannelOption(o => o.setName('channel').setDescription('New destination channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption(o => o.setName('message').setDescription(PLACEHOLDERS).setMaxLength(1000))
      .addAttachmentOption(o => o.setName('banner').setDescription('Replace the banner image'))
      .addBooleanOption(o => o.setName('clear_banner').setDescription('Remove the currently saved banner')))
    .addSubcommand(s => s.setName('preview').setDescription('Show an ephemeral preview for yourself.'))
    .addSubcommand(s => s.setName('test').setDescription('Alias for preview; does not post publicly.'))
    .addSubcommand(s => s.setName('status').setDescription('Show current configuration.'))
    .addSubcommand(s => s.setName('enable').setDescription('Enable configured messages.'))
    .addSubcommand(s => s.setName('disable').setDescription('Disable configured messages.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return i.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    const service = createMemberMessageService(client.database);
    const sub = i.options.getSubcommand();

    if (sub === 'setup' || sub === 'edit') {
      const current = service.get(i.guildId, TYPE);
      if (sub === 'edit' && !current) return i.reply({ content: 'No goodbye configuration exists. Run /goodbye setup first.', ephemeral: true });
      const channel = i.options.getChannel('channel') || (sub === 'setup' ? null : await i.guild.channels.fetch(current.channel_id).catch(() => null));
      if (!channel) return i.reply({ content: 'Select a destination channel.', ephemeral: true });
      const message = i.options.getString('message');
      const attachment = i.options.getAttachment('banner');
      const clearBanner = i.options.getBoolean('clear_banner') === true;
      if (attachment && (!attachment.contentType?.startsWith('image/') || attachment.size > 8 * 1024 * 1024)) {
        return i.reply({ content: 'Banner must be an image no larger than 8 MB.', ephemeral: true });
      }
      if (attachment && clearBanner) return i.reply({ content: 'Choose either a new banner or clear_banner, not both.', ephemeral: true });
      if (sub === 'edit' && !i.options.getChannel('channel') && message === null && !attachment && !clearBanner) {
        return i.reply({ content: 'Provide at least one field to edit.', ephemeral: true });
      }
      const bot = await i.guild.members.fetchMe();
      const needed = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks];
      if (!channel.permissionsFor(bot)?.has(needed)) return i.reply({ content: 'I need View Channel, Send Messages and Embed Links in that channel.', ephemeral: true });
      service.set({
        guildId: i.guildId,
        type: TYPE,
        channelId: channel.id,
        template: message ?? (current?.template || DEFAULT),
        bannerUrl: clearBanner ? null : (attachment ? attachment.url : undefined),
        actorId: i.user.id
      });
      return i.reply({ content: 'Goodbye messages saved and enabled in ' + channel + '. Use /goodbye preview to check the layout.', ephemeral: true });
    }

    if (sub === 'disable') return i.reply({ content: service.disable(i.guildId, TYPE, i.user.id) ? 'Goodbye messages disabled.' : 'Goodbye messages are not configured.', ephemeral: true });
    if (sub === 'enable') return i.reply({ content: service.enable(i.guildId, TYPE, i.user.id) ? 'Goodbye messages enabled.' : 'Goodbye messages are not configured.', ephemeral: true });

    const config = service.get(i.guildId, TYPE);
    if (sub === 'status') {
      if (!config) return i.reply({ content: 'Goodbye messages are not configured.', ephemeral: true });
      return i.reply({ content: [
        'Goodbye: ' + (config.enabled ? 'ENABLED' : 'DISABLED'),
        'Channel: <#' + config.channel_id + '>',
        'Banner: ' + (config.banner_url ? 'Configured' : 'None'),
        'Message: ' + config.template
      ].join('\\n'), ephemeral: true });
    }
    if (!config || !config.enabled) return i.reply({ content: 'Configure and enable goodbye messages first with /goodbye setup.', ephemeral: true });
    const member = await i.guild.members.fetch(i.user.id);
    return i.reply({ ...buildMemberMessage(member, config, TYPE), ephemeral: true });
  }
};
