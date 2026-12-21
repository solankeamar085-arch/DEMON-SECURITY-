import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { handlePrefixMessage } from '../src/commands/prefixRouter.js';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const category of ['backup', 'rules', 'verification']) {
  test('prefix router preserves the first subcommand for ' + category, async () => {
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.legacyCommands = new Collection();
    let received = null;
    const data = new SlashCommandBuilder()
      .setName(category)
      .setDescription('Test standalone category')
      .addSubcommand(option => option.setName('create').setDescription('Test action'));
    client.legacyCommands.set(category, {
      data,
      async execute(interaction) {
        received = interaction.options.getSubcommand();
      }
    });
    const guild = { id: '20000000000000001' };
    const message = {
      content: 'd!' + category + ' create',
      guild,
      guildId: guild.id,
      client,
      author: { id: '30000000000000001', bot: false },
      member: { permissions: new PermissionsBitField(0n) },
      channel: { id: '40000000000000001' },
      channelId: '40000000000000001',
      createdTimestamp: Date.now(),
      attachments: new Collection(),
      async reply() { return {}; }
    };
    try {
      await handlePrefixMessage(message, client, 'd!');
      assert.equal(received, 'create');
    } finally {
      client.destroy();
    }
  });
}


test('prefix set accepts delegated High Staff without native ManageGuild', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-prefix-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  try {
    client.database = db;
    const guild = { id: '20000000000000001', ownerId: '30000000000000001' };
    const roleId = '40000000000000001';
    createRoleService(db).grantStaff({ guildId: guild.id, subjectId: roleId, grantType: 'role', level: 'high', actorId: guild.ownerId });
    let reply = null;
    const message = {
      content: 'd!prefix set ?!', guild, guildId: guild.id,
      member: { id: '50000000000000001', guild, roles: { cache: new Map([[roleId, {}]]) }, permissions: new PermissionsBitField(0n) },
      async reply(value) { reply = value; return {}; }
    };
    await handlePrefixMessage(message, client, 'd!');
    assert.match(reply, /Prefix updated to/);
    assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(guild.id).prefix, '?!');
  } finally {
    client.destroy(); db.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test('prefix set safely rejects direct-message context', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  let reply = null;
  try {
    await handlePrefixMessage({ content: 'd!prefix set ?', guild: null, member: null, async reply(value) { reply = value; return {}; } }, client, 'd!');
    assert.match(reply, /Manage Server permission required/);
  } finally { client.destroy(); }
});
