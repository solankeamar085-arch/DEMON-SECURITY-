import Database from 'better-sqlite3';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChannelType } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { createRulesVerificationService } from '../src/services/rulesVerification.js';
import { validateVerificationSetup, validateVerificationLogChannel } from '../src/services/verificationSafety.js';
import { handleVerificationSetupPanel } from '../src/services/verificationSetupPanel.js';
import verificationCommand from '../src/commands/verification/verification.js';

const guildId = '20000000000000001';
const ownerId = '30000000000000001';
const channelId = '40000000000000001';
const verifiedId = '50000000000000001';
const pendingId = '60000000000000001';
const botId = '70000000000000001';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'demon-verify-safety-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const roles = new Map([
    [verifiedId, { id: verifiedId, guild: { id: guildId }, managed: false, position: 5 }],
    [pendingId, { id: pendingId, guild: { id: guildId }, managed: false, position: 4 }]
  ]);
  const channel = {
    id: channelId, guild: { id: guildId }, type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => true }),
    send: async () => ({ id: '80000000000000001' })
  };
  const bot = {
    id: botId,
    permissions: { has: () => true },
    roles: { highest: { position: 10 } }
  };
  const guild = {
    id: guildId, name: 'Test Server',
    channels: { fetch: async id => id === channelId ? channel : null },
    roles: { fetch: async id => roles.get(id) || null },
    members: { fetchMe: async () => bot }
  };
  const cfg = {
    guild_id: guildId, channel_id: channelId, verified_role_id: verifiedId,
    unverified_role_id: null, enabled: 0
  };
  return { db, directory, roles, guild, channel, cfg, close() { db.close(); rmSync(directory, { recursive: true, force: true }); } };
}

test('verification enable validation accepts a valid channel and manageable roles', async () => {
  const f = fixture();
  try {
    const result = await validateVerificationSetup(f.guild, f.cfg, f.db);
    assert.equal(result.ok, true);
    assert.equal(result.channel.id, channelId);
    assert.equal(result.verified.id, verifiedId);
  } finally { f.close(); }
});

test('verification enable validation rejects missing channel or role', async () => {
  const f = fixture();
  try {
    const missingChannel = await validateVerificationSetup(f.guild, { ...f.cfg, channel_id: '80000000000000001' }, f.db);
    assert.equal(missingChannel.ok, false);
    assert.match(missingChannel.reason, /channel is missing/);
    const missingRole = await validateVerificationSetup(f.guild, { ...f.cfg, verified_role_id: '90000000000000001' }, f.db);
    assert.equal(missingRole.ok, false);
    assert.match(missingRole.reason, /verified role is missing/);
  } finally { f.close(); }
});

test('verification enable validation rejects protected verified and unverified roles', async () => {
  const f = fixture();
  try {
    const service = createRoleService(f.db);
    service.protectRole(guildId, verifiedId, 'Owner protected', ownerId);
    const verified = await validateVerificationSetup(f.guild, f.cfg, f.db);
    assert.equal(verified.ok, false);
    assert.match(verified.reason, /verified role is missing, protected/);

    service.unprotectRole(guildId, verifiedId, ownerId);
    service.protectRole(guildId, pendingId, 'Owner protected', ownerId);
    const pending = await validateVerificationSetup(f.guild, { ...f.cfg, unverified_role_id: pendingId }, f.db);
    assert.equal(pending.ok, false);
    assert.match(pending.reason, /unverified role is missing, protected/);
  } finally { f.close(); }
});

test('slash verification enable does not enable an invalid saved configuration', async () => {
  const f = fixture();
  try {
    const service = createRulesVerificationService(f.db);
    service.saveVerification({
      guildId, channelId: '80000000000000001', verifiedRoleId: verifiedId,
      message: 'Verify', actorId: ownerId
    });
    service.setVerificationPanelMessage(guildId, 'active-verification-message');
    service.setVerificationEnabled(guildId, false, ownerId);
    let response;
    const interaction = {
      inGuild: () => true, guild: f.guild, guildId,
      memberPermissions: { has: () => true },
      options: { getSubcommand: () => 'enable' },
      reply: async value => { response = value; }
    };
    await verificationCommand.execute(interaction, { database: f.db });
    assert.match(response.content, /channel is missing/);
    assert.equal(service.getVerification(guildId).enabled, 0);
  } finally { f.close(); }
});

test('clearing the verification banner preserves a disabled verification state', async () => {
  const f = fixture();
  try {
    const service = createRulesVerificationService(f.db);
    service.saveVerification({
      guildId, channelId, verifiedRoleId: verifiedId,
      message: 'Verify', bannerUrl: 'https://example.com/banner.png', actorId: ownerId
    });
    service.setVerificationEnabled(guildId, false, ownerId);
    let updated;
    const interaction = {
      customId: 'demon:verifysetup:clear-banner:' + channelId + ':' + verifiedId,
      guildId, guild: f.guild, user: { id: ownerId },
      inGuild: () => true, isButton: () => true,
      isChannelSelectMenu: () => false, isRoleSelectMenu: () => false, isModalSubmit: () => false,
      memberPermissions: { has: () => true },
      update: async value => { updated = value; },
      reply: async value => { throw new Error(value.content); }
    };
    await handleVerificationSetupPanel(interaction, { database: f.db });
    const saved = service.getVerification(guildId);
    assert.equal(saved.enabled, 0);
    assert.equal(saved.banner_url, null);
    assert.ok(updated);
  } finally { f.close(); }
});

test('verification log channel validation checks guild, channel type and bot send permissions', async () => {
  const f = fixture();
  try {
    const valid = await validateVerificationLogChannel(f.guild, channelId);
    assert.equal(valid.ok, true);
    assert.equal(valid.channel.id, channelId);

    f.channel.permissionsFor = () => ({ has: () => false });
    const denied = await validateVerificationLogChannel(f.guild, channelId);
    assert.equal(denied.ok, false);
    assert.match(denied.reason, /View Channel and Send Messages/);

    f.channel.permissionsFor = () => ({ has: () => true });
    f.guild.channels.fetch = async () => ({ ...f.channel, guild: { id: '90000000000000001' } });
    const foreign = await validateVerificationLogChannel(f.guild, channelId);
    assert.equal(foreign.ok, false);
    assert.match(foreign.reason, /from this server/);
  } finally { f.close(); }
});


test('verification setup publish refuses invalid configuration without enabling or saving it', async () => {
  const f = fixture();
  try {
    let response;
    const interaction = {
      customId: 'demon:verifysetup:publish:80000000000000001:' + verifiedId,
      inGuild: () => true,
      isButton: () => true,
      isChannelSelectMenu: () => false,
      isRoleSelectMenu: () => false,
      isModalSubmit: () => false,
      guildId,
      guild: f.guild,
      user: { id: ownerId },
      memberPermissions: { has: () => true },
      reply: async value => { response = value; }
    };
    await handleVerificationSetupPanel(interaction, { database: f.db });
    assert.match(response.content, /channel is missing/i);
    assert.equal(createRulesVerificationService(f.db).getVerification(guildId), null);
  } finally { f.close(); }
});

test('database migration disables legacy verification until a current panel is published', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-verify-legacy-migration-'));
  const file = join(directory, 'legacy.sqlite');
  const legacy = new Database(file);
  try {
    legacy.exec(`
      CREATE TABLE verification_settings (
        guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, verified_role_id TEXT NOT NULL,
        unverified_role_id TEXT, log_channel_id TEXT, message TEXT NOT NULL,
        banner_url TEXT, enabled INTEGER NOT NULL DEFAULT 1, updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO verification_settings (guild_id,channel_id,verified_role_id,message,enabled,updated_by)
      VALUES ('20000000000000001','40000000000000001','50000000000000001','Verify',1,'owner');
    `);
  } finally {
    legacy.close();
  }
  const upgraded = createDatabase(file);
  try {
    const row = upgraded.prepare('SELECT enabled,panel_message_id FROM verification_settings WHERE guild_id=?').get(guildId);
    assert.equal(row.enabled, 0);
    assert.equal(row.panel_message_id, null);
  } finally {
    upgraded.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
