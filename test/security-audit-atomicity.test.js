import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

const guildId = '20000000000000001';
const actorId = '50000000000000001';
const userId = '50000000000000002';
const channelId = '70000000000000001';

function setup(eventType) {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-audit-atomic-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  db.exec(`CREATE TRIGGER fail_selected_security_audit BEFORE INSERT ON audit_events
    WHEN NEW.event_type = '${eventType}'
    BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END;`);
  return { db, service: createSecurityService(db), close() {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }};
}

test('Anti-Nuke configuration rolls back when its audit event cannot be written', () => {
  const x = setup('security.nuke_config_changed');
  try {
    assert.throws(() => x.service.setNukeConfig(guildId, { threshold: 7, windowSeconds: 20 }, actorId), /simulated audit failure/);
    assert.equal(x.service.getNukeConfig(guildId).threshold, 5);
    assert.equal(x.db.prepare('SELECT 1 FROM guild_module_settings WHERE guild_id=? AND module_key=?').get(guildId, 'anti_nuke'), undefined);
  } finally { x.close(); }
});

test('Anti-Raid configuration rolls back when its audit event cannot be written', () => {
  const x = setup('security.raid_config_changed');
  try {
    assert.throws(() => x.service.setRaidConfig(guildId, { threshold: 12, windowSeconds: 20, minAccountAgeHours: 48 }, actorId), /simulated audit failure/);
    assert.equal(x.db.prepare('SELECT 1 FROM guild_module_settings WHERE guild_id=? AND module_key=?').get(guildId, 'anti_raid'), undefined);
  } finally { x.close(); }
});

test('Anti-Alt configuration rolls back when its audit event cannot be written', () => {
  const x = setup('security.alt_config_changed');
  try {
    assert.throws(() => x.service.setAltConfig(guildId, { minAccountAgeHours: 48 }, actorId), /simulated audit failure/);
    assert.equal(x.db.prepare('SELECT 1 FROM guild_module_settings WHERE guild_id=? AND module_key=?').get(guildId, 'anti_alt'), undefined);
  } finally { x.close(); }
});

test('module enabled state rolls back when its audit event cannot be written', () => {
  const x = setup('security.module_changed');
  try {
    assert.throws(() => x.service.setModule(guildId, 'anti_link', true, actorId), /simulated audit failure/);
    assert.equal(x.service.isEnabled(guildId, 'anti_link'), false);
    assert.equal(x.db.prepare('SELECT 1 FROM guild_module_settings WHERE guild_id=? AND module_key=?').get(guildId, 'anti_link'), undefined);
  } finally { x.close(); }
});

test('user or role whitelist addition rolls back when its audit event cannot be written', () => {
  const x = setup('security.whitelist_added');
  try {
    assert.throws(() => x.service.addWhitelist(guildId, userId, 'user', 'anti_link', actorId), /simulated audit failure/);
    assert.equal(x.service.listWhitelist(guildId, { moduleKey: 'anti_link' }).length, 0);
  } finally { x.close(); }
});

test('user or role whitelist removal rolls back when its audit event cannot be written', () => {
  const x = setup('security.whitelist_removed');
  try {
    x.db.exec("DROP TRIGGER fail_selected_security_audit");
    assert.equal(x.service.addWhitelist(guildId, userId, 'user', 'anti_link', actorId), true);
    x.db.exec(`CREATE TRIGGER fail_selected_security_audit BEFORE INSERT ON audit_events
      WHEN NEW.event_type = 'security.whitelist_removed'
      BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END;`);
    assert.throws(() => x.service.removeWhitelist(guildId, userId, 'user', 'anti_link', actorId), /simulated audit failure/);
    assert.equal(x.service.listWhitelist(guildId, { moduleKey: 'anti_link' }).length, 1);
  } finally { x.close(); }
});

test('channel whitelist addition rolls back when its audit event cannot be written', () => {
  const x = setup('security.channel_whitelist_added');
  try {
    assert.throws(() => x.service.addChannelWhitelist(guildId, channelId, 'anti_link', actorId), /simulated audit failure/);
    assert.equal(x.service.listChannelWhitelist(guildId, { moduleKey: 'anti_link' }).length, 0);
  } finally { x.close(); }
});

test('channel whitelist removal rolls back when its audit event cannot be written', () => {
  const x = setup('security.channel_whitelist_removed');
  try {
    x.db.exec('DROP TRIGGER fail_selected_security_audit');
    assert.equal(x.service.addChannelWhitelist(guildId, channelId, 'anti_link', actorId), true);
    x.db.exec(`CREATE TRIGGER fail_selected_security_audit BEFORE INSERT ON audit_events
      WHEN NEW.event_type = 'security.channel_whitelist_removed'
      BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END;`);
    assert.throws(() => x.service.removeChannelWhitelist(guildId, channelId, 'anti_link', actorId), /simulated audit failure/);
    assert.equal(x.service.listChannelWhitelist(guildId, { moduleKey: 'anti_link' }).length, 1);
  } finally { x.close(); }
});

test('closing a security incident rolls back when its audit event cannot be written', () => {
  const x = setup('security.incident_closed');
  try {
    const incidentId = x.service.recordIncident({ guildId, type: 'test_event' });
    assert.throws(() => x.service.closeIncident(guildId, incidentId, actorId), /simulated audit failure/);
    assert.equal(x.service.listIncidents(guildId, { status: 'open' }).length, 1);
  } finally { x.close(); }
});
