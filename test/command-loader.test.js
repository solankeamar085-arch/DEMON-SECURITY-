import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from '../src/commands/loader.js';
import { handlePrefixMessage } from '../src/commands/prefixRouter.js';

const EXPECTED_CATEGORIES = [
  'backup', 'community', 'embeds', 'general', 'moderation', 'roles',
  'rules', 'security', 'tickets', 'utility', 'verification', 'welcome'
].sort();

test('all legacy modules are preserved behind category slash commands', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();

  try {
    await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);
    assert.deepEqual([...client.commands.keys()].sort(), EXPECTED_CATEGORIES);
    assert.equal(client.commands.size, EXPECTED_CATEGORIES.length);
    assert.equal(client.legacyCommands.size, 43);
    assert.equal(typeof handlePrefixMessage, 'function');
    for (const category of ['moderation', 'roles', 'community', 'security', 'general', 'welcome', 'utility', 'embeds', 'tickets']) {
      assert.ok(client.commands.has(category), 'missing category: ' + category);
      assert.ok(client.commands.get(category).data.toJSON().options.length > 0, 'empty category: ' + category);
    }

    for (const [name, command] of client.commands) {
      assert.equal(command.data.name, name);
      assert.equal(typeof command.execute, 'function');
      const json = command.data.toJSON();
      assert.equal(json.name, name);
      assert.ok(Array.isArray(json.options) || ['backup', 'rules', 'verification'].includes(name));
      assert.ok((json.options || []).length <= 25, name + ' exceeds Discord option limits');
    }

    for (const [name, command] of client.legacyCommands) {
      assert.equal(command.data.name, name);
      assert.equal(typeof command.execute, 'function');
    }
  } finally {
    client.destroy();
  }
});
