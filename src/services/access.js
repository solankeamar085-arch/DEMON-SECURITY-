import { PermissionsBitField } from 'discord.js';

export function isGuildOwner(member) {
  return Boolean(member?.guild && member.id === member.guild.ownerId);
}

export function hasGuildPermission(member, permissions) {
  if (!member?.guild || !member.permissions) return false;
  if (isGuildOwner(member)) return true;
  const required = Array.isArray(permissions) ? permissions : [permissions];
  return member.permissions.has(required);
}

export function canManageTarget(actor, target) {
  if (!actor?.guild || !target?.guild || actor.guild.id !== target.guild.id) return false;
  if (actor.id === target.id || target.id === target.guild.ownerId) return false;
  if (actor.id === actor.guild.ownerId) return true;
  if (target.id === actor.guild.ownerId) return false;
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

export function getAccessFailure({ member, permissions, target, botMember } = {}) {
  if (!member?.guild) return 'This action can only be used inside a server.';
  if (permissions && !hasGuildPermission(member, permissions)) {
    return 'You do not have the required server permission for this action.';
  }
  if (target && !canManageTarget(member, target)) {
    return 'You cannot manage this member because of server ownership or role hierarchy.';
  }
  if (target && botMember && !canManageTarget(botMember, target)) {
    return 'DEMON cannot manage this member. Move the bot role above the target role.';
  }
  return null;
}

export async function requireGuildAccess(interaction, options = {}) {
  const failure = getAccessFailure({
    member: interaction.member,
    permissions: options.permissions,
    target: options.target,
    botMember: interaction.guild?.members?.me
  });
  if (!failure) return true;

  const payload = { content: failure, ephemeral: true };
  if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
  else await interaction.reply(payload);
  return false;
}
