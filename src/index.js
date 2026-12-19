import { Client, Collection, GatewayIntentBits, Events } from 'discord.js';
import { config } from './config.js';
import { createDatabase } from './database/index.js';
import { loadCommands } from './commands/loader.js';
import { logger } from './utils/logger.js';

const db = createDatabase(config.databasePath);
const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});
client.commands = new Collection();
client.database = db;

await loadCommands(client, new URL('./commands/', import.meta.url).pathname);

client.once(Events.ClientReady, readyClient => {
  logger.info('DEMON ready', {
    tag: readyClient.user.tag,
    guilds: readyClient.guilds.cache.size,
    commands: readyClient.commands.size
  });
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const command = client.commands.get(interaction.commandName);
  if (!command) {
    await interaction.reply({ content: 'This command is not available right now.', ephemeral: true }).catch(() => {});
    return;
  }
  try {
    await command.execute(interaction, client);
  } catch (error) {
    logger.error('Command execution failed', {
      command: interaction.commandName,
      guildId: interaction.guildId,
      error: error.message
    });
    const payload = { content: 'An unexpected error occurred. Please try again later.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.on(Events.Error, error => logger.error('Discord client error', { error: error.message }));
process.on('unhandledRejection', error => logger.error('Unhandled promise rejection', { error: String(error) }));
process.on('uncaughtException', error => {
  logger.error('Uncaught exception', { error: error.message });
  process.exitCode = 1;
});

try {
  await client.login(config.token);
} catch (error) {
  logger.error('Discord login failed', { error: error.message });
  db.close();
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('Shutting down DEMON', { signal });
    client.destroy();
    db.close();
    process.exit(0);
  });
}
