import { PermissionsBitField } from 'discord.js';
import { recordAuditEvent } from './audit.js';

const ID = /^\d{17,20}$/;
function requireId(value, label) {
  if (typeof value !== 'string' || !ID.test(value)) throw new TypeError(`A valid Discord ${label} ID is required.`);
}

const DANGEROUS = [
  PermissionsBitField.Flags.Administrator, PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.ManageRoles, PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.BanMembers, PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.ManageWebhooks, PermissionsBitField.Flags.MentionEveryone,
  PermissionsBitField.Flags.ModerateMembers, PermissionsBitField.Flags.ManageMessages,
  PermissionsBitField.Flags.ViewAuditLog, PermissionsBitField.Flags.ManageEvents,
  PermissionsBitField.Flags.ManageGuildExpressions, PermissionsBitField.Flags.ManageNicknames,
  PermissionsBitField.Flags.ManageThreads
];

export function inspectRole(role) {
  return {
    id: role.id, name: role.name, color: role.hexColor, position: role.position,
    managed: role.managed, permissions: role.permissions.toArray(),
    dangerousPermissions: DANGEROUS.filter(flag => role.permissions.has(flag))
  };
}

export function createRoleService(db) {
  function grantStaff({ guildId, subjectId, grantType, level, actorId }) {
    requireId(guildId, 'guild'); requireId(subjectId, grantType === 'role' ? 'role' : 'user'); requireId(actorId, 'actor');
    if (!['user', 'role'].includes(grantType)) throw new TypeError('Invalid staff grant type.');
    if (!['high', 'moderator', 'support'].includes(level)) throw new TypeError('Invalid staff access level.');
    return db.transaction(() => {
      db.prepare(`
        INSERT INTO staff_grants (guild_id, subject_id, grant_type, access_level, granted_by)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, subject_id, grant_type) DO UPDATE SET
          access_level = excluded.access_level, granted_by = excluded.granted_by, created_at = CURRENT_TIMESTAMP
      `).run(guildId, subjectId, grantType, level, actorId);
      recordAuditEvent(db, { guildId, actorId, eventType: 'staff.grant_changed', details: { subjectId, grantType, accessLevel: level } });
      return true;
    })();
  }
  function revokeStaff(guildId, subjectId, grantType, actorId = null) {
    requireId(guildId, 'guild'); requireId(subjectId, grantType === 'role' ? 'role' : 'user');
    if (!['user', 'role'].includes(grantType)) throw new TypeError('Invalid staff grant type.');
    if (actorId !== null) requireId(actorId, 'actor');
    return db.transaction(() => {
      const removed = db.prepare('DELETE FROM staff_grants WHERE guild_id = ? AND subject_id = ? AND grant_type = ?')
        .run(guildId, subjectId, grantType).changes > 0;
      if (removed) recordAuditEvent(db, { guildId, actorId, eventType: 'staff.grant_revoked', details: { subjectId, grantType } });
      return removed;
    })();
  }
  function listStaff(guildId) {
    return db.prepare('SELECT subject_id, grant_type, access_level, granted_by, created_at FROM staff_grants WHERE guild_id = ? ORDER BY access_level, subject_id').all(guildId);
  }
  function protectRole(guildId, roleId, reason, actorId) {
    requireId(guildId, 'guild'); requireId(roleId, 'role'); requireId(actorId, 'actor');
    const safeReason = String(reason || 'Protected by server owner').slice(0, 300);
    return db.transaction(() => {
      db.prepare(`INSERT INTO protected_roles (guild_id,role_id,reason,protected_by) VALUES (?,?,?,?)
        ON CONFLICT(guild_id,role_id) DO UPDATE SET reason=excluded.reason,protected_by=excluded.protected_by,created_at=CURRENT_TIMESTAMP`)
        .run(guildId, roleId, safeReason, actorId);
      recordAuditEvent(db, { guildId, actorId, eventType: 'role.protected', details: { roleId, reason: safeReason } });
      return true;
    })();
  }
  function unprotectRole(guildId, roleId, actorId = null) {
    requireId(guildId, 'guild'); requireId(roleId, 'role');
    if (actorId !== null) requireId(actorId, 'actor');
    return db.transaction(() => {
      const removed = db.prepare('DELETE FROM protected_roles WHERE guild_id=? AND role_id=?').run(guildId, roleId).changes > 0;
      if (removed) recordAuditEvent(db, { guildId, actorId, eventType: 'role.unprotected', details: { roleId } });
      return removed;
    })();
  }
  function isRoleProtected(guildId, roleId) {
    return Boolean(db.prepare('SELECT 1 FROM protected_roles WHERE guild_id=? AND role_id=?').get(guildId, roleId));
  }
  function listProtectedRoles(guildId) {
    return db.prepare('SELECT role_id,reason,protected_by,created_at FROM protected_roles WHERE guild_id=? ORDER BY created_at DESC').all(guildId);
  }
  function getStaffLevel(member) {
    if (!member?.guild) return null;
    if (member.id === member.guild.ownerId) return 'owner';
    const rows = db.prepare('SELECT subject_id, grant_type, access_level FROM staff_grants WHERE guild_id = ?').all(member.guild.id);
    const rank = { support: 1, moderator: 2, high: 3 };
    let best = null;
    for (const row of rows) {
      const matches = row.grant_type === 'user' ? row.subject_id === member.id : member.roles.cache.has(row.subject_id);
      if (matches && (!best || rank[row.access_level] > rank[best])) best = row.access_level;
    }
    return best;
  }
  return { grantStaff, revokeStaff, listStaff, getStaffLevel, protectRole, unprotectRole, isRoleProtected, listProtectedRoles };
}
