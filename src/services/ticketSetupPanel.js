import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  RoleSelectMenuBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createTicketService, buildTicketPanel, isPrivateTranscriptArchive, hasTicketBotPermissions, captureTicketAccessOverwrite, restoreTicketAccessOverwrite } from './tickets.js';

const PREFIX = 'demon:ticketpanel:';
const MANAGE = PermissionsBitField.Flags.ManageChannels;
const BOT_PANEL_PERMS = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks];

function panelPayload(i, client, notice) {
  const service = createTicketService(client.database);
  const cfg = service.getSettings(i.guildId);
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Ticket Control Center')
    .setDescription((notice ? notice + '\n\n' : '') + 'Configure the ticket system here. Select the panel channel first, then set its category, support role, transcript archive and ticket limit. Publish only when the settings are ready.')
    .addFields(
      { name: 'Panel channel', value: cfg?.panel_channel_id ? '<#' + cfg.panel_channel_id + '>' : 'Not configured', inline: true },
      { name: 'Ticket category', value: cfg?.category_id ? '<#' + cfg.category_id + '>' : 'Default server category', inline: true },
      { name: 'Support role', value: cfg?.support_role_id ? '<@&' + cfg.support_role_id + '>' : 'Not configured', inline: true },
      { name: 'Transcript archive', value: cfg?.transcript_channel_id ? '<#' + cfg.transcript_channel_id + '>' : 'Not configured', inline: true },
      { name: 'Maximum open tickets per member', value: String(cfg?.max_open_tickets ?? 1), inline: true },
      { name: 'Setup state', value: !cfg ? 'Not configured' : cfg.panel_message_id ? 'Settings saved • panel published' : cfg.panel_channel_id ? 'Settings saved • ready to publish' : 'Panel channel not selected' }
    ).setFooter({ text: i.guild.name + ' • Manage Channels + Manage Roles required for full ticket access.' });

  const panelChannel = new ChannelSelectMenuBuilder().setCustomId(PREFIX + 'panel-channel')
    .setPlaceholder('1. Select ticket panel channel').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
  const category = new ChannelSelectMenuBuilder().setCustomId(PREFIX + 'category')
    .setPlaceholder('2. Select ticket category').setChannelTypes(ChannelType.GuildCategory);
  const archive = new ChannelSelectMenuBuilder().setCustomId(PREFIX + 'archive')
    .setPlaceholder('3. Select transcript archive').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
  const role = new RoleSelectMenuBuilder().setCustomId(PREFIX + 'support-role')
    .setPlaceholder('4. Select support team role').setMinValues(1).setMaxValues(1);
  const actions = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(PREFIX + 'max').setLabel('Ticket Limit').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PREFIX + 'clear-category').setLabel('Clear Category').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PREFIX + 'clear-archive').setLabel('Clear Archive').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PREFIX + 'clear-role').setLabel('Clear Support Role').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PREFIX + 'publish').setLabel('Publish Panel').setStyle(ButtonStyle.Success).setDisabled(!cfg?.panel_channel_id)
  );
  return { embeds: [embed], components: [
    new ActionRowBuilder().addComponents(panelChannel),
    new ActionRowBuilder().addComponents(category),
    new ActionRowBuilder().addComponents(archive),
    new ActionRowBuilder().addComponents(role),
    actions
  ], ephemeral: true };
}

function savePatch(service, guildId, current, patch, actorId) {
  service.configure({
    guildId,
    panelChannelId: patch.panelChannelId ?? current?.panel_channel_id,
    categoryId: patch.categoryId === undefined ? current?.category_id : patch.categoryId,
    supportRoleId: patch.supportRoleId === undefined ? current?.support_role_id : patch.supportRoleId,
    transcriptChannelId: patch.transcriptChannelId === undefined ? current?.transcript_channel_id : patch.transcriptChannelId,
    maxOpenTickets: current?.max_open_tickets ?? 1,
    actorId
  });
}

const SUPPORT_ACCESS_FLAGS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true };
const SUPPORT_ACCESS_CLEAR = { ViewChannel: null, SendMessages: null, ReadMessageHistory: null };

export async function migrateTicketSupportRoleAccess(guild, service, oldRoleId, newRoleId, saveSettings) {
  if (oldRoleId === newRoleId) {
    try { saveSettings(); return { ok: true, changed: 0 }; }
    catch { return { ok: false, reason: 'Support role settings could not be saved. No ticket permissions were changed.' }; }
  }
  const plans = [];
  const addPlan = (channel, clearPatch, grantPatch, strictOldAccess) => {
    const overwrites = channel.permissionOverwrites?.cache;
    if (newRoleId && newRoleId !== oldRoleId && overwrites?.has(newRoleId)) {
      return { ok: false, reason: 'A channel already has a custom overwrite for the new support role. Review it manually before changing roles; no permissions were changed.' };
    }
    if (oldRoleId && overwrites?.has(oldRoleId)) {
      const snapshot = captureTicketAccessOverwrite(channel, oldRoleId);
      const values = Object.keys(clearPatch).map(flag => snapshot[flag]);
      if (values.some(value => value === false) || (strictOldAccess && values.some(value => value !== true))) {
        return { ok: false, reason: 'An existing channel has custom permissions for the current support role. Review it manually before changing roles; no permissions were changed.' };
      }
    }
    plans.push({ channel, clearPatch, grantPatch, snapshots: new Map([
      ...(oldRoleId ? [[oldRoleId, { values: captureTicketAccessOverwrite(channel, oldRoleId), exists: overwrites?.has(oldRoleId) || false }]] : []),
      ...(newRoleId && newRoleId !== oldRoleId ? [[newRoleId, { values: captureTicketAccessOverwrite(channel, newRoleId), exists: overwrites?.has(newRoleId) || false }]] : [])
    ]) });
    return { ok: true };
  };

  for (const ticket of service.listAll(guild.id)) {
    let channel;
    try { channel = await guild.channels.fetch(ticket.channel_id); }
    catch (error) {
      if (error?.code === 10003) continue;
      return { ok: false, reason: 'DEMON could not verify every existing ticket channel. The support role was not changed.' };
    }
    if (!channel || channel.guild?.id !== guild.id) return { ok: false, reason: 'An existing ticket channel could not be verified as belonging to this server. The support role was not changed.' };
    const result = addPlan(channel, SUPPORT_ACCESS_CLEAR, SUPPORT_ACCESS_FLAGS, true);
    if (!result.ok) return result;
  }

  const settings = service.getSettings?.(guild.id);
  if (settings?.transcript_channel_id) {
    let archive;
    try { archive = await guild.channels.fetch(settings.transcript_channel_id); }
    catch (error) {
      if (error?.code !== 10003) return { ok: false, reason: 'DEMON could not verify the transcript archive. The support role was not changed.' };
    }
    if (archive) {
      if (archive.guild?.id !== guild.id) return { ok: false, reason: 'The transcript archive is not in this server. The support role was not changed.' };
      let bot;
      try { bot = await guild.members.fetchMe(); }
      catch { return { ok: false, reason: 'DEMON could not verify its access to the transcript archive. The support role was not changed.' }; }
      if (!isPrivateTranscriptArchive(archive, guild.id, guild.roles.everyone.id, oldRoleId ? [oldRoleId] : [], [bot.id])) {
        return { ok: false, reason: 'The transcript archive has additional or unexpected access permissions. Review its privacy settings manually before changing the support role; no permissions were changed.' };
      }
      const result = addPlan(archive, { ViewChannel: null }, { ViewChannel: true }, false);
      if (!result.ok) return { ok: false, reason: 'Transcript archive: ' + result.reason };
    }
  }

  const changed = [];
  const rollback = async () => {
    let ok = true;
    for (const plan of [...changed].reverse()) {
      for (const [roleId, state] of plan.snapshots) {
        if (state.exists) {
          if (!await restoreTicketAccessOverwrite(plan.channel, roleId, state.values)) ok = false;
        } else {
          try { await plan.channel.permissionOverwrites.delete(roleId); }
          catch { if (plan.channel.permissionOverwrites.cache?.has(roleId)) ok = false; }
        }
      }
    }
    return ok;
  };
  for (const plan of plans) {
    changed.push(plan);
    try {
      if (oldRoleId && plan.snapshots.get(oldRoleId)?.exists) await plan.channel.permissionOverwrites.edit(oldRoleId, plan.clearPatch);
      if (newRoleId) await plan.channel.permissionOverwrites.edit(newRoleId, plan.grantPatch);
    } catch {
      const restored = await rollback();
      return { ok: false, reason: restored
        ? 'DEMON could not update ticket/archive permissions. All earlier changes were rolled back; the support role was not changed.'
        : 'A ticket/archive permission update failed and rollback was incomplete. Keep the current support role unchanged and manually review affected channels before continuing.' };
    }
  }
  try {
    saveSettings();
    return { ok: true, changed: changed.length };
  } catch {
    const restored = await rollback();
    return { ok: false, reason: restored
      ? 'Support role settings could not be saved. Ticket/archive permissions were restored.'
      : 'Support role settings could not be saved and permission rollback was incomplete. Manually review affected channels before changing roles again.' };
  }
}

function canManage(i) {
  return i.inGuild() && i.memberPermissions?.has(MANAGE);
}

export async function removePublishedTicketPanel(guild, current, service, actorId) {
  if (!current?.panel_message_id || !current?.panel_channel_id) return { ok: true, removed: false };
  let channel;
  try {
    channel = await guild.channels.fetch(current.panel_channel_id);
  } catch (error) {
    if (error?.code !== 10003) return { ok: false, reason: 'DEMON could not access the old panel channel. The channel change was not saved.' };
  }
  if (channel) {
    let message;
    try {
      message = await channel.messages.fetch(current.panel_message_id);
    } catch (error) {
      if (error?.code !== 10008) return { ok: false, reason: 'DEMON could not verify the old panel message. The channel change was not saved.' };
    }
    if (message) {
      try {
        await message.delete('DEMON ticket panel moved to a different channel');
      } catch {
        return { ok: false, reason: 'DEMON could not remove the old ticket panel. Check Manage Messages permission; the channel change was not saved.' };
      }
    }
  }
  if (!service.setPanelMessage(guild.id, null, actorId)) {
    return { ok: false, reason: 'The old panel was removed, but its saved reference could not be cleared. Please reopen /ticket setup and retry.' };
  }
  return { ok: true, removed: true };
}

export function buildTicketSetupPanel(i, client) {
  return panelPayload(i, client);
}

export async function handleTicketSetupPanel(i, client) {
  if (!canManage(i)) {
    const payload = { content: 'You need Manage Channels permission to use the Ticket Control Center.', ephemeral: true };
    if (i.deferred || i.replied) return i.followUp(payload);
    return i.reply(payload);
  }
  const service = createTicketService(client.database);
  const current = service.getSettings(i.guildId);
  const action = i.customId.slice(PREFIX.length);

  if (i.isChannelSelectMenu()) {
    const channel = await i.guild.channels.fetch(i.values[0]).catch(() => null);
    if (!channel || channel.guild?.id !== i.guildId) return i.reply({ content: 'Choose a channel from this server.', ephemeral: true });
    const bot = await i.guild.members.fetchMe();

    if (action === 'panel-channel') {
      if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return i.reply({ content: 'Choose a text or announcement channel for the ticket panel.', ephemeral: true });
      if (!hasTicketBotPermissions(bot) || !channel.permissionsFor(bot)?.has(BOT_PANEL_PERMS)) return i.reply({ content: 'DEMON needs server-level Manage Channels and Manage Roles, plus View Channel, Send Messages and Embed Links in the panel channel.', ephemeral: true });
      if (current?.panel_channel_id && current.panel_channel_id !== channel.id && current.panel_message_id) {
        const cleanup = await removePublishedTicketPanel(i.guild, current, service, i.user.id);
        if (!cleanup.ok) return i.reply({ content: cleanup.reason, ephemeral: true });
      }
      savePatch(service, i.guildId, current, { panelChannelId: channel.id }, i.user.id);
      return i.update(panelPayload(i, client, 'Panel channel saved: ' + channel.toString() + (current?.panel_channel_id !== channel.id && current?.panel_message_id ? '. The old published panel was removed; publish the new panel when ready.' : '')));
    }
    if (!current?.panel_channel_id) return i.reply({ content: 'Select and save the panel channel first.', ephemeral: true });
    if (action === 'category') {
      if (channel.type !== ChannelType.GuildCategory) return i.reply({ content: 'Choose a category channel.', ephemeral: true });
      savePatch(service, i.guildId, current, { categoryId: channel.id }, i.user.id);
      return i.update(panelPayload(i, client, 'Ticket category saved.'));
    }
    if (action === 'archive') {
      if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return i.reply({ content: 'Choose a text channel for transcripts.', ephemeral: true });
      if (!isPrivateTranscriptArchive(channel, i.guildId, i.guild.roles.everyone.id, current.support_role_id ? [current.support_role_id] : [], [bot.id])) return i.reply({ content: 'Transcript archives must deny @everyone and grant View Channel only to the configured support role and DEMON. Review the archive channel overwrites.', ephemeral: true });
      const required = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AttachFiles];
      if (!channel.permissionsFor(bot)?.has(required)) return i.reply({ content: 'DEMON needs View Channel, Send Messages and Attach Files in the transcript channel.', ephemeral: true });
      savePatch(service, i.guildId, current, { transcriptChannelId: channel.id }, i.user.id);
      return i.update(panelPayload(i, client, 'Transcript archive saved.'));
    }
  }

  if (i.isRoleSelectMenu() && action === 'support-role') {
    if (!current?.panel_channel_id) return i.reply({ content: 'Select and save the panel channel first.', ephemeral: true });
    const role = await i.guild.roles.fetch(i.values[0]).catch(() => null);
    if (!role || role.id === i.guildId || role.managed || role.guild.id !== i.guildId) return i.reply({ content: 'Choose a normal, non-managed role from this server.', ephemeral: true });
    await i.deferUpdate();
    const migration = await migrateTicketSupportRoleAccess(i.guild, service, current?.support_role_id || null, role.id, () => savePatch(service, i.guildId, current, { supportRoleId: role.id }, i.user.id));
    if (!migration.ok) return i.editReply(panelPayload(i, client, migration.reason));
    return i.editReply(panelPayload(i, client, 'Support role saved: ' + role.toString() + '. Updated access in ' + migration.changed + ' existing ticket/archive channel(s).'));
  }

  if (i.isModalSubmit() && action === 'max-modal') {
    if (!current?.panel_channel_id) return i.reply({ content: 'Select the panel channel first.', ephemeral: true });
    const value = Number(i.fields.getTextInputValue('max_open'));
    if (!Number.isInteger(value) || value < 1 || value > 5) return i.reply({ content: 'Enter a whole number from 1 to 5.', ephemeral: true });
    service.setMaxOpenTickets(i.guildId, value, i.user.id);
    return i.update(panelPayload(i, client, 'Maximum open tickets per member set to ' + value + '.'));
  }

  if (i.isButton()) {
    if (action === 'max') {
      const modal = new ModalBuilder().setCustomId(PREFIX + 'max-modal').setTitle('Ticket Open Limit');
      const input = new TextInputBuilder().setCustomId('max_open').setLabel('Maximum open tickets per member (1–5)')
        .setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(1).setRequired(true)
        .setValue(String(current?.max_open_tickets ?? 1));
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return i.showModal(modal);
    }
    if (action === 'publish') {
      if (!current?.panel_channel_id) return i.reply({ content: 'Select a panel channel before publishing.', ephemeral: true });
      const channel = await i.guild.channels.fetch(current.panel_channel_id).catch(() => null);
      const bot = await i.guild.members.fetchMe();
      if (!channel || channel.guild?.id !== i.guildId || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return i.reply({ content: 'The saved panel channel is missing or is no longer a valid text channel.', ephemeral: true });
      if (!hasTicketBotPermissions(bot) || !channel.permissionsFor(bot)?.has(BOT_PANEL_PERMS)) return i.reply({ content: 'DEMON needs server-level Manage Channels and Manage Roles, plus View Channel, Send Messages and Embed Links in the selected panel channel.', ephemeral: true });
      if (!service.beginPanelPublish(i.guildId)) return i.reply({ content: 'A ticket panel is already being published for this server. Please wait a moment and try again.', ephemeral: true });
      let published = null;
      let resultMessageId = current.panel_message_id;
      try {
        let existing = null;
        if (current.panel_message_id) existing = await channel.messages.fetch(current.panel_message_id).catch(error => {
          if (error?.code === 10008) return null;
          throw error;
        });
        if (existing) {
          await existing.edit(buildTicketPanel(current, i.guild.name));
          resultMessageId = existing.id;
        } else {
          published = await channel.send(buildTicketPanel(current, i.guild.name));
          resultMessageId = published.id;
        }
        if (!service.setPanelMessage(i.guildId, resultMessageId, i.user.id)) throw new Error('Ticket settings record was not updated.');
      } catch (error) {
        if (published) await published.delete('Rolling back ticket panel because its reference could not be saved').catch(() => {});
        service.abortPanelPublish(i.guildId);
        return i.reply({ content: 'DEMON could not publish or update the ticket panel. No duplicate panel was created; check channel permissions and try again.', ephemeral: true });
      }
      return i.update(panelPayload(i, client, (published ? 'Ticket panel published in ' : 'Existing ticket panel updated in ') + channel.toString() + '.'));
    }
    if (!current?.panel_channel_id) return i.reply({ content: 'Select the panel channel first.', ephemeral: true });
    if (action === 'clear-category') {
      savePatch(service, i.guildId, current, { categoryId: null }, i.user.id);
      return i.update(panelPayload(i, client, 'Ticket category cleared. New tickets use the server default.'));
    }
    if (action === 'clear-archive') {
      savePatch(service, i.guildId, current, { transcriptChannelId: null }, i.user.id);
      return i.update(panelPayload(i, client, 'Transcript archive cleared.'));
    }
    if (action === 'clear-role') {
      if (!current?.support_role_id) return i.update(panelPayload(i, client, 'No support role is currently configured.'));
      await i.deferUpdate();
      const migration = await migrateTicketSupportRoleAccess(i.guild, service, current.support_role_id, null, () => savePatch(service, i.guildId, current, { supportRoleId: null }, i.user.id));
      if (!migration.ok) return i.editReply(panelPayload(i, client, migration.reason));
      return i.editReply(panelPayload(i, client, 'Support role cleared. Removed the old role access from ' + migration.changed + ' existing ticket/archive channel(s).'));
    }
  }
}

// Recover interrupted panel publishes after a process restart. Never send a new
// panel during recovery: adopt an existing bot-authored panel when it can be
// found, otherwise release the stale lock only after the channel was checked.
export async function recoverTicketPanelPublishes(client) {
  const pending = client.database.prepare(
    'SELECT guild_id, panel_channel_id, panel_message_id FROM ticket_settings WHERE panel_publishing=1'
  ).all();
  const results = { recovered: 0, released: 0, deferred: 0 };
  for (const row of pending) {
    const service = createTicketService(client.database);
    try {
      const guild = client.guilds.cache.get(row.guild_id) || await client.guilds.fetch(row.guild_id);
      const channel = await guild.channels.fetch(row.panel_channel_id);
      if (!channel || channel.guild?.id !== row.guild_id || !channel.messages) {
        results.deferred++;
        continue;
      }

      let saved = null;
      if (row.panel_message_id) {
        saved = await channel.messages.fetch(row.panel_message_id).catch(error => {
          if (error?.code === 10008) return null;
          throw error;
        });
      }

      if (!saved) {
        const recent = await channel.messages.fetch({ limit: 50 });
        const matches = [...recent.values()].filter(message =>
          message.author?.id === client.user.id &&
          message.components?.some(actionRow =>
            actionRow.components?.some(component => component.customId === 'demon:ticket:open')
          )
        ).sort((a, b) => b.createdTimestamp - a.createdTimestamp);
        if (matches.length) {
          saved = matches[0];
          if (matches.length > 1) {
            client.logger?.warn?.('Multiple DEMON ticket panels found during recovery; newest panel reference adopted.', {
              guildId: row.guild_id, channelId: row.panel_channel_id, count: matches.length
            });
          }
        }
      }

      const ok = service.setPanelMessage(row.guild_id, saved?.id ?? null, 'system-recovery');
      if (ok) {
        if (saved) results.recovered++;
        else results.released++;
      } else {
        results.deferred++;
      }
    } catch (error) {
      if (error?.code === 10003) {
        // The configured channel no longer exists, so no panel can be active there.
        const ok = service.setPanelMessage(row.guild_id, null, 'system-recovery');
        if (ok) results.released++;
        else results.deferred++;
      } else {
        results.deferred++;
        client.logger?.warn?.('Ticket panel publish recovery deferred; lock retained because Discord state could not be verified.', {
          guildId: row.guild_id, error: error?.message || String(error)
        });
      }
    }
  }
  client.logger?.info?.('Ticket panel recovery completed', results);
  return results;
}

