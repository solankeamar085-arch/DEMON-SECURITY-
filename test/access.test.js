import test from 'node:test';
import assert from 'node:assert/strict';
import { getAccessFailure, hasGuildPermission, canManageTarget } from '../src/services/access.js';

function member({ id, ownerId = '10000000000000001', guildId = '20000000000000001', perms = [], position = 1 } = {}) {
  return {
    id,
    guild: { id: guildId, ownerId },
    permissions: { has: required => required.every(p => perms.includes(p)) },
    roles: { highest: { position, comparePositionTo: other => position - other.position } }
  };
}

test('server owner bypasses permission flag checks', () => {
  assert.equal(hasGuildPermission(member({ id: '10000000000000001' }), 'ManageGuild'), true);
});

test('ordinary member must hold every required permission', () => {
  const user = member({ id: '30000000000000001', perms: ['BanMembers'] });
  assert.equal(hasGuildPermission(user, ['BanMembers', 'ManageGuild']), false);
});

test('target management respects self, ownership and role hierarchy', () => {
  const actor = member({ id: '30000000000000001', position: 5 });
  assert.equal(canManageTarget(actor, member({ id: actor.id, position: 1 })), false);
  assert.equal(canManageTarget(actor, member({ id: '10000000000000001', position: 1 })), false);
  assert.equal(canManageTarget(actor, member({ id: '40000000000000001', position: 4 })), true);
  assert.equal(canManageTarget(actor, member({ id: '50000000000000001', position: 6 })), false);
});

test('access guard explains missing permissions', () => {
  const failure = getAccessFailure({
    member: member({ id: '30000000000000001' }),
    permissions: 'BanMembers'
  });
  assert.match(failure, /required server permission/i);
});
