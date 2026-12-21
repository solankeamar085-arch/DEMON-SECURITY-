import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createModerationService } from '../src/services/moderation.js';
import modlogCommand from '../src/commands/moderation/modlog.js';

test('pending moderation case list is guild-scoped, bounded and newest-first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-pending-cases-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const service = createModerationService(db);
    const guildA = '20000000000000001';
    const guildB = '20000000000000002';
    const actor = '50000000000000001';
    const target = '30000000000000001';
    const first = service.beginCase({ guildId: guildA, action: 'ban', targetId: target, moderatorId: actor, reason: 'first' });
    const second = service.beginCase({ guildId: guildA, action: 'kick', targetId: target, moderatorId: actor, reason: 'second' });
    service.beginCase({ guildId: guildB, action: 'timeout', targetId: target, moderatorId: actor, reason: 'other guild' });
    service.completeCase(guildA, first, actor);
    const rows = service.listPendingCases(guildA, 25);
    assert.deepEqual(rows.map(row => row.case_number), [second]);
    assert.equal(service.listPendingCases(guildB, 25).length, 1);
    assert.deepEqual(service.listPendingCases('invalid', 25), []);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('modlog pending review requires Manage Server and shows pending cases privately', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-pending-modlog-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const targetId = '30000000000000001';
    createModerationService(db).beginCase({ guildId, action: 'ban', targetId, moderatorId: actorId, reason: 'Review outcome' });
    const replies = [];
    const guild = { id: guildId, ownerId: actorId };
    const interaction = {
      guild,
      guildId,
      member: { id: actorId, guild, permissions: { has: () => false } },
      user: { id: actorId },
      inGuild: () => true,
      options: {
        getBoolean: () => true,
        getInteger: () => null,
        getUser: () => null
      },
      reply: async payload => { replies.push(payload); return payload; }
    };
    await modlogCommand.execute(interaction, { database: db });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].ephemeral, true);
    assert.match(replies[0].embeds[0].data.title, /Pending Moderation Cases/);
    assert.match(replies[0].embeds[0].data.description, /Review outcome/);

    const denied = [];
    const nonOwnerGuild = { id: guildId, ownerId: '50000000000000009' };
    const ordinary = {
      ...interaction,
      guild: nonOwnerGuild,
      member: { id: actorId, guild: nonOwnerGuild, permissions: { has: () => false } },
      reply: async payload => { denied.push(payload); return payload; }
    };
    await modlogCommand.execute(ordinary, { database: db });
    assert.match(denied[0].content, /required server permission/i);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
