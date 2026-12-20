import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Events } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createSecurityService } from '../src/services/security.js';
import { registerSecurityListeners } from '../src/services/securityListeners.js';

test('anti-raid join dedupe and alert cooldown are scoped to each guild', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antiraid-guild-scope-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const members = ['50000000000000001', '50000000000000002', '50000000000000003'];
    for (const guildId of [guildA, guildB]) {
      service.setModule(guildId, 'anti_raid', true, '90000000000000001');
      service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 30, minAccountAgeHours: 24 }, '90000000000000001');
    }
    registerSecurityListeners(client);

    const emitJoin = (guildId, memberId) => client.emit(Events.GuildMemberAdd, {
      id: memberId,
      guild: { id: guildId },
      user: { id: memberId, bot: false, createdTimestamp: now - 48 * 3_600_000 },
      roles: { cache: new Map() }
    });

    for (const memberId of members) emitJoin(guildA, memberId);
    let incidentsA = service.listIncidents(guildA, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidentsA.length, 1, 'guild A should reach its own raid threshold');

    for (const memberId of members) emitJoin(guildB, memberId);
    const incidentsB = service.listIncidents(guildB, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidentsB.length, 1, 'guild B should reach its own raid threshold independently');
    incidentsA = service.listIncidents(guildA, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern');
    assert.equal(incidentsA.length, 1, 'guild B activity must not create duplicate guild A alerts');
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
