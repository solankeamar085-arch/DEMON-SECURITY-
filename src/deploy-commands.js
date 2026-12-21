import { REST, Routes, Client, Collection, GatewayIntentBits } from 'discord.js';
import { config } from './config.js';
import { loadCommands } from './commands/loader.js';
import { once } from 'node:events';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();

function commandRouteTree(command) {
  return {
    name: command.name,
    options: (command.options || [])
      .filter(option => option.type === 1 || option.type === 2)
      .map(option => ({
        name: option.name,
        type: option.type,
        options: option.type === 2
          ? (option.options || []).filter(child => child.type === 1).map(child => ({ name: child.name, type: child.type }))
          : []
      }))
  };
}

function commandPaths(command) {
  const root = '/' + command.name;
  const paths = [root];
  for (const option of command.options || []) {
    if (option.type === 1) paths.push(root + ' ' + option.name);
    if (option.type === 2) {
      for (const child of option.options || []) {
        if (child.type === 1) paths.push(root + ' ' + option.name + ' ' + child.name);
      }
    }
  }
  return paths;
}

try {
  await loadCommands(client, new URL('./commands/', import.meta.url).pathname);
  const body = [...client.commands.values()].map(command => command.data.toJSON());
  const expectedNames = body.map(command => command.name).sort();
  const rest = new REST({ version: '10' }).setToken(config.token);

  const ready = once(client, 'ready');
  await client.login(config.token);
  await ready;
  if (client.user.id !== config.clientId) {
    throw new Error('DISCORD_CLIENT_ID does not match the bot account authenticated by DISCORD_TOKEN. No command registration was changed.');
  }

  // Fetch the complete current guild list before clearing legacy guild-scoped registrations.
  const guilds = await client.guilds.fetch();
  for (const partialGuild of guilds.values()) {
    const guild = await partialGuild.fetch();
    await rest.put(Routes.applicationGuildCommands(config.clientId, guild.id), { body: [] });
    const remainingGuildCommands = await rest.get(Routes.applicationGuildCommands(config.clientId, guild.id));
    if (!Array.isArray(remainingGuildCommands) || remainingGuildCommands.length !== 0) {
      throw new Error(`Guild command cleanup verification failed for ${guild.id}: expected 0, found ${remainingGuildCommands?.length ?? 'unknown'}.`);
    }
    console.log(`Verified 0 guild-specific commands for ${guild.id} (${guild.name}).`);
  }

  // PUT replaces the global command set; GET verifies the actual registered result.
  await rest.put(Routes.applicationCommands(config.clientId), { body });
  const registered = await rest.get(Routes.applicationCommands(config.clientId));
  const actualNames = Array.isArray(registered) ? registered.map(command => command.name).sort() : [];

  if (actualNames.length !== expectedNames.length ||
      actualNames.some((name, index) => name !== expectedNames[index])) {
    throw new Error(
      'Global command verification failed. Expected ' + expectedNames.length +
      ' [' + expectedNames.join(', ') + '], received ' + actualNames.length +
      ' [' + actualNames.join(', ') + '].'
    );
  }

  // Verify the complete nested slash-command route tree, not just root names.
  const expectedTree = body.map(commandRouteTree).sort((a, b) => a.name.localeCompare(b.name));
  const actualTree = registered.map(commandRouteTree).sort((a, b) => a.name.localeCompare(b.name));
  if (JSON.stringify(actualTree) !== JSON.stringify(expectedTree)) {
    throw new Error(
      'Nested command verification failed. Expected routes: ' +
      body.flatMap(commandPaths).sort().join(' | ') +
      '. Actual routes: ' + registered.flatMap(commandPaths).sort().join(' | ')
    );
  }

  const expectedPaths = body.flatMap(commandPaths);
  const duplicatePaths = expectedPaths.filter((path, index) => expectedPaths.indexOf(path) !== index);
  if (duplicatePaths.length) {
    throw new Error('Duplicate slash command paths detected: ' + [...new Set(duplicatePaths)].join(', '));
  }

  console.log(`Verified exactly ${actualNames.length} global slash-command roots and ${expectedPaths.length - actualNames.length} nested paths; no duplicate command paths.`);
} finally {
  client.destroy();
}
