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

test('mass-mention cooldown and spam window aggregate across channels per guild member', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-message-cross-channel-'));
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
    service.setModule(guildId, 'anti_spam', true, actorId);
    registerSecurityListeners(client);

    let messageNumber = 0;
    const emit = channelId => {
      messageNumber += 1;
      client.emit(Events.MessageCreate, {
        guild: { id: guildId }, guildId,
        author: { id: actorId, bot: false }, member: null,
        channelId,
        id: String(70000000000000000n + BigInt(messageNumber)),
        content: 'repeated content',
        mentions: { everyone: false, users: new Map([
          ['u1', {}], ['u2', {}], ['u3', {}], ['u4', {}], ['u5', {}]
        ]), roles: new Map() }
      });
    };

    emit('60000000000000001');
    emit('60000000000000002');
    emit('60000000000000001');
    emit('60000000000000002');
    emit('60000000000000001');

    const incidents = service.listIncidents(guildId, { status: 'all', limit: 20 });
    const mentionAlerts = incidents.filter(row => row.incident_type === 'mass_mention_attempt');
    const spamAlerts = incidents.filter(row => row.incident_type === 'spam_pattern_detected');
    assert.equal(mentionAlerts.length, 1, 'mass-mention cooldown should be per member across channels');
    assert.equal(spamAlerts.length, 1, 'spam window should aggregate messages across channels');
    assert.equal(mentionAlerts[0].actor_id, actorId);
    assert.equal(spamAlerts[0].actor_id, actorId);
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
