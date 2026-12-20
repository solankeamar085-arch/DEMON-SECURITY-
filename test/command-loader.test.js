import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from '../src/commands/loader.js';
import { handlePrefixMessage } from '../src/commands/prefixRouter.js';
import { CATEGORY_COMMAND_MAP } from '../src/commands/categoryRouter.js';

const FLATTENED_CATEGORY_ALIASES = { embeds: 'embed', tickets: 'ticket' };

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

test('every mapped legacy command is reachable under its intended category', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();

  try {
    await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);

    for (const [category, names] of Object.entries(CATEGORY_COMMAND_MAP)) {
      const root = client.commands.get(category)?.data.toJSON();
      assert.ok(root, 'missing root category: ' + category);

      for (const name of names) {
        const legacy = client.legacyCommands.get(name);
        assert.ok(legacy, 'missing legacy command: ' + name);
        const legacyJson = legacy.data.toJSON();

        if ((name === category || FLATTENED_CATEGORY_ALIASES[category] === name) && (legacyJson.options || []).some(option => option.type === 1 || option.type === 2)) {
          for (const nested of legacyJson.options) {
            assert.ok(root.options.some(option => option.name === nested.name && option.type === nested.type),
              category + ' is missing direct action ' + nested.name);
          }
          continue;
        }

        const expectedType = (legacyJson.options || []).some(option => option.type === 1 || option.type === 2) ? 2 : 1;
        const routed = root.options.find(option => option.name === name);
        assert.ok(routed, category + ' is missing command ' + name);
        assert.equal(routed.type, expectedType, category + '/' + name + ' has the wrong route type');

        if (expectedType === 2) {
          const expectedActions = legacyJson.options.filter(option => option.type === 1 || option.type === 2);
          assert.deepEqual(
            routed.options.map(option => ({ name: option.name, type: option.type })),
            expectedActions.map(option => ({ name: option.name, type: option.type })),
            category + '/' + name + ' does not preserve its nested actions'
          );
        }
      }
    }

    for (const standalone of ['backup', 'rules', 'verification']) {
      assert.ok(client.commands.has(standalone), 'missing standalone command: ' + standalone);
    }
  } finally {
    client.destroy();
  }
});
