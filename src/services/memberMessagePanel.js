import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createMemberMessageService, buildMemberMessage } from './memberMessages.js';
import { hasInteractionPermission } from './access.js';

const DEFAULTS = {
  welcome: 'Welcome {user} to **{server}**! You are member #{memberCount}.',
  goodbye: '**{username}** has left **{server}**. We now have {memberCount} members.'
};
const TITLES = { welcome: 'Welcome Control Center', goodbye: 'Goodbye Control Center' };
const prefix = (type, action) => 'demon:memberpanel:' + type + ':' + action;

function panelPayload(i, client, type, notice) {
  const cfg = createMemberMessageService(client.database).get(i.guildId, type);
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • ' + TITLES[type])
    .setDescription((notice ? notice + '\n\n' : '') + 'Configure this feature independently. Select a destination, customize the message and preview before enabling it.')
    .addFields(
      { name: 'Status', value: cfg ? (cfg.enabled ? '🟢 ENABLED' : '⚪ DISABLED') : '⚪ NOT CONFIGURED', inline: true },
      { name: 'Destination', value: cfg ? '<#' + cfg.channel_id + '>' : 'Not selected', inline: true },
      { name: 'Banner', value: cfg?.banner_url ? 'Configured' : 'Not configured', inline: true },
      { name: 'Message template', value: (cfg?.template || DEFAULTS[type]).slice(0, 900) }
    ).setFooter({ text: i.guild.name + ' • Only members with Manage Server can control this panel.' });
  const channel = new ChannelSelectMenuBuilder().setCustomId(prefix(type, 'channel'))
    .setPlaceholder('Choose a text channel').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1);
  const actions = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(prefix(type, 'message')).setLabel('Edit Message').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(prefix(type, 'banner')).setLabel('Set Banner URL').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(prefix(type, 'preview')).setLabel('Preview').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(prefix(type, 'toggle')).setLabel(cfg?.enabled ? 'Disable' : 'Enable').setStyle(cfg?.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
  );
  const extras = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(prefix(type, 'clear-banner')).setLabel('Clear Banner').setStyle(ButtonStyle.Secondary).setDisabled(!cfg?.banner_url),
    new ButtonBuilder().setCustomId(prefix(type, 'refresh')).setLabel('Refresh').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(channel), actions, extras], ephemeral: true };
}

function allowed(i, client) {
  return i.inGuild() && hasInteractionPermission(i, PermissionsBitField.Flags.ManageGuild, client.database);
}

export function buildMemberMessagePanel(i, client, type) {
  if (!['welcome', 'goodbye'].includes(type)) throw new TypeError('Invalid member message panel type.');
  return panelPayload(i, client, type);
}

export async function handleMemberMessagePanel(i, client) {
  const [, , type, action] = i.customId.split(':');
  if (!['welcome', 'goodbye'].includes(type)) return;
  if (!allowed(i, client)) {
    const payload = { content: 'You need Manage Server permission to use this control panel.', ephemeral: true };
    if (i.deferred || i.replied) return i.followUp(payload);
    return i.reply(payload);
  }
  const service = createMemberMessageService(client.database);
  const cfg = service.get(i.guildId, type);

  if (i.isChannelSelectMenu() && action === 'channel') {
    const channel = await i.guild.channels.fetch(i.values[0]).catch(() => null);
    const bot = await i.guild.members.fetchMe();
    const needed = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks];
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || !channel.permissionsFor(bot)?.has(needed)) {
      return i.reply({ content: 'That channel is unavailable or DEMON lacks View Channel, Send Messages and Embed Links.', ephemeral: true });
    }
    service.set({ guildId: i.guildId, type, channelId: channel.id, template: cfg?.template || DEFAULTS[type], actorId: i.user.id });
    return i.update(panelPayload(i, client, type, 'Destination saved: ' + channel.toString()));
  }

  if (i.isModalSubmit()) {
    if (!cfg) return i.reply({ content: 'Select a destination channel first.', ephemeral: true });
    if (action === 'message-modal') {
      const template = i.fields.getTextInputValue('template').trim();
      if (!template) return i.reply({ content: 'Message cannot be empty.', ephemeral: true });
      service.set({ guildId: i.guildId, type, template, actorId: i.user.id });
      return i.update(panelPayload(i, client, type, 'Message template saved.'));
    }
    if (action === 'banner-modal') {
      const raw = i.fields.getTextInputValue('banner_url').trim();
      let url = null;
      if (raw) {
        try {
          const parsed = new URL(raw);
          if (parsed.protocol !== 'https:') throw new Error('https required');
          url = parsed.toString();
        } catch {
          return i.reply({ content: 'Enter a valid HTTPS image URL, or leave it empty to clear the banner.', ephemeral: true });
        }
      }
      service.set({ guildId: i.guildId, type, bannerUrl: url, actorId: i.user.id });
      return i.update(panelPayload(i, client, type, url ? 'Banner URL saved.' : 'Banner cleared.'));
    }
  }

  if (action === 'message') {
    const modal = new ModalBuilder().setCustomId(prefix(type, 'message-modal')).setTitle('Edit ' + type + ' message');
    const input = new TextInputBuilder().setCustomId('template').setLabel('Message template').setStyle(TextInputStyle.Paragraph)
      .setMaxLength(1000).setRequired(true).setValue(cfg?.template || DEFAULTS[type]);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return i.showModal(modal);
  }
  if (action === 'banner') {
    const modal = new ModalBuilder().setCustomId(prefix(type, 'banner-modal')).setTitle('Set ' + type + ' banner');
    const input = new TextInputBuilder().setCustomId('banner_url').setLabel('HTTPS image URL (blank clears it)')
      .setStyle(TextInputStyle.Short).setMaxLength(1000).setRequired(false).setValue(cfg?.banner_url || '');
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return i.showModal(modal);
  }
  if (action === 'preview') {
    if (!cfg) return i.reply({ content: 'Select a destination channel and save the configuration first.', ephemeral: true });
    const member = await i.guild.members.fetch(i.user.id);
    return i.reply({ ...buildMemberMessage(member, cfg, type), ephemeral: true });
  }
  if (action === 'toggle') {
    if (!cfg) return i.reply({ content: 'Select a destination channel first.', ephemeral: true });
    if (cfg.enabled) service.disable(i.guildId, type, i.user.id);
    else service.enable(i.guildId, type, i.user.id);
    return i.update(panelPayload(i, client, type, type + ' messages ' + (cfg.enabled ? 'disabled.' : 'enabled.')));
  }
  if (action === 'clear-banner') {
    if (!cfg) return i.reply({ content: 'No configuration exists yet.', ephemeral: true });
    service.set({ guildId: i.guildId, type, bannerUrl: null, actorId: i.user.id });
    return i.update(panelPayload(i, client, type, 'Banner cleared.'));
  }
  if (action === 'refresh') return i.update(panelPayload(i, client, type));
}
