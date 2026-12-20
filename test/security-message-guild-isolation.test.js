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

test('message detector cooldowns are isolated between guilds for the same member and channel IDs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-message-guild-isolation-'));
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
      service.setModule(guildId, 'anti_everyone', true, actorId);
      service.setModule(guildId, 'anti_link', true, actorId);
      service.setModule(guildId, 'anti_phishing', true, actorId);
    }
    registerSecurityListeners(client);

    const emitMessage = (guildId, messageId) => {
      client.emit(Events.MessageCreate, {
        guild: { id: guildId },
        guildId,
        author: { id: actorId, bot: false },
        member: null,
        channelId,
        id: messageId,
        content: 'Important https://discord-gift.example/claim',
        mentions: { everyone: true, users: new Map(), roles: new Map() }
      });
    };

    emitMessage(guildA, '70000000000000001');
    emitMessage(guildB, '70000000000000002');

    for (const guildId of [guildA, guildB]) {
      const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 });
      for (const type of ['mass_ping_attempt', 'link_posted', 'suspected_phishing_link']) {
        const matching = incidents.filter(row => row.incident_type === type);
        assert.equal(matching.length, 1, `expected one independent ${type} alert in guild ${guildId}`);
        assert.equal(matching[0].actor_id, actorId);
        assert.equal(JSON.parse(matching[0].details_json).channelId, channelId);
      }
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
