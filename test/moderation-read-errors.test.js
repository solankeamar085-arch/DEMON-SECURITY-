import test from 'node:test';
import assert from 'node:assert/strict';
import warnconfig from '../src/commands/moderation/warnconfig.js';
import warnings from '../src/commands/moderation/warnings.js';

function interactionFor(commandName) {
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const replies = [];
  const database = { prepare: () => { throw new Error('private database failure'); } };
  const guild = { id: guildId, ownerId: actorId };
  return {
    replies,
    interaction: {
      inGuild: () => true,
      guildId,
      guild,
      member: { id: actorId, guild, permissions: { has: () => true } },
      user: { id: actorId },
      client: { database },
      options: {
        getSubcommand: () => 'status',
        getUser: () => ({ id: '30000000000000001', tag: 'Member#0001' })
      },
      reply: async payload => { replies.push(payload); return payload; }
    },
    client: { database, logger: { error: () => {} } }
  };
}

test('warnconfig status hides database read failures', async () => {
  const fixture = interactionFor('warnconfig');
  await warnconfig.execute(fixture.interaction, fixture.client);
  assert.match(fixture.replies[0].content, /internal error/i);
  assert.doesNotMatch(fixture.replies[0].content, /private database failure/i);
});

test('warnings history hides database read failures', async () => {
  const fixture = interactionFor('warnings');
  await warnings.execute(fixture.interaction, fixture.client);
  assert.match(fixture.replies[0].content, /internal error/i);
  assert.doesNotMatch(fixture.replies[0].content, /private database failure/i);
});
