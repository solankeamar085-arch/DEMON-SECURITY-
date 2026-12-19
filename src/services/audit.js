const MAX_DETAILS_LENGTH = 8000;

export function recordAuditEvent(db, {
  guildId,
  actorId = null,
  eventType,
  details = {}
}) {
  if (typeof guildId !== 'string' || !/^\d{17,20}$/.test(guildId)) {
    throw new TypeError('A valid Discord guild ID is required.');
  }
  if (typeof eventType !== 'string' || !/^[a-z][a-z0-9_.-]{1,63}$/i.test(eventType)) {
    throw new TypeError('Audit event type must be 2–64 safe characters.');
  }
  if (actorId !== null && (typeof actorId !== 'string' || !/^\d{17,20}$/.test(actorId))) {
    throw new TypeError('Actor ID must be a valid Discord ID or null.');
  }
  const serialized = JSON.stringify(details ?? {});
  if (serialized.length > MAX_DETAILS_LENGTH) {
    throw new RangeError('Audit details exceed the allowed size.');
  }
  const result = db.prepare(`
    INSERT INTO audit_events (guild_id, actor_id, event_type, details_json)
    VALUES (?, ?, ?, ?)
  `).run(guildId, actorId, eventType, serialized);
  return Number(result.lastInsertRowid);
}

export function listAuditEvents(db, guildId, limit = 25) {
  if (typeof guildId !== 'string' || !/^\d{17,20}$/.test(guildId)) {
    throw new TypeError('A valid Discord guild ID is required.');
  }
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 25)));
  return db.prepare(`
    SELECT id, guild_id, actor_id, event_type, details_json, created_at
    FROM audit_events
    WHERE guild_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(guildId, safeLimit).map(row => ({
    ...row,
    details: JSON.parse(row.details_json)
  }));
}
