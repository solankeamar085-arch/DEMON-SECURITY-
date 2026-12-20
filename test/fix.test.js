import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import fixCommand, { scanStaleConfig, staleConfigCounts, cleanupStaleConfig, handleFixInteraction } from '../src/commands/security/fix.js';

const guildId = '20000000000000001';
const ownerId = '30000000000000001';
const actorId = '40000000000000001';
const staleChannel = '50000000000000001';
const validChannel = '60000000000000001';
const staleRole = '70000000000000001';
const validRole = '80000000000000001';
const staleUser = '90000000000000001';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'demon-fix-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guild = {
    id: guildId,
    ownerId,
    channels: { cache: new Map([[validChannel, { id: validChannel }]]), fetch: async () => null },
    roles: { cache: new Map([[validRole, { id: validRole }]]), fetch: async () => null }
  };
  return { directory, db, guild, close() { db.close(); rmSync(directory, { recursive: true, force: true }); } };
}

function seed(db) {
  db.prepare('INSERT INTO log_channels(guild_id,log_type,channel_id,updated_by) VALUES(?,?,?,?)')
    .run(guildId, 'messages', staleChannel, ownerId);
  db.prepare('INSERT INTO log_channels(guild_id,log_type,channel_id,updated_by) VALUES(?,?,?,?)')
    .run(guildId, 'members', validChannel, ownerId);

  db.prepare('INSERT INTO security_channel_whitelist(guild_id,channel_id,module_key,added_by) VALUES(?,?,?,?)')
    .run(guildId, staleChannel, 'anti_link', ownerId);
  db.prepare('INSERT INTO security_channel_whitelist(guild_id,channel_id,module_key,added_by) VALUES(?,?,?,?)')
    .run(guildId, validChannel, 'anti_spam', ownerId);

  db.prepare('INSERT INTO whitelist_entries(guild_id,subject_id,subject_type,module_key,added_by) VALUES(?,?,?,?,?)')
    .run(guildId, staleRole, 'role', 'anti_nuke', ownerId);
  db.prepare('INSERT INTO whitelist_entries(guild_id,subject_id,subject_type,module_key,added_by) VALUES(?,?,?,?,?)')
    .run(guildId, validRole, 'role', 'anti_nuke', ownerId);
  db.prepare('INSERT INTO whitelist_entries(guild_id,subject_id,subject_type,module_key,added_by) VALUES(?,?,?,?,?)')
    .run(guildId, staleUser, 'user', 'anti_nuke', ownerId);

  db.prepare('INSERT INTO automod_exemptions(guild_id,subject_type,subject_id,created_by) VALUES(?,?,?,?)')
    .run(guildId, 'channel', staleChannel, ownerId);
  db.prepare('INSERT INTO automod_exemptions(guild_id,subject_type,subject_id,created_by) VALUES(?,?,?,?)')
    .run(guildId, 'role', staleRole, ownerId);
  db.prepare('INSERT INTO automod_exemptions(guild_id,subject_type,subject_id,created_by) VALUES(?,?,?,?)')
    .run(guildId, 'channel', validChannel, ownerId);
}

test('Fix Center previews stale references without mutating configuration', async () => {
  const f = fixture();
  try {
    seed(f.db);
    const stale = await scanStaleConfig(f.guild, f.db);
    assert.deepEqual(staleConfigCounts(stale), { logs: 1, securityChannels: 1, securityRoles: 1, autoMod: 2 });
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM whitelist_entries WHERE guild_id=?').get(guildId).count, 3);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM automod_exemptions WHERE guild_id=?').get(guildId).count, 3);
  } finally { f.close(); }
});

test('confirmed cleanup removes stale channel and role references but preserves user whitelist entries', async () => {
  const f = fixture();
  try {
    seed(f.db);
    const stale = await scanStaleConfig(f.guild, f.db);
    const removed = cleanupStaleConfig(f.db, guildId, ownerId, stale);
    assert.equal(removed, 5);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM log_channels WHERE guild_id=?').get(guildId).count, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM security_channel_whitelist WHERE guild_id=?').get(guildId).count, 1);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM whitelist_entries WHERE guild_id=? AND subject_type='role'").get(guildId).count, 1);
    assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM whitelist_entries WHERE guild_id=? AND subject_type='user' AND subject_id=?").get(guildId, staleUser).count, 1);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM automod_exemptions WHERE guild_id=?').get(guildId).count, 1);
    const audit = f.db.prepare("SELECT actor_id,event_type,details_json FROM audit_events WHERE guild_id=? AND event_type='maintenance.stale_config_cleanup'").get(guildId);
    assert.equal(audit.actor_id, ownerId);
    assert.deepEqual(JSON.parse(audit.details_json), {
      removed: 5, counts: { logs: 1, securityChannels: 1, securityRoles: 1, autoMod: 2 }
    });
  } finally { f.close(); }
});

test('Fix Center preview is owner-only and presents a confirmation without changing rows', async () => {
  const f = fixture();
  try {
    seed(f.db);
    let payload;
    const interaction = {
      inGuild: () => true,
      guild: f.guild,
      guildId,
      user: { id: ownerId },
      reply: async value => { payload = value; }
    };
    await fixCommand.execute(interaction, { database: f.db });
    assert.equal(payload.ephemeral, true);
    assert.match(payload.embeds[0].data.description, /Nothing is changed until you confirm/);
    assert.equal(payload.components[0].components[0].data.custom_id, 'demon:fix:stale-config:' + guildId + ':' + ownerId);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM automod_exemptions WHERE guild_id=?').get(guildId).count, 3);

    let denied;
    await fixCommand.execute({ ...interaction, user: { id: actorId }, reply: async value => { denied = value; } }, { database: f.db });
    assert.match(denied.content, /Only the server owner/);
  } finally { f.close(); }
});

test('Fix Center confirmation rechecks live references and rejects a non-owner', async () => {
  const f = fixture();
  try {
    seed(f.db);
    let response;
    const makeInteraction = (userId, customId = 'demon:fix:stale-config:' + guildId + ':' + ownerId) => ({
      customId, guildId, guild: f.guild, user: { id: userId },
      inGuild: () => true, isButton: () => true,
      reply: async value => { response = value; },
      deferUpdate: async () => {},
      editReply: async value => { response = value; }
    });
    await handleFixInteraction(makeInteraction(actorId), { database: f.db });
    assert.match(response.content, /Only the server owner/);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM automod_exemptions WHERE guild_id=?').get(guildId).count, 3);

    await handleFixInteraction(makeInteraction(ownerId), { database: f.db });
    assert.match(response.content, /Safe repair complete/);
    assert.match(response.content, /user whitelist entries were preserved/);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM automod_exemptions WHERE guild_id=?').get(guildId).count, 1);
  } finally { f.close(); }
});

test('Fix Center aborts safely when Discord resources cannot be fetched', async () => {
  const f = fixture();
  try {
    seed(f.db);
    f.guild.channels.fetch = async () => { throw new Error('Discord API unavailable'); };
    await assert.rejects(() => scanStaleConfig(f.guild, f.db), /Discord API unavailable/);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM log_channels WHERE guild_id=?').get(guildId).count, 2);
  } finally { f.close(); }
});
