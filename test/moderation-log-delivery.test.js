import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import purgeCommand from '../src/commands/moderation/purge.js';
import slowmodeCommand from '../src/commands/moderation/slowmode.js';

function setupInteraction({ channel, guildId = '20000000000000001', actorId = '50000000000000001', amount = 3, seconds = 12 }) {
  const replies = [];
  const guild = {
    id: guildId,
    ownerId: actorId,
    members: { me: { permissionsIn: () => ({ has: () => true }) } }
  };
  const interaction = {
    guild,
    guildId,
    member: { id: actorId, guild, permissions: { has: () => false } },
    user: { id: actorId },
    channel,
    inGuild: () => true,
    options: {
      getInteger: () => amount
    },
    deferReply: async () => { interaction.deferred = true; },
    editReply: async content => { replies.push(content); return content; },
    reply: async payload => { replies.push(payload); return payload; }
  };
  return { interaction, replies, seconds };
}

test('purge reports deleted messages as successful when no moderation log channel is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-purge-log-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const channel = {
      id: '30000000000000001',
      bulkDelete: async () => ({ size: 3 })
    };
    const { interaction, replies } = setupInteraction({ channel });
    const warnings = [];
    await purgeCommand.execute(interaction, {
      database: db,
      logger: { warn: (...args) => warnings.push(args), error: () => {} }
    });
    assert.match(replies.at(-1), /Deleted \*\*3\*\*/);
    assert.equal(warnings.length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('slowmode reports the applied setting as successful when no moderation log channel is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-slowmode-log-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    let applied = null;
    const channel = {
      id: '30000000000000001',
      setRateLimitPerUser: async seconds => { applied = seconds; }
    };
    const { interaction, replies } = setupInteraction({ channel, seconds: 12 });
    interaction.options.getInteger = () => 12;
    await slowmodeCommand.execute(interaction, {
      database: db,
      logger: { warn: () => {}, error: () => {} }
    });
    assert.equal(applied, 12);
    assert.match(replies.at(-1).content, /Slowmode set to \*\*12 seconds\*\*/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
