import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Events, AuditLogEvent, PermissionsBitField } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { createRoleService } from '../src/services/roles.js';
import scanCommand from '../src/commands/security/scan.js';
import { registerSecurityListeners, pushWindow, pushAuditWindow, cooldownElapsed, extractWebUrls, isAllowedWebUrl, isSuspiciousPhishingUrl, setBounded, MAX_SECURITY_WINDOW_KEYS } from '../src/services/securityListeners.js';
import { createSecuritySetupCommand, buildSecuritySetupPanel, handleSecuritySetupPanel } from '../src/services/securitySetupPanel.js';

test('bounded security maps evict the least recently active key', () => {
  const map = new Map();
  for (let index = 0; index < MAX_SECURITY_WINDOW_KEYS; index += 1) {
    setBounded(map, 'key-' + index, index);
  }
  setBounded(map, 'key-0', 'refreshed');
  setBounded(map, 'overflow-key', true);
  assert.equal(map.size, MAX_SECURITY_WINDOW_KEYS);
  assert.equal(map.has('key-0'), true);
  assert.equal(map.has('key-1'), false);
  assert.equal(map.has('overflow-key'), true);
});

test('web URL validation accepts only valid HTTP and HTTPS URLs', () => {
  assert.equal(isAllowedWebUrl('https://example.com/path'), true);
  assert.equal(isAllowedWebUrl('https://steamcommunity.com/login'), true);
  assert.equal(isAllowedWebUrl('http://example.com'), true);
  assert.equal(isAllowedWebUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedWebUrl('ftp://example.com/file'), false);
  assert.equal(isAllowedWebUrl('https:///missing-host'), false);
  assert.equal(isAllowedWebUrl('https://example.com/a b'), false);
});

test('web URL extraction includes www links and trims trailing punctuation', () => {
  assert.deepEqual(extractWebUrls('Visit https://example.com/path, then www.example.org!'), [
    'https://example.com/path',
    'https://www.example.org'
  ]);
  assert.deepEqual(extractWebUrls('No links here'), []);
});

test('anti-link listener records valid www URLs but ignores malformed URL authorities', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-anti-link-url-integration-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_link', true, actorId);
    registerSecurityListeners(client);
    client.emit(Events.MessageCreate, {
      guild: { id: guildId },
      guildId,
      author: { id: actorId, bot: false },
      member: null,
      channelId: '60000000000000001',
      id: '70000000000000001',
      content: 'Visit www.example.org and https:///missing-host',
      mentions: { users: new Map(), roles: new Map() }
    });
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'link_posted');
    assert.equal(incidents.length, 1);
    assert.equal(JSON.parse(incidents[0].details_json).urlCount, 1);
    assert.equal(incidents[0].actor_id, actorId);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('phishing URL detector evaluates hostnames and avoids matching URL paths', () => {
  assert.equal(isSuspiciousPhishingUrl('https://discord-gift.com/claim'), true);
  assert.equal(isSuspiciousPhishingUrl('https://sub.discord.gift/claim'), true);
  assert.equal(isSuspiciousPhishingUrl('https://nitro-claim.example/claim'), true);
  assert.equal(isSuspiciousPhishingUrl('https://steamcommunity.com/login'), false);
  assert.equal(isSuspiciousPhishingUrl('https://free-nitro.example/redeem'), true);
  assert.equal(isSuspiciousPhishingUrl('https://example.com/discord-gift/claim'), false);
  assert.equal(isSuspiciousPhishingUrl('https://example.com/?next=nitro-claim'), false);
  assert.equal(isSuspiciousPhishingUrl('https://discord-gift.com.evil.example/login'), false);
  assert.equal(isSuspiciousPhishingUrl('https://nitro-claim.example.evil.example/login'), false);
  assert.equal(isSuspiciousPhishingUrl('https://free-nitro.example.evil.example/login'), false);
  assert.equal(isSuspiciousPhishingUrl('not a valid URL'), false);
});

test('security modules and incidents are isolated per guild', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actor = '50000000000000001';
    assert.equal(service.isEnabled(guildA, 'anti_nuke'), false);
    service.setModule(guildA, 'anti_nuke', true, actor);
    assert.equal(service.isEnabled(guildA, 'anti_nuke'), true);
    assert.equal(service.isEnabled(guildB, 'anti_nuke'), false);
    service.recordIncident({ guildId: guildA, type: 'test_detection', severity: 'high', actorId: actor, details: { count: 3 } });
    assert.equal(service.getOverview(guildA).incidents.length, 1);
    assert.equal(service.getOverview(guildB).incidents.length, 0);
    const incidentId = service.getOverview(guildA).incidents[0].id;
    assert.equal(service.listIncidents(guildA, { status: 'open' }).length, 1);
    assert.equal(service.closeIncident(guildA, incidentId, actor), true);
    assert.equal(service.closeIncident(guildA, incidentId, actor), false);
    assert.equal(service.listIncidents(guildA, { status: 'open' }).length, 0);
    assert.equal(service.listIncidents(guildA, { status: 'closed' }).length, 1);
    assert.throws(() => service.setModule(guildA, 'not_a_module', true, actor), /Unknown security module/);
    assert.throws(() => service.recordIncident({ guildId: guildA, type: 'bad', severity: 'urgent' }), /Invalid incident severity/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid defaults, configuration validation and settings are guild-scoped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actor = '50000000000000001';
    assert.deepEqual(service.getRaidConfig(guildA), { threshold: 8, windowSeconds: 10, minAccountAgeHours: 168 });
    const saved = service.setRaidConfig(guildA, { threshold: 12, windowSeconds: 30, minAccountAgeHours: 72 }, actor);
    assert.deepEqual(saved, { threshold: 12, windowSeconds: 30, minAccountAgeHours: 72 });
    assert.deepEqual(service.getRaidConfig(guildA), saved);
    assert.deepEqual(service.getRaidConfig(guildB), { threshold: 8, windowSeconds: 10, minAccountAgeHours: 168 });
    service.setModule(guildA, 'anti_raid', true, actor);
    assert.equal(service.isEnabled(guildA, 'anti_raid'), true);
    assert.deepEqual(service.getRaidConfig(guildA), saved);
    assert.throws(() => service.setRaidConfig(guildA, { threshold: 2, windowSeconds: 30, minAccountAgeHours: 72 }, actor), /threshold/);
    assert.throws(() => service.setRaidConfig(guildA, { threshold: 10, windowSeconds: 121, minAccountAgeHours: 72 }, actor), /window/);
    assert.throws(() => service.setRaidConfig(guildA, { threshold: 10, windowSeconds: 30, minAccountAgeHours: 721 }, actor), /account age/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt account-age settings are independent from Anti-Raid and persist per guild', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-alt-config-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actor = '50000000000000001';
    assert.deepEqual(service.getAltConfig(guildA), { minAccountAgeHours: 168 });
    service.setRaidConfig(guildA, { threshold: 12, windowSeconds: 30, minAccountAgeHours: 96 }, actor);
    service.setAltConfig(guildA, { minAccountAgeHours: 24 }, actor);
    assert.deepEqual(service.getRaidConfig(guildA), { threshold: 12, windowSeconds: 30, minAccountAgeHours: 96 });
    assert.deepEqual(service.getAltConfig(guildA), { minAccountAgeHours: 24 });
    service.setModule(guildA, 'anti_alt', true, actor);
    service.setAltConfig(guildA, { minAccountAgeHours: 36 }, actor);
    assert.equal(service.isEnabled(guildA, 'anti_alt'), true, 'saving settings must not disable an enabled module');
    assert.deepEqual(service.getAltConfig(guildA), { minAccountAgeHours: 36 });
    const audit = db.prepare("SELECT actor_id,event_type,details_json FROM audit_events WHERE guild_id=? AND event_type='security.alt_config_changed' ORDER BY id DESC LIMIT 1").get(guildA);
    assert.equal(audit.actor_id, actor);
    assert.deepEqual(JSON.parse(audit.details_json), { minAccountAgeHours: 36 });
    assert.deepEqual(service.getAltConfig(guildB), { minAccountAgeHours: 168 });
    assert.throws(() => service.setAltConfig(guildA, { minAccountAgeHours: 721 }, actor), /account age/);
    service.setModule(guildA, 'anti_alt', true, actor);
    assert.equal(service.isEnabled(guildA, 'anti_alt'), true);
    assert.deepEqual(service.getAltConfig(guildA), { minAccountAgeHours: 36 });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('independent Anti-Alt account-age setting survives a database restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-alt-restart-'));
  const databasePath = join(directory, 'test.sqlite');
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  let db = createDatabase(databasePath);
  try {
    const firstService = createSecurityService(db);
    firstService.setRaidConfig(guildId, { threshold: 14, windowSeconds: 45, minAccountAgeHours: 96 }, actorId);
    firstService.setAltConfig(guildId, { minAccountAgeHours: 24 }, actorId);
    firstService.setModule(guildId, 'anti_raid', true, actorId);
    firstService.setModule(guildId, 'anti_alt', true, actorId);
    db.close();
    db = createDatabase(databasePath);
    const restartedService = createSecurityService(db);
    assert.deepEqual(restartedService.getRaidConfig(guildId), {
      threshold: 14, windowSeconds: 45, minAccountAgeHours: 96
    });
    assert.deepEqual(restartedService.getAltConfig(guildId), { minAccountAgeHours: 24 });
    assert.equal(restartedService.isEnabled(guildId, 'anti_raid'), true);
    assert.equal(restartedService.isEnabled(guildId, 'anti_alt'), true);
  } finally {
    if (db.open) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt reads the legacy shared account-age setting before its independent setting is saved', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-alt-legacy-config-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 9, windowSeconds: 20, minAccountAgeHours: 48 }, actorId);
    service.setModule(guildId, 'anti_alt', true, actorId);
    assert.deepEqual(service.getAltConfig(guildId), { minAccountAgeHours: 48 });
    service.setAltConfig(guildId, { minAccountAgeHours: 12 }, actorId);
    assert.deepEqual(service.getAltConfig(guildId), { minAccountAgeHours: 12 });
    assert.equal(service.getRaidConfig(guildId).minAccountAgeHours, 48);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid configuration survives a database connection restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-restart-'));
  const databasePath = join(directory, 'test.sqlite');
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  let db = createDatabase(databasePath);
  try {
    const firstService = createSecurityService(db);
    firstService.setRaidConfig(guildId, { threshold: 14, windowSeconds: 45, minAccountAgeHours: 96 }, actorId);
    firstService.setModule(guildId, 'anti_raid', true, actorId);
    db.close();
    db = createDatabase(databasePath);
    const restartedService = createSecurityService(db);
    assert.deepEqual(restartedService.getRaidConfig(guildId), {
      threshold: 14, windowSeconds: 45, minAccountAgeHours: 96
    });
    assert.equal(restartedService.isEnabled(guildId, 'anti_raid'), true);
  } finally {
    if (db.open) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid listener records one configurable join-burst incident without member actions', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actor = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 72 }, actor);
    service.setModule(guildId, 'anti_raid', true, actor);
    registerSecurityListeners(client);
    for (let index = 0; index < 3; index += 1) {
      const memberId = `6000000000000000${index + 1}`;
      client.emit(Events.GuildMemberAdd, {
        id: memberId,
        guild: { id: guildId },
        user: { id: memberId, bot: false, createdTimestamp: Date.now() - 60_000 }
      });
    }
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 });
    const raid = incidents.find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid);
    assert.equal(raid.severity, 'high');
    const details = JSON.parse(raid.details_json);
    assert.equal(details.joinsInWindow, 3);
    assert.equal(details.threshold, 3);
    assert.equal(details.recentNewAccounts, 3);
    assert.equal(details.detectionOnly, true);
    assert.equal(incidents.filter(row => row.incident_type === 'rapid_join_pattern').length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-webhook records create and delete events with actor and target metadata', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-anti-webhook-events-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const webhookId = '60000000000000001';
    service.setModule(guildId, 'anti_webhook', true, actorId);
    registerSecurityListeners(client);
    const guild = {
      id: guildId,
      members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) }
    };
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookCreate, executorId: actorId, targetId: webhookId
    }, guild);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookUpdate, executorId: actorId, targetId: webhookId
    }, guild);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookDelete, executorId: actorId, targetId: webhookId
    }, guild);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => ['webhook_created', 'webhook_updated', 'webhook_deleted'].includes(row.incident_type));
    assert.equal(incidents.length, 3);
    assert.deepEqual(incidents.map(row => row.incident_type).sort(), ['webhook_created', 'webhook_deleted', 'webhook_updated']);
    assert.ok(incidents.every(row => row.actor_id === actorId));
    assert.ok(incidents.every(row => JSON.parse(row.details_json).targetId === webhookId));
    assert.ok(incidents.every(row => row.severity === 'medium'));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-webhook user whitelist suppresses webhook alerts without relying on anti-nuke whitelist', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-anti-webhook-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const trustedId = '50000000000000001';
    const untrustedId = '50000000000000002';
    service.setModule(guildId, 'anti_webhook', true, trustedId);
    service.addWhitelist(guildId, trustedId, 'user', 'anti_webhook', trustedId);
    registerSecurityListeners(client);
    const guild = {
      id: guildId,
      members: { cache: new Map([
        [trustedId, { id: trustedId, roles: { cache: new Map() } }],
        [untrustedId, { id: untrustedId, roles: { cache: new Map() } }]
      ]) }
    };
    for (const executorId of [trustedId, untrustedId]) {
      client.emit(Events.GuildAuditLogEntryCreate, {
        action: AuditLogEvent.WebhookCreate, executorId, targetId: '60000000000000001'
      }, guild);
    }
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'webhook_created');
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].actor_id, untrustedId);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-webhook suppresses duplicate alerts for the same actor, action and target', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-anti-webhook-cooldown-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_webhook', true, actorId);
    registerSecurityListeners(client);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    for (let i = 0; i < 3; i++) {
      client.emit(Events.GuildAuditLogEntryCreate, {
        action: AuditLogEvent.WebhookUpdate, executorId: actorId, targetId: '60000000000000001'
      }, guild);
    }
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookUpdate, executorId: actorId, targetId: '60000000000000002'
    }, guild);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'webhook_updated');
    assert.equal(incidents.length, 2);
    assert.ok(incidents.every(row => JSON.parse(row.details_json).cooldownSeconds === 10));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-webhook disabled module records no webhook incidents', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-anti-webhook-disabled-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    registerSecurityListeners(client);
    const guild = {
      id: guildId,
      members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) }
    };
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookCreate, executorId: actorId, targetId: '60000000000000001'
    }, guild);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type.startsWith('webhook_')).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke settings are validated, persisted and isolated by guild', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-config-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actor = '50000000000000001';
    assert.deepEqual(service.getNukeConfig(guildA), { threshold: 5, windowSeconds: 10 });
    const config = service.setNukeConfig(guildA, { threshold: 3, windowSeconds: 20 }, actor);
    assert.deepEqual(config, { threshold: 3, windowSeconds: 20 });
    assert.deepEqual(service.getNukeConfig(guildA), config);
    assert.deepEqual(service.getNukeConfig(guildB), { threshold: 5, windowSeconds: 10 });
    service.setModule(guildA, 'anti_nuke', true, actor);
    assert.equal(service.isEnabled(guildA, 'anti_nuke'), true);
    assert.deepEqual(service.getNukeConfig(guildA), config);
    assert.throws(() => service.setNukeConfig(guildA, { threshold: 1, windowSeconds: 20 }, actor), /threshold/);
    assert.throws(() => service.setNukeConfig(guildA, { threshold: 3, windowSeconds: 61 }, actor), /window/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke records suspicious actor activity after configured audit threshold', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 3, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const actions = [AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete, AuditLogEvent.MemberBanAdd];
    for (const action of actions) {
      client.emit(Events.GuildAuditLogEntryCreate, {
        action,
        executorId: actorId,
        targetId: '60000000000000001'
      }, { id: guildId });
    }
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 });
    const incident = incidents.find(row => row.incident_type === 'suspicious_admin_activity');
    assert.ok(incident);
    assert.equal(incident.severity, 'high');
    const details = JSON.parse(incident.details_json);
    assert.equal(details.actionsInWindow, 3);
    assert.equal(details.threshold, 3);
    assert.deepEqual(details.actionTypes, ['channel_delete', 'role_delete', 'member_ban']);
    assert.equal(details.latestTargetId, '60000000000000001');
    assert.equal(details.detectionOnly, true);
    assert.equal(incidents.filter(row => row.incident_type === 'suspicious_admin_activity').length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke audit window uses an inclusive boundary and isolates actors', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-window-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 2_000_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorA = '50000000000000001';
    const actorB = '50000000000000002';
    service.setNukeConfig(guildId, { threshold: 3, windowSeconds: 10 }, actorA);
    service.setModule(guildId, 'anti_nuke', true, actorA);
    const guild = { id: guildId, members: { cache: new Map([
      [actorA, { id: actorA, roles: { cache: new Map() } }],
      [actorB, { id: actorB, roles: { cache: new Map() } }]
    ]) } };
    registerSecurityListeners(client);
    let sequence = 0;
    const emit = actorId => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: '90000000000000' + String(sequence).padStart(3, '0'),
        action: AuditLogEvent.ChannelDelete,
        executorId: actorId,
        targetId: '60000000000000001'
      }, guild);
    };

    emit(actorA);
    emit(actorB);
    now += 10_000;
    emit(actorA);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length, 0,
    'the exact window boundary is inclusive but actor B activity is isolated');

    now += 1;
    emit(actorA);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length, 0,
    'an entry older than the configured window is expired');

    now += 1;
    emit(actorA);
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'suspicious_admin_activity');
    assert.ok(incident, 'three active entries for actor A reach the threshold');
    assert.equal(incident.actor_id, actorA);
    assert.equal(JSON.parse(incident.details_json).actionsInWindow, 3);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke ignores duplicate delivery of the same Discord audit log entry ID', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-audit-dedupe-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    registerSecurityListeners(client);
    const repeated = {
      id: '90000000000000001',
      action: AuditLogEvent.ChannelDelete,
      executorId: actorId,
      targetId: '60000000000000001'
    };
    client.emit(Events.GuildAuditLogEntryCreate, repeated, guild);
    client.emit(Events.GuildAuditLogEntryCreate, repeated, guild);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length, 0,
      'a duplicate delivery must not count as a second destructive action');
    client.emit(Events.GuildAuditLogEntryCreate, {
      id: '90000000000000002',
      action: AuditLogEvent.RoleDelete,
      executorId: actorId,
      targetId: '70000000000000001'
    }, guild);
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'suspicious_admin_activity');
    assert.ok(incident, 'two distinct audit entries should reach the configured threshold');
    assert.equal(JSON.parse(incident.details_json).actionsInWindow, 2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security whitelist entries are guild-scoped and module-specific', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actor = '50000000000000001';
    const user = '60000000000000001';
    const role = '70000000000000001';
    assert.equal(service.addWhitelist(guildA, user, 'user', 'anti_nuke', actor), true);
    assert.equal(service.addWhitelist(guildA, user, 'user', 'anti_nuke', actor), false);
    assert.equal(service.isWhitelisted(guildA, user, [], 'anti_nuke'), true);
    assert.equal(service.isWhitelisted(guildA, user, [], 'anti_raid'), false);
    assert.equal(service.isWhitelisted(guildB, user, [], 'anti_nuke'), false);
    assert.equal(service.addWhitelist(guildA, role, 'role', 'anti_spam', actor), true);
    assert.equal(service.isWhitelisted(guildA, '80000000000000001', [role], 'anti_spam'), true);
    assert.equal(service.isWhitelisted(guildA, '80000000000000001', [role], 'anti_link'), false);
    assert.equal(service.addWhitelist(guildA, role, 'role', 'all', actor), true);
    assert.equal(service.isWhitelisted(guildA, '80000000000000001', [role], 'anti_link'), true);
    assert.equal(service.listWhitelist(guildA, { moduleKey: 'anti_spam' }).length, 2);
    assert.equal(service.removeWhitelist(guildA, user, 'user', 'anti_nuke', actor), true);
    assert.equal(service.isWhitelisted(guildA, user, [], 'anti_nuke'), false);
    assert.throws(() => service.addWhitelist(guildA, user, 'member', 'anti_nuke', actor), /user or role/);
    assert.throws(() => service.addWhitelist(guildA, user, 'user', 'unknown', actor), /Unknown security module/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('trusted anti-nuke actor is excluded from suspicious activity incidents', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-whitelist-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    service.addWhitelist(guildId, actorId, 'user', 'anti_nuke', actorId);
    registerSecurityListeners(client);
    for (const action of [AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete, AuditLogEvent.MemberBanAdd]) {
      client.emit(Events.GuildAuditLogEntryCreate, { action, executorId: actorId, targetId: '60000000000000001' }, { id: guildId });
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke records all dangerous permissions added alongside Administrator', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-multi-permission-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    const addedBits = PermissionsBitField.Flags.Administrator | PermissionsBitField.Flags.ManageRoles;
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{ key: 'permissions', old: '0', new: String(addedBits) }]
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.ok(incident);
    assert.equal(incident.severity, 'critical');
    assert.deepEqual(JSON.parse(incident.details_json).addedPermissions.sort(), ['Administrator', 'ManageRoles'].sort());
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke reports newly granted Administrator permission on a role', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-permission-grant-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{
        key: 'permissions',
        old: '0',
        new: String(PermissionsBitField.Flags.Administrator)
      }]
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.ok(incident);
    assert.equal(incident.severity, 'critical');
    const details = JSON.parse(incident.details_json);
    assert.equal(details.roleId, roleId);
    assert.deepEqual(details.addedPermissions, ['Administrator']);
    assert.equal(details.detectionOnly, true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-mass-mention counts both user and role mentions', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-mass-mention-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_mass_mention', true, actorId);
    registerSecurityListeners(client);
    client.emit(Events.MessageCreate, {
      guild: { id: guildId }, guildId, author: { id: actorId, bot: false },
      member: null, channelId: '60000000000000001', id: '70000000000000001', content: 'hello',
      mentions: { users: { size: 2 }, roles: { size: 3 } }
    });
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'mass_mention_attempt');
    assert.ok(incident);
    const details = JSON.parse(incident.details_json);
    assert.equal(details.userMentions, 2);
    assert.equal(details.roleMentions, 3);
    assert.equal(details.count, 5);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-mass-mention suppresses repeat alerts per member during cooldown and recovers after expiry', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-mass-mention-cooldown-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_mass_mention', true, actorId);
    registerSecurityListeners(client);
    const emitMention = messageId => client.emit(Events.MessageCreate, {
      guild: { id: guildId }, guildId, author: { id: actorId, bot: false },
      member: null, channelId: '60000000000000001', id: messageId, content: 'hello',
      mentions: { users: { size: 4 }, roles: { size: 1 } }
    });
    const countIncidents = () => service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'mass_mention_attempt').length;

    emitMention('70000000000000001');
    emitMention('70000000000000002');
    emitMention('70000000000000003');
    assert.equal(countIncidents(), 1, 'repeat messages inside cooldown must not flood incident logs');

    now += 10_001;
    emitMention('70000000000000004');
    assert.equal(countIncidents(), 2, 'a fresh alert is allowed after cooldown expiry');
    const latest = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'mass_mention_attempt');
    assert.equal(JSON.parse(latest.details_json).cooldownSeconds, 10);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('each security module has its own option-free setup launcher and isolated panel',()=>{
  const directory=mkdtempSync(join(tmpdir(),'demon-security-panels-'));
  const db=createDatabase(join(directory,'test.sqlite'));
  const commands=['antinuke','antiraid','antibot','antispam','antilink','antiphishing','antiwebhook','antieveryone','antimassmention','antialt'];
  try {
    for(const commandName of commands){
      const command=createSecuritySetupCommand(commandName);
      const setup=command.data.toJSON().options.find(option=>option.name==='setup');
      assert.ok(setup);
      assert.deepEqual(setup.options||[],[]);
      const panel=buildSecuritySetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db},commandName);
      assert.equal(panel.ephemeral,true);
      const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
      assert.ok(ids.every(id=>id.startsWith('demon:securitypanel:'+commandName+':')),commandName+' controls must stay in their own panel');
      assert.ok(ids.includes('demon:securitypanel:'+commandName+':toggle'));
      if (['antispam','antilink','antiphishing','antieveryone','antimassmention'].includes(commandName)) {
        assert.ok(ids.includes('demon:securitypanel:'+commandName+':add-channel'), commandName+' must expose a scoped channel whitelist selector');
        assert.equal(panel.components.length, 5, commandName+' channel whitelist must fit within Discord component row limits');
      } else {
        assert.ok(!ids.includes('demon:securitypanel:'+commandName+':add-channel'), commandName+' must not expose an irrelevant channel whitelist');
      }
    }
  } finally { db.close(); rmSync(directory,{recursive:true,force:true}); }
});

test('security control panel toggles only its selected guild module',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'demon-security-panel-toggle-'));
  const db=createDatabase(join(directory,'test.sqlite'));
  const guildId='20000000000000001',actorId='50000000000000001';
  const client={database:db};
  const service=createSecurityService(db);
  const interaction={
    customId:'demon:securitypanel:antinuke:toggle',
    guildId,guild:{id:guildId,ownerId:actorId,name:'Test Server',members:{me:{permissions:{has:()=>true}}}},
    user:{id:actorId},memberPermissions:{has:()=>true},inGuild:()=>true,
    isButton:()=>true,isUserSelectMenu:()=>false,isRoleSelectMenu:()=>false,isChannelSelectMenu:()=>false,isStringSelectMenu:()=>false,isModalSubmit:()=>false,
    update:async()=>{},reply:async payload=>{throw new Error(payload.content);}
  };
  try {
    assert.equal(service.isEnabled(guildId,'anti_nuke'),false);
    await handleSecuritySetupPanel(interaction,client);
    assert.equal(service.isEnabled(guildId,'anti_nuke'),true);
    assert.equal(service.isEnabled('40000000000000001','anti_nuke'),false);
  } finally { db.close(); rmSync(directory,{recursive:true,force:true}); }
});

test('audit-based security detectors refuse to enable without bot View Audit Log permission', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-audit-permission-gate-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const service = createSecurityService(db);
  const client = { database: db };
  let denial = '';
  const interaction = {
    customId: 'demon:securitypanel:antinuke:toggle',
    guildId,
    guild: { id: guildId, ownerId: actorId, name: 'Test Server', members: { me: { permissions: { has: () => false } } } },
    user: { id: actorId },
    memberPermissions: { has: () => true },
    inGuild: () => true,
    isButton: () => true,
    isUserSelectMenu: () => false,
    isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    reply: async payload => { denial = payload.content; },
    update: async () => { throw new Error('Panel must not update when permission is missing.'); }
  };
  try {
    await handleSecuritySetupPanel(interaction, client);
    assert.match(denial, /View Audit Log/);
    assert.equal(service.isEnabled(guildId, 'anti_nuke'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt setup exposes only account age settings and preserves Anti-Raid thresholds', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antialt-panel-config-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const service = createSecurityService(db);
  const client = { database: db };
  const base = {
    guildId,
    guild: { id: guildId, ownerId: actorId, name: 'Test Server' },
    user: { id: actorId },
    memberPermissions: { has: () => true },
    inGuild: () => true,
    isButton: () => true,
    isUserSelectMenu: () => false,
    isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false
  };
  try {
    service.setRaidConfig(guildId, { threshold: 8, windowSeconds: 25, minAccountAgeHours: 72 }, actorId);
    const panel = buildSecuritySetupPanel({ guildId, guild: { name: 'Test Server' } }, client, 'antialt');
    assert.match(panel.embeds[0].data.fields.find(field => field.name === 'Configuration').value, /72 hours/);
    let modal;
    await handleSecuritySetupPanel({
      ...base,
      customId: 'demon:securitypanel:antialt:config',
      showModal: async value => { modal = value; }
    }, client);
    const fieldIds = modal.components.map(row => row.components[0].data.custom_id);
    assert.deepEqual(fieldIds, ['age']);
    await handleSecuritySetupPanel({
      ...base,
      customId: 'demon:securitypanel:antialt:config-modal',
      isButton: () => false,
      isModalSubmit: () => true,
      fields: { getTextInputValue: id => {
        assert.equal(id, 'age');
        return '96';
      } },
      update: async () => {}
    }, client);
    assert.deepEqual(service.getRaidConfig(guildId), {
      threshold: 8, windowSeconds: 25, minAccountAgeHours: 72
    });
    assert.deepEqual(service.getAltConfig(guildId), { minAccountAgeHours: 96 });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('audit-based security setup panel displays bot audit-log permission status', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-audit-permission-status-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const panel = buildSecuritySetupPanel({
      guildId: '20000000000000001',
      guild: { name: 'Test Server', members: { me: { permissions: { has: permission => permission === PermissionsBitField.Flags.ViewAuditLog } } } }
    }, { database: db }, 'antiwebhook');
    const fields = panel.embeds[0].data.fields;
    assert.match(fields.find(field => field.name === 'Bot Audit Log Access').value, /available/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security channel whitelist is scoped by guild and detector and supports global message-channel entries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-channel-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    const channel = '60000000000000001', otherGuild = '40000000000000001';
    assert.equal(service.addChannelWhitelist(guild, channel, 'anti_link', actor), true);
    assert.equal(service.addChannelWhitelist(guild, channel, 'anti_link', actor), false);
    assert.equal(service.isChannelWhitelisted(guild, channel, 'anti_link'), true);
    assert.equal(service.isChannelWhitelisted(guild, channel, 'anti_spam'), false);
    assert.equal(service.isChannelWhitelisted(otherGuild, channel, 'anti_link'), false);
    assert.equal(service.addChannelWhitelist(guild, '70000000000000001', 'all', actor), true);
    assert.equal(service.isChannelWhitelisted(guild, '70000000000000001', 'anti_spam'), true);
    assert.equal(service.listChannelWhitelist(guild, { moduleKey: 'anti_link' }).length, 2);
    assert.equal(service.removeChannelWhitelist(guild, channel, 'anti_link', actor), true);
    assert.equal(service.isChannelWhitelisted(guild, channel, 'anti_link'), false);
    assert.throws(() => service.addChannelWhitelist(guild, channel, 'anti_nuke', actor), /message-detection/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-spam listener records one incident per five-message window and resets after expiry', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-spam-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 100_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    service.setModule(guild, 'anti_spam', true, actor);
    registerSecurityListeners(client);
    const emitMessage = () => client.emit(Events.MessageCreate, {
      guild: { id: guild }, guildId: guild,
      author: { id: actor, bot: false }, member: null,
      channelId: '60000000000000001', id: '80000000000000001',
      content: 'ordinary message',
      mentions: { users: { size: 0 }, roles: { size: 0 } }
    });
    for (let i = 0; i < 4; i += 1) emitMessage();
    assert.equal(service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected').length, 0);
    emitMessage();
    let incidents = service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected');
    assert.equal(incidents.length, 1);
    assert.equal(JSON.parse(incidents[0].details_json).messagesInWindow, 5);
    for (let i = 0; i < 4; i += 1) emitMessage();
    assert.equal(service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected').length, 1);
    now += 6001;
    for (let i = 0; i < 5; i += 1) emitMessage();
    assert.equal(service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected').length, 1,
      'the alert cooldown suppresses another incident during the same burst');
    now += 4000;
    for (let i = 0; i < 5; i += 1) emitMessage();
    incidents = service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected');
    assert.equal(incidents.length, 2);
    assert.equal(JSON.parse(incidents[1].details_json).cooldownSeconds, 10);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-spam respects member and channel whitelists without suppressing other users', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-spam-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    const trustedUser = '50000000000000002';
    const trustedChannel = '60000000000000002';
    service.setModule(guild, 'anti_spam', true, actor);
    service.addWhitelist(guild, trustedUser, 'user', 'anti_spam', actor);
    service.addChannelWhitelist(guild, trustedChannel, 'anti_spam', actor);
    registerSecurityListeners(client);
    const emitFive = (userId, channelId) => {
      for (let i = 0; i < 5; i += 1) client.emit(Events.MessageCreate, {
        guild: { id: guild }, guildId: guild,
        author: { id: userId, bot: false }, member: null,
        channelId, id: '80000000000000001', content: 'ordinary message',
        mentions: { users: { size: 0 }, roles: { size: 0 } }
      });
    };
    emitFive(trustedUser, '60000000000000001');
    emitFive(actor, trustedChannel);
    assert.equal(service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected').length, 0);
    emitFive(actor, '60000000000000001');
    const incidents = service.listIncidents(guild, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'spam_pattern_detected');
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].actor_id, actor);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-everyone and anti-phishing listeners record detections without taking message actions', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-message-detectors-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    service.setModule(guild, 'anti_everyone', true, actor);
    service.setModule(guild, 'anti_phishing', true, actor);
    registerSecurityListeners(client);
    let deleteCalls = 0;
    const emit = (content, id) => client.emit(Events.MessageCreate, {
      guild: { id: guild }, guildId: guild,
      author: { id: actor, bot: false }, member: null,
      channelId: '60000000000000001', id,
      content, delete: async () => { deleteCalls += 1; },
      mentions: { everyone: content === '@everyone please check this update', users: { size: 0 }, roles: { size: 0 } }
    });
    emit('@everyone please check this update', '80000000000000001');
    emit('A message literally says @everyone in its instructions', '80000000000000004');
    emit('Claim your reward https://discord-gift.com/claim', '80000000000000002');
    emit('Ordinary link https://example.com', '80000000000000003');
    const incidents = service.listIncidents(guild, { status: 'all', limit: 20 });
    assert.equal(incidents.filter(row => row.incident_type === 'mass_ping_attempt').length, 1);
    assert.equal(incidents.filter(row => row.incident_type === 'suspected_phishing_link').length, 1);
    assert.equal(deleteCalls, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('message security detectors rate-limit repeat alerts per user and channel without cross-module suppression', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-message-alert-cooldowns-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    for (const moduleKey of ['anti_everyone', 'anti_link', 'anti_phishing']) {
      service.setModule(guild, moduleKey, true, actor);
    }
    registerSecurityListeners(client);
    let messageNumber = 0;
    const emit = channelId => {
      messageNumber += 1;
      client.emit(Events.MessageCreate, {
        guild: { id: guild }, guildId: guild,
        author: { id: actor, bot: false }, member: null,
        channelId, id: String(70000000000000000n + BigInt(messageNumber)),
        content: '@everyone https://discord-gift.com/claim',
        mentions: { everyone: true, users: new Map(), roles: new Map() }
      });
    };
    emit('60000000000000001');
    emit('60000000000000001');
    emit('60000000000000001');
    let incidents = service.listIncidents(guild, { status: 'all', limit: 20 });
    for (const type of ['mass_ping_attempt', 'link_posted', 'suspected_phishing_link']) {
      assert.equal(incidents.filter(row => row.incident_type === type).length, 1, type + ' should be cooled down independently');
    }
    emit('60000000000000002');
    incidents = service.listIncidents(guild, { status: 'all', limit: 20 });
    for (const type of ['mass_ping_attempt', 'link_posted', 'suspected_phishing_link']) {
      assert.equal(incidents.filter(row => row.incident_type === type).length, 2, type + ' should alert in a different channel');
    }
    now += 10_000;
    emit('60000000000000001');
    incidents = service.listIncidents(guild, { status: 'all', limit: 20 });
    for (const type of ['mass_ping_attempt', 'link_posted', 'suspected_phishing_link']) {
      const matches = incidents.filter(row => row.incident_type === type);
      assert.equal(matches.length, 3, type + ' should alert again after cooldown');
      assert.equal(JSON.parse(matches.at(-1).details_json).cooldownSeconds, 10);
    }
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('trusted channel skips only its selected message detector', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-channel-whitelist-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    const trustedChannel = '60000000000000001', normalChannel = '70000000000000001';
    service.setModule(guild, 'anti_link', true, actor);
    service.addChannelWhitelist(guild, trustedChannel, 'anti_link', actor);
    registerSecurityListeners(client);
    const message = channelId => ({
      guild: { id: guild }, guildId: guild, author: { id: actor, bot: false },
      member: null, channelId, id: '80000000000000001', content: 'https://example.com',
      mentions: { users: { size: 0 }, roles: { size: 0 } }
    });
    client.emit(Events.MessageCreate, message(trustedChannel));
    client.emit(Events.MessageCreate, message(normalChannel));
    const links = service.listIncidents(guild, { status: 'all', limit: 10 }).filter(row => row.incident_type === 'link_posted');
    assert.equal(links.length, 1);
    assert.equal(JSON.parse(links[0].details_json).channelId, normalChannel);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-link and anti-phishing whitelists remain isolated per detector', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-link-phishing-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    const trustedChannel = '60000000000000001', normalChannel = '70000000000000001';
    const trustedUser = '80000000000000001', normalUser = '90000000000000001';
    service.setModule(guild, 'anti_link', true, actor);
    service.setModule(guild, 'anti_phishing', true, actor);
    service.addChannelWhitelist(guild, trustedChannel, 'anti_phishing', actor);
    service.addWhitelist(guild, trustedUser, 'user', 'anti_link', actor);
    registerSecurityListeners(client);

    const emit = (userId, channelId, messageId) => client.emit(Events.MessageCreate, {
      guild: { id: guild }, guildId: guild,
      author: { id: userId, bot: false }, member: null,
      channelId, id: messageId,
      content: 'Claim Nitro https://discord-gift.com/claim',
      mentions: { users: { size: 0 }, roles: { size: 0 } }
    });
    emit(normalUser, trustedChannel, '10000000000000001');
    emit(trustedUser, normalChannel, '10000000000000002');
    emit(normalUser, normalChannel, '10000000000000003');

    const incidents = service.listIncidents(guild, { status: 'all', limit: 20 });
    const links = incidents.filter(row => row.incident_type === 'link_posted');
    const phishing = incidents.filter(row => row.incident_type === 'suspected_phishing_link');
    assert.equal(links.length, 2, 'anti-phishing channel whitelist must not disable anti-link');
    assert.equal(phishing.length, 2, 'anti-link user whitelist must not disable anti-phishing');
    assert.ok(phishing.every(row => JSON.parse(row.details_json).channelId === normalChannel));
    assert.ok(links.every(row => JSON.parse(row.details_json).channelId !== undefined));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('server scan enforces Manage Server at runtime', async () => {
  let response = null;
  const interaction = {
    inGuild: () => true,
    guild: { ownerId: '40000000000000001' },
    user: { id: '50000000000000001' },
    memberPermissions: { has: () => false },
    reply: async payload => { response = payload; }
  };
  await scanCommand.execute(interaction, {});
  assert.match(response.content, /Manage Server/);
});

test('security channel whitelist selector is routed by the main interaction handler', () => {
  const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(source, /interaction\.isChannelSelectMenu\(\).*demon:securitypanel:/);
});

test('trusted role skips its scoped security detector for all members with that role', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-whitelist-listener-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    const role = '60000000000000001', channel = '70000000000000001';
    service.setModule(guild, 'anti_link', true, actor);
    service.addWhitelist(guild, role, 'role', 'anti_link', actor);
    registerSecurityListeners(client);
    client.emit(Events.MessageCreate, {
      guild: { id: guild }, guildId: guild, author: { id: '80000000000000001', bot: false },
      member: { roles: { cache: new Map([[role, {}]]) } },
      channelId: channel, id: '90000000000000001', content: 'https://example.com',
      mentions: { users: { size: 0 }, roles: { size: 0 } }
    });
    assert.equal(service.listIncidents(guild, { status: 'all', limit: 10 }).filter(row => row.incident_type === 'link_posted').length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('delegated HIGH role can open security panel while support role cannot', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-staff-panel-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '20000000000000001', ownerId = '30000000000000001';
  const highRole = '40000000000000001', supportRole = '50000000000000001';
  const highUser = '60000000000000001', supportUser = '70000000000000001';
  const guild = { id: guildId, ownerId, name: 'Test Server' };
  const client = { database: db };
  try {
    const roles = createRoleService(db);
    roles.grantStaff({ guildId, subjectId: highRole, grantType: 'role', level: 'high', actorId: ownerId });
    roles.grantStaff({ guildId, subjectId: supportRole, grantType: 'role', level: 'support', actorId: ownerId });
    const makeInteraction = (userId, roleId) => ({
      customId: 'demon:securitypanel:antispam:refresh',
      user: { id: userId }, guild, guildId,
      member: { roles: [roleId], permissions: '0' },
      memberPermissions: { has: () => false },
      inGuild: () => true,
      isUserSelectMenu: () => false, isRoleSelectMenu: () => false,
      isChannelSelectMenu: () => false, isStringSelectMenu: () => false,
      isModalSubmit: () => false, isButton: () => true,
      update: async payload => { return payload; },
      reply: async payload => { return payload; }
    });
    let highUpdated = false;
    const high = makeInteraction(highUser, highRole);
    high.update = async payload => { highUpdated = payload.embeds[0].data.title.includes('Anti-Spam'); };
    await handleSecuritySetupPanel(high, client);
    assert.equal(highUpdated, true);
    let supportDenied = false;
    const support = makeInteraction(supportUser, supportRole);
    support.reply = async payload => { supportDenied = /Manage Server/.test(payload.content); };
    await handleSecuritySetupPanel(support, client);
    assert.equal(supportDenied, true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('security listener contains incident database failures without throwing from the event handler',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-security-db-failure-'));
 const realDb=createDatabase(join(dir,'test.sqlite'));
 const errors=[];
 const guildId='20000000000000001',actorId='50000000000000001';
 const wrappedDb={
  prepare(sql){
   if(sql.startsWith('INSERT INTO security_incidents'))return {run(){throw new Error('database write unavailable');}};
   return realDb.prepare(sql);
  }
 };
 const client=new EventEmitter();
 client.database=wrappedDb;
 client.logger={error(message,meta){errors.push({message,meta});}};
 try{
  createSecurityService(realDb).setModule(guildId,'anti_everyone',true,actorId);
  registerSecurityListeners(client);
  assert.doesNotThrow(()=>client.emit(Events.MessageCreate,{
   guild:{id:guildId},guildId,author:{id:actorId,bot:false},
   member:null,channelId:'60000000000000001',id:'70000000000000001',
   content:'@everyone please read',mentions:{everyone:true,users:new Map(),roles:new Map()}
  }));
  assert.equal(errors.length,1);
  assert.match(errors[0].message,/Security incident could not be stored/);
 }finally{realDb.close();rmSync(dir,{recursive:true,force:true});}
});


test('security event windows bound retained keys to prevent unbounded memory growth',()=>{
 const windows=new Map();
 const now=Date.now();
 for(let index=0;index<MAX_SECURITY_WINDOW_KEYS+100;index++){
  pushWindow(windows,'guild-user-'+index,now,6000);
 }
 assert.equal(windows.size,MAX_SECURITY_WINDOW_KEYS);
 assert.equal(windows.has('guild-user-0'),false);
 assert.equal(windows.has('guild-user-99'),false);
 assert.equal(windows.has('guild-user-100'),true);
});


test('security message listener contains module-settings database read failures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-security-read-failure-'));
  const realDb = createDatabase(join(dir, 'test.sqlite'));
  const errors = [];
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const wrappedDb = {
    prepare(sql) {
      if (sql.startsWith('SELECT enabled FROM guild_module_settings')) {
        throw new Error('database read unavailable');
      }
      return realDb.prepare(sql);
    }
  };
  const client = new EventEmitter();
  client.database = wrappedDb;
  client.logger = { error(message, meta) { errors.push({ message, meta }); } };
  try {
    createSecurityService(realDb).setModule(guildId, 'anti_everyone', true, actorId);
    registerSecurityListeners(client);
    assert.doesNotThrow(() => client.emit(Events.MessageCreate, {
      guild: { id: guildId }, guildId,
      author: { id: actorId, bot: false },
      member: null,
      channelId: '60000000000000001',
      id: '70000000000000001',
      content: '@everyone please read',
      mentions: { users: new Map(), roles: new Map() }
    }));
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Security message listener failed/);
    assert.match(errors[0].meta.error, /database read unavailable/);
  } finally {
    realDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test('anti-raid expires joins outside the configured rolling window', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-window-expiry-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 5, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    registerSecurityListeners(client);
    const join = index => {
      const id = String(60000000000000001 + index);
      client.emit(Events.GuildMemberAdd, {
        id, guild: { id: guildId },
        user: { id, bot: false, createdTimestamp: now - 60_000 }
      });
    };
    join(0);
    join(1);
    now += 5_001;
    join(2);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-bot suppresses duplicate join events per bot but tracks different bots', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-cooldown-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_bot', true, actorId);
    registerSecurityListeners(client);
    const emitBotJoin = id => client.emit(Events.GuildMemberAdd, {
      id, guild: { id: guildId },
      user: { id, bot: true, createdTimestamp: Date.now() },
      roles: { cache: new Map() }
    });
    emitBotJoin('70000000000000001');
    emitBotJoin('70000000000000001');
    emitBotJoin('70000000000000002');
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'bot_joined');
    assert.equal(incidents.length, 2);
    assert.ok(incidents.every(row => JSON.parse(row.details_json).cooldownSeconds === 10));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-bot role whitelist excludes bot joins without changing other modules', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-role-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    const botId = '70000000000000001';
    service.setModule(guildId, 'anti_bot', true, actorId);
    service.addWhitelist(guildId, roleId, 'role', 'anti_bot', actorId);
    registerSecurityListeners(client);
    client.emit(Events.GuildMemberAdd, {
      id: botId, guild: { id: guildId },
      user: { id: botId, bot: true, createdTimestamp: Date.now() },
      roles: { cache: new Map([[roleId, {}]]) }
    });
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'bot_joined').length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke includes member role changes in suspicious audit activity threshold', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-member-role-update-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.MemberRoleUpdate, executorId: actorId,
      targetId: '60000000000000001', changes: []
    }, guild);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.ChannelDelete, executorId: actorId,
      targetId: '70000000000000001'
    }, guild);
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'suspicious_admin_activity');
    assert.ok(incident);
    const details = JSON.parse(incident.details_json);
    assert.equal(details.actionsInWindow, 2);
    assert.equal(details.detectionOnly, true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke ignores audit entries without executor identity', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-missing-executor-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.ChannelDelete,
      executorId: null,
      targetId: '60000000000000001'
    }, { id: guildId });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 }).length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke counts channel creation, updates and permission overwrite changes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-channel-audit-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 5, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const guild = { id: guildId, members: { cache: new Map([[actorId, { id: actorId, roles: { cache: new Map() } }]]) } };
    const actions = [
      AuditLogEvent.ChannelCreate,
      AuditLogEvent.ChannelUpdate,
      AuditLogEvent.ChannelOverwriteCreate,
      AuditLogEvent.ChannelOverwriteUpdate,
      AuditLogEvent.ChannelOverwriteDelete
    ];
    for (const [index, action] of actions.entries()) {
      client.emit(Events.GuildAuditLogEntryCreate, {
        action, executorId: actorId, targetId: '6000000000000000' + (index + 1)
      }, guild);
    }
    await new Promise(resolve => setImmediate(resolve));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'suspicious_admin_activity');
    assert.ok(incident);
    const details = JSON.parse(incident.details_json);
    assert.equal(details.actionsInWindow, 5);
    assert.deepEqual(details.actionTypes.sort(), [
      'channel_created', 'channel_overwrite_created', 'channel_overwrite_deleted',
      'channel_overwrite_updated', 'channel_updated'
    ]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke role whitelist suppresses only anti-nuke role-permission alerts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-whitelist-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    service.setModule(guildId, 'anti_webhook', true, actorId);
    service.addWhitelist(guildId, roleId, 'role', 'anti_nuke', actorId);
    const executor = { id: actorId, roles: { cache: new Map([[roleId, {}]]) } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: '70000000000000001',
      changes: [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.Administrator) }]
    }, guild);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.WebhookCreate,
      executorId: actorId,
      targetId: '80000000000000001'
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 });
    assert.equal(incidents.some(row => row.incident_type === 'dangerous_role_permission_grant'), false);
    assert.equal(incidents.some(row => row.incident_type === 'webhook_created'), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke does not report dangerous permissions that were removed from a role', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-permission-removal-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: '60000000000000001',
      changes: [{
        key: 'permissions',
        old: String(PermissionsBitField.Flags.Administrator | PermissionsBitField.Flags.ManageGuild),
        new: '0'
      }]
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 });
    assert.equal(incidents.some(row => row.incident_type === 'dangerous_role_permission_grant'), false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke detects dangerous permissions on newly created roles', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-create-permission-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleCreate,
      executorId: actorId,
      targetId: roleId,
      changes: [{
        key: 'permissions',
        old: '0',
        new: String(PermissionsBitField.Flags.ManageGuild | PermissionsBitField.Flags.ManageRoles)
      }]
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.ok(incident);
    assert.equal(incident.severity, 'high');
    const details = JSON.parse(incident.details_json);
    assert.equal(details.roleId, roleId);
    assert.equal(details.action, 'role_created');
    assert.deepEqual(details.addedPermissions.sort(), ['ManageGuild', 'ManageRoles'].sort());
    assert.equal(details.detectionOnly, true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke reports only newly added dangerous permissions on a role update', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-partial-permission-grant-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{
        key: 'permissions',
        old: String(PermissionsBitField.Flags.ViewChannel),
        new: String(PermissionsBitField.Flags.ViewChannel | PermissionsBitField.Flags.ManageGuild)
      }]
    }, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incident = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .find(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.ok(incident);
    assert.equal(incident.severity, 'high');
    const details = JSON.parse(incident.details_json);
    assert.deepEqual(details.addedPermissions, ['ManageGuild']);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke does not create duplicate dangerous-permission incidents inside role cooldown', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-cooldown-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    const entry = {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.Administrator) }]
    };
    client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
    client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.equal(incidents.length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke allows a new dangerous-role incident after the role cooldown expires', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-cooldown-expiry-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    const executor = { id: actorId, roles: { cache: new Map() } };
    const guild = { id: guildId, members: { cache: new Map([[actorId, executor]]) } };
    registerSecurityListeners(client);
    const entry = {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.Administrator) }]
    };
    client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
    now += 30_000;
    client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
    await new Promise(resolve => setImmediate(resolve));
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.equal(incidents.length, 2);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security incident persistence retains actor, target details, severity and database timestamp', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-incident-audit-fields-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const targetRoleId = '60000000000000001';
    const incidentId = service.recordIncident({
      guildId,
      type: 'dangerous role permission grant',
      severity: 'critical',
      actorId,
      details: {
        roleId: targetRoleId,
        action: 'role_updated',
        addedPermissions: ['Administrator'],
        detectionOnly: true
      }
    });
    const row = service.listIncidents(guildId, { status: 'all', limit: 5 })
      .find(item => item.id === incidentId);
    assert.ok(row);
    assert.equal(row.incident_type, 'dangerous_role_permission_grant');
    assert.equal(row.severity, 'critical');
    assert.equal(row.actor_id, actorId);
    assert.ok(row.created_at);
    assert.deepEqual(JSON.parse(row.details_json), {
      roleId: targetRoleId,
      action: 'role_updated',
      addedPermissions: ['Administrator'],
      detectionOnly: true
    });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security incident list truncates fractional limits to safe integers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-incident-list-limit-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    for (let index = 0; index < 3; index += 1) {
      service.recordIncident({ guildId, type: 'test_incident_' + index });
    }
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 1.9 }).length, 1);
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 2.9 }).length, 2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security incident details remain valid JSON when oversized metadata is truncated', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-incident-details-size-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const incidentId = service.recordIncident({
      guildId,
      type: 'oversized_audit_metadata',
      severity: 'high',
      actorId,
      details: { payload: 'x'.repeat(20_000) }
    });
    const row = service.listIncidents(guildId, { status: 'all', limit: 5 })
      .find(item => item.id === incidentId);
    assert.ok(row);
    assert.ok(Buffer.byteLength(row.details_json, 'utf8') <= 6000);
    const details = JSON.parse(row.details_json);
    assert.equal(details.truncated, true);
    assert.equal(details.originalLength, 20_014);
    assert.ok(details.preview.length > 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke rolling window preserves distinct action types and latest target', () => {
  const windows = new Map();
  const first = pushAuditWindow(windows, 'guild:actor', 1000, 'channel_delete', 'channel-1', 5000);
  assert.equal(first.length, 1);
  const second = pushAuditWindow(windows, 'guild:actor', 2000, 'role_delete', 'role-2', 5000);
  assert.deepEqual([...new Set(second.map(item => item.actionName))], ['channel_delete', 'role_delete']);
  assert.equal(second.at(-1).targetId, 'role-2');
  const third = pushAuditWindow(windows, 'guild:actor', 7001, 'member_ban', 'member-3', 5000);
  assert.equal(third.length, 1);
  assert.deepEqual(third.map(item => item.actionName), ['member_ban']);
});

test('anti-raid whitelist excludes trusted joins from the burst threshold', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const ownerId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 72 }, ownerId);
    service.setModule(guildId, 'anti_raid', true, ownerId);
    const trustedId = '60000000000000001';
    service.addWhitelist(guildId, trustedId, 'user', 'anti_raid', ownerId);
    registerSecurityListeners(client);

    const emitJoin = memberId => client.emit(Events.GuildMemberAdd, {
      id: memberId,
      guild: { id: guildId },
      user: { id: memberId, bot: false, createdTimestamp: Date.now() - 60_000 }
    });

    emitJoin(trustedId);
    emitJoin('60000000000000002');
    emitJoin('60000000000000003');
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0);

    emitJoin('60000000000000004');
    const raid = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid);
    assert.equal(JSON.parse(raid.details_json).joinsInWindow, 3);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid role whitelist only trusts roles actually present on the joining member', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-role-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const trustedRoleId = '60000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    service.addWhitelist(guildId, trustedRoleId, 'role', 'anti_raid', actorId);
    registerSecurityListeners(client);

    const emitJoin = (id, roleIds = []) => client.emit(Events.GuildMemberAdd, {
      id, guild: { id: guildId },
      user: { id, bot: false, createdTimestamp: Date.now() - 60_000 },
      roles: { cache: new Map(roleIds.map(roleId => [roleId, {}])) }
    });

    emitJoin('70000000000000001', [trustedRoleId]);
    emitJoin('70000000000000002');
    emitJoin('70000000000000003');
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0);

    // A deleted/removed role ID in the database cannot whitelist a member
    // whose current role cache no longer contains that role.
    emitJoin('70000000000000004');
    const raid = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid);
    assert.equal(JSON.parse(raid.details_json).joinsInWindow, 3);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt role whitelist excludes only members currently holding the trusted role', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antialt-role-whitelist-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const trustedRoleId = '60000000000000001';
    service.setAltConfig(guildId, { minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_alt', true, actorId);
    service.addWhitelist(guildId, trustedRoleId, 'role', 'anti_alt', actorId);
    registerSecurityListeners(client);

    const emitJoin = (id, roleIds = []) => client.emit(Events.GuildMemberAdd, {
      id, guild: { id: guildId },
      user: { id, bot: false, createdTimestamp: Date.now() - 2 * 3_600_000 },
      roles: { cache: new Map(roleIds.map(roleId => [roleId, {}])) }
    });

    emitJoin('70000000000000001', [trustedRoleId]);
    emitJoin('70000000000000002');
    let incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'new_account_joined');
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].actor_id, '70000000000000002');

    // A stale whitelist entry cannot exempt a member after the role is removed.
    emitJoin('70000000000000003');
    incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'new_account_joined');
    assert.equal(incidents.length, 2);
    assert.ok(incidents.some(row => row.actor_id === '70000000000000003'));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt records only accounts younger than the configured age threshold', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antialt-age-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const newMemberId = '60000000000000001';
    const oldMemberId = '60000000000000002';
    service.setAltConfig(guildId, { minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_alt', true, actorId);
    registerSecurityListeners(client);

    const emitJoin = (id, createdTimestamp) => client.emit(Events.GuildMemberAdd, {
      id,
      guild: { id: guildId },
      user: { id, bot: false, createdTimestamp }
    });

    emitJoin(oldMemberId, Date.now() - 100 * 3_600_000);
    emitJoin(newMemberId, Date.now() - 2 * 3_600_000);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'new_account_joined');
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].actor_id, newMemberId);
    const details = JSON.parse(incidents[0].details_json);
    assert.equal(details.configuredMinimumHours, 72);
    assert.equal(details.accountAgeHours, 2);
    assert.equal(incidents[0].severity, 'low');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-bot records bot joins only and preserves the joining bot identity', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-detection-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const botId = '70000000000000001';
    service.setModule(guildId, 'anti_bot', true, actorId);
    registerSecurityListeners(client);

    const emitJoin = (id, bot) => client.emit(Events.GuildMemberAdd, {
      id,
      guild: { id: guildId },
      user: { id, bot, createdTimestamp: Date.now() }
    });

    emitJoin('60000000000000001', false);
    emitJoin(botId, true);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'bot_joined');
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].actor_id, botId);
    assert.equal(JSON.parse(incidents[0].details_json).bot, true);
    assert.equal(incidents[0].severity, 'medium');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security rolling windows discard future-dated entries after a clock rollback', () => {
  const messageWindows = new Map([['guild:user', [9000, 11000]]]);
  const messageCount = pushWindow(messageWindows, 'guild:user', 10000, 5000);
  assert.equal(messageCount, 2);
  assert.deepEqual(messageWindows.get('guild:user'), [9000, 10000]);

  const auditWindows = new Map([['guild:actor', [
    { at: 9000, actionName: 'channel_delete', targetId: 'channel-1' },
    { at: 11000, actionName: 'role_delete', targetId: 'role-2' }
  ]]]);
  const auditEntries = pushAuditWindow(
    auditWindows, 'guild:actor', 10000, 'member_ban', 'member-3', 5000
  );
  assert.deepEqual(auditEntries.map(item => item.actionName), [
    'channel_delete', 'member_ban'
  ]);
});

test('anti-raid listener emits a fresh alert after clock rollback clears its cooldown', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-clock-rollback-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 100_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    registerSecurityListeners(client);
    let memberCounter = 0;
    const emitJoin = () => {
      memberCounter += 1;
      const memberId = `6000000000000000${memberCounter}`;
      client.emit(Events.GuildMemberAdd, {
        id: memberId,
        guild: { id: guildId },
        user: { id: memberId, bot: false, createdTimestamp: now - 60_000 }
      });
    };
    emitJoin();
    emitJoin();
    emitJoin();
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 1);
    now = 90_000;
    emitJoin();
    emitJoin();
    emitJoin();
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidents.length, 2);
    assert.equal(JSON.parse(incidents[0].details_json).joinsInWindow, 3);
    assert.equal(JSON.parse(incidents[1].details_json).joinsInWindow, 3);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('role permission alerts remain independent from the Anti-Nuke activity cooldown', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-nuke-cooldown-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 60 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    let sequence = 0;
    const emit = (action, targetId, changes = undefined) => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(92000000000000000n + BigInt(sequence)),
        action,
        executorId: actorId,
        targetId,
        ...(changes ? { changes } : {})
      }, { id: guildId });
    };

    emit(AuditLogEvent.RoleUpdate, '60000000000000001', [{
      key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.ManageRoles)
    }]);
    emit(AuditLogEvent.ChannelDelete, '70000000000000001');
    emit(AuditLogEvent.RoleUpdate, '60000000000000002', [{
      key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.ManageGuild)
    }]);

    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 });
    assert.equal(incidents.filter(row => row.incident_type === 'dangerous_role_permission_grant').length, 2,
      'a separate role permission grant must alert while the actor activity alert is cooling down');
    assert.equal(incidents.filter(row => row.incident_type === 'suspicious_admin_activity').length, 1);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('dangerous role permission cooldown is scoped to the same actor and role pair', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-pair-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleA = '60000000000000001';
    const roleB = '60000000000000002';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    let sequence = 0;
    const emitGrant = roleId => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(93000000000000000n + BigInt(sequence)),
        action: AuditLogEvent.RoleUpdate,
        executorId: actorId,
        targetId: roleId,
        changes: [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.ManageRoles) }]
      }, { id: guildId });
    };

    emitGrant(roleA);
    emitGrant(roleA);
    emitGrant(roleB);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.equal(incidents.length, 2,
      'same actor-role repeats are suppressed, but a different role gets its own alert');
    assert.deepEqual(new Set(incidents.map(row => JSON.parse(row.details_json).roleId)), new Set([roleA, roleB]));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('dangerous role permission cooldown does not hide a different actor on the same role', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-actor-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorA = '50000000000000001';
    const actorB = '50000000000000002';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorA);
    registerSecurityListeners(client);
    const emitGrant = actorId => client.emit(Events.GuildAuditLogEntryCreate, {
      id: actorId === actorA ? '91000000000000001' : '91000000000000002',
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.ManageRoles) }]
    }, { id: guildId });

    emitGrant(actorA);
    emitGrant(actorB);
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant');
    assert.equal(incidents.length, 2,
      'a second actor granting dangerous permissions must not be hidden by the first actor cooldown');
    assert.deepEqual(new Set(incidents.map(row => row.actor_id)), new Set([actorA, actorB]));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('dangerous role permission cooldown recovers after clock rollback', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-role-permission-clock-rollback-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 100_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const roleId = '60000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const emitGrant = () => client.emit(Events.GuildAuditLogEntryCreate, {
      action: AuditLogEvent.RoleUpdate,
      executorId: actorId,
      targetId: roleId,
      changes: [{ key: 'permissions', old: '0', new: '8' }]
    }, { id: guildId });
    const countIncidents = () => service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'dangerous_role_permission_grant').length;

    emitGrant();
    assert.equal(countIncidents(), 1);
    emitGrant();
    assert.equal(countIncidents(), 1, 'duplicate role alerts inside cooldown are suppressed');

    now = 90_000;
    emitGrant();
    assert.equal(countIncidents(), 2, 'clock rollback resets the cooldown for a fresh alert');
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-nuke listener emits a fresh alert after clock rollback clears its cooldown', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-clock-rollback-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 100_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 10 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    const emitAudit = (action, targetId) => client.emit(Events.GuildAuditLogEntryCreate, {
      action, executorId: actorId, targetId
    }, { id: guildId });

    emitAudit(AuditLogEvent.ChannelDelete, '60000000000000001');
    emitAudit(AuditLogEvent.RoleDelete, '60000000000000002');
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity').length, 1);

    now = 90_000;
    emitAudit(AuditLogEvent.MemberBanAdd, '60000000000000003');
    emitAudit(AuditLogEvent.ChannelCreate, '60000000000000004');
    const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');
    assert.equal(incidents.length, 2);
    assert.equal(JSON.parse(incidents[0].details_json).actionsInWindow, 2);
    assert.equal(JSON.parse(incidents[1].details_json).actionsInWindow, 2);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('security alert cooldowns recover after a system clock rollback', () => {
  assert.equal(cooldownElapsed(10_000, undefined, 60_000), true);
  assert.equal(cooldownElapsed(20_000, 10_000, 60_000), false);
  assert.equal(cooldownElapsed(9_000, 10_000, 60_000), true);
  assert.equal(cooldownElapsed(70_000, 10_000, 60_000), true);
});

test('anti-phishing listener detects suspicious hosts but ignores matching words in paths and queries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-phishing-hostname-integration-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guild = '20000000000000001', actor = '50000000000000001';
    service.setModule(guild, 'anti_phishing', true, actor);
    registerSecurityListeners(client);
    const emit = (content, id) => client.emit(Events.MessageCreate, {
      guild: { id: guild }, guildId: guild,
      author: { id: actor, bot: false }, member: null,
      channelId: '60000000000000001', id, content,
      mentions: { users: { size: 0 }, roles: { size: 0 } }
    });
    emit('Suspicious host https://sub.discord-gift.com/claim', '80000000000000011');
    emit('Normal host https://example.com/discord-gift/claim', '80000000000000012');
    emit('Normal host https://example.com/?next=nitro-claim', '80000000000000013');
    emit('Normal host https://steamcommunity.com/login', '80000000000000014');
    emit('Lookalike host https://discord-gift.com.evil.example/login', '80000000000000015');
    emit('Lookalike host https://nitro-claim.example.evil.example/login', '80000000000000016');
    const incidents = service.listIncidents(guild, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'suspected_phishing_link');
    assert.equal(incidents.length, 1, 'only the configured suspicious hostname should be detected');
    assert.ok(incidents.every(row => row.actor_id === actor));
    assert.ok(incidents.every(row => JSON.parse(row.details_json).channelId === '60000000000000001'));
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-raid join window honors the exact configured boundary and expires older joins', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-window-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 1_000_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 5, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    registerSecurityListeners(client);
    let sequence = 0;
    const emitJoin = () => {
      sequence += 1;
      const memberId = '60000000000000' + String(sequence).padStart(3, '0');
      client.emit(Events.GuildMemberAdd, {
        id: memberId, guild: { id: guildId },
        user: { id: memberId, bot: false, createdTimestamp: now - 60_000 }
      });
    };
    emitJoin();
    now += 5_000;
    emitJoin();
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0,
    'two joins at the inclusive window boundary remain below threshold');

    now += 1;
    emitJoin();
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0,
    'the first join expires once it is older than the configured window');

    now += 4_999;
    emitJoin();
    const raid = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid, 'three joins within the active window trigger the configured threshold');
    assert.equal(JSON.parse(raid.details_json).joinsInWindow, 3);
    assert.equal(JSON.parse(raid.details_json).windowSeconds, 5);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid ignores duplicate member-join events when counting a join burst', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-duplicate-join-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    registerSecurityListeners(client);
    const emitJoin = id => client.emit(Events.GuildMemberAdd, {
      id, guild: { id: guildId },
      user: { id, bot: false, createdTimestamp: Date.now() - 60_000 }
    });
    emitJoin('60000000000000001');
    emitJoin('60000000000000001');
    emitJoin('60000000000000002');
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0);
    emitJoin('60000000000000003');
    const raid = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid);
    assert.equal(JSON.parse(raid.details_json).joinsInWindow, 3);
    assert.equal(JSON.parse(raid.details_json).duplicateJoinGuardSeconds, 10);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-alt suppresses duplicate alerts for the same member until its cooldown expires', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antialt-duplicate-alert-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 1_800_000_000_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const memberId = '60000000000000001';
    service.setAltConfig(guildId, { minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_alt', true, actorId);
    registerSecurityListeners(client);
    const emitJoin = () => client.emit(Events.GuildMemberAdd, {
      id: memberId, guild: { id: guildId },
      user: { id: memberId, bot: false, createdTimestamp: now - 2 * 3_600_000 }
    });
    emitJoin();
    emitJoin();
    let incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'new_account_joined');
    assert.equal(incidents.length, 1);
    assert.equal(JSON.parse(incidents[0].details_json).cooldownSeconds, 60);
    now += 60_001;
    emitJoin();
    incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'new_account_joined');
    assert.equal(incidents.length, 2);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test('anti-nuke severity escalates from high at threshold to critical during cooldown', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-severity-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    let now = 1_800_000_000_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 2, windowSeconds: 60 }, actorId);
    service.setModule(guildId, 'anti_nuke', true, actorId);
    registerSecurityListeners(client);
    let sequence = 0;
    const emitAudit = () => {
      sequence += 1;
      client.emit(Events.GuildAuditLogEntryCreate, {
        id: String(90000000000000000n + BigInt(sequence)),
        action: [AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete,
          AuditLogEvent.MemberBanAdd, AuditLogEvent.ChannelCreate][sequence - 1],
        executorId: actorId,
        targetId: String(70000000000000000n + BigInt(sequence))
      }, { id: guildId });
    };
    const incidents = () => service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'suspicious_admin_activity');

    emitAudit();
    emitAudit();
    let rows = incidents();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].severity, 'high');
    assert.equal(JSON.parse(rows[0].details_json).actionsInWindow, 2);

    emitAudit();
    emitAudit();
    rows = incidents();
    assert.equal(rows.length, 2,
      'critical escalation must be recorded even while the normal alert cooldown is active');
    assert.equal(rows[0].severity, 'critical',
      'listIncidents returns newest incidents first');
    assert.equal(JSON.parse(rows[0].details_json).actionsInWindow, 4);
    assert.equal(JSON.parse(rows[0].details_json).escalation, true);
    assert.equal(rows[0].actor_id, actorId);
    assert.equal(rows[1].severity, 'high');
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
