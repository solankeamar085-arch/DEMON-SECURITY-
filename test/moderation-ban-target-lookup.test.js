import test from 'node:test';
import assert from 'node:assert/strict';
import banCommand from '../src/commands/moderation/ban.js';

test('ban command fails closed when target membership lookup has an uncertain error', async () => {
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const targetId = '30000000000000001';
  const replies = [];
  let banAttempts = 0;
  const guild = {
    id: guildId,
    ownerId: actorId,
    members: {
      fetch: async () => {
        const error = new Error('temporary Discord API failure');
        error.code = 500;
        error.status = 500;
        throw error;
      },
      ban: async () => { banAttempts += 1; }
    }
  };
  const interaction = {
    inGuild: () => true,
    guildId,
    guild,
    user: { id: actorId },
    options: {
      getUser: () => ({ id: targetId }),
      getString: () => 'Test reason',
      getInteger: () => 0
    },
    reply: async payload => { replies.push(payload); return payload; },
    deferReply: async () => { throw new Error('must not defer when membership lookup is uncertain'); }
  };
  const logger = { warn: () => {}, error: () => {} };

  await banCommand.execute(interaction, { database: {}, logger });

  assert.equal(banAttempts, 0);
  assert.match(replies[0].content, /could not verify/i);
  assert.match(replies[0].content, /no ban was attempted/i);
});
