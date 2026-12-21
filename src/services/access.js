import { PermissionsBitField } from 'discord.js';
import { createRoleService } from './roles.js';

export function isGuildOwner(member) {
  return Boolean(member?.guild && member.id === member.guild.ownerId);
}

const STAFF_PERMISSION_LEVELS = Object.freeze({
  support: new Set(),
  moderator: new Set(['BanMembers', 'KickMembers', 'ModerateMembers']),
  high: new Set(['BanMembers', 'KickMembers', 'ModerateMembers', 'ManageMessages', 'ManageGuild'])
});

export function getStaffLevel(member, db) {
  if (!member?.guild) return null;
  if (isGuildOwner(member)) return 'owner';
  if (!db) return null;
  return createRoleService(db).getStaffLevel(member);
}

export function hasGuildPermission(member, permissions, db = null) {
  if (!member?.guild) return false;
  if (isGuildOwner(member)) return true;
  if (!member.permissions?.has) return false;
  const required = Array.isArray(permissions) ? permissions : [permissions];
  if (member.permissions.has(required)) return true;
  const level = getStaffLevel(member, db);
  const allowed = STAFF_PERMISSION_LEVELS[level];
  const names = required.map(permission => {
    if (typeof permission === 'string') return permission;
    return Object.entries(PermissionsBitField.Flags).find(([, flag]) => flag === permission)?.[0] || null;
  });
  return Boolean(allowed && names.length && names.every(name => name && allowed.has(name)));
}

export function canManageTarget(actor, target) {
  if (!actor?.guild || !target?.guild || actor.guild.id !== target.guild.id) return false;
  if (actor.id === target.id || target.id === target.guild.ownerId) return false;
  if (actor.id === actor.guild.ownerId) return true;
  // APIInteractionGuildMember objects contain role IDs, not the resolved
  // highest role. Missing hierarchy data must fail closed, never throw.
  if (!actor.roles?.highest || !target.roles?.highest) return false;
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

export function getAccessFailure({ member, permissions, target, botMember, db } = {}) {
  if (!member?.guild) return 'This action can only be used inside a server.';
  if (permissions && !hasGuildPermission(member, permissions, db)) {
    return 'You need the required server permission (Discord permission) or an eligible DEMON staff access level.';
  }
  if (target && !canManageTarget(member, target)) {
    return 'You cannot manage this member because of server ownership or role hierarchy.';
  }
  if (target && botMember && !canManageTarget(botMember, target)) {
    return 'DEMON cannot manage this member. Move the bot role above the target role.';
  }
  if (target && !botMember) {
    return 'DEMON could not verify its role hierarchy. Try again after checking the bot member cache.';
  }
  return null;
}

export async function requireGuildAccess(interaction, options = {}) {
  let member = interaction.member?.permissions?.has ? interaction.member : null;
  // Target actions require a fully resolved GuildMember so role hierarchy
  // can be checked. Discord's raw interaction member only carries role IDs.
  if (options.target && !member?.roles?.highest) {
    member = await interaction.guild?.members?.fetch(interaction.user.id).catch(() => null);
  } else if (!member) {
    member = await interaction.guild?.members?.fetch(interaction.user.id).catch(() => null);
  }

  let botMember = interaction.guild?.members?.me || null;
  if (options.target && !botMember?.roles?.highest) {
    try {
      botMember = await interaction.guild?.members?.fetchMe();
    } catch {
      botMember = null;
    }
  }
  const failure = getAccessFailure({
    member,
    permissions: options.permissions,
    target: options.target,
    botMember: options.target ? botMember : undefined,
    db: interaction.client?.database
  });
  if (!failure) return true;
  const payload = { content: failure, ephemeral: true };
  if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
  else await interaction.reply(payload);
  return false;
}

export function hasInteractionPermission(interaction, permissions, db = null) {
  const raw = interaction?.member;
  const member = raw?.permissions?.has ? raw : {
    id: interaction?.user?.id,
    guild: interaction?.guild,
    permissions: interaction?.memberPermissions,
    roles: { cache: new Map((Array.isArray(raw?.roles) ? raw.roles : []).map(roleId => [roleId, {}])) }
  };
  return hasGuildPermission(member, permissions, db);
}
