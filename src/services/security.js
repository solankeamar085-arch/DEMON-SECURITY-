const MODULES = [
  'anti_nuke', 'anti_raid', 'anti_bot', 'anti_spam', 'anti_link',
  'anti_phishing', 'anti_webhook', 'anti_mass_mention', 'anti_everyone',
  'anti_alt', 'anti_scam'
];

export function createSecurityService(db) {
  function isEnabled(guildId, moduleKey) {
    const row = db.prepare('SELECT enabled FROM guild_module_settings WHERE guild_id = ? AND module_key = ?').get(guildId, moduleKey);
    return Boolean(row?.enabled);
  }

  function setModule(guildId, moduleKey, enabled, actorId) {
    if (!MODULES.includes(moduleKey)) throw new TypeError('Unknown security module.');
    db.prepare(`
      INSERT INTO guild_module_settings (guild_id, module_key, enabled, updated_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id, module_key) DO UPDATE SET
        enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
    `).run(guildId, moduleKey, enabled ? 1 : 0, actorId);
    db.prepare(`
      INSERT INTO audit_events (guild_id, actor_id, event_type, details_json)
      VALUES (?, ?, 'security.module_changed', ?)
    `).run(guildId, actorId, JSON.stringify({ moduleKey, enabled: Boolean(enabled) }));
  }

  function recordIncident({ guildId, type, severity = 'medium', actorId = null, details = {} }) {
    const safeDetails = JSON.stringify(details).slice(0, 6000);
    const result = db.prepare(`
      INSERT INTO security_incidents (guild_id, incident_type, severity, actor_id, details_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(guildId, type, severity, actorId, safeDetails);
    return Number(result.lastInsertRowid);
  }

  function getOverview(guildId) {
    const enabled = db.prepare('SELECT module_key FROM guild_module_settings WHERE guild_id = ? AND enabled = 1 ORDER BY module_key').all(guildId).map(row => row.module_key);
    const incidents = db.prepare(`
      SELECT id, incident_type, severity, actor_id, details_json, status, created_at
      FROM security_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT 10
    `).all(guildId);
    return { modules: MODULES.map(module => ({ key: module, enabled: enabled.includes(module) })), incidents };
  }

  return { isEnabled, setModule, recordIncident, getOverview, modules: MODULES };
}
