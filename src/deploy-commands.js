import { REST, Routes } from 'discord.js';
import { config } from './config.js';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from './commands/loader.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();
await loadCommands(client, new URL('./commands/', import.meta.url).pathname);
const body = [...client.commands.values()].map(command => command.data.toJSON());
const rest = new REST({ version: '10' }).setToken(config.token);
await rest.put(Routes.applicationCommands(config.clientId), { body });
console.log(`Registered ${body.length} global slash commands.`);
client.destroy();
