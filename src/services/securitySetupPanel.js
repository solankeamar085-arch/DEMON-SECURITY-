import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  ChannelSelectMenuBuilder, ChannelType, PermissionsBitField, RoleSelectMenuBuilder, StringSelectMenuBuilder,
  TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, SlashCommandBuilder
} from 'discord.js';
import { createSecurityService } from './security.js';
import { hasInteractionPermission } from './access.js';

const PREFIX = 'demon:securitypanel:';
const MANAGE = PermissionsBitField.Flags.ManageGuild;
const AUDIT_LOG_MODULES = new Set(['antinuke', 'antiwebhook']);

function hasAuditLogAccess(guild) {
  return guild?.members?.me?.permissions?.has(PermissionsBitField.Flags.ViewAuditLog) === true;
}
const CHANNEL_WHITELIST_MODULES = new Set(['antispam','antilink','antiphishing','antieveryone','antimassmention']);
const MODULES = {
  antinuke: { key: 'anti_nuke', label: 'Anti-Nuke', description: 'Detect suspicious destructive administrator activity.', config: 'nuke' },
  antiraid: { key: 'anti_raid', label: 'Anti-Raid', description: 'Detect rapid joins and new-account join patterns.', config: 'raid' },
  antibot: { key: 'anti_bot', label: 'Anti-Bot', description: 'Record bot joins for administrator review.' },
  antispam: { key: 'anti_spam', label: 'Anti-Spam', description: 'Detect repeated message patterns.' },
  antilink: { key: 'anti_link', label: 'Anti-Link', description: 'Detect messages containing HTTP or HTTPS links.' },
  antiphishing: { key: 'anti_phishing', label: 'Anti-Phishing', description: 'Flag selected suspicious link patterns.' },
  antiwebhook: { key: 'anti_webhook', label: 'Anti-Webhook', description: 'Record webhook creation and deletion events.' },
  antieveryone: { key: 'anti_everyone', label: 'Anti-Everyone/Here', description: 'Detect @everyone and @here message attempts.' },
  antimassmention: { key: 'anti_mass_mention', label: 'Anti-Mass Mention', description: 'Detect messages containing many user or role mentions.' },
  antialt: { key: 'anti_alt', label: 'Anti-Alt', description: 'Flag accounts younger than the configured account-age threshold.', config: 'age' }
};
const customId = (command, action) => PREFIX + command + ':' + action;

function replyEphemeral(i, payload) {
  const response = { ...payload, ephemeral: true };
  return i.deferred || i.replied ? i.followUp(response) : i.reply(response);
}

function configDescription(service, guildId, module) {
  if (module.config === 'nuke') {
    const cfg = service.getNukeConfig(guildId);
    return cfg.threshold + ' sensitive audit actions / ' + cfg.windowSeconds + ' seconds';
  }
  if (module.config === 'raid') {
    const cfg = service.getRaidConfig(guildId);
    return cfg.threshold + ' joins / ' + cfg.windowSeconds + ' seconds • new-account threshold ' + cfg.minAccountAgeHours + ' hours';
  }
  if (module.config === 'age') {
    return 'Flag accounts younger than ' + service.getAltConfig(guildId).minAccountAgeHours + ' hours';
  }
  return 'Detector uses its current built-in thresholds.';
}

function panelPayload(i, client, command, notice = '') {
  const module = MODULES[command];
  const service = createSecurityService(client.database);
  const enabled = service.isEnabled(i.guildId, module.key);
  const entries = service.listWhitelist(i.guildId, { moduleKey: module.key, limit: 10 });
  const supportsChannels = CHANNEL_WHITELIST_MODULES.has(command);
  const channelEntries = supportsChannels ? service.listChannelWhitelist(i.guildId, { moduleKey: module.key, limit: 10 }) : [];
  const whitelist = entries.length
    ? entries.map(row => (row.subject_type === 'user' ? 'User ' : 'Role ') + row.subject_id + ' • ' + row.module_key).join('\n').slice(0, 900)
    : 'No trusted users or roles configured.';
  const channelWhitelist = channelEntries.length
    ? channelEntries.map(row => '<#' + row.channel_id + '> • ' + row.module_key).join('\n').slice(0, 900)
    : 'No trusted channels configured.';
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • ' + module.label + ' Control Center')
    .setDescription((notice ? notice + '\n\n' : '') + module.description + '\n\n**Detection and incident alerts only.** This module does not automatically punish members or roll back server changes.')
    .addFields(
      { name: 'Protection state', value: enabled ? '🟢 ENABLED' : '⚪ DISABLED', inline: true },
      ...(AUDIT_LOG_MODULES.has(command) ? [{ name: 'Bot Audit Log Access', value: hasAuditLogAccess(i.guild) ? '✅ View Audit Log available' : '⚠️ Missing View Audit Log — event detection cannot work until granted', inline: false }] : []),
      { name: 'Configuration', value: configDescription(service, i.guildId, module), inline: true },
      { name: 'Trusted users / roles', value: whitelist },
      ...(supportsChannels ? [{ name: 'Trusted channels', value: channelWhitelist }] : [])
    ).setFooter({ text: i.guild.name + ' • Manage Server permission required.' });

  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(customId(command, 'toggle')).setLabel(enabled ? 'Disable Protection' : 'Enable Protection').setStyle(enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId(customId(command, 'config')).setLabel('Detection Settings').setStyle(ButtonStyle.Primary).setDisabled(!module.config),
    new ButtonBuilder().setCustomId(customId(command, 'incidents')).setLabel('Recent Incidents').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(customId(command, 'whitelist')).setLabel('Refresh Trusted List').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(customId(command, 'refresh')).setLabel('Refresh').setStyle(ButtonStyle.Secondary)
  );
  const userSelect = new UserSelectMenuBuilder().setCustomId(customId(command, 'add-user'))
    .setPlaceholder('Add a trusted user').setMinValues(1).setMaxValues(1);
  const roleSelect = new RoleSelectMenuBuilder().setCustomId(customId(command, 'add-role'))
    .setPlaceholder('Add a trusted role').setMinValues(1).setMaxValues(1);
  const removeMenu = new StringSelectMenuBuilder().setCustomId(customId(command, 'remove-whitelist'))
    .setPlaceholder('Remove a trusted user, role or channel');
  const removeOptions = [
    ...entries.map(row => ({
      label: ((row.subject_type === 'user' ? 'User ' : 'Role ') + row.subject_id).slice(0, 100),
      value: row.subject_type + ':' + row.subject_id + ':' + row.module_key,
      description: 'Scope: ' + row.module_key
    })),
    ...channelEntries.map(row => ({
      label: ('Channel #' + row.channel_id).slice(0, 100),
      value: 'channel:' + row.channel_id + ':' + row.module_key,
      description: 'Trusted channel • ' + row.module_key
    }))
  ].slice(0, 25);
  if (removeOptions.length) removeMenu.addOptions(removeOptions);
  else removeMenu.addOptions({ label: 'No trusted entries', value: 'none', description: 'Add a user, role or channel above.' }).setDisabled(true);

  return { embeds: [embed], components: [
    controls,
    new ActionRowBuilder().addComponents(userSelect),
    new ActionRowBuilder().addComponents(roleSelect),
    new ActionRowBuilder().addComponents(removeMenu),
    ...(supportsChannels ? [new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId(customId(command, 'add-channel'))
        .setPlaceholder('Add a trusted text channel')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setMinValues(1).setMaxValues(1)
    )] : [])
  ], ephemeral: true };
}

function makeConfigModal(command, module, service, guildId) {
  const modal = new ModalBuilder().setCustomId(customId(command, 'config-modal')).setTitle(module.label + ' Detection Settings');
  const fields = [];
  if (module.config === 'nuke') {
    const cfg = service.getNukeConfig(guildId);
    fields.push(
      { id: 'threshold', label: 'Sensitive audit actions (2–15)', value: String(cfg.threshold), max: 2 },
      { id: 'window', label: 'Detection window seconds (5–60)', value: String(cfg.windowSeconds), max: 2 }
    );
  } else if (module.config === 'age') {
    const cfg = service.getAltConfig(guildId);
    fields.push({ id: 'age', label: 'Minimum account age hours (0–720)', value: String(cfg.minAccountAgeHours), max: 3 });
  } else {
    const cfg = service.getRaidConfig(guildId);
    fields.push(
      { id: 'threshold', label: 'Join threshold (3–30)', value: String(cfg.threshold), max: 2 },
      { id: 'window', label: 'Detection window seconds (5–120)', value: String(cfg.windowSeconds), max: 3 },
      { id: 'age', label: 'Minimum account age hours (0–720)', value: String(cfg.minAccountAgeHours), max: 3 }
    );
  }
  modal.addComponents(...fields.map(field => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(field.id).setLabel(field.label).setStyle(TextInputStyle.Short)
      .setRequired(true).setMinLength(1).setMaxLength(field.max).setValue(field.value)
  )));
  return modal;
}

export function buildSecuritySetupPanel(i, client, command) {
  if (!MODULES[command]) throw new TypeError('Unknown security panel.');
  return panelPayload(i, client, command);
}

export function createSecuritySetupCommand(command) {
  const module = MODULES[command];
  if (!module) throw new TypeError('Unknown security command.');
  return {
    category: 'security',
    data: new SlashCommandBuilder().setName(command).setDescription(module.description)
      .addSubcommand(s => s.setName('setup').setDescription('Open the ' + module.label + ' Control Center.')),
    async execute(i, client) {
      if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
      if (!hasInteractionPermission(i, MANAGE, client.database)) return i.reply({ content: 'You need Manage Server permission.', ephemeral: true });
      return i.reply(buildSecuritySetupPanel(i, client, command));
    }
  };
}

export async function handleSecuritySetupPanel(i, client) {
  const parts = typeof i.customId === 'string' ? i.customId.split(':') : [];
  const command = parts[2];
  const action = parts[3];
  if (parts.length !== 4 || parts[0] !== 'demon' || parts[1] !== 'securitypanel' || !command || !action) {
    return replyEphemeral(i, { content: 'This security panel action is invalid or expired. Reopen the setup command and try again.' });
  }
  const module = MODULES[command];
  if (!module) {
    return replyEphemeral(i, { content: 'This security panel is not recognized. Reopen the correct setup command.' });
  }
  if (!i.inGuild() || !hasInteractionPermission(i, MANAGE, client.database)) {
    const payload = { content: 'You need Manage Server permission to control this protection.', ephemeral: true };
    if (i.deferred || i.replied) return i.followUp(payload);
    return i.reply(payload);
  }
  const service = createSecurityService(client.database);
  if (i.isUserSelectMenu() && action === 'add-user') {
    const member = await i.guild.members.fetch(i.values[0]).catch(() => null);
    if (!member || member.guild?.id !== i.guildId) {
      return replyEphemeral(i, { content: 'Choose a current member of this server. Users outside this server cannot be trusted here.' });
    }
    const added = service.addWhitelist(i.guildId, member.id, 'user', module.key, i.user.id);
    return i.update(panelPayload(i, client, command, added ? 'User added to this protection’s trusted list.' : 'That user is already trusted.'));
  }
  if (i.isRoleSelectMenu() && action === 'add-role') {
    const role = await i.guild.roles.fetch(i.values[0]).catch(() => null);
    if (!role || role.id === i.guildId || role.managed || role.guild.id !== i.guildId) return replyEphemeral(i, { content: 'Choose a normal, non-managed role other than @everyone.' });
    const added = service.addWhitelist(i.guildId, role.id, 'role', module.key, i.user.id);
    return i.update(panelPayload(i, client, command, added ? 'Role added to this protection’s trusted list.' : 'That role is already trusted.'));
  }
  if (i.isChannelSelectMenu() && action === 'add-channel') {
    if (!CHANNEL_WHITELIST_MODULES.has(command)) return replyEphemeral(i, { content: 'Channel whitelist is not supported by this detector.' });
    const channel = await i.guild.channels.fetch(i.values[0]).catch(() => null);
    if (!channel || channel.guild?.id !== i.guildId || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      return replyEphemeral(i, { content: 'Choose a text or announcement channel from this server.' });
    }
    const added = service.addChannelWhitelist(i.guildId, channel.id, module.key, i.user.id);
    return i.update(panelPayload(i, client, command, added ? 'Channel added to this protection’s trusted list. Detection is skipped in that channel.' : 'That channel is already trusted.'));
  }
  if (i.isStringSelectMenu() && action === 'close-incident') {
    const incidentId = Number(i.values?.[0]);
    if (!Number.isSafeInteger(incidentId) || incidentId < 1) return replyEphemeral(i, { content: 'Choose a valid incident from this server.' });
    const closed = service.closeIncident(i.guildId, incidentId, i.user.id);
    const rows = service.listIncidents(i.guildId, { status: 'open', limit: 25 });
    const menu = new StringSelectMenuBuilder().setCustomId(customId(command, 'close-incident')).setPlaceholder('Select an open incident to mark reviewed');
    if (rows.length) menu.addOptions(rows.map(row => ({ label: ('#' + row.id + ' • ' + row.severity.toUpperCase() + ' • ' + row.incident_type).slice(0, 100), value: String(row.id), description: ('Detected ' + row.created_at).slice(0, 100) })));
    else menu.addOptions({ label: 'No open incidents', value: 'none', description: 'All incidents are currently reviewed.' }).setDisabled(true);
    return i.update({ content: closed ? 'Incident #' + incidentId + ' marked reviewed and closed.' : 'That incident is already closed or does not exist in this server.', components: [new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } });
  }
  if (i.isStringSelectMenu() && action === 'remove-whitelist') {
    const [subjectType, subjectId, moduleKey] = i.values[0].split(':');
    if (!['user', 'role', 'channel'].includes(subjectType) || !/^\d{17,20}$/.test(subjectId) || !['all', module.key].includes(moduleKey)) {
      return replyEphemeral(i, { content: 'That trusted-list entry is invalid or no longer available.' });
    }
    const removed = subjectType === 'channel'
      ? service.removeChannelWhitelist(i.guildId, subjectId, moduleKey, i.user.id)
      : service.removeWhitelist(i.guildId, subjectId, subjectType, moduleKey, i.user.id);
    return i.update(panelPayload(i, client, command, removed ? 'Trusted entry removed.' : 'That entry was already removed.'));
  }
  if (i.isModalSubmit() && action === 'config-modal') {
    try {
      if (module.config === 'nuke') {
        const threshold = Number(i.fields.getTextInputValue('threshold'));
        const windowSeconds = Number(i.fields.getTextInputValue('window'));
        service.setNukeConfig(i.guildId, { threshold, windowSeconds }, i.user.id);
      } else if (module.config === 'age') {
        service.setAltConfig(i.guildId, { minAccountAgeHours: Number(i.fields.getTextInputValue('age')) }, i.user.id);
      } else {
        const threshold = Number(i.fields.getTextInputValue('threshold'));
        const windowSeconds = Number(i.fields.getTextInputValue('window'));
        service.setRaidConfig(i.guildId, { threshold, windowSeconds, minAccountAgeHours: Number(i.fields.getTextInputValue('age')) }, i.user.id);
      }
    } catch (error) {
      const isValidationError = error instanceof TypeError || error instanceof RangeError;
      return replyEphemeral(i, {
        content: isValidationError
          ? error.message
          : 'DEMON could not save these settings because of an internal error. No partial configuration was saved. Please try again later.'
      });
    }
    return i.update(panelPayload(i, client, command, 'Detection settings saved. Protection enable/disable state was not changed.'));
  }
  if (!i.isButton()) return replyEphemeral(i, { content: 'This security panel action is not supported or has expired. Reopen the setup command and try again.' });
  if (action === 'toggle') {
    const enabled = !service.isEnabled(i.guildId, module.key);
    if (enabled && AUDIT_LOG_MODULES.has(command) && !hasAuditLogAccess(i.guild)) {
      return replyEphemeral(i, { content: 'I need the **View Audit Log** permission before enabling this detector. Grant that permission to DEMON, then refresh this panel and try again.' });
    }
    service.setModule(i.guildId, module.key, enabled, i.user.id);
    return i.update(panelPayload(i, client, command, module.label + ' is now ' + (enabled ? 'ENABLED' : 'DISABLED') + '.'));
  }
  if (action === 'config') {
    if (!module.config) return replyEphemeral(i, { content: 'This detector does not yet have configurable thresholds.' });
    return i.showModal(makeConfigModal(command, module, service, i.guildId));
  }
  if (action === 'incidents') {
    const rows = service.listIncidents(i.guildId, { status: 'all', limit: 10 });
    const description = rows.length
      ? rows.map(row => '**#' + row.id + ' • ' + row.severity.toUpperCase() + ' • ' + row.status.toUpperCase() + '**\n' + row.incident_type + (row.actor_id ? ' • <@' + row.actor_id + '>' : '')).join('\n\n').slice(0, 3900)
      : 'No recent incidents.';
    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Recent Security Incidents').setDescription(description).setFooter({ text: 'Incident review only • No automatic punishment.' });
    const openRows = service.listIncidents(i.guildId, { status: 'open', limit: 25 });
    const closeMenu = new StringSelectMenuBuilder().setCustomId(customId(command, 'close-incident')).setPlaceholder('Mark an incident as reviewed and close it');
    if (openRows.length) closeMenu.addOptions(openRows.map(row => ({ label: ('#' + row.id + ' • ' + row.severity.toUpperCase() + ' • ' + row.incident_type).slice(0, 100), value: String(row.id), description: ('Detected ' + row.created_at).slice(0, 100) })));
    else closeMenu.addOptions({ label: 'No open incidents', value: 'none', description: 'All incidents are currently reviewed.' }).setDisabled(true);
    return replyEphemeral(i, { embeds: [embed], components: [new ActionRowBuilder().addComponents(closeMenu)], allowedMentions: { parse: [] } });
  }
  if (action === 'whitelist' || action === 'refresh') return i.update(panelPayload(i, client, command));
  return replyEphemeral(i, { content: 'This security panel action is not supported or has expired. Reopen the setup command and try again.' });
}
