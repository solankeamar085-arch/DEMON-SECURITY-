import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function createDatabase(databasePath) {
  const absolutePath = resolve(databasePath);
  mkdirSync(dirname(absolutePath), { recursive: true });
  const db = new Database(absolutePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id TEXT PRIMARY KEY,
      prefix TEXT NOT NULL DEFAULT 'd!',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS guild_module_settings (
      guild_id TEXT NOT NULL,
      module_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
      config_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, module_key)
    );
    CREATE TABLE IF NOT EXISTS staff_grants (
      guild_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      grant_type TEXT NOT NULL CHECK (grant_type IN ('user', 'role')),
      access_level TEXT NOT NULL CHECK (access_level IN ('high', 'moderator', 'support')),
      granted_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, subject_id, grant_type)
    );
    CREATE TABLE IF NOT EXISTS protected_roles (
      guild_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'Protected by server owner',
      protected_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id,role_id)
    );
    CREATE INDEX IF NOT EXISTS idx_protected_roles_guild ON protected_roles(guild_id);
    CREATE TABLE IF NOT EXISTS whitelist_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      subject_type TEXT NOT NULL CHECK (subject_type IN ('user', 'role')),
      module_key TEXT NOT NULL,
      added_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (guild_id, subject_id, subject_type, module_key)
    );
    CREATE TABLE IF NOT EXISTS security_channel_whitelist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      module_key TEXT NOT NULL,
      added_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (guild_id, channel_id, module_key)
    );
    CREATE INDEX IF NOT EXISTS idx_security_channel_whitelist_guild
      ON security_channel_whitelist(guild_id, module_key);
    CREATE TABLE IF NOT EXISTS moderation_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      case_number INTEGER NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'No reason provided',
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (guild_id, case_number)
    );
    CREATE INDEX IF NOT EXISTS idx_moderation_cases_target
      ON moderation_cases(guild_id, target_id, case_number DESC);
    CREATE TABLE IF NOT EXISTS security_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      incident_type TEXT NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
      actor_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_security_incidents_guild
      ON security_incidents(guild_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS role_panels (
      panel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      channel_id TEXT,
      message_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_role_panels_guild ON role_panels(guild_id);
    CREATE TABLE IF NOT EXISTS role_panel_roles (
      panel_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      label TEXT NOT NULL,
      PRIMARY KEY (panel_id, role_id),
      FOREIGN KEY (panel_id) REFERENCES role_panels(panel_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS reaction_roles (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      emoji_key TEXT NOT NULL,
      emoji_display TEXT NOT NULL,
      role_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, message_id, emoji_key)
    );
    CREATE INDEX IF NOT EXISTS idx_reaction_roles_message ON reaction_roles(guild_id, message_id);
    CREATE TABLE IF NOT EXISTS auto_roles (
      guild_id TEXT PRIMARY KEY,
      role_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS temporary_roles (
      temporary_role_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,user_id TEXT NOT NULL,role_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,assigned_by TEXT NOT NULL,reason TEXT NOT NULL DEFAULT 'Temporary role',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','expired','cancelled')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_temporary_roles_due ON temporary_roles(status,expires_at);
    CREATE INDEX IF NOT EXISTS idx_temporary_roles_guild ON temporary_roles(guild_id,status,expires_at);
    CREATE TABLE IF NOT EXISTS log_channels (
      guild_id TEXT NOT NULL,
      log_type TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, log_type)
    );
    CREATE TABLE IF NOT EXISTS member_messages (
      guild_id TEXT NOT NULL,
      message_type TEXT NOT NULL CHECK (message_type IN ('welcome','goodbye')),
      channel_id TEXT NOT NULL,
      template TEXT NOT NULL,
      banner_url TEXT,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id, message_type)
    );
    CREATE TABLE IF NOT EXISTS ticket_settings (
      guild_id TEXT PRIMARY KEY,
      category_id TEXT,
      panel_channel_id TEXT NOT NULL,
      support_role_id TEXT,
      transcript_channel_id TEXT,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS tickets (
      ticket_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      opener_id TEXT NOT NULL,
      claimed_by TEXT,
      assigned_to TEXT,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
      category_key TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
      updated_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (guild_id, channel_id)
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets(guild_id,status,ticket_id DESC);
    CREATE TABLE IF NOT EXISTS ticket_members (
      ticket_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      added_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (ticket_id,user_id),
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS embed_templates (
      template_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      title TEXT,
      description TEXT,
      color TEXT NOT NULL DEFAULT '9f1239',
      author TEXT,
      footer TEXT,
      thumbnail_url TEXT,
      image_url TEXT,
      fields_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL,
      published_channel_id TEXT,
      published_message_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_embed_templates_guild ON embed_templates(guild_id,template_id DESC);
    CREATE TABLE IF NOT EXISTS rules_panels (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      banner_url TEXT,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS rules_acceptances (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      accepted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS verification_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      verified_role_id TEXT NOT NULL,
      unverified_role_id TEXT,
      log_channel_id TEXT,
      message TEXT NOT NULL,
      banner_url TEXT,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS verification_records (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS suggestion_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS suggestions (
      suggestion_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      author_id TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_suggestions_guild ON suggestions(guild_id,suggestion_id DESC);
    CREATE TABLE IF NOT EXISTS community_polls (
      poll_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      creator_id TEXT NOT NULL,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      ends_at TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
      closed_by TEXT,
      closed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_community_polls_guild ON community_polls(guild_id,poll_id DESC);
    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      voted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (poll_id,user_id),
      FOREIGN KEY (poll_id) REFERENCES community_polls(poll_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS giveaways (giveaway_id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,channel_id TEXT NOT NULL,message_id TEXT,host_id TEXT NOT NULL,prize TEXT NOT NULL,winner_count INTEGER NOT NULL CHECK(winner_count BETWEEN 1 AND 10),ends_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','cancelled')),ended_by TEXT,ended_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS idx_giveaways_guild ON giveaways(guild_id,giveaway_id DESC);
    CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id INTEGER NOT NULL,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,entered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(giveaway_id,user_id),FOREIGN KEY(giveaway_id) REFERENCES giveaways(giveaway_id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS giveaway_winners (giveaway_id INTEGER NOT NULL,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,selected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(giveaway_id,user_id),FOREIGN KEY(giveaway_id) REFERENCES giveaways(giveaway_id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS starboard_settings (guild_id TEXT PRIMARY KEY,channel_id TEXT NOT NULL,threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 50),emoji_key TEXT NOT NULL,emoji_display TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),updated_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS starboard_messages (guild_id TEXT NOT NULL,source_message_id TEXT NOT NULL,starboard_channel_id TEXT NOT NULL,starboard_message_id TEXT NOT NULL,reaction_count INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(guild_id,source_message_id));
    CREATE INDEX IF NOT EXISTS idx_starboard_post ON starboard_messages(guild_id,starboard_message_id);
    CREATE TABLE IF NOT EXISTS invite_tracking_settings (guild_id TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),updated_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS invite_joins (join_id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,member_id TEXT NOT NULL,inviter_id TEXT,invite_code TEXT,source_type TEXT NOT NULL CHECK(source_type IN ('invite','vanity','unknown','ambiguous')),invite_channel_id TEXT,joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS idx_invite_joins_inviter ON invite_joins(guild_id,inviter_id,join_id DESC);
    CREATE INDEX IF NOT EXISTS idx_invite_joins_member ON invite_joins(guild_id,member_id,join_id DESC);
    CREATE TABLE IF NOT EXISTS guild_backups (
      backup_id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      data_json TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_guild_backups_guild ON guild_backups(guild_id,backup_id DESC);
    CREATE TABLE IF NOT EXISTS automod_settings (
      guild_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
      filters_json TEXT NOT NULL DEFAULT '{"invite_links":true,"external_links":false,"mass_mentions":true,"caps":false,"repeated_text":true}',
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS automod_exemptions (
      guild_id TEXT NOT NULL,
      subject_type TEXT NOT NULL CHECK (subject_type IN ('user','role','channel')),
      subject_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id,subject_type,subject_id)
    );
    CREATE INDEX IF NOT EXISTS idx_automod_exemptions_guild ON automod_exemptions(guild_id);
    CREATE TABLE IF NOT EXISTS moderation_settings (
      guild_id TEXT PRIMARY KEY,
      warning_threshold INTEGER NOT NULL DEFAULT 3 CHECK (warning_threshold BETWEEN 1 AND 25),
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS channel_lockdowns (
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      everyone_role_id TEXT NOT NULL,
      previous_send_messages INTEGER NOT NULL CHECK (previous_send_messages BETWEEN -1 AND 1),
      locked_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (guild_id,channel_id)
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      actor_id TEXT,
      event_type TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_audit_events_guild_created
      ON audit_events(guild_id, created_at DESC);
  `);
  const giveawayColumns = new Set(db.prepare('PRAGMA table_info(giveaways)').all().map(column => column.name));
  if (!giveawayColumns.has('result_message_updated')) db.exec('ALTER TABLE giveaways ADD COLUMN result_message_updated INTEGER NOT NULL DEFAULT 0');
  if (!giveawayColumns.has('result_announcement_sent')) db.exec('ALTER TABLE giveaways ADD COLUMN result_announcement_sent INTEGER NOT NULL DEFAULT 0');
  const rulesPanelColumns = new Set(db.prepare('PRAGMA table_info(rules_panels)').all().map(column => column.name));
  if (!rulesPanelColumns.has('panel_message_id')) db.exec('ALTER TABLE rules_panels ADD COLUMN panel_message_id TEXT');
  const verificationColumns = new Set(db.prepare('PRAGMA table_info(verification_settings)').all().map(column => column.name));
  if (!verificationColumns.has('panel_message_id')) db.exec('ALTER TABLE verification_settings ADD COLUMN panel_message_id TEXT');
  db.exec('UPDATE verification_settings SET enabled=0 WHERE panel_message_id IS NULL');
  const ticketSettingColumns = new Set(db.prepare('PRAGMA table_info(ticket_settings)').all().map(column => column.name));
  if (!ticketSettingColumns.has('max_open_tickets')) db.exec('ALTER TABLE ticket_settings ADD COLUMN max_open_tickets INTEGER NOT NULL DEFAULT 1');
  if (!ticketSettingColumns.has('panel_message_id')) db.exec('ALTER TABLE ticket_settings ADD COLUMN panel_message_id TEXT');
  if (!ticketSettingColumns.has('panel_publishing')) db.exec('ALTER TABLE ticket_settings ADD COLUMN panel_publishing INTEGER NOT NULL DEFAULT 0 CHECK (panel_publishing IN (0,1))');
  const ticketColumns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map(column => column.name));
  if (!ticketColumns.has('assigned_to')) db.exec('ALTER TABLE tickets ADD COLUMN assigned_to TEXT');
  if (!ticketColumns.has('transitioning')) db.exec('ALTER TABLE tickets ADD COLUMN transitioning INTEGER NOT NULL DEFAULT 0 CHECK (transitioning IN (0,1))');
  if (!ticketColumns.has('priority')) db.exec("ALTER TABLE tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'");
  if (!ticketColumns.has('category_key')) db.exec("ALTER TABLE tickets ADD COLUMN category_key TEXT NOT NULL DEFAULT 'general'");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS ticket_members_guild_insert_guard
    BEFORE INSERT ON ticket_members
    WHEN NOT EXISTS (
      SELECT 1 FROM tickets
      WHERE ticket_id = NEW.ticket_id AND guild_id = NEW.guild_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'ticket_members guild_id must match parent ticket');
    END;
    CREATE TRIGGER IF NOT EXISTS ticket_members_guild_update_guard
    BEFORE UPDATE OF ticket_id, guild_id ON ticket_members
    WHEN NOT EXISTS (
      SELECT 1 FROM tickets
      WHERE ticket_id = NEW.ticket_id AND guild_id = NEW.guild_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'ticket_members guild_id must match parent ticket');
    END;
  `);

  // Child rows carry guild_id for fast scoped reads; enforce that it always
  // matches the parent record so a malformed write cannot cross guild boundaries.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS role_panel_roles_guild_insert_guard
    BEFORE INSERT ON role_panel_roles
    WHEN NOT EXISTS (SELECT 1 FROM role_panels WHERE panel_id=NEW.panel_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'role_panel_roles guild_id must match parent panel'); END;
    CREATE TRIGGER IF NOT EXISTS role_panel_roles_guild_update_guard
    BEFORE UPDATE OF panel_id, guild_id ON role_panel_roles
    WHEN NOT EXISTS (SELECT 1 FROM role_panels WHERE panel_id=NEW.panel_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'role_panel_roles guild_id must match parent panel'); END;
    CREATE TRIGGER IF NOT EXISTS poll_votes_guild_insert_guard
    BEFORE INSERT ON poll_votes
    WHEN NOT EXISTS (SELECT 1 FROM community_polls WHERE poll_id=NEW.poll_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'poll_votes guild_id must match parent poll'); END;
    CREATE TRIGGER IF NOT EXISTS poll_votes_guild_update_guard
    BEFORE UPDATE OF poll_id, guild_id ON poll_votes
    WHEN NOT EXISTS (SELECT 1 FROM community_polls WHERE poll_id=NEW.poll_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'poll_votes guild_id must match parent poll'); END;
    CREATE TRIGGER IF NOT EXISTS giveaway_entries_guild_insert_guard
    BEFORE INSERT ON giveaway_entries
    WHEN NOT EXISTS (SELECT 1 FROM giveaways WHERE giveaway_id=NEW.giveaway_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'giveaway_entries guild_id must match parent giveaway'); END;
    CREATE TRIGGER IF NOT EXISTS giveaway_entries_guild_update_guard
    BEFORE UPDATE OF giveaway_id, guild_id ON giveaway_entries
    WHEN NOT EXISTS (SELECT 1 FROM giveaways WHERE giveaway_id=NEW.giveaway_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'giveaway_entries guild_id must match parent giveaway'); END;
    CREATE TRIGGER IF NOT EXISTS giveaway_winners_guild_insert_guard
    BEFORE INSERT ON giveaway_winners
    WHEN NOT EXISTS (SELECT 1 FROM giveaways WHERE giveaway_id=NEW.giveaway_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'giveaway_winners guild_id must match parent giveaway'); END;
    CREATE TRIGGER IF NOT EXISTS giveaway_winners_guild_update_guard
    BEFORE UPDATE OF giveaway_id, guild_id ON giveaway_winners
    WHEN NOT EXISTS (SELECT 1 FROM giveaways WHERE giveaway_id=NEW.giveaway_id AND guild_id=NEW.guild_id)
    BEGIN SELECT RAISE(ABORT, 'giveaway_winners guild_id must match parent giveaway'); END;
  `);

  const embedColumns = new Set(db.prepare('PRAGMA table_info(embed_templates)').all().map(column => column.name));
  if (!embedColumns.has('components_json')) db.exec("ALTER TABLE embed_templates ADD COLUMN components_json TEXT NOT NULL DEFAULT '{}'");
  return db;
}
