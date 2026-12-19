import { Events, AuditLogEvent } from 'discord.js';
import { createSecurityService } from './security.js';
import { sendGuildLog } from './logChannels.js';

const WINDOW_MS = 10_000;

export function registerSecurityListeners(client) {
  const service = createSecurityService(client.database);
  const messageWindows = new Map();
  const joinWindows = new Map();
  const auditWindows = new Map();\n\n  function recordIncident(data) {\n    const id = service.recordIncident(data);\n    void sendGuildLog(client, data.guildId, 'security', { content: `[SECURITY] **${data.severity || 'medium'}** — ${data.type} • Incident #${id}` });\n    return id;\n  }

  function pushWindow(map, key, now, windowMs = WINDOW_MS) {
    const values = (map.get(key) || []).filter(time => now - time <= windowMs);
    values.push(now);
    map.set(key, values);
    return values.length;
  }

  client.on(Events.MessageCreate, message => {
    if (!message.guild || message.author.bot) return;
    const guildId = message.guild.id;
    const memberId = message.author.id;
    const now = Date.now();
    const content = message.content || '';

    if (service.isEnabled(guildId, 'anti_everyone') && /@(everyone|here)\b/i.test(content)) {
      recordIncident({ guildId, type: 'mass_ping_attempt', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, messageId: message.id } });
    }

    if (service.isEnabled(guildId, 'anti_mass_mention') && message.mentions.users.size >= 5) {
      recordIncident({ guildId, type: 'mass_mention_attempt', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, count: message.mentions.users.size } });
    }

    if (service.isEnabled(guildId, 'anti_spam')) {
      const count = pushWindow(messageWindows, `${guildId}:${memberId}`, now, 6000);
      if (count === 5) recordIncident({ guildId, type: 'spam_pattern_detected', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, messagesInWindow: count, windowMs: 6000 } });
    }

    const urls = content.match(/https?:\/\/[^\s<>]+/gi) || [];
    if (urls.length && service.isEnabled(guildId, 'anti_link')) {
      recordIncident({ guildId, type: 'link_posted', severity: 'low', actorId: memberId, details: { channelId: message.channelId, urlCount: urls.length } });
    }
    if (urls.some(url => /(?:discord[-.]gift|nitro[-.]claim|steamcommunit\w*\.(?:com|net)|free[-.]nitro)/i.test(url)) && service.isEnabled(guildId, 'anti_phishing')) {
      recordIncident({ guildId, type: 'suspected_phishing_link', severity: 'high', actorId: memberId, details: { channelId: message.channelId, messageId: message.id } });
    }
  });

  client.on(Events.GuildMemberAdd, member => {
    const guildId = member.guild.id;
    const now = Date.now();
    if (member.user.bot && service.isEnabled(guildId, 'anti_bot')) {
      recordIncident({ guildId, type: 'bot_joined', severity: 'medium', actorId: member.id, details: { bot: true } });
    }
    if (service.isEnabled(guildId, 'anti_raid')) {
      const count = pushWindow(joinWindows, guildId, now, 10_000);
      if (count === 8) recordIncident({ guildId, type: 'rapid_join_pattern', severity: 'high', details: { joinsInWindow: count, windowMs: 10_000 } });
    }
    if (service.isEnabled(guildId, 'anti_alt')) {
      const ageDays = (now - member.user.createdTimestamp) / 86_400_000;
      if (ageDays < 7) recordIncident({ guildId, type: 'new_account_joined', severity: 'low', actorId: member.id, details: { accountAgeDays: Math.max(0, Math.floor(ageDays)) } });
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (!guild) return;
    const actorId = entry.executorId || null;
    const key = `${guild.id}:${actorId || 'unknown'}`;
    const destructive = [AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete, AuditLogEvent.MemberBanAdd, AuditLogEvent.WebhookDelete];
    const webhookCreate = entry.action === AuditLogEvent.WebhookCreate;
    const destructiveAction = destructive.includes(entry.action);
    if (destructiveAction && service.isEnabled(guild.id, 'anti_nuke')) {
      const count = pushWindow(auditWindows, key, Date.now(), 10_000);
      recordIncident({
        guildId: guild.id, type: 'destructive_audit_action',
        severity: count >= 3 ? 'critical' : 'high', actorId,
        details: { action: entry.action, targetId: entry.targetId || null, actionsInWindow: count }
      });
    }
    if ((webhookCreate || entry.action === AuditLogEvent.WebhookDelete) && service.isEnabled(guild.id, 'anti_webhook')) {
      recordIncident({ guildId: guild.id, type: webhookCreate ? 'webhook_created' : 'webhook_deleted', severity: 'medium', actorId, details: { targetId: entry.targetId || null } });
    }
  });

  return { messageWindows, joinWindows, auditWindows };
}
