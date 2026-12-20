import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { collectConfigurationFindings } from '../src/services/configurationAudit.js';

test('configuration audit detects stale feature channel and role references without mutating settings', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-config-audit-'));
  const db = createDatabase(join(directory, 'audit.sqlite'));
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const channelId = '60000000000000001';
  const roleId = '70000000000000001';
  try {
    db.prepare('INSERT INTO log_channels (guild_id,log_type,channel_id,updated_by) VALUES (?,?,?,?)')
      .run(guildId, 'security', channelId, actorId);
    db.prepare('INSERT INTO member_messages (guild_id,message_type,channel_id,template,updated_by) VALUES (?,?,?,?,?)')
      .run(guildId, 'welcome', channelId, 'Welcome {user}', actorId);
    db.prepare('INSERT INTO auto_roles (guild_id,role_id,enabled,updated_by) VALUES (?,?,1,?)')
      .run(guildId, roleId, actorId);

    const guild = {
      id: guildId,
      channels: { cache: new Map() },
      roles: { cache: new Map() }
    };
    const botMember = {
      permissions: { has: () => true },
      roles: { highest: { position: 100 } }
    };
    const before = db.prepare('SELECT COUNT(*) AS count FROM log_channels WHERE guild_id=?').get(guildId).count;
    const report = collectConfigurationFindings({ db, guild, botMember });
    const codes = report.findings.map(item => item.code);

    assert.ok(codes.includes('missing_channel'));
    assert.ok(codes.includes('missing_role'));
    assert.ok(codes.includes('log_unconfigured'));
    assert.equal(report.enabledModules, 0);
    assert.equal(report.moduleCount, 10);
    assert.equal(report.backups, 0);
    const after = db.prepare('SELECT COUNT(*) AS count FROM log_channels WHERE guild_id=?').get(guildId).count;
    assert.equal(after, before, 'scan must never mutate saved configuration');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('configuration audit reports bot permission gaps and role hierarchy issues', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-config-audit-perms-'));
  const db = createDatabase(join(directory, 'audit.sqlite'));
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const roleId = '70000000000000001';
  try {
    db.prepare('INSERT INTO auto_roles (guild_id,role_id,enabled,updated_by) VALUES (?,?,1,?)')
      .run(guildId, roleId, actorId);
    const guild = {
      id: guildId,
      channels: { cache: new Map() },
      roles: { cache: new Map([[roleId, { id: roleId, position: 120 }]]) }
    };
    const botMember = {
      permissions: { has: flag => flag !== 32n },
      roles: { highest: { position: 100 } }
    };
    const report = collectConfigurationFindings({ db, guild, botMember });
    assert.ok(report.findings.some(item => item.code === 'autorole_hierarchy'));
    assert.ok(report.findings.some(item => item.code === 'bot_permission_missing'));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
