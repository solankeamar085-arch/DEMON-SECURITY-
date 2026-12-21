import { PermissionsBitField } from 'discord.js';
import { isSelfAssignableRole } from './rolePanels.js';

export function createAutoRoleService(db) {
  function set(guildId, roleId, actorId) {
    db.prepare(`
      INSERT INTO auto_roles (guild_id,role_id,enabled,updated_by)
      VALUES (?,?,1,?)
      ON CONFLICT(guild_id) DO UPDATE SET role_id=excluded.role_id,enabled=1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP
    `).run(guildId, roleId, actorId);
  }
  function disable(guildId) {
    return db.prepare('UPDATE auto_roles SET enabled=0,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(guildId).changes > 0;
  }
  function get(guildId) {
    return db.prepare('SELECT guild_id,role_id,enabled,updated_by,updated_at FROM auto_roles WHERE guild_id=?').get(guildId) || null;
  }
  return { set, disable, get };
}

export function registerAutoRoleListener(client) {
  client.on('guildMemberAdd', async member => {
    // AutoRole is for human members; never grant the default member role to bots.
    if (member.user?.bot) return;
    try {
      const config = createAutoRoleService(client.database).get(member.guild.id);
      if (!config?.enabled) return;
      const [role, botMember] = await Promise.all([
        member.guild.roles.fetch(config.role_id),
        member.guild.members.fetchMe()
      ]);
      if (!isSelfAssignableRole(role, botMember, client.database) || !botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return;
      await member.roles.add(role, 'Configured DEMON automatic member role');
    } catch (error) {
      client.logger?.warn?.('Auto role assignment failed', { guildId: member.guild.id, error: error.message });
    }
  });
}
