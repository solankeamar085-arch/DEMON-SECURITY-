import { ChannelType, PermissionsBitField } from 'discord.js';
import { createRoleService } from './roles.js';

export async function validateVerificationSetup(guild, cfg, db) {
  if (!guild || !cfg) return { ok: false, reason: 'Verification is not configured.' };
  let channel, verified, unverified, bot;
  try {
    [channel, verified, bot] = await Promise.all([
      guild.channels.fetch(cfg.channel_id),
      guild.roles.fetch(cfg.verified_role_id),
      guild.members.fetchMe()
    ]);
    if (cfg.unverified_role_id) unverified = await guild.roles.fetch(cfg.unverified_role_id);
  } catch {
    return { ok: false, reason: 'DEMON could not verify the saved channel, roles or bot permissions. Check the configuration and try again.' };
  }

  if (!channel || channel.type !== ChannelType.GuildText) {
    return { ok: false, reason: 'The saved verification channel is missing or is not a text channel.' };
  }
  if (!bot.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    return { ok: false, reason: 'DEMON needs Manage Roles permission before verification can be enabled.' };
  }
  const channelPermissions = [
    PermissionsBitField.Flags.ViewChannel,
    PermissionsBitField.Flags.SendMessages,
    PermissionsBitField.Flags.EmbedLinks
  ];
  if (!channel.permissionsFor(bot)?.has(channelPermissions)) {
    return { ok: false, reason: 'DEMON needs View Channel, Send Messages and Embed Links in the verification channel.' };
  }
  const protectedRoles = createRoleService(db);
  if (!verified || verified.guild?.id !== guild.id || verified.managed || verified.id === guild.id ||
      verified.position >= bot.roles.highest.position || protectedRoles.isRoleProtected(guild.id, verified.id)) {
    return { ok: false, reason: 'The verified role is missing, protected or cannot be managed because of role hierarchy.' };
  }
  if (cfg.unverified_role_id && (!unverified || unverified.guild?.id !== guild.id || unverified.managed ||
      unverified.id === guild.id || unverified.id === verified.id ||
      unverified.position >= bot.roles.highest.position || protectedRoles.isRoleProtected(guild.id, unverified.id))) {
    return { ok: false, reason: 'The unverified role is missing, protected, or invalid. Update it in /verification setup before enabling.' };
  }
  return { ok: true, channel, verified, unverified: unverified || null, bot };
}


export async function validateVerificationLogChannel(guild, channelId) {
  if (!channelId) return { ok: true, channel: null };
  let channel, bot;
  try {
    [channel, bot] = await Promise.all([
      guild.channels.fetch(channelId),
      guild.members.fetchMe()
    ]);
  } catch {
    return { ok: false, reason: 'DEMON could not access the configured verification log channel.' };
  }
  if (!channel || channel.guild?.id !== guild.id ||
      ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
    return { ok: false, reason: 'Choose a text or announcement log channel from this server.' };
  }
  const required = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages];
  if (!channel.permissionsFor(bot)?.has(required)) {
    return { ok: false, reason: 'DEMON needs View Channel and Send Messages in the verification log channel.' };
  }
  return { ok: true, channel };
}
