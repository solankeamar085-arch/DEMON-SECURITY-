import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';

test('database creates isolated guild settings and audit tables', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-test-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  assert.ok(tables.includes('guild_settings'));
  assert.ok(tables.includes('audit_events'));
  assert.ok(tables.includes('guild_module_settings'));
  assert.ok(tables.includes('staff_grants'));
  assert.ok(tables.includes('whitelist_entries'));
  assert.ok(tables.includes('moderation_cases'));
  assert.ok(tables.includes('security_incidents'));
  assert.ok(tables.includes('role_panels'));
  assert.ok(tables.includes('role_panel_roles'));
  assert.ok(tables.includes('auto_roles'));
  assert.ok(tables.includes('log_channels'));
  assert.ok(tables.includes('reaction_roles'));
  assert.ok(tables.includes('member_messages'));
  const giveawayColumns = db.prepare('PRAGMA table_info(giveaways)').all().map(row => row.name);
  assert.ok(giveawayColumns.includes('result_message_updated'));
  assert.ok(giveawayColumns.includes('result_announcement_sent'));
  db.close();
  rmSync(directory, { recursive: true, force: true });
});


test('guild-scoped child records cannot be attached to another guild parent', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-guild-guards-'));
  const path = join(directory, 'test.sqlite');
  const db = createDatabase(path);
  try {
    const guildA = '20000000000000001', guildB = '50000000000000001';
    db.prepare("INSERT INTO role_panels (panel_id,guild_id,title,description,created_by) VALUES ('panel-a',?,?,?,?)").run(guildA,'Roles','Pick','30000000000000001');
    db.prepare("INSERT INTO community_polls (guild_id,channel_id,creator_id,question,options_json) VALUES (?,?,?,?,?)").run(guildA,'60000000000000001','30000000000000001','Poll','[\"A\",\"B\"]');
    db.prepare("INSERT INTO giveaways (guild_id,channel_id,host_id,prize,winner_count,ends_at) VALUES (?,?,?,?,?,?)").run(guildA,'60000000000000001','30000000000000001','Prize',1,'2099-01-01T00:00:00.000Z');
    assert.throws(() => db.prepare("INSERT INTO role_panel_roles (panel_id,guild_id,role_id,label) VALUES ('panel-a',?,?,?)").run(guildB,'40000000000000001','Wrong guild'), /guild_id must match/);
    assert.throws(() => db.prepare("INSERT INTO poll_votes (poll_id,guild_id,user_id,option_index) VALUES (1,?,?,0)").run(guildB,'30000000000000002'), /guild_id must match/);
    assert.throws(() => db.prepare("INSERT INTO giveaway_entries (giveaway_id,guild_id,user_id) VALUES (1,?,?)").run(guildB,'30000000000000002'), /guild_id must match/);
    assert.throws(() => db.prepare("INSERT INTO giveaway_winners (giveaway_id,guild_id,user_id) VALUES (1,?,?)").run(guildB,'30000000000000003'), /guild_id must match/);
    db.prepare("INSERT INTO role_panel_roles (panel_id,guild_id,role_id,label) VALUES ('panel-a',?,?,?)").run(guildA,'40000000000000001','Valid');
    db.prepare("INSERT INTO poll_votes (poll_id,guild_id,user_id,option_index) VALUES (1,?, ?,0)").run(guildA,'30000000000000002');
    db.prepare("INSERT INTO giveaway_entries (giveaway_id,guild_id,user_id) VALUES (1,?,?)").run(guildA,'30000000000000002');
    db.prepare("INSERT INTO giveaway_winners (giveaway_id,guild_id,user_id) VALUES (1,?,?)").run(guildA,'30000000000000003');
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('guild isolation guards are installed idempotently on database reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-guild-migrate-'));
  const path = join(directory, 'test.sqlite');
  let db = createDatabase(path); db.close();
  db = createDatabase(path);
  try {
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE '%guild_%_guard'").all().map(row => row.name);
    for (const name of ['role_panel_roles_guild_insert_guard','poll_votes_guild_insert_guard','giveaway_entries_guild_insert_guard','giveaway_winners_guild_insert_guard','ticket_members_guild_insert_guard']) assert.ok(triggers.includes(name), name);
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});
