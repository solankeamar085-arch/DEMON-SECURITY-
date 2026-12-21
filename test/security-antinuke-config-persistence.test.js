import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';

test('Anti-Nuke configuration and enabled state survive a database restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-config-restart-'));
  const databasePath = join(directory, 'test.sqlite');
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  let db = createDatabase(databasePath);
  try {
    const firstService = createSecurityService(db);
    const expected = { threshold: 7, windowSeconds: 45 };
    firstService.setNukeConfig(guildId, expected, actorId);
    firstService.setModule(guildId, 'anti_nuke', true, actorId);
    db.close();

    db = createDatabase(databasePath);
    const restartedService = createSecurityService(db);
    assert.deepEqual(restartedService.getNukeConfig(guildId), expected);
    assert.equal(restartedService.isEnabled(guildId, 'anti_nuke'), true);
  } finally {
    if (db.open) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('malformed saved Anti-Nuke configuration safely falls back to defaults', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-config-invalid-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    db.prepare("UPDATE guild_module_settings SET config_json=? WHERE guild_id=? AND module_key='anti_nuke'")
      .run('{not-json', guildId);
    assert.deepEqual(service.getNukeConfig(guildId), { threshold: 5, windowSeconds: 10 });
    assert.equal(service.isEnabled(guildId, 'anti_nuke'), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('out-of-range saved Anti-Nuke values fall back independently without affecting module state', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-nuke-config-range-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setModule(guildId, 'anti_nuke', true, actorId);
    db.prepare("UPDATE guild_module_settings SET config_json=? WHERE guild_id=? AND module_key='anti_nuke'")
      .run(JSON.stringify({ threshold: 99, windowSeconds: 30 }), guildId);
    assert.deepEqual(service.getNukeConfig(guildId), { threshold: 5, windowSeconds: 30 });
    assert.equal(service.isEnabled(guildId, 'anti_nuke'), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('literal null and non-object saved security configs recover safely', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-security-config-null-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    service.setNukeConfig(guildId, { threshold: 7, windowSeconds: 45 }, actorId);
    service.setRaidConfig(guildId, { threshold: 12, windowSeconds: 30, minAccountAgeHours: 96 }, actorId);
    service.setAltConfig(guildId, { minAccountAgeHours: 240 }, actorId);

    db.prepare("UPDATE guild_module_settings SET config_json='null' WHERE guild_id=? AND module_key IN ('anti_nuke','anti_raid','anti_alt')").run(guildId);

    assert.deepEqual(service.getNukeConfig(guildId), { threshold: 5, windowSeconds: 10 });
    assert.deepEqual(service.getRaidConfig(guildId), { threshold: 8, windowSeconds: 10, minAccountAgeHours: 168 });
    // Legacy Anti-Alt fallback remains safe when its own saved JSON is not an object.
    assert.deepEqual(service.getAltConfig(guildId), { minAccountAgeHours: 168 });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
