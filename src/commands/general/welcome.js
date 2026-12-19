import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createMemberMessageService, buildMemberMessage } from '../../services/memberMessages.js';
const DEFAULT = 'Welcome {user} to **{server}**! You are member #{member_count}.';
export default {
  category: 'welcome',
  data: new SlashCommandBuilder().setName('welcome').setDescription('Configure welcome messages.')
    .addSubcommand(s => s.setName('setup').setDescription('Set welcome channel, text and optional banner.')
      .addChannelOption(o => o.setName('channel').setDescription('Welcome destination').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(o => o.setName('message').setDescription('Placeholders: {user}, {username}, {server}, {member_count}, {id}, {created_at}, {joined_at}').setMaxLength(1000))
      .addAttachmentOption(o => o.setName('banner').setDescription('Optional welcome banner image')))
    .addSubcommand(s => s.setName('disable').setDescription('Disable welcome messages.'))
    .addSubcommand(s => s.setName('status').setDescription('Show welcome configuration.'))
    .addSubcommand(s => s.setName('test').setDescription('Preview the welcome message for yourself.')),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (!i.memberPermissions.has(PermissionsBitField.Flags.ManageGuild)) return i.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    const service = createMemberMessageService(client.database);
    const sub = i.options.getSubcommand();
    if (sub === 'setup') {
      const channel = i.options.getChannel('channel', true);
      const attachment = i.options.getAttachment('banner');
      if (attachment && (!attachment.contentType || !attachment.contentType.startsWith('image/') || attachment.size > 8 * 1024 * 1024)) return i.reply({ content: 'Banner must be an image no larger than 8 MB.', ephemeral: true });
      const bot = await i.guild.members.fetchMe();
      if (!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) return i.reply({ content: 'I need View Channel, Send Messages and Embed Links in that channel.', ephemeral: true });
      service.set({ guildId: i.guildId, type: 'welcome', channelId: channel.id, template: i.options.getString('message') || DEFAULT, bannerUrl: attachment?.url, actorId: i.user.id });
      return i.reply({ content: 'Welcome messages enabled in ' + channel + '. Use /welcome test to preview.', ephemeral: true });
    }
    if (sub === 'disable') return i.reply({ content: service.disable(i.guildId, 'welcome', i.user.id) ? 'Welcome messages disabled.' : 'Welcome messages were not configured.', ephemeral: true });
    const config = service.get(i.guildId, 'welcome');
    if (sub === 'status') return i.reply({ content: config ? 'Welcome: ' + (config.enabled ? 'ENABLED' : 'DISABLED') + '\nChannel: <#' + config.channel_id + '>\nBanner: ' + (config.banner_url ? 'Configured' : 'None') + '\nText: ' + config.template : 'Welcome messages are not configured.', ephemeral: true });
    if (!config || !config.enabled) return i.reply({ content: 'Configure welcome messages first with /welcome setup.', ephemeral: true });
    const member = await i.guild.members.fetch(i.user.id);
    return i.reply({ ...buildMemberMessage(member, config, 'welcome'), ephemeral: true });
  }
};