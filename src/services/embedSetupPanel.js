import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import {
  createEmbedService, buildCustomEmbed, buildEmbedComponents,
  parseFields, parseSelectOptions
} from './embeds.js';
import { hasInteractionPermission } from './access.js';

const PREFIX = 'demon:embedpanel:';
const MANAGE = PermissionsBitField.Flags.ManageMessages;
const actionId = (action, templateId = 0, channelId = 'none') => PREFIX + action + ':' + templateId + ':' + channelId;

function validHttps(value) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { throw new TypeError('Enter a valid HTTPS URL.'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) throw new TypeError('Only valid HTTPS URLs without embedded credentials are allowed.');
  return url.toString();
}

function panelPayload(i, client, selectedId = 0, channelId = 'none', notice = '', confirmDelete = false) {
  const service = createEmbedService(client.database);
  const templates = service.list(i.guildId);
  const selected = selectedId ? service.get(selectedId, i.guildId) : null;
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Embed Builder Control Center')
    .setDescription((notice ? notice + '\n\n' : '') + 'Create and manage reusable embeds in this private builder. Select a template, choose a publish channel, then preview before publishing.')
    .addFields(
      { name: 'Saved templates', value: String(templates.length) + ' / 25', inline: true },
      { name: 'Selected template', value: selected ? '#' + selected.template_id + ' • ' + selected.name : 'None selected', inline: true },
      { name: 'Publish channel', value: channelId !== 'none' ? '<#' + channelId + '>' : 'Not selected', inline: true },
      { name: 'Template status', value: selected ? (selected.published_message_id ? 'Previously published' : 'Draft') : 'Create or select a template' }
    ).setFooter({ text: i.guild.name + ' • Manage Messages permission required.' });

  const templateMenu = new StringSelectMenuBuilder().setCustomId(actionId('template', 0, channelId))
    .setPlaceholder('Select an embed template');
  if (templates.length) {
    templateMenu.addOptions(templates.map(item => ({
      label: ('#' + item.template_id + ' ' + item.name).slice(0, 100),
      value: String(item.template_id),
      description: (item.title || 'Untitled template').slice(0, 100),
      default: selectedId === item.template_id
    })));
  } else {
    templateMenu.addOptions({ label: 'No templates yet', value: 'none', description: 'Create your first embed below.' }).setDisabled(true);
  }
  const channelMenu = new ChannelSelectMenuBuilder().setCustomId(actionId('channel', selectedId, 'none'))
    .setPlaceholder('Choose a publish channel').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);

  const hasSelection = Boolean(selected);
  const rowOne = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(actionId('create', selectedId, channelId)).setLabel('Create Template').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(actionId('edit', selectedId, channelId)).setLabel('Edit').setStyle(ButtonStyle.Primary).setDisabled(!hasSelection),
    new ButtonBuilder().setCustomId(actionId('fields', selectedId, channelId)).setLabel('Fields').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
    new ButtonBuilder().setCustomId(actionId('media', selectedId, channelId)).setLabel('Images').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
    new ButtonBuilder().setCustomId(actionId('preview', selectedId, channelId)).setLabel('Preview').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection)
  );
  const rowTwo = confirmDelete
    ? new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(actionId('links', selectedId, channelId)).setLabel('URL Buttons').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('dropdown', selectedId, channelId)).setLabel('Dropdown').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('publish', selectedId, channelId)).setLabel('Publish').setStyle(ButtonStyle.Success).setDisabled(!hasSelection || channelId === 'none'),
        new ButtonBuilder().setCustomId(actionId('delete-confirm', selectedId, channelId)).setLabel('Confirm Delete').setStyle(ButtonStyle.Danger).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('cancel-delete', selectedId, channelId)).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
      )
    : new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(actionId('links', selectedId, channelId)).setLabel('URL Buttons').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('dropdown', selectedId, channelId)).setLabel('Dropdown').setStyle(ButtonStyle.Secondary).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('publish', selectedId, channelId)).setLabel('Publish').setStyle(ButtonStyle.Success).setDisabled(!hasSelection || channelId === 'none'),
        new ButtonBuilder().setCustomId(actionId('delete', selectedId, channelId)).setLabel('Delete').setStyle(ButtonStyle.Danger).setDisabled(!hasSelection),
        new ButtonBuilder().setCustomId(actionId('refresh', selectedId, channelId)).setLabel('Refresh').setStyle(ButtonStyle.Secondary)
      );
  return { embeds: [embed], components: [
    new ActionRowBuilder().addComponents(templateMenu),
    new ActionRowBuilder().addComponents(channelMenu),
    rowOne,
    rowTwo
  ], ephemeral: true };
}

function canManage(i, client) {
  return i.inGuild() && hasInteractionPermission(i, MANAGE, client.database);
}

function makeModal(action, title, fields, templateId, channelId) {
  const modal = new ModalBuilder().setCustomId(actionId('modal-' + action, templateId, channelId)).setTitle(title);
  modal.addComponents(...fields.map(field => {
    const input = new TextInputBuilder().setCustomId(field.id).setLabel(field.label)
      .setStyle(field.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(Boolean(field.required)).setMaxLength(field.max || 1000);
    if (field.value) input.setValue(field.value);
    if (field.min) input.setMinLength(field.min);
    return new ActionRowBuilder().addComponents(input);
  }));
  return modal;
}

export function buildEmbedSetupPanel(i, client) {
  return panelPayload(i, client);
}

export async function handleEmbedSetupPanel(i, client) {
  if (!canManage(i, client)) {
    const payload = { content: 'You need Manage Messages permission to use the Embed Builder.', ephemeral: true };
    if (i.deferred || i.replied) return i.followUp(payload);
    return i.reply(payload);
  }
  const service = createEmbedService(client.database);
  const parts = i.customId.slice(PREFIX.length).split(':');
  const action = parts[0];
  const templateId = Number(parts[1]) || 0;
  const channelId = parts[2] || 'none';
  const selected = templateId ? service.get(templateId, i.guildId) : null;

  if (i.isStringSelectMenu() && action === 'template') {
    const next = Number(i.values[0]) || 0;
    return i.update(panelPayload(i, client, next, channelId));
  }
  if (i.isChannelSelectMenu() && action === 'channel') {
    const channel = await i.guild.channels.fetch(i.values[0]).catch(() => null);
    if (!channel || channel.guild?.id !== i.guildId || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      return i.reply({ content: 'Choose a text or announcement channel from this server.', ephemeral: true });
    }
    const bot = await i.guild.members.fetchMe();
    if (!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
      return i.reply({ content: 'DEMON needs View Channel, Send Messages and Embed Links in that channel.', ephemeral: true });
    }
    return i.update(panelPayload(i, client, templateId, channel.id, 'Publish channel selected.'));
  }

  if (i.isModalSubmit()) {
    if (action === 'modal-create') {
      if (service.list(i.guildId).length >= 25) return i.reply({ content: 'This server has reached the 25-template limit. Delete an unused template first.', ephemeral: true });
      const name = i.fields.getTextInputValue('name').trim();
      const title = i.fields.getTextInputValue('title').trim();
      const description = i.fields.getTextInputValue('description').trim();
      const color = i.fields.getTextInputValue('color').trim() || '9f1239';
      const author = i.fields.getTextInputValue('author').trim();
      if (!name) return i.reply({ content: 'Template name is required.', ephemeral: true });
      if (!/^[0-9a-fA-F]{6}$/.test(color)) return i.reply({ content: 'Color must be six hexadecimal characters without #.', ephemeral: true });
      if (!title && !description) return i.reply({ content: 'Add a title or description before saving.', ephemeral: true });
      const row = service.create({ guildId: i.guildId, name, title: title || null, description: description || null, color, author: author || null, fields: [], actorId: i.user.id });
      return i.update(panelPayload(i, client, row.template_id, channelId, 'Template created.'));
    }
    if (!selected) return i.reply({ content: 'This template no longer exists. Refresh the builder and select another.', ephemeral: true });
    if (action === 'modal-edit') {
      const title = i.fields.getTextInputValue('title').trim();
      const description = i.fields.getTextInputValue('description').trim();
      const color = i.fields.getTextInputValue('color').trim() || '9f1239';
      const author = i.fields.getTextInputValue('author').trim();
      const footer = i.fields.getTextInputValue('footer').trim();
      if (!/^[0-9a-fA-F]{6}$/.test(color)) return i.reply({ content: 'Color must be six hexadecimal characters without #.', ephemeral: true });
      service.update(templateId, i.guildId, { title: title || null, description: description || null, color, author: author || null, footer: footer || null });
      return i.update(panelPayload(i, client, templateId, channelId, 'Template details saved.'));
    }
    if (action === 'modal-fields') {
      let fields;
      try { fields = parseFields(i.fields.getTextInputValue('fields')); }
      catch (error) { return i.reply({ content: error.message, ephemeral: true }); }
      if (fields.length > 25) return i.reply({ content: 'Discord allows at most 25 fields.', ephemeral: true });
      service.update(templateId, i.guildId, { fields });
      return i.update(panelPayload(i, client, templateId, channelId, 'Embed fields saved.'));
    }
    if (action === 'modal-media') {
      let thumbnail_url, image_url;
      try {
        thumbnail_url = validHttps(i.fields.getTextInputValue('thumbnail_url').trim());
        image_url = validHttps(i.fields.getTextInputValue('image_url').trim());
      } catch (error) { return i.reply({ content: error.message, ephemeral: true }); }
      service.update(templateId, i.guildId, { thumbnail_url, image_url });
      return i.update(panelPayload(i, client, templateId, channelId, 'Image URLs saved.'));
    }
    if (action === 'modal-links') {
      const raw = i.fields.getTextInputValue('links').trim();
      let links;
      try {
        links = raw ? raw.split(';').map(part => {
          const split = part.indexOf('|');
          if (split < 1) throw new TypeError('URL buttons use Label|https://example.com;Label|https://example.org format.');
          const label = part.slice(0, split).trim();
          const url = validHttps(part.slice(split + 1).trim());
          if (!label || label.length > 80 || !url) throw new TypeError('Each URL button needs a label (1–80 characters) and a valid HTTPS URL.');
          return { label, url };
        }) : [];
      } catch (error) { return i.reply({ content: error.message, ephemeral: true }); }
      if (links.length > 5) return i.reply({ content: 'A template can have at most five URL buttons.', ephemeral: true });
      service.setComponents(templateId, i.guildId, { ...selected.components, links });
      return i.update(panelPayload(i, client, templateId, channelId, 'URL buttons saved.'));
    }
    if (action === 'modal-dropdown') {
      let options;
      try { options = parseSelectOptions(i.fields.getTextInputValue('options')); }
      catch (error) { return i.reply({ content: error.message, ephemeral: true }); }
      const placeholder = i.fields.getTextInputValue('placeholder').trim() || 'Choose an option';
      service.setComponents(templateId, i.guildId, { ...selected.components, select: { placeholder, options } });
      return i.update(panelPayload(i, client, templateId, channelId, 'Dropdown saved.'));
    }
  }

  if (!i.isButton()) return;
  if (action === 'refresh') return i.update(panelPayload(i, client, templateId, channelId));
  if (action === 'create') {
    return i.showModal(makeModal('create', 'Create Embed Template', [
      { id: 'name', label: 'Template name', required: true, max: 60, min: 1 },
      { id: 'title', label: 'Embed title', max: 256 },
      { id: 'description', label: 'Embed description', paragraph: true, max: 4000 },
      { id: 'color', label: 'Hex color (without #)', max: 6 },
      { id: 'author', label: 'Author label', max: 256 }
    ], templateId, channelId));
  }
  if (!selected) return i.reply({ content: 'Select a saved template first.', ephemeral: true });
  if (action === 'edit') return i.showModal(makeModal('edit', 'Edit Embed Template', [
    { id: 'title', label: 'Embed title (blank clears)', max: 256, value: selected.title || '' },
    { id: 'description', label: 'Description (blank clears)', paragraph: true, max: 4000, value: selected.description || '' },
    { id: 'color', label: 'Hex color (without #)', max: 6, value: selected.color || '9f1239' },
    { id: 'author', label: 'Author label (blank clears)', max: 256, value: selected.author || '' },
    { id: 'footer', label: 'Footer text (blank clears)', max: 2048, value: selected.footer || '' }
  ], templateId, channelId));
  if (action === 'fields') return i.showModal(makeModal('fields', 'Edit Embed Fields', [
    { id: 'fields', label: 'Name|Value;Name|Value (blank clears)', paragraph: true, max: 3000, value: (selected.fields || []).map(field => field.name + '|' + field.value).join(';') }
  ], templateId, channelId));
  if (action === 'media') return i.showModal(makeModal('media', 'Set Embed Images', [
    { id: 'thumbnail_url', label: 'Thumbnail HTTPS URL (blank clears)', max: 1000, value: selected.thumbnail_url || '' },
    { id: 'image_url', label: 'Main image HTTPS URL (blank clears)', max: 1000, value: selected.image_url || '' }
  ], templateId, channelId));
  if (action === 'links') return i.showModal(makeModal('links', 'Configure URL Buttons', [
    { id: 'links', label: 'Label|HTTPS URL;Label|HTTPS URL', paragraph: true, max: 2500, value: (selected.components.links || []).map(link => link.label + '|' + link.url).join(';') }
  ], templateId, channelId));
  if (action === 'dropdown') return i.showModal(makeModal('dropdown', 'Configure Interactive Dropdown', [
    { id: 'placeholder', label: 'Dropdown placeholder', max: 150, value: selected.components.select?.placeholder || 'Choose an option' },
    { id: 'options', label: 'Label|Description|Response;...', paragraph: true, max: 4000, value: (selected.components.select?.options || []).map(option => option.label + '|' + option.description + '|' + option.response).join(';') }
  ], templateId, channelId));
  if (action === 'preview') {
    try { return i.reply({ embeds: [buildCustomEmbed(selected)], components: buildEmbedComponents(selected), ephemeral: true }); }
    catch { return i.reply({ content: 'This template cannot be previewed. Check its embed content and component settings.', ephemeral: true }); }
  }
  if (action === 'publish') {
    if (channelId === 'none') return i.reply({ content: 'Choose a publish channel first.', ephemeral: true });
    const channel = await i.guild.channels.fetch(channelId).catch(() => null);
    const bot = await i.guild.members.fetchMe();
    if (!channel || !channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
      return i.reply({ content: 'The selected channel is missing or DEMON lacks permission to publish there.', ephemeral: true });
    }
    try {
      const sent = await channel.send({ embeds: [buildCustomEmbed(selected)], components: buildEmbedComponents(selected), allowedMentions: { parse: [] } });
      service.markPublished(templateId, i.guildId, channel.id, sent.id);
      return i.update(panelPayload(i, client, templateId, channelId, 'Published in ' + channel.toString() + '.'));
    } catch {
      return i.reply({ content: 'Could not publish this template. Check its content and channel permissions.', ephemeral: true });
    }
  }
  if (action === 'delete') return i.update(panelPayload(i, client, templateId, channelId, 'Delete this template? Confirm to permanently remove its saved configuration.', true));
  if (action === 'delete-confirm') {
    service.remove(templateId, i.guildId);
    return i.update(panelPayload(i, client, 0, channelId, 'Template deleted. Previously published Discord messages are not removed.'));
  }
  if (action === 'cancel-delete') return i.update(panelPayload(i, client, templateId, channelId, 'Deletion cancelled.'));
}
