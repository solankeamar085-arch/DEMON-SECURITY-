import test from 'node:test';
import assert from 'node:assert/strict';
import { requireGuildAccess } from '../src/services/access.js';

const guildId = '20000000000000001';
const actorId = '30000000000000001';
const targetId = '40000000000000001';
const botId = '50000000000000001';

function fullMember(id, position, ownerId = '60000000000000001') {
  return {
    id,
    guild: { id: guildId, ownerId },
    permissions: { has: () => id === actorId },
    roles: { highest: { position, comparePositionTo: other => position - other.position } }
  };
}

test('target access resolves raw interaction member and bot hierarchy before allowing action', async () => {
  const actor = fullMember(actorId, 10);
  const target = fullMember(targetId, 5);
  const bot = fullMember(botId, 20);
  const replies = [];
  const guild = {
    id: guildId,
    ownerId: '60000000000000001',
    members: {
      me: { id: botId, permissions: { has: () => true } },
      fetch: async id => id === actorId ? actor : target,
      fetchMe: async () => bot
    }
  };
  const interaction = {
    guild, user: { id: actorId },
    member: { id: actorId, guild, permissions: { has: () => true }, roles: [targetId] },
    reply: async payload => { replies.push(payload); }
  };
  const allowed = await requireGuildAccess(interaction, { permissions: 'BanMembers', target });
  assert.equal(allowed, true);
  assert.equal(replies.length, 0);
});

test('target access fails closed when bot role hierarchy is below target', async () => {
  const actor = fullMember(actorId, 20, actorId);
  const target = fullMember(targetId, 15);
  const bot = fullMember(botId, 12);
  const replies = [];
  const guild = {
    id: guildId,
    ownerId: '60000000000000001',
    members: {
      me: { id: botId, permissions: { has: () => true } },
      fetch: async () => actor,
      fetchMe: async () => bot
    }
  };
  const interaction = {
    guild, user: { id: actorId },
    member: { id: actorId, guild, permissions: { has: () => true }, roles: [targetId] },
    reply: async payload => { replies.push(payload); }
  };
  const allowed = await requireGuildAccess(interaction, { permissions: 'BanMembers', target });
  assert.equal(allowed, false);
  assert.match(replies[0].content, /move the bot role above/i);
});

test('target access fails closed when bot hierarchy cannot be resolved', async () => {
  const actor = fullMember(actorId, 10);
  const target = fullMember(targetId, 5);
  const replies = [];
  const guild = {
    id: guildId,
    ownerId: '60000000000000001',
    members: {
      me: null,
      fetch: async () => actor,
      fetchMe: async () => { throw new Error('temporary Discord API failure'); }
    }
  };
  const interaction = {
    guild, user: { id: actorId },
    member: { id: actorId, guild, permissions: { has: () => true }, roles: [targetId] },
    reply: async payload => { replies.push(payload); }
  };
  const allowed = await requireGuildAccess(interaction, { permissions: 'BanMembers', target });
  assert.equal(allowed, false);
  assert.match(replies[0].content, /could not verify its role hierarchy/i);
});
