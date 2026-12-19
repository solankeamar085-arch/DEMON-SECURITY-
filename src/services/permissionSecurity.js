import { PermissionsBitField } from 'discord.js';

const RISK_FLAGS = [
  'Administrator','ManageGuild','ManageRoles','ManageChannels','ViewAuditLog',
  'ManageWebhooks','BanMembers','KickMembers','ModerateMembers','ManageMessages',
  'ManageNicknames','ManageEvents','ManageGuildExpressions','MentionEveryone'
];
const HIGH_CONTROL = new Set(['ManageGuild','ManageRoles','ManageChannels','ViewAuditLog','ManageWebhooks']);
const MODERATION = new Set(['BanMembers','KickMembers','ModerateMembers','ManageMessages','ManageNicknames']);

export function scanRolePermissions(roles) {
  const results = [];
  for (const role of roles.values()) {
    if (role.managed) continue;
    const permissions = role.permissions;
    const isAdmin = permissions.has(PermissionsBitField.Flags.Administrator, false);
    const flags = isAdmin
      ? ['Administrator']
      : RISK_FLAGS.filter(name => name !== 'Administrator' && permissions.has(PermissionsBitField.Flags[name], false));
    if (!flags.length) continue;
    const severity = isAdmin ? 'critical'
      : flags.some(flag => HIGH_CONTROL.has(flag)) ? 'high'
      : flags.some(flag => MODERATION.has(flag)) ? 'medium' : 'low';
    results.push({
      roleId: role.id,
      roleName: role.name,
      position: role.position,
      severity,
      permissions: flags
    });
  }
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  results.sort((a,b) => order[a.severity]-order[b.severity] || b.position-a.position);
  return {
    scanned: roles.size,
    flagged: results.length,
    critical: results.filter(row=>row.severity==='critical').length,
    high: results.filter(row=>row.severity==='high').length,
    medium: results.filter(row=>row.severity==='medium').length,
    low: results.filter(row=>row.severity==='low').length,
    results
  };
}
