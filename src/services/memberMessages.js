import { EmbedBuilder, ChannelType, PermissionsBitField } from 'discord.js';

const DEFAULTS = {
  welcome: 'Welcome {user} to **{server}**! You are member #{memberCount}.',
  goodbye: '**{username}** has left **{server}**. We now have {memberCount} members.'
};

export function createMemberMessageService(db) {
  function set({ guildId, type, channelId, template, bannerUrl, actorId }) {
    if (!['welcome', 'goodbye'].includes(type)) throw new TypeError('Invalid member message type.');
    const existing = get(guildId, type);
    const nextChannel = channelId || existing?.channel_id;
    const nextTemplate = template ?? existing?.template ?? DEFAULTS[type];
    const nextBanner = bannerUrl === undefined ? (existing?.banner_url || null) : (bannerUrl || null);
    if (!nextChannel) throw new TypeError('A destination channel is required.');
    db.prepare("INSERT INTO member_messages (guild_id,message_type,channel_id,template,banner_url,enabled,updated_by) VALUES (?,?,?,?,?,1,?) ON CONFLICT(guild_id,message_type) DO UPDATE SET channel_id=excluded.channel_id,template=excluded.template,banner_url=excluded.banner_url,enabled=1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP")
      .run(guildId, type, nextChannel, nextTemplate, nextBanner, actorId);
    return get(guildId, type);
  }
  function get(guildId, type) {
    if (!['welcome', 'goodbye'].includes(type)) throw new TypeError('Invalid member message type.');
    return db.prepare('SELECT * FROM member_messages WHERE guild_id=? AND message_type=?').get(guildId, type) || null;
  }
  function disable(guildId, type, actorId) {
    return db.prepare('UPDATE member_messages SET enabled=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=? AND message_type=?').run(actorId, guildId, type).changes > 0;
  }
  function enable(guildId, type, actorId) {
    return db.prepare('UPDATE member_messages SET enabled=1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=? AND message_type=?').run(actorId, guildId, type).changes > 0;
  }
  return { set, get, disable, enable };
}

export function renderMemberTemplate(template, member) {
  const user = member.user;
  const count = member.guild.memberCount ?? 0;
  const values = {
    user: '<@' + user.id + '>',
    username: user.username || 'Member',
    server: member.guild.name || 'this server',
    member_count: String(count),
    memberCount: String(count),
    member_number: String(count),
    memberNumber: String(count),
    id: user.id,
    userId: user.id,
    created_at: user.createdAt ? user.createdAt.toUTCString() : 'Unknown',
    createdAt: user.createdAt ? user.createdAt.toUTCString() : 'Unknown',
    joined_at: member.joinedAt ? member.joinedAt.toUTCString() : 'Unknown',
    joinedAt: member.joinedAt ? member.joinedAt.toUTCString() : 'Unknown'
  };
  return String(template || '').replace(/\{(user|username|server|member_count|memberCount|member_number|memberNumber|id|userId|created_at|createdAt|joined_at|joinedAt)\}/g, (_, key) => values[key]).slice(0, 4000);
}

export function buildMemberMessage(member, config, type) {
  if (!['welcome', 'goodbye'].includes(type)) throw new TypeError('Invalid member message type.');
  const avatar = member.user.displayAvatarURL({ extension: 'png', size: 256 });
  const embed = new EmbedBuilder()
    .setColor(type === 'welcome' ? 0x9f1239 : 0x6b7280)
    .setDescription(renderMemberTemplate(config.template, member))
    .setThumbnail(avatar)
    .setFooter({ text: member.guild.name })
    .setTimestamp();
  if (config.banner_url) embed.setImage(config.banner_url);
  return {
    embeds: [embed],
    // User-supplied templates must never trigger mass mentions or unsolicited pings.
    allowedMentions: { parse: [], users: [], roles: [] }
  };
}

export async function sendMemberMessage(client, member, type) {
  try {
    const config = createMemberMessageService(client.database).get(member.guild.id, type);
    if (!config || !config.enabled) return false;
    const channel = await member.guild.channels.fetch(config.channel_id);
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || !channel.guild || channel.guild.id !== member.guild.id) return false;
    const bot = await member.guild.members.fetchMe();
    const needed = [
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessages,
      PermissionsBitField.Flags.EmbedLinks
    ];
    if (!channel.permissionsFor(bot)?.has(needed)) {
      client.logger?.warn?.('Member message delivery skipped: missing channel permissions', { guildId: member.guild.id, type, channelId: channel.id });
      return false;
    }
    await channel.send(buildMemberMessage(member, config, type));
    return true;
  } catch (error) {
    client.logger?.warn?.('Member message delivery failed', { guildId: member.guild.id, type, error: error.message });
    return false;
  }
}

export function registerMemberMessageListeners(client) {
  client.on('guildMemberAdd', member => { void sendMemberMessage(client, member, 'welcome'); });
  client.on('guildMemberRemove', member => { void sendMemberMessage(client, member, 'goodbye'); });
}
