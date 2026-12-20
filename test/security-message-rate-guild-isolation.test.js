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

test('mass-mention and spam cooldowns are isolated between guilds', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-message-rate-guild-isolation-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildA = '20000000000000001';
    const guildB = '40000000000000001';
    const actorId = '50000000000000001';
    const channelId = '60000000000000001';
    for (const guildId of [guildA, guildB]) {
      service.setModule(guildId, 'anti_mass_mention', true, actorId);
      service.setModule(guildId, 'anti_spam', true, actorId);
    }
    registerSecurityListeners(client);

    let messageNumber = 0;
    const emitMessage = guildId => {
      messageNumber += 1;
      client.emit(Events.MessageCreate, {
        guild: { id: guildId },
        guildId,
        author: { id: actorId, bot: false },
        member: null,
        channelId,
        id: String(70000000000000000n + BigInt(messageNumber)),
        content: 'repeat',
        mentions: { everyone: false, users: new Map([
          ['u1', {}], ['u2', {}], ['u3', {}], ['u4', {}], ['u5', {}]
        ]), roles: new Map() }
      });
    };

    for (let index = 0; index < 5; index += 1) emitMessage(guildA);
    for (let index = 0; index < 5; index += 1) emitMessage(guildB);

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 });
      for (const type of ['mass_mention_attempt', 'spam_pattern_detected']) {
        const matching = incidents.filter(row => row.incident_type === type);
        assert.equal(matching.length, 1, `expected one independent ${type} alert in guild ${guildId}`);
        assert.equal(matching[0].actor_id, actorId);
      }
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
