import { recordAuditEvent } from './audit.js';

export function createModerationService(db) {
  const createCase = db.transaction(({ guildId, action, targetId, moderatorId, reason, expiresAt = null }) => {
    const row = db.prepare('SELECT COALESCE(MAX(case_number), 0) + 1 AS next FROM moderation_cases WHERE guild_id = ?').get(guildId);
    const caseNumber = row.next;
    db.prepare(`
      INSERT INTO moderation_cases
        (guild_id, case_number, action, target_id, moderator_id, reason, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(guildId, caseNumber, action, targetId, moderatorId, reason, expiresAt);
    recordAuditEvent(db, {
      guildId, actorId: moderatorId, eventType: `moderation.${action}`,
      details: { caseNumber, targetId, reason, expiresAt }
    });
    return caseNumber;
  });

  function addCase(data) {
    if (!/^\d{17,20}$/.test(data.guildId) || !/^\d{17,20}$/.test(data.targetId) || !/^\d{17,20}$/.test(data.moderatorId)) {
      throw new TypeError('Invalid Discord ID supplied to moderation service.');
    }
    const reason = String(data.reason || 'No reason provided').trim().slice(0, 500);
    return createCase({ ...data, reason });
  }

  function getWarnings(guildId, targetId) {
    return db.prepare(`
      SELECT case_number, reason, moderator_id, created_at
      FROM moderation_cases
      WHERE guild_id = ? AND target_id = ? AND action = 'warn'
      ORDER BY case_number DESC LIMIT 25
    `).all(guildId, targetId);
  }

  return { addCase, getWarnings };
}
