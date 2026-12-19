import { EmbedBuilder } from 'discord.js';

const DEFAULTS = {
  welcome: 'Welcome {user} to **{server}**! You are member #{member_count}.',
  goodbye: '**{username}** has left **{server}**. We now have {member_count} members.'
};

export function createMemberMessageService(db) {
  function set({ guildId, type, channelId, template, bannerUrl, actorId }) {
    if (!['welcome', 'goodbye'].includes(type)) throw new TypeError('Invalid member message type.');
    db.prepare("INSERT INTO member_messages (guild_id,message_type,channel_id,template,banner_url,enabled,updated_by) VALUES (?,?,?,?,?,1,?) ON CONFLICT(guild_id,message_type) DO UPDATE SET channel_id=excluded.channel_id,template=excluded.template,banner_url=excluded.banner_url,enabled=1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP")
      .run(guildId, type, channelId, template, bannerUrl || null, actorId);
  }
  function get(guildId, type) { return db.prepare('SELECT * FROM member_messages WHERE guild_id=? AND message_type=?').get(guildId, type) || null; }
  function disable(guildId, type, actorId) {
    return db.prepare('UPDATE member_messages SET enabled=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=? AND message_type=?').run(actorId, guildId, type).changes > 0;
  }
  return { set, get, disable };
}

export function renderMemberTemplate(template, member, type) {
  const user = member.user;
  const count = type === 'goodbye' ? Math.max(0, (member.guild.memberCount || 1) - 1) : member.guild.memberCount;
  const values = { user: '<@' + user.id + '>', username: user.username, server: member.guild.name, member_count: String(count || 0), id: user.id, created_at: user.createdAt ? user.createdAt.toUTCString() : 'Unknown', joined_at: member.joinedAt ? member.joinedAt.toUTCString() : 'Unknown' };
  return template.replace(/\{(user|username|server|member_count|id|created_at|joined_at)\}/g, (_, key) => values[key]).slice(0, 4000);
}

export function buildMemberMessage(member, config, type) {
  const avatar = member.user.displayAvatarURL({ extension: 'png', size: 256 });
  const embed = new EmbedBuilder().setColor(type === 'welcome' ? 0x9f1239 : 0x6b7280)
    .setDescription(renderMemberTemplate(config.template, member, type)).setThumbnail(avatar)
    .setFooter({ text: member.guild.name }).setTimestamp();
  if (config.banner_url) embed.setImage(config.banner_url);
  return { embeds: [embed], allowedMentions: { parse: [], users: type === 'welcome' ? [member.id] : [] } };
}

export async function sendMemberMessage(client, member, type) {
  const config = createMemberMessageService(client.database).get(member.guild.id, type);
  if (!config || !config.enabled) return false;
  try {
    const channel = await member.guild.channels.fetch(config.channel_id);
    if (!channel || !channel.isTextBased() || !channel.guild || channel.guild.id !== member.guild.id) return false;
    await channel.send(buildMemberMessage(member, config, type)); return true;
  } catch (error) { client.logger?.warn?.('Member message delivery failed', { guildId: member.guild.id, type, error: error.message }); return false; }
}

export function registerMemberMessageListeners(client) {
  client.on('guildMemberAdd', member => { void sendMemberMessage(client, member, 'welcome'); });
  client.on('guildMemberRemove', member => { void sendMemberMessage(client, member, 'goodbye'); });
}