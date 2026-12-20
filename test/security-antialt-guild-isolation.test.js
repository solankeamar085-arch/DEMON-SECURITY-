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

test('anti-alt cooldowns are isolated between guilds for the same member ID', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antialt-guild-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  try {
    const now = 1_800_000_000_000;
    Date.now = () => now;
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';
    const memberId = '60000000000000001';

    for (const guildId of [guildA, guildB]) {
      service.setAltConfig(guildId, { minAccountAgeHours: 72 }, actorId);
      service.setModule(guildId, 'anti_alt', true, actorId);
    }
    registerSecurityListeners(client);

    for (const guildId of [guildA, guildB]) {
      client.emit(Events.GuildMemberAdd, {
        id: memberId,
        guild: { id: guildId },
        user: { id: memberId, bot: false, createdTimestamp: now - 2 * 3_600_000 }
      });
    }

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
        .filter(row => row.incident_type === 'new_account_joined');
      assert.equal(incidents.length, 1, `expected independent Anti-Alt alert in guild ${guildId}`);
      assert.equal(incidents[0].actor_id, memberId);
      assert.equal(JSON.parse(incidents[0].details_json).cooldownSeconds, 60);
    }
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
