import { REST, Routes, Client, Collection, GatewayIntentBits } from 'discord.js';
import { config } from './config.js';
import { loadCommands } from './commands/loader.js';
import { once } from 'node:events';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();

try {
  await loadCommands(client, new URL('./commands/', import.meta.url).pathname);
  const body = [...client.commands.values()].map(command => command.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(config.token);

  // Remove legacy guild-scoped commands from every server this bot is currently in.
  // The current command set is global; this does not remove the 28 current global commands.
  const ready = once(client, 'ready');
  await client.login(config.token);
  await ready;
  for (const guild of client.guilds.cache.values()) {
    await rest.put(Routes.applicationGuildCommands(config.clientId, guild.id), { body: [] });
    console.log(`Cleared legacy guild commands for ${guild.id}.`);
  }

  // PUT replaces the global command set with exactly the current loader output.
  await rest.put(Routes.applicationCommands(config.clientId), { body });
  console.log(`Registered ${body.length} global slash commands.`);
} finally {
  client.destroy();
}
