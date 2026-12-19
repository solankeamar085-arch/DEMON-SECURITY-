import { PermissionsBitField } from 'discord.js';

const DANGEROUS = [
  PermissionsBitField.Flags.Administrator, PermissionsBitField.Flags.ManageGuild,
  PermissionsBitField.Flags.ManageRoles, PermissionsBitField.Flags.ManageChannels,
  PermissionsBitField.Flags.BanMembers, PermissionsBitField.Flags.KickMembers,
  PermissionsBitField.Flags.ManageWebhooks, PermissionsBitField.Flags.MentionEveryone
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
    if (!['user', 'role'].includes(grantType)) throw new TypeError('Invalid staff grant type.');
    if (!['high', 'moderator', 'support'].includes(level)) throw new TypeError('Invalid staff access level.');
    db.prepare(`
      INSERT INTO staff_grants (guild_id, subject_id, grant_type, access_level, granted_by)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, subject_id, grant_type) DO UPDATE SET
        access_level = excluded.access_level, granted_by = excluded.granted_by, created_at = CURRENT_TIMESTAMP
    `).run(guildId, subjectId, grantType, level, actorId);
  }
  function revokeStaff(guildId, subjectId, grantType) {
    return db.prepare('DELETE FROM staff_grants WHERE guild_id = ? AND subject_id = ? AND grant_type = ?')
      .run(guildId, subjectId, grantType).changes > 0;
  }
  function listStaff(guildId) {
    return db.prepare('SELECT subject_id, grant_type, access_level, granted_by, created_at FROM staff_grants WHERE guild_id = ? ORDER BY access_level, subject_id').all(guildId);
  }
  function protectRole(guildId, roleId, reason, actorId) {
    db.prepare(`INSERT INTO protected_roles (guild_id,role_id,reason,protected_by) VALUES (?,?,?,?)
      ON CONFLICT(guild_id,role_id) DO UPDATE SET reason=excluded.reason,protected_by=excluded.protected_by,created_at=CURRENT_TIMESTAMP`)
      .run(guildId, roleId, String(reason || 'Protected by server owner').slice(0,300), actorId);
    db.prepare('INSERT INTO audit_events (guild_id,actor_id,event_type,details_json) VALUES (?,?,?,?)')
      .run(guildId, actorId, 'role.protected', JSON.stringify({ roleId, reason: String(reason || 'Protected by server owner').slice(0,300) }));
  }
  function unprotectRole(guildId, roleId, actorId = null) {
    const removed = db.prepare('DELETE FROM protected_roles WHERE guild_id=? AND role_id=?').run(guildId, roleId).changes > 0;
    if (removed) db.prepare('INSERT INTO audit_events (guild_id,actor_id,event_type,details_json) VALUES (?,?,?,?)')
      .run(guildId, actorId, 'role.unprotected', JSON.stringify({ roleId }));
    return removed;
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
