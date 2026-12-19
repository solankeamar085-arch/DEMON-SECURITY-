import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from '../src/commands/loader.js';

test('general command modules load with unique names', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();
  await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);
  assert.deepEqual([...client.commands.keys()].sort(), ['botinfo', 'help', 'ping']);
  client.destroy();
});
