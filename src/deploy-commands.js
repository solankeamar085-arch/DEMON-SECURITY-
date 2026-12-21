import { REST, Routes, Client, Collection, GatewayIntentBits } from 'discord.js';
import { config } from './config.js';
import { loadCommands } from './commands/loader.js';
import { once } from 'node:events';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();

try {
  await loadCommands(client, new URL('./commands/', import.meta.url).pathname);
  const body = [...client.commands.values()].map(command => command.data.toJSON());
  const expectedNames = body.map(command => command.name).sort();
  const rest = new REST({ version: '10' }).setToken(config.token);

  const ready = once(client, 'ready');
  await client.login(config.token);
  await ready;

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

  console.log(`Verified exactly ${actualNames.length} global slash commands:`);
  for (const name of actualNames) console.log('  /' + name);
} finally {
  client.destroy();
}
