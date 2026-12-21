import test from 'node:test';
import assert from 'node:assert/strict';
import kick from '../src/commands/moderation/kick.js';
import timeout from '../src/commands/moderation/timeout.js';
import untimeout from '../src/commands/moderation/untimeout.js';
import unban from '../src/commands/moderation/unban.js';

function base({ memberLookup, banLookup } = {}) {
  const guildId = '20000000000000001';
  const actorId = '50000000000000001';
  const replies = [];
  const edits = [];
  const guild = {
    id: guildId,
    ownerId: actorId,
    members: { fetch: memberLookup || (async () => { throw Object.assign(new Error('network unavailable'), { code: 'ECONNRESET' }); }) },
    bans: { fetch: banLookup || (async () => { throw Object.assign(new Error('network unavailable'), { code: 'ECONNRESET' }); }) }
  };
  const interaction = {
    inGuild: () => true,
    guildId,
    guild,
    user: { id: actorId },
    member: { id: actorId, guild, permissions: { has: () => true } },
    options: {
      getUser: () => ({ id: '30000000000000001' }),
      getString: (_name, required) => required ? '30000000000000001' : 'Test reason',
      getInteger: () => 5
    },
    reply: async payload => { replies.push(payload); return payload; },
    deferReply: async () => {},
    editReply: async payload => { edits.push(payload); return payload; }
  };
  return { interaction, replies, edits, client: { logger: { warn: () => {}, error: () => {} }, database: {} } };
}

for (const [name, command] of [['kick', kick], ['timeout', timeout], ['untimeout', untimeout]]) {
  test(name + ' fails closed when Discord member lookup has a transient error', async () => {
    const f = base();
    await command.execute(f.interaction, f.client);
    assert.match(f.replies[0].content, /could not verify that member/i);
    assert.doesNotMatch(f.replies[0].content, /not currently a member/i);
  });
}

test('unban fails closed when Discord ban lookup has a transient error', async () => {
  const f = base();
  await unban.execute(f.interaction, f.client);
  assert.match(f.edits[0], /could not verify that ban/i);
  assert.doesNotMatch(f.edits[0], /not currently banned/i);
});

test('unban reports absent ban only for Discord Unknown Ban', async () => {
  const f = base({ banLookup: async () => { throw Object.assign(new Error('unknown ban'), { code: 10026 }); } });
  await unban.execute(f.interaction, f.client);
  assert.match(f.edits[0], /not currently banned/i);
});
