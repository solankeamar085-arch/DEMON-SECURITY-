import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from '../src/commands/loader.js';

const EXPECTED_COMMANDS = [
  'automod', 'avatar', 'backup', 'ban', 'botinfo', 'channelinfo',
  'community', 'embed', 'giveaway', 'goodbye', 'help', 'invites',
  'kick', 'lockdown', 'logs', 'modlog', 'permissions', 'ping',
  'purge', 'reactionrole', 'role', 'rolepanel', 'rules', 'scan',
  'security', 'servericon', 'serverinfo', 'setup', 'slowmode',
  'staff', 'starboard', 'temprole', 'ticket', 'timeout', 'unban',
  'untimeout', 'userinfo', 'verification', 'warn', 'warnconfig',
  'warnings', 'welcome'
].sort();

test('all command modules load with unique slash-command names', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();

  try {
    await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);
    assert.deepEqual([...client.commands.keys()].sort(), EXPECTED_COMMANDS);
    assert.equal(client.commands.size, 43);
    for (const [name, command] of client.commands) {
      assert.equal(command.data.name, name);
      assert.equal(typeof command.execute, 'function');
    }
  } finally {
    client.destroy();
  }
});
