export const LOG_TYPES = ['security','moderation','members','messages','roles','channels','tickets'];

export function createLogChannelService(db) {
  function set(guildId, type, channelId, actorId) {
    if (!LOG_TYPES.includes(type)) throw new TypeError('Invalid log type.');
    db.prepare(`
      INSERT INTO log_channels (guild_id,log_type,channel_id,updated_by)
      VALUES (?,?,?,?)
      ON CONFLICT(guild_id,log_type) DO UPDATE SET channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP
    `).run(guildId, type, channelId, actorId);
  }
  function list(guildId) {
    return db.prepare('SELECT log_type,channel_id,updated_at FROM log_channels WHERE guild_id=? ORDER BY log_type').all(guildId);
  }
  function get(guildId, type) {
    return db.prepare('SELECT channel_id FROM log_channels WHERE guild_id=? AND log_type=?').get(guildId, type) || null;
  }
  return { set, list, get };
}

export async function sendGuildLog(client, guildId, type, payload) {
  const config = createLogChannelService(client.database).get(guildId, type);
  if (!config) return false;
  try {
    const channel = await client.channels.fetch(config.channel_id);
    if (!channel?.isTextBased() || !channel.guild || channel.guild.id !== guildId) return false;
    await channel.send(payload);
    return true;
  } catch {
    return false;
  }
}

export function registerBasicLogListeners(client) {
  client.on('guildMemberAdd', member => sendGuildLog(client, member.guild.id, 'members', { content: `📥 Member joined: <@${member.id}> (${member.id})` }));
  client.on('guildMemberRemove', member => sendGuildLog(client, member.guild.id, 'members', { content: `📤 Member left: ${member.user?.tag || member.id} (${member.id})` }));
  client.on('channelCreate', channel => { if (channel.guild) sendGuildLog(client, channel.guild.id, 'channels', { content: `Channel created: <#${channel.id}> (${channel.id})` }); });
  client.on('channelDelete', channel => { if (channel.guild) sendGuildLog(client, channel.guild.id, 'channels', { content: `Channel deleted: **${channel.name}** (${channel.id})` }); });
  client.on('roleCreate', role => sendGuildLog(client, role.guild.id, 'roles', { content: `Role created: <@&${role.id}> (${role.id})` }));
  client.on('roleDelete', role => sendGuildLog(client, role.guild.id, 'roles', { content: `Role deleted: **${role.name}** (${role.id})` }));
}
