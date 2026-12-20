import { Events, AuditLogEvent, PermissionsBitField } from 'discord.js';
import { createSecurityService } from './security.js';
import { sendGuildLog } from './logChannels.js';

const WINDOW_MS = 10_000;
export const MAX_SECURITY_WINDOW_KEYS = 4096;

export function setBounded(map, key, value) {
  // Refresh updated keys so capacity pressure evicts the least recently active key.
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_SECURITY_WINDOW_KEYS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

export function cooldownElapsed(now, last, cooldownMs) {
  return last === undefined || now < last || now - last >= cooldownMs;
}

export function isAllowedWebUrl(rawUrl) {
  try {
    if (typeof rawUrl !== 'string' || !/^https?:\/\/[^/\s<>]+/i.test(rawUrl)) return false;
    const parsed = new URL(rawUrl);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname) &&
      !/[\s<>]/.test(rawUrl);
  } catch {
    return false;
  }
}

export function extractWebUrls(content) {
  return (String(content ?? '').match(/(?:https?:\/\/|www\.)[^\s<>]+/gi) || [])
    .map(value => value.replace(/[),.!?;:]+$/g, ''))
    .filter(Boolean)
    .map(value => /^www\./i.test(value) ? `https://${value}` : value)
    .filter(isAllowedWebUrl);

}
export function isSuspiciousPhishingUrl(rawUrl) {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return /(?:^|\.)discord-gift\.[^.]+$/.test(hostname) ||
      /(?:^|\.)discord\.gift$/.test(hostname) ||
      /(?:^|\.)nitro-claim\.[^.]+$/.test(hostname) ||
      /(?:^|\.)free-nitro\.[^.]+$/.test(hostname);
  } catch {
    return false;
  }
}

export function pushWindow(map, key, now, windowMs = WINDOW_MS) {
  const values = (map.get(key) || []).filter(time => {
    const age = now - time;
    return age >= 0 && age <= windowMs;
  });
  values.push(now);
  setBounded(map, key, values);
  return values.length;
}

export function pushAuditWindow(map, key, now, actionName, targetId, windowMs) {
  const values = (map.get(key) || []).filter(item => {
    const age = now - item.at;
    return age >= 0 && age <= windowMs;
  });
  values.push({ at: now, actionName, targetId: targetId || null });
  setBounded(map, key, values);
  return values;
}

export function registerSecurityListeners(client) {
  const service = createSecurityService(client.database);
  const messageWindows = new Map();
  const joinWindows = new Map();
  const raidJoinDedupes = new Map();
  const antiAltCooldowns = new Map();
  const raidCooldowns = new Map();
  const auditWindows = new Map();
  const processedAuditEntries = new Map();
  const nukeCooldowns = new Map();
  const nukeCriticalCooldowns = new Map();
  const rolePermissionCooldowns = new Map();
  const mentionCooldowns = new Map();
  const everyoneCooldowns = new Map();
  const linkCooldowns = new Map();
  const phishingCooldowns = new Map();
  const botJoinCooldowns = new Map();
  const webhookCooldowns = new Map();
  const spamCooldowns = new Map();

  function isWhitelisted(guildId, userId, moduleKey, member = null) {
    const roleIds = member?.roles?.cache ? [...member.roles.cache.keys()] : [];
    return service.isWhitelisted(guildId, userId, roleIds, moduleKey);
  }

  function recordIncident(data) {
    let id;
    try {
      id = service.recordIncident(data);
    } catch (error) {
      client.logger?.error?.('Security incident could not be stored', {
        guildId: data.guildId,
        type: data.type,
        error: error.message
      });
      return null;
    }
    void sendGuildLog(client, data.guildId, 'security', {
      content: `[SECURITY] **${data.severity || 'medium'}** — ${data.type} • Incident #${id}`
    }).catch(error => {
      client.logger?.error?.('Security incident log delivery failed', {
        guildId: data.guildId,
        incidentId: id,
        error: error.message
      });
    });
    return id;
  }

  client.on(Events.MessageCreate, message => {
    try {
    if (!message.guild || message.author.bot) return;
    const guildId = message.guild.id;
    const memberId = message.author.id;
    const now = Date.now();
    const content = message.content || '';
    const channelTrusted = moduleKey => service.isChannelWhitelisted(guildId, message.channelId, moduleKey);

    if (!channelTrusted('anti_everyone') && !isWhitelisted(guildId, memberId, 'anti_everyone', message.member) && service.isEnabled(guildId, 'anti_everyone') && message.mentions.everyone === true) {
      const cooldownKey = [guildId, memberId, message.channelId].join(':');
      const lastAlert = everyoneCooldowns.get(cooldownKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(everyoneCooldowns, cooldownKey, now);
        recordIncident({ guildId, type: 'mass_ping_attempt', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, messageId: message.id, cooldownSeconds: 10 } });
      }
    }

    const mentionCount = (message.mentions.users?.size || 0) + (message.mentions.roles?.size || 0);
    if (!channelTrusted('anti_mass_mention') && !isWhitelisted(guildId, memberId, 'anti_mass_mention', message.member) && service.isEnabled(guildId, 'anti_mass_mention') && mentionCount >= 5) {
      const cooldownKey = guildId + ':' + memberId;
      const lastAlert = mentionCooldowns.get(cooldownKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(mentionCooldowns, cooldownKey, now);
        recordIncident({ guildId, type: 'mass_mention_attempt', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, userMentions: message.mentions.users?.size || 0, roleMentions: message.mentions.roles?.size || 0, count: mentionCount, cooldownSeconds: 10 } });
      }
    }

    if (!channelTrusted('anti_spam') && !isWhitelisted(guildId, memberId, 'anti_spam', message.member) && service.isEnabled(guildId, 'anti_spam')) {
      const count = pushWindow(messageWindows, `${guildId}:${memberId}`, now, 6000);
      const cooldownKey = `${guildId}:${memberId}`;
      const lastAlert = spamCooldowns.get(cooldownKey);
      if (count >= 5 && cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(spamCooldowns, cooldownKey, now);
        recordIncident({ guildId, type: 'spam_pattern_detected', severity: 'medium', actorId: memberId, details: { channelId: message.channelId, messagesInWindow: count, windowMs: 6000, cooldownSeconds: 10 } });
      }
    }

    const urls = extractWebUrls(content);
    if (urls.length && !channelTrusted('anti_link') && !isWhitelisted(guildId, memberId, 'anti_link', message.member) && service.isEnabled(guildId, 'anti_link')) {
      const cooldownKey = [guildId, memberId, message.channelId].join(':');
      const lastAlert = linkCooldowns.get(cooldownKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(linkCooldowns, cooldownKey, now);
        recordIncident({ guildId, type: 'link_posted', severity: 'low', actorId: memberId, details: { channelId: message.channelId, urlCount: urls.length, cooldownSeconds: 10 } });
      }
    }
    if (!channelTrusted('anti_phishing') && !isWhitelisted(guildId, memberId, 'anti_phishing', message.member) && urls.some(isSuspiciousPhishingUrl) && service.isEnabled(guildId, 'anti_phishing')) {
      const cooldownKey = [guildId, memberId, message.channelId].join(':');
      const lastAlert = phishingCooldowns.get(cooldownKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(phishingCooldowns, cooldownKey, now);
        recordIncident({ guildId, type: 'suspected_phishing_link', severity: 'high', actorId: memberId, details: { channelId: message.channelId, messageId: message.id, cooldownSeconds: 10 } });
      }
    }
    } catch (error) {
      client.logger?.error?.('Security message listener failed', { error: error.message, guildId: message.guild?.id || null });
    }
  });

  client.on(Events.GuildMemberAdd, member => {
    try {
    const guildId = member.guild.id;
    const now = Date.now();
    if (member.user.bot && !isWhitelisted(guildId, member.id, 'anti_bot', member) && service.isEnabled(guildId, 'anti_bot')) {
      const botKey = guildId + ':' + member.id;
      const lastAlert = botJoinCooldowns.get(botKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(botJoinCooldowns, botKey, now);
        recordIncident({
          guildId, type: 'bot_joined', severity: 'medium', actorId: member.id,
          details: { bot: true, detectionOnly: true, cooldownSeconds: 10 }
        });
      }
    }
    const raidConfig = service.getRaidConfig(guildId);
    const altConfig = service.getAltConfig(guildId);
    const accountAgeHours = Math.max(0, (now - member.user.createdTimestamp) / 3_600_000);
    const joinKey = guildId + ':' + member.id;
    const lastJoinEvent = raidJoinDedupes.get(joinKey);
    const isDuplicateJoin = lastJoinEvent !== undefined && !cooldownElapsed(now, lastJoinEvent, 10_000);
    if (!isDuplicateJoin && !isWhitelisted(guildId, member.id, 'anti_raid', member) && service.isEnabled(guildId, 'anti_raid')) {
      setBounded(raidJoinDedupes, joinKey, now);
      const entries = (joinWindows.get(guildId) || []).filter(item => {
        const age = now - item.joinedAt;
        return age >= 0 && age <= raidConfig.windowSeconds * 1000;
      });
      entries.push({ joinedAt: now, accountAgeHours });
      setBounded(joinWindows, guildId, entries);
      const count = entries.length;
      const lastAlert = raidCooldowns.get(guildId);
      if (count >= raidConfig.threshold && cooldownElapsed(now, lastAlert, 60_000)) {
        setBounded(raidCooldowns, guildId, now);
        const recentNewAccounts = entries.filter(item => item.accountAgeHours < raidConfig.minAccountAgeHours).length;
        recordIncident({
          guildId, type: 'rapid_join_pattern',
          severity: count >= raidConfig.threshold * 2 ? 'critical' : 'high',
          details: {
            joinsInWindow: count,
            windowSeconds: raidConfig.windowSeconds,
            threshold: raidConfig.threshold,
            recentNewAccounts,
            minAccountAgeHours: raidConfig.minAccountAgeHours,
            duplicateJoinGuardSeconds: 10,
            detectionOnly: true
          }
        });
      }
    }
    if (!isWhitelisted(guildId, member.id, 'anti_alt', member) && service.isEnabled(guildId, 'anti_alt') && accountAgeHours < altConfig.minAccountAgeHours) {
      const altKey = guildId + ':' + member.id;
      const lastAltAlert = antiAltCooldowns.get(altKey);
      if (cooldownElapsed(now, lastAltAlert, 60_000)) {
        setBounded(antiAltCooldowns, altKey, now);
        recordIncident({
          guildId, type: 'new_account_joined', severity: 'low', actorId: member.id,
          details: { accountAgeHours: Math.floor(accountAgeHours), configuredMinimumHours: altConfig.minAccountAgeHours, cooldownSeconds: 60 }
        });
      }
    }
    } catch (error) {
      client.logger?.error?.('Security member-join listener failed', { error: error.message, guildId: member.guild?.id || null });
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
    try {
    if (!guild || !entry.executorId) return;
    const guildId = guild.id;
    const actorId = entry.executorId;
    const now = Date.now();
    if (entry.id) {
      const auditEntryKey = guildId + ':' + entry.id;
      if (processedAuditEntries.has(auditEntryKey)) return;
      setBounded(processedAuditEntries, auditEntryKey, now);
    }
    const actionNames = new Map([
      [AuditLogEvent.ChannelCreate, 'channel_created'],
      [AuditLogEvent.ChannelUpdate, 'channel_updated'],
      [AuditLogEvent.ChannelDelete, 'channel_delete'],
      [AuditLogEvent.ChannelOverwriteCreate, 'channel_overwrite_created'],
      [AuditLogEvent.ChannelOverwriteUpdate, 'channel_overwrite_updated'],
      [AuditLogEvent.ChannelOverwriteDelete, 'channel_overwrite_deleted'],
      [AuditLogEvent.RoleDelete, 'role_delete'],
      [AuditLogEvent.MemberBanAdd, 'member_ban'],
      [AuditLogEvent.MemberKick, 'member_kick'],
      [AuditLogEvent.MemberRoleUpdate, 'member_role_update'],
      [AuditLogEvent.WebhookDelete, 'webhook_delete'],
      [AuditLogEvent.WebhookCreate, 'webhook_create'],
      [AuditLogEvent.WebhookUpdate, 'webhook_update'],
      [AuditLogEvent.BotAdd, 'bot_added'],
      [AuditLogEvent.GuildUpdate, 'server_settings_update'],
      [AuditLogEvent.RoleUpdate, 'role_permission_or_settings_update'],
      [AuditLogEvent.RoleCreate, 'role_created']
    ]);
    const actionName = actionNames.get(entry.action);
    if (!actionName) return;

    let executorMember = guild.members?.cache?.get(actorId) || null;
    if (!executorMember && guild.members?.fetch) {
      try { executorMember = await guild.members.fetch(actorId); } catch { executorMember = null; }
    }
    if (!isWhitelisted(guildId, actorId, 'anti_nuke', executorMember) && service.isEnabled(guildId, 'anti_nuke')) {
      const config = service.getNukeConfig(guildId);
      const key = guildId + ':' + actorId;
      const auditEntries = pushAuditWindow(auditWindows, key, now, actionName, entry.targetId, config.windowSeconds * 1000);
      const count = auditEntries.length;
      const cooldownKey = key;
      const lastAlert = nukeCooldowns.get(cooldownKey);
      if (count >= config.threshold) {
        const severity = count >= config.threshold * 2 ? 'critical' : 'high';
        const cooldownExpired = cooldownElapsed(now, lastAlert, 60_000);
        const criticalEscalation = severity === 'critical' &&
          !cooldownElapsed(now, nukeCriticalCooldowns.get(cooldownKey), 60_000);
        if (cooldownExpired || (severity === 'critical' && !criticalEscalation)) {
          if (cooldownExpired) setBounded(nukeCooldowns, cooldownKey, now);
          if (severity === 'critical') setBounded(nukeCriticalCooldowns, cooldownKey, now);
          recordIncident({
            guildId,
            type: 'suspicious_admin_activity',
            severity,
            actorId,
            details: {
              actionsInWindow: count,
              threshold: config.threshold,
              windowSeconds: config.windowSeconds,
              actionTypes: [...new Set(auditEntries.map(item => item.actionName))],
              latestTargetId: auditEntries.at(-1)?.targetId || null,
              escalation: severity === 'critical' && !cooldownExpired,
              detectionOnly: true
            }
          });
        }
      }
    }

    if ((entry.action === AuditLogEvent.RoleUpdate || entry.action === AuditLogEvent.RoleCreate) &&
        !isWhitelisted(guildId, actorId, 'anti_nuke', executorMember) &&
        service.isEnabled(guildId, 'anti_nuke')) {
      const permissionChange = entry.changes?.find(change => change.key === 'permissions');
      if (permissionChange && permissionChange.new !== undefined) {
        try {
          const oldBits = BigInt(permissionChange.old ?? '0');
          const newBits = BigInt(permissionChange.new);
          const addedBits = newBits & ~oldBits;
          const added = new PermissionsBitField(addedBits).toArray();
          const dangerous = added.filter(name => [
            'Administrator','ManageGuild','ManageRoles','ManageChannels','ViewAuditLog',
            'ManageWebhooks','BanMembers','KickMembers','ModerateMembers','ManageMessages',
            'ManageNicknames','ManageEvents','ManageGuildExpressions','MentionEveryone'
          ].includes(name));
          if (dangerous.length) {
            const roleId = entry.targetId || 'unknown';
            const key = guildId + ':' + roleId + ':' + actorId;
            const lastAlert = rolePermissionCooldowns.get(key);
            if (cooldownElapsed(now, lastAlert, 30_000)) {
              setBounded(rolePermissionCooldowns, key, now);
              recordIncident({
                guildId,
                type: 'dangerous_role_permission_grant',
                severity: dangerous.includes('Administrator') ? 'critical' : 'high',
                actorId,
                details: {
                  roleId: entry.targetId || null,
                  addedPermissions: dangerous,
                  action: entry.action === AuditLogEvent.RoleCreate ? 'role_created' : 'role_updated',
                  detectionOnly: true
                }
              });
            }
          }
        } catch {
          recordIncident({
            guildId,
            type: 'role_permission_change_unparsed',
            severity: 'medium',
            actorId,
            details: { roleId: entry.targetId || null, detectionOnly: true }
          });
        }
      }
    }

    if ([AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete].includes(entry.action) &&
        !isWhitelisted(guildId, actorId, 'anti_webhook', executorMember) && service.isEnabled(guildId, 'anti_webhook')) {
      const webhookAction = entry.action === AuditLogEvent.WebhookCreate ? 'created'
        : entry.action === AuditLogEvent.WebhookUpdate ? 'updated' : 'deleted';
      const webhookKey = [guildId, actorId, webhookAction, entry.targetId || 'unknown'].join(':');
      const lastAlert = webhookCooldowns.get(webhookKey);
      if (cooldownElapsed(now, lastAlert, 10_000)) {
        setBounded(webhookCooldowns, webhookKey, now);
        recordIncident({
          guildId,
          type: 'webhook_' + webhookAction,
          severity: 'medium',
          actorId,
          details: { targetId: entry.targetId || null, detectionOnly: true, cooldownSeconds: 10 }
        });
      }
    }
    } catch (error) {
      client.logger?.error?.('Security audit-log listener failed', { error: error.message, guildId: guild?.id || null, action: entry?.action ?? null });
    }
  });

  return { messageWindows, joinWindows, raidCooldowns, auditWindows, processedAuditEntries, nukeCooldowns, rolePermissionCooldowns, mentionCooldowns, botJoinCooldowns, webhookCooldowns };
}
