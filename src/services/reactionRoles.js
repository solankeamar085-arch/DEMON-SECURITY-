import { PermissionsBitField } from 'discord.js';
import { isSelfAssignableRole, canBotManageRole } from './rolePanels.js';
import { sendGuildLog } from './logChannels.js';

export function reactionEmojiKey(emoji) {
  return emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name;
}

export function normalizeReactionEmoji(input) {
  const custom = input.match(/^<a?:([A-Za-z0-9_]{2,32}):(\d{17,20})>$/);
  if (custom) return { key: `${custom[1]}:${custom[2]}`, display: input };
  const segments = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(input || '')];
  const isEmoji = input && input.length <= 32 && segments.length === 1 &&
    (/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(input) || /[0-9#*]\uFE0F?\u20E3/u.test(input)) &&
    !/[<>]/.test(input);
  if (!isEmoji) throw new TypeError('Use one Unicode emoji or a valid custom emoji.');
  return { key: input, display: input };
}

export function createReactionRoleService(db) {
  function add({ guildId, channelId, messageId, emojiKey, emojiDisplay, roleId, actorId }) {
    db.prepare(`
      INSERT INTO reaction_roles (guild_id,channel_id,message_id,emoji_key,emoji_display,role_id,created_by)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(guild_id,message_id,emoji_key) DO UPDATE SET
        channel_id=excluded.channel_id,emoji_display=excluded.emoji_display,role_id=excluded.role_id,created_by=excluded.created_by
    `).run(guildId, channelId, messageId, emojiKey, emojiDisplay, roleId, actorId);
  }
  function remove(guildId, messageId, emojiKey) {
    return db.prepare('DELETE FROM reaction_roles WHERE guild_id=? AND message_id=? AND emoji_key=?')
      .run(guildId, messageId, emojiKey).changes > 0;
  }
  function list(guildId) {
    return db.prepare('SELECT channel_id,message_id,emoji_key,emoji_display,role_id,created_at FROM reaction_roles WHERE guild_id=? ORDER BY created_at DESC').all(guildId);
  }
  function get(guildId, messageId, emojiKey) {
    return db.prepare('SELECT * FROM reaction_roles WHERE guild_id=? AND message_id=? AND emoji_key=?')
      .get(guildId, messageId, emojiKey) || null;
  }
  return { add, remove, list, get };
}

const DEFINITIVE_MISSING = new Set([10003, 10008, 10011]);

// Removes only mappings whose channel, message, or target role Discord confirms no longer exists.
// Permission, network, and other transient errors are counted as skipped and never delete data.
export async function reconcileReactionRoleMappings(guild, db) {
  const service = createReactionRoleService(db);
  const rows = service.list(guild.id);
  const result = { checked: rows.length, removed: [], skipped: 0 };
  for (const row of rows) {
    let stale = false;
    try {
      const channel = await guild.channels.fetch(row.channel_id);
      if (!channel) {
        stale = true;
      } else if (!channel.isTextBased?.() || !channel.messages?.fetch) {
        result.skipped++;
        continue;
      } else {
        try {
          await channel.messages.fetch(row.message_id);
        } catch (error) {
          if (DEFINITIVE_MISSING.has(Number(error?.code))) stale = true;
          else { result.skipped++; continue; }
        }
        if (!stale) {
          try {
            const role = await guild.roles.fetch(row.role_id);
            if (!role) stale = true;
          } catch (error) {
            if (DEFINITIVE_MISSING.has(Number(error?.code))) stale = true;
            else { result.skipped++; continue; }
          }
        }
      }
    } catch (error) {
      if (DEFINITIVE_MISSING.has(Number(error?.code))) stale = true;
      else { result.skipped++; continue; }
    }
    if (stale && service.remove(guild.id, row.message_id, row.emoji_key)) result.removed.push(row);
  }
  return result;
}

async function deliverReactionRoleLog(client,guildId,content) {
  try {
    const delivered=await sendGuildLog(client,guildId,'roles',{content,allowedMentions:{parse:[]}});
    if(!delivered)client.logger?.warn?.('Reaction role changed but role log was not delivered',{guildId});
  } catch(error) {
    client.logger?.warn?.('Reaction role changed but role log delivery failed',{guildId,error:error.message});
  }
}

export function registerReactionRoleListeners(client) {
  async function handle(reaction, user, adding) {
    if (user.bot) return;
    try {
      if (reaction.partial) await reaction.fetch();
      const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
      const guild = message.guild;
      if (!guild) return;
      const mapping = createReactionRoleService(client.database).get(guild.id, message.id, reactionEmojiKey(reaction.emoji));
      if (!mapping) return;
      const [role, botMember, member] = await Promise.all([
        guild.roles.fetch(mapping.role_id),
        guild.members.fetchMe(),
        guild.members.fetch(user.id)
      ]);
      if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return;
      if (adding && !member.roles.cache.has(role.id)) {
        if (!isSelfAssignableRole(role, botMember, client.database)) return;
        await member.roles.add(role, 'DEMON reaction role assignment');
        await deliverReactionRoleLog(client,guild.id,`Reaction role added: <@&${role.id}> to <@${user.id}>.`);
      } else if (!adding && member.roles.cache.has(role.id)) {
        // Protection blocks new grants, not a member's ability to remove their own old role.
        if (!canBotManageRole(role, botMember)) return;
        await member.roles.remove(role, 'DEMON reaction role removal');
        await deliverReactionRoleLog(client,guild.id,`Reaction role removed: <@&${role.id}> from <@${user.id}>.`);
      }
    } catch (error) {
      client.logger?.warn?.('Reaction role update failed', { error: error.message });
    }
  }
  client.on('messageReactionAdd', (reaction, user) => { void handle(reaction, user, true); });
  client.on('messageReactionRemove', (reaction, user) => { void handle(reaction, user, false); });
}
