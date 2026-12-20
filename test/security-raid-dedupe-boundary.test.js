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

test('anti-raid duplicate join guard accepts the same member at the exact 10-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-raid-dedupe-boundary-'));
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
    const repeatedMemberId = '60000000000000001';
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 30, minAccountAgeHours: 72 }, actorId);
    service.setModule(guildId, 'anti_raid', true, actorId);
    registerSecurityListeners(client);

    const emitJoin = memberId => client.emit(Events.GuildMemberAdd, {
      id: memberId,
      guild: { id: guildId },
      user: { id: memberId, bot: false, createdTimestamp: now - 60_000 }
    });

    emitJoin(repeatedMemberId);
    now += 9_999;
    emitJoin(repeatedMemberId);
    emitJoin('60000000000000002');
    assert.equal(service.listIncidents(guildId, { status: 'all', limit: 10 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length, 0,
    'a duplicate inside the 10-second guard must not count');

    now += 1;
    emitJoin(repeatedMemberId);
    const raid = service.listIncidents(guildId, { status: 'all', limit: 10 })
      .find(row => row.incident_type === 'rapid_join_pattern');
    assert.ok(raid, 'the duplicate guard expires inclusively at 10 seconds');
    assert.equal(JSON.parse(raid.details_json).joinsInWindow, 3);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
