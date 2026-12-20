import test from 'node:test';
import assert from 'node:assert/strict';
import { hasGuildPermission, hasInteractionPermission, getStaffLevel } from '../src/services/access.js';

function makeMember(id, roleIds = []) {
  return {
    id,
    guild: { id: '20000000000000001', ownerId: '10000000000000001' },
    permissions: { has: required => required.every(() => false) },
    roles: { cache: new Map(roleIds.map(roleId => [roleId, {}])) }
  };
}
function database(rows) {
  return { prepare: () => ({ all: () => rows }) };
}

test('moderator staff grant can use moderation permissions but not server configuration', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'moderator' }]);
  assert.equal(hasGuildPermission(member, 'BanMembers', db), true);
  assert.equal(hasGuildPermission(member, 'ModerateMembers', db), true);
  assert.equal(hasGuildPermission(member, 'ManageGuild', db), false);
});
test('high staff can manage guild and moderation but never receives Administrator', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'high' }]);
  assert.equal(hasGuildPermission(member, 'ManageGuild', db), true);
  assert.equal(hasGuildPermission(member, 'ManageMessages', db), true);
  assert.equal(hasGuildPermission(member, 'Administrator', db), false);
});
test('support grant does not bypass Discord permission checks', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: member.id, grant_type: 'user', access_level: 'support' }]);
  assert.equal(getStaffLevel(member, db), 'support');
  assert.equal(hasGuildPermission(member, 'BanMembers', db), false);
});
test('matching role grant resolves staff level', () => {
  const member = makeMember('30000000000000001', ['40000000000000001']);
  const db = database([{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'moderator' }]);
  assert.equal(getStaffLevel(member, db), 'moderator');
});

test('interaction permission helper normalizes raw Discord member role arrays for delegated staff', () => {
  const member = makeMember('30000000000000001');
  const db = database([{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'high' }]);
  const interaction = {
    user: { id: member.id },
    guild: member.guild,
    member: { roles: ['40000000000000001'], permissions: '0' },
    memberPermissions: { has: () => false }
  };
  assert.equal(hasInteractionPermission(interaction, 'ManageGuild', db), true);
  assert.equal(hasInteractionPermission(interaction, 'ManageMessages', db), true);
  assert.equal(hasInteractionPermission(interaction, 'Administrator', db), false);
});
