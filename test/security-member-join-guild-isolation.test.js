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

test('anti-bot duplicate-join cooldowns are isolated between guilds', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-guild-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';
    const botId = '60000000000000001';

    for (const guildId of [guildA, guildB]) {
      service.setModule(guildId, 'anti_bot', true, actorId);
    }
    registerSecurityListeners(client);

    for (const guildId of [guildA, guildB]) {
      client.emit(Events.GuildMemberAdd, {
        id: botId,
        guild: { id: guildId },
        user: { id: botId, bot: true, createdTimestamp: Date.now() - 30 * 86_400_000 }
      });
    }

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
        .filter(row => row.incident_type === 'bot_joined');
      assert.equal(incidents.length, 1, `expected an independent Anti-Bot alert in guild ${guildId}`);
      assert.equal(incidents[0].actor_id, botId);
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('anti-raid join windows and alert cooldowns are isolated between guilds', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antiraid-guild-isolation-'));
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
    const memberIds = ['60000000000000001', '60000000000000002', '60000000000000003'];

    for (const guildId of [guildA, guildB]) {
      service.setRaidConfig(guildId, { threshold: 3, windowSeconds: 10, minAccountAgeHours: 168 }, actorId);
      service.setModule(guildId, 'anti_raid', true, actorId);
    }
    registerSecurityListeners(client);

    for (const guildId of [guildA, guildB]) {
      for (const memberId of memberIds) {
        client.emit(Events.GuildMemberAdd, {
          id: memberId,
          guild: { id: guildId },
          user: { id: memberId, bot: false, createdTimestamp: now - 200 * 3_600_000 }
        });
      }
    }

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 10 })
        .filter(row => row.incident_type === 'rapid_join_pattern');
      assert.equal(incidents.length, 1, `expected an independent Anti-Raid alert in guild ${guildId}`);
      assert.equal(JSON.parse(incidents[0].details_json).joinsInWindow, 3);
    }
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
