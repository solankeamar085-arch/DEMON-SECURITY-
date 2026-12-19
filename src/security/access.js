const LEVELS = { NONE: 0, READ: 1, CONFIG: 2, OWNER: 3 };
function resolveAccess({ message, database, botOwnerId }) {
  if (botOwnerId && message.author.id === botOwnerId) return 'OWNER';
  if (message.guild.ownerId === message.author.id) return 'OWNER';
  if (message.member && message.member.permissions.has('ManageGuild')) return 'CONFIG';
  let result = 'NONE';
  for (const role of message.member.roles.cache.values()) {
    const level = database.getStaffAccess(message.guild.id, role.id);
    if (level === 'CONFIG') return 'CONFIG';
    if (level === 'READ') result = 'READ';
  }
  return result;
}
function hasAccess(actual, required) { return (LEVELS[actual] || 0) >= (LEVELS[required] ?? 99); }
module.exports = { LEVELS, resolveAccess, hasAccess };
