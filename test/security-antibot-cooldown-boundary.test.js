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

test('anti-bot duplicate alert cooldown expires at the exact 10-second boundary', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-antibot-cooldown-boundary-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    const client = new EventEmitter();
    client.database = db;
    const service = createSecurityService(db);
    const guildId = '20000000000000001';
    const botId = '50000000000000001';
    service.setModule(guildId, 'anti_bot', true, '90000000000000001');
    registerSecurityListeners(client);

    const emitJoin = () => client.emit(Events.GuildMemberAdd, {
      id: botId,
      guild: { id: guildId },
      user: { id: botId, bot: true, createdTimestamp: now - 86_400_000 },
      roles: { cache: new Map() }
    });

    emitJoin();
    now += 9_999;
    emitJoin();
    let incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'bot_joined');
    assert.equal(incidents.length, 1, 'repeat bot join event before cooldown expiry should be suppressed');

    now += 1;
    emitJoin();
    incidents = service.listIncidents(guildId, { status: 'all', limit: 20 })
      .filter(row => row.incident_type === 'bot_joined');
    assert.equal(incidents.length, 2, 'same bot should alert again at exact 10-second boundary');
    assert.ok(incidents.every(row => row.actor_id === botId));
  } finally {
    Date.now = originalNow;
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
