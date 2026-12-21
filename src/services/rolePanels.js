import { randomUUID } from 'node:crypto';
import { PermissionsBitField, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { createRoleService } from './roles.js';

const BLOCKED = [
  PermissionsBitField.Flags.Administrator, PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.ManageRoles, PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.BanMembers, PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.ManageWebhooks, PermissionsBitField.Flags.MentionEveryone,
  PermissionsBitField.Flags.ModerateMembers, PermissionsBitField.Flags.ManageMessages,
  PermissionsBitField.Flags.ViewAuditLog, PermissionsBitField.Flags.ManageEvents,
  PermissionsBitField.Flags.ManageGuildExpressions, PermissionsBitField.Flags.ManageNicknames,
  PermissionsBitField.Flags.ManageThreads
];

export function canBotManageRole(role, botMember) {
  if (!role || !botMember || role.id === role.guild.id || role.managed) return false;
  return role.position < botMember.roles.highest.position;
}

export function isSelfAssignableRole(role, botMember, db = null) {
  if (!canBotManageRole(role, botMember)) return false;
  if (db && createRoleService(db).isRoleProtected(role.guild.id, role.id)) return false;
  if (BLOCKED.some(permission => role.permissions.has(permission))) return false;
  return true;
}

// Manage Roles permission alone does not grant authority over roles above the actor.
export function canManageRoleTarget(role, member) {
  if (!role || !member || role.guild.id !== member.guild.id) return false;
  if (member.id === member.guild.ownerId) return true;
  return role.position < member.roles.highest.position;
}

export async function deletePublishedRolePanelMessage(guild, panel) {
  if (!panel?.channel_id || !panel?.message_id) return true;
  let channel;
  try {
    channel = await guild.channels.fetch(panel.channel_id);
  } catch (error) {
    // A deleted channel means its published message no longer exists.
    return error?.code === 10003;
  }
  if (!channel?.isTextBased() || !channel.messages?.fetch) return false;
  let message;
  try {
    message = await channel.messages.fetch(panel.message_id);
  } catch (error) {
    // A manually deleted message is already clean; other errors may be permissions/network.
    return error?.code === 10008;
  }
  try {
    await message.delete();
    return true;
  } catch (error) {
    return error?.code === 10008;
  }
}

// Persist the new public message reference before retiring the previous message.
// If persistence or old-message cleanup fails, roll back the pointer and remove the new message.
export async function commitRolePanelPublication({ service, guild, panel, channelId, message, logger = null }) {
  const previous = { channel_id: panel.channel_id, message_id: panel.message_id };
  let saved = false;
  try {
    saved = service.setPublished(panel.panel_id, guild.id, channelId, message.id);
    if (!saved) throw new Error('Role panel record no longer exists.');
  } catch (error) {
    let cleaned = true;
    try { await message.delete(); } catch (cleanupError) {
      if (cleanupError?.code !== 10008) cleaned = false;
    }
    logger?.error?.('Role panel publication could not be saved', { guildId: guild.id, panelId: panel.panel_id, error: error.message, newMessageCleanupFailed: !cleaned });
    return { ok: false, reason: 'save_failed', cleanupFailed: !cleaned };
  }

  const previousIsDifferent = previous.message_id &&
    (previous.channel_id !== channelId || previous.message_id !== message.id);
  if (previousIsDifferent) {
    const removed = await deletePublishedRolePanelMessage(guild, previous);
    if (!removed) {
      let rolledBack = false;
      try { rolledBack = service.setPublished(panel.panel_id, guild.id, previous.channel_id, previous.message_id); }
      catch (error) { logger?.error?.('Role panel publication pointer rollback failed', { guildId: guild.id, panelId: panel.panel_id, error: error.message }); }
      let cleaned = true;
      try { await message.delete(); } catch (error) { if (error?.code !== 10008) cleaned = false; }
      return { ok: false, reason: 'old_message_cleanup_failed', rolledBack, cleanupFailed: !cleaned };
    }
  }
  return { ok: true };
}

export function createRolePanelService(db) {
  function create({ guildId, title, description, creatorId, roles }) {
    if (!Array.isArray(roles) || roles.length < 1 || roles.length > 5) throw new TypeError('A panel needs 1–5 roles.');
    const panelId = randomUUID().replaceAll('-', '').slice(0, 16);
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO role_panels (panel_id,guild_id,title,description,created_by) VALUES (?,?,?,?,?)')
        .run(panelId, guildId, title.slice(0, 100), description.slice(0, 1000), creatorId);
      const insert = db.prepare('INSERT INTO role_panel_roles (panel_id,guild_id,role_id,label) VALUES (?,?,?,?)');
      for (const item of roles) insert.run(panelId, guildId, item.roleId, item.label.slice(0, 80));
    });
    tx();
    return panelId;
  }
  function get(panelId, guildId) {
    const panel = db.prepare('SELECT * FROM role_panels WHERE panel_id=? AND guild_id=?').get(panelId, guildId);
    if (!panel) return null;
    panel.roles = db.prepare('SELECT role_id,label FROM role_panel_roles WHERE panel_id=? AND guild_id=?').all(panelId, guildId);
    return panel;
  }
  function list(guildId) {
    return db.prepare('SELECT panel_id,title,channel_id,message_id,created_at FROM role_panels WHERE guild_id=? ORDER BY created_at DESC').all(guildId);
  }
  function setPublished(panelId, guildId, channelId, messageId) {
    return db.prepare('UPDATE role_panels SET channel_id=?,message_id=? WHERE panel_id=? AND guild_id=?')
      .run(channelId, messageId, panelId, guildId).changes > 0;
  }
  function updateDetails(panelId, guildId, title, description) {
    return db.prepare('UPDATE role_panels SET title=?,description=? WHERE panel_id=? AND guild_id=?')
      .run(title.slice(0, 100), description.slice(0, 1000), panelId, guildId).changes > 0;
  }
  function updateRoles(panelId, guildId, roles) {
    if (!Array.isArray(roles) || roles.length < 1 || roles.length > 5) throw new TypeError('A panel needs 1–5 roles.');
    const unique = new Set(roles.map(item => item.roleId));
    if (unique.size !== roles.length || roles.some(item => !item?.roleId || typeof item.label !== 'string')) throw new TypeError('Role entries must be unique and valid.');
    const tx = db.transaction(() => {
      const exists = db.prepare('SELECT 1 FROM role_panels WHERE panel_id=? AND guild_id=?').get(panelId, guildId);
      if (!exists) return false;
      db.prepare('DELETE FROM role_panel_roles WHERE panel_id=? AND guild_id=?').run(panelId, guildId);
      const insert = db.prepare('INSERT INTO role_panel_roles (panel_id,guild_id,role_id,label) VALUES (?,?,?,?)');
      for (const item of roles) insert.run(panelId, guildId, item.roleId, item.label.slice(0, 80));
      return true;
    });
    return tx();
  }
  function remove(panelId, guildId) {
    return db.prepare('DELETE FROM role_panels WHERE panel_id=? AND guild_id=?').run(panelId, guildId).changes > 0;
  }
  return { create, get, list, setPublished, updateDetails, updateRoles, remove };
}

export function buildRolePanelMessage(panel, guild, botMember, db = null) {
  const rows = [];
  for (let offset = 0; offset < panel.roles.length; offset += 5) {
    const row = new ActionRowBuilder();
    for (const item of panel.roles.slice(offset, offset + 5)) {
      const role = guild.roles.cache.get(item.role_id);
      if (!isSelfAssignableRole(role, botMember, db)) continue;
      row.addComponents(new ButtonBuilder()
        .setCustomId(`demon:rp:${panel.panel_id}:${role.id}`)
        .setLabel(item.label.slice(0, 80))
        .setStyle(ButtonStyle.Secondary));
    }
    if (row.components.length) rows.push(row);
  }
  const embed = new EmbedBuilder().setColor(0x9f1239).setTitle(panel.title)
    .setDescription(panel.description).setFooter({ text: 'Click a button to add or remove your role.' });
  return { embeds: [embed], components: rows };
}

export async function handleRolePanelButton(interaction, db) {
  const parts = interaction.customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'demon' || parts[1] !== 'rp') return false;
  const [, , panelId, roleId] = parts;
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This role panel is only available in its server.', ephemeral: true });
    return true;
  }
  let panel;
  try {
    panel = createRolePanelService(db).get(panelId, interaction.guildId);
  } catch {
    await interaction.reply({ content: 'DEMON could not load this role panel because of an internal error. No role changes were made; try again later.', ephemeral: true });
    return true;
  }
  if (!panel || !panel.roles.some(item => item.role_id === roleId)) {
    await interaction.reply({ content: 'This role panel is no longer valid.', ephemeral: true });
    return true;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const role = await interaction.guild.roles.fetch(roleId);
    const botMember = await interaction.guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      await interaction.editReply('DEMON needs Manage Roles permission to assign self-service roles.');
      return true;
    }
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(roleId)) {
      if (!canBotManageRole(role, botMember)) {
        await interaction.editReply('DEMON can no longer manage this role. Please contact a server administrator.');
        return true;
      }
      await member.roles.remove(role, 'Self-service role panel toggle');
      await interaction.editReply(`Removed **${role.name}**.`);
    } else {
      if (!isSelfAssignableRole(role, botMember, db)) {
        await interaction.editReply('This role is no longer eligible for self-assignment. Please contact a server administrator.');
        return true;
      }
      await member.roles.add(role, 'Self-service role panel toggle');
      await interaction.editReply(`Added **${role.name}**.`);
    }
  } catch {
    await interaction.editReply('I could not update that role. Check my Manage Roles permission and role position.');
  }
  return true;
}
