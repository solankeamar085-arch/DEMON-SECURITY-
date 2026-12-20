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

test('anti-raid alert cooldown expires at the exact 60-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antiraid-cooldown-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    service.setModule(guildId, 'anti_raid', true, '90000000000000001');
    service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 30, minAccountAgeHours: 24 }, '90000000000000001');
    registerSecurityListeners(client);

    let sequence = 0;
    const emitThreeJoins = () => {
      for (let i = 0; i < 3; i += 1) {
        sequence += 1;
        const memberId = String(50000000000000000n + BigInt(sequence));
        client.emit(Events.GuildMemberAdd, {
          id: memberId,
          guild: { id: guildId },
          user: { id: memberId, bot: false, createdTimestamp: now - 48 * 3_600_000 },
          roles: { cache: new Map() }
        });
      }
    };

    emitThreeJoins();
    const countIncidents = () => service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'rapid_join_pattern').length;
    assert.equal(countIncidents(), 1, 'first threshold crossing should alert');

    now += 59_999;
    emitThreeJoins();
    assert.equal(countIncidents(), 1, 'raid alert inside 60-second cooldown should be suppressed');

    now += 1;
    emitThreeJoins();
    assert.equal(countIncidents(), 2, 'raid alert should be allowed at exact 60-second boundary');
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
