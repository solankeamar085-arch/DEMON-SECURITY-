import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createMemberMessageService, renderMemberTemplate, buildMemberMessage } from '../src/services/memberMessages.js';
import welcomeCommand from '../src/commands/general/welcome.js';
import goodbyeCommand from '../src/commands/general/goodbye.js';
import { buildMemberMessagePanel } from '../src/services/memberMessagePanel.js';

test('welcome and goodbye settings remain isolated by guild and type', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-member-messages-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const service = createMemberMessageService(db);
    service.set({ guildId: '20000000000000001', type: 'welcome', channelId: '30000000000000001', template: 'Hello {user}', bannerUrl: null, actorId: '40000000000000001' });
    service.set({ guildId: '20000000000000001', type: 'goodbye', channelId: '30000000000000002', template: 'Bye {username}', bannerUrl: 'https://cdn.example/banner.png', actorId: '40000000000000001' });
    assert.equal(service.get('20000000000000001', 'welcome').template, 'Hello {user}');
    assert.equal(service.get('20000000000000001', 'goodbye').banner_url, 'https://cdn.example/banner.png');
    assert.equal(service.get('90000000000000001', 'welcome'), null);
    assert.equal(service.disable('20000000000000001', 'welcome', '40000000000000001'), true);
    assert.equal(service.get('20000000000000001', 'welcome').enabled, 0);
    assert.equal(service.enable('20000000000000001', 'welcome', '40000000000000001'), true);
    assert.equal(service.get('20000000000000001', 'welcome').enabled, 1);

    service.set({ guildId: '20000000000000001', type: 'goodbye', channelId: '30000000000000003', actorId: '40000000000000001' });
    assert.equal(service.get('20000000000000001', 'goodbye').banner_url, 'https://cdn.example/banner.png', 'editing the channel must preserve the banner');
    service.set({ guildId: '20000000000000001', type: 'goodbye', channelId: '30000000000000003', bannerUrl: null, actorId: '40000000000000001' });
    assert.equal(service.get('20000000000000001', 'goodbye').banner_url, null, 'an explicit null clears the banner');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('member template supports documented placeholders', () => {
  const member = {
    id: '1',
    user: { id: '1', username: 'Member', createdAt: new Date('2020-01-01T00:00:00Z'), displayAvatarURL: () => 'https://cdn.example/avatar.png' },
    guild: { id: '2', name: 'Test Server', memberCount: 42 },
    joinedAt: new Date('2024-01-01T00:00:00Z')
  };
  assert.equal(renderMemberTemplate('Hi {username} in {server} #{member_count}/{memberCount}/{memberNumber}', member), 'Hi Member in Test Server #42/42/42');
  assert.match(renderMemberTemplate('ID {userId}; created {createdAt}; joined {joinedAt}', member), /ID 1; created .*; joined .*/);
});

test('member avatar and uploaded banner remain separate and templates cannot ping', () => {
  const member = {
    id: '1',
    user: { id: '1', username: 'Member', createdAt: new Date('2020-01-01T00:00:00Z'), displayAvatarURL: () => 'https://cdn.example/avatar.png' },
    guild: { id: '2', name: 'Test Server', memberCount: 42 },
    joinedAt: new Date('2024-01-01T00:00:00Z')
  };
  const payload = buildMemberMessage(member, { template: 'Welcome {user} @everyone', banner_url: 'https://cdn.example/banner.png' }, 'welcome');
  const embed = payload.embeds[0].toJSON();
  assert.equal(embed.thumbnail.url, 'https://cdn.example/avatar.png');
  assert.equal(embed.image.url, 'https://cdn.example/banner.png');
  assert.deepEqual(payload.allowedMentions, { parse: [], users: [], roles: [] });
});

test('welcome and goodbye setup commands open standalone panels without slash options', () => {
  for (const command of [welcomeCommand, goodbyeCommand]) {
    const setup = command.data.toJSON().options.find(option => option.name === 'setup');
    assert.ok(setup, 'setup subcommand exists');
    assert.deepEqual(setup.options || [], [], 'setup must not request channel or message options');
  }
});

test('welcome and goodbye panels expose only their own feature controls', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-member-panels-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const interaction = { guildId: '20000000000000001', guild: { name: 'Test Server' } };
    const client = { database: db };
    for (const type of ['welcome', 'goodbye']) {
      const panel = buildMemberMessagePanel(interaction, client, type);
      assert.equal(panel.ephemeral, true);
      assert.match(panel.embeds[0].data.title, new RegExp(type === 'welcome' ? 'Welcome Control Center' : 'Goodbye Control Center'));
      const ids = panel.components.flatMap(row => row.components.map(component => component.data.custom_id));
      assert.ok(ids.includes('demon:memberpanel:' + type + ':channel'));
      assert.ok(ids.includes('demon:memberpanel:' + type + ':message'));
      assert.ok(ids.includes('demon:memberpanel:' + type + ':preview'));
      assert.ok(ids.every(id => id.includes(':' + type + ':')), 'controls must not mix features');
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('member message delivery revalidates channel guild, type and bot permissions at runtime', async () => {
  const { sendMemberMessage } = await import('../src/services/memberMessages.js');
  const dir = mkdtempSync(join(tmpdir(), 'demon-member-delivery-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    createMemberMessageService(db).set({
      guildId: '20000000000000001', type: 'welcome',
      channelId: '30000000000000001', template: 'Hi {user}',
      actorId: '40000000000000001'
    });
    let sent = 0;
    const member = {
      user: { id: '50000000000000001', username: 'Member', displayAvatarURL: () => 'https://cdn.example/avatar.png' },
      guild: {
        id: '20000000000000001', name: 'Test Server', memberCount: 2,
        members: { fetchMe: async () => ({ id: 'bot' }) },
        channels: { fetch: async () => ({
          id: '30000000000000001', type: 0,
          guild: { id: '20000000000000001' },
          permissionsFor: () => ({ has: () => false }),
          send: async () => { sent++; }
        }) }
      }
    };
    const warnings = [];
    const client = { database: db, logger: { warn: (...args) => warnings.push(args) } };
    assert.equal(await sendMemberMessage(client, member, 'welcome'), false);
    assert.equal(sent, 0);
    assert.equal(warnings.length, 1);

    member.guild.channels.fetch = async () => ({
      id: '30000000000000001', type: 0,
      guild: { id: '20000000000000002' },
      permissionsFor: () => ({ has: () => true }),
      send: async () => { sent++; }
    });
    assert.equal(await sendMemberMessage(client, member, 'welcome'), false);
    assert.equal(sent, 0);

    member.guild.channels.fetch = async () => ({
      id: '30000000000000001', type: 0,
      guild: { id: '20000000000000001' },
      permissionsFor: () => ({ has: () => true }),
      send: async () => { sent++; }
    });
    assert.equal(await sendMemberMessage(client, member, 'welcome'), true);
    assert.equal(sent, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('member message listener delivery catches database configuration lookup failures', async () => {
  const { sendMemberMessage } = await import('../src/services/memberMessages.js');
  const warnings = [];
  const client = {
    database: { prepare() { throw new Error('database unavailable'); } },
    logger: { warn: (...args) => warnings.push(args) }
  };
  const member = { id: '50000000000000001', guild: { id: '20000000000000001' } };
  assert.equal(await sendMemberMessage(client, member, 'welcome'), false);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'Member message delivery failed');
});
