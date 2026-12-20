import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { handlePrefixMessage } from '../src/commands/prefixRouter.js';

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
